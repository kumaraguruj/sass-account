import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { HUB_HIDDEN_KEY } from '../config';
import { formatMoney, todayIso } from '../core/format';
import { buildHub, type Finding, type Hub } from '../core/hub';
import type { AppState } from '../core/types';

const INPUTS = ['entries', 'cheques', 'bookCollections', 'openingBank', 'openingCash', 'booksStart', 'currency'] as const;

/** Whether two states hold the same records, by reference. */
export const hasSameRecords = (a: AppState, b: AppState): boolean => INPUTS.every(k => a[k] === b[k]);

interface Result { state: AppState; today: string; content: string; hub: Hub }

/** The newest results: the current one, and the one from before the change that is being checked. */
let results: Result[] = [];

/**
 * The checks for this state. Several screens need the result, so it is worked
 * out once. A background pull replaces every record with an equal one every few
 * seconds, so equal contents count as unchanged too.
 */
export function hubOf(state: AppState): Hub {
  const today = todayIso();
  const known = results.find(r => r.today === today && hasSameRecords(r.state, state));
  if (known) return known.hub;
  const content = JSON.stringify([today, ...INPUTS.map(k => state[k])]);
  const equal = results.find(r => r.content === content);
  const hub = equal?.hub ?? buildHub(state, today, amount => formatMoney(amount, state.currency));
  results = [{ state, today, content, hub }, ...results.filter(r => r !== equal)].slice(0, 2);
  return hub;
}

/** What recent changes to the records brought up. Shown until it is put right, hidden or closed. */
export interface Notice { findings: Finding[]; isFromSheet: boolean }

interface HubState {
  /** The findings that the user marked as fine. Kept on this device only. */
  hidden: string[];
  notice: Notice | null;
  /** When a change to the records was last checked. */
  checkedAt: number;
}

function loadHidden(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(HUB_HIDDEN_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter(k => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

const store = createStore<HubState>()(() => ({ hidden: loadHidden(), notice: null, checkedAt: 0 }));

export const useHubState = <T>(selector: (s: HubState) => T): T => useStore(store, selector);
export const getHubState = store.getState;
export const setNotice = (notice: Notice | null): void => store.setState({ notice });
export const setChecked = (): void => store.setState({ checkedAt: Date.now() });

export function setFindingHidden(key: string, isHidden: boolean): void {
  const others = store.getState().hidden.filter(k => k !== key);
  const hidden = isHidden ? [...others, key] : others;
  store.setState({ hidden });
  try {
    localStorage.setItem(HUB_HIDDEN_KEY, JSON.stringify(hidden));
  } catch { /* storage full or blocked: hidden until the app is reloaded */ }
}
