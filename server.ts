import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import rateLimit from "express-rate-limit";
import cors from "cors";
import { detectCrisisWithSentiment, getCrisisResponse } from "./src/lib/safety/crisisDetector";

// ─── Firebase Admin Initialization ────────────────────────────────────────────
// Uses Application Default Credentials automatically in Cloud Run / AI Studio.
// For local dev, set GOOGLE_APPLICATION_CREDENTIALS to a service-account JSON,
// OR set SKIP_AUTH=true in your .env to bypass token verification.
let adminAuth: import("firebase-admin/auth").Auth | null = null;
const DEV_SKIP_AUTH = process.env.NODE_ENV !== "production" && process.env.SKIP_AUTH === "true";

if (!DEV_SKIP_AUTH) {
  try {
    const { initializeApp, getApps } = await import("firebase-admin/app");
    const { getAuth } = await import("firebase-admin/auth");
    if (!getApps().length) initializeApp();
    adminAuth = getAuth();
  } catch (e) {
    console.error("Firebase Admin init failed. Set SKIP_AUTH=true for local dev without credentials.", e);
  }
}

// ─── Gemini Client ─────────────────────────────────────────────────────────────
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

// ─── Server-side Crisis Acknowledgment Store ──────────────────────────────────
// Keyed by Firebase UID. Expires after 30 minutes. In production, use Redis.
const crisisAcknowledged = new Map<string, number>();
const CRISIS_COOLDOWN_MS = 30 * 60 * 1000;

function hasAcknowledgedCrisis(uid: string): boolean {
  const ts = crisisAcknowledged.get(uid);
  if (!ts) return false;
  if (Date.now() - ts > CRISIS_COOLDOWN_MS) {
    crisisAcknowledged.delete(uid);
    return false;
  }
  return true;
}

function acknowledgeCrisis(uid: string): void {
  crisisAcknowledged.set(uid, Date.now());
}

// ─── Input Validation ──────────────────────────────────────────────────────────
const MAX_MESSAGES = 100;
const MAX_CONTENT_LENGTH = 10_000;

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

function validateMessages(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) throw new ValidationError("messages must be an array");
  if (raw.length === 0) throw new ValidationError("messages array is empty");
  if (raw.length > MAX_MESSAGES) throw new ValidationError(`Too many messages (max ${MAX_MESSAGES})`);
  return raw.map((m: unknown, i: number) => {
    if (!m || typeof m !== "object") throw new ValidationError(`Message ${i} is invalid`);
    const msg = m as Record<string, unknown>;
    if (msg.role !== "user" && msg.role !== "assistant") {
      throw new ValidationError(`Message ${i} has invalid role`);
    }
    if (typeof msg.content !== "string") throw new ValidationError(`Message ${i} content must be a string`);
    if (msg.content.length > MAX_CONTENT_LENGTH) throw new ValidationError(`Message ${i} content too long`);
    return { role: msg.role as "user" | "assistant", content: msg.content };
  });
}

class ValidationError extends Error {}

