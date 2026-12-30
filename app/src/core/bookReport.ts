import { formatMonthLabel, toNum } from './format';
import { computeBookLedger } from './totals';
import type { AppState, Book, EntryType, LedgerRow } from './types';

/** What the BankBook or CashBook screen is narrowed down to. 'ALL' and '' mean everything. */
export interface BookFilter { search: string; type: EntryType | 'ALL'; category: string; month: string }

export const NO_FILTER: BookFilter = { search: '', type: 'ALL', category: 'ALL', month: 'ALL' };

export interface BookReport {
  book: Book;
  rows: LedgerRow[];
  received: number;
  paid: number;
  /**
   * The balances before the first row and after the last one. Null when rows in between are left
   * out, because opening + receipts - payments would then not come to the closing balance.
   */
  balances: { opening: number; closing: number } | null;
  /** The filters in words, for the heading. */
  filters: string[];
}

/** `rows` are the entries that the screen shows, on all of its pages. Without them, the whole book. */
export function buildBookReport(state: Pick<AppState, 'openingBank' | 'openingCash' | 'entries'>, book: Book, filter = NO_FILTER, rows?: LedgerRow[]): BookReport {
  const all = computeBookLedger(state, book);
  const shown = rows ?? all;
  const sum = (type: EntryType) => shown.reduce((s, r) => (r.type === type ? s + r.amount : s), 0);
  const search = filter.search.trim();
  const picksRows = search !== '' || filter.type !== 'ALL' || filter.category !== 'ALL';
  const start = shown.length ? all.findIndex(r => r.id === shown[0].id) : 0;
  const isUnbroken = shown.every((r, i) => all[start + i]?.id === r.id);
  const opening = all[start - 1]?.balance ?? toNum(book === 'Cash' ? state.openingCash : state.openingBank);
  return {
    book,
    rows: shown,
    received: sum('INWARD'),
    paid: sum('OUTWARD'),
    balances: picksRows || !isUnbroken ? null : { opening, closing: shown.at(-1)?.balance ?? opening },
    filters: [
      ...(filter.month === 'ALL' ? [] : [formatMonthLabel(filter.month)]),
      ...(filter.type === 'ALL' ? [] : [filter.type === 'INWARD' ? 'Receipts only' : 'Payments only']),
      ...(filter.category === 'ALL' ? [] : [`Category: ${filter.category}`]),
      ...(search ? [`Search: "${search}"`] : [])
    ]
  };
}

/** Such as BankBook_2026.pdf, BankBook_2026-12.pdf for one month, or BankBook_2026_filtered.pdf. */
export function bookPdfName(book: Book, year: string, { search, type, category, month }: BookFilter): string {
  const isPicked = search.trim() !== '' || type !== 'ALL' || category !== 'ALL';
  return `${book}Book_${month === 'ALL' ? year : month}${isPicked ? '_filtered' : ''}.pdf`;
}
