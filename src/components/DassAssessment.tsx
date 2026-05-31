import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronRight, ChevronLeft, RotateCcw, TrendingUp, Loader2 } from 'lucide-react';
import { useLanguageStore } from '../store/useLanguageStore';
import { translations } from '../translations';
import { db, auth } from '../firebase';
import {
  collection,
  addDoc,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  serverTimestamp,
} from 'firebase/firestore';
import { cn } from '../lib/utils';

// DASS-21 uses 0–3 per item; multiply by 2 to match DASS-42 norms
const SCORE_MULTIPLIER = 2;

const SEVERITY: Record<string, { max: number; label: Record<'ar' | 'en', string>; color: string }[]> = {
  depression: [
    { max: 9,  label: { ar: 'طبيعي', en: 'Normal' },        color: 'text-teal-600' },
    { max: 13, label: { ar: 'خفيف', en: 'Mild' },            color: 'text-yellow-600' },
    { max: 20, label: { ar: 'متوسط', en: 'Moderate' },       color: 'text-orange-500' },
    { max: 27, label: { ar: 'شديد', en: 'Severe' },          color: 'text-rose-600' },
    { max: Infinity, label: { ar: 'شديد جداً', en: 'Extremely Severe' }, color: 'text-rose-800' },
  ],
  anxiety: [
    { max: 7,  label: { ar: 'طبيعي', en: 'Normal' },        color: 'text-teal-600' },
    { max: 9,  label: { ar: 'خفيف', en: 'Mild' },            color: 'text-yellow-600' },
    { max: 14, label: { ar: 'متوسط', en: 'Moderate' },       color: 'text-orange-500' },
    { max: 19, label: { ar: 'شديد', en: 'Severe' },          color: 'text-rose-600' },
    { max: Infinity, label: { ar: 'شديد جداً', en: 'Extremely Severe' }, color: 'text-rose-800' },
  ],
  stress: [
    { max: 14, label: { ar: 'طبيعي', en: 'Normal' },        color: 'text-teal-600' },
    { max: 18, label: { ar: 'خفيف', en: 'Mild' },            color: 'text-yellow-600' },
    { max: 25, label: { ar: 'متوسط', en: 'Moderate' },       color: 'text-orange-500' },
    { max: 33, label: { ar: 'شديد', en: 'Severe' },          color: 'text-rose-600' },
    { max: Infinity, label: { ar: 'شديد جداً', en: 'Extremely Severe' }, color: 'text-rose-800' },
  ],
};

function getSeverity(
  domain: 'depression' | 'anxiety' | 'stress',
  score: number,
  language: 'ar' | 'en'
) {
  const levels = SEVERITY[domain];
  const level = levels.find((l) => score <= l.max) ?? levels[levels.length - 1];
  return { label: level.label[language], color: level.color };
}

interface DassScores {
  d: number;
  a: number;
  s: number;
  timestamp: number;
}

interface Question {
  id: number;
  text: { ar: string; en: string };
  domain: 'd' | 'a' | 's';
}

