import { describe, expect, it } from 'vitest';
import { computeIncomeExpense } from '../src/core/incomeExpense';
import { buildProjectionReport, countUnder, nextYearLines, parseOwnList, parseProjection, projectionRange, reportRows, type ProjectionLine } from '../src/core/projection';
import type { Entry, SheetRows } from '../src/core/types';

let seq = 0;
const pay = (particular: string, category: string, amount: number, extra: Partial<Entry> = {}): Entry =>
  ({ id: `e${seq++}`, date: '2026-12-10', book: 'Cash', type: 'OUTWARD', particular, category, reference: '', amount, ...extra });
const line = (name: string, amount: number | null = 100, ...words: string[]): ProjectionLine => ({ name, amount, lastProjected: null, lastPaid: null, words });
const where = (lines: ProjectionLine[], e: Entry) => buildProjectionReport(lines, [e]).lines.find(l => l.entries.length)?.name ?? null;

describe('which expense a payment counts under', () => {
  it.each<[string, string, string | null]>([
    ['Tent supplier', 'Pandal', 'Pandal'],
    ['Flower Advance', 'General', 'Flowers'],
    ['Pandal Team Gift', 'Gift', 'Gift'], // the category is surer than the wording
    ['Cash gift - pandal team', 'General', 'Gift'],
    ['Team lunch', 'General', null], // "tea" is not in "team"
    ['Morning tea', 'General', 'Tea'],
    ['Plantain leaf', 'General', 'Thattu & Plantain Leaf'],
    ['Stage hire', 'General', null]
  ])('%s (%s)', (particular, category, expected) => {
    expect(where([line('Pandal'), line('Flowers'), line('Gift', 1, 'cash gift'), line('Tea'), line('Thattu & Plantain Leaf')], pay(particular, category, 5))).toBe(expected);
  });
  it('a choice by the user beats the category, moves with the next choice, and holds for later payments', () => {
    const e = pay('Stage, lights', 'Pandal', 5);
    const first = countUnder([line('Pandal'), line('Electrical'), line('Music')], 1, e.particular);
    expect(where(first, e)).toBe('Electrical');
    const second = countUnder(first, 2, e.particular);
    expect(where(second, e)).toBe('Music');
    expect(second[1]?.words).toEqual([]);
    expect(where(second, pay('Stage lights balance', 'General', 5))).toBe('Music');
  });
});

describe('the report', () => {
  const entries = [
    pay('Advance', 'Pandal', 60), pay('Balance', 'Pandal', 70.5, { book: 'Bank' }), pay('Courier', 'General', 9), pay('Garland', 'Flower', 20),
    pay('Cash Withdrawal (Self)', 'Contra Transfer', 500, { book: 'Bank' }), pay('FD Creation', 'Bank', 900, { book: 'Bank' }), pay('Donor', 'Pandal', 40, { type: 'INWARD' })
  ];
  const r = buildProjectionReport([line('Pandal', 100), line('Flower', 50), line('Crackers', 10)], entries);
  it('counts every expense once, and leaves out transfers, fixed deposits and receipts', () => {
    expect(r.spent).toBe(computeIncomeExpense(entries).expense);
    expect([r.projected, r.onList, r.othersTotal, r.spent, r.left]).toEqual([160, 150.5, 9, 159.5, 0.5]);
  });
  it('gives what is left of each, below zero when over', () => {
    expect(reportRows(r)).toEqual([['Pandal', 100, 130.5, -30.5], ['Flower', 50, 20, 30], ['Crackers', 10, 0, 10], ['Not in the projection', '', 9, ''], ['Total', 160, 159.5, 0.5]]);
  });
  it('sets up the next year with blank amounts beside this year\'s figures', () => {
    const [pandal] = nextYearLines([line('Pandal', 100, 'tent')], entries);
    expect(pandal).toEqual({ name: 'Pandal', amount: null, lastProjected: 100, lastPaid: 130.5, words: ['tent'] });
  });
});

describe('the sheet tab', () => {
  const asRows = (p: Parameters<typeof projectionRange>[0]): SheetRows => projectionRange(p).values.map(r => r.map(c => String(c).replace(/^'/, '')));
  it('reads back what was written', () => {
    const projection = { year: '2026-27', lines: [{ ...line('=Pandal', 1200.5, 'tent', 'poles'), lastProjected: 0 }, line('60th year', null)] };
    expect(parseProjection(asRows(projection))).toEqual({ kind: 'ok', projection });
    expect(projectionRange(projection).values[1]?.[0]).toBe("'=Pandal");
  });
  it('tells an empty tab from one that was rearranged', () => {
    expect(parseProjection([])).toEqual({ kind: 'none' });
    expect(parseProjection([['Expense', 'Amount'], ['Pandal', '5']])).toEqual({ kind: 'unreadable' });
  });
});

describe('the list kept by hand', () => {
  const rows = [[' ', 'Expense Detail', '2025 Expected Amount', 'Payment', 'Total Expected Expenses'], ['1', 'Pandal', '1,000', '900', '1500'], ['2', 'Towel', '', '52'], ['3', 'Cooking', '70', ''], ['', '', '', '5']];
  it('starts from what was paid last year, or else expected', () => {
    expect(parseOwnList(rows, 2026)?.map(l => [l.name, l.amount, l.lastProjected, l.lastPaid])).toEqual([['Pandal', 900, 1000, 900], ['Towel', 52, null, 52], ['Cooking', 70, 70, null]]);
  });
  it('takes the expected amounts of this year as they are', () => {
    expect(parseOwnList(rows, 2025)?.map(l => [l.amount, l.lastPaid])).toEqual([[1000, null], [null, null], [70, null]]);
  });
  it('ignores a tab without such headings', () => { expect(parseOwnList([['Date', 'Donor'], ['1', 'x']], 2026)).toBeNull(); });
});
