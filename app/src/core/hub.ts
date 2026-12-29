import type { AppState, Book, BookCollection, Cheque, Entry } from './types';
import { formatDisplayDate, normalizeDateStr, plural, toNum } from './format';
import { classifyEntry, pairTransfers, sumEntries, toPaise } from './incomeExpense';
import { asStream, isBankBookNeftEntry, SPECIAL } from './records';
import { computeBookLedger } from './totals';
import { yearOfBooks } from './yearEnd';

// Looks for records that break a basic accounting rule and works out the likely
// correction. Plain rules over the records on this device: nothing is sent
// anywhere, and nothing is changed until the user saves a suggestion.

export type EntryDraft = Partial<Omit<Entry, 'id'>>;
export type ChequeDraft = Partial<Omit<Cheque, 'id'>>;

export type Fix =
  | { kind: 'addEntry'; label: string; draft: EntryDraft & { book: Book } }
  | { kind: 'editEntry'; label: string; id: string; draft?: EntryDraft }
  | { kind: 'deleteEntry'; label: string; id: string }
  | { kind: 'addCheque'; label: string; draft: ChequeDraft }
  | { kind: 'editCheque'; label: string; id: string }
  | { kind: 'openBook'; label: string; book: Book };

export interface HubItem {
  /** Made from what the records say, not from their ids, which change when the sheet is read again. */
  key: string;
  /** The records it is about, or for a balance the days, so that a finding is recognised after its records are edited. */
  ids: string[];
  title: string;
  detail: string;
  /** What the rule works out the record should be. */
  suggestion?: string;
  fixes: Fix[];
}

/** `fix`: the books cannot be right as they are. `check`: may be right, worth a look. `tidy`: only affects reports. */
export type Level = 'fix' | 'check' | 'tidy';

export interface Check { id: string; level: Level; title: string; rule: string; items: HubItem[] }

export interface Forecast {
  cashNow: number;
  bankNow: number;
  /** CashBook and BankBook once the missing halves of transfers are added. */
  cashAfter: number;
  bankAfter: number;
  missingTransfers: number;
  /** The lowest day-end cash balance after that, when it is below zero. */
  cashLow: { date: string; amount: number } | null;
  pendingCheques: { count: number; amount: number };
}

type HubInput = Pick<AppState, 'openingBank' | 'openingCash' | 'entries' | 'cheques' | 'bookCollections' | 'booksStart'>;
type Money = (amount: unknown) => string;

const DAY_MS = 86_400_000;
const CHEQUE_MATCH_DAYS = 10;
const TRANSFER_MATCH_DAYS = 7;
/** Banks in India refuse a cheque presented more than three months after its date. */
const CHEQUE_VALID_DAYS = 90;
/** A bank payment this little above the cheque or NEFT amount is probably a fee. */
const LIKELY_FEE = 60;

const bookOf = (e: Pick<Entry, 'book'>): Book => (e.book === 'Cash' ? 'Cash' : 'Bank');
const bookName = (book: Book) => `${book}Book`;
const words = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const isoDate = (date: unknown): string => {
  const iso = normalizeDateStr(date);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(Date.parse(iso)) ? iso : '';
};
const daysBetween = (a: unknown, b: unknown): number => {
  const from = isoDate(a), to = isoDate(b);
  return from && to ? (Date.parse(to) - Date.parse(from)) / DAY_MS : NaN;
};
const isWithin = (a: unknown, b: unknown, days: number) => Math.abs(daysBetween(a, b)) <= days;
const entryKey = (e: Entry) => [bookOf(e), isoDate(e.date) || words(e.date), e.type, toNum(e.amount), words(e.particular), words(e.reference)].join('|');
const groupBy = <T>(list: T[], keyOf: (item: T) => string): Map<string, T[]> => {
  const groups = new Map<string, T[]>();
  for (const item of list) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
};

const NO_REFERENCE = /^(?:|-|tbd|na|n\/a|nil|none|contra|self)$/;
const referenceOf = (e: Entry) => (NO_REFERENCE.test(words(e.reference)) ? '' : words(e.reference));
/** Indian cheque numbers have six digits. */
export const chequeNumberIn = (e: Entry): string => String(e.reference ?? '').match(/\b\d{6}\b/)?.[0] ?? '';

