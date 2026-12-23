import { describe, expect, it } from 'vitest';
import { groupCollections } from '../src/core/collections';
import { parseCsvText, toCsv } from '../src/core/csv';
import { normalizeDateStr, toNum } from '../src/core/format';
import { mergeSyncItems, syncKey } from '../src/core/merge';
import { SPECIAL, STREET } from '../src/core/records';
import type { BookCollection, Cheque, Entry } from '../src/core/types';

const entry = (over: Partial<Entry> = {}): Entry => ({
  id: 'x', date: '2026-12-20', book: 'Bank', type: 'OUTWARD', particular: '  Hall   Rent ', category: 'Rent', reference: 'UTR 9', amount: 1200.5, ...over
});
const cheque: Cheque = {
  id: 'c', issuedDate: '21/10/2026', type: 'Cheque', chequeNumber: '649581', payee: 'Self', purpose: 'Recurring', amount: 12135, clearedDate: '2026-12-02', status: 'Cleared'
};
const book = (over: Partial<BookCollection> = {}): BookCollection => ({
  id: 'b', stream: STREET, bookLabel: 'Book #1', date: '2026-12-01', responsible: 'Ravi', amount: 500, remarks: '', streetNames: 'North St', ...over
});

describe('syncKey', () => {
  // Stored on every device by the original app. Never change these strings: a
  // device with unsaved changes would add all of its rows to the sheet again.
  it('keeps the stored format', () => {
    expect(syncKey('bank', entry())).toBe('bank|2026-12-20|OUTWARD|1200.50|hall rent|rent|utr 9');
    expect(syncKey('cash', entry({ book: 'Cash' }))).toBe('cash|2026-12-20|OUTWARD|1200.50|hall rent|rent');
    expect(syncKey('cheques', cheque)).toBe('2026-10-21|649581|self|recurring|12135.00|2026-12-02|cleared|Cheque');
    expect(syncKey('street', book())).toBe('street|book #1|2026-12-01|ravi|500.00||north st');
  });
});

describe('mergeSyncItems', () => {
  const key = (e: Entry) => syncKey('bank', e);
  const [a, b, mine, theirs] = ['A', 'B', 'Mine', 'Theirs'].map(particular => entry({ id: particular, particular })) as [Entry, Entry, Entry, Entry];
  const names = (rows: Entry[]) => rows.map(r => r.particular).sort();

  it('keeps additions from both sides and applies the local delete', () => {
    expect(names(mergeSyncItems('bank', [a, b, theirs], [key(a), key(b)], [a, mine]))).toEqual(['A', 'Mine', 'Theirs']);
  });
  it('deletes nothing when this device has never synced', () => {
    expect(names(mergeSyncItems('bank', [a, b], null, [mine]))).toEqual(['A', 'B', 'Mine']);
  });
  it('counts identical rows', () => {
    expect(mergeSyncItems('bank', [a, a], [key(a), key(a)], [a])).toHaveLength(1);
  });
});

describe('formats', () => {
  it.each([['09/04/2026', '2026-04-09'], ['1/4/26', '2026-04-01'], ['05-Apr-2026', '2026-04-05'], ['2026-12-01', '2026-12-01'], ['', '']])(
    'reads the date %j', (raw, iso) => { expect(normalizeDateStr(raw)).toBe(iso); });
  it.each([['₹5,000.50', 5000.5], ['', 0], ['abc', 0], [12, 12]])('reads the amount %j', (raw, n) => { expect(toNum(raw)).toBe(n); });
  it('reads back the CSV it writes', () => {
    const rows = [['a "quoted" name', 'x, y'], ['two\nlines', '']];
    expect(parseCsvText(toCsv(['H1', 'H2'], rows))).toEqual([['H1', 'H2'], ...rows]);
  });
});

describe('groupCollections', () => {
  const books = [
    book({ id: '1', bookLabel: 'Book #10' }), book({ id: '2', bookLabel: 'Book #2', remarks: 'late' }),
    book({ id: '3', bookLabel: 'Book #2', remarks: 'paid' }), book({ id: '4', stream: SPECIAL, responsible: '' })
  ];
  it('groups by book and member in number order', () => {
    const [street, special] = groupCollections(books, 'type_book_resp');
    expect(street?.groups.map(g => [g.bookLabel, g.amount, g.remarks])).toEqual([['Book #2', 1000, 'late; paid'], ['Book #10', 500, '']]);
    expect(special?.bookCount).toBe(1);
  });
  it('groups by member', () => {
    const [street] = groupCollections(books, 'type_resp');
    expect(street?.groups.map(g => [g.responsible, g.items.map(i => i.id)])).toEqual([['Ravi', ['2', '3', '1']]]);
  });
});
