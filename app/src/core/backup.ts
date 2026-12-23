import type { AppState, BookCollection, Cheque, Currency, Entry } from './types';
import { normalizeDateStr, toNum } from './format';
import { asStream, detectInstrumentType, isBookCollectionHeaderEntry } from './records';

// The full backup is one CSV: a section name in the first column, then up to
// eight fields whose meaning depends on the section.

export const BACKUP_HEADERS = ['Section', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8'];

export function buildBackupRows(state: AppState): unknown[][] {
  const meta = (name: string, value: unknown) => ['META', name, value, '', '', '', '', '', ''];
  return [
    meta('currency', state.currency),
    meta('openingBank', toNum(state.openingBank)),
    meta('openingCash', toNum(state.openingCash)),
    ...state.entries.map(e => ['ENTRY', e.id, e.date, e.book, e.type, e.particular, e.category, e.reference, toNum(e.amount)]),
    ...state.cheques.map(c => ['CHEQUE', c.id, c.issuedDate, c.type, c.chequeNumber, c.payee, c.purpose, toNum(c.amount), `${c.status}|${c.clearedDate || ''}`]),
    ...state.bookCollections.map(b => ['BOOK', b.id, b.stream, b.bookLabel, b.date, b.responsible, toNum(b.amount), b.remarks, b.streetNames])
  ];
}

type Backup = Pick<AppState, 'entries' | 'cheques' | 'bookCollections'> & Partial<Pick<AppState, 'currency' | 'openingBank' | 'openingCash'>>;

const isCurrency = (v: string): v is Currency => v === 'INR' || v === 'USD' || v === 'EUR';

/** Reads the rows of a backup file, the header row included. */
export function parseBackup(rows: string[][]): Backup {
  const entries: Entry[] = [];
  const cheques: Cheque[] = [];
  const bookCollections: BookCollection[] = [];
  const meta: Partial<Pick<AppState, 'currency' | 'openingBank' | 'openingCash'>> = {};
  const newId = (prefix: string, i: number) => `${prefix}_res_${i}_${Date.now()}`;

  rows.forEach((row, i) => {
    if (i === 0) return;
    const [section = '', f1 = '', f2 = '', f3 = '', f4 = '', f5 = '', f6 = '', f7 = '', f8 = ''] = row;
    switch (section.toUpperCase()) {
      case 'META':
        if (f1 === 'currency' && isCurrency(f2)) meta.currency = f2;
        if (f1 === 'openingBank') meta.openingBank = toNum(f2);
        if (f1 === 'openingCash') meta.openingCash = toNum(f2);
        break;
      case 'ENTRY':
        entries.push({
          id: f1 || newId('e', i), date: normalizeDateStr(f2), book: f3 === 'Cash' ? 'Cash' : 'Bank',
          type: f4 === 'INWARD' ? 'INWARD' : 'OUTWARD', particular: f5, category: f6 || 'General', reference: f7, amount: toNum(f8)
        });
        break;
      case 'CHEQUE': {
        const [status, clearedDate] = f8.split('|');
        cheques.push({
          id: f1 || newId('c', i), issuedDate: normalizeDateStr(f2), type: detectInstrumentType(f3, f4, f6), chequeNumber: f4,
          payee: f5, purpose: f6, amount: toNum(f7), status: status === 'Cleared' ? 'Cleared' : 'Pending', clearedDate: normalizeDateStr(clearedDate)
        });
        break;
      }
      case 'BOOK': {
        // Older backups had no date: responsible and amount were in F4 and F5.
        const hasDate = /^\d{4}-\d{2}-\d{2}$/.test(normalizeDateStr(f4)) || row[6] !== '' || row[7] !== '' || row[8] !== '';
        const book: BookCollection = {
          id: f1 || newId('b', i), stream: asStream(f2), bookLabel: f3 || `Book #${i}`,
          date: hasDate ? normalizeDateStr(f4) : '', responsible: hasDate ? f5 : f4, amount: toNum(hasDate ? f6 : f5),
          remarks: hasDate ? f7 : '', streetNames: hasDate ? f8 : ''
        };
        if (!isBookCollectionHeaderEntry(book.responsible, f3)) bookCollections.push(book);
      }
    }
  });
  return { ...meta, entries, cheques, bookCollections };
}
