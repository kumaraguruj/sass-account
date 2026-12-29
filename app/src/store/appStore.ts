import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { DEFAULT_CLIENT_ID, LEGACY_STORAGE_KEYS, LIVE_SHEET_ID, STORAGE_KEY } from '../config';
import type { AppState } from '../core/types';
import { isBookCollectionHeaderEntry, repairCheque, repairCollection, withUniqueIds } from '../core/records';

export function createInitialState(): AppState {
  return {
    activeView: 'dashboard',
    currency: 'INR',
    openingBank: 0,
    openingCash: 0,
    sheetId: LIVE_SHEET_ID,
    oauthClientId: DEFAULT_CLIENT_ID,
    lastRefreshed: 'Just now',
    hasDirtyLocalChanges: false,
    hasDirtyBookCollections: false,
    includeBankNeft: true,
    bookGroupMode: 'type_book_resp',
    customCategories: [],
    entries: [],
    cheques: [],
    bookCollections: []
  };
}

const listOf = <T>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);

/** Fills gaps in, and repairs, a state saved by this or an older version. */
export function hydrate(saved: Partial<AppState>): AppState {
  const base = createInitialState();
  // The tab was closed while moving to the next year's sheet: put the held records back.
  const held = saved.heldForNextYear;
  const state: AppState = {
    ...base,
    ...saved,
    ...(held && { hasDirtyLocalChanges: true, hasDirtyBookCollections: true }),
    heldForNextYear: undefined,
    sheetId: saved.sheetId || base.sheetId,
    oauthClientId: saved.oauthClientId || base.oauthClientId,
    bookGroupMode: saved.bookGroupMode || base.bookGroupMode,
    currency: saved.currency || base.currency,
    customCategories: listOf(saved.customCategories),
    // Caches saved by older versions can hold two rows with the same id.
    entries: withUniqueIds([...listOf(saved.entries), ...listOf(held?.entries)]),
    cheques: withUniqueIds([...listOf(saved.cheques), ...listOf(held?.cheques)].map(repairCheque)),
    bookCollections: withUniqueIds([...listOf(saved.bookCollections), ...listOf(held?.bookCollections)]
      .filter(b => b && !isBookCollectionHeaderEntry(b.responsible, b.bookLabel))
      .map(repairCollection))
  };
  if (!state.entries.length && !state.cheques.length && !state.bookCollections.length) {
    state.hasDirtyLocalChanges = false;
    state.hasDirtyBookCollections = false;
  }
  return state;
}

function loadState(): AppState {
  for (const key of [STORAGE_KEY, ...LEGACY_STORAGE_KEYS]) {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (saved && typeof saved === 'object') return hydrate(saved);
    } catch { /* unreadable cache: try the next key */ }
  }
  return createInitialState();
}

const store = createStore<AppState>()(loadState);

export const getState = store.getState;
export const subscribe = store.subscribe;
export const useAppState = <T>(selector: (s: AppState) => T): T => useStore(store, selector);

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(getState()));
  } catch { /* storage full or blocked: the sheet still gets the data */ }
}

/** Changes the state and saves it on this device. */
export function update(patch: Partial<AppState>): void {
  store.setState(patch);
  persist();
}

export function resetState(): void {
  store.setState(createInitialState(), true);
  persist();
}

export const hasUnsyncedChanges = (s: AppState = getState()): boolean => s.hasDirtyLocalChanges || s.hasDirtyBookCollections;
export const currentSheetId = (s: AppState = getState()): string => (s.sheetId || LIVE_SHEET_ID).trim();
