import type { AppState, Cheque, Entry } from './types';
import { normalizeDateStr, toNum } from './format';
import { chequeNumberIn, matchCheques } from './hub';
import { sumEntries, toPaise } from './incomeExpense';

// Bank reconciliation: works out what the bank should hold on a day, from
// BankBook and the cheque tracker, to compare with the passbook. BankBook is
// written up when a cheque is given, but the bank pays it when it clears.
// Nothing here changes any record.

type ReconcileInput = Pick<AppState, 'openingBank' | 'entries' | 'cheques'>;

/** A cheque that BankBook and the bank do not both show by the chosen day. `amount` is what it changes the balance by. */
export interface ChequeItem { cheque: Cheque; amount: number }

const isDate = (iso: string) => /^\d{4}-\d{2}-\d{2}$/.test(iso);
const total = (items: ChequeItem[]) => toPaise(items.reduce((s, i) => s + i.amount, 0));

export function buildReconciliation({ openingBank, entries, cheques }: ReconcileInput, asOn: string, passbook: number | null) {
  const bank = entries.filter(e => e.book !== 'Cash');
  // Undated rows are in BankBook's running balance, so they count here too.
  const isEntered = (e: Entry) => { const d = normalizeDateStr(e.date); return !isDate(d) || d <= asOn; };
  const isGiven = (c: Cheque) => { const d = normalizeDateStr(c.issuedDate); return !isDate(d) || d <= asOn; };
  const isPaid = (c: Cheque) => {
    if (c.status !== 'Cleared') return false;
    const d = normalizeDateStr(c.clearedDate);
    return isDate(d) ? d <= asOn : isGiven(c);
  };

  const entered = bank.filter(isEntered);
  const book = toPaise(toNum(openingBank) + sumEntries(entered.filter(e => e.type === 'INWARD')) - sumEntries(entered.filter(e => e.type !== 'INWARD')));

  const { pairs, unmatchedPayments } = matchCheques(cheques, bank);
  /** In BankBook, not yet paid by the bank: the bank still holds the money. */
  const unpaid: ChequeItem[] = [];
  /** Paid by the bank, not in BankBook by that day. */
  const unentered: ChequeItem[] = [];
  /** Given, but neither in BankBook nor paid. Changes neither balance. */
  const waiting: ChequeItem[] = [];
  for (const cheque of cheques) {
    const entry = pairs.get(cheque);
    const isInBook = entry !== undefined && isEntered(entry);
    // BankBook's amount, which includes any fee, so that the adjustment cancels its row exactly.
    const item = { cheque, amount: toNum(entry ? entry.amount : cheque.amount) };
    if (isInBook && !isPaid(cheque)) unpaid.push(item);
    else if (!isInBook && isPaid(cheque)) unentered.push(item);
    else if (!isInBook && isGiven(cheque)) waiting.push(item);
  }
  const unpaidTotal = total(unpaid), unenteredTotal = total(unentered);
  const expected = toPaise(book + unpaidTotal - unenteredTotal);
  const difference = passbook === null ? null : toPaise(passbook - expected);

  /** Cheque payments that the tracker does not have. Whether the bank paid them is unknown, so they count as paid. */
  const untracked = unmatchedPayments.filter(e => isEntered(e) && chequeNumberIn(e));
  return { asOn, book, unpaid, unpaidTotal, unentered, unenteredTotal, waiting, expected, passbook, difference, untracked, leads: difference ? findLeads(difference, entered, unpaid.map(i => pairs.get(i.cheque))) : [] };
}
export type Reconciliation = ReturnType<typeof buildReconciliation>;

/** `notInBank`: the bank may not have this row yet. `wrongSide`: a receipt entered as a payment, or the reverse. */
export interface Lead { kind: 'notInBank' | 'wrongSide'; entry: Entry }

const MAX_LEADS = 5;

/** BankBook rows that would explain the whole difference on their own, latest first. */
function findLeads(difference: number, entered: Entry[], adjusted: (Entry | undefined)[]): Lead[] {
  // More in the bank than expected: a payment it has not made, or a receipt entered as a payment.
  const type: Entry['type'] = difference > 0 ? 'OUTWARD' : 'INWARD';
  const gap = Math.abs(difference);
  const known = new Set(adjusted);
  return entered
    .filter(e => e.type === type && !known.has(e))
    .flatMap((entry): Lead[] => {
      const amount = toNum(entry.amount);
      if (amount === gap) return [{ kind: 'notInBank', entry }];
      return toPaise(amount * 2) === gap ? [{ kind: 'wrongSide', entry }] : [];
    })
    .sort((a, b) => a.kind.localeCompare(b.kind) || normalizeDateStr(b.entry.date).localeCompare(normalizeDateStr(a.entry.date)))
    .slice(0, MAX_LEADS);
}

/** The statement as rows, for a CSV file. */
export function reconciliationRows(r: Reconciliation): (string | number)[][] {
  const lines = (items: ChequeItem[], sign: 1 | -1) =>
    items.map(({ cheque: c, amount }) => [`${c.type} ${c.chequeNumber}`, c.payee, normalizeDateStr(c.issuedDate), normalizeDateStr(c.clearedDate), sign * amount]);
  return [
    ['Balance in BankBook', '', r.asOn, '', r.book],
    ['Add: cheques the bank has not paid yet', '', '', '', r.unpaidTotal], ...lines(r.unpaid, 1),
    ['Less: cheques paid but not in BankBook', '', '', '', -r.unenteredTotal], ...lines(r.unentered, -1),
    ['Balance the bank should show', '', r.asOn, '', r.expected],
    ['Balance in the passbook', '', r.asOn, '', r.passbook ?? ''],
    ['Difference', '', '', '', r.difference ?? '']
  ];
}
