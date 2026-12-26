import { isWriteBlocked } from '../config';
import { diffSyncItems, keepLocalIds, mergeSyncItems, syncKey, unsavedChanges, type SyncChange } from '../core/merge';
import { isDatedFrom, marksRange, NO_MARKS, parseMarks, recordDate, yearOfLink, type YearMarks } from '../core/newYear';
import { parseBookRows, parseChequeRows, parseCollectionRows } from '../core/parse';
import { newRowId, SPECIAL, STREET } from '../core/records';
import { buildTabRanges, INITIAL_LAYOUT, TAB_NAMES, type ValueRange } from '../core/sheetRows';
import type { AppState, BookCollection, Cheque, Entry, SheetLayout, SheetRows, SyncBase, SyncItem, SyncTab, TabItems, Unsaved } from '../core/types';
import { signIn } from '../google/auth';
import { HttpError, NetworkError, readRanges, readTab, writeRanges } from '../google/sheets';
import { currentSheetId, getState, hasUnsyncedChanges, update } from '../store/appStore';
import { clearToken, getSession, isSignedIn, setSession } from '../store/sessionStore';
import { isAnyModalOpen, showToast } from '../store/uiStore';
import { ACTIVITY_TAB, createActivityTab, flushActivityLog, queueActivity } from './activity';
import { reportConnected, reportFailure } from './connection';

// Two-way sync with the Google Sheet. The sheet is the source of truth: a
// pull replaces this device's rows, or merges when it has unsaved changes, and
// a push re-reads every tab, merges, and writes all tabs in one request. The
// merge itself is in core/merge.ts.

const SYNC_TABS: readonly SyncTab[] = ['bank', 'cash', 'cheques', 'street', 'special'];
const tabNames = (tabs: SyncTab[], separator: string) => tabs.map(t => TAB_NAMES[t]).join(separator);
const sleep = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });
const errorText = (err: unknown) => (err instanceof Error ? err.message : '');
const clockNow = () => new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

/** Tabs the user deleted rows from, or replaced, since the last save. Only these may be written down to zero rows. */
export const userDeletedFrom: Record<SyncTab, boolean> = { bank: false, cash: false, cheques: false, street: false, special: false };

let layout: SheetLayout = INITIAL_LAYOUT;
export const getLayout = (): SheetLayout => layout;

// ---- This device's rows, by tab --------------------------------------------

type Items = Partial<{ [T in SyncTab]: TabItems[T][] }>;

function localItems(tab: SyncTab): SyncItem[] {
  const s = getState();
  switch (tab) {
    case 'bank': return s.entries.filter(e => e.book !== 'Cash');
    case 'cash': return s.entries.filter(e => e.book === 'Cash');
    case 'cheques': return s.cheques;
    case 'street': return s.bookCollections.filter(b => b.stream !== SPECIAL);
    case 'special': return s.bookCollections.filter(b => b.stream === SPECIAL);
  }
}

/** The state change that puts new rows in place for the given tabs. */
function itemsPatch(next: Items): Partial<AppState> {
  const patch: Partial<AppState> = {};
  if (next.bank || next.cash) {
    patch.entries = [...(next.bank ?? localItems('bank') as Entry[]), ...(next.cash ?? localItems('cash') as Entry[])];
  }
  if (next.cheques) patch.cheques = next.cheques;
  if (next.street || next.special) {
    patch.bookCollections = [
      ...(next.street ?? localItems('street') as BookCollection[]),
      ...(next.special ?? localItems('special') as BookCollection[])
    ];
  }
  return patch;
}

const keysOf = (tab: SyncTab, items: SyncItem[]) => items.map(it => syncKey(tab, it));
const baseKeys = (tab: SyncTab): string[] | null => {
  const keys = getState().syncBase?.[tab];
  return Array.isArray(keys) ? keys : null;
};

// ---- Reading ---------------------------------------------------------------

