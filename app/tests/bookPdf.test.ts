import { describe, expect, it } from 'vitest';
import { bookPdfName, buildBookReport, NO_FILTER, type BookFilter } from '../src/core/bookReport';
import { computeBookLedger } from '../src/core/totals';
import type { Book, Entry, EntryType } from '../src/core/types';
import { buildBookPdf } from '../src/pdf/bookPdf';
import { pdfText } from '../src/pdf/letterhead';

let seq = 0;
const row = (date: string, type: EntryType, amount: number, extra: Partial<Entry> = {}): Entry =>
  ({ id: `t${++seq}`, date, book: 'Bank', type, particular: `Item ${seq}`, category: 'Rent', reference: '', amount, ...extra });
const state = {
  openingBank: 1000, openingCash: 50,
  entries: [
    row('2026-11-05', 'INWARD', 500), row('2026-11-20', 'OUTWARD', 200, { category: 'Food' }),
    row('2026-12-01', 'INWARD', 40), row('2026-12-09', 'OUTWARD', 10, { category: 'Food' }),
    row('2026-12-10', 'OUTWARD', 20, { book: 'Cash' })
  ]
};
const report = (book: Book, filter: Partial<BookFilter> = {}, keep: (e: Entry) => boolean = () => true) =>
  buildBookReport(state, book, { ...NO_FILTER, ...filter }, computeBookLedger(state, book).filter(keep));

describe('the report behind a book PDF', () => {
  it('covers the whole book, and only that book', () => {
    const bank = buildBookReport(state, 'Bank');
    expect([bank.rows.length, bank.received, bank.paid, bank.balances, bank.filters]).toEqual([4, 540, 210, { opening: 1000, closing: 1330 }, []]);
    expect(buildBookReport(state, 'Cash').balances).toEqual({ opening: 50, closing: 30 });
  });

  it('opens a month with the balance that the month before closed with', () => {
    const r = report('Bank', { month: '2026-12' }, e => e.date.startsWith('2026-12'));
    expect([r.balances, r.received, r.paid, r.filters]).toEqual([{ opening: 1300, closing: 1330 }, 40, 10, ['Dec-2026']]);
  });

  it('gives no opening or closing balance when entries in between are left out', () => {
    expect(report('Bank', { category: 'Food' }, e => e.category === 'Food').balances).toBeNull();
    expect(report('Bank', { month: 'Undated' }, e => e.date !== '2026-11-20').balances).toBeNull();
    expect(report('Bank', { type: 'INWARD', search: ' item ' }).filters).toEqual(['Receipts only', 'Search: "item"']);
  });

  it('shows the opening balance of a book without entries', () => {
    expect(buildBookReport({ ...state, entries: [] }, 'Cash').balances).toEqual({ opening: 50, closing: 50 });
  });

  it('names the file after what is in it', () => {
    expect(bookPdfName('Bank', '2026', NO_FILTER)).toBe('BankBook_2026.pdf');
    expect(bookPdfName('Cash', '2026', { ...NO_FILTER, month: '2026-12' })).toBe('CashBook_2026-12.pdf');
    expect(bookPdfName('Cash', '2026', { ...NO_FILTER, search: 'tea' })).toBe('CashBook_2026_filtered.pdf');
  });
});

describe('the book PDF', () => {
  it('goes on over as many pages as the book needs', () => {
    const entries = Array.from({ length: 240 }, (_, i) => row('2026-12-01', 'INWARD', i + 1));
    expect(buildBookPdf(buildBookReport({ ...state, entries }, 'Bank'), '2026', 'INR').getNumberOfPages()).toBeGreaterThan(3);
    expect(buildBookPdf(buildBookReport({ ...state, entries: [] }, 'Bank'), '2026', 'INR').getNumberOfPages()).toBe(1);
  });

  it('never prints wrong letters for ones that its font does not have', () => {
    expect(pdfText('Tea – “hall”\n₹500 கோவில்')).toBe('Tea - "hall" Rs. 500 ?');
    expect(pdfText('Café & Co (10%)')).toBe('Café & Co (10%)');
  });
});
