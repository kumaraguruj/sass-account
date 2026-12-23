import { signIn } from '../google/auth';
import { getSession, isSignedIn } from '../store/sessionStore';
import { resumeSync } from './engine';

// A Google sign-in lasts an hour, and Google renews it only through a popup,
// which browsers open only while the user is tapping something. So the first
// tap on an ordinary button near the end of the hour, or after it, renews it.
// If that popup is blocked or closed, only the Reconnect button opens another.

const RENEW_BEFORE_MS = 5 * 60 * 1000;
/** Not every button: opening a file or a download also needs the tap for itself. */
const RENEWING_BUTTONS = 'header button, button[type="submit"]';

function renewOnTap(event: MouseEvent): void {
  if (!(event.target instanceof Element) || !event.target.closest(RENEWING_BUTTONS)) return;
  const { wasSignedIn, hasTriedSignIn, tokenExpiry, problem } = getSession();
  if (!wasSignedIn || hasTriedSignIn || problem === 'offline' || !navigator.onLine) return;
  const hadEnded = !isSignedIn();
  if (!hadEnded && tokenExpiry - Date.now() > RENEW_BEFORE_MS) return;
  signIn(() => { if (hadEnded) resumeSync(); }, { isAutomatic: true });
}

export const startRenewal = (): void => document.addEventListener('click', renewOnTap);
