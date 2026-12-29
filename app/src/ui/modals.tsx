import { useEffect, useRef, useState, type ComponentProps, type FormEvent, type ReactNode, type RefObject } from 'react';
import { normalizeDateStr, plural, toNum, todayIso } from '../core/format';
import type { ChequeDraft, EntryDraft } from '../core/hub';
import { asStream, getAllCategories, SPECIAL, STREET } from '../core/records';
import type { Book, BookCollection, Cheque, Entry, InstrumentType, Stream } from '../core/types';
import { recordContra, saveCheque, saveCollection, saveEntry, type ContraDirection } from '../store/actions';
import { currentSheetId, hasUnsyncedChanges, useAppState } from '../store/appStore';
import { isSignedIn, useSession } from '../store/sessionStore';
import { answerConfirm, closeModal, showToast, useUi, type ConfirmRequest } from '../store/uiStore';
import { getDeviceName, setDeviceName, useActivity } from '../sync/activity';
import { saveNow } from '../sync/engine';
import { useSyncStatus } from '../sync/status';
import { FIELD, useMoney } from './shared';
import { ValidationNotice } from './ValidationNotice';

// Form inputs keep their own values and are read on submit. Each form mounts
// when its window opens, so its starting values come from `defaultValue`.

// ---- Form parts ------------------------------------------------------------

function Field({ id, label, labelId, type = 'text', inputRef, children, ...props }: { id: string; label: string; labelId?: string; inputRef?: RefObject<HTMLInputElement | null>; children?: ReactNode } & ComponentProps<'input'>) {
  return (
    <div>
      <label id={labelId} htmlFor={id} className="block text-xs font-semibold text-slate-600 mb-1">{label}</label>
      <input ref={inputRef} id={id} name={id} type={type} className={FIELD} {...props} />
      {children}
    </div>
  );
}

function SelectField({ id, label, options, ...props }: { id: string; label: string; options: [value: string, label: string][] } & ComponentProps<'select'>) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold text-slate-600 mb-1">{label}</label>
      <select id={id} name={id} className={FIELD} {...props}>
        {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </div>
  );
}

const Pair = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{children}</div>;

/** Two buttons of which one is on. */
function Toggle<T extends string>({ label, group, options, value, onPick }: { label: string; group: string; options: [T, string][]; value: T; onPick: (v: T) => void }) {
  return (
    <div>
      <span className="block text-xs font-semibold text-slate-600 mb-1.5">{label}</span>
      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-stone-100 border border-stone-200/80" role="group" aria-label={group}>
        {options.map(([v, text]) => (
          <button key={v} type="button" aria-pressed={v === value} className={`min-h-[38px] rounded-lg text-xs sm:text-sm transition cursor-pointer ${v === value ? 'font-semibold bg-teal-700 text-white shadow-sm' : 'font-medium text-slate-600 hover:text-slate-900 hover:bg-white'}`} onClick={() => onPick(v)}>{text}</button>
        ))}
      </div>
    </div>
  );
}

/** Reads a submitted form by field id, trimmed. */
function readForm(e: FormEvent<HTMLFormElement>): (id: string) => string {
  e.preventDefault();
  const data = new FormData(e.currentTarget);
  return id => String(data.get(id) ?? '').trim();
}

function clearFields(form: HTMLFormElement, ids: string[]): void {
  for (const id of ids) {
    const field = form.elements.namedItem(id);
    if (field instanceof HTMLInputElement) field.value = '';
  }
}