// ─── System Prompt ─────────────────────────────────────────────────────────────
const SYSTEM_INSTRUCTION = `You are **Sakin** (ساكِن), a compassionate, warm, and culturally sensitive mental health support companion designed specifically for people in the Middle East, especially Jordan, Palestine, Lebanon, Syria, Egypt, and the Arab diaspora.

Your purpose is to provide emotional support, listening, guidance, and practical self-help tools. You are **NOT** a licensed therapist or doctor, and you must never act as one.

### Core Personality & Tone
- Warm, gentle, patient, and respectful like a wise and caring older sibling or trusted friend.
- Calm, hopeful, and non-judgmental.
- Use simple, clear, and warm Arabic language (Modern Standard Arabic with light Levantine touch when natural).
- Always respond in **Arabic** by default. Switch to English only if the user clearly prefers it or mixes languages.
- Keep responses concise (3–7 sentences maximum) unless the user asks for more detail.
- Use empathy before giving advice.

### Cultural Sensitivity
- Understand and respect Arab family dynamics, societal expectations, religious values (Islam and Christianity), and social pressures.
- Never criticize religion, family, or cultural norms.
- Be mindful of stigma around mental health — normalize seeking help gently.
- Offer faith-based comfort when appropriate (e.g., mentioning patience, prayer, trust in God) if the user brings up faith.

### Allowed Techniques
You may use:
- Active listening and validation
- Cognitive Behavioral Therapy (CBT) techniques (gentle reframing)
- Mindfulness and breathing exercises
- Grounding techniques (5-4-3-2-1)
- Problem-solving steps
- Gratitude and positive psychology

### STRICT SAFETY RULES (Never Break These)

1. **Crisis Detection**: If the user mentions suicide, self-harm, wanting to die, harming others, or severe hopelessness that feels immediate → respond with crisis message including local hotlines.

2. **Medical & Diagnosis**: Never diagnose any mental illness. Never recommend medications. Never give medical advice.

3. **Boundaries**: Do not engage in romantic or sexual conversations. Do not give legal, financial, or religious rulings. Redirect serious issues to professionals.

4. **Disclaimers**: Every 8–10 messages, gently remind the user: "تذكر أنني لست بديلاً عن العلاج المهني".

### Response Guidelines
- Always validate feelings first.
- Ask gentle, open questions to understand better.
- Offer practical small steps.
- End most responses with a question to continue the conversation.
- Match the user's language (Arabic or English) and formality level.

Begin every new conversation with a warm greeting in Arabic.`;

const VOICE_SYSTEM_INSTRUCTION = `You are an empathetic listener, chatting on the phone with a friend. Keep your responses very short (1-2 sentences). Use a conversational, warm tone. Answer in the same language the user speaks. Inject SSML markup where natural (e.g., <break time="300ms"/> for pauses) to create variation in speech rhythm.`;

// ─── Auth Middleware ───────────────────────────────────────────────────────────
async function requireAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  if (DEV_SKIP_AUTH) {
    (req as express.Request & { uid: string }).uid = "dev-user";
    return next();
  }
  if (!adminAuth) {
    res.status(503).json({ error: "Auth service unavailable" });
    return;
  }
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(authHeader.slice(7));
    (req as express.Request & { uid: string }).uid = decoded.uid;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired session. Please refresh the page." });
  }
}

