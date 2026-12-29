import { useMemo, useState } from 'react';
import { formatDisplayDate, plural, toNum, todayIso } from '../core/format';
import { chequeNumberIn, trackerRecordFor } from '../core/hub';
import { buildReconciliation, type ChequeItem, type Lead } from '../core/reconcile';
import type { AppState, Entry } from '../core/types';
import { getState, update } from '../store/appStore';
import { openModal, showToast } from '../store/uiStore';
import { exportReconciliationCsv } from './exports';
import { Fold } from './fold';
import { FILTER, useMoney } from './shared';

const BUTTON = 'min-h-[40px] px-3.5 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-slate-700 text-xs sm:text-sm font-semibold transition cursor-pointer';
const DETAILS = 'rounded-xl border border-stone-200/80 px-4';
const SUMMARY = 'cursor-pointer py-3 text-sm font-semibold text-slate-800';

const readBalance = (text: string): number | null => (/\d/.test(text) ? toNum(text) : null);

const gone = () => showToast('This record has just changed. Please try again.');

/** Opens the tracker's form with the cheque marked as cleared. Nothing changes until the user saves it. */
function openAsCleared(id: string, clearedDate: string): void {
  const record = getState().cheques.find(c => c.id === id);
  if (record) openModal({ kind: 'cheque', record, draft: { status: 'Cleared', clearedDate } });
  else gone();
}

function openEntry(id: string): void {
  const entry = getState().entries.find(e => e.id === id);
  if (entry) openModal({ kind: 'entry', entry, book: entry.book });
  else gone();
}

function ChequeList({ id, title, help, items, action }: { id: string; title: string; help: string; items: ChequeItem[]; action?: (item: ChequeItem) => { label: string; run: () => void } }) {
  const money = useMoney();
  if (!items.length) return null;
  return (
    <Fold id={id} className={DETAILS}>
      <summary className={SUMMARY}>{title} <span className="ml-1 text-slate-500 tabular-nums">{items.length}</span></summary>
      <p className="text-xs sm:text-sm text-slate-600 max-w-prose">{help}</p>
      <ul className="mt-2 pb-1 divide-y divide-stone-100">
        {items.map(item => {
          const { cheque: c, amount } = item;
          const button = action?.(item);
          return (
            <li key={c.id} className="py-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs sm:text-sm">
              <div className="flex-1 min-w-[10rem]">
                <p className="font-semibold text-slate-900 break-words">{c.type} {c.chequeNumber || '(no number)'} · {c.payee || '-'}</p>
                <p className="text-slate-600">Issued {formatDisplayDate(c.issuedDate)}{c.status === 'Cleared' && c.clearedDate ? `, cleared ${formatDisplayDate(c.clearedDate)}` : ''}</p>
              </div>
              <span className="font-semibold text-slate-900 tabular-nums">{money(amount)}</span>
              {button && <button type="button" data-recon-action="" className={BUTTON} onClick={button.run}>{button.label}</button>}
            </li>
          );
        })}
      </ul>
    </Fold>
  );
}

function EntryRow({ entry: e, note, label, run }: { entry: Entry; note: string; label: string; run: () => void }) {
  const money = useMoney();
  return (
    <li className="py-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs sm:text-sm">
      <div className="flex-1 min-w-[10rem]">
        <p className="font-semibold text-slate-900 break-words">{e.particular || '-'}</p>
        <p className="text-slate-600 break-words">{formatDisplayDate(e.date)} · {note}</p>
      </div>
      <span className="font-semibold text-slate-900 tabular-nums">{e.type === 'INWARD' ? '+' : '-'}{money(e.amount)}</span>
      <button type="button" data-recon-action="" className={BUTTON} onClick={run}>{label}</button>
    </li>
  );
}

const leadNote = ({ kind, entry }: Lead): string => {
  if (kind === 'wrongSide') return `Entered as a ${entry.type === 'INWARD' ? 'receipt' : 'payment'}. The gap is twice this amount, so it may be the reverse.`;
  return entry.type === 'INWARD' ? 'Check that this receipt reached the bank.' : 'Check that the bank has made this payment.';
};