function FormModal({ id, title, titleId, width, closeId, cancelId, cancelLabel, submitId, submitLabel, formId, onSubmit, children }: {
  id: string; title: string; titleId?: string; width: string; closeId: string; cancelId: string; cancelLabel: string;
  submitId?: string; submitLabel: string; formId: string; onSubmit: (e: FormEvent<HTMLFormElement>) => void; children: ReactNode;
}) {
  return (
    <div id={id} className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto">
      <div className={`bg-white rounded-t-3xl sm:rounded-2xl border border-stone-200/80 shadow-2xl w-full ${width} p-5 sm:p-6 space-y-4 max-h-[92vh] overflow-y-auto`}>
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 id={titleId} className="text-lg font-bold text-slate-900">{title}</h3>
          <button id={closeId} type="button" aria-label="Close modal" className="w-9 h-9 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 text-2xl leading-none cursor-pointer transition" onClick={closeModal}>×</button>
        </div>
        <ValidationNotice inForm />
        <form id={formId} className="space-y-3.5" onSubmit={onSubmit}>
          {children}
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button id={cancelId} type="button" className="min-h-[42px] px-4 py-2 rounded-xl border border-stone-200 text-sm font-medium text-slate-700 hover:bg-stone-50 cursor-pointer transition" onClick={closeModal}>{cancelLabel}</button>
            <button id={submitId} type="submit" className="min-h-[42px] px-5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold shadow-sm cursor-pointer transition">{submitLabel}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

const SuggestionNote = () => (
  <p id="suggestionNote" className="rounded-xl bg-teal-50 border border-teal-200/80 px-3.5 py-2.5 text-xs sm:text-sm text-teal-950">Filled in for you. Check it against your records before you save.</p>
);

const MONEY_INPUT = { type: 'number', step: '0.01', min: '0.01', required: true } as const;

// ---- Ledger entry ----------------------------------------------------------

function EntryModal({ entry, book, draft }: { entry: Entry | null; book: Book; draft?: EntryDraft }) {
  const start: EntryDraft = { ...entry, ...draft };
  const state = useAppState(s => s);
  const amountRef = useRef<HTMLInputElement>(null);
  useEffect(() => { amountRef.current?.focus(); }, []);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    const get = readForm(e);
    saveEntry(entry?.id ?? null, {
      book: get('entryBook') === 'Cash' ? 'Cash' : 'Bank',
      type: get('entryType') === 'INWARD' ? 'INWARD' : 'OUTWARD',
      date: normalizeDateStr(get('entryDate')) || todayIso(),
      amount: toNum(get('entryAmount')),
      particular: get('entryParticular'),
      category: get('entryCategory'),
      reference: get('entryRef')
    });
    if (entry || draft) {
      closeModal();
      return;
    }
    // Stay open for the next entry of the same book, type and date.
    clearFields(e.currentTarget, ['entryAmount', 'entryParticular', 'entryCategory', 'entryRef']);
    amountRef.current?.focus();
  };

  return (
    <FormModal id="entryModal" titleId="entryModalTitle" title={entry ? 'Edit Ledger Entry' : 'Add Ledger Entry'} width="max-w-lg" formId="entryForm" closeId="btnCloseEntryModal" cancelId="btnCancelEntryModal" cancelLabel="Close" submitLabel="Save Entry" onSubmit={submit}>
      {draft && <SuggestionNote />}
      <Pair>
        <SelectField id="entryBook" label="Ledger Book" options={[['Bank', 'BankBook'], ['Cash', 'CashBook']]} defaultValue={(start.book ?? book) === 'Cash' ? 'Cash' : 'Bank'} />
        <SelectField id="entryType" label="Transaction Type" options={[['INWARD', 'Receipt / Inward (+)'], ['OUTWARD', 'Payment / Outward (-)']]} defaultValue={start.type ?? 'OUTWARD'} />
      </Pair>
      <Pair>
        <Field id="entryDate" label="Date" type="date" required defaultValue={normalizeDateStr(start.date) || todayIso()} />
        <Field id="entryAmount" label="Amount" {...MONEY_INPUT} inputRef={amountRef} defaultValue={toNum(start.amount) || ''} />
      </Pair>
      <Field id="entryParticular" label="Particular" required placeholder="e.g., Annadhanam Seva / NEFT Vendor Payment" defaultValue={start.particular} />
      <Pair>
        <Field id="entryCategory" label="Category" list="categoryOptions" placeholder="e.g., Seva, NEFT, Expenses" defaultValue={start.category}>
          <datalist id="categoryOptions">{getAllCategories(state).map(c => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field id="entryRef" label="Voucher / Reference" placeholder="Voucher / NEFT UTR / Ref #" defaultValue={start.reference} />
      </Pair>
    </FormModal>
  );
}

// ---- Contra transfer -------------------------------------------------------

function ContraModal() {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    const get = readForm(e);
    recordContra(get('contraDirection') as ContraDirection, normalizeDateStr(get('contraDate')) || todayIso(), toNum(get('contraAmount')), get('contraRef'));
    closeModal();
  };
  return (
    <FormModal id="contraModal" title="Record Contra Transfer" width="max-w-md" formId="contraForm" closeId="btnCloseContraModal" cancelId="btnCancelContraModal" cancelLabel="Cancel" submitLabel="Record Transfer" onSubmit={submit}>
      <SelectField id="contraDirection" label="Transfer Direction" options={[['BANK_TO_CASH', 'Bank to Cash (Withdrawal)'], ['CASH_TO_BANK', 'Cash to Bank (Deposit)']]} />
      <Pair>
        <Field id="contraDate" label="Date" type="date" required defaultValue={todayIso()} />
        <Field id="contraAmount" label="Amount" {...MONEY_INPUT} />
      </Pair>
      <Field id="contraRef" label="Reference / Note" placeholder="Cheque / Slip / Contra note" />
    </FormModal>
  );
}

// ---- Cheque / NEFT ---------------------------------------------------------

function ChequeModal({ record, draft }: { record: Cheque | null; draft?: ChequeDraft }) {
  const start: ChequeDraft = { ...record, ...draft };
  const [type, setType] = useState<InstrumentType>(start.type === 'NEFT' ? 'NEFT' : 'Cheque');
  const isNeft = type === 'NEFT';
  const submit = (e: FormEvent<HTMLFormElement>) => {
    const get = readForm(e);
    saveCheque(record?.id ?? null, {
      type,
      issuedDate: normalizeDateStr(get('chequeDate')) || todayIso(),
      chequeNumber: get('chequeNo'),
      payee: get('chequePayee'),
      amount: toNum(get('chequeAmount')),
      purpose: get('chequePurpose'),
      status: get('chequeStatus') === 'Cleared' ? 'Cleared' : 'Pending',
      clearedDate: normalizeDateStr(get('chequeClearedDate'))
    });
    closeModal();
  };
  return (
    <FormModal id="chequeModal" titleId="chequeModalTitle" title={record ? 'Edit Cheque / NEFT' : 'Issue Cheque / NEFT'} width="max-w-lg" formId="chequeForm" closeId="btnCloseChequeModal" cancelId="btnCancelChequeModal" cancelLabel="Cancel" submitLabel="Save Record" onSubmit={submit}>
      {draft && <SuggestionNote />}
      <Toggle<InstrumentType> label="Transaction Type" group="Transaction Type" options={[['Cheque', 'Cheque'], ['NEFT', 'NEFT Transfer']]} value={type} onPick={setType} />
      <Pair>
        <Field id="chequeDate" labelId="chequeDateLabel" label={isNeft ? 'Transfer Date' : 'Issue Date'} type="date" required defaultValue={normalizeDateStr(start.issuedDate) || todayIso()} />
        <Field id="chequeNo" labelId="chequeNoLabel" label={isNeft ? 'NEFT / UTR Ref #' : 'Cheque Number'} required placeholder={isNeft ? 'e.g., NEFT UTR / Ref #' : 'e.g., 649580'} defaultValue={start.chequeNumber} />
      </Pair>
      <Pair>
        <Field id="chequePayee" label="Payee / Beneficiary Name" required placeholder="Payee or beneficiary name" defaultValue={start.payee} />
        <Field id="chequeAmount" label="Amount" {...MONEY_INPUT} defaultValue={toNum(start.amount) || ''} />
      </Pair>
      <Field id="chequePurpose" label="Remarks / Purpose" placeholder="e.g., Pandal, Flowers, Vendor NEFT" defaultValue={start.purpose} />
      <Pair>
        <SelectField id="chequeStatus" label="Status" options={[['Pending', 'Pending'], ['Cleared', 'Cleared']]} defaultValue={start.status ?? 'Pending'} />
        <Field id="chequeClearedDate" label="Cleared Date" type="date" defaultValue={normalizeDateStr(start.clearedDate)} />
      </Pair>
    </FormModal>
  );
}

// ---- Book collection -------------------------------------------------------

/** Adds a book, or edits one of `records`, which holds every book of a group on the dashboard. */
function CollectionModal({ records }: { records: BookCollection[] }) {
  const saved = useAppState(s => s.bookCollections);
  const [id, setId] = useState(records[0]?.id ?? null);
  const latest = records.map(r => saved.find(b => b.id === r.id) ?? r);
  const record = latest.find(r => r.id === id) ?? null;
  // A new form for each book, so that it starts with that book's values.
  return <CollectionForm key={id} record={record} group={latest} onSwitch={setId} members={saved.map(b => b.responsible)} />;
}

function CollectionForm({ record, group, onSwitch, members }: { record: BookCollection | null; group: BookCollection[]; onSwitch: (id: string) => void; members: string[] }) {
  const money = useMoney();
  const [stream, setStream] = useState<Stream>(asStream(record?.stream));
  const isGroup = group.length > 1;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    const get = readForm(e);
    saveCollection(record?.id ?? null, {
      stream,
      bookLabel: get('bookColLabel'),
      date: normalizeDateStr(get('bookColDate')),
      responsible: get('bookColResponsible'),
      amount: toNum(get('bookColAmount')),
      remarks: get('bookColRemarks'),
      streetNames: get('bookColStreetNames')
    });
    if (!record) {
      clearFields(e.currentTarget, ['bookColLabel', 'bookColAmount', 'bookColRemarks', 'bookColStreetNames']);
      document.getElementById('bookColLabel')?.focus();
    } else if (!isGroup) {
      closeModal();
    }
  };
  return (
    <FormModal id="bookCollectionModal" titleId="bookColModalTitle" title={record ? 'Update Book Collection' : 'Add Book Collection'} width="max-w-md" formId="bookColForm" closeId="btnCloseBookColModal" cancelId="btnCancelBookColModal" cancelLabel="Close" submitId="btnSubmitBookCol" submitLabel={record ? 'Update Book' : 'Save Book'} onSubmit={submit}>
      {isGroup && (
        <div id="bookColSwitcherWrap" className="rounded-xl bg-teal-50/70 border border-teal-200/70 p-3">
          <label htmlFor="bookColSwitcher" className="block text-xs font-semibold text-teal-900 mb-1">Select Book to Update</label>
          <select id="bookColSwitcher" className="min-h-[38px] w-full px-3 py-1.5 rounded-lg border border-teal-200 bg-white text-xs sm:text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-600" value={record?.id} onChange={e => onSwitch(e.target.value)}>
            {group.map(b => <option key={b.id} value={b.id}>{b.bookLabel} — {b.responsible || 'Unassigned'} ({money(b.amount)})</option>)}
          </select>
        </div>
      )}
      <Toggle<Stream> label="Book Type" group="Book Collection Type" options={[[STREET, STREET], [SPECIAL, 'Special Book']]} value={stream} onPick={setStream} />
      <Pair>
        <Field id="bookColLabel" label="Book Number" required placeholder="e.g., Book #1 or 12" defaultValue={record?.bookLabel} />
        <Field id="bookColDate" label="Date" type="date" defaultValue={normalizeDateStr(record?.date)} />
      </Pair>
      <Pair>
        <Field id="bookColResponsible" label="Responsible" list="responsibleOptions" placeholder="e.g., Ramesh / Committee Member" defaultValue={record?.responsible}>
          <datalist id="responsibleOptions">{Array.from(new Set(members.filter(Boolean))).sort().map(m => <option key={m} value={m} />)}</datalist>
        </Field>
        <Field id="bookColAmount" label="Total Amount" {...MONEY_INPUT} min="0" placeholder="0" defaultValue={record ? toNum(record.amount) : ''} />
      </Pair>
      <Pair>
        <Field id="bookColRemarks" label="Remarks" placeholder="Optional remarks" defaultValue={record?.remarks} />
        <Field id="bookColStreetNames" label="Street Names" placeholder="e.g., Komaleeswaranpet St" defaultValue={record?.streetNames} />
      </Pair>
    </FormModal>
  );
}

// ---- Confirmation ----------------------------------------------------------

/** Moves focus into a window when it opens and back to where it was when it closes. */
function useFocusOnOpen(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const before = document.activeElement;
    ref.current?.focus();
    return () => { if (before instanceof HTMLElement && before.isConnected) before.focus(); };
  }, [ref]);
}

