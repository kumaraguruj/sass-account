import { Fragment, useEffect, useMemo, useState, type FormEvent } from 'react';
import { formatDisplayDate, plural, toNum, todayIso } from '../core/format';
import { toPaise } from '../core/incomeExpense';
import { buildProjectionReport, countUnder, isStarted, nextYearLines, parseWords, PROJECTION_TAB, type Projection, type ProjectionLine, type ProjectionReport, type ReportLine } from '../core/projection';
import type { Entry } from '../core/types';
import { yearOfBooks } from '../core/yearEnd';
import { currentSheetId, useAppState } from '../store/appStore';
import { getProjection, setProjection, useProjection, type Draft, type DraftLine } from '../store/projectionStore';
import { isSignedIn, useSession } from '../store/sessionStore';
import { showToast } from '../store/uiStore';
import { signInAndPull } from '../sync/engine';
import { loadProjection, saveProjection } from '../sync/projection';
import { exportProjectionCsv } from './exports';
import { Fold, useFold } from './fold';
import { FIELD, useMoney } from './shared';

const CARD = 'bg-white rounded-2xl border border-stone-200/80 shadow-soft';
const PRIMARY = 'min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold shadow-sm transition cursor-pointer';
const SECONDARY = 'min-h-[42px] px-3.5 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 disabled:opacity-50 text-slate-700 text-xs sm:text-sm font-semibold transition cursor-pointer';
const LABEL = 'block text-xs font-semibold text-slate-600 mb-1';

// ---- Editing ---------------------------------------------------------------

let draftSeq = Date.now();
const toDraftLine = (l: ProjectionLine): DraftLine => ({ ...l, id: draftSeq++, amount: l.amount === null ? '' : String(l.amount), words: l.words.join(', ') });
const blankLine = (): DraftLine => toDraftLine({ name: '', amount: null, lastProjected: null, lastPaid: null, words: [] });
const startDraft = (lines: ProjectionLine[]): void =>
  setProjection({ draft: { lines: lines.length ? lines.map(toDraftLine) : [blankLine()], base: getProjection().saved } });

const hasAmount = (text: string) => /\d/.test(text);
const isBlank = (l: DraftLine) => !l.name.trim() && !hasAmount(l.amount) && !l.words.trim();

/** The typed lines as a projection, or what must be put right first. */
function readDraft({ lines }: Draft): { lines: ProjectionLine[] } | { problem: string } {
  const used = lines.filter(l => !isBlank(l));
  if (used.some(l => !l.name.trim())) return { problem: 'Every line needs the name of the expense.' };
  if (used.some(l => toNum(l.amount) < 0)) return { problem: 'An amount cannot be below zero.' };
  const names = used.map(l => l.name.trim().replace(/\s+/g, ' '));
  const twice = names.find((n, i) => names.findIndex(m => m.toLowerCase() === n.toLowerCase()) !== i);
  if (twice) return { problem: `"${twice}" is on the list twice.` };
  return {
    lines: used.map((l, i) => ({
      name: names[i] ?? '', amount: hasAmount(l.amount) ? toNum(l.amount) : null, lastProjected: l.lastProjected, lastPaid: l.lastPaid, words: parseWords(l.words)
    }))
  };
}

