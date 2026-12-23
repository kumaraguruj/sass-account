import type { BookCollection, Cheque, Entry, SyncItem, SyncTab } from './types';
import { normalizeDateStr, toNum } from './format';
import { detectInstrumentType } from './records';

const canonText = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const canonAmt = (v: unknown) => toNum(v).toFixed(2);

/**
 * Content identity of a record, used to match rows between this device,
 * the sheet, and the last synced snapshot (row ids come from row numbers
 * and are not stable across devices). Running balance and S No are left
 * out because they are recomputed on every write.
 *
 * Devices store these keys between visits. If the format changes, a device with
 * unsaved changes no longer recognises its rows and adds every one again, so
 * tests/core.test.ts pins the exact strings.
 */
export function syncKey(tab: SyncTab, item: SyncItem): string {
  if (tab === 'bank' || tab === 'cash') {
    const it = item as Entry;
    const parts = [tab, normalizeDateStr(it.date), it.type, canonAmt(it.amount), canonText(it.particular), canonText(it.category)];
    if (tab === 'bank') parts.push(canonText(it.reference));
    return parts.join('|');
  }
  if (tab === 'cheques') {
    const it = item as Cheque;
    return [
      normalizeDateStr(it.issuedDate), canonText(it.chequeNumber), canonText(it.payee), canonText(it.purpose),
      canonAmt(it.amount), normalizeDateStr(it.clearedDate),
      /clear|paid|passed/i.test(String(it.status || '')) ? 'cleared' : 'pending',
      detectInstrumentType(it.type, it.chequeNumber, it.purpose)
    ].join('|');
  }
  const it = item as BookCollection;
  return [
    tab, canonText(it.bookLabel), normalizeDateStr(it.date), canonText(it.responsible),
    canonAmt(it.amount), canonText(it.remarks), canonText(it.streetNames)
  ].join('|');
}

const countKeys = (keys: string[]) => keys.reduce((m, k) => m.set(k, (m.get(k) || 0) + 1), new Map<string, number>());

/**
 * Three-way merge of one tab: the sheet as it is now (remote), what this
 * device last synced (base keys) and what this device has now (local).
 *   result = remote - (rows this device deleted) + (rows this device added)
 * Rows another device added are always kept. Edits count as delete + add.
 * With no base (first sync after an update) nothing is deleted: rows this
 * device has that the sheet lacks are added.
 */
export function mergeSyncItems<T extends SyncItem>(tab: SyncTab, remote: T[], baseKeys: string[] | null, local: T[]): T[] {
  const keyOf = (it: T) => syncKey(tab, it);
  const localKeys = local.map(keyOf);
  const baseCount = countKeys(baseKeys ?? []);
  const hasBase = baseKeys !== null;

  // Split local rows into ones that were already synced and new ones.
  const seen = new Map<string, number>();
  const added: T[] = [];
  const pool = new Map<string, T[]>(); // synced local objects by key, to keep their ids
  local.forEach((it, i) => {
    const k = localKeys[i];
    const n = (seen.get(k) || 0) + 1;
    seen.set(k, n);
    if (hasBase && n > (baseCount.get(k) || 0)) added.push(it);
    else {
      const same = pool.get(k);
      if (same) same.push(it);
      else pool.set(k, [it]);
    }
  });

  // Rows this device deleted since the last sync.
  const deleted = new Map<string, number>();
  if (hasBase) {
    const localCount = countKeys(localKeys);
    baseCount.forEach((n, k) => {
      const d = n - (localCount.get(k) || 0);
      if (d > 0) deleted.set(k, d);
    });
  }

  const result: T[] = [];
  for (const r of remote) {
    const k = keyOf(r);
    const toDelete = deleted.get(k) || 0;
    if (toDelete > 0) {
      deleted.set(k, toDelete - 1);
      continue;
    }
    result.push(pool.get(k)?.shift() ?? r);
  }
  if (hasBase) return result.concat(added);
  // No base: add every local row the sheet does not have.
  pool.forEach(list => list.forEach(it => result.push(it)));
  return result;
}

/** Gives rows this device already has the ids it already uses for them. */
export function keepLocalIds<T extends SyncItem>(tab: SyncTab, remote: T[], local: T[]): T[] {
  const ids = new Map<string, string[]>();
  local.forEach(it => {
    const k = syncKey(tab, it);
    const same = ids.get(k);
    if (same) same.push(it.id);
    else ids.set(k, [it.id]);
  });
  return remote.map(it => {
    const id = ids.get(syncKey(tab, it))?.shift();
    return id ? { ...it, id } : it;
  });
}

/**
 * What this device changed since its last sync: rows it added, and the keys of
 * rows it deleted. An edit is one of each. `deleted` is null with no base.
 */
export function unsavedChanges<T extends SyncItem>(tab: SyncTab, base: string[] | null, local: T[]): { added: T[]; deleted: string[] | null } {
  if (base === null) return { added: local, deleted: null };
  const left = countKeys(base);
  const added = local.filter(it => {
    const k = syncKey(tab, it);
    const n = left.get(k) || 0;
    if (n > 0) left.set(k, n - 1);
    return n === 0;
  });
  return { added, deleted: Array.from(left).flatMap(([k, n]) => new Array<string>(n).fill(k)) };
}

export interface SyncChange { tab: SyncTab; action: 'Added' | 'Removed'; item: SyncItem; total: number }

/** Rows a push adds to and removes from one tab (multiset difference by syncKey). */
export function diffSyncItems(tab: SyncTab, before: SyncItem[], after: SyncItem[]): SyncChange[] {
  const keyOf = (it: SyncItem) => syncKey(tab, it);
  const left = countKeys(before.map(keyOf));
  const added: SyncItem[] = [];
  for (const it of after) {
    const k = keyOf(it);
    const n = left.get(k) || 0;
    if (n > 0) left.set(k, n - 1);
    else added.push(it);
  }
  const right = countKeys(after.map(keyOf));
  const removed: SyncItem[] = [];
  for (const it of before) {
    const k = keyOf(it);
    const n = right.get(k) || 0;
    if (n > 0) right.set(k, n - 1);
    else removed.push(it);
  }
  const total = after.length;
  return [
    ...removed.map(item => ({ tab, action: 'Removed' as const, item, total })),
    ...added.map(item => ({ tab, action: 'Added' as const, item, total }))
  ];
}

export function describeSyncItem(tab: SyncTab, item: SyncItem): { date: string; details: string; amount: number } {
  const join = (parts: unknown[]) => parts.map(p => String(p ?? '').trim()).filter(Boolean).join(' · ');
  if (tab === 'bank' || tab === 'cash') {
    const it = item as Entry;
    return {
      date: normalizeDateStr(it.date) || String(it.date || ''),
      details: join([it.type === 'INWARD' ? 'Receipt' : 'Payment', it.particular, it.category, tab === 'bank' && it.reference ? `Ref ${it.reference}` : '']),
      amount: toNum(it.amount)
    };
  }
  if (tab === 'cheques') {
    const it = item as Cheque;
    return {
      date: normalizeDateStr(it.issuedDate) || String(it.issuedDate || ''),
      details: join([`${it.type || 'Cheque'} ${it.chequeNumber || ''}`, it.payee, it.purpose, it.status || 'Pending']),
      amount: toNum(it.amount)
    };
  }
  const it = item as BookCollection;
  return {
    date: normalizeDateStr(it.date) || String(it.date || ''),
    details: join([it.bookLabel ? `Book ${it.bookLabel}` : '', it.responsible, it.streetNames, it.remarks]),
    amount: toNum(it.amount)
  };
}
