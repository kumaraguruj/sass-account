import { useMemo, useState } from 'react';
import { formatDisplayDate, getEntryPeriod, plural, sortedPeriods, toNum } from '../core/format';
import { getAllCategories } from '../core/records';
import { computeBookLedger } from '../core/totals';
import type { Book, Entry, LedgerRow } from '../core/types';
import { deleteEntry } from '../store/actions';
import { getState, useAppState } from '../store/appStore';
import { openModal } from '../store/uiStore';
import { downloadBookPdf } from './downloadPdf';
import { exportBookCsv } from './exports';
import { EmptyCards, EmptyRow, FILTER, PeriodSelect, RowAction, TableHead, useMoney, validOption } from './shared';

const PAGE_BUTTON = 'min-h-[36px] px-2.5 sm:px-3.5 whitespace-nowrap py-1.5 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 disabled:opacity-40 disabled:cursor-not-allowed text-xs sm:text-sm font-medium text-slate-700 transition cursor-pointer';

const findEntry = (id: string): Entry | undefined => getState().entries.find(e => e.id === id);

function EntryActions({ row }: { row: LedgerRow }) {
  const withEntry = (fn: (e: Entry) => void) => () => {
    const entry = findEntry(row.id);
    if (entry) fn(entry);
  };
  return (
    <>
      <RowAction color="teal" data-entry-edit={row.id} onClick={withEntry(entry => openModal({ kind: 'entry', entry, book: entry.book }))}>Edit</RowAction>
      <RowAction color="rose" data-entry-del={row.id} onClick={withEntry(entry => void deleteEntry(entry))}>Delete</RowAction>
    </>
  );
}

