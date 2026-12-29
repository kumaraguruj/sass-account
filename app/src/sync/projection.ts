import { isWriteBlocked } from '../config';
import { nextYearLines, OWN_LIST_TAB, parseOwnList, parseProjection, PROJECTION_TAB, projectionRange, type Projection, type ProjectionRead } from '../core/projection';
import type { Entry, SheetRows } from '../core/types';
import { signIn } from '../google/auth';
import { addTab, HttpError, readRanges, writeRanges } from '../google/sheets';
import { currentSheetId } from '../store/appStore';
import { getProjection, setProjection } from '../store/projectionStore';
import { isSignedIn } from '../store/sessionStore';
import { confirmDialog, showToast } from '../store/uiStore';

// Reads and saves the projection's own tab. It is apart from the five synced
// tabs: it changes rarely, and nothing is merged. A save that would replace
// someone else's change asks first.

/** A tab's rows, or null when the sheet has no such tab. */
async function readTabIfAny(sheetId: string, name: string): Promise<SheetRows | null> {
  try {
    const [rows = []] = await readRanges(sheetId, [`'${name}'`]);
    return rows;
  } catch (err) {
    if (err instanceof HttpError && err.status === 400) return null;
    throw err;
  }
}

async function readProjection(sheetId: string): Promise<{ hasTab: boolean; read: ProjectionRead }> {
  const rows = await readTabIfAny(sheetId, PROJECTION_TAB);
  return { hasTab: rows !== null, read: parseProjection(rows ?? []) };
}

const projectionIn = (read: ProjectionRead): Projection | null => (read.kind === 'ok' ? read.projection : null);

/** Counts saves, so that a slow read from before one never replaces what it wrote. */
let saves = 0;

/** `startYear` tells whether the user's own list is for this year or the last. */
export async function loadProjection(startYear: number): Promise<void> {
  if (!isSignedIn() || getProjection().status === 'loading' || getProjection().isSaving) return;
  const sheetId = currentSheetId();
  const savesBefore = saves;
  setProjection({ status: 'loading' });
  try {
    const { read } = await readProjection(sheetId);
    const saved = projectionIn(read);
    const ownRows = saved?.lines.length ? null : await readTabIfAny(sheetId, OWN_LIST_TAB);
    if (currentSheetId() !== sheetId) return;
    if (getProjection().isSaving || saves !== savesBefore) return setProjection({ status: 'ready' });
    setProjection({ saved, ownList: ownRows && parseOwnList(ownRows, startYear), status: read.kind === 'unreadable' ? 'unreadable' : 'ready' });
  } catch (err) {
    console.warn('Projection not loaded:', err);
    if (currentSheetId() === sheetId) setProjection({ status: 'failed' });
  }
}

const isSame = (a: Projection | null, b: Projection | null) => JSON.stringify(a) === JSON.stringify(b);

/** Writes the projection. `base` is what the change was made from. Returns whether it was saved. */
export async function saveProjection(next: Projection, base: Projection | null): Promise<boolean> {
  const sheetId = currentSheetId();
  if (isWriteBlocked(sheetId)) {
    showToast('This preview never writes to the live sheet. Set the ID of a copy under Import / Export to try saving.', 6000);
    return false;
  }
  if (!isSignedIn()) {
    showToast('Sign in with Google first, then save again.');
    signIn(() => undefined);
    return false;
  }
  if (getProjection().isSaving) return false;
  saves++;
  setProjection({ isSaving: true });
  try {
    const { hasTab, read } = await readProjection(sheetId);
    if (read.kind === 'unreadable') {
      setProjection({ status: 'unreadable' });
      showToast(`The ${PROJECTION_TAB} tab was changed in Google Sheets, so nothing was saved over it.`, 6000);
      return false;
    }
    if (!isSame(projectionIn(read), base) && !isSame(projectionIn(read), next)) {
      const ok = await confirmDialog({
        title: 'Replace the newer projection?',
        message: 'Someone changed the projection on another device after you opened it. Saving puts yours in its place.',
        detail: `Theirs has ${projectionIn(read)?.lines.length ?? 0} expenses, yours has ${next.lines.length}`, action: 'Replace'
      });
      if (!ok) return false;
    }
    if (currentSheetId() !== sheetId) return false;
    if (!hasTab) await addTab(sheetId, PROJECTION_TAB);
    await writeRanges(sheetId, [projectionRange(next)]);
    if (currentSheetId() !== sheetId) return false;
    setProjection({ saved: next, status: 'ready' });
    return true;
  } catch (err) {
    console.error('saveProjection:', err);
    showToast(`Projection not saved: ${err instanceof Error ? err.message : 'something went wrong'}. Try again.`, 6000);
    return false;
  } finally {
    // Only on the sheet it belongs to: another sheet's state starts clean.
    if (currentSheetId() === sheetId) setProjection({ isSaving: false });
  }
}

/** Puts the closed year's list in the new sheet, with what was projected and paid. The amounts start blank. */
export async function carryProjection(fromId: string, toId: string, entries: Entry[], year: string): Promise<void> {
  const old = projectionIn((await readProjection(fromId)).read);
  if (!old?.lines.length) return;
  if (await readTabIfAny(toId, PROJECTION_TAB) === null) await addTab(toId, PROJECTION_TAB);
  await writeRanges(toId, [projectionRange({ year, lines: nextYearLines(old.lines, entries) })]);
}