type TabRead = { ok: true; rows: SheetRows } | { ok: false; error: unknown };
/** `marks` is null when the Activity Log tab could not be read. */
interface SheetRead { tabs: Record<SyncTab, TabRead>; saveIds: string[] | null; marks: YearMarks | null }

// A save reads the sheet, merges, then writes. If another device writes from a
// read made before our write, our rows vanish although our save succeeded. So
// every save also writes its id, in the same request, to a list kept in one
// cell of the Activity Log tab. A later read whose list lacks our id means that
// our save was overwritten, and it is applied again. A device that saw our save
// and then deleted a row keeps our id in the list, so deliberate deletes are
// never undone.
const SAVE_IDS_RANGE = `'${ACTIVITY_TAB}'!J1`;
/** The save ids, then the year marks (core/newYear.ts). */
const META_RANGE = `'${ACTIVITY_TAB}'!J1:M1`;
const SAVE_IDS_MAX = 40;
const OVERLAP_WINDOW_MS = 2 * 60 * 1000;
let hasSaveIdsCell = true;

const byTab = <T>(fn: (tab: SyncTab, i: number) => T) =>
  Object.fromEntries(SYNC_TABS.map((t, i) => [t, fn(t, i)])) as Record<SyncTab, T>;

async function readSheet(sheetId: string): Promise<SheetRead> {
  try {
    const read = await readAllTabs(sheetId);
    const failed = SYNC_TABS.flatMap(t => { const r = read.tabs[t]; return r.ok ? [] : [r.error]; });
    if (failed.length === SYNC_TABS.length) reportFailure(failed[0]);
    else reportConnected();
    return read;
  } catch (err) {
    reportFailure(err);
    throw err;
  }
}

/**
 * Reads all five tabs. Signed in, this is one request: separate reads every
 * few seconds exceeded the Sheets per-minute quota. Throws when the session
 * has expired or the network fails; other failures are reported per tab.
 */
async function readAllTabs(sheetId: string): Promise<SheetRead> {
  if (isSignedIn()) {
    const tabRanges = SYNC_TABS.map(t => `'${TAB_NAMES[t]}'`);
    const fromRanges = (ranges: SheetRows[], saveIds: string[] | null, marks: YearMarks | null): SheetRead => ({
      tabs: byTab((_, i) => ({ ok: true, rows: ranges[i] ?? [] })),
      saveIds, marks
    });
    try {
      if (hasSaveIdsCell) {
        try {
          const ranges = await readRanges(sheetId, [...tabRanges, META_RANGE]);
          const meta = ranges[SYNC_TABS.length]?.[0] ?? [];
          return fromRanges(ranges, String(meta[0] ?? '').split(/\s+/).filter(id => /^s[0-9a-z]+$/.test(id)), parseMarks(meta.slice(1)));
        } catch (err) {
          if (!(err instanceof HttpError) || err.status !== 400) throw err;
          // Most likely the Activity Log tab does not exist yet.
          hasSaveIdsCell = false;
        }
      }
      return fromRanges(await readRanges(sheetId, tabRanges), null, null);
    } catch (error) {
      if (!(error instanceof HttpError) || error.status === 401) throw error;
      // 400: a tab name did not resolve. Read tab by tab instead, so the tabs
      // that do exist still sync.
      if (error.status !== 400) return { tabs: byTab(() => ({ ok: false, error })), saveIds: null, marks: null };
    }
  }
  const settled = await Promise.allSettled(SYNC_TABS.map(t => readTab(sheetId, TAB_NAMES[t])));
  return {
    tabs: byTab((_, i): TabRead => {
      const r = settled[i];
      return r?.status === 'fulfilled' ? { ok: true, rows: r.value } : { ok: false, error: r?.reason };
    }),
    saveIds: null, marks: null
  };
}