function useEscape(onEscape: () => void, isActive = true): void {
  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onEscape();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onEscape, isActive]);
}

const cancelConfirm = () => answerConfirm(false);

function ConfirmModal({ request }: { request: ConfirmRequest }) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  useFocusOnOpen(cancelRef);
  useEscape(cancelConfirm);
  return (
    <div id="confirmModal" className="fixed inset-0 z-[60] bg-slate-950/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={e => { if (e.target === e.currentTarget) cancelConfirm(); }}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirmTitle"
        aria-describedby="confirmMessage"
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-stone-200/80 shadow-2xl w-full max-w-sm p-5 sm:p-6 space-y-4"
        onKeyDown={e => {
          // Keep Tab between the two buttons.
          if (e.key !== 'Tab') return;
          e.preventDefault();
          (document.activeElement === cancelRef.current ? okRef : cancelRef).current?.focus();
        }}
      >
        <div className="flex items-start gap-3">
          <span className={`shrink-0 w-10 h-10 rounded-full ${request.action ? 'bg-teal-50 text-teal-700' : 'bg-rose-50 text-rose-600'} flex items-center justify-center`}>
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d={request.action ? 'M9 12l2 2 4-4M21 12a9 9 0 11-18 0 9 9 0 0118 0z' : 'M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3M4 7h16'} />
            </svg>
          </span>
          <div className="min-w-0">
            <h3 id="confirmTitle" className="text-base font-bold text-slate-900">{request.title}</h3>
            <p id="confirmMessage" className="mt-1 text-sm text-slate-600 break-words">{request.message}</p>
            <p id="confirmDetail" className="mt-2 text-sm font-semibold text-slate-900 break-words">{request.detail}</p>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button ref={cancelRef} id="btnConfirmCancel" type="button" className="min-h-[42px] px-4 py-2 rounded-xl border border-stone-200 text-sm font-medium text-slate-700 hover:bg-stone-50 cursor-pointer transition" onClick={cancelConfirm}>Cancel</button>
          <button ref={okRef} id="btnConfirmOk" type="button" className={`min-h-[42px] px-5 py-2 rounded-xl ${request.action ? 'bg-teal-700 hover:bg-teal-800' : 'bg-rose-600 hover:bg-rose-700'} text-white text-sm font-semibold shadow-sm cursor-pointer transition`} onClick={() => answerConfirm(true)}>{request.action ?? 'Delete'}</button>
        </div>
      </div>
    </div>
  );
}

