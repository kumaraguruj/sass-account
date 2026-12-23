import { HttpError, NetworkError } from '../google/sheets';
import { hasUnsyncedChanges, useAppState } from '../store/appStore';
import { getSession, isSignedIn, setSession, subscribeSession, useSession, type Session } from '../store/sessionStore';
import { isAnyModalOpen, showToast } from '../store/uiStore';

// Whether this device can reach the Google Sheet. The sync engine reports how
// each request went; the alert under the header shows what is wrong.

/** One "too many requests" or server error is normal and passes. This many in a row is not. */
const FAILURES_BEFORE_ALERT = 3;

export function reportConnected(): void {
  const { problem, failures } = getSession();
  if (problem || failures) setSession({ problem: '', failures: 0 });
}

export function reportFailure(err: unknown): void {
  if (err instanceof NetworkError) {
    // Signed out, a private sheet fails in the same way as a lost connection.
    if (isSignedIn() || !navigator.onLine) setSession({ problem: 'offline' });
  } else if (err instanceof HttpError && isSignedIn()) {
    if (err.status === 403 || err.status === 404) setSession({ problem: 'denied' });
    else if (err.status === 429 || err.status >= 500) {
      const failures = getSession().failures + 1;
      setSession(failures >= FAILURES_BEFORE_ALERT ? { failures, problem: 'failing' } : { failures });
    }
  }
}

type AlertKind = 'offline' | 'signedOut' | 'denied' | 'failing' | 'notSaved';
export interface ConnectionAlert { kind: AlertKind; title: string; detail: string; action: string }

const lostConnection = (s: Session): Exclude<AlertKind, 'notSaved'> | null => {
  if (s.problem === 'offline') return 'offline';
  if (!isSignedIn(s)) return s.wasSignedIn ? 'signedOut' : null;
  return s.problem || null;
};

/** What to tell the user, or null while all is well. */
export function useConnectionAlert(): ConnectionAlert | null {
  const s = useSession(v => v);
  const dirty = useAppState(hasUnsyncedChanges);
  const kind = lostConnection(s) ?? (dirty && s.gaveUp ? 'notSaved' : null);
  const kept = dirty ? 'Your unsaved changes are kept on this device' : 'New entries will be kept on this device';
  switch (kind) {
    case null: return null;
    case 'offline': return { kind, title: 'No connection to Google Sheets.', detail: `${kept}. Reconnecting automatically.`, action: 'Try now' };
    case 'signedOut': return { kind, title: 'Your Google sign-in has ended.', detail: `${kept} until you reconnect.`, action: 'Reconnect' };
    case 'denied': return { kind, title: "Google can't open the sheet with this account.", detail: `${kept}. Check that the sheet is shared with you, or use another account.`, action: 'Change account' };
    case 'failing': return { kind, title: 'Google Sheets is not answering.', detail: `${kept}. Trying again automatically.`, action: 'Try now' };
    case 'notSaved': return { kind, title: 'Your last changes are not in the sheet.', detail: `They are kept on this device. ${s.lastError}.`, action: 'Save now' };
  }
}

/** Says so when the connection is lost behind an open form, which covers the alert, and when it is back. */
export function announceConnection(): void {
  let before = lostConnection(getSession());
  subscribeSession(s => {
    const now = lostConnection(s);
    if (now === before) return;
    if (now && isAnyModalOpen()) {
      showToast(now === 'signedOut'
        ? 'Your Google sign-in has ended. Entries are kept on this device until you reconnect.'
        : 'Connection to Google Sheets lost. Entries are kept on this device.', 6000);
    } else if (before && isSignedIn(s) && !now) showToast('Connected to Google Sheets again.');
    before = now;
  });
}