/** Turns a tab's rows into records with fresh ids, and remembers the tab's layout and opening balance. */
function parseTab(tab: SyncTab, rows: SheetRows): SyncItem[] {
  if (!rows.length) return [];
  const withNewIds = (items: SyncItem[]) => items.map(it => ({ ...it, id: newRowId() }));
  switch (tab) {
    case 'bank':
    case 'cash': {
      const parsed = parseBookRows(rows, tab === 'bank' ? 'Bank' : 'Cash');
      // A new year can open with 0, so the row counts whatever its amount.
      if (parsed.openingRow !== null) update(tab === 'bank' ? { openingBank: parsed.opening } : { openingCash: parsed.opening });
      if (parsed.openingDate && (tab === 'bank' || !getState().booksStart)) update({ booksStart: parsed.openingDate });
      layout = tab === 'bank'
        ? { ...layout, bankDataStartRow: parsed.dataStartRow }
        : { ...layout, cashDataStartRow: parsed.dataStartRow, cashHeaderRow: parsed.headerRow, cashHasCategoryHeader: parsed.hasCategoryHeader };
      return withNewIds(parsed.entries);
    }
    case 'cheques': {
      const parsed = parseChequeRows(rows);
      layout = { ...layout, chequeDataStartRow: parsed.dataStartRow, chequeHasSNo: parsed.hasSNo };
      return withNewIds(parsed.items);
    }
    case 'street':
    case 'special': {
      const parsed = parseCollectionRows(rows, tab === 'special' ? SPECIAL : STREET);
      layout = { ...layout, [tab]: parsed.layout };
      return withNewIds(parsed.items);
    }
  }
}

// ---- Overlapping saves -----------------------------------------------------

interface RecentSave { id: string; sheetId: string; at: number; base: SyncBase; deletedFrom: SyncTab[] }

/** Saves still young enough to be overwritten by a slower device. */
let recentSaves: RecentSave[] = [];

/** After the local cache is cleared: replaying a save without its rows would delete them. */
export const forgetRecentSaves = (): void => { recentSaves = []; };

/**
 * Checks recent saves against a fresh read. If one was overwritten, moves the
 * sync base back to before it, so the normal merge adds and deletes the same
 * rows again.
 */
function rewindOverwrittenSaves(saveIds: string[] | null): void {
  // No list (signed out, or the cell was cleared): nothing can be concluded.
  if (!saveIds?.length) return;
  const now = Date.now();
  const sheetId = currentSheetId();
  const isYoung = (s: RecentSave) => now - s.at < OVERLAP_WINDOW_MS;
  const onThisSheet = recentSaves.filter(s => s.sheetId === sheetId);
  // An old save may simply have been pushed off the end of a full list.
  const lost = onThisSheet.filter(s => !saveIds.includes(s.id) && (isYoung(s) || saveIds.length < SAVE_IDS_MAX));
  recentSaves = onThisSheet.filter(s => saveIds.includes(s.id) && isYoung(s));
  const oldest = lost[0];
  if (!oldest) return;
  lost.forEach(s => s.deletedFrom.forEach(t => { userDeletedFrom[t] = true; }));
  update({ syncBase: { ...getState().syncBase, ...oldest.base }, hasDirtyLocalChanges: true });
  console.warn("Another device saved at the same moment; applying this device's last changes again.");
  showToast('Another device saved at the same moment. Saving your last changes again.', 5000);
}

// ---- Saves without an answer -----------------------------------------------

/**
 * When the connection drops during a save, the rows may or may not be in the
 * sheet. If a fresh read lists that save's id, they are: move the sync base to
 * after it. Otherwise the next merge would add the same rows a second time.
 */
function settlePendingSave(saveIds: string[] | null): void {
  const { pendingSave, syncBase } = getState();
  if (!pendingSave || pendingSave.sheetId !== currentSheetId() || !saveIds?.includes(pendingSave.id)) return;
  const { before, after } = pendingSave;
  // The original app, or another tab, may have synced this device since.
  const isUnchanged = SYNC_TABS.every(t => !after[t] || JSON.stringify(syncBase?.[t]) === JSON.stringify(before[t]));
  update({ pendingSave: undefined, ...(isUnchanged && { syncBase: { ...syncBase, ...after } }) });
}

