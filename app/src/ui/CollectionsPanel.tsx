import { useState, type ReactNode } from 'react';
import { groupCollections, type CollectionGroup, type StreamGroups } from '../core/collections';
import { formatDisplayDate, plural } from '../core/format';
import { asStream, SPECIAL, STREET } from '../core/records';
import type { Totals } from '../core/totals';
import type { BookCollection, BookGroupMode } from '../core/types';
import { deleteCollection } from '../store/actions';
import { update, useAppState } from '../store/appStore';
import { openModal } from '../store/uiStore';
import { pull } from '../sync/engine';
import { CARD_FILTER, EmptyCards, EmptyRow, RowAction, TableHead, useMoney } from './shared';

const CELL = 'py-2.5 px-3 sm:px-4';
const HEAD_CELL = 'py-3 px-3 sm:px-4';
const MODES: [BookGroupMode, string][] = [['type_book_resp', 'By Type · Book No. · Responsible'], ['type_resp', 'By Type · Responsible']];
const DASH = <span className="text-slate-300">—</span>;

const editBooks = (records: BookCollection[]) => openModal({ kind: 'collection', records });
const share = (part: number, whole: number) => `${(whole > 0 ? (part / whole) * 100 : 0).toFixed(1)}%`;

function StreamBadge({ stream }: { stream: StreamGroups['stream'] }) {
  const color = stream === STREET ? 'bg-teal-50 text-teal-800 border border-teal-200/80' : 'bg-amber-50 text-amber-800 border border-amber-200/80';
  return <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold ${color}`}>{stream}</span>;
}

const BookChips = ({ books }: { books: BookCollection[] }) => (
  <>
    {books.map(b => (
      <button key={b.id} type="button" data-bc-edit={b.id} className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-stone-100 hover:bg-teal-100 text-slate-700 hover:text-teal-900 transition cursor-pointer" onClick={() => editBooks([b])}>{b.bookLabel}</button>
    ))}
  </>
);

const CountBadge = ({ count }: { count: number }) => (count > 1
  ? <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-stone-200 text-slate-700">×{count}</span>
  : null);

function GroupActions({ group, canDelete, label = 'Update' }: { group: CollectionGroup; canDelete: boolean; label?: string }) {
  const firstId = group.items[0]?.id ?? '';
  return (
    <>
      <RowAction color="teal" data-bc-edit-group={group.items.map(i => i.id).join(',')} onClick={() => editBooks(group.items)}>{label}</RowAction>
      {canDelete && <RowAction color="rose" data-bc-del={firstId} onClick={() => void deleteCollection(firstId)}>Delete</RowAction>}
    </>
  );
}

interface BreakdownProps { streams: StreamGroups[]; total: number; byMember: boolean }

function BreakdownTable({ streams, total, byMember }: BreakdownProps) {
  const money = useMoney();
  return (
    <table className="w-full text-left border-collapse text-xs sm:text-sm">
      <TableHead
        id="dashBookColThead"
        cell={HEAD_CELL}
        columns={byMember
          ? ['Book Type & Responsible', 'Assigned Books', ['Count', 'text-center'], ['Total Amount', 'text-right'], ['% Share', 'text-right'], ['Actions', 'text-right']]
          : ['Book Number', 'Date', 'Responsible', ['Total Amount', 'text-right'], 'Remarks', 'Street Names', ['% Share', 'text-right'], ['Actions', 'text-right']]}
      />
      <tbody id="dashResponsibleBody" className="divide-y divide-slate-100 tabular-nums">
        {streams.flatMap(s => [
          <tr key={s.stream} className="bg-stone-50/90 border-y border-stone-200/80">
            <td colSpan={byMember ? undefined : 3} className={CELL}>
              <StreamBadge stream={s.stream} />{' '}
              <span className="ml-2 text-xs text-slate-500">{byMember ? 'Subtotal' : `${s.bookCount} Books · ${s.groups.length} Groups`}</span>
            </td>
            {byMember && <td className={`${CELL} text-xs text-slate-500`}>All Assigned</td>}
            {byMember && <td className={`${CELL} text-center text-xs font-semibold text-slate-700`}>{s.bookCount}</td>}
            <td className={`${CELL} text-right font-bold text-slate-900`}>{money(s.amount)}</td>
            {!byMember && <td colSpan={2} className={CELL} />}
            <td className={`${CELL} text-right text-xs font-semibold text-slate-600`}>{share(s.amount, total)}</td>
            <td className={CELL} />
          </tr>,
          ...s.groups.map(g => (byMember ? (
            <tr key={`${s.stream}|${g.key}`} className="hover:bg-stone-50/70 transition">
              <td className={`${CELL} ${g.responsible ? 'font-semibold text-slate-900' : 'text-slate-400 italic font-normal'}`}>{g.responsible || 'Unassigned'}</td>
              <td className={CELL}><div className="flex flex-wrap gap-1"><BookChips books={g.items} /></div></td>
              <td className={`${CELL} text-center text-slate-600`}>{g.items.length}</td>
              <td className={`${CELL} text-right font-semibold text-emerald-700`}>{money(g.amount)}</td>
              <td className={`${CELL} text-right text-xs text-slate-500`}>{share(g.amount, total)}</td>
              <td className={`${CELL} text-right whitespace-nowrap`}><GroupActions group={g} canDelete={false} /></td>
            </tr>
          ) : (
            <tr key={`${s.stream}|${g.key}`} className="hover:bg-stone-50/70 transition">
              <td className={`${CELL} font-semibold text-slate-900 whitespace-nowrap font-mono text-xs`}>{g.bookLabel}<CountBadge count={g.items.length} /></td>
              <td className={`${CELL} whitespace-nowrap text-xs text-slate-600`}>{g.date ? formatDisplayDate(g.date) : DASH}</td>
              <td className={`${CELL} text-slate-800`}>{g.responsible || <span className="text-slate-400 italic">Unassigned</span>}</td>
              <td className={`${CELL} text-right font-semibold text-emerald-700`}>{money(g.amount)}</td>
              <td className={`${CELL} text-xs text-slate-600 max-w-[140px] truncate`} title={g.remarks}>{g.remarks || DASH}</td>
              <td className={`${CELL} text-xs text-slate-600 max-w-[160px] truncate`} title={g.streetNames}>{g.streetNames || DASH}</td>
              <td className={`${CELL} text-right text-xs text-slate-500`}>{share(g.amount, total)}</td>
              <td className={`${CELL} text-right whitespace-nowrap space-x-2.5`}><GroupActions group={g} canDelete /></td>
            </tr>
          )))
        ])}
        {!streams.length && <EmptyRow span={byMember ? 6 : 8}>No book collection records found.</EmptyRow>}
      </tbody>
    </table>
  );
}

function BreakdownCards({ streams, total, byMember }: BreakdownProps) {
  const money = useMoney();
  const amounts = (g: CollectionGroup) => (
    <div className="text-right shrink-0">
      <p className="font-bold text-emerald-700 text-sm tabular-nums">{money(g.amount)}</p>
      <p className="text-[11px] text-slate-500">{share(g.amount, total)}</p>
    </div>
  );
  const card = (g: CollectionGroup, key: string, details: ReactNode, actions: ReactNode, footer: string) => (
    <div key={key} className="bg-white rounded-xl border border-stone-200/80 p-3 shadow-sm space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div>{details}</div>
        {amounts(g)}
      </div>
      <div className={`flex justify-end ${footer} border-t border-stone-100`}>{actions}</div>
    </div>
  );
  if (!streams.length) return <EmptyCards>No book collection records found.</EmptyCards>;
  return (
    <>
      {streams.flatMap(s => [
        <div key={s.stream} className="flex items-center justify-between px-1 pt-1">
          <StreamBadge stream={s.stream} />
          <span className="text-xs font-bold text-slate-800 tabular-nums">{s.bookCount} Books · {money(s.amount)}</span>
        </div>,
        ...s.groups.map(g => (byMember
          ? card(g, `${s.stream}|${g.key}`, (
            <>
              <p className="font-semibold text-slate-900 text-sm">{g.responsible || 'Unassigned'}</p>
              <div className="flex flex-wrap gap-1 mt-1"><BookChips books={g.items} /></div>
            </>
          ), <GroupActions group={g} canDelete={false} label="Update Book" />, 'pt-1')
          : card(g, `${s.stream}|${g.key}`, (
            <>
              <p className="font-mono font-bold text-slate-900 text-xs">
                {g.bookLabel}<CountBadge count={g.items.length} />
                {g.date && <> <span className="font-sans font-normal text-slate-500">· {formatDisplayDate(g.date)}</span></>}
              </p>
              <p className="text-sm text-slate-700 mt-0.5">{g.responsible || <span className="text-slate-400 italic">Unassigned</span>}</p>
              {g.streetNames && <p className="text-[11px] text-slate-500 mt-0.5">Street: {g.streetNames}</p>}
              {g.remarks && <p className="text-[11px] text-slate-500">Remarks: {g.remarks}</p>}
            </>
          ), <GroupActions group={g} canDelete />, 'gap-3 pt-1.5')))
      ])}
    </>
  );
}

export function CollectionsPanel({ totals: t }: { totals: Totals }) {
  const money = useMoney();
  const mode = useAppState(s => s.bookGroupMode);
  const [stream, setStream] = useState('ALL');
  const [search, setSearch] = useState('');
  const byMember = mode === 'type_resp';
  const q = search.trim().toLowerCase();
  const books = t.validBooks.filter(b =>
    (stream === 'ALL' || asStream(b.stream) === stream)
    && (!q || [asStream(b.stream), b.bookLabel, b.date, b.responsible, b.remarks, b.streetNames].join(' ').toLowerCase().includes(q)));
  const streams = groupCollections(books, mode);
  const total = streams.reduce((s, g) => s + g.amount, 0);
  const groupCount = streams.reduce((s, g) => s + g.groups.length, 0);
  const summary = [
    { stream: STREET, dot: 'bg-teal-600', color: 'text-teal-800', count: `${t.streetBooks.length} / 40`, amount: t.streetAmt },
    { stream: SPECIAL, dot: 'bg-amber-500', color: 'text-amber-800', count: `${t.specialBooks.length} / 20`, amount: t.specialAmt }
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6">
      <div className="lg:col-span-5 bg-white rounded-2xl border border-stone-200/80 shadow-soft overflow-hidden flex flex-col">
        <div className="px-4 sm:px-5 py-4 border-b border-stone-200/80 bg-gradient-to-r from-stone-50/90 to-teal-50/50 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">Book Collection Summary</h2>
            <p className="text-xs text-slate-500">Street Collection (40) &amp; Special Book Collection (20)</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span id="bookColCountBadge" className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-teal-100/80 text-teal-900">{t.validBooks.length} / 60 Books</span>
            <button id="btnAddBookCol" type="button" title="Add Book Collection Entry" className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold shadow-sm transition cursor-pointer" onClick={() => editBooks([])}>+ Add Book</button>
            <button id="btnSyncBookCol" type="button" title="Sync Book Collection from Google Sheets" className="px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shadow-sm transition cursor-pointer" onClick={() => void pull()}>Sync</button>
          </div>
        </div>
        <div className="overflow-x-auto flex-1">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <TableHead cell={HEAD_CELL} columns={['Collection Stream', ['Books', 'text-center'], ['Amount', 'text-right']]} />
            <tbody id="dashBookSummaryBody" className="divide-y divide-slate-100 tabular-nums">
              {summary.map(s => (
                <tr key={s.stream} className="hover:bg-stone-50/70">
                  <td className="py-3 px-3 sm:px-4 font-medium text-slate-800">
                    <span className="inline-flex items-center gap-2"><span className={`w-2.5 h-2.5 rounded-full ${s.dot}`} />{s.stream}</span>
                  </td>
                  <td className="py-3 px-3 sm:px-4 text-center text-slate-600">{s.count}</td>
                  <td className={`py-3 px-3 sm:px-4 text-right font-semibold ${s.color}`}>{money(s.amount)}</td>
                </tr>
              ))}
              <tr className="bg-stone-50/90 font-bold border-t border-stone-200">
                <td className="py-3.5 px-3 sm:px-4 text-slate-900">Total Book Collection</td>
                <td className="py-3.5 px-3 sm:px-4 text-center text-slate-800">{t.validBooks.length} Books</td>
                <td className="py-3.5 px-3 sm:px-4 text-right text-slate-900">{money(t.totalBookAmt)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div className="lg:col-span-7 bg-white rounded-2xl border border-stone-200/80 shadow-soft overflow-hidden flex flex-col">
        <div className="px-4 sm:px-5 py-4 border-b border-stone-200/80 bg-gradient-to-r from-stone-50/90 to-amber-50/50 flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900">Book Collection Breakdown</h2>
              <p id="dashBookGroupSubtitle" className="text-xs text-slate-500">{byMember ? 'Grouped by Book Type → Responsible (Member Rollup)' : 'Grouped by Book Type → Book Number → Responsible'}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select id="dashBookTypeFilter" aria-label="Filter by Book Type" className={`min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 ${CARD_FILTER}`} value={stream} onChange={e => setStream(e.target.value)}>
                <option value="ALL">All Types</option>
                <option value={STREET}>{STREET}</option>
                <option value={SPECIAL}>{SPECIAL}</option>
              </select>
              <input id="dashRespSearch" type="text" placeholder="Search book # or member..." className={`min-h-[36px] w-full sm:w-48 px-3 py-1.5 text-xs text-slate-800 placeholder-slate-400 ${CARD_FILTER}`} value={search} onChange={e => setSearch(e.target.value)} />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-stone-200/70">
            <div className="inline-flex rounded-xl bg-stone-200/70 p-1" role="group" aria-label="Book Collection Grouping Mode">
              {MODES.map(([value, label]) => (
                <button key={value} type="button" data-book-group-mode={value} className={`book-group-pill min-h-[30px] px-3 py-1 rounded-lg text-[11px] sm:text-xs transition cursor-pointer ${value === mode ? 'font-semibold bg-white text-teal-950 shadow-sm' : 'font-medium text-slate-600 hover:text-slate-900'}`} onClick={() => update({ bookGroupMode: value })}>{label}</button>
              ))}
            </div>
            <span id="dashBookFilteredMeta" className="text-[11px] font-medium text-slate-500 tabular-nums">{groupCount} {plural(groupCount, 'group', 'groups')}</span>
          </div>
        </div>
        <div id="dashBookColMobileList" className="md:hidden p-3 space-y-3 max-h-96 overflow-y-auto bg-slate-50/50">
          <BreakdownCards streams={streams} total={total} byMember={byMember} />
        </div>
        <div className="hidden md:block overflow-x-auto max-h-96 overflow-y-auto flex-1">
          <BreakdownTable streams={streams} total={total} byMember={byMember} />
        </div>
      </div>
    </div>
  );
}
