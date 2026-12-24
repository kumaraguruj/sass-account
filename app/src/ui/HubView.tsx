import { formatDisplayDate, plural } from '../core/format';
import type { Check, Fix, Forecast, HubItem, Level } from '../core/hub';
import { deleteEntry } from '../store/actions';
import { getState, update, useAppState } from '../store/appStore';
import { setFindingHidden } from '../store/hubStore';
import { openModal, showToast } from '../store/uiStore';
import { useMoney } from './shared';
import { useHub } from './useHub';

const CARD = 'bg-white rounded-2xl border border-stone-200/80 shadow-soft';
const ITEMS_SHOWN = 5;

const LEVELS: [level: Level, title: string, help: string, badge: string][] = [
  ['fix', 'Fix these', 'The books cannot be right as they are.', 'bg-rose-50 text-rose-700 border-rose-200'],
  ['check', 'Check these', 'Unusual, but there may be a good reason.', 'bg-amber-50 text-amber-900 border-amber-200'],
  ['tidy', 'Tidy up', 'Balances are right. Only the reports are affected.', 'bg-stone-100 text-slate-700 border-stone-200']
];

/** Opens the form or the screen that a suggestion leads to. Nothing is saved until the user does so there. */
function applyFix(fix: Fix): void {
  if (fix.kind === 'addEntry') return openModal({ kind: 'entry', entry: null, book: fix.draft.book, draft: fix.draft });
  if (fix.kind === 'addCheque') return openModal({ kind: 'cheque', record: null, draft: fix.draft });
  if (fix.kind === 'openBook') return update({ activeView: fix.book === 'Cash' ? 'cashbook' : 'bankbook' });
  const { entries, cheques } = getState();
  if (fix.kind === 'editCheque') {
    const record = cheques.find(c => c.id === fix.id);
    if (record) return openModal({ kind: 'cheque', record });
  } else {
    const entry = entries.find(e => e.id === fix.id);
    if (entry && fix.kind === 'deleteEntry') return void deleteEntry(entry);
    if (entry && fix.kind === 'editEntry') return openModal({ kind: 'entry', entry, book: entry.book, draft: fix.draft });
  }
  showToast('This record has just changed. Please try again.');
}

