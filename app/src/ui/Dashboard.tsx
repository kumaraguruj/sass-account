import { useMemo, useState, type ReactNode } from 'react';
import { formatDisplayDate, formatMonthLabel, normalizeDateStr, plural, sortedPeriods } from '../core/format';
import { computeCategoryReport, computeMonthlyFlow, computeTotals, type CategoryFilter, type Totals } from '../core/totals';
import type { AppState, ViewKey } from '../core/types';
import { update, useAppState } from '../store/appStore';
import { setPdfDate, useUi } from '../store/uiStore';
import { Charts } from './Charts';
import { CollectionsPanel } from './CollectionsPanel';
import { defaultPdfDate, downloadPdf } from './downloadPdf';
import { exportCategoryCsv } from './exports';
import { IncomeExpenseSummary } from './IncomeExpenseSummary';
import { CARD_FILTER, EmptyCards, EmptyRow, PeriodSelect, statusBadge, TableHead, typeBadge, useMoney, validOption } from './shared';

const CARD = 'bg-white rounded-2xl border border-stone-200/80 shadow-soft';
const CELL = 'py-3 px-3 sm:px-4';
const SMALL_CELL = 'py-2.5 px-3 sm:px-4';
const TABLE = 'w-full text-left border-collapse text-xs sm:text-sm';
const TFOOT = 'bg-slate-50/90 border-t border-slate-200 font-semibold text-xs sm:text-sm tabular-nums';
const TBODY = 'divide-y divide-slate-100 tabular-nums';
const PREVIEW_ROWS = 8;

type Money = (amount: unknown) => string;
const signed = (money: Money, amount: number) => `${amount >= 0 ? '+' : ''}${money(amount)}`;

function PdfBar({ state }: { state: AppState }) {
  const picked = useUi(s => s.pdfDate);
  return (
    <div className={`${CARD} px-4 sm:px-5 py-3 sm:py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3`}>
      <div>
        <h2 className="text-sm sm:text-base font-bold text-slate-900">On-Date Financial Summary Report</h2>
        <p className="hidden sm:block text-xs text-slate-500">Download a complete PDF snapshot covering all Dashboard KPIs, Income &amp; Expenses with every entry, Charts, Monthly Flow, Category Report, Book Collections &amp; Cheques/NEFT</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 shrink-0">
        <div className="flex items-center gap-2">
          <label htmlFor="pdfAsOfDate" className="sr-only sm:not-sr-only text-xs font-semibold text-slate-600 whitespace-nowrap">As of Date:</label>
          <input id="pdfAsOfDate" type="date" className="min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 bg-stone-50/70 focus:bg-white text-xs sm:text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-600 transition" value={picked ?? defaultPdfDate(state)} onChange={e => setPdfDate(e.target.value)} />
        </div>
        <button id="btnDownloadPdfDash" type="button" className="min-h-[38px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 active:bg-teal-900 text-white text-xs sm:text-sm font-semibold shadow-sm transition cursor-pointer inline-flex items-center gap-1.5" onClick={() => void downloadPdf()}>
          <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 10v6m0 0l-3-3m3 3l3-3M5 20h14a2 2 0 002-2V8.828a2 2 0 00-.586-1.414l-4.828-4.828A2 2 0 0014.172 2H5a2 2 0 00-2 2v14a2 2 0 002 2z" />
          </svg>
          <span>Download PDF</span>
        </button>
      </div>
    </div>
  );
}

function Kpi({ id, label, dot, value, detail, color = 'text-slate-900', isNegative = false, isDark = false, className = '' }: {
  id: string; label: string; dot: string; value: string; detail: [name: string, value: string][]; color?: string; isNegative?: boolean; isDark?: boolean; className?: string;
}) {
  const card = isDark
    ? 'bg-gradient-to-br from-[#0f3d3a] to-[#134e4a] text-white rounded-2xl border border-teal-800/50 shadow-card'
    : `${CARD} hover:shadow-card`;
  return (
    <div className={`${card} hover:-translate-y-0.5 transition p-3.5 sm:p-5 relative overflow-hidden ${className}`}>
      <div className="flex items-start justify-between gap-2">
        <p className={`text-xs sm:text-sm font-semibold ${isDark ? 'text-teal-100' : 'text-slate-600'}`}>{label}</p>
        <span aria-hidden="true" className={`shrink-0 mt-1 w-2.5 h-2.5 rounded-full ring-4 ${dot}`} />
      </div>
      <p id={id} className={`${isDark ? 'kpi-on-dark ' : ''}text-lg sm:text-2xl font-extrabold ${color} mt-1.5 sm:mt-2 tabular-nums break-words${isNegative ? ' is-negative' : ''}`}>{value}</p>
      <dl id={`${id}Sub`} className={`text-xs mt-2 space-y-0.5 tabular-nums ${isDark ? 'text-teal-100/90' : 'text-slate-600'}`}>
        {detail.map(([name, amount]) => (
          <div key={name} className="flex flex-wrap justify-between gap-x-2"><dt>{name}</dt><dd className="font-medium">{amount}</dd></div>
        ))}
      </dl>
    </div>
  );
}

