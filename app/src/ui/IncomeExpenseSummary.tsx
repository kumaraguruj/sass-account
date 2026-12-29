import { useMemo, useState } from 'react';
import { formatDisplayDate, formatMonthLabel, plural, SHORT_MONTHS, sortedPeriods } from '../core/format';
import { computeIncomeExpense, type IncomeExpense, type MonthTotal } from '../core/incomeExpense';
import { buildStatement } from '../core/statement';
import type { AppState, Entry } from '../core/types';
import { exportIncomeExpenseCsv } from './exports';
import { Fold } from './fold';
import { CARD_FILTER, PeriodSelect, TableHead, useMoney, validOption } from './shared';
import { StatementTable } from './StatementTable';

const INCOME = 'bg-teal-600';
const EXPENSE = 'bg-amber-600';
const CELL = 'py-2 px-3';
const DISCLOSURE = 'cursor-pointer text-xs sm:text-sm font-semibold text-teal-800 hover:text-teal-950 py-1.5';

const Swatch = ({ color }: { color: string }) => <span aria-hidden="true" className={`inline-block w-2.5 h-2.5 rounded-[3px] ${color}`} />;

function Totals({ summary: s, isAll }: { summary: IncomeExpense; isAll: boolean }) {
  const money = useMoney();
  const isShort = s.surplus < 0;
  const spent = s.income > 0 ? (s.expense / s.income) * 100 : null;
  return (
    <div>
      <dl className="grid grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-4 max-w-3xl tabular-nums">
        <div className="col-span-2 lg:col-span-1 lg:order-last">
          <dt className="text-xs sm:text-sm text-slate-600">{isShort ? 'Shortfall' : 'Surplus'}</dt>
          <dd id="ieSurplus" className={`font-display text-3xl font-extrabold mt-0.5 ${isShort ? 'is-negative' : 'text-slate-900'}`}>{money(Math.abs(s.surplus))}</dd>
        </div>
        <div>
          <dt className="text-xs sm:text-sm text-slate-600 flex items-center gap-1.5"><Swatch color={INCOME} />Income</dt>
          <dd id="ieIncome" className="font-display text-xl sm:text-3xl font-extrabold text-slate-900 mt-0.5">{money(s.income)}</dd>
        </div>
        <div>
          <dt className="text-xs sm:text-sm text-slate-600 flex items-center gap-1.5"><Swatch color={EXPENSE} />Expenses</dt>
          <dd id="ieExpense" className="font-display text-xl sm:text-3xl font-extrabold text-slate-900 mt-0.5">{money(s.expense)}</dd>
        </div>
      </dl>
      {spent !== null && (
        <p className="text-xs sm:text-sm text-slate-600 mt-3">
          {isShort ? `Spending was ${money(-s.surplus)} more than income` : `${spent.toFixed(0)}% of income has been spent`}{isAll ? ' this year.' : ' in this month.'}
        </p>
      )}
    </div>
  );
}

