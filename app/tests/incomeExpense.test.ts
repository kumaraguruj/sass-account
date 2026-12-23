import { describe, expect, it } from 'vitest';
import { classifyEntry, computeIncomeExpense, pairTransfers, toPaise } from '../src/core/incomeExpense';
import { buildStatement, statementCells } from '../src/core/statement';
import { computeTotals } from '../src/core/totals';
import { createInitialState } from '../src/store/appStore';
import type { Book, Entry, EntryType } from '../src/core/types';

let seq = 0;
const row = (book: Book, type: EntryType, particular: string, category: string, amount: number, date = '2026-12-07'): Entry =>
  ({ id: `t${++seq}`, date, book, type, particular, category, reference: '', amount });

describe('classifyEntry', () => {
  // Wording and categories as they are used in the books.
  it.each<[Book, EntryType, string, string, string]>([
    ['Bank', 'INWARD', 'Cash Deposit (Contra)', 'Donations', 'transfer'],
    ['Bank', 'INWARD', 'Cash Deposit', 'Donations', 'transfer'],
    ['Bank', 'OUTWARD', 'Bank Withdrawal (Contra)', 'Self', 'transfer'],
    ['Bank', 'OUTWARD', 'Cash Withdrawal (761000)', 'Contra Transfer', 'transfer'],
    ['Cash', 'OUTWARD', 'Cash Deposited to Bank (Contra)', 'Cash Expense', 'transfer'],
    ['Cash', 'OUTWARD', 'Cash Deposit to Bank (Street)', 'Cash Expense', 'transfer'],
    ['Cash', 'INWARD', 'Bank Withdrawal (Self)', 'Cash Receipt', 'transfer'],
    ['Bank', 'OUTWARD', 'Cash Deposit Charges', 'Bank', 'expense'],
    ['Bank', 'OUTWARD', 'FD Creation', 'Bank', 'fixedDeposit'],
    ['Bank', 'INWARD', 'FD Maturity', 'Bank', 'fixedDeposit'],
    ['Bank', 'INWARD', 'FD Interest', 'Bank Interest', 'income'],
    ['Bank', 'INWARD', 'Interest Credit', 'Bank Interest', 'income'],
    ['Bank', 'INWARD', 'Arun K', 'Donations', 'income'],
    ['Cash', 'INWARD', 'Spl Book Collection', 'Cash Receipt', 'income'],
    ['Cash', 'OUTWARD', 'Train Fare', 'Cash Expense', 'expense']
  ])('%s %s "%s" in %s is %s', (book, type, particular, category, kind) => {
    expect(classifyEntry(row(book, type, particular, category, 1))).toBe(kind);
  });
});

describe('pairTransfers', () => {
  const deposit = (amount: number, date?: string) => row('Bank', 'INWARD', 'Cash Deposit', 'Contra Transfer', amount, date);
  const handedOver = (amount: number, date?: string) => row('Cash', 'OUTWARD', 'Cash Deposit to Bank', 'Contra Transfer', amount, date);

  it('pairs each row once, even for repeated amounts', () => {
    const extra = deposit(500, '2026-12-09');
    expect(pairTransfers([deposit(500), handedOver(500), extra]).oneSided).toEqual([extra]);
  });
  it('pairs rows a day or two apart, but not weeks apart', () => {
    expect(pairTransfers([deposit(500, '2026-12-01'), handedOver(500, '2026-11-30')]).oneSided).toEqual([]);
    expect(pairTransfers([deposit(500, '2026-12-01'), handedOver(500, '2026-11-01')]).oneSided).toHaveLength(2);
  });
  it('does not pair two rows in the same direction', () => {
    expect(pairTransfers([deposit(500), row('Cash', 'INWARD', 'Bank Withdrawal', 'Contra Transfer', 500)]).oneSided).toHaveLength(2);
  });
});

