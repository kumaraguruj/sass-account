import type { AppState, Book, Cheque, Entry } from './types';
import { getEntryPeriod, normalizeDateStr, toNum } from './format';
import { computeIncomeExpense, pairTransfers, sumEntries, toPaise } from './incomeExpense';

// What the books close a financial year with, what the next year opens with,
// and what should be put right first. Nothing here changes any record.

/** An Indian financial year, from 1 April to 31 March. */
export interface FinancialYear { startYear: number; label: string; start: string; end: string; nextStart: string }

export function financialYear(startYear: number): FinancialYear {
  const next = startYear + 1;
  return { startYear, label: `${startYear}-${String(next % 100).padStart(2, '0')}`, start: `${startYear}-04-01`, end: `${next}-03-31`, nextStart: `${next}-04-01` };
}

/** The year in which the financial year of this date starts, or null when it has no readable date. */
function startYearOf(date: unknown): number | null {
  const [year, month] = getEntryPeriod(date).split('-').map(Number);
  if (!year || !month) return null;
  return month >= 4 ? year : year - 1;
}

/**
 * The year of the Opening Balance row. Without one, the year that most entries
 * belong to, so neither a mistyped date nor the first entries of April change it.
 */
export function yearOfBooks({ booksStart, entries }: Pick<AppState, 'booksStart' | 'entries'>, today: string): FinancialYear {
  const opened = startYearOf(booksStart);
  if (opened !== null) return financialYear(opened);
  const counts = new Map<number, number>();
  for (const e of entries) {
    const year = startYearOf(e.date);
    if (year !== null) counts.set(year, (counts.get(year) ?? 0) + 1);
  }
  const [most] = Array.from(counts).sort(([a, n], [b, m]) => m - n || a - b);
  return financialYear(most?.[0] ?? startYearOf(today) ?? new Date().getFullYear());
}

export type ProblemKind = 'negativeBank' | 'negativeCash' | 'oneSided' | 'undated' | 'beforeYear' | 'acrossYearEnd';
export interface Problem { kind: ProblemKind; entries: Entry[] }

type YearEndInput = Pick<AppState, 'openingBank' | 'openingCash' | 'entries' | 'cheques' | 'booksStart'>;

export function buildYearEnd({ openingBank, openingCash, entries, cheques, booksStart }: YearEndInput, today: string) {
  const year = yearOfBooks({ booksStart, entries }, today);
  const dateOf = (e: Entry) => (startYearOf(e.date) === null ? '' : normalizeDateStr(e.date));
  // Undated and too-early rows are in the ledgers' running balance, so they count here too.
  const isCounted = (e: Entry) => dateOf(e) <= year.end;
  const counted = entries.filter(isCounted);
  const balance = (book: Book, opening: number) => {
    const own = counted.filter(e => (e.book === 'Cash') === (book === 'Cash'));
    return toPaise(toNum(opening) + sumEntries(own.filter(e => e.type === 'INWARD')) - sumEntries(own.filter(e => e.type !== 'INWARD')));
  };
  const closing = { bank: balance('Bank', openingBank), cash: balance('Cash', openingCash) };

  // Matched over every entry, since the second half can be dated in April.
  const { pairs, oneSided } = pairTransfers(entries);
  const across = pairs.flatMap(({ bank, cash }) => (isCounted(bank) === isCounted(cash) ? [] : [bank, cash]));
  const found: Problem[] = [
    { kind: 'oneSided', entries: oneSided.filter(isCounted) },
    { kind: 'undated', entries: counted.filter(e => !dateOf(e)) },
    { kind: 'beforeYear', entries: counted.filter(e => dateOf(e) !== '' && dateOf(e) < year.start) },
    { kind: 'acrossYearEnd', entries: across }
  ];
  const problems: Problem[] = [
    ...(closing.bank < 0 ? [{ kind: 'negativeBank' as const, entries: [] }] : []),
    ...(closing.cash < 0 ? [{ kind: 'negativeCash' as const, entries: [] }] : []),
    ...found.filter(p => p.entries.length > 0)
  ];

  // A cheque cleared in April was still pending on 31 March.
  const isPendingAtEnd = (c: Cheque) => normalizeDateStr(c.issuedDate) <= year.end
    && (c.status !== 'Cleared' || normalizeDateStr(c.clearedDate) > year.end);
  const pendingCheques = cheques.filter(isPendingAtEnd);

  const { income, expense, surplus, fixedDeposits } = computeIncomeExpense(counted);
  return {
    year,
    isOver: today > year.end,
    closing,
    income, expense, surplus,
    fixedDeposits: {
      placed: sumEntries(fixedDeposits.filter(e => e.type !== 'INWARD')),
      matured: sumEntries(fixedDeposits.filter(e => e.type === 'INWARD'))
    },
    pendingCheques,
    pendingAmount: toPaise(pendingCheques.reduce((s, c) => s + toNum(c.amount), 0)),
    /** Entries already made for the next year. They are not in the closing balances. */
    nextYearEntries: entries.filter(e => !isCounted(e)),
    problems
  };
}
export type YearEnd = ReturnType<typeof buildYearEnd>;