/** Compares BankBook, adjusted for the cheques in the tracker, with the balance in the passbook. */
export function ReconcileCard({ state }: { state: AppState }) {
  const money = useMoney();
  const { entries, cheques, openingBank, bankCheck } = state;
  const today = todayIso();
  const asOn = bankCheck?.date || today;
  const passbook = bankCheck?.balance ?? null;
  // What is being typed, such as "1200." or "-", is not always a number yet.
  const [typed, setTyped] = useState('');
  // The saved balance wins when it changed elsewhere, such as by clearing the local cache.
  const shown = readBalance(typed) === passbook ? typed : String(passbook ?? '');
  const r = useMemo(() => buildReconciliation({ entries, cheques, openingBank }, asOn, passbook), [entries, cheques, openingBank, asOn, passbook]);
  const day = formatDisplayDate(asOn);
  const gap = Math.abs(r.difference ?? 0);
  const isMore = (r.difference ?? 0) > 0;

  const setPassbook = (text: string) => {
    setTyped(text);
    update({ bankCheck: { date: asOn, balance: readBalance(text) } });
  };

  const rows: [id: string, label: string, amount: string][] = [
    ['reconBook', 'Balance in BankBook', money(r.book)],
    ['reconUnpaid', 'Add: cheques the bank has not paid yet', money(r.unpaidTotal)],
    ['reconUnentered', 'Less: cheques paid but not in BankBook', r.unenteredTotal ? money(-r.unenteredTotal) : money(0)]
  ];

  return (
    <section id="reconcileCard" aria-labelledby="reconcileTitle" className="bg-white rounded-2xl border border-stone-200/80 shadow-soft p-4 sm:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div>
          <h2 id="reconcileTitle" className="text-lg sm:text-xl font-bold text-slate-900">Bank Reconciliation</h2>
          <p className="text-xs sm:text-sm text-slate-600 max-w-prose">Uses the cheque tracker to work out what the bank should hold, and compares it with your passbook.</p>
        </div>
        <button id="btnExportReconciliation" type="button" className={`${BUTTON} self-start shrink-0`} onClick={() => exportReconciliationCsv(r)}>Export CSV</button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-8">
        <div className="space-y-3">
          <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
            <div>
              <label htmlFor="reconDate" className="block text-xs font-semibold text-slate-600 mb-1">As on</label>
              <input id="reconDate" type="date" className={FILTER} value={asOn} onChange={e => update({ bankCheck: { date: e.target.value, balance: passbook } })} />
            </div>
            <div>
              <label htmlFor="reconPassbook" className="block text-xs font-semibold text-slate-600 mb-1">Passbook balance that day</label>
              <input id="reconPassbook" type="text" inputMode="decimal" autoComplete="off" placeholder="e.g., 125000" className={`${FILTER} tabular-nums`} value={shown} onChange={e => setPassbook(e.target.value)} />
            </div>
          </div>
          <div id="reconResult" role="status">
            {r.difference === null && <p className="rounded-xl bg-stone-50 border border-stone-200/80 px-4 py-3 text-xs sm:text-sm text-slate-700">Enter the closing balance that your passbook or bank app shows for {day}.</p>}
            {r.difference === 0 && <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">Reconciled. BankBook and the bank agree on {day}.</p>}
            {r.difference !== null && r.difference !== 0 && (
              <div className="rounded-xl border border-amber-300/70 bg-amber-50/70 px-4 py-3 text-xs sm:text-sm text-amber-950 space-y-2.5">
                <p><span className="block text-sm font-bold tabular-nums">The bank has {money(gap)} {isMore ? 'more' : 'less'} than expected.</span>
                  {isMore
                    ? 'A receipt or bank interest may be missing from BankBook, or a payment there has not left the bank yet.'
                    : 'A payment or bank charge may be missing from BankBook, or a receipt there has not reached the bank yet.'}
                </p>
                <button id="btnReconAdd" type="button" className={BUTTON} onClick={() => openModal({ kind: 'entry', entry: null, book: 'Bank', draft: { book: 'Bank', type: isMore ? 'INWARD' : 'OUTWARD', date: asOn, amount: gap } })}>Add a {isMore ? 'receipt' : 'payment'} of this amount</button>
              </div>
            )}
          </div>
        </div>
        <dl className="text-sm tabular-nums divide-y divide-stone-100">
          {rows.map(([id, label, amount]) => (
            <div key={id} className="py-2.5 flex items-baseline justify-between gap-4">
              <dt className="text-slate-700">{label}</dt>
              <dd id={id} className="font-semibold text-slate-900 whitespace-nowrap">{amount}</dd>
            </div>
          ))}
          <div className="py-3 flex items-baseline justify-between gap-4">
            <dt className="font-bold text-slate-900">The bank should show</dt>
            <dd id="reconExpected" className={`font-display text-xl font-extrabold whitespace-nowrap ${r.expected < 0 ? 'text-rose-700' : 'text-slate-900'}`}>{money(r.expected)}</dd>
          </div>
        </dl>
      </div>

      <div className="space-y-2.5">
        {r.leads.length > 0 && (
          <div id="reconLeads" className="rounded-xl border border-amber-300/70 px-4 pt-3 pb-1">
            <h3 className="text-sm font-semibold text-slate-900">Could explain the whole difference</h3>
            <ul className="divide-y divide-stone-100">
              {r.leads.map(lead => <EntryRow key={lead.entry.id} entry={lead.entry} note={leadNote(lead)} label="Open entry" run={() => openEntry(lead.entry.id)} />)}
            </ul>
          </div>
        )}
        <ChequeList id="reconUnpaidList" title="Not paid by the bank yet" items={r.unpaid}
          help={`In BankBook by ${day}, but not cleared in the tracker by then.`}
          action={({ cheque: c }) => (c.status === 'Cleared' ? { label: 'Edit', run: () => openAsCleared(c.id, c.clearedDate) } : { label: 'Mark cleared', run: () => openAsCleared(c.id, asOn) })} />
        <ChequeList id="reconUnenteredList" title="Paid, but not in BankBook" items={r.unentered}
          help={`Cleared by ${day}, but BankBook has no payment for it by then. The Predictive Hub can add a payment that is missing altogether.`} />
        <ChequeList id="reconWaitingList" title="Pending, not in BankBook" items={r.waiting}
          help="Neither BankBook nor the bank shows these yet, so they do not change the comparison." />
        {r.untracked.length > 0 && (
          <Fold id="reconUntracked" className={DETAILS}>
            <summary className={SUMMARY}>Cheque payments missing from the tracker <span className="ml-1 text-slate-500 tabular-nums">{r.untracked.length}</span></summary>
            <p className="text-xs sm:text-sm text-slate-600 max-w-prose">Counted as paid, because the tracker cannot say otherwise. If the bank has not paid {plural(r.untracked.length, 'it', 'one')}, add it to the tracker as pending.</p>
            <ul className="mt-2 pb-1 divide-y divide-stone-100">
              {r.untracked.map(e => (
                <EntryRow key={e.id} entry={e} note={`Cheque ${chequeNumberIn(e)}`} label="Add as pending"
                  run={() => openModal({ kind: 'cheque', record: null, draft: { ...trackerRecordFor(e), status: 'Pending', clearedDate: '' } })} />
              ))}
            </ul>
          </Fold>
        )}
      </div>
    </section>
  );
}
