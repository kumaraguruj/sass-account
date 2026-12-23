import type { AppState, BookCollection, CollectionLayout, SheetLayout, SyncTab } from './types';
import { toNum } from './format';
import { SPECIAL } from './records';
import { computeBookLedger } from './totals';

/** Tabs are written, and padded with blanks, down to this sheet row. */
const SHEET_WRITE_LAST_ROW = 1000;

export type Cell = string | number;
export interface ValueRange { range: string; majorDimension: 'ROWS'; values: Cell[][] }

export const TAB_NAMES: Record<SyncTab, string> = {
  bank: 'Bank Book',
  cash: 'Cash Book',
  cheques: 'Cheques Issued',
  street: 'Street Collection',
  special: 'Special Book Collection'
};

export const INITIAL_LAYOUT: SheetLayout = {
  bankDataStartRow: 3,
  cashDataStartRow: 2,
  cashHeaderRow: 1,
  cashHasCategoryHeader: false,
  chequeDataStartRow: 2,
  chequeHasSNo: true,
  street: { startRow: 2, numCols: 6, colBook: 0, colDate: 1, colResp: 2, colAmt: 3, colRemarks: 4, colStreet: 5 },
  special: { startRow: 2, numCols: 4, colBook: 0, colDate: 1, colResp: 2, colAmt: 3, colRemarks: -1, colStreet: -1 }
};

/** Rows padded with blanks down to SHEET_WRITE_LAST_ROW, for one atomic write. */
export function paddedRange(sheetName: string, startRow: number, endCol: string, rows: Cell[][]): ValueRange {
  const rangeWidth = endCol.split('').reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0);
  const width = Math.max(rangeWidth, rows.reduce((w, r) => Math.max(w, r.length), 0));
  const lastRow = Math.max(SHEET_WRITE_LAST_ROW, startRow + rows.length - 1);
  const values = rows.map(r => r.concat(new Array<Cell>(width - r.length).fill('')));
  while (values.length < lastRow - startRow + 1) values.push(new Array<Cell>(width).fill(''));
  return { range: `'${sheetName}'!A${startRow}:${endCol}${lastRow}`, majorDimension: 'ROWS', values };
}

function colIndexToLetter(idx: number): string {
  let n = Math.max(0, idx) + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out || 'A';
}

function buildBookCollectionSheetRows(items: BookCollection[], layout: CollectionLayout): { values: Cell[][]; endColLetter: string } {
  const numCols = Math.max(layout.numCols || 4, layout.colBook + 1, layout.colResp + 1, layout.colAmt + 1);
  const endColLetter = colIndexToLetter(numCols - 1);
  const values = items.map(item => {
    const row = new Array<Cell>(numCols).fill('');
    if (layout.colBook >= 0) row[layout.colBook] = item.bookLabel || '';
    if (layout.colDate >= 0) row[layout.colDate] = item.date || '';
    if (layout.colResp >= 0) row[layout.colResp] = item.responsible || '';
    if (layout.colAmt >= 0) row[layout.colAmt] = toNum(item.amount);
    if (layout.colRemarks >= 0) row[layout.colRemarks] = item.remarks || '';
    if (layout.colStreet >= 0) row[layout.colStreet] = item.streetNames || '';
    return row;
  });
  return { values, endColLetter };
}

/** The ranges that save one tab, in the column order that the last read found. */
export function buildTabRanges(tab: SyncTab, state: AppState, layout: SheetLayout): ValueRange[] {
  const name = TAB_NAMES[tab];
  if (tab === 'bank') {
    const rows = computeBookLedger(state, 'Bank').map((r, i): Cell[] => [
      i + 1, r.date, r.particular, r.category || '', r.reference || '',
      r.type === 'INWARD' ? r.amount : '', r.type === 'OUTWARD' ? r.amount : '', r.balance
    ]);
    return [paddedRange(name, layout.bankDataStartRow, 'H', rows)];
  }
  if (tab === 'cash') {
    const rows = computeBookLedger(state, 'Cash').map((r, i): Cell[] => [
      i + 1, r.date, r.particular,
      r.type === 'INWARD' ? r.amount : '', r.type === 'OUTWARD' ? r.amount : '', r.balance,
      r.category || ''
    ]);
    const ranges = [paddedRange(name, layout.cashDataStartRow, 'G', rows)];
    if (!layout.cashHasCategoryHeader) {
      ranges.push({ range: `'${name}'!G${layout.cashHeaderRow}`, majorDimension: 'ROWS', values: [['Category']] });
    }
    return ranges;
  }
  if (tab === 'cheques') {
    const rows = state.cheques.map((c, i): Cell[] => {
      const row = [c.issuedDate || '', c.chequeNumber || '', c.payee || '', c.purpose || '', toNum(c.amount), c.clearedDate || '', c.status || 'Pending', c.type || 'Cheque'];
      return layout.chequeHasSNo ? [i + 1, ...row] : row;
    });
    return [paddedRange(name, layout.chequeDataStartRow, layout.chequeHasSNo ? 'I' : 'H', rows)];
  }
  const items = state.bookCollections.filter(b => (b.stream === SPECIAL) === (tab === 'special'));
  const built = buildBookCollectionSheetRows(items, layout[tab]);
  return [paddedRange(name, layout[tab].startRow, built.endColLetter, built.values)];
}
