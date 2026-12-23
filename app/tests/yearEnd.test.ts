import { describe, expect, it } from 'vitest';
import { computeTotals } from '../src/core/totals';
import type { Book, Cheque, Entry, EntryType } from '../src/core/types';
import { buildYearEnd, financialYear } from '../src/core/yearEnd';
import { createInitialState } from '../src/store/appStore';

let seq = 0;
const row = (book: Book, type: EntryType, particular: string, amount: number, date = '2026-12-07'): Entry =>
  ({ id: `t${++seq}`, date, book, type, particular, category: 'General', reference: '', amount });
const cheque = (issuedDate: string, clearedDate: string, amount: number): Cheque =>
  ({ id: `c${++seq}`, type: 'Cheque', issuedDate, chequeNumber: '1', payee: 'Printer', purpose: '', amount, clearedDate, status: clearedDate ? 'Cleared' : 'Pending' });
const check = (entries: Entry[], extra: { openingBank?: number; openingCash?: number; cheques?: Cheque[] } = {}, today = '2027-04-02') =>
  buildYearEnd({ openingBank: 1000, openingCash: 100, cheques: [], ...extra, entries }, today);
const kinds = (y: ReturnType<typeof check>) => y.problems.map(p => p.kind);

describe('the financial year', () => {
  it('runs from April to March', () => {
    expect(financialYear(2026)).toEqual({ startYear: 2026, label: '2026-27', start: '2026-04-01', end: '2027-03-31', nextStart: '2027-04-01' });
    expect(financialYear(2099).label).toBe('2099-00');
  });
  it.each([['2026-04-01', '2026-27'], ['2027-03-31', '2026-27'], ['2026-03-31', '2025-26']])('%s is in %s', (date, label) => {
    expect(check([row('Bank', 'INWARD', 'Arun K', 1, date)]).year.label).toBe(label);
  });
  it('is the one most entries are in, despite a mistyped date and early entries for the next year', () => {
    const y = check([row('Bank', 'INWARD', 'A', 1), row('Bank', 'INWARD', 'B', 1), row('Bank', 'INWARD', 'C', 1, '0026-12-07'), row('Bank', 'INWARD', 'D', 1, '2027-04-01')]);
    expect(y.year.label).toBe('2026-27');
  });
  it('comes from today when there are no entries', () => {
    expect(check([], {}, '2027-02-01').year.label).toBe('2026-27');
  });
  it('comes from the Opening Balance row when that has a date', () => {
    expect(buildYearEnd({ openingBank: 0, openingCash: 0, cheques: [], entries: [], booksStart: '2027-04-01' }, '2026-12-23').year.label).toBe('2027-28');
  });
  it('is over from 1 April', () => {
    const entries = [row('Bank', 'INWARD', 'Arun K', 1)];
    expect([check(entries, {}, '2027-03-31').isOver, check(entries, {}, '2027-04-01').isOver]).toEqual([false, true]);
  });
});

describe('closing balances', () => {
  it('match the dashboard while every entry is in the year', () => {
    const entries = [row('Bank', 'INWARD', 'Arun K', 0.1), row('Bank', 'INWARD', 'Arun K', 0.2), row('Cash', 'OUTWARD', 'Tea', 40), row('Bank', 'INWARD', 'No date', 5, '')];
    const t = computeTotals({ ...createInitialState(), openingBank: 1000, openingCash: 100, entries });
    expect(check(entries).closing).toEqual({ bank: 1005.3, cash: 60 });
    expect([t.bankBal, t.cashBal]).toEqual([expect.closeTo(1005.3), 60]);
  });
  it('stop at 31 March', () => {
    const y = check([row('Bank', 'INWARD', 'Last day', 10, '31/03/2027'), row('Bank', 'INWARD', 'Earlier', 10), row('Bank', 'INWARD', 'New year', 500, '01/04/2027')]);
    expect(y.closing.bank).toBe(1020);
    expect(y.income).toBe(20);
    expect(y.nextYearEntries.map(e => e.particular)).toEqual(['New year']);
  });
});

describe('problems', () => {
  it('has none for tidy books', () => {
    expect(check([row('Bank', 'OUTWARD', 'Cash Withdrawal (Self)', 50), row('Cash', 'INWARD', 'Bank Withdrawal (Self)', 50), row('Cash', 'OUTWARD', 'Tea', 150)]).problems).toEqual([]);
  });
  it('reports negative cash with the withdrawal that has no cash receipt', () => {
    const y = check([row('Bank', 'OUTWARD', 'Cash Withdrawal (Self)', 500), row('Cash', 'OUTWARD', 'Tea', 300)]);
    expect(kinds(y)).toEqual(['negativeCash', 'oneSided']);
    expect(y.problems[1]?.entries.map(e => e.amount)).toEqual([500]);
  });
  it('reports a negative bank balance, undated rows and rows from before the year', () => {
    const y = check([row('Bank', 'OUTWARD', 'Hall', 2000), row('Cash', 'INWARD', 'A', 1, 'soon'), row('Cash', 'INWARD', 'B', 1, '2026-03-30'), row('Cash', 'INWARD', 'C', 1)]);
    expect(kinds(y)).toEqual(['negativeBank', 'undated', 'beforeYear']);
    expect(y.closing.cash).toBe(103);
  });
  it('reports a transfer that is split by the year end, and not as one-sided', () => {
    const y = check([row('Cash', 'OUTWARD', 'Cash Deposit to Bank', 80, '2027-03-31'), row('Bank', 'INWARD', 'Cash Deposit', 80, '2027-04-01'), row('Bank', 'INWARD', 'Arun K', 1)]);
    expect(kinds(y)).toEqual(['acrossYearEnd']);
    expect(y.problems[0]?.entries).toHaveLength(2);
  });
});

describe('what else carries forward', () => {
  it('counts cheques as they stood on 31 March', () => {
    const y = check([row('Bank', 'INWARD', 'Arun K', 1)], {
      cheques: [cheque('2027-03-20', '', 10), cheque('2027-03-21', '2027-04-02', 20), cheque('2027-03-22', '2027-03-31', 40), cheque('2027-04-01', '', 80)]
    });
    expect([y.pendingCheques.length, y.pendingAmount]).toEqual([2, 30]);
  });
  it('keeps fixed deposits apart from income and expenses', () => {
    const y = check([row('Bank', 'OUTWARD', 'FD Creation', 700), row('Bank', 'INWARD', 'FD Maturity', 200)]);
    expect([y.fixedDeposits, y.income, y.expense, y.closing.bank]).toEqual([{ placed: 700, matured: 200 }, 0, 0, 500]);
  });
});
