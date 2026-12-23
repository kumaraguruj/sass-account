import type { BookCollection, Cheque, Entry, SheetLayout, SheetRows, SyncTab } from './types';
import { normalizeDateStr } from './format';
import { parseBookRows, parseChequeRows, parseCollectionRows, type ParsedBook } from './parse';
import { SPECIAL, STREET } from './records';
import { buildTabRanges, INITIAL_LAYOUT, openingRange, TAB_NAMES, type ValueRange } from './sheetRows';
import type { Records } from './totals';
import { buildYearEnd, financialYear, type FinancialYear } from './yearEnd';

// Each financial year has its own Google Sheet. To start a year, the user copies
// the closed year's sheet, and the app empties the copy and writes the opening
// balances in it. Emptying the wrong sheet would destroy real books, so
// planNewYear only ever returns writes for a sheet it has proved to be an
// untouched copy of the current one. Everything here is pure: sync/yearSwitch.ts
// reads the two sheets and sends the writes.

// ---- Marks -----------------------------------------------------------------

/** Row 1 of the Activity Log tab, after the save ids in J1. Row 1, because appended log rows push the rows below it down. */
export interface YearMarks {
  /** The id of the sheet that these books live in. A copy made in Google Sheets still names the original. */
  own: string;
  /** Set once the year is closed. */
  next: YearLink | null;
  previous: YearLink | null;
}
export interface YearLink { label: string; sheetId: string }

export const NO_MARKS: YearMarks = { own: '', next: null, previous: null };

export function parseMarks(cells: string[]): YearMarks {
  const read = (name: string, pattern: string) => {
    const found = cells.map(c => String(c ?? '').match(new RegExp(`^${name}: ${pattern}$`))).find(Boolean);
    return found ?? null;
  };
  const link = (name: string): YearLink | null => {
    const m = read(name, '(\\d{4}-\\d{2}) ([\\w-]+)');
    return m?.[1] && m[2] ? { label: m[1], sheetId: m[2] } : null;
  };
  return { own: read('sheet', '([\\w-]+)')?.[1] ?? '', next: link('next'), previous: link('previous') };
}

const linkText = (name: string, link: YearLink | null) => (link ? `${name}: ${link.label} ${link.sheetId}` : '');

export const marksRange = (activityTab: string, marks: YearMarks): ValueRange =>
  ({ range: `'${activityTab}'!K1:M1`, majorDimension: 'ROWS', values: [[`sheet: ${marks.own}`, linkText('next', marks.next), linkText('previous', marks.previous)]] });

export const yearOfLink = (link: YearLink): FinancialYear => financialYear(Number(link.label.slice(0, 4)));

/** Accepts a sheet's address or its bare id. */
export function parseSheetId(input: string): string {
  const text = input.trim();
  return text.match(/\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]{20,})/)?.[1] ?? (/^[\w-]{20,}$/.test(text) ? text : '');
}

// ---- Reading a sheet -------------------------------------------------------

export interface SheetCopy { id: string; tabs: Record<SyncTab, SheetRows>; marks: YearMarks }

interface Books extends Records { booksStart: string; bank: ParsedBook; cash: ParsedBook; layout: SheetLayout }

function parseBooks({ tabs }: SheetCopy): Books {
  const bank = parseBookRows(tabs.bank, 'Bank');
  const cash = parseBookRows(tabs.cash, 'Cash');
  const cheques = parseChequeRows(tabs.cheques);
  const street = parseCollectionRows(tabs.street, STREET);
  const special = parseCollectionRows(tabs.special, SPECIAL);
  return {
    bank, cash,
    booksStart: bank.openingDate || cash.openingDate,
    openingBank: bank.opening, openingCash: cash.opening,
    entries: [...bank.entries, ...cash.entries], cheques: cheques.items, bookCollections: [...street.items, ...special.items],
    layout: {
      ...INITIAL_LAYOUT,
      bankDataStartRow: bank.dataStartRow, cashDataStartRow: cash.dataStartRow, cashHeaderRow: cash.headerRow, cashHasCategoryHeader: cash.hasCategoryHeader,
      chequeDataStartRow: cheques.dataStartRow, chequeHasSNo: cheques.hasSNo, street: street.layout, special: special.layout
    }
  };
}

/** Cell for cell, apart from the blanks that Google leaves off the ends. */
function hasSameRows(a: SheetRows, b: SheetRows): boolean {
  const tidy = (rows: SheetRows) => {
    const cells = rows.map(r => {
      const row = r.map(c => String(c ?? ''));
      while (row.at(-1) === '') row.pop();
      return row;
    });
    while (cells.at(-1)?.length === 0) cells.pop();
    return JSON.stringify(cells);
  };
  return tidy(a) === tidy(b);
}

export const isDatedFrom = (date: unknown, start: string): boolean => {
  const d = normalizeDateStr(date);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= start;
};
export const recordDate = (item: Entry | Cheque | BookCollection): string => ('issuedDate' in item ? item.issuedDate : item.date);

// ---- The plan --------------------------------------------------------------

