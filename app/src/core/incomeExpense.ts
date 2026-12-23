import type { AppState, Book, Entry } from './types';
import { comparePeriods, getEntryPeriod, normalizeDateStr, toNum } from './format';

// What the Sangam earned and spent. The ledgers also hold money that only
// changed place (bank to cash, or into a fixed deposit). Counting those rows
// would report the same rupee two or three times, so they are kept apart.

export type FlowKind = 'income' | 'expense' | 'transfer' | 'fixedDeposit';

const CHARGE = /\bcharges?\b/i;
const CONTRA = /\bcontra\b/i;
const FIXED_DEPOSIT = /\b(?:fd|fixed deposit)\b/i;
const TRANSFER_WORDING: Record<Book, Record<Entry['type'], RegExp>> = {
  Bank: { INWARD: /^cash deposit/i, OUTWARD: /^(?:cash|bank|self) withdrawal/i },
  Cash: { INWARD: /^(?:cash|bank|self) withdrawal/i, OUTWARD: /^cash deposit/i }
};

const bookOf = (e: Entry): Book => (e.book === 'Cash' ? 'Cash' : 'Bank');

/**
 * The category alone is not enough: many older transfers are filed under
 * "Donations", "Self" or "Cash Expense", so the wording counts as well.
 */
export function classifyEntry(e: Entry): FlowKind {
  const earnedOrSpent = e.type === 'INWARD' ? 'income' : 'expense';
  if (CONTRA.test(e.category)) return 'transfer';
  const particular = String(e.particular || '').trim();
  if (CHARGE.test(particular)) return earnedOrSpent;
  if (CONTRA.test(particular) || TRANSFER_WORDING[bookOf(e)][e.type].test(particular)) return 'transfer';
  if (FIXED_DEPOSIT.test(particular) && !/\binterest\b/i.test(particular)) return 'fixedDeposit';
  return earnedOrSpent;
}

const MAX_DAYS_APART = 7;
const DAY_MS = 86_400_000;

/** Undated rows can pair with any date, but only when nothing closer fits. */
function daysApart(a: Entry, b: Entry): number {
  const days = Math.abs(Date.parse(normalizeDateStr(a.date)) - Date.parse(normalizeDateStr(b.date))) / DAY_MS;
  return Number.isNaN(days) ? MAX_DAYS_APART : days;
}

/**
 * Transfers written in only one book. Each should have a row of the same
 * amount, in the opposite direction, in the other book within a few days.
 */
export function findOneSidedTransfers(entries: Entry[]): Entry[] {
  const transfers = entries.filter(e => classifyEntry(e) === 'transfer' && toNum(e.amount) !== 0);
  const pairs = transfers.filter(e => bookOf(e) === 'Bank').flatMap(bank => transfers
    .filter(cash => bookOf(cash) === 'Cash' && cash.type !== bank.type && toNum(cash.amount) === toNum(bank.amount))
    .map(cash => ({ bank, cash, days: daysApart(bank, cash) }))
    .filter(p => p.days <= MAX_DAYS_APART));
  const matched = new Set<Entry>();
  for (const { bank, cash } of pairs.sort((a, b) => a.days - b.days)) {
    if (matched.has(bank) || matched.has(cash)) continue;
    matched.add(bank).add(cash);
  }
  return transfers.filter(e => !matched.has(e));
}

export interface CategoryTotal { category: string; amount: number; entries: Entry[] }
export interface MonthTotal { period: string; income: number; expense: number; surplus: number }

/** Drops the stray fractions that adding decimals leaves behind. */
const toPaise = (n: number) => Math.round(n * 100) / 100;
const sum = (entries: Entry[]) => toPaise(entries.reduce((s, e) => s + toNum(e.amount), 0));
const signedSum = (entries: Entry[]) => toPaise(entries.reduce((s, e) => s + (e.type === 'INWARD' ? 1 : -1) * toNum(e.amount), 0));

const nextMonth = (period: string): string => {
  const [year = 0, month = 0] = period.split('-').map(Number);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
};

const MAX_MONTHS_FILLED = 24;

/** Adds the months without income or expenses, so that none is skipped. A mistyped year does not add decades. */
function fillMonths(months: MonthTotal[]): MonthTotal[] {
  const sorted = months.sort((a, b) => comparePeriods(a.period, b.period));
  return sorted.flatMap((m, i) => {
    const next = sorted[i + 1]?.period;
    const gap: MonthTotal[] = [];
    if (next && next !== 'Undated') {
      for (let p = nextMonth(m.period); p < next && gap.length <= MAX_MONTHS_FILLED; p = nextMonth(p)) gap.push({ period: p, income: 0, expense: 0, surplus: 0 });
    }
    return gap.length > MAX_MONTHS_FILLED ? [m] : [m, ...gap];
  });
}

function byCategory(entries: Entry[]): CategoryTotal[] {
  const groups = new Map<string, { category: string; entries: Entry[] }>();
  for (const e of entries) {
    const category = String(e.category || '').trim() || 'Uncategorized';
    const key = category.toLowerCase();
    const group = groups.get(key);
    if (group) group.entries.push(e);
    else groups.set(key, { category, entries: [e] });
  }
  return Array.from(groups.values(), g => ({ ...g, amount: sum(g.entries) }))
    .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category));
}

/** `period` is a month such as "2026-12", or ALL. The months always cover every period. */
export function computeIncomeExpense(allEntries: Entry[], period = 'ALL') {
  const inPeriod = (e: Entry) => period === 'ALL' || getEntryPeriod(e.date) === period;
  const byKind: Record<FlowKind, Entry[]> = { income: [], expense: [], transfer: [], fixedDeposit: [] };
  const months = new Map<string, MonthTotal>();
  for (const e of allEntries) {
    const kind = classifyEntry(e);
    if (inPeriod(e)) byKind[kind].push(e);
    if (kind !== 'income' && kind !== 'expense') continue;
    const key = getEntryPeriod(e.date);
    const month = months.get(key) ?? { period: key, income: 0, expense: 0, surplus: 0 };
    month[kind] = toPaise(month[kind] + toNum(e.amount));
    month.surplus = toPaise(month.income - month.expense);
    months.set(key, month);
  }
  const income = sum(byKind.income);
  const expense = sum(byKind.expense);
  // Matched over all months, since the two halves can fall either side of a month end.
  const oneSided = findOneSidedTransfers(allEntries).filter(inPeriod);
  return {
    income, expense, surplus: toPaise(income - expense),
    incomeCategories: byCategory(byKind.income),
    expenseCategories: byCategory(byKind.expense),
    months: fillMonths(Array.from(months.values())),
    transfers: byKind.transfer,
    /** What the transfers did to the combined balance. Zero when every one is in both books. */
    transferNet: signedSum(byKind.transfer),
    oneSided,
    fdPlaced: sum(byKind.fixedDeposit.filter(e => e.type === 'OUTWARD')),
    fdReturned: sum(byKind.fixedDeposit.filter(e => e.type === 'INWARD'))
  };
}
export type IncomeExpense = ReturnType<typeof computeIncomeExpense>;

/** Opening balance to closing balance, one step per line. The steps always add up. */
export function balanceSteps(state: Pick<AppState, 'openingBank' | 'openingCash'>, s: IncomeExpense) {
  const opening = toNum(state.openingBank) + toNum(state.openingCash);
  const fixedDeposits = s.fdReturned - s.fdPlaced;
  return { opening, surplus: s.surplus, fixedDeposits, transfers: s.transferNet, closing: toPaise(opening + s.surplus + fixedDeposits + s.transferNet) };
}
