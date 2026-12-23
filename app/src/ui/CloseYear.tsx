import { useState, type FormEvent } from 'react';
import { IS_PREVIEW, isWriteBlocked } from '../config';
import { financialYear, type YearEnd } from '../core/yearEnd';
import type { AppState } from '../core/types';
import { currentSheetId } from '../store/appStore';
import { isSignedIn, useSession } from '../store/sessionStore';
import { signInAndPull } from '../sync/engine';
import { openNewYear, switchYear } from '../sync/yearSwitch';
import { FILTER } from './shared';

const PRIMARY = 'min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold shadow-sm transition cursor-pointer';
const SECONDARY = 'min-h-[40px] px-3.5 py-2 rounded-xl border border-stone-200 hover:bg-stone-50 disabled:opacity-50 text-slate-700 text-xs sm:text-sm font-semibold transition cursor-pointer';
const LINK = 'font-semibold text-teal-800 underline underline-offset-2 hover:text-teal-950';
const sheetUrl = (id: string, page = 'edit') => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/${page}`;

/** Why the year cannot be closed yet, or null. openNewYear checks all of this again on the sheet itself. */
function blockedBy({ closing, isOver, year }: YearEnd): string | null {
  if (closing.cash < 0) return 'CashBook closes below zero. Put that right first, or the mistake carries into the next year.';
  if (closing.bank < 0) return 'BankBook closes below zero. Put that right first, or the mistake carries into the next year.';
  if (!isOver && !IS_PREVIEW) return `You can close ${year.label} from 1 April ${year.startYear + 1}.`;
  return null;
}

export function CloseYear({ state, yearEnd }: { state: AppState; yearEnd: YearEnd }) {
  const { next, previous } = useSession(s => s.years);
  const connected = useSession(s => isSignedIn(s));
  const [address, setAddress] = useState('');
  const [stopped, setStopped] = useState<string | null>(null);
  const [isBusy, setBusy] = useState(false);
  const sheetId = currentSheetId(state);
  const nextLabel = financialYear(yearEnd.year.startYear + 1).label;
  const blocked = blockedBy(yearEnd);

  const run = async (step: () => Promise<string | null>) => {
    setBusy(true);
    setStopped(null);
    const reason = await step();
    setStopped(reason);
    if (reason === null) setAddress('');
    setBusy(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => openNewYear(address));
  };

  return (
    <div id="closeYear" className="pt-4 border-t border-stone-200/80 space-y-3 text-sm text-slate-700">
      {next ? (
        <>
          <h3 className="text-sm font-bold text-slate-900">{yearEnd.year.label} is closed</h3>
          <p className="max-w-prose">Entries now go in the <a className={LINK} href={sheetUrl(next.sheetId)} target="_blank" rel="noreferrer">{next.label} sheet</a>. If you correct something in {yearEnd.year.label}, update the balances that {next.label} opens with.</p>
          <button id="btnUpdateOpening" type="button" disabled={isBusy} className={SECONDARY} onClick={() => void run(() => openNewYear(next.sheetId))}>Update opening balances of {next.label}</button>
        </>
      ) : state.entries.length > 0 && (
        <>
          <h3 className="text-sm font-bold text-slate-900">Close {yearEnd.year.label} and start {nextLabel}</h3>
          {blocked ? <p id="closeYearBlocked" className="max-w-prose">{blocked}</p> : !connected ? (
            <>
              <p>Sign in with Google to close the year.</p>
              <button type="button" className={PRIMARY} onClick={signInAndPull}>Sign in with Google</button>
            </>
          ) : (
            <form onSubmit={submit} className="space-y-3">
              {isWriteBlocked(sheetId) && <p id="closeYearTrial" className="max-w-prose rounded-xl bg-indigo-50 border border-indigo-200 px-4 py-3 text-indigo-950">This is a trial. It sets up your copy and moves only this preview to it. The live sheet is not changed, and other devices are not asked to switch.</p>}
              <ol className="list-decimal pl-5 space-y-2 max-w-prose">
                <li><a id="linkCopySheet" className={LINK} href={sheetUrl(sheetId, 'copy')} target="_blank" rel="noreferrer">Make a copy of the current sheet</a> and name it for {nextLabel}.</li>
                <li>Share the copy with everyone who makes entries, as editors.</li>
                <li>
                  <label htmlFor="newYearSheet">Paste the address of the copy.</label>
                  <input id="newYearSheet" type="text" autoComplete="off" placeholder="https://docs.google.com/spreadsheets/d/…" className={`${FILTER} mt-1.5`} value={address} onChange={e => setAddress(e.target.value)} />
                </li>
              </ol>
              <p className="max-w-prose text-xs sm:text-sm text-slate-600">The app empties the copy and writes the opening balances and pending cheques in it. It refuses any sheet that is not an unchanged copy of this one.</p>
              <button id="btnOpenNewYear" type="submit" disabled={isBusy || !address.trim()} className={PRIMARY}>{isBusy ? 'Working…' : `Start ${nextLabel}`}</button>
            </form>
          )}
        </>
      )}
      {stopped && <p id="closeYearStopped" role="alert" className="max-w-prose rounded-xl border border-amber-300/70 bg-amber-50/70 px-4 py-3 font-medium text-amber-950">{stopped}</p>}
      {previous && <button id="btnPreviousYear" type="button" disabled={isBusy} className={SECONDARY} onClick={() => void run(() => switchYear(previous))}>Look at {previous.label}</button>}
    </div>
  );
}