// ---- Moving to another sheet -----------------------------------------------

const rememberYears = (marks: YearMarks | null): void => {
  const { next, previous } = marks ?? NO_MARKS;
  setSession({ years: { next, previous } });
};

/** This device's unsaved changes. With `start`, only records dated from then on. */
export function unsavedFrom(start?: string): Unsaved {
  const isWanted = (it: SyncItem) => !start || isDatedFrom(recordDate(it), start);
  const isWantedKey = (key: string) => !start || isDatedFrom(key.match(/\d{4}-\d{2}-\d{2}/)?.[0], start);
  const deleted: SyncBase = {};
  const added = byTab(tab => {
    const changes = unsavedChanges(tab, baseKeys(tab), localItems(tab));
    if (changes.deleted) deleted[tab] = changes.deleted.filter(isWantedKey);
    return changes.added.filter(isWanted);
  });
  return {
    entries: [...added.bank, ...added.cash] as Entry[],
    cheques: added.cheques as Cheque[],
    bookCollections: [...added.street, ...added.special] as BookCollection[],
    deleted
  };
}

/** Nothing was added. Deletions alone never stop a save. */
export const isNothing = (u: Unsaved): boolean => !u.entries.length && !u.cheques.length && !u.bookCollections.length;

/**
 * Points this device at another sheet. Its rows and its memory of the last sync
 * belong to the old sheet, so they go: kept, they would be "restored" into the
 * new one. Only the given unsaved changes come along.
 */
export async function moveToSheet(sheetId: string, unsaved?: Unsaved): Promise<void> {
  // A pull or push that is still running would apply the old sheet's rows.
  while (getSession().isPulling || getSession().isPushing) await sleep(100);
  clearTimeout(autoSaveTimer);
  retries = 0;
  recentSaves = [];
  layout = INITIAL_LAYOUT;
  hasSaveIdsCell = true;
  lastEmptyReads = '';
  SYNC_TABS.forEach(t => { userDeletedFrom[t] = Boolean(unsaved?.deleted[t]?.length); });
  const isDirty = unsaved !== undefined && (!isNothing(unsaved) || SYNC_TABS.some(t => userDeletedFrom[t]));
  rememberYears(null);
  setSession({ lastSavedAt: 0, lastError: '', retryAt: 0, gaveUp: false, problem: '', failures: 0 });
  update({
    sheetId,
    entries: unsaved?.entries ?? [], cheques: unsaved?.cheques ?? [], bookCollections: unsaved?.bookCollections ?? [],
    openingBank: 0, openingCash: 0, booksStart: '', bankCheck: undefined,
    syncBase: unsaved?.deleted ?? {}, pendingSave: undefined, heldForNextYear: undefined,
    hasDirtyLocalChanges: isDirty, hasDirtyBookCollections: isDirty
  });
  await pull();
}

// ---- Pull ------------------------------------------------------------------

let lastEmptyReads = '';

/** Loads the sheet. `silent` is for background pulls: they give way to unsaved changes and open forms. */
export async function pull(silent = false): Promise<void> {
  const { isPulling, isPushing } = getSession();
  // Unsaved changes are merged by the push that saves them.
  if (isPulling || isPushing || (silent && hasUnsyncedChanges())) return;
  setSession({ isPulling: true });
  try {
    const sheetId = currentSheetId();
    const read = await readSheet(sheetId);
    if (currentSheetId() !== sheetId) return;
    // Something may have been saved, or a form opened, while the read ran.
    if (silent && (hasUnsyncedChanges() || isAnyModalOpen())) return;
    applyPull(read, silent);
  } catch (err) {
    console.error('pull:', err);
    if (!silent) showToast(`Sync failed: ${errorText(err) || 'Check network'}`);
  } finally {
    setSession({ isPulling: false });
  }
}

