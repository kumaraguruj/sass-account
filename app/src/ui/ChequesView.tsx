import { useMemo, useState } from 'react';
import { formatDisplayDate, getEntryPeriod, plural, sortedPeriods } from '../core/format';
import { getCombinedChequeTrackerRecords, sumAmounts } from '../core/totals';
import type { Instrument } from '../core/types';
import { deleteCheque, toggleChequeCleared } from '../store/actions';
import { getState, update, useAppState } from '../store/appStore';
import { openModal } from '../store/uiStore';
import { exportChequesCsv } from './exports';
import { ReconcileCard } from './ReconcileCard';
import { EmptyCards, EmptyRow, FILTER, PeriodSelect, RowAction, statusBadge, TableHead, typeBadge, useMoney, validOption } from './shared';

const STATUS_PILLS = [['ALL', 'All'], ['Pending', 'Pending'], ['Cleared', 'Cleared']] as const;
const TYPE_PILLS = [['ALL', 'All Types'], ['Cheque', 'Cheque'], ['NEFT', 'NEFT']] as const;

const pillClass = (base: string, active: boolean, activeColor: string) =>
  `${base} min-h-[34px] px-3.5 py-1 rounded-lg text-xs transition cursor-pointer ${active ? `font-semibold ${activeColor} text-white shadow-sm` : 'font-medium text-slate-600 hover:text-slate-900 hover:bg-white/80'}`;

function openChequeEditor(id: string): void {
  // The tracker's row carries display fields, so edit the stored record.
  const record = getState().cheques.find(c => c.id === id);
  if (record) openModal({ kind: 'cheque', record });
}

function ChequeActions({ cheque, clearLabel }: { cheque: Instrument; clearLabel: string }) {
  const isCleared = cheque.status === 'Cleared';
  return (
    <>
      <RowAction color={isCleared ? 'amber' : 'emerald'} data-chq-toggle={cheque.id} onClick={() => toggleChequeCleared(cheque.id)}>{isCleared ? 'Mark Pending' : clearLabel}</RowAction>
      <RowAction color="teal" data-chq-edit={cheque.id} onClick={() => openChequeEditor(cheque.id)}>Edit</RowAction>
      <RowAction color="rose" data-chq-del={cheque.id} onClick={() => void deleteCheque(cheque)}>Delete</RowAction>
    </>
  );
}

