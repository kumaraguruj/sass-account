import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { SESSION_TOKEN_KEY } from '../config';
import type { YearMarks } from '../core/newYear';

/** Sign-in and save progress. Not kept between visits, except the token, which lasts for the browser tab. */
export interface Session {
  token: string;
  tokenExpiry: number;
  isPulling: boolean;
  isPushing: boolean;
  lastSavedAt: number;
  lastError: string;
  retryAt: number;
  gaveUp: boolean;
  /** What the last read of the sheet said about its neighbouring years. */
  years: Pick<YearMarks, 'next' | 'previous'>;
}

/** Treat a token as expired slightly early, so a request never starts with one about to lapse. */
const EXPIRY_MARGIN_MS = 10_000;

function loadToken(): Pick<Session, 'token' | 'tokenExpiry'> {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SESSION_TOKEN_KEY) ?? 'null') as { token?: string; expiry?: number } | null;
    if (saved?.token && saved.expiry && Date.now() < saved.expiry - EXPIRY_MARGIN_MS) return { token: saved.token, tokenExpiry: saved.expiry };
  } catch { /* blocked storage or bad data: sign in again */ }
  return { token: '', tokenExpiry: 0 };
}

const store = createStore<Session>()(() => ({
  ...loadToken(), isPulling: false, isPushing: false, lastSavedAt: 0, lastError: '', retryAt: 0, gaveUp: false, years: { next: null, previous: null }
}));

export const getSession = store.getState;
export const setSession = (patch: Partial<Session>): void => store.setState(patch);
export const useSession = <T>(selector: (s: Session) => T): T => useStore(store, selector);

export const isSignedIn = (s: Session = getSession()): boolean => Boolean(s.token) && Date.now() < s.tokenExpiry - EXPIRY_MARGIN_MS;

export function storeToken(token: string, tokenExpiry: number): void {
  setSession({ token, tokenExpiry });
  try { sessionStorage.setItem(SESSION_TOKEN_KEY, JSON.stringify({ token, expiry: tokenExpiry })); } catch { /* blocked storage */ }
}

export function clearToken(): void {
  setSession({ token: '', tokenExpiry: 0 });
  try { sessionStorage.removeItem(SESSION_TOKEN_KEY); } catch { /* blocked storage */ }
}
