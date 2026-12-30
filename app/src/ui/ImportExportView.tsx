import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { DEFAULT_CLIENT_ID, LIVE_SHEET_ID } from '../config';
import { parseCsvText } from '../core/csv';
import { toNum } from '../core/format';
import { signOut } from '../google/auth';
import { clearLocalCache, importCsvRows, restoreBackup, type ColumnMap, type ImportTarget } from '../store/actions';
import { currentSheetId, getState, hasUnsyncedChanges, update, useAppState } from '../store/appStore';
import { isSignedIn, useSession } from '../store/sessionStore';
import { showToast } from '../store/uiStore';
import { getLayout, moveToSheet, pull, push, signInAndPull, unsavedFrom } from '../sync/engine';
import { downloadBookPdf, downloadPdf } from './downloadPdf';
import { booksYear, exportAllLedgersCsv, exportBackupCsv, exportBookCsv, exportChequesCsv, exportCollectionsCsv } from './exports';
import { FILTER } from './shared';
import { YearEndCard } from './YearEndCard';

const MAP_FIELDS: [keyof ColumnMap, string, string][] = [
  ['date', 'mapDate', 'Date Column'],
  ['particular', 'mapParticular', 'Particular / Payee Column'],
  ['inward', 'mapInward', 'Receipt / Amount Column'],
  ['outward', 'mapOutward', 'Payment / Ref # Column']
];
const UNMAPPED: ColumnMap = { date: -1, particular: -1, inward: -1, outward: -1 };

/** Guesses each column from its header. The last match wins. */
function guessColumns(headers: string[]): ColumnMap {
  const last = (...words: string[]) => headers.findLastIndex(h => words.some(w => h.toLowerCase().includes(w)));
  return {
    date: last('date'),
    particular: last('partic', 'payee', 'desc'),
    inward: last('inw', 'receip', 'amount'),
    outward: last('outw', 'pay', 'ref', 'cheque')
  };
}

async function readCsvFile(file: File | undefined): Promise<string[][] | null> {
  return file ? parseCsvText(await file.text()) : null;
}

async function restore(e: ChangeEvent<HTMLInputElement>): Promise<void> {
  const input = e.target;
  const rows = await readCsvFile(input.files?.[0]);
  input.value = ''; // so that the same file can be picked again
  if (rows) restoreBackup(rows);
}

function saveOpeningBalances(e: FormEvent<HTMLFormElement>): void {
  e.preventDefault();
  const data = new FormData(e.currentTarget);
  update({ openingBank: toNum(data.get('openingBank')), openingCash: toNum(data.get('openingCash')), hasDirtyLocalChanges: true });
  showToast('Opening balances updated.');
}

function diagnostics(): string {
  const { sheetId, entries, cheques, bookCollections, openingBank, openingCash } = getState();
  const { bankDataStartRow, cashDataStartRow, chequeDataStartRow } = getLayout();
  return JSON.stringify({
    sheetId, oauthConnected: isSignedIn(), entriesCount: entries.length, chequesCount: cheques.length,
    bookCollectionsCount: bookCollections.length, openingBank, openingCash,
    dataStartRows: { bankDataStartRow, cashDataStartRow, chequeDataStartRow }
  }, null, 2);
}

