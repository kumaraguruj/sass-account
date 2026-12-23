import type { Book, BookCollection, Cheque, CollectionLayout, Entry, SheetRows, Stream } from './types';
import { normalizeDateStr, toNum } from './format';
import { detectInstrumentType, isBookCollectionHeaderEntry } from './records';

// Sheet parsers. They find columns by header text, then by content, because the
// tabs are also edited by hand. Each returns the layout it found, so that the
// next save writes to the same place.

export interface ParsedBook {
  opening: number;
  /** The Opening Balance row (1-based) if there is one with an amount in it. A balance of 0 counts. */
  openingRow: number | null;
  openingDate: string;
  entries: Entry[];
  dataStartRow: number;
  headerRow: number;
  hasCategoryHeader: boolean;
}

export function parseBookRows(rows: SheetRows, bookName: Book): ParsedBook {
  if (rows.length === 0) return { opening: 0, openingRow: null, openingDate: '', entries: [], dataStartRow: bookName === 'Bank' ? 3 : 2, headerRow: 1, hasCategoryHeader: false };

  let headerIdx = 0;
  for (let i = 0; i < Math.min(rows.length, 6); i++) {
    const joined = rows[i].map(c => String(c || '').toLowerCase()).join(' ');
    if (joined.includes('particular') || joined.includes('inward') || joined.includes('outward') || joined.includes('receipt') || joined.includes('date')) {
      headerIdx = i;
      break;
    }
  }

  const hdr = rows[headerIdx].map(h => String(h || '').trim().toLowerCase());
  const findCol = (preds: string[], fallback: number) => {
    const idx = hdr.findIndex(h => preds.some(p => h.includes(p)));
    return idx >= 0 ? idx : fallback;
  };

  const isBank = bookName === 'Bank';
  const iDate = findCol(['date'], 1);
  const iPart = findCol(['particular', 'description', 'details', 'narration'], 2);
  const iCat = isBank ? findCol(['purpose', 'category', 'head'], 3) : findCol(['purpose', 'category', 'head'], -1);
  const iRef = isBank ? findCol(['ref', 'voucher', 'cheque', 'utr', 'mode'], 4) : findCol(['ref', 'voucher'], -1);
  const iIn = findCol(['inward', 'receipt', 'credit', 'income', 'deposit'], isBank ? 5 : 3);
  const iOut = findCol(['outward', 'payment', 'debit', 'expense', 'withdraw'], isBank ? 6 : 4);
  const iBal = findCol(['balance', 'closing'], isBank ? 7 : 5);

  let opening = 0;
  let openingRow: number | null = null;
  let openingDate = '';
  let dataStartRow = headerIdx + 2; // 1-indexed sheet row after header
  const entries: Entry[] = [];

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || !r.some(c => String(c || '').trim() !== '')) continue;
    const part = String(r[iPart] || '').trim();
    const lowPart = part.toLowerCase();
    const inw = toNum(r[iIn]);
    const outw = toNum(r[iOut]);
    const bal = iBal >= 0 ? toNum(r[iBal]) : 0;

    if (lowPart.includes('opening balance') || lowPart === 'opening bal' || lowPart === 'b/f' || lowPart === 'balance b/f') {
      opening = inw || bal || outw;
      if ([iIn, iOut, iBal].some(c => String(r[c] ?? '').trim() !== '')) openingRow = i + 1;
      openingDate = normalizeDateStr(r[iDate]);
      dataStartRow = i + 2; // row after Opening Balance
      continue;
    }
    if (lowPart === 'total' || lowPart === 'grand total' || lowPart.startsWith('closing balance')) continue;
    if (!part && !inw && !outw) continue;

    const dt = normalizeDateStr(r[iDate]);
    const cashDefaultCat = inw > 0 ? 'Cash Receipt' : 'Cash Expense';
    const cat = iCat >= 0 ? (String(r[iCat] || '').trim() || (isBank ? 'Bank Transaction' : cashDefaultCat)) : cashDefaultCat;
    const ref = iRef >= 0 ? String(r[iRef] || '').trim() : (isBank ? '' : 'Cash');

    if (inw > 0) {
      entries.push({
        id: `${isBank ? 'bb' : 'cb'}_${i}_in`,
        date: dt,
        book: bookName,
        type: 'INWARD',
        particular: part || `${bookName} Receipt`,
        category: cat,
        reference: ref,
        amount: inw
      });
    }
    if (outw > 0) {
      entries.push({
        id: `${isBank ? 'bb' : 'cb'}_${i}_out`,
        date: dt,
        book: bookName,
        type: 'OUTWARD',
        particular: part || `${bookName} Payment`,
        category: cat,
        reference: ref,
        amount: outw
      });
    }
  }

  return { opening, openingRow, openingDate, entries, dataStartRow, headerRow: headerIdx + 1, hasCategoryHeader: iCat >= 0 };
}

