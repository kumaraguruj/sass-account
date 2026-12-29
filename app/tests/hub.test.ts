import { describe, expect, it } from 'vitest';
import { formatMoney } from '../src/core/format';
import { buildHub, findingsMissingFrom, problemsIn } from '../src/core/hub';
import type { Book, BookCollection, Cheque, Entry, EntryType } from '../src/core/types';

const TODAY = '2026-12-24';
let seq = 0;
const row = (book: Book, type: EntryType, particular: string, amount: number, extra: Partial<Entry> = {}): Entry =>
  ({ id: `t${++seq}`, date: '2026-12-07', book, type, particular, category: 'General', reference: '', amount, ...extra });
const cheque = (chequeNumber: string, payee: string, amount: number, extra: Partial<Cheque> = {}): Cheque =>
  ({ id: `c${++seq}`, type: 'Cheque', issuedDate: '2026-12-07', chequeNumber, payee, purpose: '', amount, clearedDate: '2026-12-08', status: 'Cleared', ...extra });
const book = (stream: BookCollection['stream'], bookLabel: string, amount: number): BookCollection =>
  ({ id: `b${++seq}`, stream, bookLabel, amount, date: '', responsible: 'Guru', remarks: '', streetNames: '' });
const run = (entries: Entry[], extra: { cheques?: Cheque[]; bookCollections?: BookCollection[]; openingBank?: number; openingCash?: number } = {}) => {
  const hub = buildHub({ openingBank: 100_000, openingCash: 100_000, cheques: [], bookCollections: [], booksStart: '2026-04-01', ...extra, entries }, TODAY, a => formatMoney(a, 'INR'));
  return { ...hub, items: (id: string) => hub.checks.find(c => c.id === id)!.items, found: hub.checks.filter(c => c.items.length).map(c => c.id) };
};
const deposit = (amount: number, extra: Partial<Entry> = {}) => row('Bank', 'INWARD', 'Cash Deposit (Contra)', amount, { category: 'Contra Transfer', ...extra });
const banked = (amount: number, extra: Partial<Entry> = {}) => row('Cash', 'OUTWARD', 'Cash Deposit to Bank', amount, { category: 'Contra Transfer', ...extra });

it('finds nothing in tidy books', () => {
  expect(run([
    deposit(500), banked(500),
    row('Bank', 'OUTWARD', 'Printer', 900, { reference: '100582', category: 'Printing' }),
    row('Bank', 'INWARD', 'Arun K', 100, { reference: '451', category: 'Seva & Offerings' })
  ], { cheques: [cheque('100582', 'Printer', 900)] }).found).toEqual([]);
  expect(run([]).found).toEqual([]);
});

describe('transfers', () => {
  it.each([
    [deposit(500), { book: 'Cash', type: 'OUTWARD', particular: 'Cash Deposit to Bank (Contra)' }],
    [row('Bank', 'OUTWARD', 'Cash Withdrawal (Self)', 500), { book: 'Cash', type: 'INWARD', particular: 'Bank Withdrawal (Contra)' }],
    [banked(500), { book: 'Bank', type: 'INWARD', particular: 'Cash Deposit (Contra)' }],
    [row('Cash', 'INWARD', 'Bank Withdrawal (Self)', 500), { book: 'Bank', type: 'OUTWARD', particular: 'Cash Withdrawal (Contra)' }]
  ])('suggests the missing half, and adding it settles the matter', (entry, half) => {
    const [item] = run([entry]).items('missingTransfer');
    const [fix] = item.fixes;
    expect(fix).toMatchObject({ kind: 'addEntry', draft: { ...half, amount: 500, date: '2026-12-07', category: 'Contra Transfer' } });
    if (fix.kind !== 'addEntry') throw new Error('unreachable');
    expect(run([entry, { ...entry, ...fix.draft, id: 'added' }]).items('missingTransfer')).toEqual([]);
  });
  it('sees a swapped digit or a missing zero as one transfer, not as two halves missing', () => {
    for (const wrong of [5400, 450, 45000]) {
      const hub = run([deposit(4500), banked(wrong)]);
      expect(hub.items('missingTransfer').map(i => i.fixes.map(f => f.kind))).toEqual([['editEntry', 'editEntry']]);
      expect(hub.forecast.missingTransfers).toBe(0);
    }
    expect(run([deposit(4500), banked(4600)]).items('missingTransfer')).toHaveLength(2);
  });
  it('points out transfers filed as donations', () => {
    const [item] = run([deposit(500, { category: 'Donations' }), banked(500)]).items('transferCategory');
    expect(item.fixes[0]).toMatchObject({ kind: 'editEntry', draft: { category: 'Contra Transfer' } });
  });
});

