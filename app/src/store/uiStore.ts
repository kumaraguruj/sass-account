import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { ChequeDraft, EntryDraft } from '../core/hub';
import type { Book, BookCollection, Cheque, Entry } from '../core/types';

/** A `draft` is a suggestion from the Predictive Hub or the bank reconciliation. It fills the form in, over the record's own values. */
export type Modal =
  | { kind: 'entry'; entry: Entry | null; book: Book; draft?: EntryDraft }
  | { kind: 'contra' }
  | { kind: 'cheque'; record: Cheque | null; draft?: ChequeDraft }
  | { kind: 'collection'; records: BookCollection[] }
  | { kind: 'activity' };

export interface ConfirmRequest {
  title: string;
  message: string;
  detail: string;
  /** Label of the button that goes ahead. "Delete" unless given. */
  action?: string;
  resolve: (ok: boolean) => void;
}

interface Toast { id: number; message: string; leaving: boolean }

interface UiState {
  modal: Modal | null;
  /** Counts the windows opened, so that a form opened from another form starts with its own values. */
  modalsOpened: number;
  confirm: ConfirmRequest | null;
  toasts: Toast[];
  isBannerHidden: boolean;
  /** The PDF date the user picked; null follows the newest record. */
  pdfDate: string | null;
}

const store = createStore<UiState>()(() => ({ modal: null, modalsOpened: 0, confirm: null, toasts: [], isBannerHidden: false, pdfDate: null }));

export const useUi = <T>(selector: (s: UiState) => T): T => useStore(store, selector);
export const openModal = (modal: Modal): void => store.setState(s => ({ modal, modalsOpened: s.modalsOpened + 1 }));
export const closeModal = (): void => store.setState({ modal: null });
export const toggleBanner = (): void => store.setState(s => ({ isBannerHidden: !s.isBannerHidden }));
export const getPdfDate = (): string | null => store.getState().pdfDate;
export const setPdfDate = (pdfDate: string): void => store.setState({ pdfDate });

export const isAnyModalOpen = (): boolean => {
  const { modal, confirm } = store.getState();
  return modal !== null || confirm !== null;
};

const TOAST_FADE_MS = 250;
let toastSeq = 0;

export function showToast(message: string, duration = 3200): void {
  const id = ++toastSeq;
  store.setState(s => ({ toasts: [...s.toasts, { id, message, leaving: false }] }));
  setTimeout(() => {
    store.setState(s => ({ toasts: s.toasts.map(t => (t.id === id ? { ...t, leaving: true } : t)) }));
    setTimeout(() => store.setState(s => ({ toasts: s.toasts.filter(t => t.id !== id) })), TOAST_FADE_MS);
  }, duration);
}

/** Asks before a delete or another step that is hard to undo. Not window.confirm(): some embedded browsers block it. */
export function confirmDialog(request: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
  answerConfirm(false);
  return new Promise(resolve => store.setState({ confirm: { ...request, resolve } }));
}

export function answerConfirm(ok: boolean): void {
  const { confirm } = store.getState();
  store.setState({ confirm: null });
  confirm?.resolve(ok);
}