// ---- Transfers -------------------------------------------------------------

const OTHER_HALF: Record<Book, Record<Entry['type'], string>> = {
  Bank: { INWARD: 'Cash Deposit to Bank', OUTWARD: 'Bank Withdrawal' },
  Cash: { INWARD: 'Cash Withdrawal', OUTWARD: 'Cash Deposit' }
};

function otherHalf(e: Entry): Omit<Entry, 'id'> {
  const reference = String(e.reference || '').trim() || 'Contra';
  return {
    date: isoDate(e.date),
    book: bookOf(e) === 'Bank' ? 'Cash' : 'Bank',
    type: e.type === 'INWARD' ? 'OUTWARD' : 'INWARD',
    particular: `${OTHER_HALF[bookOf(e)][e.type]} (${reference})`,
    category: 'Contra Transfer',
    reference,
    amount: toNum(e.amount)
  };
}

/** The usual slips: two digits swapped, or a zero too many or too few. */
function isDigitSlip(a: number, b: number): boolean {
  const digits = (n: number) => String(Math.round(n * 100)).replace(/0/g, '').split('').sort().join('');
  return a !== b && digits(a) === digits(b);
}

function splitOneSided(entries: Entry[]) {
  const { oneSided } = pairTransfers(entries);
  const slips: { bank: Entry; cash: Entry }[] = [];
  const used = new Set<Entry>();
  for (const bank of oneSided.filter(e => bookOf(e) === 'Bank')) {
    const cash = oneSided.find(c => bookOf(c) === 'Cash' && !used.has(c) && c.type !== bank.type
      && isWithin(bank.date, c.date, TRANSFER_MATCH_DAYS) && isDigitSlip(toNum(bank.amount), toNum(c.amount)));
    if (!cash) continue;
    used.add(bank).add(cash);
    slips.push({ bank, cash });
  }
  return { slips, missing: oneSided.filter(e => !used.has(e)) };
}

// ---- Balances --------------------------------------------------------------

/** The balance each book ends each day with. Undated rows are left out: they have a check of their own. */
function dayEnds(input: HubInput, book: Book): { date: string; balance: number }[] {
  const days = new Map<string, number>();
  const dated = input.entries.filter(e => isoDate(e.date));
  for (const row of computeBookLedger({ ...input, entries: dated }, book)) days.set(isoDate(row.date), toPaise(row.balance));
  return Array.from(days, ([date, balance]) => ({ date, balance }));
}

function negativeSpells(days: { date: string; balance: number }[]) {
  const spells: { from: string; until: string; lowDate: string; low: number; days: string[] }[] = [];
  let open: (typeof spells)[number] | null = null;
  for (const { date, balance } of days) {
    if (balance >= 0) {
      if (open) open.until = date;
      open = null;
    } else if (!open) {
      open = { from: date, until: '', lowDate: date, low: balance, days: [date] };
      spells.push(open);
    } else {
      open.days.push(date);
      if (balance < open.low) {
        open.low = balance;
        open.lowDate = date;
      }
    }
  }
  return spells;
}

const closingOf = (input: HubInput, book: Book): number =>
  toPaise(computeBookLedger(input, book).at(-1)?.balance ?? toNum(book === 'Cash' ? input.openingCash : input.openingBank));

// ---- Cheques ---------------------------------------------------------------

const plainNumber = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^0+/, '');

/** Pairs each tracker record with its BankBook payment: by number first, then by amount and date. */
export function matchCheques(cheques: Cheque[], entries: Entry[]) {
  const payments = entries.filter(e => bookOf(e) === 'Bank' && e.type === 'OUTWARD');
  const pairs = new Map<Cheque, Entry>();
  const used = new Set<Entry>();
  const pair = (c: Cheque, e: Entry | undefined) => {
    if (!e) return;
    pairs.set(c, e);
    used.add(e);
  };
  for (const c of cheques) {
    const number = plainNumber(c.chequeNumber);
    if (number.length < 4) continue;
    pair(c, payments.find(e => !used.has(e) && (`${e.reference ?? ''} ${e.particular ?? ''}`.match(/[a-z0-9]+/gi) ?? []).some(w => plainNumber(w) === number)));
  }
  for (const c of cheques) {
    if (pairs.has(c)) continue;
    pair(c, payments.find(e => !used.has(e) && !chequeNumberIn(e) && toNum(e.amount) === toNum(c.amount)
      && [c.issuedDate, c.clearedDate].some(d => isWithin(d, e.date, CHEQUE_MATCH_DAYS))));
  }
  return { pairs, unmatchedPayments: payments.filter(e => !used.has(e)) };
}