function Editor({ draft, year, isSaving }: { draft: Draft; year: string; isSaving: boolean }) {
  const money = useMoney();
  const [problem, setProblem] = useState('');
  const setLines = (lines: DraftLine[]) => setProjection({ draft: { ...draft, lines } });
  const change = (id: number, patch: Partial<DraftLine>) => setLines(draft.lines.map(l => (l.id === id ? { ...l, ...patch } : l)));
  const total = toPaise(draft.lines.reduce((s, l) => s + toNum(l.amount), 0));
  const lastPaid = toPaise(draft.lines.reduce((s, l) => s + (l.lastPaid ?? 0), 0));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const read = readDraft(draft);
    setProblem('problem' in read ? read.problem : '');
    if ('problem' in read || !await saveProjection({ year, lines: read.lines }, draft.base)) return;
    setProjection({ draft: null });
    showToast(`Projection for ${year} saved.`);
  };

  return (
    <form id="projectionForm" onSubmit={e => void save(e)} className={`${CARD} p-4 sm:p-6 space-y-4`}>
      <div>
        <h3 className="text-base font-bold text-slate-900">What do you expect to spend in {year}?</h3>
        <p className="text-xs sm:text-sm text-slate-600 max-w-prose">Enter the major expenses only. Payments are matched by category and wording. If a payment uses other words, such as a supplier&apos;s name, add them under &quot;Also counts&quot;, with commas between.</p>
      </div>
      <ul className="divide-y divide-stone-200/80 border-y border-stone-200/80">
        {draft.lines.map((l, i) => {
          const last = [
            ...(l.lastProjected === null ? [] : [`projected ${money(l.lastProjected)}`]),
            ...(l.lastPaid === null ? [] : [`paid ${money(l.lastPaid)}`])
          ];
          const n = i + 1;
          return (
            <li key={l.id} data-projection-line={i} className="py-3 grid grid-cols-[1fr_7.5rem] lg:grid-cols-[1.3fr_9rem_1.5fr_auto] gap-x-3 gap-y-2 items-end">
              <div className="min-w-0">
                <label htmlFor={`projName${l.id}`} className={LABEL}>Expense<span className="sr-only"> {n}</span></label>
                <input id={`projName${l.id}`} data-field="name" type="text" autoComplete="off" className={FIELD} value={l.name} onChange={e => change(l.id, { name: e.target.value })} />
              </div>
              <div>
                <label htmlFor={`projAmount${l.id}`} className={LABEL}>Projected<span className="sr-only"> amount {n}</span></label>
                <input id={`projAmount${l.id}`} data-field="amount" type="text" inputMode="decimal" autoComplete="off" className={`${FIELD} text-right tabular-nums`} value={l.amount} onChange={e => change(l.id, { amount: e.target.value })} />
              </div>
              <div className="min-w-0">
                <label htmlFor={`projWords${l.id}`} className={LABEL}>Also counts<span className="sr-only"> for {l.name || `line ${n}`}</span></label>
                <input id={`projWords${l.id}`} data-field="words" type="text" autoComplete="off" className={FIELD} value={l.words} onChange={e => change(l.id, { words: e.target.value })} />
              </div>
              <button type="button" data-projection-remove="" aria-label={`Remove ${l.name || `line ${n}`}`} className="min-h-[42px] px-3 rounded-xl text-xs sm:text-sm font-semibold text-rose-700 hover:bg-rose-50 transition cursor-pointer" onClick={() => setLines(draft.lines.filter(x => x.id !== l.id))}>Remove</button>
              {last.length > 0 && <p className="col-span-full text-xs text-slate-600 tabular-nums">Last year: {last.join(', ')}</p>}
            </li>
          );
        })}
      </ul>
      <button id="btnProjectionAdd" type="button" className={SECONDARY} onClick={() => setLines([...draft.lines, blankLine()])}>+ Add an expense</button>
      <div className="sticky bottom-0 -mx-4 sm:-mx-6 -mb-4 sm:-mb-6 px-4 sm:px-6 py-3 rounded-b-2xl bg-white/95 border-t border-stone-200/80 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-700 tabular-nums">Total <strong id="projectionDraftTotal" className="font-display text-lg text-slate-900">{money(total)}</strong>{lastPaid > 0 && <span className="block text-xs text-slate-600">Last year these cost {money(lastPaid)}</span>}</p>
        <div className="flex gap-2">
          <button id="btnProjectionCancel" type="button" disabled={isSaving} className={SECONDARY} onClick={() => setProjection({ draft: null })}>Cancel</button>
          <button id="btnProjectionSave" type="submit" disabled={isSaving} className={PRIMARY}>{isSaving ? 'Saving…' : 'Save projection'}</button>
        </div>
        {problem && <p id="projectionProblem" role="alert" className="basis-full text-sm font-semibold text-rose-700">{problem}</p>}
      </div>
    </form>
  );
}

// ---- Starting --------------------------------------------------------------

