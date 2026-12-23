import { describe, expect, it } from 'vitest';
import { isSetUpAsPlanned, NO_MARKS, parseMarks, parseSheetId, planNewYear, type NewYearPlan, type SheetCopy } from '../src/core/newYear';
import type { SheetRows, SyncTab } from '../src/core/types';

const CURRENT = 'current-sheet-000000001';
const COPY = 'copy-of-sheet-0000000001';
const LIVE = 'live-sheet-0000000000001';

const books = (): Record<SyncTab, SheetRows> => ({
  bank: [['S No', 'Date', 'Particular', 'Purpose', 'Reference', 'Inward', 'Outward', 'Bank Balance'],
    ['', '01/04/2026', 'Opening Balance', '', '', '1,000.00', '', '1000'],
    ['1', '09/04/2026', 'Arun K', 'Seva', '451', '500.25', '', '1500.25'],
    ['2', '01/04/2027', 'Early bird', 'Seva', '452', '70', '', '1570.25']],
  cash: [['S No', 'Date', 'Particular', 'Inward', 'Outward', 'Current Balance', 'Category'],
    ['', '01/04/2026', 'Opening Balance', '300'],
    ['1', '26/05/2026', 'Tea', '', '300', '0', 'General']],
  cheques: [['S No', 'Issued Date', 'Cheque Number', 'Cheque Name', 'Purpose', 'Amount', 'Cleared Date', 'Status'],
    ['1', '21/10/2026', '649581', 'Self', '', '100', '2026-12-02', 'Cleared', 'Cheque'],
    ['2', '20/03/2027', '649582', 'Printer', 'Books', '900', '', 'Pending', 'Cheque']],
  street: [['Book Number', 'Date', 'Responsible', 'Total Amount', 'Remarks', 'Street Names'], ['1', '2026-12-01', 'Ravi', '500', '', 'North St'], ['2', '', '', '', '', 'South St']],
  special: [['Book Number', 'Date', 'Responsible', 'Total Amount'], ['1', '2026-12-01', 'Guru', '1000']]
});
const sheet = (id: string, own = '', tabs = books()): SheetCopy => ({ id, tabs, marks: { ...NO_MARKS, own } });
const plan = (current: SheetCopy, target: SheetCopy, extra: { today?: string; allowEarly?: boolean } = {}): NewYearPlan =>
  planNewYear({ current, target, today: '2027-04-02', protectedIds: [LIVE], allowEarly: false, ...extra });

/** The target after the plan's writes. */
function apply(target: SheetCopy, p: NewYearPlan): SheetCopy {
  if (p.kind === 'refused') throw new Error(p.reason);
  const names: Record<string, SyncTab> = { 'Bank Book': 'bank', 'Cash Book': 'cash', 'Cheques Issued': 'cheques', 'Street Collection': 'street', 'Special Book Collection': 'special' };
  const tabs = structuredClone(target.tabs);
  for (const { range, values } of p.ranges) {
    const [, name = '', row = ''] = range.match(/^'(.+)'!A(\d+):/) ?? [];
    values.forEach((v, i) => { tabs[names[name]!][Number(row) - 1 + i] = v.map(String); });
  }
  return { ...target, tabs };
}
const filled = (rows: SheetRows) => rows.filter(r => r?.some(c => c !== ''));