/** BankBook or CashBook: the same screen for either book. */
export function LedgerView({ book }: { book: Book }) {
  const state = useAppState(s => s);
  const money = useMoney();
  const [search, setSearch] = useState('');
  const [type, setType] = useState<Entry['type'] | 'ALL'>('ALL');
  const [pickedCategory, setCategory] = useState('ALL');
  const [pickedMonth, setMonth] = useState('ALL');
  const [pageSize, setPageSize] = useState('25');
  const [pickedPage, setPage] = useState(1);

  const allRows = useMemo(() => computeBookLedger(state, book), [state, book]);
  const categories = useMemo(() => getAllCategories(state), [state]);
  const months = useMemo(() => sortedPeriods(allRows.map(r => r.date)), [allRows]);
  const category = validOption(pickedCategory, categories);
  const month = validOption(pickedMonth, months);

  const q = search.trim().toLowerCase();
  const rows = allRows.filter(r =>
    (!q || `${r.particular || ''} ${r.category || ''} ${r.reference || ''}`.toLowerCase().includes(q))
    && (type === 'ALL' || r.type === type)
    && (category === 'ALL' || (r.category || '') === category)
    && (month === 'ALL' || getEntryPeriod(r.date) === month));

  const sum = (t: Entry['type']) => rows.reduce((s, r) => (r.type === t ? s + r.amount : s), 0);
  const received = sum('INWARD');
  const paid = sum('OUTWARD');
  const closing = (rows.at(-1) ?? allRows.at(-1))?.balance ?? toNum(book === 'Cash' ? state.openingCash : state.openingBank);

  const size = pageSize === 'ALL' ? Math.max(1, rows.length) : Number(pageSize);
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(pickedPage, pageCount);
  const start = (page - 1) * size;
  const paged = rows.slice(start, start + size);
  const entriesWord = plural(rows.length, 'entry', 'entries');

  /** Changing a filter goes back to the first page. */
  const filterBy = (set: (v: string) => void) => (value: string) => { set(value); setPage(1); };
  const id = book.toLowerCase();
  const name = `${book}Book`;

  return (
    <section id={`view-${id}book`} className={`app-view space-y-4 sm:space-y-5${state.activeView === `${id}book` ? ' is-active' : ''}`}>
      <div className="bg-white rounded-2xl border border-stone-200/80 shadow-soft p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4 mb-5">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">{name} Ledger</h2>
            <p className="text-xs sm:text-sm text-slate-500">Stored in chronological order · {book} receipts &amp; payments register ({book} Book sheet)</p>
          </div>
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 sm:gap-2.5 sm:ml-auto">
            <button id={`btnExport${book}Csv`} type="button" className="min-h-[40px] px-4 py-2 rounded-xl border border-stone-200 bg-white text-slate-700 hover:bg-stone-50 text-xs sm:text-sm font-medium shadow-sm transition cursor-pointer" onClick={() => exportBookCsv(book)}>Export CSV</button>
            <button id={`btnDownload${book}Pdf`} type="button" disabled={!rows.length} className="disabled:opacity-40 disabled:cursor-not-allowed min-h-[40px] px-4 py-2 rounded-xl border border-stone-200 bg-white text-slate-700 hover:bg-stone-50 text-xs sm:text-sm font-medium shadow-sm transition cursor-pointer" onClick={() => void downloadBookPdf(book, { search, type, category, month }, rows)}>Download PDF</button>
            <button id={`btnAdd${book}Entry`} type="button" className="col-span-2 min-h-[40px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-semibold shadow-sm transition cursor-pointer" onClick={() => openModal({ kind: 'entry', entry: null, book })}>+ Add Entry</button>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 mb-4 sm:mb-5">
          <input id={`${id}Search`} type="text" placeholder="Search particulars, voucher/ref..." className={FILTER} value={search} onChange={e => filterBy(setSearch)(e.target.value)} />
          <select id={`${id}TypeFilter`} aria-label={`${book} Type Filter`} className={FILTER} value={type} onChange={e => filterBy(v => setType(v as Entry['type'] | 'ALL'))(e.target.value)}>
            <option value="ALL">All Types (Receipt &amp; Payment)</option>
            <option value="INWARD">Receipt (+)</option>
            <option value="OUTWARD">Payment (-)</option>
          </select>
          <select id={`${id}CategoryFilter`} aria-label={`${book} Category Filter`} className={FILTER} value={category} onChange={e => filterBy(setCategory)(e.target.value)}>
            <option value="ALL">All Categories</option>
            {categories.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <PeriodSelect id={`${id}MonthFilter`} aria-label={`${book} Month Filter`} className={FILTER} periods={months} allLabel="All Months" value={month} onPick={filterBy(setMonth)} />
        </div>
        <div id={`${id}MobileList`} className="md:hidden space-y-2.5 mb-3">
          {paged.map(r => (
            <div key={r.id} className="bg-white rounded-xl border border-stone-200/80 p-3.5 shadow-sm space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-slate-900 text-sm">{r.particular}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{formatDisplayDate(r.date)} · {r.category || 'General'}{r.reference ? ` · ${r.reference}` : ''}</p>
                </div>
                <div className="text-right shrink-0 tabular-nums">
                  <p className={`font-bold text-sm ${r.type === 'INWARD' ? 'text-emerald-700' : 'text-rose-600'}`}>{r.type === 'INWARD' ? '+' : '-'}{money(r.amount)}</p>
                  <p className={`text-[11px] ${r.balance < 0 ? 'text-rose-600' : 'text-slate-500'}`}>Bal: {money(r.balance)}</p>
                </div>
              </div>
              <div className="flex justify-end gap-3 pt-1.5 border-t border-stone-100"><EntryActions row={r} /></div>
            </div>
          ))}
          {!paged.length && <EmptyCards>No entries match the current filters.</EmptyCards>}
        </div>
        <div id={`${id}MobileSummary`} className="md:hidden rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 text-xs space-y-1 tabular-nums">
          <div className="flex justify-between font-semibold text-slate-800">
            <span>{rows.length} entries</span>
            <span>Closing Bal: {money(closing)}</span>
          </div>
          <div className="flex justify-between text-slate-600">
            <span>Receipt: <strong className="text-emerald-700">{money(received)}</strong></span>
            <span>Payment: <strong className="text-rose-600">{money(paid)}</strong></span>
          </div>
        </div>
        <div className="hidden md:block overflow-x-auto border border-slate-200/80 rounded-xl">
          <table className="w-full text-left border-collapse text-sm">
            <TableHead cell="py-3.5 px-4" columns={['Date', 'Particular', 'Category', 'Reference', ['Receipt (+)', 'text-right'], ['Payment (-)', 'text-right'], ['Running Bal', 'text-right'], ['Actions', 'text-right']]} />
            <tbody id={`${id}TableBody`} className="divide-y divide-slate-100 tabular-nums">
              {paged.map(r => (
                <tr key={r.id} className="hover:bg-stone-50/70 transition">
                  <td className="py-3 px-4 whitespace-nowrap text-slate-600">{formatDisplayDate(r.date)}</td>
                  <td className="py-3 px-4 font-medium text-slate-900">{r.particular}</td>
                  <td className="py-3 px-4 text-slate-600">{r.category || '-'}</td>
                  <td className="py-3 px-4 text-slate-500 font-mono text-xs">{r.reference || '-'}</td>
                  <td className="py-3 px-4 text-right font-medium text-emerald-700">{r.type === 'INWARD' ? money(r.amount) : ''}</td>
                  <td className="py-3 px-4 text-right font-medium text-rose-600">{r.type === 'OUTWARD' ? money(r.amount) : ''}</td>
                  <td className={`py-3 px-4 text-right font-semibold ${r.balance < 0 ? 'text-rose-700' : 'text-slate-900'}`}>{money(r.balance)}</td>
                  <td className="py-3 px-4 text-right whitespace-nowrap space-x-2.5"><EntryActions row={r} /></td>
                </tr>
              ))}
              {!paged.length && <EmptyRow span={8}>No entries match the current filters.</EmptyRow>}
            </tbody>
            <tfoot className="bg-slate-50/90 border-t border-slate-200 font-semibold text-sm tabular-nums">
              <tr>
                <td id={`${id}TotalLabel`} colSpan={4} className="py-3.5 px-4 text-slate-700">Filtered Totals ({rows.length} {entriesWord})</td>
                <td id={`${id}TotalInward`} className="py-3.5 px-4 text-right text-emerald-700">{money(received)}</td>
                <td id={`${id}TotalOutward`} className="py-3.5 px-4 text-right text-rose-600">{money(paid)}</td>
                <td id={`${id}NetTotal`} className="py-3.5 px-4 text-right text-slate-900">{money(closing)}</td>
                <td className="py-3.5 px-4" />
              </tr>
            </tfoot>
          </table>
        </div>
        <div id={`${id}Pagination`} className="mt-4 pt-3 border-t border-stone-200/80 flex flex-col md:flex-row md:items-center md:justify-between gap-3 text-xs sm:text-sm">
          <div className="flex flex-wrap items-center gap-3 text-slate-600">
            <span id={`${id}PageInfo`} className="tabular-nums font-medium">Showing {rows.length ? start + 1 : 0}–{start + paged.length} of {rows.length} {entriesWord}</span>
            <label htmlFor={`${id}PageSize`} className="inline-flex items-center gap-1.5">
              <span>Rows:</span>
              <select id={`${id}PageSize`} aria-label={`${name} Rows Per Page`} className="min-h-[34px] px-2.5 py-1 rounded-lg border border-stone-200 bg-stone-50/70 focus:bg-white text-xs sm:text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-600 cursor-pointer" value={pageSize} onChange={e => filterBy(setPageSize)(e.target.value)}>
                {['10', '25', '50', '100'].map(n => <option key={n} value={n}>{n}</option>)}
                <option value="ALL">All</option>
              </select>
            </label>
          </div>
          <div className="flex items-center justify-between md:justify-end gap-1.5 sm:gap-2">
            <button id={`${id}FirstPage`} type="button" aria-label="First page" className={PAGE_BUTTON} disabled={page <= 1} onClick={() => setPage(1)}>«<span className="hidden sm:inline"> First</span></button>
            <button id={`${id}PrevPage`} type="button" className={PAGE_BUTTON} disabled={page <= 1} onClick={() => setPage(page - 1)}>← Prev</button>
            <span id={`${id}PageLabel`} className="sm:px-2.5 text-xs sm:text-sm font-semibold text-slate-700 tabular-nums whitespace-nowrap"><span className="max-[359px]:hidden">Page </span>{page} of {pageCount}</span>
            <button id={`${id}NextPage`} type="button" className={PAGE_BUTTON} disabled={page >= pageCount} onClick={() => setPage(page + 1)}>Next →</button>
            <button id={`${id}LastPage`} type="button" aria-label="Last page" className={PAGE_BUTTON} disabled={page >= pageCount} onClick={() => setPage(pageCount)}><span className="hidden sm:inline">Last </span>»</button>
          </div>
        </div>
      </div>
    </section>
  );
}
