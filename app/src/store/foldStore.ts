import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { ViewKey } from '../core/types';

interface FoldState {
  /** Every section on the screens that opens and closes, by its React id. */
  folds: Record<string, { view: ViewKey; isOpen: boolean }>;
  /** The last choice for all sections of a screen. Sections that appear later, such as rows inside another section, follow it. */
  chosen: Partial<Record<ViewKey, boolean>>;
}

const store = createStore<FoldState>()(() => ({ folds: {}, chosen: {} }));

export const useFoldState = <T>(selector: (s: FoldState) => T): T => useStore(store, selector);

export const isFoldOpen = (s: FoldState, id: string, view: ViewKey): boolean => s.folds[id]?.isOpen ?? s.chosen[view] ?? false;

export function setFoldOpen(id: string, view: ViewKey, isOpen: boolean): void {
  if (store.getState().folds[id]?.isOpen === isOpen) return;
  store.setState(s => ({ folds: { ...s.folds, [id]: { view, isOpen } } }));
}

/** Adds a section to its screen. Returns the function that takes it off again. */
export function registerFold(id: string, view: ViewKey): () => void {
  setFoldOpen(id, view, isFoldOpen(store.getState(), id, view));
  return () => store.setState(({ folds: { [id]: _, ...folds } }) => ({ folds }));
}

export function setAllFolds(view: ViewKey, isOpen: boolean): void {
  store.setState(s => ({
    chosen: { ...s.chosen, [view]: isOpen },
    folds: Object.fromEntries(Object.entries(s.folds).map(([id, f]) => [id, f.view === view ? { view, isOpen } : f]))
  }));
}
