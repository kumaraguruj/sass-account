import { isWriteBlocked } from '../config';
import { parseCsvText } from '../core/csv';
import type { ValueRange } from '../core/sheetRows';
import type { SheetRows } from '../core/types';
import { clearToken, getSession, isSignedIn } from '../store/sessionStore';

// Requests to Google Sheets: API v4 when signed in, the public CSV export
// otherwise. Nothing here knows about the app's records.

const apiUrl = (sheetId: string, path: string) => `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}${path}`;
const authHeader = () => ({ Authorization: `Bearer ${getSession().token}` });

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}

/** No answer arrived: no connection, or one too slow to use. A write may still have reached the sheet. */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super('No connection to Google', { cause });
    this.name = 'NetworkError';
  }
}

// Without a limit, a request on a dead mobile connection can hang for minutes
// and hold up every later pull and save.
const READ_TIMEOUT_MS = 30_000;
const WRITE_TIMEOUT_MS = 60_000;

/** Browsers name the same network failure differently, so it is told apart here, by where it happens. */
const orNetworkError = <T>(answer: Promise<T>): Promise<T> => answer.catch((err: unknown) => { throw new NetworkError(err); });
const send = (url: string, options: RequestInit, timeout = READ_TIMEOUT_MS): Promise<Response> =>
  orNetworkError(fetch(url, { ...options, signal: AbortSignal.timeout(timeout) }));

/** Ends the sign-in after a 401, unless it was renewed while the request ran. */
function endSession(usedToken: string): never {
  if (getSession().token === usedToken) clearToken();
  throw new HttpError(401, 'OAuth session expired. Please sign in again.');
}

async function apiGet<T>(sheetId: string, path: string, what: string): Promise<T> {
  const { token } = getSession();
  const res = await send(apiUrl(sheetId, path), { headers: authHeader() });
  if (res.status === 401) endSession(token);
  if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status} reading ${what}`);
  return await orNetworkError(res.json()) as T;
}

/** Reads several ranges in one request. A range with no values comes back as []. */
export async function readRanges(sheetId: string, ranges: string[]): Promise<SheetRows[]> {
  const query = ranges.map(r => `ranges=${encodeURIComponent(r)}`).join('&');
  const data = await apiGet<{ valueRanges?: { values?: SheetRows }[] }>(sheetId, `/values:batchGet?${query}`, 'the sheet');
  // Never mistake a missing range for an empty tab.
  if (data.valueRanges?.length !== ranges.length) throw new HttpError(502, 'HTTP 502 reading the sheet: incomplete answer');
  return data.valueRanges.map(r => r.values ?? []);
}

/** Reads one tab, signed in or not. */
export async function readTab(sheetId: string, tabName: string): Promise<SheetRows> {
  if (isSignedIn()) {
    const data = await apiGet<{ values?: SheetRows }>(sheetId, `/values/${encodeURIComponent(tabName)}`, tabName);
    return data.values ?? [];
  }
  const res = await send(
    `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tabName)}&_t=${Date.now()}`,
    { mode: 'cors' }
  );
  if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status} reading ${tabName}`);
  const text = await orNetworkError(res.text());
  if (text.trim().startsWith('<!DOCTYPE') || text.includes('accounts.google.com')) throw new Error('Sheet is private');
  return parseCsvText(text);
}

/** Every write goes through here, so the preview's block on the live sheet cannot be bypassed. */
async function apiPost(sheetId: string, path: string, body: unknown): Promise<Response> {
  if (isWriteBlocked(sheetId)) throw new Error('The preview cannot write to the live sheet');
  const { token } = getSession();
  const res = await send(apiUrl(sheetId, path), {
    method: 'POST',
    headers: { ...authHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }, WRITE_TIMEOUT_MS);
  if (res.status === 401) endSession(token);
  return res;
}

/** Writes every range in one request: all of them or none. */
export async function writeRanges(sheetId: string, data: ValueRange[]): Promise<void> {
  const res = await apiPost(sheetId, '/values:batchUpdate', { valueInputOption: 'USER_ENTERED', data });
  if (!res.ok) throw new HttpError(res.status, `Failed to write the sheet (HTTP ${res.status})`);
}

/** Appends rows as plain text (RAW), so a value such as "=SUM(...)" is stored, not run. */
export async function appendRows(sheetId: string, tabName: string, values: unknown[][]): Promise<void> {
  const range = encodeURIComponent(`'${tabName}'!A:H`);
  const res = await apiPost(sheetId, `/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { values });
  if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status} writing ${tabName}`);
}

/** Adds a tab with a frozen header row. Returns false if it already existed. */
export async function addTab(sheetId: string, title: string): Promise<boolean> {
  const res = await apiPost(sheetId, ':batchUpdate', {
    requests: [{ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } }]
  });
  if (res.ok) return true;
  const text = await res.text().catch(() => '');
  if (/already exists/i.test(text)) return false;
  throw new HttpError(res.status, `Couldn't create the ${title} tab (HTTP ${res.status})`);
}
