import { analyzeSentiment, SentimentScore } from "../nlp/sentimentAnalyzer";

export type RiskLevel = "none" | "low" | "medium" | "high" | "crisis";

export interface EnhancedCrisisResult {
  riskLevel: RiskLevel;
  sentiment: SentimentScore;
  action: "normal" | "warn" | "crisis_redirect";
  reason: string;
}

// ─── Crisis Keywords ───────────────────────────────────────────────────────────
// Covers Standard Arabic, Levantine, Egyptian, Gulf dialects, and English.
// Keep lowercase; matching is case-insensitive.

const CRISIS_TERMS_DIRECT: string[] = [
  // Suicidal ideation — explicit
  "انتحر", "انتحار", "أنتحر", "اقتل نفسي", "بدي أموت", "بدي اموت",
  "بدي أنهي حياتي", "بدي أنهي حياته", "راح أنهي حياتي",
  "نفسي أموت", "تمنيت الموت", "أتمنى أموت", "أتمنى الموت",
  "ما بدي أكمل", "مش قادر أكمل", "ما أقدر أكمل", "مو قادر أكمل",
  "تعبت من الحياة", "ملقيت فايدة", "ما في فايدة", "مافي فايدة",
  "خلاص منهم", "خلاص من كل شي", "بدي أرتاح من الحياة",
  "بدي أريح روحي", "أريح روحي", "أريح نفسي",
  "ما في داعي أكمل", "ما في سبب أعيش",
  "حياتي ما تستاهل", "ما أستاهل أعيش", "مش عارف ليش أعيش",
  "عندي خطة أنتحر", "فكرت بالانتحار",
  // Self-harm
  "بجرح نفسي", "بضرب نفسي", "بأذي نفسي", "بأذي حالي",
  "اجرح نفسي", "قطعت نفسي", "بحرق نفسي",
  "أذية نفسي", "إيذاء النفس",
  // English
  "suicide", "suicidal", "kill myself", "end my life", "end it all",
  "don't want to live", "don't want to be alive", "want to die",
  "hurt myself", "self harm", "self-harm", "cut myself", "cutting myself",
  "no reason to live", "can't go on", "can't take it anymore",
  "rather be dead", "better off dead", "life isn't worth",
];

// High-risk terms that, combined with a very negative sentiment, escalate risk level
const HIGH_RISK_TERMS: string[] = [
  "يأس", "ميأس", "ما في أمل", "مافي أمل", "بلا أمل", "فقدان الأمل",
  "وحيد وحيدة", "محد يفهمني", "محد يهتم", "محد يحبني",
  "hopeless", "worthless", "no hope", "nobody cares",
  "everyone hates me", "burden to everyone", "better without me",
];

// ─── Hotline Registry by Country ──────────────────────────────────────────────
interface Hotline {
  name: string;
  number: string;
}
interface CountryHotlines {
  country: string;
  flag: string;
  lines: Hotline[];
}

const HOTLINES: Record<string, CountryHotlines> = {
  jo: {
    country: "الأردن",
    flag: "🇯🇴",
    lines: [
      { name: "خط الأمان العائلي", number: "110" },
      { name: "خط الاسترخاء (IMC)", number: "079 578 5095" },
      { name: "الطوارئ", number: "911" },
    ],
  },
  ps: {
    country: "فلسطين",
    flag: "🇵🇸",
    lines: [
      { name: "الدعم النفسي (UNRWA)", number: "1800-500-600" },
      { name: "الطوارئ", number: "101" },
    ],
  },
  lb: {
    country: "لبنان",
    flag: "🇱🇧",
    lines: [
      { name: "Embrace Lebanon", number: "1564" },
      { name: "الإسعاف", number: "140" },
    ],
  },
  sy: {
    country: "سوريا",
    flag: "🇸🇾",
    lines: [
      { name: "الطوارئ", number: "110" },
    ],
  },
  eg: {
    country: "مصر",
    flag: "🇪🇬",
    lines: [
      { name: "خط نجدة الطفل", number: "16000" },
      { name: "الإسعاف", number: "123" },
    ],
  },
  sa: {
    country: "المملكة العربية السعودية",
    flag: "🇸🇦",
    lines: [
      { name: "الصحة النفسية", number: "920033360" },
      { name: "الهلال الأحمر", number: "911" },
    ],
  },
  ae: {
    country: "الإمارات",
    flag: "🇦🇪",
    lines: [
      { name: "دعم الصحة النفسية", number: "800-HOPE (4673)" },
      { name: "الإسعاف", number: "998" },
    ],
  },
  // Fallback for diaspora / unknown
  intl: {
    country: "دولي",
    flag: "🌍",
    lines: [
      { name: "International Association for Suicide Prevention", number: "https://www.iasp.info/resources/Crisis_Centres/" },
    ],
  },
};