// DASS-21 items (standard numbering)
const QUESTIONS: Question[] = [
  { id: 1,  text: { ar: 'وجدتُ صعوبةً في الهدوء بعد شيء مزعج', en: 'I found it hard to wind down' }, domain: 's' },
  { id: 2,  text: { ar: 'أحسستُ بجفاف في فمي', en: 'I was aware of dryness of my mouth' }, domain: 'a' },
  { id: 3,  text: { ar: 'لم أستطع الشعور بأي مشاعر إيجابية', en: "I couldn't seem to experience any positive feeling at all" }, domain: 'd' },
  { id: 4,  text: { ar: 'واجهتُ صعوبةً في التنفس في بعض الأحيان', en: 'I experienced breathing difficulty' }, domain: 'a' },
  { id: 5,  text: { ar: 'وجدتُ صعوبةً في المبادرة بفعل الأشياء', en: "I found it difficult to work up the initiative to do things" }, domain: 'd' },
  { id: 6,  text: { ar: 'كنتُ أميلُ إلى المبالغة في ردود أفعالي تجاه المواقف', en: 'I tended to over-react to situations' }, domain: 's' },
  { id: 7,  text: { ar: 'أحسستُ بالارتجاف (مثلاً في يديّ)', en: 'I experienced trembling (e.g. in the hands)' }, domain: 'a' },
  { id: 8,  text: { ar: 'شعرتُ أنني أستنزف طاقتي كثيراً', en: 'I felt that I was using a lot of nervous energy' }, domain: 's' },
  { id: 9,  text: { ar: 'كنتُ قلقاً في مواقف قد أشعر فيها بالذعر أو أبدو سخيفاً', en: 'I was worried about situations in which I might panic' }, domain: 'a' },
  { id: 10, text: { ar: 'شعرتُ أنه ليس لديّ ما أتطلع إليه', en: 'I felt that I had nothing to look forward to' }, domain: 'd' },
  { id: 11, text: { ar: 'وجدتُ نفسي أشعر بالانزعاج بسهولة', en: 'I found myself getting agitated' }, domain: 's' },
  { id: 12, text: { ar: 'وجدتُ صعوبةً في الاسترخاء', en: 'I found it difficult to relax' }, domain: 's' },
  { id: 13, text: { ar: 'شعرتُ بالحزن والكآبة', en: 'I felt down-hearted and blue' }, domain: 'd' },
  { id: 14, text: { ar: 'كنتُ لا أتحمل أي شيء يوقفني عمّا كنتُ أفعله', en: 'I was intolerant of anything that kept me from getting on with what I was doing' }, domain: 's' },
  { id: 15, text: { ar: 'شعرتُ أنني كنتُ على وشك الانهيار', en: 'I felt I was close to panic' }, domain: 'a' },
  { id: 16, text: { ar: 'لم أستطع إظهار حماسٍ لأيّ شيء', en: 'I was unable to become enthusiastic about anything' }, domain: 'd' },
  { id: 17, text: { ar: 'أحسستُ أنني لستُ ذا قيمة كإنسان', en: "I felt I wasn't worth much as a person" }, domain: 'd' },
  { id: 18, text: { ar: 'شعرتُ أنني كنتُ حساساً جداً', en: 'I felt that I was rather touchy' }, domain: 's' },
  { id: 19, text: { ar: 'أحسستُ بعمل قلبي دون وجود مجهود بدني', en: 'I was aware of the action of my heart in the absence of physical exertion' }, domain: 'a' },
  { id: 20, text: { ar: 'شعرتُ بالخوف دون سببٍ وجيه', en: 'I felt scared without any good reason' }, domain: 'a' },
  { id: 21, text: { ar: 'شعرتُ أن الحياة لا معنى لها', en: 'I felt that life was meaningless' }, domain: 'd' },
];

const RESPONSE_OPTIONS = [
  { value: 0, label: { ar: 'لم ينطبق عليّ إطلاقاً', en: 'Did not apply to me at all' } },
  { value: 1, label: { ar: 'انطبق عليّ أحياناً', en: 'Applied to me to some degree' } },
  { value: 2, label: { ar: 'انطبق عليّ أحياناً كثيرة', en: 'Applied to me to a considerable degree' } },
  { value: 3, label: { ar: 'انطبق عليّ كثيراً جداً', en: 'Applied to me very much' } },
];

