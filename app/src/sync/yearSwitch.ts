import { IS_PREVIEW, isWriteBlocked, LIVE_SHEET_ID } from '../config';
import { formatMoney, todayIso } from '../core/format';
import { isDatedFrom, isSetUpAsPlanned, marksRange, NO_MARKS, parseMarks, parseSheetId, planNewYear, yearOfLink, type NewYearPlan, type SheetCopy, type YearLink } from '../core/newYear';
import { TAB_NAMES } from '../core/sheetRows';
import type { SheetRows, SyncTab, Unsaved } from '../core/types';
import { HttpError, readRanges, writeRanges } from '../google/sheets';
import { currentSheetId, getState, hasUnsyncedChanges, update } from '../store/appStore';
import { getSession, isSignedIn } from '../store/sessionStore';
import { confirmDialog, showToast } from '../store/uiStore';
import { ACTIVITY_TAB, createActivityTab } from './activity';
import { carryProjection } from './projection';
import { isNothing, moveToSheet, push, unsavedFrom } from './engine';

// Closing a year and moving between the sheets of two years. What may be
// written, and to which sheet, is decided in core/newYear.ts.

const TABS = Object.keys(TAB_NAMES) as SyncTab[];

/** A reason to stop that the user can act on. */
class StopError extends Error {}

/** Reads a whole sheet in one request. `hasMarksTab` is false when it has no Activity Log yet. */
async function readCopy(id: string, name: string): Promise<{ copy: SheetCopy; hasMarksTab: boolean }> {
  const tabRanges = TABS.map(t => `'${TAB_NAMES[t]}'`);
  const toCopy = (ranges: SheetRows[], marks = NO_MARKS): SheetCopy =>
    ({ id, marks, tabs: Object.fromEntries(TABS.map((t, i) => [t, ranges[i] ?? []])) as Record<SyncTab, SheetRows> });
  const explain = (err: unknown): never => {
    if (!(err instanceof HttpError)) throw err;
    if (err.status === 400) throw new StopError(`${name} does not have the five tabs this app uses, so nothing was changed.`);
    if (err.status === 403 || err.status === 404) throw new StopError(`Google can't open ${name} with your account. Check the address, and that it is shared with you as an editor.`);
    throw err;
  };
  try {
    const ranges = await readRanges(id, [...tabRanges, `'${ACTIVITY_TAB}'!K1:M1`]);
    return { copy: toCopy(ranges, parseMarks(ranges[TABS.length]?.[0] ?? [])), hasMarksTab: true };
  } catch (err) {
    if (!(err instanceof HttpError) || err.status !== 400) return explain(err);
    return { copy: toCopy(await readRanges(id, tabRanges).catch(explain)), hasMarksTab: false };
  }
}

/** Saves this device's changes to the sheet it is on, or explains why that was not possible. */
async function saveFirst(): Promise<void> {
  if (!hasUnsyncedChanges()) return;
  if (isWriteBlocked(currentSheetId())) {
    throw new StopError('This device has changes that the preview cannot save to the live sheet. Clear them with Clear Local Cache first.');
  }
  const result = await push();
  if (result !== 'ok' || hasUnsyncedChanges()) throw new StopError('Some changes on this device are not saved yet. Wait until the status says Saved, then try again.');
}

type Ready = Exclude<NewYearPlan, { kind: 'refused' }>;

async function readAndPlan(targetId: string) {
  const current = await readCopy(currentSheetId(), 'the current sheet');
  const target = await readCopy(targetId, 'that sheet');
  const plan = planNewYear({ current: current.copy, target: target.copy, today: todayIso(), protectedIds: [LIVE_SHEET_ID], allowEarly: IS_PREVIEW });
  if (plan.kind === 'refused') throw new StopError(plan.reason);
  return { current, target, plan: plan satisfies Ready };
}

function carriedText({ carried, next }: Extract<Ready, { kind: 'setUp' }>): string {
  const some = (n: number, one: string, many = `${one}s`) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
  const parts = [...some(carried.cheques, 'open or new cheque'), ...some(carried.entries, 'early entry', 'early entries'), ...some(carried.books, 'early collection book')];
  return parts.length ? `It also takes ${parts.join(', ')} for ${next.label}. ` : '';
}

function confirmPlan(plan: Ready): Promise<boolean> {
  const money = (n: number) => formatMoney(n, getState().currency);
  const balances = `Bank ${money(plan.bank)} · Cash ${money(plan.cash)}`;
  return confirmDialog(plan.kind === 'setUp'
    ? {
      title: `Close ${plan.year.label} and start ${plan.next.label}?`,
      message: `The copy will be emptied and opened with these balances. ${carriedText(plan)}The ${plan.year.label} sheet keeps all its entries.`,
      detail: balances, action: `Start ${plan.next.label}`
    }
    : {
      title: `Update the opening balances of ${plan.next.label}?`,
      message: `${plan.year.label} now closes with different balances. Only the two opening balances change.`,
      detail: balances, action: 'Update'
    });
}

