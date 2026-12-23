import { DEFAULT_CLIENT_ID } from '../config';
import { getState } from '../store/appStore';
import { clearToken, storeToken } from '../store/sessionStore';
import { showToast } from '../store/uiStore';

const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

interface TokenResponse { access_token?: string; expires_in?: number | string; error?: string }
interface TokenClient { requestAccessToken(options: { prompt: string }): void }
declare global {
  interface Window {
    google?: { accounts?: { oauth2?: {
      initTokenClient(config: { client_id: string; scope: string; callback: (r: TokenResponse) => void }): TokenClient;
    } } };
  }
}

/** Opens Google's sign-in popup, then runs `onSignedIn`. */
export function signIn(onSignedIn: () => void): void {
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    showToast('Google Identity Services not loaded yet. Please try again.');
    return;
  }
  oauth2.initTokenClient({
    client_id: (getState().oauthClientId || DEFAULT_CLIENT_ID).trim(),
    scope: SHEETS_SCOPE,
    callback: response => {
      if (response.error) {
        showToast(`Google sign-in failed: ${response.error}`);
        return;
      }
      if (!response.access_token) return;
      storeToken(response.access_token, Date.now() + (Number(response.expires_in) || 3500) * 1000);
      showToast('Signed in with Google. Pulling latest data from Google Sheet...');
      onSignedIn();
    }
  }).requestAccessToken({ prompt: '' });
}

export function signOut(): void {
  clearToken();
  showToast('Signed out of Google. Switched to Public Read mode.');
}