function applyPull(read: SheetRead, silent: boolean): void {
  rememberYears(read.marks);
  settlePendingSave(read.saveIds);
  rewindOverwrittenSaves(read.saveIds);
  const wasDirty = hasUnsyncedChanges();
  const next: Items = {};
  const syncBase: SyncBase = { ...getState().syncBase };
  const emptyReads: SyncTab[] = [];
  let pulledAny = false;

  for (const tab of SYNC_TABS) {
    const result = read.tabs[tab];
    if (!result.ok) {
      console.warn(`${TAB_NAMES[tab]} read failed; keeping local rows.`, result.error);
      continue;
    }
    pulledAny = true;
    const remote = parseTab(tab, result.rows);
    const local = localItems(tab);
    // An empty read while this device has rows is suspect (the tab was wiped):
    // keep the rows, so that a push can restore them.
    if (!remote.length && local.length) {
      emptyReads.push(tab);
      continue;
    }
    Object.assign(next, { [tab]: wasDirty ? mergeSyncItems(tab, remote, baseKeys(tab), local) : keepLocalIds(tab, remote, local) });
    syncBase[tab] = keysOf(tab, remote);
    if (!wasDirty) userDeletedFrom[tab] = false;
  }

  if (!pulledAny) {
    if (!silent) showToast('Could not read sheet tabs. Check sharing permissions or sign in with Google.');
    return;
  }
  update({ ...itemsPatch(next), syncBase, lastRefreshed: clockNow() });

  const emptyNames = tabNames(emptyReads, ' & ');
  const isNewWarning = emptyNames !== lastEmptyReads;
  lastEmptyReads = emptyNames;
  if (emptyReads.length && (isNewWarning || !silent)) {
    showToast(`${emptyNames} looks empty in the sheet. Kept this device's rows: check the sheet, then Push Now to restore them.`, 8000);
  } else if (!silent && !emptyReads.length) {
    showToast(wasDirty
      ? 'Merged latest sheet data with your unsaved changes. Push Now to save them.'
      : 'Synced latest data from Google Sheet.');
  }
  if (wasDirty) scheduleAutoSave('Changes');
}

// ---- Push ------------------------------------------------------------------

export type PushResult = 'ok' | 'busy' | 'retry' | 'error';

export const signInAndPull = (): void => signIn(() => { void pull(); });

/** Saves this device's changes without overwriting anyone else's. */
export async function push(): Promise<PushResult> {
  if (isWriteBlocked(currentSheetId())) {
    showToast('This preview never writes to the live sheet. Set the ID of a copy under Import / Export to try saving.', 6000);
    return 'error';
  }
  if (!isSignedIn()) {
    showToast('Sign in with Google first, then push again.');
    signInAndPull();
    return 'error';
  }
  if (getSession().isPushing) return 'busy';
  setSession({ isPushing: true });
  const wasOffline = getSession().problem === 'offline';
  try {
    for (let waited = 0; getSession().isPulling && waited < 15_000; waited += 200) await sleep(200);
    return await mergeAndWrite(currentSheetId());
  } catch (err) {
    console.error('push:', err);
    const message = errorText(err) || 'Check permissions';
    setSession({ lastError: message });
    // While offline the alert already says so; do not repeat it on every retry.
    if (!wasOffline) showToast(`Push failed: ${message}. Your changes are kept on this device.`, 6000);
    return err instanceof NetworkError || (err instanceof HttpError && (err.status === 429 || err.status >= 500)) ? 'retry' : 'error';
  } finally {
    setSession({ isPushing: false });
  }
}

/** The read a push merges with. Adds the Activity Log tab first if it is missing, since the save ids live there. */
async function readBeforePush(sheetId: string): Promise<SheetRead> {
  const read = await readSheet(sheetId);
  if (hasSaveIdsCell) return read;
  try {
    await createActivityTab(sheetId);
  } catch (err) {
    console.warn('Saving without overlap protection:', err);
    return read;
  }
  hasSaveIdsCell = true;
  return readSheet(sheetId);
}

