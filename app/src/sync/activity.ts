import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { ACTIVITY_QUEUE_KEY, ACTIVITY_RECENT_KEY, DEVICE_NAME_KEY } from '../config';
import { localTimestamp } from '../core/format';
import { describeSyncItem, type SyncChange } from '../core/merge';
import { TAB_NAMES } from '../core/sheetRows';
import { addTab, appendRows, HttpError } from '../google/sheets';
import { currentSheetId } from '../store/appStore';
import { isSignedIn } from '../store/sessionStore';

// Each save appends the rows it added to or removed from the sheet to the
// "Activity Log" tab, so a missing row can be traced to the save that removed
// it. Log rows wait on this device until the append succeeds, and a failed
// append never fails the save itself.

export const ACTIVITY_TAB = 'Activity Log';
const HEADER = ['Time', 'Device', 'Action', 'Book', 'Date', 'Details', 'Amount', 'Rows in book after save'];
const QUEUE_MAX = 2000;
const RECENT_MAX = 100;

/** Time, device, action, book, date, details, amount, rows in the book after the save. */
export type ActivityRow = [string, string, string, string, string, string, number, number];

function readRows(key: string): ActivityRow[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return Array.isArray(rows) ? rows as ActivityRow[] : [];
  } catch {
    return [];
  }
}

const store = createStore<{ queue: ActivityRow[]; recent: ActivityRow[] }>()(() => ({
  queue: readRows(ACTIVITY_QUEUE_KEY),
  recent: readRows(ACTIVITY_RECENT_KEY)
}));
export const useActivity = () => useStore(store);

function setRows(patch: { queue?: ActivityRow[]; recent?: ActivityRow[] }): void {
  store.setState(patch);
  try {
    if (patch.queue) localStorage.setItem(ACTIVITY_QUEUE_KEY, JSON.stringify(patch.queue));
    if (patch.recent) localStorage.setItem(ACTIVITY_RECENT_KEY, JSON.stringify(patch.recent));
  } catch { /* storage full: the log is best effort */ }
}

function defaultDeviceName(): string {
  const kinds: [RegExp, string][] = [
    [/Android/i, 'Android phone'], [/iPhone|iPad|iPod/i, 'iPhone/iPad'], [/Windows/i, 'Windows PC'],
    [/Macintosh|Mac OS/i, 'Mac'], [/Linux/i, 'Linux PC']
  ];
  const kind = kinds.find(([re]) => re.test(navigator.userAgent))?.[1] ?? 'Browser';
  return `${kind} ${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
}

/** Saves the name shown in the log and returns it. A blank name becomes a default one. */
export function setDeviceName(name: string): string {
  const clean = name.trim().slice(0, 40) || defaultDeviceName();
  try { localStorage.setItem(DEVICE_NAME_KEY, clean); } catch { /* private mode */ }
  return clean;
}

export function getDeviceName(): string {
  let saved = '';
  try { saved = (localStorage.getItem(DEVICE_NAME_KEY) ?? '').trim(); } catch { /* private mode */ }
  return saved || setDeviceName('');
}

export function queueActivity(changes: SyncChange[]): void {
  if (!changes.length) return;
  const at = localTimestamp();
  const device = getDeviceName();
  const rows = changes.map(({ tab, action, item, total }): ActivityRow => {
    const { date, details, amount } = describeSyncItem(tab, item);
    return [at, device, action, TAB_NAMES[tab], date, details, amount, total];
  });
  const { queue, recent } = store.getState();
  setRows({ queue: [...queue, ...rows].slice(-QUEUE_MAX), recent: [...rows.reverse(), ...recent].slice(0, RECENT_MAX) });
}

export async function createActivityTab(sheetId: string): Promise<void> {
  if (await addTab(sheetId, ACTIVITY_TAB)) await appendRows(sheetId, ACTIVITY_TAB, [HEADER]);
}

let isFlushing = false;

/** Sends waiting log rows to the sheet. Never throws. */
export async function flushActivityLog(): Promise<void> {
  const { queue } = store.getState();
  if (isFlushing || !isSignedIn() || !queue.length) return;
  isFlushing = true;
  const sheetId = currentSheetId();
  try {
    try {
      await appendRows(sheetId, ACTIVITY_TAB, queue);
    } catch (err) {
      if (!(err instanceof HttpError) || err.status !== 400) throw err;
      // The range does not parse because the tab does not exist yet.
      await createActivityTab(sheetId);
      await appendRows(sheetId, ACTIVITY_TAB, queue);
    }
    // Rows queued while the append ran stay for the next flush.
    setRows({ queue: store.getState().queue.slice(queue.length) });
  } catch (err) {
    console.warn('Activity log not written yet; will retry on the next save.', err);
  } finally {
    isFlushing = false;
  }
}
