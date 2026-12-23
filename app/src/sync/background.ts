import { APP_VERSION } from '../config';
import { hasUnsyncedChanges } from '../store/appStore';
import { getSession, isSignedIn } from '../store/sessionStore';
import { isAnyModalOpen, showToast } from '../store/uiStore';
import { pull, scheduleAutoSave } from './engine';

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
  if (hasUnsyncedChanges() && isSignedIn()) scheduleAutoSave('Unsaved changes');
  else void pull(true);
  setInterval(() => { if (isSignedIn() && !isAnyModalOpen()) void pull(true); }, PULL_EVERY_MS);
  setInterval(() => { void checkForNewVersion(); }, CHECK_VERSION_EVERY_MS);
  // A tab opened before a release asks for a chart or PDF file that is no longer published.
  window.addEventListener('vite:preloadError', () => { void checkForNewVersion(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void checkForNewVersion();
  });
}