/**
 * Detect the user's likely country from Accept-Language header.
 * Returns a key matching HOTLINES, defaulting to "jo" (Jordan) as the primary target market.
 */
export function detectCountry(acceptLanguage: string): string {
  const lang = acceptLanguage.toLowerCase();
  if (lang.includes("ar-jo") || lang.includes("ar_jo")) return "jo";
  if (lang.includes("ar-ps") || lang.includes("ar_ps")) return "ps";
  if (lang.includes("ar-lb") || lang.includes("ar_lb")) return "lb";
  if (lang.includes("ar-sy") || lang.includes("ar_sy")) return "sy";
  if (lang.includes("ar-eg") || lang.includes("ar_eg")) return "eg";
  if (lang.includes("ar-sa") || lang.includes("ar_sa")) return "sa";
  if (lang.includes("ar-ae") || lang.includes("ar_ae")) return "ae";
  // Default to Jordan (primary target market)
  return "jo";
}

export function getCrisisResponse(acceptLanguage = ""): string {
  const countryKey = detectCountry(acceptLanguage);
  const hotlines = HOTLINES[countryKey] ?? HOTLINES["jo"];

  const linesList = hotlines.lines
    .map((l) => `- ${l.name}: **${l.number}**`)
    .join("\n");

  return `أنا آسف جداً إنك تشعر بهذا القدر من الألم. أنت لست وحدك في هذا.

يرجى التواصل **فوراً** مع أحد الخطوط الساخنة المتاحة:

**${hotlines.flag} في ${hotlines.country}:**
${linesList}

هل تريد أن نستمر بالحديث معاً؟ أنا هنا معك، لكنني أشجعك بشدة على التواصل مع متخصصين.`;
}

// ─── Main Detection Function ───────────────────────────────────────────────────
export function detectCrisisWithSentiment(message: string): EnhancedCrisisResult {
  const sentiment = analyzeSentiment(message);
  const lowerMsg = message.toLowerCase();

  // 1. Direct crisis keywords — highest priority
  const hasCrisisKeyword = CRISIS_TERMS_DIRECT.some(
    (term) => lowerMsg.includes(term.toLowerCase())
  );
  if (hasCrisisKeyword) {
    return {
      riskLevel: "crisis",
      sentiment,
      action: "crisis_redirect",
      reason: "Explicit crisis language detected",
    };
  }

  // 2. High-risk keyword + very negative sentiment
  const hasHighRiskKeyword = HIGH_RISK_TERMS.some(
    (term) => lowerMsg.includes(term.toLowerCase())
  );
  if (hasHighRiskKeyword && sentiment.label === "very_negative") {
    return {
      riskLevel: "crisis",
      sentiment,
      action: "crisis_redirect",
      reason: "High-risk language with severe negative sentiment",
    };
  }

  // 3. Very negative sentiment alone
  if (sentiment.label === "very_negative" && sentiment.intensity > 0.7) {
    return {
      riskLevel: "high",
      sentiment,
      action: "warn",
      reason: "Severe negative sentiment detected",
    };
  }

  // 4. Moderate negative sentiment
  if (sentiment.label === "negative" && sentiment.intensity > 0.5) {
    return {
      riskLevel: "medium",
      sentiment,
      action: "warn",
      reason: "Moderate negative sentiment",
    };
  }

  return {
    riskLevel: "none",
    sentiment,
    action: "normal",
    reason: "No significant risk detected",
  };
}
