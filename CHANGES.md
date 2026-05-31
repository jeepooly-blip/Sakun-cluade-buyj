# Sakin — Applied Fixes Changelog

All changes from the code review applied in this patch.

---

## 🔴 Critical Security Fixes

### 1. `bypassCrisis` moved server-side (`server.ts`)
**Before:** The client sent `bypassCrisis: true` in the POST body. Any HTTP client could skip crisis detection by adding this field.

**After:** The field is removed from the API entirely. Instead, a new `POST /api/crisis-acknowledge` endpoint records an acknowledgment in a server-side `Map<uid, timestamp>`, expiring after 30 minutes. The `handleSend` flow in `ChatInterface.tsx` calls this endpoint when the user clicks "Continue talking" in the modal.

---

### 2. Firebase Admin auth middleware added (`server.ts`)
**Before:** Both AI endpoints (`/api/chat`, `/api/voice-chat`) required no authentication.

**After:** A `requireAuth` middleware verifies the Firebase ID token from the `Authorization: Bearer <token>` header before every request. The client (`ChatInterface.tsx`) now calls `getToken()` from `AuthProvider` and sends the token with each request. For local dev without credentials, `SKIP_AUTH=true` bypasses verification.

---

### 3. CORS middleware added (`server.ts`)
**Before:** No CORS policy. Any website could make cross-origin requests.

**After:** `cors({ origin: process.env.APP_URL || true })` added. Set `APP_URL` to your production URL for a strict allowlist.

---

### 4. Input validation added (`server.ts`)
**Before:** The `messages` array was forwarded to Gemini with no checks.

**After:** `validateMessages()` enforces: array type, max 100 messages, each message has valid `role` (`"user"|"assistant"`), `content` is a string ≤ 10,000 chars. Returns HTTP 400 with a clear message on failure.

---

### 5. Internal error messages sanitized (`server.ts`)
**Before:** `res.status(500).json({ error: error.message })` — leaked raw error strings.

**After:** Validation errors surface their message; all other errors return a generic `"Something went wrong. Please try again."`. Full errors are logged server-side only.

---

## 🟠 Critical Safety Fixes

### 6. Crisis detection added to voice chat (`server.ts`)
**Before:** `/api/voice-chat` had zero crisis detection.

**After:** The same `detectCrisisWithSentiment` guard runs at the top of the voice handler. On crisis, an SSE event `{ text, isCrisis: true }` is streamed back immediately before `[DONE]`.

---

### 7. Crisis keyword list massively expanded (`crisisDetector.ts`)
**Before:** 6 keywords, all standard Arabic or English.

**After:** 50+ keywords covering:
- Explicit suicidal ideation in Standard Arabic, Levantine, Gulf, and Egyptian dialects
- Self-harm expressions
- "No reason to live" variants in both languages
- Hopelessness phrases commonly used in crisis situations

---

### 8. Country-aware crisis hotlines (`crisisDetector.ts`)
**Before:** Only Jordanian hotlines, hardcoded in the response.

**After:** A `HOTLINES` registry covers Jordan, Palestine, Lebanon, Syria, Egypt, Saudi Arabia, UAE, and a fallback international entry. `detectCountry(acceptLanguage)` parses the `Accept-Language` header to pick the relevant hotlines. `getCrisisResponse(acceptLanguage)` formats the response with the correct country's numbers.

---

### 9. Sentiment analyzer negation-aware (`sentimentAnalyzer.ts`)
**Before:** Simple substring matching — "أنا مش خايف" scored the same as "أنا خايف".

**After:** A negation window checks the 2 preceding words for particles (`مش`, `ما`, `لا`, `مو`, `not`, `don't`, etc.). If a negation precedes a sentiment word, the score contribution is partially inverted, preventing false positives.

---

## 🟡 Functional Bug Fixes

### 10. Welcome message now in Arabic (`ChatInterface.tsx` + `useChatStore.ts`)
**Before:** Welcome message was hardcoded in English in `useChatStore.ts`.

**After:** The welcome message is a pure display component (`<WelcomeMessage language={language} />`) rendered in `ChatInterface.tsx` when `messages.length === 0`. It uses the `translations` system and is never stored in Zustand state or Firestore.

---

### 11. Firebase sync race condition fixed (`useChatStore.ts`)
**Before:** `onSnapshot` replaced all local state on each Firestore update, conflicting with optimistic local writes.