export function ChequesView() {
  const state = useAppState(s => s);
  const money = useMoney();
  const [status, setStatus] = useState<(typeof STATUS_PILLS)[number][0]>('ALL');
  const [type, setType] = useState<(typeof TYPE_PILLS)[number][0]>('ALL');
  const [search, setSearch] = useState('');
  const [pickedMonth, setMonth] = useState('ALL');

  const { all, autoNeft } = useMemo(() => getCombinedChequeTrackerRecords(state), [state]);
  const neft = all.filter(c => c.type === 'NEFT');
  const pending = all.filter(c => c.status !== 'Cleared');
  const cleared = all.filter(c => c.status === 'Cleared');
  const months = sortedPeriods(all.map(c => c.issuedDate));
  const month = validOption(pickedMonth, months);
  const q = search.trim().toLowerCase();
  const rows = all.filter(c =>
    (status === 'ALL' || c.status === status)
    && (type === 'ALL' || c.type === type)
    && (month === 'ALL' || getEntryPeriod(c.issuedDate) === month)
    && (!q || `${c.chequeNumber || ''} ${c.payee || ''} ${c.purpose || ''} ${c.type}`.toLowerCase().includes(q)));
  const total = money(sumAmounts(rows));

  return (
    <section id="view-cheques" className={`app-view space-y-4 sm:space-y-5${state.activeView === 'cheques' ? ' is-active' : ''}`}>
      <ReconcileCard state={state} />
      <div className="bg-white rounded-2xl border border-stone-200/80 shadow-soft p-4 sm:p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-stone-200/80 bg-stone-50/80 px-4 py-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Total Cheques &amp; NEFT</p>
            <p id="chqTotalAmt" className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">{money(sumAmounts(all))}</p>
            <p id="chqTotalCount" className="text-xs text-slate-500 mt-0.5 tabular-nums">{all.length - neft.length} Cheques · {neft.length} NEFT</p>
          </div>
          <div className="rounded-xl border border-amber-200/70 bg-amber-50/60 px-4 py-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-800">Pending Clearance</p>
            <p id="chqPendingAmt" className="text-xl font-extrabold text-amber-900 mt-1 tabular-nums">{money(sumAmounts(pending))}</p>
            <p id="chqPendingCount" className="text-xs text-amber-700 mt-0.5 tabular-nums">{pending.length} pending</p>
          </div>
          <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/60 px-4 py-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-800">Cleared Total</p>
            <p id="chqClearedAmt" className="text-xl font-extrabold text-emerald-800 mt-1 tabular-nums">{money(sumAmounts(cleared))}</p>
            <p id="chqClearedCount" className="text-xs text-emerald-700 mt-0.5 tabular-nums">{cleared.length} cleared</p>
          </div>
          <div className="rounded-xl border border-cyan-200/70 bg-cyan-50/60 px-4 py-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-cyan-800">NEFT Transactions</p>
            <p id="chqNeftAmt" className="text-xl font-extrabold text-cyan-950 mt-1 tabular-nums">{money(sumAmounts(neft))}</p>
            <p id="chqNeftCount" className="text-xs text-cyan-700 mt-0.5 tabular-nums">{neft.length} NEFT transfers</p>
          </div>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2 border-t border-stone-100">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">Cheques &amp; NEFT Register</h2>
            <p className="text-xs sm:text-sm text-slate-500">Chronological order · Cheques Issued tab &amp; BankBook NEFT transfers · One-click clearance updates</p>
          </div>
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 sm:gap-2.5 sm:ml-auto">
            <button id="btnExportChequesCsv" type="button" className="min-h-[40px] px-4 py-2 rounded-xl border border-stone-200 bg-white text-slate-700 hover:bg-stone-50 text-xs sm:text-sm font-medium shadow-sm transition cursor-pointer" onClick={exportChequesCsv}>Export CSV</button>
            <button id="btnIssueCheque" type="button" className="min-h-[40px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-semibold shadow-sm transition cursor-pointer" onClick={() => openModal({ kind: 'cheque', record: null })}>+ Issue Cheque / NEFT</button>
          </div>
        </div>
        <div className="space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex rounded-xl bg-stone-100 p-1 border border-stone-200/80" role="group" aria-label="Status Filter Pills">
                {STATUS_PILLS.map(([value, label]) => (
                  <button key={value} data-chq-pill={value} type="button" className={pillClass('chq-filter-pill', status === value, 'bg-teal-700')} onClick={() => setStatus(value)}>{label}</button>
                ))}
              </div>
              <div className="inline-flex rounded-xl bg-stone-100 p-1 border border-stone-200/80" role="group" aria-label="Type Filter Pills">
                {TYPE_PILLS.map(([value, label]) => (
                  <button key={value} data-chq-type-pill={value} type="button" className={pillClass('chq-type-pill', type === value, 'bg-teal-950')} onClick={() => setType(value)}>{label}</button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3 lg:w-[26rem]">
              <input id="chequeSearch" type="text" placeholder="Search Ref #, payee, remarks..." className={FILTER} value={search} onChange={e => setSearch(e.target.value)} />
              <PeriodSelect id="chequeMonthFilter" aria-label="Issue or Transfer Month" className={FILTER} periods={months} allLabel="All Months" value={month} onPick={setMonth} />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-teal-50/50 border border-teal-100 px-3.5 py-2.5">
            <label htmlFor="toggleBankNeft" className="inline-flex items-center gap-2.5 text-xs sm:text-sm font-medium text-slate-700 cursor-pointer select-none">
              <input id="toggleBankNeft" type="checkbox" className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 cursor-pointer" checked={state.includeBankNeft !== false} onChange={e => update({ includeBankNeft: e.target.checked })} />
              <span>Include BankBook NEFT entries</span>
            </label>
            <span id="bankNeftMatchedInfo" className="text-xs font-medium text-teal-800/85">{autoNeft.length} auto-included from BankBook</span>
          </div>
        </div>
        <div id="chequesMobileList" className="md:hidden space-y-2.5">
          {rows.map(c => (
            <div key={c.id} className="bg-white rounded-xl border border-stone-200/80 p-3.5 shadow-sm space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${typeBadge(c.type)}`}>{c.type}</span>
                    <span className="font-mono text-xs font-bold text-slate-800">{c.chequeNumber || '-'}</span>
                  </div>
                  <p className="font-semibold text-slate-900 text-sm mt-1">{c.payee || '-'}</p>
                  <p className="text-xs text-slate-500">{formatDisplayDate(c.issuedDate)}{c.purpose ? ` · ${c.purpose}` : ''}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-bold text-slate-900 text-sm tabular-nums">{money(c.amount)}</p>
                  <span className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${statusBadge(c.status)}`}>{c.status}</span>
                </div>
              </div>
              <div className="flex justify-end gap-3 pt-1.5 border-t border-stone-100">
                {c.source === 'bankbook'
                  ? <span className="text-[11px] text-slate-400 italic">Auto-included from BankBook</span>
                  : <ChequeActions cheque={c} clearLabel="Mark Cleared" />}
              </div>
            </div>
          ))}
          {!rows.length && <EmptyCards>No cheques or NEFT records match the current filters.</EmptyCards>}
        </div>
        <div id="chequesMobileSummary" className="md:hidden rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 text-xs font-semibold text-slate-900 flex items-center justify-between tabular-nums">
          <span>Filtered Total ({rows.length})</span>
          <span>{total}</span>
        </div>
        <div className="hidden md:block overflow-x-auto border border-slate-200/80 rounded-xl">
          <table className="w-full text-left border-collapse text-sm">
            <TableHead cell="py-3.5 px-4" columns={['S No', 'Date', 'Type', 'Cheque / NEFT Ref #', 'Payee / Beneficiary', 'Remarks', ['Amount', 'text-right'], 'Cleared Date', 'Status', ['Actions', 'text-right']]} />
            <tbody id="chequesTableBody" className="divide-y divide-slate-100 tabular-nums">
              {rows.map((c, i) => (
                <tr key={c.id} className="hover:bg-stone-50/70 transition">
                  <td className="py-3 px-4 text-slate-500">{i + 1}</td>
                  <td className="py-3 px-4 whitespace-nowrap text-slate-600">{formatDisplayDate(c.issuedDate)}</td>
                  <td className="py-3 px-4"><span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${typeBadge(c.type)}`}>{c.type}</span></td>
                  <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-800">{c.chequeNumber || '-'}</td>
                  <td className="py-3 px-4 font-medium text-slate-900">{c.payee || '-'}</td>
                  <td className="py-3 px-4 text-slate-600">{c.purpose || '-'}</td>
                  <td className="py-3 px-4 text-right font-bold text-slate-900">{money(c.amount)}</td>
                  <td className="py-3 px-4 whitespace-nowrap text-slate-500">{c.clearedDate ? formatDisplayDate(c.clearedDate) : '-'}</td>
                  <td className="py-3 px-4"><span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${statusBadge(c.status)}`}>{c.status}</span></td>
                  <td className="py-3 px-4 text-right whitespace-nowrap space-x-2.5">
                    {c.source === 'bankbook'
                      ? <span className="text-[11px] text-slate-400 italic">From BankBook</span>
                      : <ChequeActions cheque={c} clearLabel="Clear" />}
                  </td>
                </tr>
              ))}
              {!rows.length && <EmptyRow span={10}>No cheques or NEFT records match the current filters.</EmptyRow>}
            </tbody>
            <tfoot className="bg-slate-50/90 border-t border-slate-200 font-semibold text-sm tabular-nums">
              <tr>
                <td id="chequeTotalLabel" colSpan={6} className="py-3.5 px-4 text-slate-700">Filtered Total ({rows.length} {plural(rows.length, 'record', 'records')})</td>
                <td id="chequeTotalAmount" className="py-3.5 px-4 text-right text-slate-900">{total}</td>
                <td colSpan={3} className="py-3.5 px-4" />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </section>
  );
}