/** The tracker record that a cheque payment in BankBook should have. */
export function trackerRecordFor(e: Entry): ChequeDraft {
  const date = isoDate(e.date);
  const payee = classifyEntry(e) === 'transfer' ? 'Self' : e.particular;
  return { type: 'Cheque', issuedDate: date, chequeNumber: chequeNumberIn(e), payee, purpose: e.category, amount: toNum(e.amount), status: 'Cleared', clearedDate: date };
}

// ---- Categories ------------------------------------------------------------

const VAGUE_CATEGORY = /^(?:|general|uncategorized|csv import|cash expense|cash receipt|misc|miscellaneous|miscellaneous expenses)$/;
const COMMON_WORDS = new Set(['and', 'the', 'for', 'from', 'with', 'cash', 'bank', 'expense', 'expenses', 'payment', 'paid', 'advance', 'charge', 'charges', 'team', 'nos', 'pcs', 'day', 'days']);

const keywords = (s: unknown): Set<string> =>
  new Set((String(s ?? '').toLowerCase().match(/\p{L}[\p{L}\p{M}]{2,}/gu) ?? []).filter(w => !COMMON_WORDS.has(w)));

const MIN_LIKENESS = 0.6;

/** The category that most entries with a similar description were given. */
function categoryGuesser(entries: Entry[]) {
  const known = entries
    .filter(e => !VAGUE_CATEGORY.test(words(e.category)) && ['income', 'expense'].includes(classifyEntry(e)))
    .map(e => ({ type: e.type, category: String(e.category).trim(), words: keywords(e.particular) }))
    .filter(k => k.words.size > 0);
  return (particular: string, type: Entry['type']): { category: string; count: number } | null => {
    const own = keywords(particular);
    if (!own.size) return null;
    const votes = new Map<string, { score: number; count: number }>();
    let total = 0;
    for (const k of known) {
      if (k.type !== type) continue;
      const shared = Array.from(own).filter(w => k.words.has(w)).length;
      const likeness = shared / Math.min(own.size, k.words.size);
      if (likeness < MIN_LIKENESS) continue;
      const vote = votes.get(k.category) ?? { score: 0, count: 0 };
      votes.set(k.category, { score: vote.score + likeness, count: vote.count + 1 });
      total += likeness;
    }
    const [best] = Array.from(votes).sort(([, a], [, b]) => b.score - a.score);
    return best && best[1].score / total >= 2 / 3 ? { category: best[0], count: best[1].count } : null;
  };
}

const MIN_SIDE_ENTRIES = 5;
const SIDE_SHARE = 0.9;

/** Entries on the side of the books that their category almost never uses. */
function findWrongSide(entries: Entry[]): { entry: Entry; usual: Entry['type']; others: number }[] {
  const real = entries.filter(e => !VAGUE_CATEGORY.test(words(e.category)) && ['income', 'expense'].includes(classifyEntry(e)));
  return Array.from(groupBy(real, e => words(e.category)).values()).flatMap(group => {
    const inward = group.filter(e => e.type === 'INWARD');
    const outward = group.filter(e => e.type !== 'INWARD');
    const [many, few] = inward.length >= outward.length ? [inward, outward] : [outward, inward];
    if (many.length < MIN_SIDE_ENTRIES || many.length / group.length < SIDE_SHARE) return [];
    return few.map(entry => ({ entry, usual: many[0].type, others: many.length }));
  });
}

// ---- Collection books ------------------------------------------------------