/**
 * Closes the current year into the copy at this address. If that sheet already
 * holds the next year, corrects its opening balances instead. Returns an
 * explanation when it stopped, otherwise null.
 */
export async function openNewYear(address: string): Promise<string | null> {
  try {
    const targetId = parseSheetId(address);
    if (!targetId) throw new StopError('Paste the address of the copy, from the top of its browser tab.');
    if (!isSignedIn()) throw new StopError('Sign in with Google first.');
    await saveFirst();
    const first = await readAndPlan(targetId);
    if (first.plan.kind === 'reopen' && !first.plan.ranges.length) {
      await markClosed(first.current, first.plan, targetId);
      showToast(`The opening balances of ${first.plan.next.label} already match.`);
      return null;
    }
    if (!await confirmPlan(first.plan)) return null;

    // Someone may have saved while the question was open: check it all again.
    const { current, target, plan } = await readAndPlan(targetId);
    if (JSON.stringify(plan) !== JSON.stringify(first.plan)) throw new StopError('A sheet changed in the meantime, so nothing was written. Please try again.');
    if (!target.hasMarksTab) await createActivityTab(targetId);
    const link: YearLink = { label: plan.next.label, sheetId: targetId };
    // One request, so the copy is either fully set up or untouched.
    await writeRanges(targetId, plan.kind === 'reopen' ? plan.ranges : [
      ...plan.ranges,
      marksRange(ACTIVITY_TAB, { own: targetId, next: null, previous: { label: plan.year.label, sheetId: current.copy.id } })
    ]);
    if (!isSetUpAsPlanned((await readCopy(targetId, 'the new sheet')).copy, plan)) {
      throw new StopError(`The ${plan.next.label} sheet does not read back as expected. Do not use it. The ${plan.year.label} sheet was not changed.`);
    }
    const isMarked = await markClosed(current, plan, targetId);
    if (plan.kind === 'reopen') {
      showToast(`Updated the opening balances of ${plan.next.label}.`);
      return null;
    }
    try {
      const closed = getState().entries.filter(e => !isDatedFrom(e.date, plan.next.start));
      await carryProjection(current.copy.id, targetId, closed, plan.next.label);
    } catch (err) {
      // The new year is open. Its projection can still be started from the copied one.
      console.warn('Projection not carried over:', err);
    }
    const stopped = await switchYear(link);
    if (!stopped) showToast(`${plan.next.label} is ready.${isMarked ? ' Your other devices will be asked to switch.' : ''}`, 6000);
    return stopped;
  } catch (err) {
    return explainStop(err);
  }
}

function explainStop(err: unknown): string {
  if (!(err instanceof StopError)) console.error('year switch:', err);
  const message = err instanceof Error && err.message ? err.message : 'Something went wrong';
  return err instanceof StopError ? message : `${message}. Try again: repeating this step is safe.`;
}

/** Tells other devices, through the closed sheet, where the next year is. The preview cannot do this on the live sheet. */
async function markClosed(current: { copy: SheetCopy; hasMarksTab: boolean }, plan: Ready, targetId: string): Promise<boolean> {
  const { id, marks } = current.copy;
  if (isWriteBlocked(id)) return false;
  if (marks.next?.sheetId === targetId) return true;
  if (!current.hasMarksTab) await createActivityTab(id);
  await writeRanges(id, [marksRange(ACTIVITY_TAB, { ...marks, own: id, next: { label: plan.next.label, sheetId: targetId } })]);
  return true;
}

const without = <T extends { id: string }>(list: T[], taken: T[]): T[] => {
  const ids = new Set(taken.map(t => t.id));
  return list.filter(x => !ids.has(x.id));
};

/** Moves this device to the sheet of the next or the previous year. Returns an explanation when it stopped, otherwise null. */
export async function switchYear(link: YearLink): Promise<string | null> {
  let held: Unsaved | undefined;
  try {
    const { start } = yearOfLink(link);
    const isForward = getSession().years.previous?.sheetId !== link.sheetId;
    if (hasUnsyncedChanges() && isForward) {
      held = unsavedFrom(start);
      const s = getState();
      // In one step with the removal, so that closing the tab now loses nothing.
      if (!isNothing(held)) {
        update({
          entries: without(s.entries, held.entries), cheques: without(s.cheques, held.cheques),
          bookCollections: without(s.bookCollections, held.bookCollections), heldForNextYear: held
        });
      }
    }
    const rest = unsavedFrom();
    if (hasUnsyncedChanges() && isNothing(rest) && !Object.values(rest.deleted).some(keys => keys.length)) {
      update({ hasDirtyLocalChanges: false, hasDirtyBookCollections: false });
    }
    await saveFirst();
    await moveToSheet(link.sheetId, held);
    return null;
  } catch (err) {
    if (held && getState().heldForNextYear) {
      const s = getState();
      update({
        entries: [...s.entries, ...held.entries], cheques: [...s.cheques, ...held.cheques], bookCollections: [...s.bookCollections, ...held.bookCollections],
        heldForNextYear: undefined, hasDirtyLocalChanges: true
      });
    }
    return explainStop(err);
  }
}
