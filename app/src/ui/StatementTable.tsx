import { formatDisplayDate } from '../core/format';
import { toPaise } from '../core/incomeExpense';
import type { Statement, StatementRow, StatementSection, StatementSide } from '../core/statement';
import type { Entry } from '../core/types';
import { useFold } from './fold';
import { useMoney } from './shared';

const TOP_ROWS = 8;
const LABEL = 'py-1.5 pl-4 pr-3 align-top';
const AMOUNT = 'py-1.5 pl-3 pr-4 text-right align-top whitespace-nowrap';
const ROW_BUTTON = 'w-full text-left cursor-pointer font-semibold text-slate-900 hover:text-teal-800 hover:underline underline-offset-2';

/** Each side has its own color, on the section headers and, lighter, on the categories that are open. */
interface Tone { edge: string; section: string; open: string }
const RECEIPTS_TONE: Tone = { edge: 'border-t-teal-600', section: 'bg-teal-100 text-teal-900', open: 'bg-teal-50' };
const PAYMENTS_TONE: Tone = { edge: 'border-t-amber-600', section: 'bg-amber-100 text-amber-900', open: 'bg-amber-50' };

function EntryList({ entries }: { entries: Entry[] }) {
  const money = useMoney();
  return (
    <ul className="max-h-60 overflow-y-auto divide-y divide-stone-200/70 text-xs text-slate-600">
      {entries.map(e => (
        <li key={e.id} className="flex items-baseline gap-3 py-1.5">
          <span className="shrink-0 w-20 whitespace-nowrap">{formatDisplayDate(e.date)}</span>
          <span className="flex-1 min-w-0 break-words text-slate-800">{e.particular || '-'}</span>
          <span className="shrink-0">{e.book}</span>
          <span className="shrink-0 font-medium text-slate-900">{money(e.amount)}</span>
        </li>
      ))}
    </ul>
  );
}

function Row({ row, tone }: { row: StatementRow; tone: Tone }) {
  const money = useMoney();
  const [isFoldOpen, setOpen] = useFold();
  const isOpen = isFoldOpen && row.entries.length > 0; // a balance has nothing to open
  return (
    <>
      <tr className={isOpen ? tone.open : 'bg-white'}>
        <td className={LABEL}>
          {row.entries.length
            ? (
              <button type="button" aria-expanded={isOpen} className={ROW_BUTTON} onClick={() => setOpen(!isOpen)}>
                {row.label}
                <svg aria-hidden="true" className={`inline-block w-3 h-3 ml-1.5 -mt-0.5 text-slate-400 transition-transform print:hidden${isOpen ? ' rotate-90' : ''}`} fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
              </button>
            ) : <span className="text-slate-800">{row.label}</span>}
        </td>
        <td className={`${AMOUNT} text-slate-900${row.entries.length ? ' font-semibold' : ''}${row.amount < 0 ? ' is-negative' : ''}`}>{money(row.amount)}</td>
      </tr>
      {isOpen && (
        <tr className="bg-white">
          <td colSpan={2} className="px-4 pt-1.5 pb-2"><div className="px-3 rounded-lg bg-stone-50"><EntryList entries={row.entries} /></div></td>
        </tr>
      )}
    </>
  );
}

/** Long sections show their largest rows and one line for the rest, so the column still adds up. */
function Section({ section: s, tone }: { section: StatementSection; tone: Tone }) {
  const money = useMoney();
  const [isExpanded, setExpanded] = useFold();
  const canCollapse = s.rows.length > TOP_ROWS + 1;
  const shown = canCollapse && !isExpanded ? s.rows.slice(0, TOP_ROWS) : s.rows;
  const hidden = s.rows.slice(shown.length);
  return (
    <tbody className="border-t border-stone-200/80 after:block after:h-1.5">
      <tr className={tone.section}><th colSpan={2} scope="colgroup" className="py-2 px-4 text-left font-bold">{s.title}</th></tr>
      {shown.map(r => <Row key={r.label} row={r} tone={tone} />)}
      {canCollapse && (
        <tr className="bg-white">
          <td className={LABEL}>
            <button type="button" aria-expanded={isExpanded} className="cursor-pointer font-semibold text-teal-800 hover:underline underline-offset-2" onClick={() => setExpanded(!isExpanded)}>
              {isExpanded ? 'Show fewer' : `${hidden.length} smaller categories`}
            </button>
          </td>
          <td className={`${AMOUNT} text-slate-900`}>{!isExpanded && money(toPaise(hidden.reduce((sum, r) => sum + r.amount, 0)))}</td>
        </tr>
      )}
      {s.totalLabel && (
        <tr className="bg-white font-bold text-slate-900">
          <td className={`${LABEL} pb-3`}>{s.totalLabel}</td>
          <td className={`${AMOUNT} pb-3`}><span className="inline-block border-t border-slate-400 pt-1 -mt-1">{money(s.total)}</span></td>
        </tr>
      )}
    </tbody>
  );
}

function Side({ id, side, tone }: { id: string; side: StatementSide; tone: Tone }) {
  const money = useMoney();
  return (
    <div className="flex flex-col min-w-0">
      <h4 id={`${id}Title`} className={`px-4 py-2.5 text-sm font-bold text-slate-900 bg-slate-50 border-t-[3px] ${tone.edge}`}>{side.title}</h4>
      <table id={id} aria-labelledby={`${id}Title`} className="w-full border-collapse text-sm tabular-nums">
        {side.sections.map(s => <Section key={s.title} section={s} tone={tone} />)}
      </table>
      <p className="mt-auto flex justify-between gap-4 px-4 py-3 bg-slate-100 border-t border-slate-300 font-bold text-slate-900 tabular-nums">
        <span>Total</span><span id={`${id}Total`}>{money(side.total)}</span>
      </p>
    </div>
  );
}

export function StatementTable({ statement }: { statement: Statement }) {
  return (
    <div>
      <h3 className="text-sm font-bold text-slate-900">Receipts and payments, with balances</h3>
      <p className="text-xs text-slate-600 mt-0.5 mb-3">Both sides come to the same total. Choose a line to see its entries.</p>
      <div className="grid grid-cols-1 md:grid-cols-2 rounded-xl border border-stone-300/80 overflow-hidden divide-y md:divide-y-0 md:divide-x divide-stone-300/80">
        <Side id="ieReceipts" side={statement.receipts} tone={RECEIPTS_TONE} />
        <Side id="iePayments" side={statement.payments} tone={PAYMENTS_TONE} />
      </div>
    </div>
  );
}