export type NewYearPlan =
  | { kind: 'refused'; reason: string }
  /** The sheet already has next year's books. Only its two opening balances may be written. */
  | { kind: 'reopen'; year: FinancialYear; next: FinancialYear; bank: number; cash: number; ranges: ValueRange[] }
  | { kind: 'setUp'; year: FinancialYear; next: FinancialYear; bank: number; cash: number; ranges: ValueRange[]; carried: { entries: number; cheques: number; books: number } };

const TABS = Object.keys(TAB_NAMES) as SyncTab[];
const refused = (reason: string): NewYearPlan => ({ kind: 'refused', reason });

interface PlanInput {
  current: SheetCopy;
  target: SheetCopy;
  today: string;
  /** Sheets that must never be emptied, whatever they look like. */
  protectedIds: string[];
  /** Lets the preview try this out before the year is over. */
  allowEarly: boolean;
}

export function planNewYear({ current, target, today, protectedIds, allowEarly }: PlanInput): NewYearPlan {
  if (!target.id) return refused('That is not a Google Sheet address.');
  if (target.id === current.id) return refused('That is the sheet you are closing, not a copy of it.');
  if (protectedIds.includes(target.id)) return refused("That is the Sangam's own live sheet. It can never be emptied.");

  const books = parseBooks(current);
  const { bank, cash } = books;
  if (!books.entries.length) return refused('The current sheet has no entries, so there is no year to close.');
  if (bank.openingRow === null || cash.openingRow === null) {
    return refused(`Add an Opening Balance row to the ${bank.openingRow === null ? TAB_NAMES.bank : TAB_NAMES.cash} tab first. Enter 0 if it opened with nothing.`);
  }
  const yearEnd = buildYearEnd(books, today);
  const { year, closing } = yearEnd;
  const next = financialYear(year.startYear + 1);
  if (!yearEnd.isOver && !allowEarly) return refused(`The year ends on 31 March ${year.startYear + 1}. Close it after that.`);
  if (closing.bank < 0 || closing.cash < 0) return refused(`${closing.cash < 0 ? 'CashBook' : 'BankBook'} closes below zero. Put that right first, or the mistake carries into ${next.label}.`);

  const closedInto = current.marks.next;
  if (closedInto && closedInto.sheetId !== target.id) {
    return refused(`${year.label} was already closed into another sheet for ${closedInto.label}. To start again, clear cell L1 of the Activity Log tab first.`);
  }

  const isSetUp = target.marks.own === target.id;
  if (isSetUp && target.marks.previous?.sheetId === current.id) {
    const opened = parseBooks(target);
    const bankRow = opened.bank.openingRow, cashRow = opened.cash.openingRow;
    if (bankRow === null || cashRow === null) return refused(`The ${next.label} sheet has lost an Opening Balance row. Add it back in Google Sheets first.`);
    const ranges = [
      ...(opened.bank.opening !== closing.bank ? [openingRange('bank', bankRow, next.start, closing.bank)] : []),
      ...(opened.cash.opening !== closing.cash ? [openingRange('cash', cashRow, next.start, closing.cash)] : [])
    ];
    return { kind: 'reopen', year, next, ...closing, ranges };
  }

  // Proof that the target may be emptied: it still carries the current sheet's
  // marks, which an original does not, and every row matches.
  if (isSetUp) return refused('That sheet has books of its own, so it was left alone. Make a new copy of the current sheet.');
  if (target.marks.own !== current.marks.own) return refused('That sheet was not copied from the current one, or the current one was saved since. Make a new copy.');
  const different = TABS.filter(t => !hasSameRows(current.tabs[t], target.tabs[t]));
  if (different.length) {
    return refused(`${different.map(t => TAB_NAMES[t]).join(', ')} ${different.length > 1 ? 'do' : 'does'} not match the current sheet, so nothing was changed. Make a new copy.`);
  }

  const isNextYears = (item: Entry | Cheque | BookCollection) => isDatedFrom(recordDate(item), next.start);
  const pending = new Set(yearEnd.pendingCheques);
  const records: Records = {
    openingBank: closing.bank, openingCash: closing.cash,
    entries: books.entries.filter(isNextYears),
    cheques: books.cheques.filter(c => pending.has(c) || isNextYears(c)),
    bookCollections: books.bookCollections.filter(isNextYears)
  };
  const layout: SheetLayout = { ...books.layout, bankDataStartRow: bank.openingRow + 1, cashDataStartRow: cash.openingRow + 1 };
  return {
    kind: 'setUp', year, next, ...closing,
    ranges: [
      openingRange('bank', bank.openingRow, next.start, closing.bank),
      openingRange('cash', cash.openingRow, next.start, closing.cash),
      ...TABS.flatMap(t => buildTabRanges(t, records, layout, target.tabs[t].length))
    ],
    carried: { entries: records.entries.length, cheques: records.cheques.length, books: records.bookCollections.length }
  };
}

/** Whether a sheet read back after the writes opens with the planned balances and holds only what was carried over. */
export function isSetUpAsPlanned(target: SheetCopy, plan: Extract<NewYearPlan, { kind: 'setUp' | 'reopen' }>): boolean {
  const b = parseBooks(target);
  return b.openingBank === plan.bank && b.openingCash === plan.cash
    && (plan.kind === 'reopen' || (b.entries.length === plan.carried.entries && b.cheques.length === plan.carried.cheques && b.bookCollections.length === plan.carried.books));
}
