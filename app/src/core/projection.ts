import type { Entry, SheetRows } from './types';
import { toNum } from './format';
import { computeIncomeExpense, sumEntries, toPaise } from './incomeExpense';
import { paddedRange, type Cell, type ValueRange } from './sheetRows';

// What the Sangam expects to spend on each major expense in the year, and how
// the books compare with it. The projection has its own tab in the year's
// sheet. Nothing here changes any entry.

export const PROJECTION_TAB = 'Expense Projection';
/** The list the user keeps by hand. Only ever read, as a starting point. */
export const OWN_LIST_TAB = 'Projections';

export interface ProjectionLine {
  name: string;
  /** Null until an amount is set for this year. */
  amount: number | null;
  lastProjected: number | null;
  lastPaid: number | null;
  /** Other wordings of payments that belong here, besides the name. */
  words: string[];
}
/** `year` is a label such as "2026-27". */
export interface Projection { year: string; lines: ProjectionLine[] }

export const isStarted = (p: Projection): boolean => p.lines.some(l => l.amount !== null);

// ---- The sheet tab ---------------------------------------------------------

const HEADER = ['Expense', 'Projected', 'Last year projected', 'Last year paid', 'Also counts'];

export type ProjectionRead = { kind: 'none' } | { kind: 'unreadable' } | { kind: 'ok'; projection: Projection };

const readAmount = (cell: unknown): number | null => (/\d/.test(String(cell ?? '')) ? toNum(cell) : null);
const cleanText = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ');
export const parseWords = (text: string): string[] => text.split(',').map(cleanText).filter(Boolean);

export function parseProjection(rows: SheetRows): ProjectionRead {
  if (!rows.some(r => r.some(c => cleanText(c)))) return { kind: 'none' };
  const [header = [], ...body] = rows;
  const year = cleanText(header[5]).match(/^Year: (\d{4}-\d{2})$/)?.[1];
  // Someone rearranged the tab. Saving over it could lose their work.
  if (!year || HEADER.some((h, i) => cleanText(header[i]) !== h)) return { kind: 'unreadable' };
  const lines = body.filter(r => cleanText(r[0])).map((r): ProjectionLine => ({
    name: cleanText(r[0]), amount: readAmount(r[1]), lastProjected: readAmount(r[2]), lastPaid: readAmount(r[3]), words: parseWords(String(r[4] ?? ''))
  }));
  return { kind: 'ok', projection: { year, lines } };
}

