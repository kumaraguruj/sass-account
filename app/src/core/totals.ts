import type { AppState, Book, Instrument, LedgerRow } from './types';
import { comparePeriods, getEntryPeriod, normalizeDateStr, toNum } from './format';
import { SPECIAL, detectInstrumentType, isBankBookNeftEntry, isBookCollectionHeaderEntry } from './records';

/** The part of the state that a save writes to the sheet. */
export type Records = Pick<AppState, 'openingBank' | 'openingCash' | 'entries' | 'cheques' | 'bookCollections'>;

export function computeBookLedger(state: Pick<Records, 'openingBank' | 'openingCash' | 'entries'>, bookName: Book): LedgerRow[] {
  const opening = bookName === 'Cash' ? toNum(state.openingCash) : toNum(state.openingBank);
  const filtered = state.entries
    .filter(e => (e.book === 'Cash' ? 'Cash' : 'Bank') === bookName)
    .slice()
    .sort((a, b) => {
      const da = normalizeDateStr(a.date) || '9999-99-99';
      const db = normalizeDateStr(b.date) || '9999-99-99';
      // Same day: keep the sheet's row order (the sort is stable). Ids say
      // nothing about order.
      return da.localeCompare(db);
    });
  let running = opening;
  return filtered.map(e => {
    const amt = toNum(e.amount);
    running += e.type === 'INWARD' ? amt : -amt;
    return { ...e, amount: amt, balance: running };
  });
}

export function getCombinedChequeTrackerRecords(state: AppState): { all: Instrument[]; autoNeft: Instrument[] } {
  const direct: Instrument[] = state.cheques.map(c => ({
    ...c,
    type: detectInstrumentType(c.type, c.chequeNumber, c.purpose),
    amount: toNum(c.amount),
    status: String(c.status || '').toLowerCase().includes('clear') ? 'Cleared' : 'Pending',
    source: 'sheet'
  }));

  const autoNeft: Instrument[] = [];
  if (state.includeBankNeft !== false) {
    const existingRefs = new Set(
      direct.map(c => `${normalizeDateStr(c.issuedDate)}|${toNum(c.amount)}|${String(c.chequeNumber || '').trim().toLowerCase()}`)
    );
    for (const e of state.entries) {
      if (!isBankBookNeftEntry(e)) continue;
      const d = normalizeDateStr(e.date);
      const amt = toNum(e.amount);
      const ref = String(e.reference || '').trim() || 'NEFT';
      const sig = `${d}|${amt}|${ref.toLowerCase()}`;
      if (existingRefs.has(sig)) continue;
      autoNeft.push({
        id: `neft_auto_${e.id}`,
        issuedDate: d,
        type: 'NEFT',
        chequeNumber: ref,
        payee: e.particular || 'NEFT Transfer',
        purpose: e.category || 'BankBook NEFT',
        amount: amt,
        clearedDate: d,
        status: 'Cleared',
        source: 'bankbook'
      });
    }
  }

  const all = direct.concat(autoNeft).sort((a, b) => {
    const da = normalizeDateStr(a.issuedDate) || '9999-99-99';
    const db = normalizeDateStr(b.issuedDate) || '9999-99-99';
    if (da !== db) return da.localeCompare(db);
    return String(a.chequeNumber || '').localeCompare(String(b.chequeNumber || ''), undefined, { numeric: true });
  });

  return { all, autoNeft };
}

export const sumAmounts = (rows: { amount: unknown }[]): number => rows.reduce((s, r) => s + toNum(r.amount), 0);