/** Income and expenses side by side for each month. Choosing a month filters the whole card. */
function MonthBars({ months, selected, onPick }: { months: MonthTotal[]; selected: string; onPick: (period: string) => void }) {
  const money = useMoney();
  const max = Math.max(1, ...months.flatMap(m => [m.income, m.expense]));
  const height = (amount: number) => (amount > 0 ? `max(2px, ${(amount / max) * 100}%)` : '0');
  const shown = months.find(m => m.period === selected);
  const [pointed, setPointed] = useState<string | null>(null);
  const detail = months.find(m => m.period === pointed) ?? shown;
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-3">
        <h3 className="text-sm font-bold text-slate-900">Month by month</h3>
        <p id="ieMonthDetail" className="text-xs text-slate-600 tabular-nums">
          {detail
            ? `${formatMonthLabel(detail.period)}: income ${money(detail.income)}, expenses ${money(detail.expense)}`
            : 'Choose a month to see only that month.'}
        </p>
      </div>
      <div className="flex items-stretch gap-0.5 sm:gap-2" onPointerLeave={() => setPointed(null)}>
        {months.map(m => {
          const isSelected = m.period === selected;
          const [year = '', month] = m.period.split('-');
          return (
            <button
              key={m.period}
              type="button"
              data-ie-month={m.period}
              aria-pressed={isSelected}
              aria-label={`${formatMonthLabel(m.period)}: income ${money(m.income)}, expenses ${money(m.expense)}`}
              className={`flex-1 min-w-0 rounded-lg pt-2 pb-1.5 cursor-pointer transition ${isSelected ? 'bg-teal-50 ring-1 ring-teal-600/40' : 'hover:bg-stone-100/80'} ${selected !== 'ALL' && !isSelected ? 'opacity-50 hover:opacity-100' : ''}`}
              onClick={() => onPick(isSelected ? 'ALL' : m.period)}
              onPointerEnter={() => setPointed(m.period)}
              onFocus={() => setPointed(m.period)}
              onBlur={() => setPointed(null)}
            >
              <span className="flex items-end justify-center gap-0.5 h-28 sm:h-36 border-b border-slate-200 px-0.5">
                <span className={`w-full max-w-[20px] rounded-t ${INCOME}`} style={{ height: height(m.income) }} />
                <span className={`w-full max-w-[20px] rounded-t ${EXPENSE}`} style={{ height: height(m.expense) }} />
              </span>
              <span className="block text-[11px] sm:text-xs text-slate-600 mt-1.5 truncate">{month ? SHORT_MONTHS[Number(month) - 1] : year}</span>
            </button>
          );
        })}
      </div>
      <Fold className="mt-2">
        <summary className={DISCLOSURE}>Show the months as a table</summary>
        <div className="overflow-x-auto mt-1">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <TableHead cell={CELL} columns={['Month', ['Income', 'text-right'], ['Expenses', 'text-right'], ['Surplus', 'text-right']]} />
            <tbody id="ieMonthBody" className="divide-y divide-slate-100">
              {months.map(m => (
                <tr key={m.period}>
                  <td className={`${CELL} font-medium text-slate-900 whitespace-nowrap`}>{formatMonthLabel(m.period)}</td>
                  <td className={`${CELL} text-right`}>{money(m.income)}</td>
                  <td className={`${CELL} text-right`}>{money(m.expense)}</td>
                  <td className={`${CELL} text-right font-semibold${m.surplus < 0 ? ' is-negative' : ''}`}>{money(m.surplus)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Fold>
    </div>
  );
}

const LARGEST = 4;

/** The largest categories of each kind on one scale, so that a long bar always means more money. */
function CategoryBars({ summary: s }: { summary: IncomeExpense }) {
  const money = useMoney();
  const groups = [
    { name: 'Income', color: INCOME, rows: s.incomeCategories, total: s.income },
    { name: 'Expenses', color: EXPENSE, rows: s.expenseCategories, total: s.expense }
  ];
  const max = Math.max(1, ...groups.flatMap(g => g.rows.map(r => r.amount)));
  return (
    <div>
      <h3 className="text-sm font-bold text-slate-900 mb-3">Largest categories</h3>
      <div id="ieCategoryBars" className="space-y-4">
        {groups.map(g => (
          <div key={g.name}>
            <p className="text-xs text-slate-600 flex items-center gap-1.5 mb-1.5"><Swatch color={g.color} />{g.name}</p>
            <ul className="space-y-1.5">
              {g.rows.slice(0, LARGEST).map(({ category, amount }) => (
                <li key={category} className="grid grid-cols-[6.5rem_1fr] sm:grid-cols-[9rem_1fr] items-center gap-2 text-xs" title={`${category}: ${money(amount)}, ${((amount / g.total) * 100).toFixed(1)}% of ${g.name.toLowerCase()}`}>
                  <span className="truncate text-slate-800">{category}</span>
                  <span className="flex items-center gap-2 min-w-0">
                    {/* The longest bar leaves 5rem for its amount. */}
                    <span className={`h-4 rounded-r ${g.color}`} style={{ width: `calc((100% - 5rem) * ${Math.max(0, amount / max).toFixed(4)})`, minWidth: 2 }} />
                    <span className="shrink-0 tabular-nums font-medium text-slate-900">{money(amount)}</span>
                  </span>
                </li>
              ))}
              {!g.rows.length && <li className="text-xs text-slate-500">None in this period.</li>}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

const missingRow = (e: Entry): string => {
  if (e.book === 'Cash') return e.type === 'INWARD' ? 'No withdrawal in BankBook' : 'No deposit in BankBook';
  return e.type === 'INWARD' ? 'No matching payment in CashBook' : 'No matching receipt in CashBook';
};

/** Transfers in only one book can make the cash balance or the income wrong, so they are listed to fix. */
function OneSidedTransfers({ entries }: { entries: Entry[] }) {
  const money = useMoney();
  if (!entries.length) return null;
  const hasUnexplainedDeposit = entries.some(e => e.book === 'Bank' && e.type === 'INWARD');
  return (
    <Fold id="ieOneSided" className="rounded-xl border border-amber-300/70 bg-amber-50/70 px-4 py-2.5">
      <summary className="cursor-pointer text-sm font-semibold text-amber-950 py-1">
        {entries.length} {plural(entries.length, 'transfer is', 'transfers are')} in only one book, so these totals may be wrong
      </summary>
      <p className="text-xs sm:text-sm text-slate-700 mt-1 max-w-prose">
        Each transfer should be in both BankBook and CashBook. Add the missing entry to correct the balance.
        {hasUnexplainedDeposit && ' If a deposit was collected cash that never went into CashBook, add both the receipt and the deposit there. Until then it is not counted as income.'}
      </p>
      <ul className="mt-2 divide-y divide-amber-200/70 text-xs sm:text-sm tabular-nums">
        {entries.map(e => (
          <li key={e.id} className="py-2 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span className="text-slate-600 w-24 shrink-0 whitespace-nowrap">{formatDisplayDate(e.date)}</span>
            <span className="font-semibold text-slate-900 ml-auto sm:order-last">{money(e.amount)}</span>
            <span className="w-full sm:w-auto sm:flex-1 min-w-0 break-words text-slate-800">{e.particular} <span className="text-slate-600">({missingRow(e)})</span></span>
          </li>
        ))}
      </ul>
    </Fold>
  );
}

export function IncomeExpenseSummary({ state }: { state: AppState }) {
  const { entries } = state;
  const [pickedPeriod, setPeriod] = useState('ALL');
  const periods = useMemo(() => sortedPeriods(entries.map(e => e.date)), [entries]);
  const period = validOption(pickedPeriod, periods);
  const summary = useMemo(() => computeIncomeExpense(entries, period), [entries, period]);
  const statement = useMemo(() => buildStatement(state, period), [state, period]);
  const isAll = period === 'ALL';
  return (
    <section id="incomeExpenseSummary" aria-labelledby="ieTitle" className="bg-white rounded-2xl border border-stone-200/80 shadow-soft p-4 sm:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div>
          <h2 id="ieTitle" className="text-lg sm:text-xl font-bold text-slate-900">Income and expenses</h2>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">Bank and cash together. Transfers between the two and fixed deposits are not income or expenses.</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <PeriodSelect id="iePeriod" aria-label="Period for income and expenses" className={`min-h-[40px] flex-1 px-3 py-1.5 text-sm font-medium text-slate-700 ${CARD_FILTER}`} periods={periods} allLabel="All months" value={period} onPick={setPeriod} />
          <button id="btnExportIncomeExpenseCsv" type="button" className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-slate-700 text-sm font-semibold shadow-sm transition cursor-pointer" onClick={() => exportIncomeExpenseCsv(period)}>Export CSV</button>
        </div>
      </div>
      {entries.length ? (
        <>
          <Totals summary={summary} isAll={isAll} />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-10 pt-5 border-t border-stone-200/80">
            <MonthBars months={summary.months} selected={period} onPick={setPeriod} />
            <CategoryBars summary={summary} />
          </div>
          <OneSidedTransfers entries={summary.oneSided} />
          <StatementTable statement={statement} />
        </>
      ) : <p className="py-8 text-center text-sm text-slate-500">Add an entry, or connect your sheet, to see income and expenses here.</p>}
    </section>
  );
}