describe('balances', () => {
  it('reports each spell below zero once, by the balance at the end of the day', () => {
    const hub = run([
      row('Cash', 'OUTWARD', 'Hall', 300, { date: '2026-05-01' }), row('Cash', 'OUTWARD', 'Tea', 100, { date: '2026-05-03' }),
      row('Cash', 'INWARD', 'Arun K', 1000, { date: '2026-05-10' }),
      row('Cash', 'OUTWARD', 'Paid first', 900, { date: '2026-05-11' }), row('Cash', 'INWARD', 'Received later that day', 900, { date: '2026-05-11' })
    ], { openingCash: 100 });
    expect(hub.items('negativeBalance').map(i => i.title)).toEqual(['CashBook fell to -₹300 on 03-May-2026']);
    expect(hub.items('negativeBalance')[0].detail).toContain('from 01-May-2026, until 10-May-2026');
  });
  it('predicts the cash that was collected and banked, but never entered', () => {
    const { forecast } = run([deposit(700)], { openingCash: 200 });
    expect(forecast).toMatchObject({ cashNow: 200, cashAfter: -500, bankNow: 100_700, bankAfter: 100_700, missingTransfers: 1, cashLow: { date: '2026-12-07', amount: -500 } });
  });
  it('counts pending cheques that BankBook does not show yet', () => {
    const pending = { status: 'Pending', clearedDate: '' } as const;
    const { forecast } = run([row('Bank', 'OUTWARD', 'Printer', 900, { reference: '100582' })], { cheques: [cheque('100582', 'Printer', 900, pending), cheque('100583', 'Hall', 400, pending)] });
    expect(forecast.pendingCheques).toEqual({ count: 1, amount: 400 });
  });
});

describe('cheques', () => {
  it('compares amounts and recognises a bank fee', () => {
    const items = run([row('Bank', 'OUTWARD', 'Decorator', 20_005, { reference: 'Cheque 100586' }), row('Bank', 'OUTWARD', 'Hall', 5400, { reference: '100587' })],
      { cheques: [cheque('100586', 'Decorator', 20_000), cheque('100587', 'Hall', 4500)] }).items('chequeAmount');
    expect(items.map(i => /bank fee/.test(i.detail))).toEqual([true, false]);
  });
  it('matches by amount and date when BankBook has no cheque number', () => {
    const entries = [row('Bank', 'OUTWARD', 'Bank Withdrawal (Contra)', 8_250, { reference: 'Cheque' }), row('Cash', 'INWARD', 'Bank Withdrawal (Contra)', 8_250)];
    const hub = run(entries, { cheques: [cheque('100581', 'Self', 8_250)] });
    expect([hub.items('chequeNotInBank'), hub.items('chequeNotTracked')]).toEqual([[], []]);
  });
  it('suggests the payment for a cleared cheque that BankBook lacks', () => {
    const past = row('Bank', 'OUTWARD', 'Electrician', 10, { category: 'Electrical' });
    const items = run([past], { cheques: [cheque('100588', 'Electrician', 5000), cheque('100589', 'Self', 7000)] }).items('chequeNotInBank');
    expect(items.map(i => i.fixes[0])).toMatchObject([
      { draft: { book: 'Bank', type: 'OUTWARD', particular: 'Electrician', category: 'Electrical', amount: 5000, date: '2026-12-08', reference: '100588' } },
      { draft: { particular: 'Cash Withdrawal (100589)', category: 'Contra Transfer', amount: 7000 } }
    ]);
  });
  it('suggests the tracker record for a cheque that only BankBook has', () => {
    const entries = [row('Bank', 'OUTWARD', 'Carpenter', 20_005, { reference: '100356', category: 'Pandal' })];
    expect(run(entries, { cheques: [cheque('100588', 'Electrician', 1, { status: 'Pending', clearedDate: '' })] }).items('chequeNotTracked')[0].fixes[0])
      .toMatchObject({ kind: 'addCheque', draft: { chequeNumber: '100356', payee: 'Carpenter', amount: 20_005, status: 'Cleared' } });
    expect(run(entries).items('chequeNotTracked')).toEqual([]);
  });
  it('reports cheques that have expired, and ones cleared before they were issued', () => {
    const hub = run([], { cheques: [
      cheque('1001', 'Old', 5, { issuedDate: '2026-09-01', status: 'Pending', clearedDate: '' }), cheque('1002', 'Recent', 5, { status: 'Pending', clearedDate: '' }),
      cheque('1003', 'Early', 5, { clearedDate: '2026-12-01' })
    ] });
    expect(hub.items('staleCheque').map(i => i.title)).toEqual(['Cheque 1001 to Old, ₹5']);
    expect(hub.items('dates').map(i => i.title)).toEqual(['Cheque 1003 to Early, ₹5']);
  });
});