export function DassAssessment() {
  const { language } = useLanguageStore();
  const t = translations[language];

  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [scores, setScores] = useState<DassScores | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pastResults, setPastResults] = useState<DassScores[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);

  // Load recent DASS history on mount
  useEffect(() => {
    const fetchHistory = async () => {
      const user = auth.currentUser;
      if (!user) { setLoadingHistory(false); return; }
      try {
        const q = query(
          collection(db, 'dassResults'),
          where('userId', '==', user.uid),
          orderBy('timestamp', 'desc'),
          limit(5)
        );
        const snap = await getDocs(q);
        const results: DassScores[] = snap.docs.map((d) => {
          const data = d.data();
          return { d: data.d, a: data.a, s: data.s, timestamp: data.timestamp?.toMillis() ?? 0 };
        });
        setPastResults(results);
      } catch (e) {
        console.error('Error loading DASS history:', e);
      } finally {
        setLoadingHistory(false);
      }
    };
    fetchHistory();
  }, []);

  const currentQuestion = QUESTIONS[currentIndex];
  const isFinished = currentIndex >= QUESTIONS.length;

  const handleAnswer = (value: number) => {
    const updated = { ...answers, [currentQuestion.id]: value };
    setAnswers(updated);
    if (currentIndex < QUESTIONS.length - 1) {
      setTimeout(() => setCurrentIndex((i) => i + 1), 250);
    } else {
      // Last question — compute and save
      const d = QUESTIONS.filter((q) => q.domain === 'd').reduce((sum, q) => sum + (updated[q.id] ?? 0), 0) * SCORE_MULTIPLIER;
      const a = QUESTIONS.filter((q) => q.domain === 'a').reduce((sum, q) => sum + (updated[q.id] ?? 0), 0) * SCORE_MULTIPLIER;
      const s = QUESTIONS.filter((q) => q.domain === 's').reduce((sum, q) => sum + (updated[q.id] ?? 0), 0) * SCORE_MULTIPLIER;
      const newScores: DassScores = { d, a, s, timestamp: Date.now() };
      setScores(newScores);
      setCurrentIndex(QUESTIONS.length);
      saveResults(newScores);
    }
  };

  const saveResults = async (result: DassScores) => {
    const user = auth.currentUser;
    if (!user) return;
    setIsSaving(true);
    try {
      await addDoc(collection(db, 'dassResults'), {
        userId: user.uid,
        d: result.d,
        a: result.a,
        s: result.s,
        timestamp: serverTimestamp(),
      });
      // Prepend to history
      setPastResults((prev) => [result, ...prev].slice(0, 5));
    } catch (e) {
      console.error('Error saving DASS result:', e);
    } finally {
      setIsSaving(false);
    }
  };

  const handleReset = () => {
    setAnswers({});
    setScores(null);
    setCurrentIndex(0);
  };

  const progress = Math.round((Object.keys(answers).length / QUESTIONS.length) * 100);

  // ── Results screen ──────────────────────────────────────────────────────────
  if (isFinished && scores) {
    const domains: Array<{ key: 'depression' | 'anxiety' | 'stress'; score: number; label: Record<'ar'|'en', string> }> = [
      { key: 'depression', score: scores.d, label: { ar: 'الاكتئاب', en: 'Depression' } },
      { key: 'anxiety',    score: scores.a, label: { ar: 'القلق', en: 'Anxiety' } },
      { key: 'stress',     score: scores.s, label: { ar: 'التوتر', en: 'Stress' } },
    ];

    return (
      <div className="max-w-xl mx-auto space-y-6 py-4 animate-in fade-in duration-500">
        <div className="text-center">
          <h2 className="text-2xl font-bold text-stone-800 mb-1">{t.dass.results_title}</h2>
          <p className="text-stone-500 text-sm">{t.dass.results_subtitle}</p>
          {isSaving && (
            <p className="text-xs text-stone-400 mt-2 flex items-center justify-center gap-1">
              <Loader2 size={12} className="animate-spin" /> {t.dass.saving}
            </p>
          )}
        </div>

        <div className="space-y-4">
          {domains.map(({ key, score, label }) => {
            const sev = getSeverity(key, score, language);
            const pct = Math.min((score / 42) * 100, 100);
            return (
              <div key={key} className="bg-white rounded-2xl p-5 border border-stone-200 shadow-sm">
                <div className="flex justify-between items-center mb-3">
                  <span className="font-semibold text-stone-700">{label[language]}</span>
                  <span className={cn('text-sm font-bold', sev.color)}>{sev.label}</span>
                </div>
                <div className="h-2 bg-stone-100 rounded-full overflow-hidden">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${pct}%` }}
                    transition={{ duration: 0.8, ease: 'easeOut' }}
                    className="h-full bg-primary-500 rounded-full"
                  />
                </div>
                <div className="flex justify-between mt-1.5">
                  <span className="text-xs text-stone-400">{t.dass.score}: {score}</span>
                  <span className="text-xs text-stone-400">{t.dass.max}: 42</span>
                </div>
              </div>
            );
          })}
        </div>

        <p className="text-xs text-stone-400 text-center leading-relaxed px-4">
          {t.dass.disclaimer}
        </p>

        {/* Past Results Trend */}
        {pastResults.length > 1 && (
          <div className="bg-white rounded-2xl p-5 border border-stone-200 shadow-sm">
            <div className="flex items-center gap-2 mb-4">
              <TrendingUp size={16} className="text-primary-500" />
              <h3 className="font-semibold text-stone-700 text-sm">{t.dass.history_title}</h3>
            </div>
            {loadingHistory ? (
              <div className="flex justify-center py-3">
                <Loader2 size={16} className="animate-spin text-stone-400" />
              </div>
            ) : (
              <div className="space-y-2">
                {pastResults.slice(0, 5).map((r, i) => (
                  <div key={i} className="flex justify-between text-xs text-stone-500">
                    <span>{new Date(r.timestamp).toLocaleDateString()}</span>
                    <span>D:{r.d} A:{r.a} S:{r.s}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <button
          onClick={handleReset}
          className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl border border-stone-200 text-stone-600 hover:bg-stone-50 transition-colors font-medium"
        >
          <RotateCcw size={16} />
          {t.dass.retake}
        </button>
      </div>
    );
  }

  // ── Question screen ─────────────────────────────────────────────────────────
  return (
    <div className="max-w-xl mx-auto space-y-6 py-4 animate-in fade-in duration-500">
      {/* Progress */}
      <div>
        <div className="flex justify-between text-sm text-stone-500 mb-2">
          <span>{t.dass.question} {Math.min(currentIndex + 1, QUESTIONS.length)} / {QUESTIONS.length}</span>
          <span>{progress}%</span>
        </div>
        <div className="h-2 bg-stone-100 rounded-full overflow-hidden">
          <motion.div
            animate={{ width: `${progress}%` }}
            className="h-full bg-primary-500 rounded-full transition-all duration-300"
          />
        </div>
      </div>

      {/* Question Card */}
      <AnimatePresence mode="wait">
        <motion.div
          key={currentIndex}
          initial={{ opacity: 0, x: language === 'ar' ? -20 : 20 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: language === 'ar' ? 20 : -20 }}
          transition={{ duration: 0.2 }}
          className="bg-white rounded-2xl p-6 border border-stone-200 shadow-sm"
        >
          <p className="text-base sm:text-lg font-medium text-stone-800 leading-relaxed mb-6 text-center" dir="auto">
            {currentQuestion.text[language]}
          </p>

          <p className="text-xs text-stone-400 text-center mb-4">{t.dass.frequency_prompt}</p>

          <div className="space-y-3">
            {RESPONSE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                onClick={() => handleAnswer(opt.value)}
                className={cn(
                  'w-full text-start p-4 rounded-xl border transition-all font-medium text-sm',
                  answers[currentQuestion.id] === opt.value
                    ? 'bg-primary-50 border-primary-400 text-primary-700 ring-2 ring-primary-400/30'
                    : 'border-stone-200 hover:border-primary-300 hover:bg-primary-50/40 text-stone-700'
                )}
                dir="auto"
              >
                {opt.label[language]}
              </button>
            ))}
          </div>
        </motion.div>
      </AnimatePresence>

      {/* Navigation */}
      <div className="flex gap-3">
        <button
          onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
          disabled={currentIndex === 0}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl border border-stone-200 text-stone-600 hover:bg-stone-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors font-medium text-sm"
        >
          {language === 'ar' ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
          {t.dass.back}
        </button>
        {answers[currentQuestion.id] !== undefined && currentIndex < QUESTIONS.length - 1 && (
          <button
            onClick={() => setCurrentIndex((i) => i + 1)}
            className="flex items-center gap-2 ms-auto px-5 py-2.5 bg-primary-600 hover:bg-primary-700 text-white rounded-xl font-medium text-sm transition-colors"
          >
            {t.dass.next}
            {language === 'ar' ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
          </button>
        )}
      </div>
    </div>
  );
}