function Kpis({ totals: t }: { totals: Totals }) {
  const money = useMoney();
  return (
    <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2.5 sm:gap-4">
      <Kpi id="kpiBank" label="Bank Balance" dot="bg-teal-600 ring-teal-50" value={money(t.bankBal)} isNegative={t.bankBal < 0} detail={[['Receipts', money(t.bankIn)], ['Payments', money(t.bankOut)]]} />
      <Kpi id="kpiCash" label="Cash Balance" dot="bg-emerald-500 ring-emerald-50" value={money(t.cashBal)} isNegative={t.cashBal < 0} detail={[['Receipts', money(t.cashIn)], ['Payments', money(t.cashOut)]]} />
      <Kpi id="kpiCombined" label="Combined Balance" dot="bg-amber-400 ring-amber-400/20" color="text-white" isDark value={money(t.combinedBal)} isNegative={t.combinedBal < 0} className="col-span-2 lg:col-span-1 order-first lg:order-none" detail={[['Bank', money(t.bankBal)], ['Cash', money(t.cashBal)]]} />
      <Kpi id="kpiPendingInstruments" label="Pending Cheques / NEFT" dot="bg-amber-500 ring-amber-50" color="text-amber-700" value={money(t.pendingAmt)} detail={[['Pending', String(t.pending.length)], ['Cleared', money(t.clearedAmt)]]} />
      <Kpi id="kpiBookCollection" label="Total Book Collection" dot="bg-cyan-600 ring-cyan-50" color="text-teal-800" value={money(t.totalBookAmt)} detail={[['Street', money(t.streetAmt)], ['Special', money(t.specialAmt)]]} />
    </div>
  );
}

function MonthlyFlow({ entries }: { entries: AppState['entries'] }) {
  const money = useMoney();
  const flow = useMemo(() => computeMonthlyFlow(entries), [entries]);
  return (
    <div className={`${CARD} overflow-hidden`}>
      <div className="px-4 sm:px-5 py-4 border-b border-stone-200/80 bg-gradient-to-r from-stone-50/90 to-teal-50/40 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900">Monthly Cash Flow</h2>
          <p className="text-xs text-slate-500">Every receipt and payment in BankBook &amp; CashBook, including transfers and fixed deposits</p>
        </div>
        <span id="dashMonthlyPeriodCount" className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-teal-50 text-teal-800 border border-teal-200/70 shrink-0 tabular-nums">{flow.rows.length} {plural(flow.rows.length, 'Period', 'Periods')}</span>
      </div>
      <div className="overflow-x-auto pin-first-column">
        <table className={TABLE}>
          <TableHead cell={CELL} columns={['Period', ['Entries', 'text-center'], ['Receipt (+)', 'text-right'], ['Payment (-)', 'text-right'], ['Net Flow', 'text-right'], ['Cumulative Net', 'text-right']]} />
          <tbody id="dashMonthlyFlowBody" className={TBODY}>
            {flow.rows.map(r => (
              <tr key={r.period} className="hover:bg-stone-50/80 transition">
                <td className={`${CELL} font-semibold text-slate-900 whitespace-nowrap`}>{formatMonthLabel(r.period)}</td>
                <td className={`${CELL} text-center text-slate-600`}>{r.count}</td>
                <td className={`${CELL} text-right text-emerald-700 font-medium`}>{money(r.inward)}</td>
                <td className={`${CELL} text-right text-rose-600 font-medium`}>{money(r.outward)}</td>
                <td className={`${CELL} text-right font-semibold ${r.net >= 0 ? 'text-teal-800' : 'text-rose-700'}`}>{signed(money, r.net)}</td>
                <td className={`${CELL} text-right font-bold ${r.cumulative < 0 ? 'text-rose-700' : 'text-slate-900'}`}>{money(r.cumulative)}</td>
              </tr>
            ))}
            {!flow.rows.length && <EmptyRow span={6}>No cash flow entries available yet.</EmptyRow>}
          </tbody>
          <tfoot id="dashMonthlyFlowFoot" className={TFOOT}>
            {flow.rows.length > 0 && (
              <tr>
                <td className={`${CELL} text-slate-800`}>Total Cash Flow</td>
                <td className={`${CELL} text-center text-slate-700`}>{flow.totalCount}</td>
                <td className={`${CELL} text-right text-emerald-700`}>{money(flow.totalIn)}</td>
                <td className={`${CELL} text-right text-rose-600`}>{money(flow.totalOut)}</td>
                <td className={`${CELL} text-right ${flow.totalNet >= 0 ? 'text-teal-900' : 'text-rose-700'}`}>{signed(money, flow.totalNet)}</td>
                <td className={`${CELL} text-right text-slate-900`}>{money(flow.cumulative)}</td>
              </tr>
            )}
          </tfoot>
        </table>
      </div>
    </div>
  );
}