describe('entries', () => {
  it('reports dates that are missing, in the future or before the year, and undoes a day and month swap', () => {
    const items = run([
      row('Bank', 'INWARD', 'A', 1, { date: 'soon' }), row('Bank', 'INWARD', 'B', 1, { date: '2027-01-20' }),
      row('Bank', 'INWARD', 'C', 1, { date: '2026-03-30' }), row('Bank', 'INWARD', 'D', 1, { date: '2027-11-12' }), row('Bank', 'INWARD', 'E', 1, { date: TODAY })
    ]).items('dates');
    expect(items.map(i => i.title[0])).toEqual(['A', 'B', 'C', 'D']);
    const swapped = buildHub({ openingBank: 0, openingCash: 0, cheques: [], bookCollections: [], booksStart: '2026-04-01', entries: [row('Bank', 'INWARD', 'F', 1, { date: '2026-12-08' })] }, '2026-09-01', String);
    expect(swapped.checks.find(c => c.id === 'dates')!.items[0]).toMatchObject({ suggestion: '12-Aug-2026, if day and month were swapped', fixes: [{ draft: { date: '2026-08-12' } }] });
  });
  it('reports a double entry, but not donors who gave the same amount or repeated bank charges', () => {
    const same = { reference: 'TBD' };
    const items = run([
      row('Bank', 'INWARD', 'Donor Q', 250, same), row('Bank', 'INWARD', 'donor  q', 250), row('Bank', 'INWARD', 'Arun K', 250, same),
      row('Bank', 'INWARD', 'Donor Q', 250, { reference: '460' }), row('Bank', 'OUTWARD', 'Cash Deposit Charges', 30), row('Bank', 'OUTWARD', 'Cash Deposit Charges', 30)
    ]).items('duplicates');
    expect(items.map(i => i.title)).toEqual(['Donor Q, +₹250, entered 2 times']);
  });
  it('reports one receipt number on two different receipts', () => {
    const items = run([row('Bank', 'INWARD', 'A', 1, { reference: '452' }), row('Bank', 'INWARD', 'B', 2, { reference: '452' }), row('Bank', 'OUTWARD', 'C', 2, { reference: '452' })]).items('repeatedNumber');
    expect(items.map(i => i.fixes.length)).toEqual([2]);
  });
  it('reports entries without an amount and payments under an income category', () => {
    const seva = { category: 'Seva & Offerings' };
    const donors = Array.from({ length: 9 }, (_, i) => row('Bank', 'INWARD', `Donor ${i}`, 10 + i, seva));
    const hub = run([...donors, row('Bank', 'OUTWARD', 'Donor X', 50, seva), row('Bank', 'INWARD', 'Nothing', 0)]);
    expect(hub.items('wrongSide').map(i => i.title)).toEqual(['Donor X, -₹50']);
    expect(hub.items('amounts')).toHaveLength(1);
  });
  it('learns the category from similar entries on the same side', () => {
    const gift = row('Cash', 'OUTWARD', 'Stage Crew Gift', 3000, { category: 'Gift' });
    const items = run([gift, row('Cash', 'OUTWARD', 'Cash Gift - Stage Crew', 2500, { category: 'Cash Expense' }), row('Cash', 'INWARD', 'Crew gift', 5), row('Cash', 'OUTWARD', 'Tea', 5)]).items('category');
    expect(items.map(i => i.suggestion)).toEqual(['Gift, as on 1 similar entry']);
  });
});

