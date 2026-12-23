import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { api, ApiError, onUnauthorized } from './api.ts';

export type SessionState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'signedIn'; email: string }
  | { status: 'failed' };

type Session = {
  state: SessionState;
  /** Asks the API again after a failed load. */
  retry: () => void;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<Session | null>(null);

function hasEmail(value: unknown): value is { email: string } {
  return typeof value === 'object' && value !== null && typeof (value as { email?: unknown }).email === 'string';
}

function isStatus(error: unknown, status: number) {
  return error instanceof ApiError && error.status === status;
}

/**
 * Loads the signed-in user from GET /api/me and shares it with the screens.
 * Sign-in on the API (PR 3) must meet this contract: GET /api/me answers
 * { "email": string } for a signed-in user and 401 for anyone else.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api('/api/me', { signal: controller.signal }).then(
      (me) => {
        setState(hasEmail(me) ? { status: 'signedIn', email: me.email } : { status: 'failed' });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ status: isStatus(error, 401) ? 'signedOut' : 'failed' });
        }
      },
    );
    return () => controller.abort();
  }, [attempt]);

  // Any later 401 means the session ended on the server.
  useEffect(() => onUnauthorized(() => setState({ status: 'signedOut' })), []);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  }, []);

  const signOut = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch (error) {
      // A 401 means the session was already gone, which is what sign-out wants.
      if (!isStatus(error, 401)) {
        throw error;
      }
    }
    setState({ status: 'signedOut' });
  }, []);

  const session = useMemo(() => ({ state, retry, signOut }), [state, retry, signOut]);
  return <SessionContext value={session}>{children}</SessionContext>;
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) {
    throw new Error('useSession needs a SessionProvider above it');
  }
  return session;
}