export function ImportExportView() {
  const state = useAppState(s => s);
  const connected = useSession(s => isSignedIn(s));
  const sheetIdRef = useRef<HTMLInputElement>(null);
  const clientIdRef = useRef<HTMLInputElement>(null);
  const [showsDiagnostics, setShowsDiagnostics] = useState(false);
  const [target, setTarget] = useState<ImportTarget>('Bank');
  const [csv, setCsv] = useState<{ headers: string[]; rows: string[][] } | null>(null);
  const [map, setMap] = useState(UNMAPPED);
  const [isClearArmed, setClearArmed] = useState(false);

  const saveIds = () => {
    const sheetId = sheetIdRef.current?.value.trim() || LIVE_SHEET_ID;
    update({ oauthClientId: clientIdRef.current?.value.trim() || DEFAULT_CLIENT_ID });
    if (sheetId !== currentSheetId()) void moveToSheet(sheetId, hasUnsyncedChanges() ? unsavedFrom() : undefined);
    showToast('Spreadsheet ID and OAuth Client ID saved.');
  };

  const loadCsv = async (e: ChangeEvent<HTMLInputElement>) => {
    const parsed = await readCsvFile(e.target.files?.[0]);
    if (!parsed) return;
    const [headers, ...rows] = parsed;
    if (!headers || !rows.length) {
      showToast('CSV appears empty.');
      return;
    }
    setCsv({ headers, rows });
    setMap(guessColumns(headers));
    showToast(`Loaded ${rows.length} CSV rows.`);
  };

  // A second click confirms, instead of a dialog that some browsers block.
  const clearCache = () => {
    setClearArmed(!isClearArmed);
    if (isClearArmed) clearLocalCache();
    else setTimeout(() => setClearArmed(false), 4000);
  };

  return (
    <section id="view-import-export" className={`app-view space-y-5 sm:space-y-6${state.activeView === 'import-export' ? ' is-active' : ''}`}>
      <div className="bg-white rounded-2xl border border-stone-200/80 shadow-soft p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">Google Sheets API v4 (OAuth 2.0) Two-Way Sync</h2>
            <p className="text-xs sm:text-sm text-slate-500">Reads Bank Book, Cash Book, Cheques Issued, Street Collection &amp; Special Book Collection · Two-way writes &amp; 5-second auto-pull when signed in</p>
          </div>
          <span id="oauthConnectionState" className={`self-start sm:self-auto px-3 py-1 rounded-full text-xs font-semibold shrink-0 ${connected ? 'bg-emerald-100 text-emerald-800' : 'bg-stone-100 text-slate-700'}`}>{connected ? 'Connected (Two-Way Write Enabled)' : 'Disconnected (Public Read Only)'}</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
          <div>
            <label htmlFor="sheetIdInput" className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Target Spreadsheet ID</label>
            <input key={`sheet-${state.sheetId}`} ref={sheetIdRef} defaultValue={state.sheetId} id="sheetIdInput" type="text" className={`${FILTER} font-mono`} />
          </div>
          <div>
            <label htmlFor="oauthClientIdInput" className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Google OAuth 2.0 Web Client ID</label>
            <input key={`client-${state.oauthClientId}`} ref={clientIdRef} defaultValue={state.oauthClientId} id="oauthClientIdInput" type="text" className={`${FILTER} font-mono`} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
          <button id="btnGoogleSignIn" onClick={signInAndPull} type="button" className="min-h-[40px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-semibold shadow-sm transition cursor-pointer">Sign in with Google</button>
          {connected && <button id="btnGoogleSignOut" onClick={signOut} type="button" className="min-h-[40px] px-3.5 py-2 rounded-xl border border-stone-200 hover:bg-stone-50 text-slate-700 text-xs sm:text-sm font-semibold transition cursor-pointer">Sign Out</button>}
          <button id="btnSyncNowPanel" onClick={() => void pull()} type="button" className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-semibold shadow-sm transition cursor-pointer">Sync Now</button>
          <button id="btnPushNow" onClick={() => void push()} type="button" className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold shadow-sm transition cursor-pointer">Push Now</button>
          <button id="btnSaveOauthConfig" onClick={saveIds} type="button" className="min-h-[40px] px-3.5 py-2 rounded-xl border border-stone-200 hover:bg-stone-50 text-slate-700 text-xs sm:text-sm font-medium transition cursor-pointer">Save IDs</button>
          <button id="btnTestSync" onClick={() => setShowsDiagnostics(!showsDiagnostics)} type="button" className="min-h-[40px] px-3.5 py-2 rounded-xl border border-stone-200 hover:bg-stone-50 text-slate-700 text-xs sm:text-sm font-medium transition cursor-pointer">Diagnostic Info</button>
        </div>
        {showsDiagnostics && <pre id="syncDebugOutput" className="p-4 rounded-xl bg-slate-950 text-emerald-300 text-xs overflow-x-auto">{diagnostics()}</pre>}
      </div>
      <YearEndCard state={state} />
      <div className="bg-white rounded-2xl border border-stone-200/80 shadow-soft p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900">Opening Balances ({booksYear(state)})</h2>
          <p className="text-xs sm:text-sm text-slate-500">Set opening balances used for running balance calculations across BankBook and CashBook</p>
        </div>
        <form id="openingBalancesForm" onSubmit={saveOpeningBalances} className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 items-end">
          <div>
            <label htmlFor="openingBankInput" className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Opening Bank Balance</label>
            <input key={`bank-${state.openingBank}`} name="openingBank" defaultValue={toNum(state.openingBank)} id="openingBankInput" type="number" step="0.01" min="0" className={`${FILTER} tabular-nums`} />
          </div>
          <div>
            <label htmlFor="openingCashInput" className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Opening Cash Balance</label>
            <input key={`cash-${state.openingCash}`} name="openingCash" defaultValue={toNum(state.openingCash)} id="openingCashInput" type="number" step="0.01" min="0" className={`${FILTER} tabular-nums`} />
          </div>
          <div>
            <button type="submit" className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-semibold shadow-sm transition cursor-pointer">Save Opening Balances</button>
          </div>
        </form>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
        <div className="bg-white rounded-2xl border border-stone-200/80 shadow-soft p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">Import CSV</h2>
            <p className="text-xs sm:text-sm text-slate-500">Upload a CSV export and map columns into BankBook, CashBook, or Cheques &amp; NEFT Register</p>
          </div>
          <div>
            <label htmlFor="csvTargetBook" className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Target Module</label>
            <select id="csvTargetBook" value={target} onChange={e => setTarget(e.target.value as ImportTarget)} className={FILTER}>
              <option value="Bank">BankBook</option>
              <option value="Cash">CashBook</option>
              <option value="Cheques">Cheques &amp; NEFT Register</option>
            </select>
          </div>
          <div>
            <label htmlFor="csvFileInput" className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Choose CSV File</label>
            <input id="csvFileInput" onChange={e => void loadCsv(e)} type="file" accept=".csv,text/csv" className="block w-full text-sm text-slate-600 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs sm:file:text-sm file:font-semibold file:bg-teal-700 file:text-white hover:file:bg-teal-800 cursor-pointer" />
          </div>
          {csv && (
            <div id="csvMappingBox" className="space-y-3 pt-3 border-t border-stone-200/80">
              <p className="text-xs font-semibold text-slate-900">Map CSV Columns</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                {MAP_FIELDS.map(([key, id, label]) => (
                  <div key={key}>
                    <label htmlFor={id} className="block text-slate-600 mb-1">{label}</label>
                    <select id={id} className="min-h-[38px] w-full px-2.5 py-1.5 rounded-xl border border-stone-200 bg-white" value={map[key]} onChange={e => setMap({ ...map, [key]: Number(e.target.value) })}>
                      <option value={-1}>— None —</option>
                      {csv.headers.map((h, i) => <option key={i} value={i}>{h || `Col ${i + 1}`}</option>)}
                    </select>
                  </div>
                ))}
              </div>
              <button id="btnConfirmImport" onClick={() => importCsvRows(target, csv.rows, map)} type="button" className="w-full sm:w-auto min-h-[40px] px-5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-semibold shadow-sm transition cursor-pointer">Import Rows</button>
            </div>
          )}
        </div>
        <div className="bg-white rounded-2xl border border-stone-200/80 shadow-soft p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">Export &amp; Full CSV Backup / Restore</h2>
            <p className="text-xs sm:text-sm text-slate-500">Download individual module CSVs, backup/restore a complete CSV snapshot, or clear local cache</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
            <button id="btnExportBankCsvPanel" onClick={() => exportBookCsv('Bank')} type="button" className="min-h-[42px] px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-semibold text-left shadow-sm transition cursor-pointer">Export BankBook CSV</button>
            <button id="btnExportCashCsvPanel" onClick={() => exportBookCsv('Cash')} type="button" className="min-h-[42px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold text-left shadow-sm transition cursor-pointer">Export CashBook CSV</button>
            <button id="btnExportChequesCsvPanel" onClick={exportChequesCsv} type="button" className="min-h-[42px] px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-semibold text-left shadow-sm transition cursor-pointer">Export Cheques &amp; NEFT CSV</button>
            <button id="btnExportBookColCsvPanel" onClick={exportCollectionsCsv} type="button" className="min-h-[42px] px-4 py-2.5 rounded-xl bg-cyan-700 hover:bg-cyan-800 text-white text-xs sm:text-sm font-semibold text-left shadow-sm transition cursor-pointer">Export Book Collection CSV</button>
            <button id="btnExportAllCsv" onClick={exportAllLedgersCsv} type="button" className="min-h-[42px] px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-semibold text-left transition cursor-pointer">Export All Ledgers CSV</button>
            <button id="btnDownloadPdfPanel" onClick={() => void downloadPdf()} type="button" className="min-h-[42px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#0f3d3a] to-teal-700 hover:from-[#114a46] hover:to-teal-800 text-white text-xs sm:text-sm font-semibold text-left shadow-sm transition cursor-pointer">Download On-Date PDF Summary</button>
            <button id="btnDownloadBankPdfPanel" onClick={() => void downloadBookPdf('Bank')} type="button" className="min-h-[42px] px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-semibold text-left transition cursor-pointer">Download BankBook PDF</button>
            <button id="btnDownloadCashPdfPanel" onClick={() => void downloadBookPdf('Cash')} type="button" className="min-h-[42px] px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-semibold text-left transition cursor-pointer">Download CashBook PDF</button>
            <button id="btnBackupFullCsv" onClick={exportBackupCsv} type="button" className="min-h-[42px] px-4 py-2.5 rounded-xl border border-teal-200 bg-teal-50/70 hover:bg-teal-100/70 text-teal-900 text-xs sm:text-sm font-semibold text-left transition cursor-pointer">Backup Full CSV</button>
            <label htmlFor="csvBackupRestoreInput" className="min-h-[42px] px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-semibold text-left transition cursor-pointer flex items-center">
              Restore CSV Backup
              <input id="csvBackupRestoreInput" onChange={e => void restore(e)} type="file" accept=".csv,text/csv" className="hidden" />
            </label>
          </div>
          <div className="pt-3 border-t border-slate-100">
            <button id="btnClearAll" onClick={clearCache} type="button" className="w-full sm:w-auto min-h-[40px] px-4 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs sm:text-sm font-semibold transition cursor-pointer">{isClearArmed ? 'Click again to confirm Clear Cache' : 'Clear Local Cache'}</button>
          </div>
        </div>
      </div>
    </section>
  );
}