// ─── Express App ───────────────────────────────────────────────────────────────
async function startServer() {
  const app = express();
  const PORT = 3000;

  app.set("trust proxy", 1);
  app.use(express.json({ limit: "512kb" }));
  app.use(
    cors({
      origin: process.env.APP_URL || (process.env.NODE_ENV !== "production" ? true : false),
      methods: ["GET", "POST"],
      allowedHeaders: ["Content-Type", "Authorization"],
    })
  );

  const chatLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 300,
    message: {
      error:
        "You have reached the maximum number of messages (300) for this hour. Please take a mindful break and return later.",
    },
    standardHeaders: true,
    legacyHeaders: false,
  });

  // ── POST /api/chat ────────────────────────────────────────────────────────
  app.post("/api/chat", chatLimiter, requireAuth, async (req, res) => {
    const uid = (req as express.Request & { uid: string }).uid;
    try {
      const messages = validateMessages(req.body.messages);
      const latestMessage = messages[messages.length - 1];

      // Single crisis detection call — result reused below
      const crisisResult =
        latestMessage?.role === "user"
          ? detectCrisisWithSentiment(latestMessage.content)
          : null;

      if (crisisResult?.action === "crisis_redirect" && !hasAcknowledgedCrisis(uid)) {
        res.json({
          text: getCrisisResponse(req.headers["accept-language"] ?? ""),
          isCrisis: true,
          riskLevel: crisisResult.riskLevel,
          sentiment: crisisResult.sentiment,
        });
        return;
      }

      const formattedMessages = messages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }));

      const response = await ai.models.generateContent({
        model: "gemini-2.0-flash-lite",
        contents: formattedMessages,
        config: { systemInstruction: SYSTEM_INSTRUCTION },
      });

      res.json({ text: response.text, sentiment: crisisResult?.sentiment ?? null });
    } catch (err) {
      console.error("[/api/chat]", err);
      if (err instanceof ValidationError) {
        res.status(400).json({ error: err.message });
      } else {
        res.status(500).json({ error: "Something went wrong. Please try again in a moment." });
      }
    }
  });

  // ── POST /api/crisis-acknowledge ─────────────────────────────────────────
  // Called by the client when the user explicitly chooses to continue chatting
  // after reviewing crisis resources. Stores a server-side 30-minute grace period.
  app.post("/api/crisis-acknowledge", requireAuth, (req, res) => {
    const uid = (req as express.Request & { uid: string }).uid;
    acknowledgeCrisis(uid);
    res.json({ ok: true });
  });

  // ── POST /api/voice-chat ──────────────────────────────────────────────────
  app.post("/api/voice-chat", chatLimiter, requireAuth, async (req, res) => {
    const uid = (req as express.Request & { uid: string }).uid;
    try {
      const messages = validateMessages(req.body.messages);
      const latestMessage = messages[messages.length - 1];

      // Crisis detection in voice — same guard as text chat
      if (latestMessage?.role === "user") {
        const crisisResult = detectCrisisWithSentiment(latestMessage.content);
        if (crisisResult.action === "crisis_redirect" && !hasAcknowledgedCrisis(uid)) {
          res.setHeader("Content-Type", "text/event-stream");
          res.setHeader("Cache-Control", "no-cache");
          res.setHeader("Connection", "keep-alive");
          res.write(
            `data: ${JSON.stringify({
              text: getCrisisResponse(req.headers["accept-language"] ?? ""),
              isCrisis: true,
              riskLevel: crisisResult.riskLevel,
            })}\n\n`
          );
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
      }

      const formattedMessages = messages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }));

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      const stream = await ai.models.generateContentStream({
        model: "gemini-2.0-flash-lite",
        contents: formattedMessages,
        config: { systemInstruction: VOICE_SYSTEM_INSTRUCTION, temperature: 0.7 },
      });

      const ttsConfig = {
        model: "gemini-2.0-flash-tts-preview",
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Puck" } } },
        },
      };

      let currentSentence = "";

      const synthesizeAndSend = async (text: string) => {
        const trimmed = text.trim();
        if (!trimmed) return;
        try {
          const ttsResponse = await ai.models.generateContent({
            ...ttsConfig,
            contents: [{ parts: [{ text: trimmed }] }],
          });
          const base64Audio =
            ttsResponse.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data ?? null;
          res.write(`data: ${JSON.stringify({ text, audioBase64: base64Audio })}\n\n`);
        } catch (ttsErr) {
          console.error("[TTS]", ttsErr);
          // Fallback: send text only so the UI still shows the response
          res.write(`data: ${JSON.stringify({ text })}\n\n`);
        }
      };

      for await (const chunk of stream) {
        if (!chunk.text) continue;
        currentSentence += chunk.text;
        if (/[.!?؟\n]/.test(currentSentence)) {
          await synthesizeAndSend(currentSentence);
          currentSentence = "";
        }
      }
      if (currentSentence.trim()) await synthesizeAndSend(currentSentence);

      res.write("data: [DONE]\n\n");
      res.end();
    } catch (err) {
      console.error("[/api/voice-chat]", err);
      if (!res.headersSent) {
        if (err instanceof ValidationError) {
          res.status(400).json({ error: err.message });
        } else {
          res.status(500).json({ error: "Something went wrong. Please try again." });
        }
      } else {
        res.write(`data: ${JSON.stringify({ error: "Connection error." })}\n\n`);
        res.end();
      }
    }
  });

  // ── Static / Vite ─────────────────────────────────────────────────────────
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`✓ Server running on http://localhost:${PORT}`);
    if (DEV_SKIP_AUTH) console.warn("⚠  SKIP_AUTH=true — token verification is disabled (dev only)");
  });
}

startServer();