async function mergeAndWrite(sheetId: string): Promise<PushResult> {
  const { tabs, saveIds, marks } = await readBeforePush(sheetId);
  rememberYears(marks);
  const failed = SYNC_TABS.filter(t => !tabs[t].ok);
  if (failed.length) {
    setSession({ lastError: `Couldn't read ${tabNames(failed, ', ')}` });
    showToast(`Couldn't read ${tabNames(failed, ', ')} first, so nothing was written. Your changes are kept on this device and will be retried.`, 6000);
    return 'retry';
  }

  if (marks?.next && !isNothing(unsavedFrom(yearOfLink(marks.next).start))) {
    const message = `These books are closed. Switch to ${marks.next.label} to save entries dated in that year`;
    setSession({ lastError: message });
    showToast(`${message}. They are kept on this device.`, 8000);
    return 'error';
  }

  settlePendingSave(saveIds);
  rewindOverwrittenSaves(saveIds);
  const deletedFrom = SYNC_TABS.filter(t => userDeletedFrom[t]);
  const baseBefore: SyncBase = {};
  /** This device's rows now include the sheet's, so its base must too, or a retry after a failed write adds them twice. */
  const mergedBase: SyncBase = {};
  const next: Items = {};
  const written: SyncTab[] = [];
  const skipped: SyncTab[] = [];
  const changes: SyncChange[] = [];
  for (const tab of SYNC_TABS) {
    const result = tabs[tab];
    const remote = result.ok ? parseTab(tab, result.rows) : [];
    const local = localItems(tab);
    // Empty in the sheet but not here, and not deleted by the user: write this
    // device's rows back.
    const isWiped = !remote.length && local.length > 0 && !userDeletedFrom[tab];
    const merged = isWiped ? local : mergeSyncItems(tab, remote, baseKeys(tab), local);
    if (!merged.length && remote.length && !userDeletedFrom[tab]) {
      // Never write a tab down to zero rows unless the user deleted them.
      skipped.push(tab);
      Object.assign(next, { [tab]: remote });
      mergedBase[tab] = keysOf(tab, remote);
      continue;
    }
    Object.assign(next, { [tab]: merged });
    written.push(tab);
    baseBefore[tab] = keysOf(tab, remote);
    if (!isWiped) mergedBase[tab] = baseBefore[tab];
    changes.push(...diffSyncItems(tab, remote, merged));
  }
  update({ ...itemsPatch(next), syncBase: { ...getState().syncBase, ...mergedBase } });

  // What this push is about to save; edits made while it runs stay unsaved.
  const snapshot = () => SYNC_TABS.map(t => keysOf(t, localItems(t)).join('\n')).join('\n\n');
  const pushed = snapshot();
  const syncedKeys = Object.fromEntries(written.map(t => [t, keysOf(t, localItems(t))])) as SyncBase;

  const data: ValueRange[] = written.flatMap(t => buildTabRanges(t, getState(), layout));
  if (data.length) {
    const id = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    // Names the sheet these books live in, so that a copy can be told from the original.
    if (marks && marks.own !== sheetId) data.push(marksRange(ACTIVITY_TAB, { ...marks, own: sheetId }));
    if (saveIds) {
      const ids = [...saveIds, id].slice(-SAVE_IDS_MAX);
      data.push({ range: SAVE_IDS_RANGE, majorDimension: 'ROWS', values: [[`saves: ${ids.join(' ')}`]] });
    }
    update({ pendingSave: saveIds ? { id, sheetId, before: { ...getState().syncBase }, after: syncedKeys } : undefined });
    try {
      await writeRanges(sheetId, data);
    } catch (err) {
      reportFailure(err);
      // Google refused it, so nothing was written.
      if (err instanceof HttpError && err.status < 500) update({ pendingSave: undefined });
      throw err;
    }
    if (saveIds) recentSaves.push({ id, sheetId, at: Date.now(), base: baseBefore, deletedFrom });
  }

  if (written.includes('cash')) layout = { ...layout, cashHasCategoryHeader: true };
  setSession({ lastSavedAt: Date.now(), lastError: '' });
  queueActivity(changes);
  written.forEach(t => { userDeletedFrom[t] = false; });
  const changedDuringPush = snapshot() !== pushed;
  update({
    syncBase: { ...getState().syncBase, ...syncedKeys },
    pendingSave: undefined,
    lastRefreshed: clockNow(),
    ...(changedDuringPush ? {} : { hasDirtyLocalChanges: false, hasDirtyBookCollections: false })
  });
  if (skipped.length) {
    showToast(`Saved. Kept ${tabNames(skipped, ' & ')} unchanged in the sheet: this device has no rows for it. Pull to reload.`, 6000);
  } else {
    showToast('Saved changes to Google Sheet.');
  }
  if (changedDuringPush) scheduleAutoSave('Changes');
  void flushActivityLog();
  return 'ok';
}