/** Totals for the whole of both books. `isIncluded` limits them, for example to rows up to a date. */
export function computeTotals(state: AppState, isIncluded: (date: string) => boolean = () => true) {
  const entries = state.entries.filter(e => isIncluded(e.date));
  const sum = (book: Book, inward: boolean) =>
    sumAmounts(entries.filter(e => (e.book === 'Cash') === (book === 'Cash') && (e.type === 'INWARD') === inward));
  const bankIn = sum('Bank', true), bankOut = sum('Bank', false);
  const cashIn = sum('Cash', true), cashOut = sum('Cash', false);
  const bankBal = toNum(state.openingBank) + bankIn - bankOut;
  const cashBal = toNum(state.openingCash) + cashIn - cashOut;

  const instruments = getCombinedChequeTrackerRecords(state).all.filter(c => isIncluded(c.issuedDate));
  const cleared = instruments.filter(c => c.status === 'Cleared');
  const pending = instruments.filter(c => c.status !== 'Cleared');
  const neft = instruments.filter(c => c.type === 'NEFT');
  const clearedAmt = sumAmounts(cleared);
  const pendingAmt = sumAmounts(pending);

  const validBooks = state.bookCollections.filter(b => !isBookCollectionHeaderEntry(b.responsible, b.bookLabel));
  const streetBooks = validBooks.filter(b => b.stream !== SPECIAL);
  const specialBooks = validBooks.filter(b => b.stream === SPECIAL);
  const streetAmt = sumAmounts(streetBooks);
  const specialAmt = sumAmounts(specialBooks);

  return {
    entries, bankIn, bankOut, bankBal, cashIn, cashOut, cashBal, combinedBal: bankBal + cashBal,
    instruments, cleared, pending, neft, clearedAmt, pendingAmt, neftAmt: sumAmounts(neft), instrumentAmt: clearedAmt + pendingAmt,
    validBooks, streetBooks, specialBooks, streetAmt, specialAmt, totalBookAmt: streetAmt + specialAmt
  };
}
export type Totals = ReturnType<typeof computeTotals>;

interface Flow { count: number; inward: number; outward: number }

function groupFlows<K extends string>(entries: AppState['entries'], keyOf: (e: AppState['entries'][number]) => K): [K, Flow][] {
  const map = new Map<K, Flow>();
  for (const e of entries) {
    const key = keyOf(e);
    const rec = map.get(key) ?? { count: 0, inward: 0, outward: 0 };
    rec.count++;
    if (e.type === 'INWARD') rec.inward += toNum(e.amount);
    else rec.outward += toNum(e.amount);
    map.set(key, rec);
  }
  return Array.from(map);
}

export function computeMonthlyFlow(entries: AppState['entries']) {
  const sorted = groupFlows(entries, e => getEntryPeriod(e.date)).sort(([a], [b]) => comparePeriods(a, b));
  let cumulative = 0;
  const rows = sorted.map(([period, f]) => {
    const net = f.inward - f.outward;
    cumulative += net;
    return { period, ...f, net, cumulative };
  });
  return { rows, ...sumFlows(rows), cumulative };
}

function sumFlows(rows: Flow[]) {
  const totalIn = rows.reduce((s, r) => s + r.inward, 0);
  const totalOut = rows.reduce((s, r) => s + r.outward, 0);
  return { totalIn, totalOut, totalNet: totalIn - totalOut, totalCount: rows.reduce((s, r) => s + r.count, 0) };
}

export interface CategoryFilter { book: 'ALL' | Book; month: string; search: string }

export function computeCategoryReport(allEntries: AppState['entries'], filter: CategoryFilter = { book: 'ALL', month: 'ALL', search: '' }) {
  const q = filter.search.trim().toLowerCase();
  const categoryOf = (e: AppState['entries'][number]) => String(e.category || '').trim() || 'Uncategorized';
  const entries = allEntries.filter(e =>
    (filter.book === 'ALL' || (e.book === 'Cash' ? 'Cash' : 'Bank') === filter.book)
    && (filter.month === 'ALL' || getEntryPeriod(e.date) === filter.month)
    && (!q || categoryOf(e).toLowerCase().includes(q)));
  const rows = groupFlows(entries, categoryOf)
    .map(([category, f]) => ({ category, ...f, net: f.inward - f.outward }))
    .sort((a, b) => (b.outward - a.outward) || (b.inward - a.inward) || a.category.localeCompare(b.category));
  return { rows, ...sumFlows(rows) };
}
