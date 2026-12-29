import type { Fix } from '../core/hub';
import { deleteEntry } from '../store/actions';
import { getState, update } from '../store/appStore';
import { openModal, showToast } from '../store/uiStore';

/** Opens the form or the screen that a suggestion leads to. Nothing is saved until the user does so there. */
export function applyFix(fix: Fix): void {
  if (fix.kind === 'addEntry') return openModal({ kind: 'entry', entry: null, book: fix.draft.book, draft: fix.draft });
  if (fix.kind === 'addCheque') return openModal({ kind: 'cheque', record: null, draft: fix.draft });
  if (fix.kind === 'openBook') return update({ activeView: fix.book === 'Cash' ? 'cashbook' : 'bankbook' });
  const { entries, cheques } = getState();
  if (fix.kind === 'editCheque') {
    const record = cheques.find(c => c.id === fix.id);
    if (record) return openModal({ kind: 'cheque', record });
  } else {
    const entry = entries.find(e => e.id === fix.id);
    if (entry && fix.kind === 'deleteEntry') return void deleteEntry(entry);
    if (entry && fix.kind === 'editEntry') return openModal({ kind: 'entry', entry, book: entry.book, draft: fix.draft });
  }
  showToast('This record has just changed. Please try again.');
}