describe('collection books', () => {
  const lump = row('Bank', 'INWARD', 'Book 2 Collection', 900, { reference: '51-100' });
  const donor = row('Bank', 'INWARD', 'Donor R', 60, { reference: '97' });
  const books = [book('Special Book Collection', 'Book #2', 1000), book('Street Collection', 'Book #2', 10)];
  it('adds the donors entered under the receipt numbers of the book', () => {
    const items = run([lump, donor, row('Bank', 'INWARD', 'Other book', 5, { reference: '101' }), row('Bank', 'INWARD', 'Donor S', 40, { reference: 'TBD' })], { bookCollections: books }).items('bookReceipts');
    expect(items.map(i => i.title)).toEqual(['Special Book #2: ₹1,000 collected, ₹960 in the ledgers']);
    expect(items[0].suggestion).toContain('1 receipt of exactly ₹40');
  });
  it('is content when they agree', () => {
    expect(run([lump, donor, row('Bank', 'INWARD', 'Donor S', 40, { reference: '98' })], { bookCollections: books }).items('bookReceipts')).toEqual([]);
  });
});

it('gives every finding its own key, which survives new ids', () => {
  const entries = [deposit(500), deposit(500), row('Bank', 'INWARD', 'A', 0)];
  const keys = (list: Entry[]) => run(list).checks.flatMap(c => c.items.map(i => i.key));
  const before = keys(entries);
  expect(new Set(before).size).toBe(before.length);
  expect(keys(entries.map(e => ({ ...e, id: `new_${e.id}` })))).toEqual(before);
});

describe('what a change did', () => {
  const problems = (list: Entry[], extra = {}) => problemsIn(run(list, extra).checks);
  const added = (before: Entry[], after: Entry[], extra = {}) => findingsMissingFrom(problems(before, extra), problems(after, extra)).map(f => f.check);
  const seva = row('Bank', 'INWARD', 'Arun K', 250);

  it('names what is new, and nothing when all is well', () => {
    expect(added([seva], [seva, deposit(500)])).toEqual(['missingTransfer']);
    expect(added([seva], [seva, deposit(500), banked(500)])).toEqual([]);
    const [half, other] = [deposit(500), banked(500)];
    expect(added([half, other], [half])).toEqual(['missingTransfer']);
    expect(added([half], [half, other])).toEqual([]);
  });
  it('does not repeat a finding whose record was edited without solving it', () => {
    const half = deposit(500);
    expect(added([half], [{ ...half, particular: 'Cash Deposit (Street)', amount: 600 }])).toEqual([]);
  });
  it('counts a further copy as news, and one copy less as none', () => {
    const [b, c] = [{ ...seva, id: 'b' }, { ...seva, id: 'c' }];
    expect(added([seva], [seva, b])).toEqual(['duplicates']);
    expect(added([seva, b], [seva, b, c])).toEqual(['duplicates']);
    expect(added([seva, b, c], [seva, b])).toEqual([]);
  });
  it('reports a balance when it first falls below zero, not on every later day', () => {
    const tea = (date: string) => row('Cash', 'OUTWARD', `Tea ${date}`, 80, { date });
    const [one, two, three] = ['2026-05-01', '2026-05-02', '2026-05-03'].map(tea);
    expect(added([one], [one, two], { openingCash: 100 })).toEqual(['negativeBalance']);
    expect(added([one, two], [one, two, three], { openingCash: 100 })).toEqual([]);
  });
  it('leaves tidying up out', () => {
    expect(added([banked(500)], [banked(500), deposit(500, { category: 'Donations' })])).toEqual([]);
  });
});
