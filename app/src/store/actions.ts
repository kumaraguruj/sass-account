import { STORAGE_KEY } from '../config';
import { parseBackup } from '../core/backup';
import { formatDisplayDate, formatMoney, normalizeDateStr, toNum, todayIso } from '../core/format';
import { detectInstrumentType, getAllCategories, localId, resolveCategory, SPECIAL } from '../core/records';
import type { Book, BookCollection, Cheque, Entry } from '../core/types';
import { forgetRecentSaves, scheduleAutoSave, userDeletedFrom } from '../sync/engine';
import { getState, resetState, update } from './appStore';
import { clearProjection } from './projectionStore';
import { isSignedIn } from './sessionStore';
import { confirmDialog, showToast } from './uiStore';

// Every change the user can make to the records. Ledger entries, transfers and
// deletes are pushed to the sheet on their own. Adding or editing a cheque or a
// book collection waits for the next push or "Push Now", as in the first
// version of the app.

const money = (amount: unknown) => formatMoney(amount, getState().currency);

/** Replaces the record with this id, or adds it. A row changed on another device meanwhile gets a new id, so both versions are kept. */
function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  return list.some(x => x.id === item.id) ? list.map(x => (x.id === item.id ? { ...x, ...item } : x)) : [...list, item];
}

const deleteMessage = () => (isSignedIn()
  ? 'It will also be removed from the Google Sheet. This cannot be undone.'
  : 'It will be removed on this device and from the Google Sheet the next time you push.');

// ---- Ledger ----------------------------------------------------------------

export function saveEntry(id: string | null, fields: Omit<Entry, 'id'>): void {
  const state = getState();
  const category = resolveCategory(state, fields.category);
  const isNewCategory = !getAllCategories(state).includes(category);
  update({
    entries: upsert(state.entries, { ...fields, category, id: id ?? localId('e') }),
    customCategories: isNewCategory ? [...state.customCategories, category] : state.customCategories,
    hasDirtyLocalChanges: true
  });
  showToast(id ? 'Ledger entry updated.' : 'Entry saved. Add another or click Close.');
  scheduleAutoSave();
}

export async function deleteEntry(entry: Entry): Promise<void> {
  const ok = await confirmDialog({
    title: `Delete this ${entry.book === 'Cash' ? 'CashBook' : 'BankBook'} entry?`,
    message: deleteMessage(),
    detail: `${formatDisplayDate(entry.date)} · ${entry.particular || '-'} · ${entry.type === 'INWARD' ? '+' : '-'}${money(entry.amount)}`
  });
  if (!ok) return;
  userDeletedFrom[entry.book === 'Cash' ? 'cash' : 'bank'] = true;
  update({ entries: getState().entries.filter(e => e.id !== entry.id), hasDirtyLocalChanges: true });
  showToast('Entry deleted.');
  scheduleAutoSave('Deleted');
}

export type ContraDirection = 'BANK_TO_CASH' | 'CASH_TO_BANK';

/** Records a transfer between the books as one entry in each. */
export function recordContra(direction: ContraDirection, date: string, amount: number, note: string): void {
  const reference = note || 'Contra';
  const stamp = Date.now();
  const leg = (n: 1 | 2, book: Book, particular: string): Entry => ({
    id: `ct${n}_${stamp}`, date, book, type: n === 1 ? 'OUTWARD' : 'INWARD',
    particular: `${particular} (${reference})`, category: 'Contra Transfer', reference, amount
  });
  const legs = direction === 'BANK_TO_CASH'
    ? [leg(1, 'Bank', 'Cash Withdrawal'), leg(2, 'Cash', 'Bank Withdrawal')]
    : [leg(1, 'Cash', 'Cash Deposit to Bank'), leg(2, 'Bank', 'Cash Deposit')];
  update({ entries: [...getState().entries, ...legs], hasDirtyLocalChanges: true });
  showToast('Contra transfer recorded in BankBook & CashBook.');
  scheduleAutoSave('Transfer recorded');
}

// ---- Cheques and NEFT ------------------------------------------------------

export function saveCheque(id: string | null, fields: Omit<Cheque, 'id'>): void {
  const clearedDate = fields.status === 'Cleared' ? fields.clearedDate || todayIso() : '';
  update({
    cheques: upsert(getState().cheques, { ...fields, clearedDate, id: id ?? localId('chq') }),
    hasDirtyLocalChanges: true
  });
  showToast(id ? 'Record updated.' : `${fields.type} recorded.`);
}

export function toggleChequeCleared(id: string): void {
  const cheque = getState().cheques.find(c => c.id === id);
  if (!cheque) return;
  const status = cheque.status === 'Cleared' ? 'Pending' : 'Cleared';
  update({
    cheques: upsert(getState().cheques, { ...cheque, status, clearedDate: status === 'Cleared' ? todayIso() : '' }),
    hasDirtyLocalChanges: true
  });
  showToast(`Marked as ${status}.`);
}