/** The receipt numbers in a reference: "452" or "51-100". */
function receiptRange(reference: unknown): [number, number] | null {
  const m = String(reference ?? '').trim().match(/^(\d{1,5})(?:\s*(?:-|–|to)\s*(\d{1,5}))?$/i);
  if (!m) return null;
  const from = Number(m[1]), to = Number(m[2] ?? m[1]);
  return from <= to ? [from, to] : null;
}

/**
 * A line such as "Book 2 Collection", receipts 51-100, says what a whole book
 * brought in. With the donors entered one by one under those receipt numbers,
 * it should come to the amount in Book Collections.
 */
function compareBooks(entries: Entry[], collections: BookCollection[]) {
  const receipts = entries.filter(e => e.type === 'INWARD').flatMap(entry => {
    const range = receiptRange(entry.reference);
    return range ? [{ entry, range }] : [];
  });
  const lumps = receipts.flatMap(r => {
    const number = r.range[1] > r.range[0] ? String(r.entry.particular ?? '').match(/\bbook\s*(?:no\.?|#)?\s*(\d+)\b/i)?.[1] : undefined;
    return number ? [{ ...r, number }] : [];
  });
  return Array.from(groupBy(lumps, l => `${l.number}|${l.range.join('-')}`).values()).flatMap(group => {
    const { number, range: [from, to] } = group[0];
    const lumpEntries = group.map(l => l.entry);
    const single = receipts.filter(r => !lumpEntries.includes(r.entry) && r.range[0] >= from && r.range[1] <= to).map(r => r.entry);
    const lump = sumEntries(lumpEntries), singles = sumEntries(single);
    // Street and special books are both numbered from 1, so take the one whose amount is closest.
    const books = collections.filter(b => String(b.bookLabel).match(/\d+/)?.[0] === number && toNum(b.amount) > 0);
    const [book] = books.sort((a, b) => Math.abs(toNum(a.amount) - lump - singles) - Math.abs(toNum(b.amount) - lump - singles));
    if (!book) return [];
    return [{ book, from, to, lumpEntries, lump, single, singles, difference: toPaise(toNum(book.amount) - lump - singles) }];
  });
}

// ---- The checks ------------------------------------------------------------

/** A future date that is in the past, and in this year, with day and month swapped. */
function swappedDate(iso: string, from: string, today: string): string {
  const [y, m, d] = iso.split('-');
  const swapped = isoDate(`${y}-${d}-${m}`);
  return Number(d) <= 12 && swapped && swapped !== iso && swapped >= from && swapped <= today ? swapped : '';
}

export function buildHub(input: HubInput, today: string, money: Money): { checks: Check[]; forecast: Forecast } {
  const { entries, cheques, bookCollections } = input;
  const year = yearOfBooks(input, today);
  const guess = categoryGuesser(entries);
  const day = (date: unknown) => (isoDate(date) ? formatDisplayDate(date) : 'No date');
  const signed = (e: Entry) => `${e.type === 'INWARD' ? '+' : '-'}${money(e.amount)}`;
  const line = (e: Entry) => `${day(e.date)} · ${bookName(bookOf(e))}${e.reference ? ` · ${e.reference}` : ''}`;
  const heading = (e: Entry) => `${e.particular || '-'}, ${signed(e)}`;
  const edit = (e: Entry, label = 'Edit entry', draft?: EntryDraft): Fix => ({ kind: 'editEntry', label, id: e.id, draft });
  const chequeName = (c: Cheque) => `${c.type === 'NEFT' ? 'NEFT' : 'Cheque'} ${c.chequeNumber || '(no number)'} to ${c.payee || '-'}`;
  const chequeKey = (c: Cheque) => [plainNumber(c.chequeNumber), toNum(c.amount), isoDate(c.issuedDate), words(c.payee)].join('|');

  const { slips, missing } = splitOneSided(entries);
  const suggested: Entry[] = missing.map((e, i) => ({ ...otherHalf(e), id: `suggested_${i}` }));

  const spells = (['Bank', 'Cash'] as const).flatMap(book => negativeSpells(dayEnds(input, book)).map(s => ({ ...s, book })));

  const { pairs, unmatchedPayments } = matchCheques(cheques, entries);
  const isCleared = (c: Cheque) => c.status === 'Cleared';
  const waiting = cheques.filter(c => !isCleared(c) && !pairs.has(c));

  const duplicates = Array.from(groupBy(
    entries.filter(e => isoDate(e.date) && toNum(e.amount) > 0 && !/\bcharges?\b/i.test(e.particular)),
    e => [bookOf(e), e.type, isoDate(e.date), toNum(e.amount), words(e.particular), referenceOf(e)].join('|')
  ).values()).filter(g => g.length > 1);

  const numbered = entries.filter(e => chequeNumberIn(e) || /^\d+$/.test(referenceOf(e)));
  const repeated = Array.from(groupBy(numbered, e => `${bookOf(e)}|${e.type}|${chequeNumberIn(e) || referenceOf(e)}`).values())
    .filter(g => new Set(g.map(e => `${isoDate(e.date)}|${toNum(e.amount)}|${words(e.particular)}`)).size > 1);

  const dateItems = entries.flatMap((e): HubItem[] => {
    const iso = isoDate(e.date);
    const base = { key: entryKey(e), ids: [e.id], title: heading(e) };
    if (!iso) return [{ ...base, detail: `${bookName(bookOf(e))} · The date is missing or cannot be read${e.date ? `: "${e.date}"` : ''}.`, fixes: [edit(e, 'Set the date')] }];
    if (iso > today) {
      const swapped = swappedDate(iso, year.start, today);
      return [{
        ...base, detail: `${line(e)} · This date is in the future.`,
        suggestion: swapped ? `${formatDisplayDate(swapped)}, if day and month were swapped` : undefined,
        fixes: [edit(e, swapped ? 'Use this date' : 'Edit entry', swapped ? { date: swapped } : undefined)]
      }];
    }
    if (iso < year.start) return [{ ...base, detail: `${line(e)} · Before these books began on ${formatDisplayDate(year.start)}.`, fixes: [edit(e)] }];
    return [];
  });
  const chequeDateItems = cheques.flatMap((c): HubItem[] => {
    const early = daysBetween(c.issuedDate, c.clearedDate) < 0;
    if (!isCleared(c) || !early) return [];
    return [{
      key: chequeKey(c), ids: [c.id], title: `${chequeName(c)}, ${money(c.amount)}`,
      detail: `Cleared on ${day(c.clearedDate)}, before it was issued on ${day(c.issuedDate)}.`,
      fixes: [{ kind: 'editCheque', label: 'Edit record', id: c.id }]
    }];
  });

  const checks: Check[] = [
    {
      id: 'missingTransfer', level: 'fix', title: 'Transfers in only one book',
      rule: 'Money moved between bank and cash is entered twice: out of one book and into the other.',
      items: [
        ...slips.map(({ bank, cash }): HubItem => ({
          key: `${entryKey(bank)}~${entryKey(cash)}`, ids: [bank.id, cash.id],
          title: `${money(bank.amount)} in BankBook, ${money(cash.amount)} in CashBook`,
          detail: `${day(bank.date)} and ${day(cash.date)} · These look like one transfer with a digit swapped or a zero missed.`,
          fixes: [edit(bank, 'Edit BankBook'), edit(cash, 'Edit CashBook')]
        })),
        ...missing.map((e): HubItem => {
          const half = otherHalf(e);
          return {
            key: entryKey(e), ids: [e.id], title: heading(e), detail: line(e),
            suggestion: `${half.type === 'INWARD' ? 'Receipt' : 'Payment'} of ${money(half.amount)} in ${bookName(half.book)}: ${half.particular}`,
            fixes: [{ kind: 'addEntry', label: `Add to ${bookName(half.book)}`, draft: half }]
          };
        })
      ]
    },
    {
      id: 'negativeBalance', level: 'fix', title: 'Balance below zero',
      rule: 'Cash in hand cannot be negative, and neither can a savings account.',
      items: spells.map(s => ({
        key: `${s.book}|${s.from}|${s.low}`, ids: s.days.map(d => `${s.book}|${d}`),
        title: `${bookName(s.book)} fell to ${money(s.low)} on ${day(s.lowDate)}`,
        detail: `${s.until ? `Below zero at the end of the day from ${day(s.from)}, until ${day(s.until)}` : `Below zero since ${day(s.from)}`}. A receipt is probably missing or entered with a later date.`,
        fixes: [{ kind: 'addEntry', label: 'Add a receipt', draft: { book: s.book, type: 'INWARD', date: s.from } }, { kind: 'openBook', label: `Open ${bookName(s.book)}`, book: s.book }]
      }))
    },
    {
      id: 'chequeAmount', level: 'fix', title: 'Cheque amount differs from BankBook',
      rule: 'A cheque or NEFT has the same amount in the tracker and in BankBook.',
      items: Array.from(pairs).filter(([c, e]) => toNum(c.amount) !== toNum(e.amount)).map(([c, e]) => {
        const extra = toPaise(toNum(e.amount) - toNum(c.amount));
        return {
          key: `${chequeKey(c)}~${toNum(e.amount)}`, ids: [c.id],
          title: `${chequeName(c)}: ${money(c.amount)} in the tracker, ${money(e.amount)} in BankBook`,
          detail: extra > 0 && extra <= LIKELY_FEE
            ? `${day(e.date)} · The extra ${money(extra)} looks like a bank fee. Enter the fee as its own BankBook payment.`
            : `${day(e.date)} · A difference of ${money(Math.abs(extra))}. Check the cheque counterfoil or the bank statement.`,
          fixes: [edit(e, 'Edit BankBook'), { kind: 'editCheque' as const, label: 'Edit tracker', id: c.id }]
        };
      })
    },
    {
      id: 'chequeNotInBank', level: 'fix', title: 'Cleared cheques missing from BankBook',
      rule: 'Once a cheque clears, the money has left the bank, so BankBook must show it.',
      items: cheques.filter(c => isCleared(c) && !pairs.has(c) && toNum(c.amount) > 0).map((c): HubItem => {
        const isSelf = /^(?:self|cash)$/.test(words(c.payee));
        const reference = String(c.chequeNumber || '').trim();
        const draft = {
          book: 'Bank' as const, type: 'OUTWARD' as const, date: isoDate(c.clearedDate) || isoDate(c.issuedDate), amount: toNum(c.amount), reference,
          particular: isSelf ? `Cash Withdrawal (${reference || 'Self'})` : c.payee,
          category: isSelf ? 'Contra Transfer' : guess(c.payee, 'OUTWARD')?.category ?? ''
        };
        return {
          key: chequeKey(c), ids: [c.id], title: `${chequeName(c)}, ${money(c.amount)}`,
          detail: `Cleared on ${day(c.clearedDate)}, but no BankBook payment has this number, or this amount near that date.`,
          suggestion: `Payment of ${money(c.amount)} in BankBook: ${draft.particular}`,
          fixes: [{ kind: 'addEntry', label: 'Add to BankBook', draft }, { kind: 'editCheque', label: 'Edit tracker', id: c.id }]
        };
      })
    },
    {
      id: 'dates', level: 'fix', title: 'Dates that cannot be right',
      rule: `Every entry has a date between the start of the books and today, and no cheque clears before it is issued.`,
      items: [...dateItems, ...chequeDateItems]
    },
    {
      id: 'amounts', level: 'fix', title: 'Entries without a proper amount',
      rule: 'Every entry has an amount above zero. The receipt or payment side says which way the money went.',
      items: entries.filter(e => toNum(e.amount) <= 0).map(e => ({ key: entryKey(e), ids: [e.id], title: heading(e), detail: line(e), fixes: [edit(e, 'Set the amount')] }))
    },
    {
      id: 'duplicates', level: 'check', title: 'Possible double entries',
      rule: 'Each receipt or payment is entered once.',
      items: duplicates.map(g => ({
        key: `${entryKey(g[0])}|x${g.length}`, ids: g.map(e => e.id),
        title: `${g[0].particular || '-'}, ${signed(g[0])}, entered ${g.length} times`,
        detail: `${line(g[0])} · Same date, description, amount and reference. Hide this if they really were separate.`,
        fixes: [{ kind: 'deleteEntry' as const, label: 'Delete one copy', id: g[g.length - 1].id }]
      }))
    },
    {
      id: 'repeatedNumber', level: 'check', title: 'Receipt or cheque number used twice',
      rule: 'A receipt or cheque number belongs to one entry.',
      items: repeated.map(g => ({
        key: g.map(entryKey).sort().join('~'), ids: g.map(e => e.id),
        title: `Number ${chequeNumberIn(g[0]) || g[0].reference} is on ${g.length} ${bookName(bookOf(g[0]))} ${g[0].type === 'INWARD' ? 'receipts' : 'payments'}`,
        detail: g.map(e => `${day(e.date)} ${e.particular || '-'} ${money(e.amount)}`).join(' · '),
        fixes: g.slice(0, 3).map(e => edit(e, `Edit ${money(e.amount)}`))
      }))
    },
    {
      id: 'bookReceipts', level: 'check', title: 'Collection book differs from the ledger',
      rule: 'What a collection book brought in equals the receipts entered for it.',
      items: compareBooks(entries, bookCollections).filter(b => b.difference !== 0).map(b => {
        const unnumbered = b.difference > 0 ? entries.filter(e => e.type === 'INWARD' && !referenceOf(e) && classifyEntry(e) === 'income' && toNum(e.amount) === b.difference).length : 0;
        const kind = asStream(b.book.stream) === SPECIAL ? 'Special' : 'Street';
        return {
          key: `${kind}|${b.book.bookLabel}|${b.difference}`, ids: [b.book.id],
          title: `${kind} ${b.book.bookLabel}: ${money(b.book.amount)} collected, ${money(b.lump + b.singles)} in the ledgers`,
          detail: `${money(b.lump)} entered as "${b.lumpEntries[0].particular}"${b.single.length ? `, plus ${b.single.length} ${plural(b.single.length, 'donor', 'donors')} with receipt numbers ${b.from}-${b.to} (${money(b.singles)})` : ''}. ${money(Math.abs(b.difference))} ${b.difference > 0 ? 'is not in the ledgers under this book' : 'more is in the ledgers than in the book'}.`,
          suggestion: unnumbered ? `${unnumbered} ${plural(unnumbered, 'receipt', 'receipts')} of exactly ${money(b.difference)} ${plural(unnumbered, 'has', 'have')} no receipt number. One may belong to this book.` : undefined,
          fixes: [edit(b.lumpEntries[0], 'Edit ledger entry')]
        };
      })
    },
    {
      id: 'chequeNotTracked', level: 'check', title: 'Cheque payments missing from the tracker',
      rule: 'Every cheque that BankBook shows is also in the cheque tracker.',
      items: (cheques.length ? unmatchedPayments : []).filter(e => chequeNumberIn(e) && !isBankBookNeftEntry(e)).map((e): HubItem => {
        const draft = trackerRecordFor(e);
        return {
          key: entryKey(e), ids: [e.id], title: heading(e), detail: line(e),
          suggestion: `Tracker record: cheque ${draft.chequeNumber} to ${draft.payee}, cleared ${day(e.date)}`,
          fixes: [{ kind: 'addCheque', label: 'Add to tracker', draft }]
        };
      })
    },
    {
      id: 'staleCheque', level: 'check', title: 'Cheques pending for over three months',
      rule: 'A bank does not pay a cheque more than three months after its date.',
      items: cheques.filter(c => !isCleared(c) && c.type !== 'NEFT' && daysBetween(c.issuedDate, today) > CHEQUE_VALID_DAYS).map(c => ({
        key: chequeKey(c), ids: [c.id], title: `${chequeName(c)}, ${money(c.amount)}`,
        detail: `Issued ${day(c.issuedDate)}. Mark it cleared if it was paid. Otherwise it has expired: cancel it, and reverse the payment if BankBook shows it.`,
        fixes: [{ kind: 'editCheque' as const, label: 'Edit record', id: c.id }]
      }))
    },
    {
      id: 'wrongSide', level: 'check', title: 'Receipt entered as payment, or the reverse',
      rule: 'Income categories hold receipts and expense categories hold payments.',
      items: findWrongSide(entries).map(({ entry: e, usual, others }) => ({
        key: entryKey(e), ids: [e.id], title: heading(e),
        detail: `${line(e)} · The other ${others} "${e.category}" entries are ${usual === 'INWARD' ? 'receipts' : 'payments'}. Check the side and the category. A refund is fine.`,
        fixes: [edit(e)]
      }))
    },
    {
      id: 'transferCategory', level: 'tidy', title: 'Transfers filed under another category',
      rule: 'A transfer is neither income nor an expense. Filed as "Donations" or "Cash Expense", it inflates category reports and the sheet\'s Dashboard tab.',
      items: entries.filter(e => classifyEntry(e) === 'transfer' && !/\bcontra\b/i.test(e.category)).map(e => ({
        key: entryKey(e), ids: [e.id], title: heading(e), detail: `${line(e)} · Now "${e.category || 'no category'}"`,
        suggestion: 'Contra Transfer', fixes: [edit(e, 'Review and change', { category: 'Contra Transfer' })]
      }))
    },
    {
      id: 'category', level: 'tidy', title: 'Clearer category available',
      rule: 'Similar entries go under the same category, so that reports add up.',
      items: entries.filter(e => VAGUE_CATEGORY.test(words(e.category)) && classifyEntry(e) !== 'transfer').flatMap((e): HubItem[] => {
        const best = guess(e.particular, e.type);
        if (!best) return [];
        return [{
          key: entryKey(e), ids: [e.id], title: heading(e), detail: `${line(e)} · Now "${e.category || 'no category'}"`,
          suggestion: `${best.category}, as on ${best.count} similar ${plural(best.count, 'entry', 'entries')}`,
          fixes: [edit(e, 'Review and change', { category: best.category })]
        }];
      })
    }
  ];

  const after = { ...input, entries: [...entries, ...suggested] };
  const low = dayEnds(after, 'Cash').reduce<Forecast['cashLow']>((min, d) => (d.balance < (min?.amount ?? 0) ? { date: d.date, amount: d.balance } : min), null);
  return {
    checks: checks.map(c => ({ ...c, items: withUniqueKeys(c.id, c.items) })),
    forecast: {
      cashNow: closingOf(input, 'Cash'), bankNow: closingOf(input, 'Bank'),
      cashAfter: closingOf(after, 'Cash'), bankAfter: closingOf(after, 'Bank'),
      missingTransfers: missing.length, cashLow: low,
      pendingCheques: { count: waiting.length, amount: toPaise(waiting.reduce((s, c) => s + toNum(c.amount), 0)) }
    }
  };
}
export type Hub = ReturnType<typeof buildHub>;

/** Two identical records are still two items, each of which can be hidden. */
function withUniqueKeys(check: string, items: HubItem[]): HubItem[] {
  const seen = new Map<string, number>();
  return items.map(item => {
    const n = (seen.get(item.key) ?? 0) + 1;
    seen.set(item.key, n);
    return { ...item, key: `${check}:${item.key}${n > 1 ? `#${n}` : ''}` };
  });
}

// ---- What a change did -----------------------------------------------------

export interface Finding { check: string; title: string; item: HubItem }

/** The findings that say something is, or may be, wrong. Tidying up is left out. */
export const problemsIn = (checks: Check[]): Finding[] =>
  checks.filter(c => c.level !== 'tidy').flatMap(c => c.items.map(item => ({ check: c.id, title: c.title, item })));

/**
 * The findings in `list` that `others` does not have. An edit changes a
 * finding's key but not its records, so the same trouble with the same records
 * is not news. A further copy of a double entry is.
 */
export function findingsMissingFrom(others: Finding[], list: Finding[]): Finding[] {
  const keys = new Set(others.map(f => f.item.key));
  const ids = new Set(others.flatMap(f => f.item.ids.map(id => `${f.check}:${id}`)));
  return list.filter(({ check, item }) => {
    if (keys.has(item.key)) return false;
    const isKnown = (id: string) => ids.has(`${check}:${id}`);
    // A balance that stays below zero for another day is still the same spell.
    return !(check === 'negativeBalance' ? item.ids.some(isKnown) : item.ids.every(isKnown));
  });
}
