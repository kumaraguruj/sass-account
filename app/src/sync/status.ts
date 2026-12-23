import { isWriteBlocked } from '../config';
import { formatClock } from '../core/format';
import { currentSheetId, hasUnsyncedChanges, useAppState } from '../store/appStore';
import { isSignedIn, useSession } from '../store/sessionStore';

export interface SyncStatus { text: string; tone: 'idle' | 'ok' | 'busy' | 'warn' | 'error'; detail: string }

/** One status for the header pill and the activity panel. */
export function useSyncStatus(): SyncStatus {
  const s = useSession(v => v);
  const dirty = useAppState(hasUnsyncedChanges);
  const isBlocked = useAppState(v => isWriteBlocked(currentSheetId(v)));
  if (s.isPushing) return { text: 'Saving…', tone: 'busy', detail: 'Saving your changes to the Google Sheet.' };
  if (isBlocked) {
    return dirty
      ? { text: 'Preview: kept on this device', tone: 'warn', detail: 'The preview never writes to the live sheet. Your changes stay in this browser.' }
      : { text: 'Preview: read only', tone: 'idle', detail: 'Reading the live sheet. The preview never writes to it.' };
  }
  if (s.problem === 'offline') {
    return { text: dirty ? 'Offline · not saved' : 'Offline', tone: 'error', detail: 'No connection to Google Sheets. Changes are kept on this device and saved when it returns.' };
  }
  if (!isSignedIn(s)) {
    return dirty
      ? { text: 'Saved on this device only', tone: 'warn', detail: 'Your changes are kept in this browser. Sign in with Google to save them to the sheet.' }
      : { text: 'Sync: Public Read', tone: 'idle', detail: 'Reading the public sheet. Sign in with Google to make changes.' };
  }
  if (dirty && s.lastError) {
    const retry = !s.gaveUp && s.retryAt > Date.now() ? `Retrying at ${formatClock(s.retryAt)}.` : 'Tap Save now to try again.';
    return {
      text: s.gaveUp ? 'Not saved · tap to retry' : 'Not saved · retrying',
      tone: 'error',
      detail: `Last save failed: ${s.lastError}. Your changes are kept on this device. ${retry}`
    };
  }
  if (dirty) return { text: 'Unsaved changes', tone: 'warn', detail: 'Changes on this device will be saved to the sheet in a moment.' };
  if (s.lastSavedAt) return { text: `Saved ${formatClock(s.lastSavedAt)}`, tone: 'ok', detail: `All changes saved to the sheet at ${formatClock(s.lastSavedAt)}.` };
  return { text: 'Sync: Two-Way Live', tone: 'ok', detail: 'Signed in. Changes save to the sheet automatically.' };
}