describe('which sheet may be emptied', () => {
  const refusal = (current: SheetCopy, target: SheetCopy, extra = {}) => {
    const p = plan(current, target, extra);
    expect(p.kind).toBe('refused');
    expect(p).not.toHaveProperty('ranges');
    return p.kind === 'refused' ? p.reason : '';
  };
  it('accepts an untouched copy, whether or not the sheet carries marks yet', () => {
    expect(plan(sheet(CURRENT), sheet(COPY)).kind).toBe('setUp');
    expect(plan(sheet(CURRENT, CURRENT), sheet(COPY, CURRENT)).kind).toBe('setUp');
  });
  it('never the current sheet itself', () => { expect(refusal(sheet(CURRENT, CURRENT), sheet(CURRENT, CURRENT))).toMatch(/sheet you are closing/); });
  it('never the live sheet, even with the same rows', () => { expect(refusal(sheet(CURRENT), sheet(LIVE))).toMatch(/live sheet/); });
  it('never an original, even when this device is on a copy with the same rows', () => {
    expect(refusal(sheet(CURRENT, 'original-sheet-00000001'), sheet('original-sheet-00000001', 'original-sheet-00000001'))).toMatch(/books of its own/);
  });
  it('never a copy of some other sheet', () => { expect(refusal(sheet(CURRENT, CURRENT), sheet(COPY, 'other-sheet-00000000001'))).toMatch(/not copied/); });
  it('never an unmarked sheet once the current one is marked', () => { expect(refusal(sheet(CURRENT, CURRENT), sheet(COPY))).toMatch(/not copied/); });
  it.each(['bank', 'cash', 'cheques', 'street', 'special'] as const)('never one whose %s rows differ', tab => {
    const tabs = books();
    tabs[tab].push(['9', '2026-12-02', 'Someone', '1']);
    expect(refusal(sheet(CURRENT), sheet(COPY, '', tabs))).toMatch(/not match/);
    expect(refusal(sheet(CURRENT, '', tabs), sheet(COPY))).toMatch(/not match/);
  });
  it('never an empty or unreadable address', () => { expect(refusal(sheet(CURRENT), sheet(''))).toMatch(/address/); });
  it('not a second sheet once the year is closed into another', () => {
    const closed = sheet(CURRENT, CURRENT);
    closed.marks.next = { label: '2027-28', sheetId: 'another-copy-0000000001' };
    expect(refusal(closed, { ...sheet(COPY, CURRENT), marks: closed.marks })).toMatch(/already closed/);
  });
  it('not before the year is over, except in the preview', () => {
    expect(refusal(sheet(CURRENT), sheet(COPY), { today: '2027-03-31' })).toMatch(/31 March 2027/);
    expect(plan(sheet(CURRENT), sheet(COPY), { today: '2026-12-23', allowEarly: true }).kind).toBe('setUp');
  });
  it('not while cash closes below zero, or an opening balance is missing', () => {
    const negative = books();
    negative.cash.push(['2', '27/05/2026', 'Flowers', '', '1', '', 'General']);
    expect(refusal(sheet(CURRENT, '', negative), sheet(COPY, '', negative))).toMatch(/CashBook closes below zero/);
    const noOpening = books();
    noOpening.bank.splice(1, 1);
    expect(refusal(sheet(CURRENT, '', noOpening), sheet(COPY, '', noOpening))).toMatch(/Opening Balance row to the Bank Book/);
  });
});

describe('setting up the copy', () => {
  const target = sheet(COPY);
  const p = plan(sheet(CURRENT), target);
  const after = apply(target, p);

  it('opens with the closing balances, zero included, and carries what belongs to the new year', () => {
    expect(p).toMatchObject({ bank: 1500.25, cash: 0, carried: { entries: 1, cheques: 1, books: 0 } });
    expect(filled(after.tabs.bank).slice(1)).toEqual([['', '2027-04-01', 'Opening Balance', '', '', '1500.25', '', '1500.25'], ['1', '2027-04-01', 'Early bird', 'Seva', '452', '70', '', '1570.25']]);
    expect(filled(after.tabs.cash).slice(1)).toEqual([['', '2027-04-01', 'Opening Balance', '0', '', '0', '']]);
    expect(filled(after.tabs.cheques).slice(1).map(r => r[2])).toEqual(['649582']);
    expect([filled(after.tabs.street).length, filled(after.tabs.special).length]).toEqual([1, 1]);
  });
  it('reads back as planned, and notices when it does not', () => {
    if (p.kind === 'refused') throw new Error(p.reason);
    expect(isSetUpAsPlanned(after, p)).toBe(true);
    expect(isSetUpAsPlanned(target, p)).toBe(false);
  });
  it('clears rows below row 1000 as well', () => {
    const long = books();
    for (let i = 0; i < 1200; i++) long.bank.push([String(i), '10/04/2026', `Donor ${i}`, 'Seva', '', '1', '', '']);
    const big = sheet(COPY, '', long);
    expect(filled(apply(big, plan(sheet(CURRENT, '', structuredClone(long)), big)).tabs.bank)).toHaveLength(3);
  });
  it('afterwards only ever changes the two opening balances', () => {
    const opened: SheetCopy = { ...after, marks: { own: COPY, next: null, previous: { label: '2026-27', sheetId: CURRENT } } };
    const closed = sheet(CURRENT, CURRENT);
    expect(plan(closed, opened)).toMatchObject({ kind: 'reopen', ranges: [] });
    closed.tabs.cash.push(['2', '27/05/2026', 'Found in the box', '25', '', '', 'General']);
    const again = plan(closed, opened);
    expect(again).toMatchObject({ kind: 'reopen', cash: 25, ranges: [{ range: "'Cash Book'!A2:G2" }] });
    expect(filled(apply(opened, again).tabs.bank)).toHaveLength(3);
  });
});

describe('addresses and marks', () => {
  it.each([
    [`https://docs.google.com/spreadsheets/d/${COPY}/edit?gid=0#gid=0`, COPY], [`https://docs.google.com/spreadsheets/u/1/d/${COPY}`, COPY],
    [` ${COPY} `, COPY], ['https://example.com/', ''], ['2027', ''], ['', '']
  ])('reads the id from "%s"', (text, id) => { expect(parseSheetId(text)).toBe(id); });
  it('ignores anything that is not a mark', () => {
    expect(parseMarks(['sheet: abc', 'next: 2027-28 def', ''])).toEqual({ own: 'abc', next: { label: '2027-28', sheetId: 'def' }, previous: null });
    expect(parseMarks(['', 'next: soon'])).toEqual(NO_MARKS);
  });
});