/** `earlier` is the list carried over from the year before, if there is one. */
function Start({ year, earlier, ownList }: { year: string; earlier: ProjectionLine[] | null; ownList: ProjectionLine[] | null }) {
  const connected = useSession(s => isSignedIn(s));
  return (
    <div id="projectionStart" className={`${CARD} p-5 sm:p-6 space-y-3`}>
      <h3 className="text-base font-bold text-slate-900">No projection for {year} yet</h3>
      {connected ? (
        <>
          <p className="text-sm text-slate-600 max-w-prose">
            List the major expenses and what you expect each to cost. This page then compares them with the payments in BankBook and CashBook through the year.
            {earlier ? ' You can start from last year\'s list, with what each expense cost.' : ownList ? ' You can start from the Projections tab in your sheet. That tab is only read, never changed.' : ''}
          </p>
          <div className="flex flex-wrap gap-2">
            {earlier && <button id="btnProjectionEarlier" type="button" className={PRIMARY} onClick={() => startDraft(earlier)}>Start from last year&apos;s list</button>}
            {!earlier && ownList && <button id="btnProjectionOwn" type="button" className={PRIMARY} onClick={() => startDraft(ownList)}>Start from my Projections tab</button>}
            <button id="btnProjectionEmpty" type="button" className={earlier || ownList ? SECONDARY : PRIMARY} onClick={() => startDraft([])}>Start with an empty list</button>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-slate-600 max-w-prose">Sign in with Google to see or enter the projection.</p>
          <button type="button" className={PRIMARY} onClick={signInAndPull}>Sign in with Google</button>
        </>
      )}
    </div>
  );
}

// ---- The report ------------------------------------------------------------

type Move = (particular: string, line: number) => void;

function Totals({ report: r }: { report: ProjectionReport }) {
  const money = useMoney();
  const isOver = r.left < 0;
  const used = r.projected > 0 ? Math.round((r.spent / r.projected) * 100) : null;
  return (
    <div className={`${CARD} p-4 sm:p-6`}>
      <dl className="grid grid-cols-2 lg:grid-cols-3 gap-4 max-w-3xl tabular-nums">
        <div className="col-span-2 lg:col-span-1 lg:order-last">
          <dt className="text-xs sm:text-sm text-slate-600">{isOver ? 'Over the projection' : 'Left to spend'}</dt>
          <dd id="projectionLeft" className={`font-display text-3xl font-extrabold mt-0.5 ${isOver ? 'is-negative' : 'text-slate-900'}`}>{money(Math.abs(r.left))}</dd>
        </div>
        <div>
          <dt className="text-xs sm:text-sm text-slate-600">Projected</dt>
          <dd id="projectionTotal" className="font-display text-xl sm:text-3xl font-extrabold text-slate-900 mt-0.5">{money(r.projected)}</dd>
        </div>
        <div>
          <dt className="text-xs sm:text-sm text-slate-600">Spent so far</dt>
          <dd id="projectionSpent" className="font-display text-xl sm:text-3xl font-extrabold text-slate-900 mt-0.5">{money(r.spent)}</dd>
        </div>
      </dl>
      <p className="mt-3 text-xs sm:text-sm text-slate-600 tabular-nums">
        {used !== null && `${used}% of the projection. `}{money(r.onList)} went on the expenses below{r.othersTotal > 0 && `, and ${money(r.othersTotal)} on others that were not projected`}.
      </p>
    </div>
  );
}

function MoveSelect({ entry, lines, current, onMove, isSaving }: { entry: Entry; lines: ReportLine[]; current: number; onMove: Move; isSaving: boolean }) {
  return (
    <select data-projection-move="" aria-label={`Count ${entry.particular} under`} disabled={isSaving} value={current} className="min-h-[40px] w-full sm:w-56 px-2.5 py-1.5 rounded-xl border border-stone-200 bg-white text-sm text-slate-700 cursor-pointer disabled:opacity-50" onChange={e => onMove(entry.particular, Number(e.target.value))}>
      {current < 0 && <option value={-1}>Count under…</option>}
      {lines.map((l, i) => <option key={l.name} value={i}>{l.name}</option>)}
    </select>
  );
}

function MoveList({ entries, ...rest }: { entries: Entry[]; lines: ReportLine[]; current: number; onMove: Move; isSaving: boolean }) {
  const money = useMoney();
  return (
    <ul className="divide-y divide-stone-200/70 text-xs sm:text-sm tabular-nums">
      {entries.map(e => (
        <li key={e.id} className="py-2.5 flex flex-wrap sm:flex-nowrap items-center gap-x-4 gap-y-2">
          <span className="flex-1 min-w-[9rem]">
            <span className="block font-medium text-slate-900 break-words">{e.particular || '-'}</span>
            <span className="block text-slate-600 text-xs">{formatDisplayDate(e.date)} · {e.book}Book · {e.category}</span>
          </span>
          <span className="shrink-0 font-semibold text-slate-900">{money(e.amount)}</span>
          {e.particular.trim() && <MoveSelect entry={e} {...rest} />}
        </li>
      ))}
    </ul>
  );
}

const CELL = 'py-2.5 px-2 sm:px-4';