const ShareBar = ({ percent, className }: { percent: number; className: string }) => (
  <div className={`${className} h-1.5 rounded-full bg-stone-200 overflow-hidden`}>
    <div className="h-full rounded-full bg-amber-500" style={{ width: `${Math.min(100, percent).toFixed(1)}%` }} />
  </div>
);

function CategoryReport({ entries }: { entries: AppState['entries'] }) {
  const money = useMoney();
  const [search, setSearch] = useState('');
  const [book, setBook] = useState<CategoryFilter['book']>('ALL');
  const [pickedMonth, setMonth] = useState('ALL');
  const periods = useMemo(() => sortedPeriods(entries.map(e => e.date)), [entries]);
  const filter: CategoryFilter = { book, search, month: validOption(pickedMonth, periods) };
  const { rows, totalIn, totalOut, totalNet, totalCount } = computeCategoryReport(entries, filter);
  const share = (outward: number) => (totalOut > 0 ? (outward / totalOut) * 100 : 0);
  const netColor = totalNet >= 0 ? 'text-teal-900' : 'text-rose-700';
  const filterClass = `min-h-[38px] w-full px-3 py-1.5 text-xs sm:text-sm ${CARD_FILTER}`;
  const none = 'No matching categories found.';
  return (
    <div className={`${CARD} overflow-hidden`}>
      <div className="px-4 sm:px-5 py-4 border-b border-stone-200/80 bg-gradient-to-r from-stone-50/90 to-amber-50/40 flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">Category-wise Report</h2>
            <p className="text-xs text-slate-500">Every entry grouped by category, including transfers and fixed deposits</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span id="dashCatReportCount" className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-900 border border-amber-200/70 tabular-nums">{rows.length} {plural(rows.length, 'Category', 'Categories')}</span>
            <button id="btnExportCatReportCsv" type="button" className="min-h-[34px] px-3 py-1 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-slate-700 text-xs font-semibold shadow-sm transition cursor-pointer" onClick={() => exportCategoryCsv(filter)}>Export CSV</button>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2.5 border-t border-stone-200/70">
          <input id="dashCatSearch" type="text" placeholder="Search category..." className={`${filterClass} text-slate-800 placeholder-slate-400`} value={search} onChange={e => setSearch(e.target.value)} />
          <select id="dashCatBookFilter" aria-label="Filter Category Report by Book" className={`${filterClass} font-medium text-slate-700`} value={book} onChange={e => setBook(e.target.value as CategoryFilter['book'])}>
            <option value="ALL">All Books (Bank &amp; Cash)</option>
            <option value="Bank">BankBook Only</option>
            <option value="Cash">CashBook Only</option>
          </select>
          <PeriodSelect id="dashCatMonthFilter" aria-label="Filter Category Report by Period" className={`${filterClass} font-medium text-slate-700`} periods={periods} allLabel="All Periods" value={filter.month} onPick={setMonth} />
        </div>
      </div>
      <div id="dashCatReportMobileList" className="md:hidden p-3 space-y-2.5 max-h-96 overflow-y-auto bg-slate-50/50">
        {rows.map(r => (
          <div key={r.category} className="bg-white rounded-xl border border-stone-200/80 p-3 space-y-2 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div className="font-semibold text-slate-900 text-sm">{r.category}</div>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-stone-100 text-slate-600">{r.count} entries</span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
              <div>
                <p className="text-[10px] uppercase text-slate-400">Receipt</p>
                <p className="font-semibold text-emerald-700">{money(r.inward)}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase text-slate-400">Payment</p>
                <p className="font-semibold text-rose-600">{money(r.outward)}</p>
              </div>
              <div className="text-right">
                <p className="text-[10px] uppercase text-slate-400">Net</p>
                <p className={`font-semibold ${r.net >= 0 ? 'text-teal-800' : 'text-rose-700'}`}>{signed(money, r.net)}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <ShareBar className="flex-1" percent={share(r.outward)} />
              <span className="text-[11px] font-medium text-slate-500">{share(r.outward).toFixed(1)}% exp</span>
            </div>
          </div>
        ))}
        {!rows.length && <EmptyCards>{none}</EmptyCards>}
      </div>
      <div id="dashCatReportMobileSummary" className="md:hidden px-4 py-3 bg-slate-50 border-t border-slate-200 text-xs space-y-1 tabular-nums">
        {rows.length > 0 && (
          <>
            <div className="flex justify-between font-semibold text-slate-800">
              <span>Total ({rows.length} categories · {totalCount} entries)</span>
              <span className={netColor}>{signed(money, totalNet)}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Receipt: <strong className="text-emerald-700">{money(totalIn)}</strong></span>
              <span>Payment: <strong className="text-rose-600">{money(totalOut)}</strong></span>
            </div>
          </>
        )}
      </div>
      <div className="hidden md:block overflow-x-auto max-h-96 overflow-y-auto">
        <table className={TABLE}>
          <TableHead cell={CELL} columns={['Category', ['Entries', 'text-center'], ['Receipt (+)', 'text-right'], ['Payment (-)', 'text-right'], ['Net Amount', 'text-right'], ['Expense Share', 'text-right']]} />
          <tbody id="dashCatReportBody" className={TBODY}>
            {rows.map(r => (
              <tr key={r.category} className="hover:bg-stone-50/80 transition">
                <td className={`${CELL} font-semibold text-slate-900`}>{r.category}</td>
                <td className={`${CELL} text-center text-slate-600`}>{r.count}</td>
                <td className={`${CELL} text-right text-emerald-700 font-medium`}>{money(r.inward)}</td>
                <td className={`${CELL} text-right text-rose-600 font-medium`}>{money(r.outward)}</td>
                <td className={`${CELL} text-right font-semibold ${r.net >= 0 ? 'text-teal-800' : 'text-rose-700'}`}>{signed(money, r.net)}</td>
                <td className={`${CELL} text-right`}>
                  <div className="inline-flex items-center justify-end gap-2">
                    <ShareBar className="w-16" percent={share(r.outward)} />
                    <span className="text-xs font-medium text-slate-600 w-11 text-right">{share(r.outward).toFixed(1)}%</span>
                  </div>
                </td>
              </tr>
            ))}
            {!rows.length && <EmptyRow span={6}>{none}</EmptyRow>}
          </tbody>
          <tfoot id="dashCatReportFoot" className={TFOOT}>
            {rows.length > 0 && (
              <tr>
                <td className={`${CELL} text-slate-800`}>Total ({rows.length} categories)</td>
                <td className={`${CELL} text-center text-slate-700`}>{totalCount}</td>
                <td className={`${CELL} text-right text-emerald-700`}>{money(totalIn)}</td>
                <td className={`${CELL} text-right text-rose-600`}>{money(totalOut)}</td>
                <td className={`${CELL} text-right ${netColor}`}>{signed(money, totalNet)}</td>
                <td className={`${CELL} text-right text-slate-700`}>{totalOut > 0 ? '100.0%' : '0.0%'}</td>
              </tr>
            )}
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function PreviewCard({ title, subtitle, linkId, link, view, children }: { title: string; subtitle: string; linkId: string; link: string; view: ViewKey; children: ReactNode }) {
  return (
    <div className={`${CARD} overflow-hidden`}>
      <div className="px-4 sm:px-5 py-4 border-b border-stone-200/80 bg-stone-50/70 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900">{title}</h2>
          <p className="text-xs text-slate-500">{subtitle}</p>
        </div>
        <button id={linkId} type="button" className="text-xs font-semibold text-teal-700 hover:text-teal-900 hover:underline shrink-0 py-1 cursor-pointer" onClick={() => update({ activeView: view })}>{link}</button>
      </div>
      <div className="overflow-x-auto"><table className={TABLE}>{children}</table></div>
    </div>
  );
}

function Recent({ entries, instruments }: { entries: AppState['entries']; instruments: Totals['instruments'] }) {
  const money = useMoney();
  const newest = useMemo(() => entries
    .map(entry => ({ entry, date: normalizeDateStr(entry.date) }))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, PREVIEW_ROWS)
    .map(x => x.entry), [entries]);
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
      <PreviewCard title="Ledger Activity" subtitle="BankBook & CashBook entries in chronological order" linkId="btnDashViewBank" link="Open Ledgers →" view="bankbook">
        <TableHead cell={CELL} columns={['Date', 'Book', 'Particular', ['Amount', 'text-right']]} />
        <tbody id="dashRecentEntriesBody" className={TBODY}>
          {newest.map(e => (
            <tr key={e.id} className="hover:bg-stone-50/70">
              <td className={`${SMALL_CELL} whitespace-nowrap text-slate-600`}>{formatDisplayDate(e.date)}</td>
              <td className={SMALL_CELL}><span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${e.book === 'Cash' ? 'bg-emerald-50 text-emerald-800' : 'bg-teal-50 text-teal-800'}`}>{e.book === 'Cash' ? 'Cash' : 'Bank'}</span></td>
              <td className={`${SMALL_CELL} font-medium text-slate-800 max-w-[180px] truncate`} title={e.particular}>{e.particular}</td>
              <td className={`${SMALL_CELL} text-right font-semibold ${e.type === 'INWARD' ? 'text-emerald-700' : 'text-rose-600'}`}>{e.type === 'INWARD' ? '+' : '-'}{money(e.amount)}</td>
            </tr>
          ))}
          {!newest.length && <EmptyRow span={4}>No ledger entries yet.</EmptyRow>}
        </tbody>
      </PreviewCard>
      <PreviewCard title="Cheques & NEFT Overview" subtitle="Issued cheques & NEFT transfers in chronological order" linkId="btnDashViewCheques" link="Cheque Tracker →" view="cheques">
        <TableHead cell={CELL} columns={['Type / Ref #', 'Payee / Party', ['Amount', 'text-right'], 'Status']} />
        <tbody id="dashRecentChequesBody" className={TBODY}>
          {instruments.slice(0, PREVIEW_ROWS).map(c => (
            <tr key={c.id} className="hover:bg-stone-50/70">
              <td className={`${SMALL_CELL} whitespace-nowrap`}>
                <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${typeBadge(c.type)}`}>{c.type}</span>{' '}
                <span className="ml-1.5 font-mono text-xs text-slate-700">{c.chequeNumber || '-'}</span>
              </td>
              <td className={`${SMALL_CELL} font-medium text-slate-800 max-w-[170px] truncate`} title={c.payee}>{c.payee || '-'}</td>
              <td className={`${SMALL_CELL} text-right font-semibold text-slate-900`}>{money(c.amount)}</td>
              <td className={SMALL_CELL}><span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${statusBadge(c.status)}`}>{c.status}</span></td>
            </tr>
          ))}
          {!instruments.length && <EmptyRow span={4}>No cheques or NEFT transfers recorded.</EmptyRow>}
        </tbody>
      </PreviewCard>
    </div>
  );
}

export function Dashboard() {
  const state = useAppState(s => s);
  const totals = useMemo(() => computeTotals(state), [state]);
  return (
    <section id="view-dashboard" className={`app-view space-y-6${state.activeView === 'dashboard' ? ' is-active' : ''}`}>
      <PdfBar state={state} />
      <Kpis totals={totals} />
      <IncomeExpenseSummary state={state} />
      <Charts entries={state.entries} totals={totals} />
      <MonthlyFlow entries={state.entries} />
      <CategoryReport entries={state.entries} />
      <CollectionsPanel totals={totals} />
      <Recent entries={state.entries} instruments={totals.instruments} />
    </section>
  );
}
