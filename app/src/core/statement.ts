import type { AppState, Book, Entry } from './types';
import { comparePeriods, getEntryPeriod, normalizeDateStr, toNum } from './format';
import { computeIncomeExpense, pairTransfers, sumEntries, toPaise, type CategoryTotal } from './incomeExpense';

// The receipts and payments statement: opening balances and money in on the
// left, money out and closing balances on the right. Both sides come to the
// same total, because every entry is on it unless it is one half of a transfer
// whose other half is there too.

export interface StatementRow { label: string; amount: number; entries: Entry[] }
export interface StatementSection {
  title: string;
  rows: StatementRow[];
  /** Only sections of several categories have one. */
  totalLabel?: string;
  total: number;
}
export interface StatementSide { title: string; sections: StatementSection[]; total: number }

const section = (title: string, rows: StatementRow[], totalLabel?: string): StatementSection =>
  ({ title, rows, totalLabel, total: toPaise(rows.reduce((s, r) => s + r.amount, 0)) });

const side = (title: string, sections: StatementSection[]): StatementSide => {
  const used = sections.filter(s => s.rows.length > 0);
  return { title, sections: used, total: toPaise(used.reduce((s, x) => s + x.total, 0)) };
};

const categoryRows = (categories: CategoryTotal[]): StatementRow[] =>
  categories.map(c => ({ label: c.category, amount: c.amount, entries: c.entries }));

type StatementInput = Pick<AppState, 'openingBank' | 'openingCash' | 'entries'>;

/** `period` is a month such as "2026-12", or ALL. A month opens with the balance that the month before it closed with. */
export function buildStatement({ openingBank, openingCash, entries }: StatementInput, period = 'ALL') {
  const isBefore = (e: Entry) => period !== 'ALL' && comparePeriods(getEntryPeriod(e.date), period) < 0;
  const isIn = (e: Entry) => period === 'ALL' || getEntryPeriod(e.date) === period;
  const balance = (book: Book, start: number, isCounted: (e: Entry) => boolean) => {
    const own = entries.filter(e => (e.book === 'Cash') === (book === 'Cash') && isCounted(e));
    return toPaise(start + sumEntries(own.filter(e => e.type === 'INWARD')) - sumEntries(own.filter(e => e.type !== 'INWARD')));
  };
  const opening = { bank: balance('Bank', toNum(openingBank), isBefore), cash: balance('Cash', toNum(openingCash), isBefore) };
  const closing = { bank: balance('Bank', opening.bank, isIn), cash: balance('Cash', opening.cash, isIn) };

  const summary = computeIncomeExpense(entries, period);
  const { pairs, oneSided } = pairTransfers(entries);
  // The two halves of a transfer can fall either side of a month end.
  const split = pairs.flatMap(({ bank, cash }) => (isIn(bank) === isIn(cash) ? [] : [isIn(bank) ? bank : cash]));
  const otherRows = (type: Entry['type'], fixedDepositLabel: string): StatementRow[] => [
    { label: fixedDepositLabel, entries: summary.fixedDeposits.filter(e => e.type === type) },
    { label: 'Transfers in only one book', entries: oneSided.filter(e => isIn(e) && e.type === type) },
    { label: 'Transfers completed in another month', entries: split.filter(e => e.type === type) }
  ].filter(r => r.entries.length > 0).map(r => ({ ...r, amount: sumEntries(r.entries) }));
  const balanceRows = (b: typeof opening): StatementRow[] => [
    { label: 'Bank', amount: b.bank, entries: [] }, { label: 'Cash', amount: b.cash, entries: [] }
  ];

  return {
    receipts: side('Receipts', [
      section('Opening balance', balanceRows(opening)),
      section('Income', categoryRows(summary.incomeCategories), 'Total income'),
      section('Received, but not income', otherRows('INWARD', 'Fixed deposits matured'))
    ]),
    payments: side('Payments', [
      section('Expenses', categoryRows(summary.expenseCategories), 'Total expenses'),
      section('Paid, but not an expense', otherRows('OUTWARD', 'Put into fixed deposits')),
      section('Closing balance', balanceRows(closing))
    ])
  };
}
export type Statement = ReturnType<typeof buildStatement>;

/** The statement as rows of four cells, with both totals on the last row. */
export function statementCells(statement: Statement): { cells: [string, number | '', string, number | '']; isTotal: [boolean, boolean] }[] {
  type Line = [label: string, amount: number | '', isTotal: boolean];
  const lines = (s: StatementSide): Line[] => s.sections.flatMap(x => [
    [x.title, '', true] as Line,
    ...x.rows.map((r): Line => [r.label, r.amount, false]),
    ...(x.totalLabel ? [[x.totalLabel, x.total, true] as Line] : [])
  ]);
  const left = lines(statement.receipts);
  const right = lines(statement.payments);
  const blank: Line = ['', '', false];
  const body = Array.from({ length: Math.max(left.length, right.length) }, (_, i) => [left[i] ?? blank, right[i] ?? blank] as const);
  return [...body, [['Total', statement.receipts.total, true], ['Total', statement.payments.total, true]] as const]
    .map(([l, r]) => ({ cells: [l[0], l[1], r[0], r[1]], isTotal: [l[2], r[2]] }));
}

/** The lines of one side that have entries behind them, oldest entry first. Entries without a readable date come last. */
export function statementDetails(side: StatementSide): StatementSection[] {
  const sortKey = (e: Entry) => (getEntryPeriod(e.date) === 'Undated' ? '9999' : normalizeDateStr(e.date));
  return side.sections
    .map(s => ({
      ...s,
      rows: s.rows.filter(r => r.entries.length > 0)
        .map(r => ({ ...r, entries: [...r.entries].sort((a, b) => sortKey(a).localeCompare(sortKey(b))) }))
    }))
    .filter(s => s.rows.length > 0);
}