function Row({ line: l, index, lines, onMove, isSaving }: { line: ReportLine; index: number; lines: ReportLine[]; onMove: Move; isSaving: boolean }) {
  const money = useMoney();
  const [isOpen, setOpen] = useFold();
  const percent = l.projected > 0 ? (l.actual / l.projected) * 100 : l.actual > 0 ? 100 : 0;
  const isOver = l.left < 0;
  return (
    <Fragment>
      <tr data-projection-row={l.name}>
        <td className={`${CELL} font-medium text-slate-900 break-words`}>
          {l.entries.length ? (
            <button type="button" aria-expanded={isOpen} className="text-left cursor-pointer hover:text-teal-800 hover:underline underline-offset-2" onClick={() => setOpen(!isOpen)}>
              {l.name}
              <svg aria-hidden="true" className={`inline-block w-3 h-3 ml-1.5 -mt-0.5 text-slate-400 transition-transform print:hidden${isOpen ? ' rotate-90' : ''}`} fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
            </button>
          ) : l.name}
          <span aria-hidden="true" className="mt-1.5 block h-1.5 max-w-[14rem] rounded-full bg-stone-200 overflow-hidden">
            <span className={`block h-full rounded-full ${isOver ? 'bg-rose-600' : 'bg-teal-600'}`} style={{ width: `${Math.min(100, percent).toFixed(1)}%` }} />
          </span>
        </td>
        <td className={`${CELL} text-right text-slate-700 whitespace-nowrap`}>{money(l.projected)}</td>
        <td className={`${CELL} text-right font-semibold text-slate-900 whitespace-nowrap`}>{money(l.actual)}</td>
        <td className={`${CELL} text-right ${isOver ? 'font-semibold text-rose-700' : 'text-slate-700'}`}>{money(Math.abs(l.left))} <span className="block sm:inline text-xs sm:text-sm">{isOver ? 'over' : 'left'}</span></td>
      </tr>
      {isOpen && (
        <tr className="bg-white">
          <td colSpan={4} className="px-2 sm:px-4 pb-3"><div className="px-3 rounded-lg bg-stone-50"><MoveList entries={l.entries} lines={lines} current={index} onMove={onMove} isSaving={isSaving} /></div></td>
        </tr>
      )}
    </Fragment>
  );
}

const OTHERS_SHOWN = 8;

function Others({ report: r, onMove, isSaving }: { report: ProjectionReport; onMove: Move; isSaving: boolean }) {
  const money = useMoney();
  if (!r.others.length) return null;
  const rest = r.others.slice(OTHERS_SHOWN);
  const props = { lines: r.lines, current: -1, onMove, isSaving };
  return (
    <section id="projectionOthers" aria-labelledby="projectionOthersTitle" className={`${CARD} p-4 sm:p-6`}>
      <h3 id="projectionOthersTitle" className="text-base font-bold text-slate-900 tabular-nums">Not in the projection: {money(r.othersTotal)}</h3>
      <p className="text-xs sm:text-sm text-slate-600 max-w-prose">{r.others.length} {plural(r.others.length, 'payment matches', 'payments match')} none of the expenses above. If one belongs there, choose where to count it. Later payments with the same wording follow. The entry itself does not change.</p>
      <div className="mt-2 border-t border-stone-200/80"><MoveList entries={r.others.slice(0, OTHERS_SHOWN)} {...props} /></div>
      {rest.length > 0 && (
        <Fold className="border-t border-stone-200/80">
          <summary className="cursor-pointer py-3 text-xs sm:text-sm font-semibold text-teal-800 hover:text-teal-950">Show {rest.length} smaller</summary>
          <MoveList entries={rest} {...props} />
        </Fold>
      )}
    </section>
  );
}