describe('computeIncomeExpense', () => {
  const entries = [
    row('Cash', 'INWARD', 'Street Collection', 'Cash Receipt', 1000, '2026-11-30'),
    row('Cash', 'OUTWARD', 'Cash Deposit to Bank', 'Cash Expense', 1000, '2026-11-30'),
    row('Bank', 'INWARD', 'Cash Deposit', 'Donations', 1000, '2026-12-01'),
    row('Bank', 'INWARD', 'Arun K', 'Seva & Offerings', 400),
    row('Bank', 'INWARD', 'Meena S', 'seva & offerings', 100),
    row('Bank', 'OUTWARD', 'Decorator', 'Pandal', 300),
    row('Bank', 'OUTWARD', 'FD Creation', 'Bank', 5000),
    row('Bank', 'OUTWARD', 'Cash Withdrawal (Self)', 'Contra Transfer', 250)
  ];

  it('counts banked cash once, as income when it was collected', () => {
    const s = computeIncomeExpense(entries);
    expect([s.income, s.expense, s.surplus]).toEqual([1500, 300, 1200]);
    expect(s.incomeCategories.map(c => [c.category, c.amount])).toEqual([['Cash Receipt', 1000], ['Seva & Offerings', 500]]);
    expect(s.months.map(m => [m.period, m.income, m.expense])).toEqual([['2026-11', 1000, 0], ['2026-12', 500, 300]]);
    expect(s.oneSided.map(e => e.amount)).toEqual([250]);
  });
  it('limits everything but the month list to one month', () => {
    const s = computeIncomeExpense(entries, '2026-11');
    expect([s.income, s.expense, s.oneSided.length, s.months.length]).toEqual([1000, 0, 0, 2]);
  });
  it('lists quiet months, but not the decades before a mistyped year', () => {
    const on = (date: string) => row('Bank', 'INWARD', 'Arun K', 'Seva & Offerings', 1, date);
    expect(computeIncomeExpense([on('2026-11-01'), on('2027-02-01'), on('')]).months.map(m => m.period)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02', 'Undated']);
    expect(computeIncomeExpense([on('0026-11-01'), on('2026-11-01')]).months).toHaveLength(2);
  });
  it('adds decimals exactly', () => {
    const s = computeIncomeExpense([0.1, 0.2].map(n => row('Bank', 'INWARD', 'Arun K', 'General', n)));
    expect(s.income).toBe(0.3);
  });
  it('is all zeros without entries', () => {
    expect(computeIncomeExpense([])).toMatchObject({ income: 0, expense: 0, surplus: 0, months: [], oneSided: [] });
  });
});

describe('buildStatement', () => {
  const state = {
    ...createInitialState(), openingBank: 9000, openingCash: 700,
    entries: [
      row('Cash', 'INWARD', 'Street Collection', 'Cash Receipt', 1000.1, '2026-11-29'),
      row('Cash', 'OUTWARD', 'Cash Deposit to Bank', 'Cash Expense', 1000.1, '2026-11-30'),
      row('Bank', 'INWARD', 'Cash Deposit', 'Donations', 1000.1, '2026-12-01'),
      row('Bank', 'INWARD', 'FD Maturity', 'Bank', 2000),
      row('Bank', 'OUTWARD', 'FD Creation', 'Bank', 5000),
      row('Bank', 'OUTWARD', 'Decorator', 'Pandal', 300.2),
      row('Bank', 'OUTWARD', 'Cash Withdrawal (Self)', 'Contra Transfer', 250),
      row('Cash', 'OUTWARD', 'Tea', 'Cash Expense', 900),
      row('Bank', 'INWARD', 'Arun K', 'Seva & Offerings', 50, '')
    ]
  };
  const labels = (rows: { rows: { label: string; amount: number }[] }[]) => rows.flatMap(s => s.rows.map(r => [r.label, r.amount]));

  it.each(['ALL', '2026-11', '2026-12', 'Undated'])('comes to the same total on both sides for %s', period => {
    const s = buildStatement(state, period);
    expect(s.receipts.total).toBe(s.payments.total);
  });
  it('closes with the balances shown on the dashboard', () => {
    const t = computeTotals(state);
    expect(labels(buildStatement(state).payments.sections).slice(-2)).toEqual([['Bank', toPaise(t.bankBal)], ['Cash', toPaise(t.cashBal)]]);
  });
  it('opens a month with the balances the last one closed with', () => {
    const november = labels(buildStatement(state, '2026-11').payments.sections).slice(-2);
    expect(labels(buildStatement(state, '2026-12').receipts.sections).slice(0, 2)).toEqual(november);
  });
  it('explains a transfer that crosses a month end', () => {
    expect(labels(buildStatement(state, '2026-11').payments.sections)).toContainEqual(['Transfers completed in another month', 1000.1]);
    expect(labels(buildStatement(state).payments.sections).map(([label]) => label)).not.toContain('Transfers completed in another month');
  });
  it('lays both sides out in one table that ends with the totals', () => {
    const s = buildStatement(state);
    expect(statementCells(s).at(-1)?.cells).toEqual(['Total', s.receipts.total, 'Total', s.payments.total]);
  });
  it('has only balances when there are no entries', () => {
    const s = buildStatement({ openingBank: 5, openingCash: 0, entries: [] });
    expect([s.receipts.total, s.payments.total, s.receipts.sections.length]).toEqual([5, 5, 1]);
  });
});
