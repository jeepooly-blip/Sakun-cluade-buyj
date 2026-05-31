export type SentimentScore = {
  score: number;           // -1.0 (very negative) → +1.0 (very positive)
  label: "very_negative" | "negative" | "neutral" | "positive" | "very_positive";
  intensity: number;       // 0 to 1
  keywords: string[];
};

// ─── Word Lists ────────────────────────────────────────────────────────────────

const ARABIC_NEGATIVE: string[] = [
  "تعبان", "تعبانة", "حزين", "حزينة", "مكتئب", "مكتئبة",
  "قلق", "قلقان", "قلقة", "خايف", "خايفة", "خوف",
  "يأس", "ميأس", "ميأسة", "بلا أمل", "فقدان الأمل",
  "وحيد", "وحيدة", "عزلة", "منعزل",
  "فاشل", "فاشلة", "فشل",
  "ما عاد قادر", "مش قادر", "مو قادر", "ما أقدر",
  "خلصت", "خلصت منه", "مبطل",
  "موت", "أموت", "ميت",
  "ألم", "وجع", "معذب", "معذبة",
  "ضغط", "توتر", "مرهق", "مرهقة",
  "مكسور", "مكسورة", "مدمر", "مدمرة",
  "خايب", "خايبة", "محبط", "محبطة",
  "غضب", "زعلان", "زعلانة", "ناقم",
  "كره", "أكره", "مكروه",
  "مظلوم", "مظلومة", "ظلم",
  "sad", "depressed", "anxious", "hopeless", "alone", "lonely",
  "worthless", "useless", "failure", "hate", "angry", "pain",
  "scared", "afraid", "lost", "broken", "destroyed", "exhausted",
];

const ARABIC_POSITIVE: string[] = [
  "الحمدلله", "الحمد لله", "مبسوط", "مبسوطة", "سعيد", "سعيدة",
  "مرتاح", "مرتاحة", "أفضل", "أحسن",
  "قوي", "قوية", "صبر", "صابر",
  "أمل", "متفائل", "متفائلة",
  "شكرا", "شكراً", "ممنون", "ممنونة",
  "جميل", "جميلة", "هادئ", "هادئة",
  "مطمئن", "مطمئنة", "راضي", "راضية",
  "سعادة", "فرح", "مفرح",
  "happy", "hopeful", "grateful", "calm", "peaceful", "better",
  "strong", "good", "great", "thankful", "okay", "fine",
];

// Arabic negation particles — if any appear within 2 words before a sentiment word,
// the word's contribution is inverted.
const NEGATION_PARTICLES: string[] = [
  "مش", "مو", "ما", "لا", "مو", "مب", "مبيش",
  "not", "no", "never", "don't", "doesn't", "didn't",
  "won't", "isn't", "aren't", "wasn't", "weren't",
];

// ─── Core Analysis ─────────────────────────────────────────────────────────────

export function analyzeSentiment(text: string): SentimentScore {
  if (!text || text.trim().length === 0) {
    return { score: 0, label: "neutral", intensity: 0, keywords: [] };
  }

  const words = text.split(/\s+/);
  let score = 0;
  const foundKeywords: string[] = [];

  words.forEach((word, idx) => {
    const clean = word.replace(/[^\u0600-\u06FFa-zA-Z]/g, "").toLowerCase();
    if (!clean) return;

    // Check sentiment
    const isNeg = ARABIC_NEGATIVE.some((neg) => clean.includes(neg.toLowerCase()));
    const isPos = ARABIC_POSITIVE.some((pos) => clean.includes(pos.toLowerCase()));

    if (!isNeg && !isPos) return;

    // Negation window: look at the 2 words immediately before this one
    const windowStart = Math.max(0, idx - 2);
    const precedingWords = words
      .slice(windowStart, idx)
      .map((w) => w.replace(/[^\u0600-\u06FFa-zA-Z]/g, "").toLowerCase());
    const negated = precedingWords.some((pw) =>
      NEGATION_PARTICLES.some((particle) => pw === particle.toLowerCase())
    );

    if (isNeg) {
      score += negated ? +0.2 : -0.35; // negation partially flips the score
      foundKeywords.push(word);
    }
    if (isPos) {
      score += negated ? -0.2 : +0.35;
      foundKeywords.push(word);
    }
  });

  // Clamp score
  score = Math.max(-1, Math.min(1, score));

  let label: SentimentScore["label"] = "neutral";
  if (score <= -0.65) label = "very_negative";
  else if (score <= -0.3) label = "negative";
  else if (score >= 0.65) label = "very_positive";
  else if (score >= 0.3) label = "positive";

  return {
    score,
    label,
    intensity: Math.abs(score),
    keywords: [...new Set(foundKeywords)],
  };
}