export async function deleteCheque(cheque: Cheque): Promise<void> {
  const ok = await confirmDialog({
    title: `Delete this ${cheque.type === 'NEFT' ? 'NEFT' : 'cheque'} record?`,
    message: deleteMessage(),
    detail: `${cheque.chequeNumber || '-'} · ${cheque.payee || '-'} · ${money(cheque.amount)}`
  });
  if (!ok) return;
  userDeletedFrom.cheques = true;
  update({ cheques: getState().cheques.filter(c => c.id !== cheque.id), hasDirtyLocalChanges: true });
  showToast('Cheque / NEFT record deleted.');
  scheduleAutoSave('Deleted');
}

// ---- Book collections ------------------------------------------------------

export function saveCollection(id: string | null, fields: Omit<BookCollection, 'id'>): void {
  const bookLabel = /^\d+$/.test(fields.bookLabel) ? `Book #${fields.bookLabel}` : fields.bookLabel;
  update({
    bookCollections: upsert(getState().bookCollections, { ...fields, bookLabel, id: id ?? localId('bc_local') }),
    hasDirtyBookCollections: true
  });
  showToast(id ? `Updated ${bookLabel} (${money(fields.amount)}).` : `Added ${bookLabel}. Ready for next book or click Close.`);
}

export async function deleteCollection(id: string): Promise<void> {
  const record = getState().bookCollections.find(b => b.id === id);
  if (!record) return;
  const ok = await confirmDialog({
    title: 'Delete this book collection?',
    message: deleteMessage(),
    detail: `${record.bookLabel || 'Book'} · ${record.responsible || 'Unassigned'} · ${money(record.amount)}`
  });
  if (!ok) return;
  userDeletedFrom[record.stream === SPECIAL ? 'special' : 'street'] = true;
  update({ bookCollections: getState().bookCollections.filter(b => b.id !== id), hasDirtyBookCollections: true });
  showToast('Book collection record deleted.');
  scheduleAutoSave('Deleted');
}

// ---- CSV import, backup and restore ----------------------------------------

export type ImportTarget = Book | 'Cheques';
/** Column numbers in the CSV; -1 when not mapped. */
export interface ColumnMap { date: number; particular: number; inward: number; outward: number }

/** For cheques, `inward` is the amount and `outward` the reference number. */
export function importCsvRows(target: ImportTarget, rows: string[][], map: ColumnMap): void {
  const { entries, cheques } = getState();
  const newEntries: Entry[] = [];
  const newCheques: Cheque[] = [];
  rows.forEach((row, i) => {
    const cell = (col: number) => String(row[col] ?? '').trim();
    const date = map.date >= 0 ? normalizeDateStr(row[map.date]) : todayIso();
    const particular = map.particular >= 0 ? cell(map.particular) : 'Imported';
    const inward = map.inward >= 0 ? toNum(row[map.inward]) : 0;
    if (target === 'Cheques') {
      if (!particular && !inward) return;
      const ref = map.outward >= 0 ? cell(map.outward) : '';
      newCheques.push({
        id: `${localId('chq_imp')}_${i}`, issuedDate: date, type: detectInstrumentType('', ref, particular), chequeNumber: ref,
        payee: particular, purpose: 'CSV Import', amount: inward, clearedDate: '', status: 'Pending'
      });
      return;
    }
    const outward = map.outward >= 0 ? toNum(row[map.outward]) : 0;
    const entry = { date, book: target, particular, category: 'CSV Import', reference: '' };
    if (inward > 0) newEntries.push({ ...entry, id: `${localId('imp_in')}_${i}`, type: 'INWARD', amount: inward });
    if (outward > 0) newEntries.push({ ...entry, id: `${localId('imp_out')}_${i}`, type: 'OUTWARD', amount: outward });
  });
  update({ entries: [...entries, ...newEntries], cheques: [...cheques, ...newCheques], hasDirtyLocalChanges: true });
  showToast(`Imported ${newEntries.length + newCheques.length} rows into ${target}.`);
}

/** Replaces everything on this device with a backup file. */
export function restoreBackup(rows: string[][]): void {
  if (rows.length < 2) {
    showToast('Backup CSV appears empty.');
    return;
  }
  const backup = parseBackup(rows);
  (Object.keys(userDeletedFrom) as (keyof typeof userDeletedFrom)[]).forEach(t => { userDeletedFrom[t] = true; });
  update({ ...backup, hasDirtyLocalChanges: true, hasDirtyBookCollections: true });
  showToast(`Restored ${backup.entries.length} ledger, ${backup.cheques.length} cheque/NEFT & ${backup.bookCollections.length} book records.`);
}

export function clearLocalCache(): void {
  forgetRecentSaves();
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* blocked storage */ }
  resetState();
  clearProjection();
  showToast('Local cache cleared. Click Sync to reload from Google Sheet.');
}
