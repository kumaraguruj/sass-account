import { findingsMissingFrom, problemsIn, type Finding } from '../core/hub';
import type { AppState } from '../core/types';
import { getState, subscribe } from './appStore';
import { getHubState, hasSameRecords, hubOf, setChecked, setNotice } from './hubStore';
import { showToast } from './uiStore';

// Runs the Predictive Hub's checks after every change to the records, wherever
// it came from: a form, a delete, an import, a restore or the sheet. It compares
// the findings with those from before the change, and says what is new.

const hasRecords = (s: AppState) => s.entries.length > 0 || s.cheques.length > 0;

/** Starts watching. Called once, before the first pull. */
export function startValidation(): void {
  let before = getState();
  /** While this device moves to another sheet, the sync base it moved with. Until that sheet is read there is nothing to compare with. */
  let move: { base: AppState['syncBase'] } | null = null;
  let isFromSheet = false;
  let isQueued = false;

  const validate = () => {
    const previous = before, state = getState(), fromSheet = isFromSheet;
    before = state;
    isFromSheet = false;
    isQueued = false;

    const isMoving = previous.sheetId !== state.sheetId || move !== null || Boolean(previous.heldForNextYear ?? state.heldForNextYear);
    if (previous.sheetId !== state.sheetId) move = { base: state.syncBase };
    else if (move && state.syncBase !== move.base) move = null;
    // Books that were just loaded or cleared are not a change to them.
    if (isMoving || !hasRecords(previous) || !hasRecords(state)) {
      setNotice(null);
      return;
    }

    const old = hubOf(previous), now = hubOf(state);
    if (old === now) return;
    setChecked();
    const { hidden, notice } = getHubState();
    const isShown = ({ item }: Finding) => !hidden.includes(item.key);
    const problemsBefore = problemsIn(old.checks), problems = problemsIn(now.checks).filter(isShown);
    const added = findingsMissingFrom(problemsBefore, problems);
    const solved = findingsMissingFrom(problemsIn(now.checks), problemsBefore).filter(isShown).length;

    // Earlier news stays until it is dealt with, so that the next entry does not wipe it away.
    const newToNotice = new Set(findingsMissingFrom(notice?.findings ?? [], problems));
    const waiting = problems.filter(f => !newToNotice.has(f) && !added.includes(f));
    const findings = [...added, ...waiting];
    setNotice(findings.length ? { findings, isFromSheet: added.length ? fromSheet : notice?.isFromSheet ?? fromSheet } : null);
    if (fromSheet || added.length) return;
    const left = problems.length ? `${problems.length} left` : 'nothing left';
    showToast(solved ? `Predictive Hub: ${solved} solved, ${left}.` : 'Predictive Hub: checked, no new problems.');
  };

  subscribe((state, previous) => {
    if (hasSameRecords(state, previous) && state.sheetId === previous.sheetId) return;
    // Only a pull or a merge replaces the records and the sync base in one step.
    if (state.syncBase !== previous.syncBase) isFromSheet = true;
    if (isQueued) return;
    // One change can take several updates in a row: check once, after the last.
    isQueued = true;
    setTimeout(validate, 0);
  });
}
