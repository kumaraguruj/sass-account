import { describe, expect, it } from 'vitest';
import { buildReconciliation, reconciliationRows } from '../src/core/reconcile';
import type { Cheque, Entry, EntryType } from '../src/core/types';

let seq = 0;
const row = (type: EntryType, amount: number, extra: Partial<Entry> = {}): Entry =>
  ({ id: `t${++seq}`, date: '2026-12-05', book: 'Bank', type, particular: 'Hall', category: 'Rent', reference: '', amount, ...extra });
const cheque = (chequeNumber: string, amount: number, extra: Partial<Cheque> = {}): Cheque =>
  ({ id: `c${++seq}`, type: 'Cheque', issuedDate: '2026-12-05', chequeNumber, payee: 'Hall', purpose: '', amount, clearedDate: '', status: 'Pending', ...extra });
const run = (entries: Entry[], cheques: Cheque[], passbook: number | null = null, asOn = '2026-12-10') =>
  buildReconciliation({ openingBank: 10000, entries, cheques }, asOn, passbook);

describe('what the bank should show', () => {
  it('is BankBook when every cheque has cleared', () => {
    const r = run([row('INWARD', 500), row('OUTWARD', 2000, { reference: '100001' })], [cheque('100001', 2000, { status: 'Cleared', clearedDate: '2026-12-06' })], 8500);
    expect([r.book, r.expected, r.difference]).toEqual([8500, 8500, 0]);
    expect([r.unpaid, r.unentered, r.waiting, r.untracked, r.leads].every(l => l.length === 0)).toBe(true);
  });

  it('adds back a pending cheque that BankBook already shows', () => {
    const r = run([row('OUTWARD', 2000, { reference: '100001' })], [cheque('100001', 2000)], 10000);
    expect([r.book, r.unpaidTotal, r.expected, r.difference]).toEqual([8000, 2000, 10000, 0]);
  });

  it('goes by the clearing date, so an earlier day can be checked later', () => {
    const books: [Entry[], Cheque[]] = [[row('OUTWARD', 2000, { reference: '100001' })], [cheque('100001', 2000, { status: 'Cleared', clearedDate: '2026-12-12' })]];
    expect(run(...books, null, '2026-12-10').expected).toBe(10000);
    expect(run(...books, null, '2026-12-12').expected).toBe(8000);
    expect(run(...books, null, '2026-12-04').expected).toBe(10000);
  });

  it('takes off a cheque that cleared before BankBook shows it', () => {
    const paid = cheque('100001', 2000, { status: 'Cleared', clearedDate: '2026-12-06' });
    expect(run([], [paid]).expected).toBe(8000);
    const late = run([row('OUTWARD', 2000, { reference: '100001', date: '2026-12-11' })], [paid]);
    expect([late.book, late.unenteredTotal, late.expected]).toEqual([10000, 2000, 8000]);
  });

  it('cancels the BankBook row exactly when that includes a fee', () => {
    expect(run([row('OUTWARD', 2005, { reference: '100001' })], [cheque('100001', 2000)]).expected).toBe(10000);
  });

  it('leaves out a pending cheque that neither side shows, CashBook, and later entries', () => {
    const r = run([row('INWARD', 700, { book: 'Cash' }), row('INWARD', 300, { date: '2026-12-11' })], [cheque('100001', 2000), cheque('100002', 900, { issuedDate: '2026-12-11' })]);
    expect([r.book, r.expected, r.waiting.length]).toEqual([10000, 10000, 1]);
  });

  it('counts a cleared cheque without a clearing date from its issue date', () => {
    expect(run([], [cheque('100001', 2000, { status: 'Cleared' })]).expected).toBe(8000);
  });

  it('has no paise left over from adding', () => {
    expect(run([row('INWARD', 0.1), row('INWARD', 0.2)], [], 10000.3).difference).toBe(0);
  });
});

describe('explaining a difference', () => {
  it('points to a payment that may not have left the bank', () => {
    const r = run([row('OUTWARD', 750), row('INWARD', 750), row('OUTWARD', 60)], [], 10000 - 60 + 750);
    expect(r.difference).toBe(750);
    expect(r.leads.map(l => [l.kind, l.entry.type])).toEqual([['notInBank', 'OUTWARD']]);
  });

  it('points to a payment entered as a receipt', () => {
    const r = run([row('INWARD', 400)], [], 9600);
    expect(r.leads.map(l => l.kind)).toEqual(['wrongSide']);
  });

  it('does not point to a cheque that is already adjusted for', () => {
    expect(run([row('OUTWARD', 2000, { reference: '100001' })], [cheque('100001', 2000)], 12000).leads).toEqual([]);
  });

  it('lists cheque payments that the tracker does not have', () => {
    const r = run([row('OUTWARD', 2000, { reference: '100009' }), row('OUTWARD', 30)], []);
    expect(r.untracked.map(e => e.amount)).toEqual([2000]);
    expect(r.expected).toBe(7970);
  });
});

it('exports rows that add up to the expected balance', () => {
  const rows = reconciliationRows(run([row('OUTWARD', 2000, { reference: '100001' })], [cheque('100001', 2000), cheque('100002', 500, { status: 'Cleared', clearedDate: '2026-12-06' })], 9500));
  const amount = (label: string) => rows.find(r => r[0] === label)?.[4];
  expect(Number(amount('Balance in BankBook')) + Number(amount('Add: cheques the bank has not paid yet')) + Number(amount('Less: cheques paid but not in BankBook'))).toBe(amount('Balance the bank should show'));
  expect(amount('Difference')).toBe(0);
});
