import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from './firebase';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  authError: string | null;
  /** Returns a fresh Firebase ID token for use in Authorization headers. */
  getToken: () => Promise<string | null>;
  signInWithGoogle: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  authError: null,
  getToken: async () => null,
  signInWithGoogle: async () => {},
});

export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const getToken = useCallback(async (): Promise<string | null> => {
    const currentUser = auth.currentUser;
    if (!currentUser) return null;
    try {
      return await currentUser.getIdToken();
    } catch {
      return null;
    }
  }, []);

  const signInWithGoogle = useCallback(async () => {
    try {
      const { GoogleAuthProvider, signInWithPopup } = await import('./firebase');
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
      setAuthError(null);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Unknown error';
      console.error('Google Sign-In failed:', msg);
      setAuthError(msg);
    }
  }, []);

  useEffect(() => {
    let unsubscribe: () => void = () => {};

    import('./firebase').then(({ signInAnonymously }) => {
      // Sign in anonymously so Firestore rules have an auth context.
      // Users can later upgrade to Google if they want persistence across devices.
      signInAnonymously(auth).catch((error: unknown) => {
        const code = (error as { code?: string }).code;
        if (
          code === 'auth/admin-restricted-operation' ||
          code === 'auth/operation-not-allowed'
        ) {
          setAuthError(
            'Anonymous authentication is disabled. Please enable it in the Firebase Console (Authentication → Sign-in method → Anonymous).'
          );
        } else {
          console.error('Firebase Anonymous Auth failed:', error);
        }
      });

      unsubscribe = onAuthStateChanged(auth, (u) => {
        setUser(u);
        setLoading(false);
      });
    });

    return () => unsubscribe();
  }, []);

  if (loading && !authError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-stone-50 text-stone-500 font-medium">
        Loading Sakin…
      </div>
    );
  }

  return (
    <AuthContext.Provider value={{ user, loading, authError, getToken, signInWithGoogle }}>
      {children}
    </AuthContext.Provider>
  );
}