export function parseChequeRows(rows: SheetRows): { items: Cheque[]; dataStartRow: number; hasSNo: boolean } {
  if (rows.length === 0) return { items: [], dataStartRow: 2, hasSNo: true };

  const isStatusWord = (v: unknown) => /^(cleared|clear|pending|uncleared|issued|paid|passed|cancelled|canceled|bounced|open|closed)$/i.test(String(v || '').trim());
  const isIsoDate = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(normalizeDateStr(v));

  let headerIdx = 0;
  for (let i = 0; i < Math.min(rows.length, 6); i++) {
    const nonEmpty = rows[i].map(c => String(c || '').trim()).filter(Boolean);
    if (nonEmpty.length < 2) continue;
    const joined = nonEmpty.map(c => c.toLowerCase()).join(' ');
    if (joined.includes('cheque') || joined.includes('payee') || joined.includes('amount') || joined.includes('status') || joined.includes('beneficiary')) {
      headerIdx = i;
      break;
    }
  }

  const hdr = rows[headerIdx].map(h => String(h || '').trim().toLowerCase());
  const hasSNo = hdr[0] ? (hdr[0].includes('s') || hdr[0].includes('no') || hdr[0].includes('#')) : true;

  const findIdx = (preds: string[], fallback: number, exclude: number[] = []) => {
    const idx = hdr.findIndex((h, col) => !exclude.includes(col) && h && preds.some(p => h.includes(p)));
    return idx >= 0 ? idx : fallback;
  };

  const iDate = findIdx(['issue date', 'issued date', 'transfer date', 'cheque date', 'date'], hasSNo ? 1 : 0);
  const iRef = findIdx(['cheque no', 'cheque number', 'cheque #', 'chq', 'ref', 'utr', 'instrument'], hasSNo ? 2 : 1, [iDate]);
  const iPayee = findIdx(['cheque name', 'payee', 'party', 'beneficiary', 'favour', 'name', 'to whom'], hasSNo ? 3 : 2, [iDate, iRef]);
  const iRem = findIdx(['purpose', 'remark', 'particular', 'note', 'reason'], hasSNo ? 4 : 3, [iDate, iRef, iPayee]);
  const iAmt = findIdx(['amount', 'amt', 'value', 'rs', 'inr'], hasSNo ? 5 : 4, [iDate, iRef, iPayee, iRem]);
  let iCleared = findIdx(['cleared date', 'clear date', 'clearing date', 'encash', 'realised', 'realized'], -1, [iDate, iRef, iPayee, iAmt]);
  let iStatus = findIdx(['status', 'clearance', 'clearing status', 'state'], -1, [iDate, iRef, iPayee, iAmt, iCleared]);
  let iType = findIdx(['type', 'mode'], -1, [iDate, iRef, iPayee, iAmt]);

  // Content-based verification across sample rows to prevent Status/Cleared Date/Type mismatch
  const sampleRows = rows.slice(headerIdx + 1, headerIdx + 30).filter(r => r && r.some(c => String(c || '').trim() !== ''));
  const maxCols = Math.max(hdr.length, ...sampleRows.map(r => r.length));
  const usedFixed = [iDate, iRef, iPayee, iAmt];

  const colProfile = (c: number) => {
    let nonEmpty = 0, statusHits = 0, dateHits = 0, typeHits = 0;
    for (const r of sampleRows) {
      const v = String((r && r[c]) || '').trim();
      if (!v) continue;
      nonEmpty++;
      if (isStatusWord(v)) statusHits++;
      else if (isIsoDate(v)) dateHits++;
      else if (/^(cheque|chq|neft)$/i.test(v)) typeHits++;
    }
    return { col: c, nonEmpty, statusHits, dateHits, typeHits };
  };

  // Detect Type column (e.g., Col I with blank header containing "Cheque" / "NEFT")
  if (iType < 0) {
    for (let c = 0; c < maxCols; c++) {
      if (usedFixed.includes(c)) continue;
      const p = colProfile(c);
      if (p.typeHits > 0 && p.typeHits >= Math.ceil(p.nonEmpty * 0.5)) {
        iType = c;
        break;
      }
    }
  }

  // Detect Status column from actual cell values if header was ambiguous or shifted
  if (iStatus < 0 || colProfile(iStatus).statusHits === 0) {
    let bestStatusCol = -1, bestHits = 0;
    for (let c = 0; c < maxCols; c++) {
      if (usedFixed.includes(c) || c === iType) continue;
      const p = colProfile(c);
      if (p.statusHits > bestHits && p.statusHits >= Math.ceil(p.nonEmpty * 0.5)) {
        bestHits = p.statusHits;
        bestStatusCol = c;
      }
    }
    if (bestStatusCol >= 0) iStatus = bestStatusCol;
  }
  if (iStatus < 0) iStatus = hasSNo ? 7 : 6;

  // Ensure Cleared Date column is not colliding with Status/Type and actually holds dates
  if (iCleared === iStatus || iCleared === iType || (iCleared >= 0 && colProfile(iCleared).statusHits > colProfile(iCleared).dateHits)) {
    iCleared = -1;
  }
  if (iCleared < 0) {
    for (let c = 0; c < maxCols; c++) {
      if (usedFixed.includes(c) || c === iStatus || c === iType) continue;
      const p = colProfile(c);
      if (p.dateHits > 0 && p.dateHits >= Math.ceil(p.nonEmpty * 0.5)) {
        iCleared = c;
        break;
      }
    }
  }

  const parsed: Cheque[] = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || !r.some(c => String(c || '').trim() !== '')) continue;

    let payee = String(r[iPayee] || '').trim();
    let refNo = String(r[iRef] || '').trim();
    let amt = toNum(r[iAmt]);
    let remarks = (iRem >= 0 && iRem !== iStatus && iRem !== iCleared && iRem !== iType) ? String(r[iRem] || '').trim() : '';
    let rawStatus = iStatus >= 0 ? String(r[iStatus] || '').trim() : '';
    let rawCleared = iCleared >= 0 ? String(r[iCleared] || '').trim() : '';
    const issuedDate = normalizeDateStr(r[iDate]);
    const explicitType = iType >= 0 ? String(r[iType] || '').trim() : '';

    // Auto-heal previously shifted rows where Cheque # landed in Purpose and Payee was duplicated in Cheque Number
    const isRefLike = (v: unknown) => /^(?:\d{4,12}|(?:CHQ|NEFT|UTR)[-/\s]*[A-Z0-9]+)$/i.test(String(v || '').trim());
    if (isRefLike(remarks) && (!refNo || refNo === payee || !/\d/.test(refNo))) {
      refNo = remarks;
      remarks = '';
    }

    // Per-row safeguard: never allow status text ("Cleared"/"Pending") inside Cleared Date
    if (isStatusWord(rawCleared)) {
      if (!rawStatus) rawStatus = rawCleared;
      rawCleared = '';
    }
    if (isIsoDate(rawStatus) && !rawCleared) {
      rawCleared = rawStatus;
      rawStatus = '';
    }
    const clearedDate = isIsoDate(rawCleared) ? normalizeDateStr(rawCleared) : '';

    const lowPayee = payee.toLowerCase();
    if (lowPayee === 'total' || lowPayee === 'grand total') continue;

    // Content-based swap guard: if payee looks like a 5-8 digit cheque number and refNo looks like text
    if (/^\d{5,8}$/.test(payee) && refNo && !/^\d{5,8}$/.test(refNo)) {
      const tmp = payee; payee = refNo; refNo = tmp;
    }

    // Fallback amount scan if mapped amount column is 0
    if (amt === 0) {
      for (let col = 0; col < r.length; col++) {
        if (col === 0 || col === iDate || col === iRef || col === iCleared || col === iStatus) continue;
        const cell = String(r[col] || '').trim();
        if (!cell || /^\d{4}-\d{2}-\d{2}$/.test(cell) || /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(cell)) continue;
        const val = toNum(cell);
        if (val > 0 && String(cell).trim() !== refNo) {
          amt = val;
          break;
        }
      }
    }

    if (!payee && !refNo && amt === 0) continue;

    const lowSt = rawStatus.toLowerCase();
    const isExplicitPending = lowSt.includes('pend') || lowSt.includes('unclear') || lowSt.includes('open') || lowSt.includes('issued');
    const status = isExplicitPending
      ? 'Pending'
      : ((lowSt.includes('clear') || lowSt.includes('paid') || lowSt.includes('pass') || Boolean(clearedDate)) ? 'Cleared' : 'Pending');

    parsed.push({
      id: `chq_sh_${i}`,
      issuedDate,
      type: detectInstrumentType(explicitType, refNo, `${remarks} ${payee}`),
      chequeNumber: refNo,
      payee: payee || 'Payee',
      purpose: remarks,
      amount: amt,
      clearedDate,
      status
    });
  }
  return { items: parsed, dataStartRow: headerIdx + 2, hasSNo };
}

