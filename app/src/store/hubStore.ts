import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { HUB_HIDDEN_KEY } from '../config';

// The findings that the user marked as fine. Kept on this device only.

function load(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(HUB_HIDDEN_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter(k => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

const store = createStore<{ hidden: string[] }>()(() => ({ hidden: load() }));

export const useHiddenFindings = (): string[] => useStore(store, s => s.hidden);

export function setFindingHidden(key: string, isHidden: boolean): void {
  const others = store.getState().hidden.filter(k => k !== key);
  const hidden = isHidden ? [...others, key] : others;
  store.setState({ hidden });
  try {
    localStorage.setItem(HUB_HIDDEN_KEY, JSON.stringify(hidden));
  } catch { /* storage full or blocked: hidden until the app is reloaded */ }
}
