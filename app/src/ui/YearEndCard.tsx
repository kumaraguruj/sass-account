import { useMemo } from 'react';
import { formatDisplayDate, plural, todayIso } from '../core/format';
import { buildYearEnd, type Problem, type ProblemKind } from '../core/yearEnd';
import type { AppState } from '../core/types';
import { CloseYear } from './CloseYear';
import { Fold } from './fold';
import { useMoney } from './shared';

const PROBLEMS: Record<ProblemKind, { title: (count: number) => string; help: string }> = {
  negativeBank: { title: () => 'BankBook closes below zero', help: 'A receipt is probably missing, or a payment was entered twice.' },
  negativeCash: { title: () => 'CashBook closes below zero', help: 'Cash in hand cannot be negative. A receipt or a bank withdrawal is probably missing from CashBook.' },
  oneSided: {
    title: n => `${n} ${plural(n, 'transfer is', 'transfers are')} in only one book`,
    help: 'Each transfer should be in both BankBook and CashBook. Add the missing entry, or that amount carries forward wrongly.'
  },
  undated: { title: n => `${n} ${plural(n, 'entry has', 'entries have')} no readable date`, help: 'Add the date, so that the entry falls in the right year.' },
  beforeYear: { title: n => `${n} ${plural(n, 'entry is', 'entries are')} dated before this year began`, help: 'Check the date. The amount is included in the closing balance.' },
  acrossYearEnd: {
    title: () => 'A transfer falls on both sides of the year end',
    help: 'One half is dated in this year and the other in the next, so the closing balances count the amount twice or not at all. Give both halves the same date.'
  }
};

function ProblemItem({ problem: { kind, entries } }: { problem: Problem }) {
  const money = useMoney();
  const { title, help } = PROBLEMS[kind];
  return (
    <li data-year-end-problem={kind} className="py-3 text-sm">
      <p className="font-semibold text-amber-950">{title(entries.length)}</p>
      <p className="text-xs sm:text-sm text-slate-700 max-w-prose">{help}</p>
      {entries.length > 0 && (
        <Fold className="mt-1">
          <summary className="cursor-pointer py-1 text-xs sm:text-sm font-semibold text-teal-800 hover:text-teal-950">Show {plural(entries.length, 'the entry', 'the entries')}</summary>
          <ul className="max-h-60 overflow-y-auto divide-y divide-amber-200/70 text-xs sm:text-sm tabular-nums">
            {entries.map(e => (
              <li key={e.id} className="py-1.5 flex items-baseline gap-3">
                <span className="shrink-0 w-20 sm:w-24 whitespace-nowrap text-slate-600">{formatDisplayDate(e.date)}</span>
                <span className="flex-1 min-w-0 break-words text-slate-800">{e.particular || '-'} <span className="text-slate-600">({e.book}Book)</span></span>
                <span className="shrink-0 font-medium text-slate-900">{e.type === 'INWARD' ? '+' : '-'}{money(e.amount)}</span>
              </li>
            ))}
          </ul>
        </Fold>
      )}
    </li>
  );
}

/** What the year closes with and what the next one opens with, then the step that closes it. */
export function YearEndCard({ state }: { state: AppState }) {
  const money = useMoney();
  const { entries, cheques, openingBank, openingCash, booksStart } = state;
  const today = todayIso();
  const y = useMemo(() => buildYearEnd({ entries, cheques, openingBank, openingCash, booksStart }, today), [entries, cheques, openingBank, openingCash, booksStart, today]);
  const { placed, matured } = y.fixedDeposits;
  const balances: [id: string, label: string, amount: number][] = [
    ['yearEndBank', 'Bank', y.closing.bank], ['yearEndCash', 'Cash', y.closing.cash]
  ];
  return (
    <section id="yearEndCard" aria-labelledby="yearEndTitle" className="bg-white rounded-2xl border border-stone-200/80 shadow-soft p-5 sm:p-6 space-y-4">
      <div>
        <h2 id="yearEndTitle" className="text-lg sm:text-xl font-bold text-slate-900">Year-end closing, {y.year.label}</h2>
        <p className="text-xs sm:text-sm text-slate-600 max-w-prose">
          {formatDisplayDate(y.year.start)} to {formatDisplayDate(y.year.end)}. {y.isOver ? 'The year is over.' : 'The year is still running, so these figures will change.'}
        </p>
      </div>
      {entries.length ? (
        <>
          <div>
            <h3 className="text-sm font-bold text-slate-900">{y.isOver ? 'Opening balances' : 'Opening balances so far'} for {formatDisplayDate(y.year.nextStart)}</h3>
            <dl className="mt-2 grid grid-cols-2 max-w-md gap-4 tabular-nums">
              {balances.map(([id, label, amount]) => (
                <div key={id}>
                  <dt className="text-xs sm:text-sm text-slate-600">{label}</dt>
                  <dd id={id} className={`font-display text-xl sm:text-2xl font-extrabold ${amount < 0 ? 'is-negative' : 'text-slate-900'}`}>{money(amount)}</dd>
                </div>
              ))}
            </dl>
            <p id="yearEndResult" className="mt-2 text-xs sm:text-sm text-slate-600 tabular-nums">
              Income {money(y.income)}, expenses {money(y.expense)}, {y.surplus < 0 ? 'shortfall' : 'surplus'} {money(Math.abs(y.surplus))}.
            </p>
          </div>
          {y.problems.length ? (
            <div className="rounded-xl border border-amber-300/70 bg-amber-50/70 px-4 pt-3">
              <h3 className="text-sm font-bold text-amber-950">Put right before closing</h3>
              <ul id="yearEndProblems" className="divide-y divide-amber-200/70">{y.problems.map(p => <ProblemItem key={p.kind} problem={p} />)}</ul>
            </div>
          ) : <p id="yearEndClear" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">Nothing to put right in the entries so far.</p>}
          <div>
            <h3 className="text-sm font-bold text-slate-900">Also carries into the next year</h3>
            <ul id="yearEndCarry" className="mt-1 list-disc pl-5 space-y-1 text-xs sm:text-sm text-slate-700 tabular-nums max-w-prose">
              <li>
                {y.pendingCheques.length
                  ? `${y.pendingCheques.length} pending ${plural(y.pendingCheques.length, 'cheque', 'cheques')}, ${money(y.pendingAmount)}. Until ${plural(y.pendingCheques.length, 'it clears', 'they clear')}, your bank statement will not match BankBook.`
                  : 'No pending cheques.'}
              </li>
              {(placed > 0 || matured > 0) && (
                <li>Fixed deposits: {money(placed)} placed and {money(matured)} matured this year. They are not in the balances above, so check what is still held against your certificates.</li>
              )}
              {y.nextYearEntries.length > 0 && (
                <li>{y.nextYearEntries.length} {plural(y.nextYearEntries.length, 'entry is', 'entries are')} already dated in the next year. {plural(y.nextYearEntries.length, 'It is', 'They are')} not in the balances above.</li>
              )}
            </ul>
          </div>
        </>
      ) : <p className="py-4 text-sm text-slate-500">Add an entry, or connect your sheet, to check the year here.</p>}
      <CloseYear state={state} yearEnd={y} />
    </section>
  );
}
