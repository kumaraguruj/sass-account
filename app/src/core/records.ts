import type { BookCollection, Cheque, Entry, InstrumentType, Stream } from './types';
import { normalizeDateStr, toNum } from './format';

export const SPECIAL: Stream = 'Special Book Collection';
export const STREET: Stream = 'Street Collection';

/** Anything that is not the special stream counts as street. */
export const asStream = (s: unknown): Stream => (s === SPECIAL ? SPECIAL : STREET);

/**
 * Filters out spreadsheet header-label rows (e.g., "Responsible", "Book Number",
 * "Sl. No", "Total") so they never pollute Book Collection summaries or cache.
 */
export function isBookCollectionHeaderEntry(responsible: unknown, bookLabel: unknown): boolean {
  const r = String(responsible || '').trim().toLowerCase();
  const b = String(bookLabel || '').trim().toLowerCase();
  if (r === 'responsible' || r === 'member' || r === 'name' || r === 'person' || r === 'total' || r === 'grand total') return true;
  if (b === 'book number' || b === 'book no' || b === 'book no.' || b === 'book #' || b === 'book' || b === 'sl. no' || b === 'sl no' || b === 's.no' || b === 's no' || b === 'total' || b === 'grand total') return true;
  if (r.includes('responsible') && b.includes('book')) return true;
  return false;
}

/**
 * Natural numeric comparison for Book Numbers (e.g., Book #2 before Book #10).
 */
export function compareBookNumbersNatural(a: unknown, b: unknown): number {
  const sa = String(a || '').trim();
  const sb = String(b || '').trim();
  const ma = sa.match(/(\d+)/);
  const mb = sb.match(/(\d+)/);
  if (ma && mb) {
    const na = parseInt(ma[1], 10);
    const nb = parseInt(mb[1], 10);
    if (na !== nb) return na - nb;
  }
  return sa.localeCompare(sb, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Auto-detects whether an instrument row is NEFT or Cheque.
 */
export function detectInstrumentType(explicitType: unknown, refNo: unknown, remarks: unknown): InstrumentType {
  const t = String(explicitType || '').trim().toUpperCase();
  if (t === 'NEFT' || t.includes('NEFT')) return 'NEFT';
  if (t === 'CHEQUE' || t === 'CHQ') return 'Cheque';
  const combined = `${refNo || ''} ${remarks || ''}`.toUpperCase();
  if (/\bNEFT\b|\bUTR\b/.test(combined) || combined.includes('NEFT')) return 'NEFT';
  return 'Cheque';
}

/**
 * Checks whether a BankBook ledger entry represents a NEFT transaction.
 */
export function isBankBookNeftEntry(entry: Entry): boolean {
  if (entry.book === 'Cash') return false;
  const hay = `${entry.particular || ''} ${entry.reference || ''} ${entry.category || ''}`.toLowerCase();
  return hay.includes('neft');
}

let rowIdSeq = 0;

/** A row id that is unique on this device (sheet row numbers are not: a merge mixes rows from two reads). */
export function newRowId(): string {
  return `r_${Date.now().toString(36)}_${(rowIdSeq++).toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/** Replaces missing and repeated ids, keeping the first row that uses each one. */
export function withUniqueIds<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.map(it => {
    const id = it.id && !seen.has(it.id) ? it.id : newRowId();
    seen.add(id);
    return id === it.id ? it : { ...it, id };
  });
}

export const localId = (prefix: string): string => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

export const DEFAULT_CATEGORIES = ['Seva & Offerings', 'Annadhanam', 'NEFT Transfer', 'Temple Maintenance', 'Contra Transfer', 'General'];

/** One list for both books: defaults, categories the user added, and every category in use. */
export function getAllCategories(state: { customCategories: string[]; entries: Entry[] }): string[] {
  const byKey = new Map<string, string>();
  const add = (c: unknown) => {
    const name = String(c || '').trim();
    if (!name) return;
    const key = name.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, name);
  };
  DEFAULT_CATEGORIES.forEach(add);
  state.customCategories.forEach(add);
  state.entries.forEach(e => add(e.category));
  return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/** The saved spelling of a category if one matches, otherwise the name as typed. */
export function resolveCategory(state: { customCategories: string[]; entries: Entry[] }, raw: unknown): string {
  const name = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!name) return 'General';
  return getAllCategories(state).find(c => c.toLowerCase() === name.toLowerCase()) ?? name;
}

/** Repairs a cheque from an older cache, where status text or the number could sit in the wrong field. */
export function repairCheque(c: Partial<Cheque> & { id: string }): Cheque {
  const clRaw = String(c.clearedDate || '').trim();
  const isStatusInCleared = /^(cleared|clear|pending|uncleared|issued|paid|passed)$/i.test(clRaw);
  const cleanedCleared = isStatusInCleared ? '' : clRaw;
  const rawSt = String(c.status || '').trim() || (isStatusInCleared ? clRaw : '');
  const isCleared = isStatusInCleared
    ? /clear|paid|passed/i.test(clRaw)
    : (/clear|paid|passed/i.test(rawSt) || /^\d{4}-\d{2}-\d{2}$/.test(normalizeDateStr(cleanedCleared)));
  let chequeNumber = String(c.chequeNumber || '').trim();
  const payee = String(c.payee || '').trim();
  let purpose = String(c.purpose || '').trim();
  if (/^(?:\d{4,12}|(?:CHQ|NEFT|UTR)[-/\s]*[A-Z0-9]+)$/i.test(purpose) && (!chequeNumber || chequeNumber === payee || !/\d/.test(chequeNumber))) {
    chequeNumber = purpose;
    purpose = '';
  }
  return {
    ...c,
    type: c.type ?? detectInstrumentType('', chequeNumber, purpose),
    issuedDate: c.issuedDate ?? '',
    amount: toNum(c.amount),
    chequeNumber,
    payee,
    purpose,
    clearedDate: cleanedCleared,
    status: isCleared ? 'Cleared' : 'Pending'
  };
}

export function repairCollection(b: Partial<BookCollection>, idx: number): BookCollection {
  const stream = asStream(b.stream);
  const rawResp = String(b.responsible || '').trim();
  const isStreamPlaceholder = rawResp.toLowerCase() === stream.toLowerCase() || rawResp.toLowerCase() === 'unassigned';
  const isNumericResp = /^\d[\d,]*(\.\d+)?$/.test(rawResp);
  return {
    id: b.id || `bc_cached_${idx}_${Date.now()}`,
    stream,
    bookLabel: b.bookLabel || `Book #${idx + 1}`,
    date: normalizeDateStr(b.date || ''),
    responsible: (isStreamPlaceholder || isNumericResp) ? '' : rawResp,
    amount: toNum(b.amount) || (isNumericResp ? toNum(rawResp) : 0),
    remarks: String(b.remarks || '').trim(),
    streetNames: String(b.streetNames || '').trim()
  };
}