export function parseCollectionRows(rows: SheetRows, streamName: Stream): { items: BookCollection[]; layout: CollectionLayout } {
  const defaultLayout = streamName === 'Special Book Collection'
    ? { startRow: 2, numCols: 4, colBook: 0, colDate: 1, colResp: 2, colAmt: 3, colRemarks: -1, colStreet: -1 }
    : { startRow: 2, numCols: 6, colBook: 0, colDate: 1, colResp: 2, colAmt: 3, colRemarks: 4, colStreet: 5 };
  if (rows.length === 0) return { items: [], layout: defaultLayout };

  // 1. Detect the real header row (skip single-cell title banners like "Street Collection")
  const headerKeywords = ['book', 'date', 'responsible', 'resp', 'member', 'name', 'person', 'incharge', 'in-charge', 'area', 'street', 'amount', 'collect', 'total', 'receipt', 'remark', 'sl', 's.no', 's no'];
  let headerIdx = -1;
  let bestScore = -1;
  for (let i = 0; i < Math.min(rows.length, 8); i++) {
    const nonEmpty = rows[i].map(c => String(c || '').trim()).filter(Boolean);
    if (nonEmpty.length < 2) continue;
    const lowerCells = nonEmpty.map(c => c.toLowerCase());
    const score = lowerCells.reduce((s, cell) => s + (headerKeywords.some(k => cell.includes(k)) ? 1 : 0), 0);
    if (score > bestScore) {
      bestScore = score;
      headerIdx = i;
    }
  }
  if (headerIdx < 0) headerIdx = 0;

  const hdr = rows[headerIdx].map(h => String(h || '').trim().toLowerCase());
  const maxCols = Math.max(hdr.length, ...rows.slice(headerIdx + 1, headerIdx + 25).map(r => (r ? r.length : 0)));

  const isPureNumericCell = (s: unknown) => {
    const t = String(s || '').trim();
    if (!t || t === '-' || t === '—') return false;
    return /^[(]?[₹$€]?\s*(?:rs\.?|inr)?\s*-?\d[\d,]*(\.\d+)?\s*(\/-)?[)]?$/i.test(t);
  };
  const isDateLikeCell = (s: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(normalizeDateStr(s));

  const findHeaderCol = (preds: string[], exclude: number[] = []) => {
    return hdr.findIndex((h, idx) => !exclude.includes(idx) && h && preds.some(p => h.includes(p)));
  };

  // 2. Match exact sheet columns by header name so reads & writes stay 100% aligned
  let colBook = findHeaderCol(['book no', 'book number', 'book #', 'book']);
  if (colBook < 0) colBook = findHeaderCol(['sl.no', 'sl no', 's.no', 's no', 'no.', '#']);
  if (colBook < 0) colBook = 0;

  const colDate = findHeaderCol(['date'], [colBook]);
  let colResp = findHeaderCol(
    ['responsible', 'resp', 'incharge', 'in-charge', 'in charge', 'member', 'person', 'holder', 'collector', 'given to', 'assigned', 'volunteer'],
    [colBook, colDate]
  );
  if (colResp < 0) {
    colResp = findHeaderCol(['name'], [colBook, colDate]);
  }

  let colAmt = findHeaderCol(
    ['total amount', 'collected amount', 'collection amount', 'amount', 'amt', 'total', 'collected', 'received', 'rs', 'inr'],
    [colBook, colDate, colResp]
  );
  const colRemarks = findHeaderCol(['remark', 'note', 'purpose', 'comment'], [colBook, colDate, colResp, colAmt]);
  const colStreet = findHeaderCol(['street', 'area', 'location'], [colBook, colDate, colResp, colAmt, colRemarks]);

  // Fallbacks only if headers were missing
  if (colResp < 0) colResp = colDate >= 0 ? colDate + 1 : 1;
  if (colAmt < 0) colAmt = colResp + 1;

  const layout = {
    startRow: headerIdx + 2,
    numCols: Math.max(maxCols, colBook + 1, colResp + 1, colAmt + 1, colDate >= 0 ? colDate + 1 : 0, colRemarks >= 0 ? colRemarks + 1 : 0, colStreet >= 0 ? colStreet + 1 : 0),
    colBook,
    colDate,
    colResp,
    colAmt,
    colRemarks,
    colStreet
  };

  const items: BookCollection[] = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || !r.some(c => String(c || '').trim() !== '')) continue;

    const rawBook = String((r[colBook] ?? '')).trim();
    let rawDate = colDate >= 0 ? String((r[colDate] ?? '')).trim() : '';
    let rawResp = colResp >= 0 ? String((r[colResp] ?? '')).trim() : '';
    const rawAmtCell = colAmt >= 0 ? String((r[colAmt] ?? '')).trim() : '';
    let amt = toNum(rawAmtCell);
    const remarks = colRemarks >= 0 ? String((r[colRemarks] ?? '')).trim() : '';
    const streetNames = colStreet >= 0 ? String((r[colStreet] ?? '')).trim() : '';

    // Auto-heal rows previously shifted left by 1 column (Responsible landed in Date, Amount landed in Responsible)
    if (colDate >= 0 && rawDate && !isDateLikeCell(rawDate) && isPureNumericCell(rawResp)) {
      const shiftedAmt = toNum(rawResp);
      if (shiftedAmt > 0 && amt === 0) amt = shiftedAmt;
      rawResp = rawDate.toLowerCase() === streamName.toLowerCase() ? '' : rawDate;
      rawDate = '';
    } else if (isPureNumericCell(rawResp)) {
      const shiftedAmt = toNum(rawResp);
      if (shiftedAmt > 0 && amt === 0) amt = shiftedAmt;
      rawResp = '';
    }

    if (rawDate && !isDateLikeCell(rawDate) && rawDate.toLowerCase() === streamName.toLowerCase()) {
      rawDate = '';
    }

    const cleanedResp = (rawResp && !isPureNumericCell(rawResp) && rawResp.toLowerCase() !== streamName.toLowerCase()) ? rawResp : '';
    const date = isDateLikeCell(rawDate) ? normalizeDateStr(rawDate) : '';

    if (isBookCollectionHeaderEntry(rawResp || cleanedResp, rawBook)) continue;
    if (!rawBook && !cleanedResp && amt === 0) continue;

    const bookLabel = /^\d+$/.test(rawBook) ? `Book #${rawBook}` : (rawBook || `Book #${items.length + 1}`);
    items.push({
      id: `bc_${streamName === 'Special Book Collection' ? 'sp' : 'st'}_${i}`,
      stream: streamName,
      bookLabel,
      date,
      responsible: cleanedResp,
      amount: amt,
      remarks,
      streetNames
    });
  }
  return { items, layout };
}
