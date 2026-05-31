import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useChatStore } from '../store/useChatStore';
import { Send, User, Bot, Phone, HeartHandshake, Mic } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../lib/utils';
import ReactMarkdown from 'react-markdown';
import { useLanguageStore } from '../store/useLanguageStore';
import { translations } from '../translations';
import { VoiceChatOverlay } from './VoiceChatOverlay';
import { useAuth } from '../AuthProvider';

// Virtual welcome message — displayed in UI only, never stored in state or Firestore
function WelcomeMessage({ language }: { language: 'ar' | 'en' }) {
  const t = translations[language];
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex gap-4 max-w-[85%] sm:max-w-[75%] me-auto"
    >
      <div className="w-8 h-8 shrink-0 rounded-full flex items-center justify-center mt-1 shadow-sm bg-primary-100 text-primary-700">
        <Bot size={16} />
      </div>
      <div
        className="px-5 py-3.5 rounded-2xl md:text-[15px] leading-relaxed shadow-sm break-words bg-white text-stone-800 rounded-ss-sm border border-stone-100"
        dir="auto"
      >
        <div className="markdown-body" dir="auto">
          <ReactMarkdown>{t.chat.welcome_message}</ReactMarkdown>
        </div>
      </div>
    </motion.div>
  );
}

export function ChatInterface() {
  const { messages, isThinking, addMessage, setThinking, incrementMessageCount, initDbSync, getContextWindow } =
    useChatStore();
  const { language } = useLanguageStore();
  const { getToken } = useAuth();
  const t = translations[language];
  const [input, setInput] = useState('');
  const [showCrisisModal, setShowCrisisModal] = useState(false);
  const [showVoiceOverlay, setShowVoiceOverlay] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, isThinking, scrollToBottom]);

  useEffect(() => {
    const unsub = initDbSync();
    return unsub;
  }, [initDbSync]);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!input.trim() || isThinking) return;

    const userMessage = input.trim();
    setInput('');
    await addMessage({ role: 'user', content: userMessage });
    incrementMessageCount();
    setThinking(true);

    try {
      const token = await getToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const response = await fetch('/api/chat', {
        method: 'POST',
        headers,
        // Send only the context window, not the full history, to stay within model limits
        body: JSON.stringify({ messages: getContextWindow() }),
      });

      if (response.status === 429) {
        throw new Error('rate_limit');
      }
      if (response.status === 401) {
        throw new Error('auth_error');
      }
      if (!response.ok) {
        throw new Error('api_error');
      }

      const data = await response.json();
      await addMessage({ role: 'assistant', content: data.text });

      if (data.isCrisis) {
        setShowCrisisModal(true);
      }
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'api_error';
      let content = t.chat.error_generic;
      if (msg === 'rate_limit') content = t.chat.error_rate_limit;
      if (msg === 'auth_error') content = t.chat.error_auth;
      await addMessage({ role: 'assistant', content });
    } finally {
      setThinking(false);
    }
  };

  /**
   * Called when the user clicks "Continue talking" in the crisis modal.
   * Notifies the SERVER (not just the client) that crisis resources were shown
   * and the user has chosen to continue. The server records this for 30 minutes.
   */
  const handleCrisisAcknowledge = async () => {
    setShowCrisisModal(false);
    try {
      const token = await getToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      await fetch('/api/crisis-acknowledge', { method: 'POST', headers });
    } catch {
      // Non-fatal — the UI proceeds regardless
      console.warn('Could not record crisis acknowledgment');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="flex flex-col h-full bg-stone-50 text-stone-900 overflow-hidden relative">
      {/* Crisis Modal */}
      <AnimatePresence>
        {showCrisisModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-50 bg-stone-900/40 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6"
          >
            <motion.div
              initial={{ scale: 0.95, y: 10 }}
              animate={{ scale: 1, y: 0 }}
              className="bg-white max-w-lg w-full rounded-3xl p-6 shadow-2xl border border-secondary-100 max-h-full overflow-y-auto"
            >
              <div className="flex justify-center mb-4 text-secondary-500">
                <HeartHandshake size={48} strokeWidth={1.5} />
              </div>
              <h2 className="text-2xl font-bold text-center text-stone-800 mb-2">
                {t.chat.crisis_modal.title}
              </h2>
              <p className="text-center text-stone-600 mb-8 leading-relaxed">
                {t.chat.crisis_modal.message}
              </p>

              <div className="space-y-3 mb-8">
                <a
                  href="tel:110"
                  className="flex items-center justify-between p-4 rounded-2xl bg-secondary-50 border border-secondary-100 hover:border-secondary-300 transition-colors"
                >
                  <div className="flex items-center gap-3 text-secondary-700">
                    <Phone size={20} />
                    <div>
                      <div className="font-bold text-lg leading-tight">110</div>
                      <div className="text-xs font-medium text-secondary-600/80">
                        {t.chat.crisis_modal.family_protection}
                      </div>
                    </div>
                  </div>
                </a>
                <a
                  href="tel:0795785095"
                  className="flex items-center justify-between p-4 rounded-2xl bg-secondary-50 border border-secondary-100 hover:border-secondary-300 transition-colors"
                >
                  <div className="flex items-center gap-3 text-secondary-700">
                    <Phone size={20} />
                    <div>
                      <div className="font-bold text-lg leading-tight">0795785095</div>
                      <div className="text-xs font-medium text-secondary-600/80">
                        {t.chat.crisis_modal.imc_relax}
                      </div>
                    </div>
                  </div>
                </a>
                <a
                  href="tel:911"
                  className="flex items-center justify-between p-4 rounded-2xl bg-secondary-50 border border-secondary-100 hover:border-secondary-300 transition-colors"
                >
                  <div className="flex items-center gap-3 text-secondary-700">
                    <Phone size={20} />
                    <div>
                      <div className="font-bold text-lg leading-tight">911</div>
                      <div className="text-xs font-medium text-secondary-600/80">
                        {t.chat.crisis_modal.civil_defense}
                      </div>
                    </div>
                  </div>
                </a>
              </div>

              <div className="flex gap-3">
                {/* "Continue" calls the server to record acknowledgment */}
                <button
                  onClick={handleCrisisAcknowledge}
                  className="flex-1 py-3 text-sm font-medium text-stone-500 hover:bg-stone-50 rounded-xl transition-colors outline-none"
                >
                  {t.chat.crisis_modal.continue}
                </button>
                <a
                  href="tel:110"
                  className="flex-1 flex justify-center items-center py-3 bg-secondary-600 hover:bg-secondary-700 text-white font-medium rounded-xl transition-colors"
                >
                  {t.chat.crisis_modal.call_now}
                </a>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Header */}
      <div className="bg-white/80 backdrop-blur-md border-b border-stone-200 px-6 py-4 flex items-center justify-between sticky top-0 z-10 shrink-0">
        <div className="flex flex-col gap-1 items-start">
          <img
            src={
              language === 'ar'
                ? 'https://res.cloudinary.com/dem7bucxg/image/upload/v1779995055/logo-arabic_gzapaa.png'
                : 'https://res.cloudinary.com/dem7bucxg/image/upload/v1779995055/logo-english_d46cwe.png'
            }
            alt="Sakin Logo"
            className="max-h-8 w-auto object-contain"
          />
          <p className="text-sm font-medium text-primary-600/80">{t.chat.anonymous_support}</p>
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-8 space-y-8 scroll-smooth">
        <AnimatePresence initial={false}>
          {/* Render virtual welcome message when there are no real messages yet */}
          {messages.length === 0 && <WelcomeMessage key="welcome" language={language} />}

          {messages.map((message) => (
            <motion.div
              key={message.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className={cn(
                'flex gap-4 max-w-[85%] sm:max-w-[75%]',
                message.role === 'user' ? 'ms-auto flex-row-reverse' : 'me-auto'
              )}
            >
              <div
                className={cn(
                  'w-8 h-8 shrink-0 rounded-full flex items-center justify-center mt-1 shadow-sm',
                  message.role === 'user'
                    ? 'bg-primary-600 text-white'
                    : 'bg-primary-100 text-primary-700'
                )}
              >
                {message.role === 'user' ? <User size={16} /> : <Bot size={16} />}
              </div>

              <div
                className={cn(
                  'px-5 py-3.5 rounded-2xl md:text-[15px] leading-relaxed shadow-sm break-words',
                  message.role === 'user'
                    ? 'bg-primary-600 text-white rounded-se-sm'
                    : 'bg-white text-stone-800 rounded-ss-sm border border-stone-100'
                )}
                dir="auto"
              >
                {message.role === 'assistant' ? (
                  <div className="markdown-body" dir="auto">
                    <ReactMarkdown>{message.content}</ReactMarkdown>
                  </div>
                ) : (
                  <span className="whitespace-pre-wrap" dir="auto">
                    {message.content}
                  </span>
                )}
              </div>
            </motion.div>
          ))}

          {isThinking && (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex gap-4 max-w-[85%] me-auto"
            >
              <div className="w-8 h-8 shrink-0 rounded-full flex items-center justify-center mt-1 shadow-sm bg-primary-100 text-primary-700">
                <Bot size={16} />
              </div>
              <div className="px-5 py-3.5 rounded-2xl bg-white text-stone-800 rounded-ss-sm border border-stone-100 shadow-sm flex items-center gap-1.5 h-[52px]">
                <div className="w-1.5 h-1.5 bg-primary-600/50 rounded-full animate-bounce [animation-delay:-0.3s]" />
                <div className="w-1.5 h-1.5 bg-primary-600/50 rounded-full animate-bounce [animation-delay:-0.15s]" />
                <div className="w-1.5 h-1.5 bg-primary-600/50 rounded-full animate-bounce" />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="p-4 bg-white/50 backdrop-blur-md border-t border-stone-200 shrink-0">
        <form
          onSubmit={handleSend}
          className="max-w-4xl mx-auto relative flex items-end gap-2 bg-white rounded-2xl p-2 shadow-sm border border-stone-200 focus-within:ring-2 focus-within:ring-primary-500/20 focus-within:border-primary-300 transition-all"
        >
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t.chat.placeholder}
            className="w-full max-h-32 min-h-[44px] bg-transparent resize-none outline-none py-2.5 px-4 text-[15px] placeholder-stone-400"
            rows={1}
            disabled={isThinking}
            dir="auto"
          />
          <button
            type="button"
            onClick={() => setShowVoiceOverlay(true)}
            disabled={isThinking}
            className="shrink-0 w-[44px] h-[44px] text-stone-500 rounded-xl flex items-center justify-center hover:bg-stone-100 hover:text-primary-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            aria-label="Start Voice Chat"
          >
            <Mic size={20} strokeWidth={2.5} />
          </button>
          <button
            type="submit"
            disabled={!input.trim() || isThinking}
            className="shrink-0 w-[44px] h-[44px] bg-primary-600 text-white rounded-xl flex items-center justify-center hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            aria-label="Send message"
          >
            <Send
              size={18}
              strokeWidth={2.5}
              className={cn('me-0.5', language === 'ar' ? '-scale-x-100' : '')}
            />
          </button>
        </form>
        <div className="text-center mt-3">
          <p className="text-xs text-stone-400 font-medium tracking-wide">{t.chat.disclaimer}</p>
        </div>
      </div>

      {showVoiceOverlay && <VoiceChatOverlay onClose={() => setShowVoiceOverlay(false)} />}
    </div>
  );
}
