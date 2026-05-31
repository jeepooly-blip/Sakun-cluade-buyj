import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { Message } from '../types';
import { db, auth } from '../firebase';
import {
  collection,
  doc,
  setDoc,
  query,
  orderBy,
  onSnapshot,
  serverTimestamp,
  limit,
} from 'firebase/firestore';

// Maximum messages kept in the context window sent to the AI.
// The full history is still displayed in the UI and stored in Firestore.
export const CONTEXT_WINDOW_SIZE = 40;

interface ChatState {
  messages: Message[];
  isThinking: boolean;
  messageCount: number;
  addMessage: (message: Omit<Message, 'id' | 'createdAt'>) => Promise<string>;
  syncLastMessageToDb: (id: string, content: string) => void;
  setThinking: (thinking: boolean) => void;
  clearChat: () => void;
  incrementMessageCount: () => void;
  initDbSync: () => (() => void);
  getContextWindow: () => Message[];
}

function generateId(): string {
  // Prefer the native crypto API for unguessable IDs
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  // Fallback for environments without crypto.randomUUID
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

export const useChatStore = create<ChatState>()(
  persist(
    (set, get) => ({
      messages: [],
      isThinking: false,
      messageCount: 0,

      addMessage: async (msg) => {
        const id = generateId();
        const newMessage: Message = { ...msg, id, createdAt: Date.now() };

        // Optimistic local update
        set((state) => ({ messages: [...state.messages, newMessage] }));

        // Persist to Firestore if authenticated
        const user = auth.currentUser;
        if (user) {
          try {
            const docRef = doc(db, 'chatSessions', user.uid, 'messages', id);
            await setDoc(docRef, {
              role: msg.role,
              content: msg.content,
              createdAt: serverTimestamp(),
            });

            // Ensure the session document exists
            await setDoc(
              doc(db, 'chatSessions', user.uid),
              { userId: user.uid, title: 'Chat Session', createdAt: serverTimestamp() },
              { merge: true }
            );
          } catch (e) {
            console.error('Firestore write error:', e);
          }
        }

        return id;
      },

      syncLastMessageToDb: (id: string, content: string) => {
        const user = auth.currentUser;
        if (!user) return;
        const docRef = doc(db, 'chatSessions', user.uid, 'messages', id);
        setDoc(docRef, { content }, { merge: true }).catch(console.error);
      },

      incrementMessageCount: () =>
        set((state) => {
          const newCount = state.messageCount + 1;
          const extras: Partial<ChatState> = { messageCount: newCount };

          // Inject a disclaimer every 8 messages
          if (newCount > 0 && newCount % 8 === 0) {
            const disclaimerId = generateId();
            const disclaimerMsg: Message = {
              id: disclaimerId,
              role: 'assistant',
              content:
                '*(تذكير ودي: أنا مساعد ذكاء اصطناعي. بينما أنا هنا لدعمك، لا يمكنني أن أحل محل المساعدة المهنية. إذا شعرت بالإرهاق، يُرجى التواصل مع متخصص.)*',
              createdAt: Date.now(),
            };

            const user = auth.currentUser;
            if (user) {
              setDoc(
                doc(db, 'chatSessions', user.uid, 'messages', disclaimerId),
                { role: disclaimerMsg.role, content: disclaimerMsg.content, createdAt: serverTimestamp() },
                { merge: true }
              ).catch(console.error);
            }

            extras.messages = [...state.messages, disclaimerMsg];
          }
          return extras;
        }),

      setThinking: (thinking) => set({ isThinking: thinking }),

      clearChat: () => set({ messages: [], messageCount: 0 }),

      /**
       * Returns the last CONTEXT_WINDOW_SIZE messages for the API call.
       * The full history remains in state for display.
       */
      getContextWindow: () => {
        const { messages } = get();
        return messages.slice(-CONTEXT_WINDOW_SIZE);
      },

      /**
       * Start listening to Firestore for this user's messages.
       * Returns the unsubscribe function so it can be cleaned up.
       * Uses merge-based deduplication to avoid overwriting optimistic local state.
       */
      initDbSync: () => {
        const user = auth.currentUser;
        if (!user) return () => {};

        const q = query(
          collection(db, 'chatSessions', user.uid, 'messages'),
          orderBy('createdAt', 'asc'),
          limit(200)
        );

        const unsubscribe = onSnapshot(
          q,
          (snapshot) => {
            if (snapshot.empty) return;

            const dbMessages: Message[] = snapshot.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                role: data.role as 'user' | 'assistant',
                content: data.content,
                createdAt: data.createdAt?.toMillis() ?? Date.now(),
              };
            });

            set((state) => {
              const dbIds = new Set(dbMessages.map((m) => m.id));
              // Keep local-only messages (optimistic writes not yet in Firestore)
              const localOnly = state.messages.filter((m) => !dbIds.has(m.id));
              const merged = [...dbMessages, ...localOnly].sort(
                (a, b) => a.createdAt - b.createdAt
              );
              return { messages: merged };
            });
          },
          (error) => {
            console.error('Firestore sync error:', error);
          }
        );

        return unsubscribe;
      },
    }),
    { name: 'sakin-chat-storage' }
  )
);