/** Google would otherwise read "=..." as a formula and "1-2" as a date. The apostrophe is not part of the stored text. */
const asText = (s: string): string => (/^[=+\-@'\d]/.test(s) ? `'${s}` : s);

/** The whole tab, blanks included, so that removed lines disappear. */
export function projectionRange({ year, lines }: Projection): ValueRange {
  const rows: Cell[][] = lines.map(l => [asText(l.name), l.amount ?? '', l.lastProjected ?? '', l.lastPaid ?? '', asText(l.words.join(', '))]);
  return paddedRange(PROJECTION_TAB, 1, 'F', [[...HEADER, `Year: ${year}`], ...rows]);
}

/**
 * Reads the user's own list: a heading row with the expense, the expected
 * amount and the payment, then one expense per row. Null when it has no such heading.
 */
export function parseOwnList(rows: SheetRows, startYear: number): ProjectionLine[] | null {
  for (const [i, row] of rows.entries()) {
    const heads = row.map(c => cleanText(c).toLowerCase());
    const find = (re: RegExp) => heads.findIndex(h => re.test(h) && !h.includes('total'));
    const name = find(/expense|particular/), expected = find(/expected|projected|budget/), paid = find(/payment|paid|actual/);
    if (name < 0 || expected < 0 || name === expected) continue;
    // "2026 Expected Amount" in the 2026-27 books is this year's projection already.
    const isThisYear = Number(heads[expected]?.match(/\b(20\d{2})\b/)?.[1]) === startYear;
    const lines = rows.slice(i + 1).filter(r => /\p{L}/u.test(String(r[name] ?? ''))).map((r): ProjectionLine => {
      const wasExpected = readAmount(r[expected]), wasPaid = paid < 0 ? null : readAmount(r[paid]);
      return isThisYear
        ? { name: cleanText(r[name]), amount: wasExpected, lastProjected: null, lastPaid: null, words: [] }
        : { name: cleanText(r[name]), amount: wasPaid ?? wasExpected, lastProjected: wasExpected, lastPaid: wasPaid, words: [] };
    });
    return lines.length ? lines : null;
  }
  return null;
}

// ---- Matching payments to expenses -----------------------------------------

/** Lower case, without punctuation or a plural "s", so that "Flowers" and "Flower Advance" both contain "flower". */
const normalize = (s: unknown): string => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
  .split(' ').map(w => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w)).join(' ');
/** Whole words only: "tea" is not in "team". */
const contains = (text: string, term: string) => ` ${text} `.includes(` ${term} `);

interface Term { line: number; text: string; isWord: boolean }

function termsOf(lines: ProjectionLine[]): Term[] {
  return lines.flatMap(({ name, words }, line) => {
    const names = new Set([name, ...name.split(/[,&/]/)].map(normalize).filter(t => t.length > 1));
    return [
      ...Array.from(names, text => ({ line, text, isWord: false })),
      ...words.map(w => ({ line, text: normalize(w), isWord: true })).filter(t => t.text)
    ];
  });
}

/** How surely a payment belongs to a term: chosen by the user, then its category, then its wording. 0 is no match. */
function rank({ text, isWord }: Term, particular: string, category: string): number {
  if (particular === text) return isWord ? 4 : 3;
  if (contains(category, text)) return 2;
  return contains(particular, text) ? 1 : 0;
}

export interface ReportLine {
  name: string;
  projected: number;
  actual: number;
  /** What is left of the projection. Below zero when more was spent. */
  left: number;
  entries: Entry[];
}

export interface ProjectionReport {
  lines: ReportLine[];
  /** Expenses that belong to no line, largest first. */
  others: Entry[];
  projected: number;
  /** Spent on the projected expenses. */
  onList: number;
  othersTotal: number;
  /** Every expense in the books, as in Income and expenses. */
  spent: number;
  left: number;
}

const byAmount = (a: Entry, b: Entry) => toNum(b.amount) - toNum(a.amount);

/** Each expense counts once: under the best match, or under none. */
export function buildProjectionReport(lines: ProjectionLine[], entries: Entry[]): ProjectionReport {
  const terms = termsOf(lines);
  const matched: Entry[][] = lines.map(() => []);
  const others: Entry[] = [];
  const expenses = computeIncomeExpense(entries).expenseCategories.flatMap(c => c.entries);
  for (const e of expenses) {
    const particular = normalize(e.particular), category = normalize(e.category);
    let best: { term: Term; score: number } | null = null;
    for (const term of terms) {
      const score = rank(term, particular, category);
      if (score && (!best || score > best.score || (score === best.score && term.text.length > best.term.text.length))) best = { term, score };
    }
    (best ? matched[best.term.line] ?? others : others).push(e);
  }
  const rows = lines.map(({ name, amount }, i): ReportLine => {
    const own = (matched[i] ?? []).sort(byAmount);
    const actual = sumEntries(own);
    return { name, projected: amount ?? 0, actual, left: toPaise((amount ?? 0) - actual), entries: own };
  });
  const projected = toPaise(rows.reduce((s, r) => s + r.projected, 0));
  const spent = sumEntries(expenses);
  return {
    lines: rows, others: others.sort(byAmount), projected, spent,
    onList: toPaise(rows.reduce((s, r) => s + r.actual, 0)), othersTotal: sumEntries(others), left: toPaise(projected - spent)
  };
}

/** Counts this payment, and later ones with the same wording, under another line. */
export function countUnder(lines: ProjectionLine[], line: number, particular: string): ProjectionLine[] {
  const word = cleanText(particular.replaceAll(',', ' '));
  const key = normalize(word);
  if (!key) return lines;
  return lines.map((l, i) => {
    const words = l.words.filter(w => normalize(w) !== key);
    return { ...l, words: i === line ? [...words, word] : words };
  });
}

export function reportRows(r: ProjectionReport): [name: string, projected: number | '', actual: number, left: number | ''][] {
  return [
    ...r.lines.map((l): [string, number, number, number] => [l.name, l.projected, l.actual, l.left]),
    ...(r.others.length ? [['Not in the projection', '', r.othersTotal, ''] as [string, '', number, '']] : []),
    ['Total', r.projected, r.spent, r.left]
  ];
}

// ---- The next year ---------------------------------------------------------

/** The same expenses with no amounts yet, beside what this year projected and paid. Without entries, what was paid is unknown. */
export function nextYearLines(lines: ProjectionLine[], entries: Entry[] | null): ProjectionLine[] {
  const report = entries && buildProjectionReport(lines, entries);
  return lines.map((l, i) => ({ ...l, amount: null, lastProjected: l.amount, lastPaid: report?.lines[i]?.actual ?? null }));
}