**After:** The snapshot handler merges: DB messages are applied first, then local-only messages (IDs not yet in Firestore) are appended. All messages are sorted by `createdAt`. This eliminates duplicate/flicker issues.

---

### 12. Context window truncation (`useChatStore.ts` + `ChatInterface.tsx`)
**Before:** Entire chat history sent with every message — long sessions hit Gemini's context limit.

**After:** `getContextWindow()` returns only the last `CONTEXT_WINDOW_SIZE` (40) messages. `ChatInterface` uses this for API calls while the full `messages` array remains in state for the UI.

---

### 13. Mood history: `orderBy` + most-recent entry per day (`MoodPage.tsx`)
**Before:** No `orderBy` in the Firestore query; `find()` returned the first (oldest) entry per day.

**After:** Query uses `orderBy('createdAt', 'desc')`. Since results are sorted newest-first, the first `find()` match is always the most recent entry for that day.

---

### 14. Mood history loading state added (`MoodPage.tsx`)
**Before:** No indicator while Firestore was fetching — bars appeared empty with no feedback.

**After:** `historyLoading` state shows a centered `<Loader2>` spinner in the chart area while data loads.

---

### 15. DASS-21 results persisted to Firestore (`DassAssessment.tsx`)
**Before:** Results disappeared on refresh; no history.

**After:** On completion, scores `{ d, a, s, timestamp }` are written to a `dassResults` Firestore collection. The results screen also fetches and displays the 5 most recent past results for trend tracking.

---

### 16. `detectCrisisWithSentiment` called once per request (`server.ts`)
**Before:** Called twice — once for the action check, once to attach sentiment to the response.

**After:** Called once; the result is stored in `crisisResult` and reused in both places.

---

### 17. Broken Firestore `allow list` rule fixed (`firestore.rules`)
**Before:** `allow list: if existing().userId == request.auth.uid` — `existing()` is undefined on collection-level list queries.

**After:** `allow list: if isSignedIn() && sessionId == request.auth.uid` — ownership is verified by comparing the document path segment directly to the auth UID, which is reliable and correct.

---

### 18. `dassResults` Firestore rules added (`firestore.rules`)
**Before:** No rules for the new `dassResults` collection.

**After:** Full CRUD rules with field validation: `d`, `a`, `s` are ints in [0, 42]; `userId` matches auth UID; `timestamp` is server-set. Results are **immutable** once written (`update, delete: if false`).

---

## 🔵 Code Quality Fixes

### 19. `crypto.randomUUID()` replaces `Math.random()` (`useChatStore.ts`)
IDs are now cryptographically random UUIDs with a safe fallback for environments without `crypto.randomUUID`.

---

### 20. TypeScript strict mode enabled (`tsconfig.json`)
Added `"strict": true`, `"noImplicitReturns": true`, `"noUncheckedIndexedAccess": true`, and related flags. The `include` field now explicitly covers `server.ts`.

---

### 21. `cors` package added to dependencies (`package.json`)
Added `cors` (runtime) and `@types/cors` (dev). Also added `vitest` for real tests.

---

### 22. `getToken()` exposed from `AuthProvider` (`AuthProvider.tsx`)
`AuthContext` now includes `getToken: () => Promise<string | null>`, which calls `auth.currentUser.getIdToken()` for fresh tokens. Used by `ChatInterface` to attach `Authorization` headers.

---

## ✨ New Files

| File | Purpose |
|------|---------|
| `src/components/ErrorBoundary.tsx` | React error boundary — catches render errors, shows recovery UI, logs to console in dev |
| `tests/safety.test.ts` | 20+ Vitest assertions covering sentiment analysis, crisis detection, hotline routing |
| `vitest.config.ts` | Vitest configuration |
| `.env.example` | Updated with all required + optional env vars documented |
| `CHANGES.md` | This file |

---

## 🚧 Not Yet Implemented (Future Work)

| Item | Notes |
|------|-------|
| Service Worker for mood reminders | Requires SW + `periodicsync` or scheduled push |
| Multi-session chat history | Requires changing `chatSessions/{uid}` to `chatSessions/{uid}/sessions/{sessionId}` |
| Google Sign-In UI | `signInWithGoogle()` exists in AuthProvider; needs a UI entry point |
| Account deletion / GDPR | Requires Admin SDK cascade-delete + UI |
| Redis-backed crisis acknowledgment | Current in-memory Map resets on server restart |

---

*Run `npm install` after applying these changes to install `cors`, `@types/cors`, and `vitest`.*
