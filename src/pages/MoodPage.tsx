import { useState, useEffect } from 'react';
import { format, subDays, isSameDay } from 'date-fns';
import { motion } from 'motion/react';
import { Bell, Loader2 } from 'lucide-react';
import { useLanguageStore } from '../store/useLanguageStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { translations } from '../translations';
import { db, auth } from '../firebase';
import {
  collection,
  addDoc,
  query,
  where,
  orderBy,
  getDocs,
  serverTimestamp,
} from 'firebase/firestore';
import { triggerHaptic, hapticPatterns } from '../lib/haptics';

interface MoodEntry {
  date: Date;
  mood: number; // 0 = no entry for this day
}

export function MoodPage() {
  const { language } = useLanguageStore();
  const { moodReminderEnabled, moodReminderTime, setMoodReminderEnabled, setMoodReminderTime } =
    useSettingsStore();
  const t = translations[language];

  const MOODS = [
    { value: 1, emoji: '😔', label: t.mood.very_bad, color: 'bg-secondary-100 text-secondary-700' },
    { value: 2, emoji: '🙁', label: t.mood.bad, color: 'bg-orange-100 text-orange-700' },
    { value: 3, emoji: '😐', label: t.mood.okay, color: 'bg-yellow-100 text-yellow-700' },
    { value: 4, emoji: '🙂', label: t.mood.good, color: 'bg-primary-100 text-primary-700' },
    { value: 5, emoji: '😊', label: t.mood.very_good, color: 'bg-teal-100 text-teal-700' },
  ];

  const [selectedMood, setSelectedMood] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [isSaved, setIsSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [history, setHistory] = useState<MoodEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);

  const fetchHistory = async () => {
    const user = auth.currentUser;
    if (!user) {
      setHistoryLoading(false);
      return;
    }

    setHistoryLoading(true);
    try {
      // Order by createdAt DESC so the most recent entry per day wins
      const q = query(
        collection(db, 'moodEntries'),
        where('userId', '==', user.uid),
        orderBy('createdAt', 'desc')
      );

      const snapshot = await getDocs(q);
      const rawEntries: { date: Date; mood: number }[] = [];

      snapshot.forEach((doc) => {
        const data = doc.data();
        if (data.createdAt) {
          rawEntries.push({ date: data.createdAt.toDate(), mood: data.moodValue });
        }
      });

      // Build the last 7 days, picking the MOST RECENT entry for each day.
      // Since rawEntries is sorted desc, the first match is always the latest.
      const last7: MoodEntry[] = Array.from({ length: 7 }, (_, i) => ({
        date: subDays(new Date(), 6 - i), // oldest first for chart order
        mood: 0,
      }));

      for (const day of last7) {
        const match = rawEntries.find((e) => isSameDay(e.date, day.date));
        if (match) day.mood = match.mood;
      }

      setHistory(last7);
    } catch (e) {
      console.error('Error fetching mood history:', e);
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    fetchHistory();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSave = async () => {
    if (!selectedMood || isSaving) return;

    triggerHaptic(hapticPatterns.success);
    setIsSaving(true);

    const user = auth.currentUser;
    if (user) {
      try {
        const moodData: Record<string, unknown> = {
          userId: user.uid,
          moodValue: selectedMood,
          createdAt: serverTimestamp(),
        };
        if (note.trim()) moodData.note = note.trim();
        await addDoc(collection(db, 'moodEntries'), moodData);
      } catch (e) {
        console.error('Error saving mood to Firestore:', e);
      }
    }

    setIsSaved(true);
    setIsSaving(false);

    // Refresh history after saving
    await fetchHistory();

    setTimeout(() => {
      setIsSaved(false);
      setSelectedMood(null);
      setNote('');
    }, 2000);
  };

  return (
    <div className="p-4 sm:p-6 animate-in fade-in duration-500 max-w-2xl mx-auto relative z-0">
      {/* Background tint based on selected mood */}
      <div
        className={`absolute top-0 inset-x-0 h-[60dvh] -z-10 transition-colors duration-700 ease-out opacity-30 rounded-b-[4rem] sm:rounded-b-[8rem] ${
          selectedMood ? MOODS.find((m) => m.value === selectedMood)?.color.split(' ')[0] : 'bg-transparent'
        }`}
      />

      <div className="text-center sm:text-start px-2 mb-6 sm:mb-8 pt-4">
        <h1 className="text-2xl sm:text-3xl font-bold text-stone-800 mb-2">{t.mood.title}</h1>
        <p className="text-stone-500 text-sm sm:text-base">{t.mood.subtitle}</p>
      </div>

      {/* Mood Selector */}
      <div className="bg-white p-5 sm:p-8 rounded-[2rem] border border-stone-200 shadow-sm mb-8">
        <label className="block text-sm sm:text-base font-bold text-stone-800 mb-6 text-center">
          {t.mood.right_now}
        </label>
        <div className="flex justify-between items-center mb-8 gap-2 border-b border-stone-100 pb-8">
          {MOODS.map((mood) => (
            <button
              key={mood.value}
              onClick={() => {
                triggerHaptic(hapticPatterns.light);
                setSelectedMood(mood.value);
              }}
              className={`flex flex-col items-center gap-2 p-2 sm:p-3 rounded-2xl transition-all flex-1 ${
                selectedMood === mood.value
                  ? 'scale-110 bg-stone-50 ring-2 ring-primary-500 ring-offset-2'
                  : 'hover:bg-stone-50 hover:scale-105 opacity-60 grayscale hover:grayscale-0'
              } ${selectedMood === mood.value ? 'grayscale-0 opacity-100' : ''}`}
            >
              <span className="text-3xl sm:text-4xl transition-transform">{mood.emoji}</span>
              <span className="text-[10px] sm:text-xs font-semibold text-stone-600 hidden sm:block whitespace-nowrap">
                {mood.label}
              </span>
            </button>
          ))}
        </div>

        <div className="space-y-4">
          <label className="block text-sm font-semibold text-stone-700">{t.mood.add_note}</label>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t.mood.note_placeholder}
            className="w-full bg-stone-50 border border-stone-200 rounded-2xl p-4 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 transition-all resize-none shadow-inner"
            rows={3}
            maxLength={500}
          />
          <button
            onClick={handleSave}
            disabled={!selectedMood || isSaved || isSaving}
            className="w-full bg-primary-600 hover:bg-primary-700 text-white font-medium py-3.5 sm:py-4 rounded-xl transition-all shadow-md shadow-primary-500/20 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 flex items-center justify-center gap-2"
          >
            {isSaving && <Loader2 size={16} className="animate-spin" />}
            {isSaved ? t.mood.saved : t.mood.save}
          </button>
        </div>
      </div>

      {/* 7-Day History */}
      <div className="mb-8 relative">
        <h2 className="text-xl font-bold text-stone-800 mb-4 px-2">{t.mood.past_7_days}</h2>
        <div className="bg-white border border-stone-200 rounded-[2rem] p-6 shadow-sm overflow-hidden">
          {historyLoading ? (
            <div className="h-36 flex items-center justify-center text-stone-400">
              <Loader2 size={24} className="animate-spin" />
            </div>
          ) : (
            <div className="flex items-end justify-between h-36 gap-2">
              {history.map((day, i) => {
                const currentMood = MOODS.find((m) => m.value === day.mood);
                const heightStr = day.mood > 0 ? `${(day.mood / 5) * 100}%` : '4px';
                return (
                  <div key={i} className="flex flex-col items-center flex-1 gap-3 h-full justify-end group">
                    <motion.div
                      initial={{ height: 0 }}
                      animate={{ height: heightStr }}
                      transition={{ delay: i * 0.1, type: 'spring', stiffness: 100 }}
                      className={`w-full max-w-[28px] rounded-t-xl opacity-80 group-hover:opacity-100 transition-opacity ${
                        currentMood?.color ? currentMood.color.split(' ')[0] : 'bg-stone-100'
                      }`}
                    />
                    <span className="text-[10px] sm:text-xs text-stone-400 font-medium whitespace-nowrap">
                      {format(day.date, 'EEEEE')}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Daily Reminder Settings */}
      <div>
        <h2 className="text-xl font-bold text-stone-800 mb-4 px-2">{t.mood.reminder_title}</h2>
        <div className="bg-white border border-stone-200 rounded-[2rem] p-5 sm:p-6 shadow-sm flex flex-col sm:flex-row items-center gap-5 justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-stone-100 text-stone-600 rounded-full">
              <Bell size={20} />
            </div>
            <div>
              <p className="font-medium text-stone-800">{t.mood.enable_reminder}</p>
              <p className="text-xs text-stone-500 hidden sm:block">{t.mood.reminder_desc}</p>
            </div>
          </div>

          <div className="flex items-center gap-4 w-full sm:w-auto mt-2 sm:mt-0">
            {moodReminderEnabled && (
              <input
                type="time"
                value={moodReminderTime}
                onChange={(e) => setMoodReminderTime(e.target.value)}
                className="px-3 py-2 bg-stone-50 border border-stone-200 rounded-lg text-sm text-stone-700 outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500"
              />
            )}

            <button
              onClick={() => {
                setMoodReminderEnabled(!moodReminderEnabled);
                if (!moodReminderEnabled && 'Notification' in window && Notification.permission !== 'granted') {
                  Notification.requestPermission();
                }
              }}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${
                moodReminderEnabled ? 'bg-primary-600' : 'bg-stone-300'
              }`}
              role="switch"
              aria-checked={moodReminderEnabled}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  moodReminderEnabled
                    ? language === 'ar' ? '-translate-x-6' : 'translate-x-6'
                    : language === 'ar' ? '-translate-x-1' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>
        <p className="text-xs text-stone-400 mt-3 px-2">{t.mood.reminder_browser_note}</p>
      </div>
    </div>
  );
}