function Finding({ item }: { item: HubItem }) {
  return (
    <li data-hub-item={item.key} className="py-3.5 flex flex-col lg:flex-row lg:items-start gap-2.5 lg:gap-6">
      <div className="flex-1 min-w-0 tabular-nums">
        <p className="text-sm font-semibold text-slate-900 break-words">{item.title}</p>
        <p className="mt-0.5 text-xs sm:text-sm text-slate-600 break-words max-w-prose">{item.detail}</p>
        {item.suggestion && <p className="mt-1 text-xs sm:text-sm text-teal-900 break-words max-w-prose"><span className="font-semibold">Suggested:</span> {item.suggestion}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
        {item.fixes.map((fix, i) => (
          <button
            key={fix.label}
            type="button"
            data-hub-fix={fix.kind}
            className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition cursor-pointer ${i === 0 && fix.kind !== 'deleteEntry' ? 'bg-teal-700 hover:bg-teal-800 text-white shadow-sm' : 'border border-stone-200 bg-white hover:bg-stone-50 text-slate-700'}`}
            onClick={() => applyFix(fix)}
          >
            {fix.label}
          </button>
        ))}
        <button type="button" data-hub-hide="" aria-label={`Hide: ${item.title}`} className="min-h-[40px] px-2.5 py-2 rounded-xl text-xs sm:text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-stone-100 transition cursor-pointer" onClick={() => setFindingHidden(item.key, true)}>It&apos;s fine, hide</button>
      </div>
    </li>
  );
}

function CheckCard({ check: { id, title, rule, items } }: { check: Check }) {
  const rest = items.slice(ITEMS_SHOWN);
  const list = 'divide-y divide-stone-100';
  return (
    <section data-hub-check={id} aria-labelledby={`hub-${id}`} className={`${CARD} px-4 sm:px-6 pt-4 sm:pt-5 pb-2`}>
      <h4 id={`hub-${id}`} className="text-base font-bold text-slate-900">{title} <span className="ml-1 text-sm font-semibold text-slate-500 tabular-nums">{items.length}</span></h4>
      <p className="mt-0.5 text-xs sm:text-sm text-slate-500 max-w-prose">{rule}</p>
      <ul className={`mt-2 border-t border-stone-100 ${list}`}>{items.slice(0, ITEMS_SHOWN).map(i => <Finding key={i.key} item={i} />)}</ul>
      {rest.length > 0 && (
        <details className="border-t border-stone-100">
          <summary className="cursor-pointer py-3 text-xs sm:text-sm font-semibold text-teal-800 hover:text-teal-950">Show {rest.length} more</summary>
          <ul className={list}>{rest.map(i => <Finding key={i.key} item={i} />)}</ul>
        </details>
      )}
    </section>
  );
}

function ForecastCard({ forecast: f }: { forecast: Forecast }) {
  const money = useMoney();
  const { count, amount } = f.pendingCheques;
  const rows: [id: string, name: string, now: number, after: number][] = [['Cash', 'CashBook', f.cashNow, f.cashAfter], ['Bank', 'BankBook', f.bankNow, f.bankAfter]];
  const color = (n: number) => (n < 0 ? 'text-rose-700' : 'text-slate-900');
  const bankAfterCheques = f.bankAfter - amount;
  return (
    <section id="hubForecast" aria-labelledby="hubForecastTitle" className={`${CARD} p-4 sm:p-6`}>
      <h3 id="hubForecastTitle" className="text-base font-bold text-slate-900">Predicted balances</h3>
      <p className="text-xs sm:text-sm text-slate-500 max-w-prose">
        {f.missingTransfers ? `If you add the missing ${plural(f.missingTransfers, 'half of 1 transfer', `halves of ${f.missingTransfers} transfers`)} below.` : 'No transfer is missing its other half, so these stay as they are.'}
      </p>
      <dl className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl tabular-nums">
        {rows.map(([id, name, now, after]) => (
          <div key={id} className="rounded-xl bg-stone-50 border border-stone-200/80 px-4 py-3">
            <dt className="text-xs sm:text-sm text-slate-600">{name}</dt>
            <dd id={`hub${id}After`} className={`font-display text-xl font-extrabold ${color(after)}`}>{money(after)}</dd>
            <dd className="text-xs text-slate-600">{after === now ? 'Same as now' : `Now ${money(now)}`}</dd>
          </div>
        ))}
      </dl>
      {f.cashLow && (
        <p id="hubCashLow" className="mt-3 rounded-xl border border-amber-300/70 bg-amber-50/70 px-4 py-3 text-xs sm:text-sm text-amber-950 max-w-2xl tabular-nums">
          <span className="font-semibold">At least {money(-f.cashLow.amount)} of cash received is probably not entered.</span>{' '}
          {f.missingTransfers ? 'With those transfers added, ' : ''}CashBook would stand at {money(f.cashLow.amount)} on {formatDisplayDate(f.cashLow.date)}, and cash in hand cannot be negative. Look for collections banked around then without a CashBook receipt.
        </p>
      )}
      {count > 0 && (
        <p id="hubPendingCheques" className={`mt-3 text-xs sm:text-sm max-w-2xl tabular-nums ${bankAfterCheques < 0 ? 'font-semibold text-rose-700' : 'text-slate-700'}`}>
          {count} pending {plural(count, 'cheque is', 'cheques are')} not in BankBook yet. Once {plural(count, 'it clears', 'they clear')}, the bank would hold {money(bankAfterCheques)}{bankAfterCheques < 0 ? ', which is not enough.' : '.'}
        </p>
      )}
    </section>
  );
}

/** Shows where the records break an accounting rule, with the likely correction. */
export function HubView() {
  const isActive = useAppState(s => s.activeView === 'hub');
  const hasRecords = useAppState(s => s.entries.length > 0 || s.cheques.length > 0);
  return (
    <section id="view-hub" className={`app-view space-y-5 sm:space-y-6${isActive ? ' is-active' : ''}`}>
      <div>
        <h2 className="text-lg sm:text-xl font-bold text-slate-900">Predictive Hub</h2>
        <p className="text-xs sm:text-sm text-slate-600 max-w-prose">
          Checks your books against basic accounting rules and suggests the likely correction. Every suggestion opens a form for you to check, and nothing changes until you save it. The checks run on this device.
        </p>
      </div>
      {hasRecords ? <Findings /> : <p className={`${CARD} p-6 text-sm text-slate-600`}>Add an entry, or connect your sheet, to check the books here.</p>}
    </section>
  );
}

function Findings() {
  const { open, hidden, counts, forecast } = useHub();
  const passed = open.filter(c => c.items.length === 0 && !hidden.some(h => h.check.id === c.id));
  const isClear = open.every(c => c.items.length === 0);
  return (
    <>
      <ForecastCard forecast={forecast} />
      {isClear && <p id="hubClear" className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 sm:px-6 py-4 text-sm font-semibold text-emerald-900">{hidden.length ? 'Nothing left to look at.' : 'Every check passed.'}</p>}
      {LEVELS.filter(([level]) => counts[level] > 0).map(([level, title, help, badge]) => (
        <div key={level} data-hub-level={level} className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h3 className="text-base sm:text-lg font-bold text-slate-900">{title}</h3>
            <span className={`px-2.5 py-0.5 rounded-full border text-xs font-bold tabular-nums ${badge}`}>{counts[level]}</span>
            <p className="text-xs sm:text-sm text-slate-600">{help}</p>
          </div>
          {open.filter(c => c.level === level && c.items.length > 0).map(c => <CheckCard key={c.id} check={c} />)}
        </div>
      ))}
      {passed.length > 0 && (
        <details id="hubPassed" className={`${CARD} px-4 sm:px-6 py-1`}>
          <summary className="cursor-pointer py-3 text-sm font-semibold text-slate-800">{passed.length} {plural(passed.length, 'check', 'checks')} found nothing</summary>
          <ul className="pb-3 space-y-2 text-xs sm:text-sm text-slate-600">
            {passed.map(c => <li key={c.id} data-hub-passed={c.id}><span className="font-semibold text-slate-800">{c.title}.</span> {c.rule}</li>)}
          </ul>
        </details>
      )}
      {hidden.length > 0 && (
        <details id="hubHidden" className={`${CARD} px-4 sm:px-6 py-1`}>
          <summary className="cursor-pointer py-3 text-sm font-semibold text-slate-800">{hidden.length} hidden on this device</summary>
          <ul className="pb-2 divide-y divide-stone-100">
            {hidden.map(({ check, item }) => (
              <li key={item.key} className="py-2.5 flex items-center gap-3 text-xs sm:text-sm tabular-nums">
                <span className="flex-1 min-w-0 break-words text-slate-700">{item.title} <span className="text-slate-500">({check.title})</span></span>
                <button type="button" data-hub-show="" className="shrink-0 min-h-[40px] px-3 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 font-semibold text-slate-700 transition cursor-pointer" onClick={() => setFindingHidden(item.key, false)}>Show again</button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
