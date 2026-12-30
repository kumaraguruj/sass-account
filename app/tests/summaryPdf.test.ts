import { describe, expect, it } from 'vitest';
import { buildStatement, statementDetails } from '../src/core/statement';
import type { Book, Entry, EntryType } from '../src/core/types';
import { buildSummaryPdf } from '../src/pdf/summaryPdf';
import { createInitialState } from '../src/store/appStore';

let seq = 0;
const row = (book: Book, type: EntryType, particular: string, category: string, amount: number, date = '2026-12-07'): Entry =>
  ({ id: `t${++seq}`, date, book, type, particular, category, reference: '', amount });
const entries = [
  row('Bank', 'INWARD', 'Late Donor', 'Donations', 300, '2026-12-20'),
  row('Bank', 'INWARD', 'Undated Donor', 'Donations', 50, ''),
  row('Cash', 'INWARD', 'Early Donor', 'Donations', 100, '2026-11-02'),
  row('Cash', 'OUTWARD', 'Flower Garlands', 'Pooja', 80),
  row('Bank', 'OUTWARD', 'FD Creation', 'Bank', 200),
  row('Bank', 'OUTWARD', 'Cash Withdrawal (Self)', 'Contra Transfer', 500),
  row('Cash', 'INWARD', 'Bank Withdrawal (Self)', 'Contra Transfer', 500)
];
const stateWith = (rows: Entry[]) => ({ ...createInitialState(), openingBank: 1000, openingCash: 0, entries: rows });
const NO_CHARTS = { category: null, balances: null };
/** The PDF's own text, which is not compressed. */
const textOf = (rows: Entry[], asOf: string) => buildSummaryPdf(stateWith(rows), asOf, NO_CHARTS).output();

describe('the entries behind the statement', () => {
  const statement = buildStatement(stateWith(entries));

  it('are listed under each line, oldest first and undated last', () => {
    const [income] = statementDetails(statement.receipts);
    expect(income?.rows.map(r => [r.label, r.entries.map(e => e.particular)])).toEqual([['Donations', ['Early Donor', 'Late Donor', 'Undated Donor']]]);
  });
  it('leave out balances and both halves of a completed transfer', () => {
    expect(statementDetails(statement.receipts).map(s => s.title)).toEqual(['Income']);
    expect(statementDetails(statement.payments).map(s => [s.title, s.total])).toEqual([['Expenses', 80], ['Paid, but not an expense', 200]]);
  });
  it('add up to the line that they are under', () => {
    for (const side of [statement.receipts, statement.payments]) {
      for (const r of statementDetails(side).flatMap(s => s.rows)) expect(r.entries.reduce((s, e) => s + e.amount, 0)).toBe(r.amount);
    }
  });
});

describe('the summary PDF', () => {
  it('lists every income and expense entry', () => {
    const text = textOf(entries, '2026-12-31');
    for (const s of ['Receipts in detail', 'Payments in detail', 'Early Donor', 'Late Donor', 'Undated Donor', 'Flower Garlands', 'FD Creation']) expect(text).toContain(s);
    expect(text).not.toContain('Bank Withdrawal');
  });
  it('leaves out entries after its date', () => {
    const text = textOf(entries, '2026-12-10');
    expect(text).toContain('Early Donor');
    expect(text).not.toContain('Late Donor');
  });
  it('has no detail lists without entries, and more pages for more entries', () => {
    expect(textOf([], '2026-12-31')).not.toContain('in detail');
    const many = Array.from({ length: 200 }, (_, i) => row('Cash', 'OUTWARD', `Item ${i}`, 'Food', 1));
    const pages = (rows: Entry[]) => buildSummaryPdf(stateWith(rows), '2026-12-31', NO_CHARTS).getNumberOfPages();
    expect(pages(many)).toBeGreaterThan(pages(entries) + 2);
  });
});
