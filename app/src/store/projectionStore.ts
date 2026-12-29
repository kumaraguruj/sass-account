import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { PROJECTION_KEY } from '../config';
import type { Projection, ProjectionLine } from '../core/projection';
import { currentSheetId, getState, useAppState } from './appStore';

// The projection as last read from the sheet, and the one being edited. Both
// are kept on this device, so a reload or a new version loses no typing.

/** A line as typed. `id` only keeps the form's rows apart. */
export interface DraftLine extends Omit<ProjectionLine, 'amount' | 'words'> { id: number; amount: string; words: string }
/** `base` is the saved projection that the editing started from. */
export interface Draft { lines: DraftLine[]; base: Projection | null }

interface Kept { sheetId: string; saved: Projection | null; draft: Draft | null }
interface ProjectionState extends Kept {
  /** The user's own list in the sheet, offered while there is no projection. */
  ownList: ProjectionLine[] | null;
  status: 'idle' | 'loading' | 'ready' | 'failed' | 'unreadable';
  isSaving: boolean;
}

const EMPTY: Omit<ProjectionState, 'sheetId'> = { saved: null, draft: null, ownList: null, status: 'idle', isSaving: false };

function load(): ProjectionState {
  try {
    const kept = JSON.parse(localStorage.getItem(PROJECTION_KEY) ?? 'null') as Partial<Kept> | null;
    if (kept?.sheetId) return { ...EMPTY, sheetId: kept.sheetId, saved: kept.saved ?? null, draft: kept.draft ?? null };
  } catch { /* blocked storage or bad data: read the sheet again */ }
  return { ...EMPTY, sheetId: '' };
}

const store = createStore<ProjectionState>()(load);

/** The projection of the sheet in use. Another sheet's is never shown. */
const forSheet = (s: ProjectionState, sheetId: string): ProjectionState => (s.sheetId === sheetId ? s : { ...EMPTY, sheetId });
export const getProjection = (): ProjectionState => forSheet(store.getState(), currentSheetId());

export function useProjection(): ProjectionState {
  const s = useStore(store);
  return forSheet(s, useAppState(currentSheetId));
}

export function setProjection(patch: Partial<Omit<ProjectionState, 'sheetId'>>): void {
  const next = { ...getProjection(), ...patch };
  store.setState(next);
  try {
    const { sheetId, saved, draft } = next;
    localStorage.setItem(PROJECTION_KEY, JSON.stringify({ sheetId, saved, draft } satisfies Kept));
  } catch { /* storage full or blocked: kept until the app is reloaded */ }
}

export function clearProjection(): void {
  store.setState({ ...EMPTY, sheetId: currentSheetId(getState()) });
  try { localStorage.removeItem(PROJECTION_KEY); } catch { /* blocked storage */ }
}