function Report({ projection, entries, isSaving }: { projection: Projection; entries: Entry[]; isSaving: boolean }) {
  const money = useMoney();
  const report = useMemo(() => buildProjectionReport(projection.lines, entries), [projection, entries]);
  const move: Move = (particular, line) => {
    void saveProjection({ ...projection, lines: countUnder(projection.lines, line, particular) }, projection)
      .then(ok => { if (ok) showToast(`Counted under ${projection.lines[line]?.name}.`); });
  };
  return (
    <div id="projectionReport" className="space-y-5 sm:space-y-6">
      <Totals report={report} />
      <section aria-labelledby="projectionReportTitle" className={`${CARD} overflow-hidden`}>
        <div className="px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 id="projectionReportTitle" className="text-base font-bold text-slate-900">Projection vs actual</h3>
            <p className="text-xs sm:text-sm text-slate-600">Choose an expense to see its payments.</p>
          </div>
          <div className="flex gap-2">
            <button id="btnProjectionEdit" type="button" className={SECONDARY} onClick={() => startDraft(projection.lines)}>Edit projection</button>
            <button id="btnExportProjectionCsv" type="button" className={SECONDARY} onClick={() => exportProjectionCsv(report, projection.year)}>Export CSV</button>
          </div>
        </div>
        <table className="w-full table-fixed text-left border-collapse text-xs sm:text-sm">
          <colgroup><col className="w-[34%] sm:w-[40%]" /><col /><col /><col /></colgroup>
          <thead className="bg-slate-50 border-y border-slate-200/80 text-xs text-slate-600">
            <tr>{['Expense', 'Projected', 'Actual', 'Difference'].map((h, i) => <th key={h} scope="col" className={`${CELL} font-semibold ${i ? 'text-right' : ''}`}>{h}</th>)}</tr>
          </thead>
          <tbody id="projectionBody" className="divide-y divide-slate-100">
            {report.lines.map((l, i) => <Row key={l.name} line={l} index={i} lines={report.lines} onMove={move} isSaving={isSaving} />)}
          </tbody>
          <tfoot className="border-t border-slate-300 bg-slate-100 font-bold text-slate-900">
            <tr>
              <td className={CELL}>Projected expenses</td>
              <td className={`${CELL} text-right whitespace-nowrap`}>{money(report.projected)}</td>
              <td className={`${CELL} text-right whitespace-nowrap`}>{money(report.onList)}</td>
              <td className={`${CELL} text-right`}>{money(Math.abs(toPaise(report.projected - report.onList)))} <span className="block sm:inline text-xs sm:text-sm">{report.onList > report.projected ? 'over' : 'left'}</span></td>
            </tr>
          </tfoot>
        </table>
      </section>
      <Others report={report} onMove={move} isSaving={isSaving} />
    </div>
  );
}

// ---- The screen ------------------------------------------------------------

export function ProjectionView() {
  const isActive = useAppState(s => s.activeView === 'projection');
  const entries = useAppState(s => s.entries);
  const sheetId = useAppState(currentSheetId);
  const { label: year, startYear } = yearOfBooks({ booksStart: useAppState(s => s.booksStart), entries }, todayIso());
  const connected = useSession(s => isSignedIn(s));
  const { saved, draft, ownList, status, isSaving } = useProjection();

  // Also when the screen opens, to pick up changes from other devices.
  useEffect(() => { void loadProjection(startYear); }, [sheetId, connected, isActive, startYear]);

  const isCurrent = saved?.year === year;
  const earlier = !saved?.lines.length ? null : isCurrent ? saved.lines : nextYearLines(saved.lines, null);
  const isWaiting = !saved && connected && (status === 'idle' || status === 'loading');
  return (
    <section id="view-projection" className={`app-view space-y-5 sm:space-y-6${isActive ? ' is-active' : ''}`}>
      <div>
        <h2 className="text-lg sm:text-xl font-bold text-slate-900">Expense projection {year}</h2>
        <p className="text-xs sm:text-sm text-slate-600 max-w-prose">What you planned to spend on the major expenses this year, beside what BankBook and CashBook show was paid. Transfers and fixed deposits are left out.</p>
      </div>
      {status === 'unreadable'
        ? <p id="projectionUnreadable" className={`${CARD} p-5 text-sm text-slate-700`}>The {PROJECTION_TAB} tab in your sheet no longer has the headings this page needs. Restore it from the sheet&apos;s Version history, or rename the tab to start again.</p>
        : draft ? <Editor draft={draft} year={year} isSaving={isSaving} />
          : saved && isCurrent && isStarted(saved) ? <Report projection={saved} entries={entries} isSaving={isSaving} />
            : isWaiting ? <p className={`${CARD} p-5 text-sm text-slate-600`}>Loading the projection…</p>
              : status === 'failed' && !saved
                ? <div className={`${CARD} p-5 space-y-3 text-sm text-slate-700`}><p>The projection could not be read from your sheet.</p><button type="button" className={SECONDARY} onClick={() => void loadProjection(startYear)}>Try again</button></div>
                : <Start year={year} earlier={earlier} ownList={ownList} />}
    </section>
  );
}