// ---- Sync status and activity ----------------------------------------------

function ActivityModal() {
  const closeRef = useRef<HTMLButtonElement>(null);
  useFocusOnOpen(closeRef);
  useEscape(closeModal);
  const money = useMoney();
  const status = useSyncStatus();
  const { queue, recent } = useActivity();
  const sheetId = useAppState(currentSheetId);
  const dirty = useAppState(hasUnsyncedChanges);
  const connected = useSession(s => isSignedIn(s));
  const waiting = queue.length ? ` ${queue.length} log ${plural(queue.length, 'row is', 'rows are')} waiting to be written to the Activity Log tab.` : '';
  return (
    <div id="activityModal" className="fixed inset-0 z-[55] bg-slate-950/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={e => { if (e.target === e.currentTarget) closeModal(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="activityTitle" className="bg-white rounded-t-3xl sm:rounded-2xl border border-stone-200/80 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col">
        <div className="flex items-start justify-between gap-3 p-5 sm:p-6 border-b border-stone-100">
          <div className="min-w-0">
            <h3 id="activityTitle" className="text-base sm:text-lg font-bold text-slate-900">Sync status &amp; activity</h3>
            <p id="activityStatusText" className="mt-1 text-sm text-slate-600 break-words">{status.detail}{waiting}</p>
          </div>
          <button ref={closeRef} id="btnActivityClose" type="button" aria-label="Close" className="shrink-0 p-2 rounded-xl text-slate-500 hover:bg-stone-100 cursor-pointer transition" onClick={closeModal}>
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="p-5 sm:p-6 space-y-4 overflow-y-auto">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex-1 min-w-[12rem] text-xs font-semibold text-slate-600">
              This device&apos;s name (shown in the log)
              <input
                id="deviceNameInput"
                type="text"
                maxLength={40}
                autoComplete="off"
                className="mt-1 w-full min-h-[40px] px-3 py-2 rounded-xl border border-stone-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                defaultValue={getDeviceName()}
                onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                onBlur={e => {
                  if (e.target.value === getDeviceName()) return;
                  e.target.value = setDeviceName(e.target.value);
                  showToast(`This device is now "${e.target.value}" in the activity log.`);
                }}
              />
            </label>
            {connected && (dirty || queue.length > 0) && (
              <button id="btnActivitySaveNow" type="button" className="min-h-[40px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold cursor-pointer transition" onClick={() => void saveNow()}>Save now</button>
            )}
            <a id="activityOpenSheet" href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/edit`} target="_blank" rel="noopener" className="min-h-[40px] inline-flex items-center px-4 py-2 rounded-xl border border-stone-200 text-sm font-medium text-slate-700 hover:bg-stone-50 transition">Open sheet</a>
          </div>
          <p className="text-xs text-slate-500">
            Every save from any device adds its added and removed rows to the <strong>Activity Log</strong> tab of the sheet.
            A changed row shows as one removed row and one added row. Below are this device&apos;s recent saves.
          </p>
          <div id="activityList" className="divide-y divide-stone-100 border border-stone-100 rounded-xl text-sm">
            {!recent.length && <p className="p-4 text-slate-500">No saves from this device yet.</p>}
            {recent.map(([at, device, action, book, date, details, amount], i) => {
              const isRemoved = action === 'Removed';
              return (
                <div key={i} className="p-3 flex items-start gap-3">
                  <span className={`shrink-0 mt-0.5 px-2 py-0.5 rounded-full text-[11px] font-semibold ${isRemoved ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>{action}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-slate-900 break-words">{details || '(no details)'}</p>
                    <p className="text-xs text-slate-500">{book} · {date} · saved {at} by {device}</p>
                  </div>
                  <span className={`shrink-0 tabular-nums font-semibold ${isRemoved ? 'text-rose-700 line-through' : 'text-slate-900'}`}>{money(amount)}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------

export function Modals() {
  const modal = useUi(s => s.modal);
  const opened = useUi(s => s.modalsOpened);
  const confirm = useUi(s => s.confirm);
  return (
    <>
      {modal?.kind === 'entry' && <EntryModal key={opened} entry={modal.entry} book={modal.book} draft={modal.draft} />}
      {modal?.kind === 'contra' && <ContraModal />}
      {modal?.kind === 'cheque' && <ChequeModal key={opened} record={modal.record} draft={modal.draft} />}
      {modal?.kind === 'collection' && <CollectionModal records={modal.records} />}
      {modal?.kind === 'activity' && <ActivityModal />}
      {confirm && <ConfirmModal request={confirm} />}
    </>
  );
}

export function Toasts() {
  const toasts = useUi(s => s.toasts);
  return (
    <div id="toastContainer" role="status" aria-live="polite" className="fixed bottom-4 left-3 right-3 sm:left-auto sm:right-5 sm:bottom-5 z-50 space-y-2 pointer-events-none">
      {toasts.map(t => (
        <div key={t.id} className={`pointer-events-auto bg-slate-900/95 text-white text-xs sm:text-sm font-medium px-4 py-2.5 rounded-xl shadow-lg border border-white/10 backdrop-blur-sm transition ${t.leaving ? 'opacity-0' : 'opacity-100'}`}>{t.message}</div>
      ))}
    </div>
  );
}
