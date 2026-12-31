'use client';

import {useCallback, useEffect, useState} from 'react';
import {
  AuthApiError,
  clearStoredTokens,
  fetchCurrentUser,
  readStoredTokens,
  subscribeToAuthState,
  type AuthUser
} from '@/lib/auth';

export type AuthSessionStatus = 'loading' | 'guest' | 'authenticated';

export interface AuthSession {
  user: AuthUser | null;
  status: AuthSessionStatus;
  reload: () => void;
}

export function useAuthSession(): AuthSession {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [status, setStatus] = useState<AuthSessionStatus>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let isCancelled = false;
    const sync = async () => {
      if (readStoredTokens() === null) {
        setUser(null);
        setStatus('guest');
        return;
      }
      setStatus('loading');
      try {
        const currentUser = await fetchCurrentUser();
        if (!isCancelled) {
          setUser(currentUser);
          setStatus('authenticated');
        }
      } catch (error) {
        if (isCancelled) {
          return;
        }
        // A rejected token pair is dropped, otherwise a temporary outage keeps the guest view.
        if (error instanceof AuthApiError && error.status === 401) {
          clearStoredTokens();
        }
        setUser(null);
        setStatus('guest');
      }
    };

    void sync();
    const unsubscribe = subscribeToAuthState(() => {
      void sync();
    });
    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith('handmade-market.')) {
        void sync();
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      isCancelled = true;
      unsubscribe();
      window.removeEventListener('storage', handleStorage);
    };
  }, [attempt]);

  const reload = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  return {user, status, reload};
}
