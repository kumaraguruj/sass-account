import { APP_VERSION } from '../config';
import { hasUnsyncedChanges } from '../store/appStore';
import { getSession, isSignedIn, setSession, setWasSignedIn } from '../store/sessionStore';
import { isAnyModalOpen, showToast } from '../store/uiStore';
import { ensureSignInLoaded } from '../google/auth';
import { announceConnection } from './connection';
import { checkConnection, pull, scheduleAutoSave } from './engine';
import { startRenewal } from './renewal';

const PULL_EVERY_MS = 5000;
const CHECK_VERSION_EVERY_MS = 10 * 60 * 1000;

/** Reloads an open tab when another version of the app is live, so no device keeps running an old one for days. */
async function checkForNewVersion(): Promise<void> {
  try {
    const res = await fetch(`${location.pathname}?v=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const live = (await res.text()).match(/const APP_VERSION = '([^']+)'/)?.[1];
    if (!live || live === APP_VERSION) return;
    if (!hasUnsyncedChanges() && !isAnyModalOpen() && !getSession().isPushing) location.reload();
    else showToast('A newer version of this app is available. Reload the page once your changes are saved.', 8000);
  } catch { /* offline: try again later */ }
}

/** The first pull or save, then the timers. Called once, when the app starts. */
export function startBackgroundSync(): void {
  if (isSignedIn()) setWasSignedIn(true); // signed in before this was remembered
  announceConnection();
  startRenewal();
  if (hasUnsyncedChanges() && isSignedIn()) scheduleAutoSave('Unsaved changes');
  else void pull(true);
  setInterval(() => { void checkConnection(); }, PULL_EVERY_MS);
  window.addEventListener('offline', () => setSession({ problem: 'offline' }));
  window.addEventListener('online', () => {
    ensureSignInLoaded();
    void checkConnection();
  });
  setInterval(() => { void checkForNewVersion(); }, CHECK_VERSION_EVERY_MS);
  // A tab opened before a release asks for a chart or PDF file that is no longer published.
  window.addEventListener('vite:preloadError', () => { void checkForNewVersion(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    void checkConnection();
    void checkForNewVersion();
  });
}
