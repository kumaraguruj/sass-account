import { DEFAULT_CLIENT_ID } from '../config';
import { getState } from '../store/appStore';
import { clearToken, setSession, setWasSignedIn, storeToken } from '../store/sessionStore';
import { showToast } from '../store/uiStore';

const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

interface TokenResponse { access_token?: string; expires_in?: number | string; error?: string }
interface TokenClient { requestAccessToken(options: { prompt: string }): void }
declare global {
  interface Window {
    google?: { accounts?: { oauth2?: {
      initTokenClient(config: { client_id: string; scope: string; callback: (r: TokenResponse) => void; error_callback: (e: { type?: string }) => void }): TokenClient;
    } } };
  }
}

const GSI_URL = 'https://accounts.google.com/gsi/client';

/** Loads Google's script again if it failed to load with the page, which happens when the page opens on a bad connection. */
export function ensureSignInLoaded(): void {
  if (window.google?.accounts?.oauth2) return;
  document.querySelectorAll(`script[data-retry][src="${GSI_URL}"]`).forEach(s => s.remove());
  const script = Object.assign(document.createElement('script'), { src: GSI_URL, async: true });
  script.dataset.retry = '';
  document.head.append(script);
}

interface SignInOptions {
  /** Started by the app, not asked for by the user: fail quietly. */
  isAutomatic?: boolean;
  chooseAccount?: boolean;
}

/** Opens Google's sign-in popup, then runs `onSignedIn`. Must run while a tap is being handled, or browsers block the popup. */
export function signIn(onSignedIn: () => void, { isAutomatic = false, chooseAccount = false }: SignInOptions = {}): void {
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    ensureSignInLoaded();
    if (!isAutomatic) showToast('Google sign-in is still loading. Please try again in a moment.');
    return;
  }
  setSession({ hasTriedSignIn: true });
  const failed = (message: string) => { if (!isAutomatic) showToast(message, 6000); };
  oauth2.initTokenClient({
    client_id: (getState().oauthClientId || DEFAULT_CLIENT_ID).trim(),
    scope: SHEETS_SCOPE,
    callback: response => {
      if (response.error) {
        failed(`Google sign-in failed: ${response.error}`);
        return;
      }
      if (!response.access_token) return;
      storeToken(response.access_token, Date.now() + (Number(response.expires_in) || 3500) * 1000);
      if (!isAutomatic) showToast('Signed in with Google. Pulling latest data from Google Sheet...');
      onSignedIn();
    },
    error_callback: ({ type }) => failed(type === 'popup_failed_to_open'
      ? 'Your browser blocked the Google sign-in window. Allow pop-ups for this site, then try again.'
      : 'Google sign-in was not finished. Please try again.')
  }).requestAccessToken({ prompt: chooseAccount ? 'select_account' : '' });
}

export function signOut(): void {
  clearToken();
  setWasSignedIn(false);
  showToast('Signed out of Google. Switched to Public Read mode.');
}