// ---- Saving automatically --------------------------------------------------

const AUTO_SAVE_DELAY_MS = 1500;
const RETRY_STEP_MS = 15_000;
const MAX_RETRIES = 5;
let autoSaveTimer: ReturnType<typeof setTimeout> | undefined;
let isAutoSaving = false;
let isAutoSaveQueued = false;
let retries = 0;

/**
 * Pushes shortly after a change. Rapid entries become one push, and a change
 * during a running push queues exactly one more.
 */
export function scheduleAutoSave(what = 'Entry saved', delay = AUTO_SAVE_DELAY_MS): void {
  if (!isSignedIn()) {
    showToast(`${what} on this device. Connect Google to update the sheet.`, 4500);
    return;
  }
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(() => { void autoSave(); }, delay);
}

async function autoSave(): Promise<void> {
  if (isAutoSaving) {
    isAutoSaveQueued = true;
    return;
  }
  if (!hasUnsyncedChanges()) return;
  isAutoSaving = true;
  const result = await push();
  isAutoSaving = false;

  if (result === 'retry' && retries < MAX_RETRIES) {
    retries++;
    const delay = RETRY_STEP_MS * retries;
    setSession({ gaveUp: false, retryAt: Date.now() + delay });
    scheduleAutoSave('Changes', delay);
    return;
  }
  setSession({ retryAt: 0, gaveUp: result === 'retry' || result === 'error' });
  if (result === 'ok') retries = 0;
  if (isAutoSaveQueued || result === 'busy') {
    isAutoSaveQueued = false;
    scheduleAutoSave();
  }
}

// ---- Staying connected -----------------------------------------------------

/** After signing in again: saves what waited on this device, or loads what it missed. */
export function resumeSync(): void {
  retries = 0;
  if (hasUnsyncedChanges()) scheduleAutoSave('Changes', 0);
  else void pull(true);
}

let isProbing = false;

/** Reads the sheet only to see whether it answers, then saves again if the last save failed. Changes nothing itself. */
async function probe(): Promise<void> {
  if (isProbing || getSession().isPulling || getSession().isPushing) return;
  isProbing = true;
  try {
    await readSheet(currentSheetId());
  } catch { /* already reported */ } finally {
    isProbing = false;
  }
  const { problem, lastError } = getSession();
  if (!problem && lastError && hasUnsyncedChanges()) resumeSync();
}

/** Runs every few seconds, and whenever the connection may be back. */
export async function checkConnection(): Promise<void> {
  const { token, problem } = getSession();
  // Drop an ended sign-in now, so that the alert does not wait for the next request.
  if (token && !isSignedIn()) clearToken();
  if (!isSignedIn()) {
    if (problem && navigator.onLine) reportConnected();
    return;
  }
  // A pull gives way to unsaved changes and open forms, so it cannot tell whether the sheet answers.
  if (problem && (hasUnsyncedChanges() || isAnyModalOpen())) await probe();
  else if (!isAnyModalOpen()) await pull(true);
}

/** "Save now" in the activity panel: starts the retries afresh. */
export async function saveNow(): Promise<void> {
  retries = 0;
  setSession({ gaveUp: false });
  await autoSave();
  await flushActivityLog();
}
