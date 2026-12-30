import { jsPDF } from 'jspdf';
import autoTable, { type CellHookData, type RowInput, type Styles } from 'jspdf-autotable/es';
import { formatDisplayDate, formatMoneyPdf, formatMonthLabel, normalizeDateStr, plural, todayIso, toNum } from '../core/format';
import { buildProjectionReport, isStarted, reportRows, type Projection } from '../core/projection';
import { compareBookNumbersNatural, STREET } from '../core/records';
import { buildStatement, statementCells, statementDetails, type StatementSide } from '../core/statement';
import { computeCategoryReport, computeMonthlyFlow, computeTotals } from '../core/totals';
import type { AppState } from '../core/types';
import { yearOfBooks } from '../core/yearEnd';
import { drawBanner, drawFooters, HEAD_STYLES, MARGIN, pdfText } from './letterhead';

// The on-date summary report. It lists the entries behind the income and
// expenses, but leaves out the BankBook and CashBook ledgers with their running
// balances on purpose. This module loads only when a PDF is asked for.

type Rgb = [number, number, number];

/** Chart pictures as data URLs; null when a chart has not been drawn. */
export interface ChartImages { category: string | null; balances: string | null }

const tableEnd = (doc: jsPDF): number => (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

const boldTotalRow = (body: unknown[], hasTotal: boolean) => (data: CellHookData) => {
  if (!hasTotal || data.section !== 'body' || data.row.index !== body.length - 1) return;
  data.cell.styles.fontStyle = 'bold';
  data.cell.styles.fillColor = [241, 245, 249];
};

/** Rows dated after `asOfDate` are left out. Undated rows, and all book collections, are included. */
export function buildSummaryPdf(state: AppState, asOfDate: string, charts: ChartImages, projection: Projection | null = null): jsPDF {
  const money = (amount: unknown) => formatMoneyPdf(amount, state.currency);
  const t = computeTotals(state, date => {
    const d = normalizeDateStr(date);
    return !/^\d{4}-\d{2}-\d{2}$/.test(d) || d <= asOfDate;
  });

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = MARGIN;
  let y = 33;

  drawBanner(doc, `Income & Expenses - ${yearOfBooks(state, todayIso()).startYear}`, `On-Date Financial Summary Report (As of ${formatDisplayDate(asOfDate)})`);

  // 5-Card KPI Highlight Strip
  const kpiCards: { label: string; value: string; fill: Rgb; txt: Rgb }[] = [
    { label: 'BANK BALANCE', value: money(t.bankBal), fill: [240, 253, 250], txt: [15, 61, 58] },
    { label: 'CASH BALANCE', value: money(t.cashBal), fill: [236, 253, 245], txt: [6, 95, 70] },
    { label: 'COMBINED BAL', value: money(t.combinedBal), fill: [15, 61, 58], txt: [255, 255, 255] },
    { label: 'PENDING CHQ/NEFT', value: money(t.pendingAmt), fill: [255, 251, 235], txt: [146, 64, 14] },
    { label: 'BOOK COLLECTION', value: money(t.totalBookAmt), fill: [236, 254, 255], txt: [14, 116, 144] }
  ];
  const gap = 2.5;
  const cardW = (pageW - margin * 2 - gap * 4) / 5;
  kpiCards.forEach((c, idx) => {
    const x = margin + idx * (cardW + gap);
    doc.setFillColor(...c.fill);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, y, cardW, 15, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(...c.txt);
    doc.text(c.label, x + 2.2, y + 5);
    doc.setFontSize(8.5);
    doc.text(c.value, x + 2.2, y + 11.5);
  });
  y += 20;

  const addSectionTitle = (title: string) => {
    if (y > pageH - 30) {
      doc.addPage();
      y = 16;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 61, 58);
    doc.text(title, margin, y);
    doc.setDrawColor(203, 213, 225);
    doc.line(margin, y + 1.5, pageW - margin, y + 1.5);
    y += 5;
  };

  // 1. Executive Financial Position
  addSectionTitle('1. Executive Financial Position');
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Financial Head', 'Opening / Count', 'Receipts / Cleared', 'Payments / Pending', 'Closing / Total']],
    body: [
      ['BankBook', money(state.openingBank), money(t.bankIn), money(t.bankOut), money(t.bankBal)],
      ['CashBook', money(state.openingCash), money(t.cashIn), money(t.cashOut), money(t.cashBal)],
      ['Combined Liquidity', money(toNum(state.openingBank) + toNum(state.openingCash)), money(t.bankIn + t.cashIn), money(t.bankOut + t.cashOut), money(t.combinedBal)],
      ['Book Collections', `${t.validBooks.length} Books`, `Street: ${money(t.streetAmt)}`, `Special: ${money(t.specialAmt)}`, money(t.totalBookAmt)],
      ['Cheques & NEFT', `${t.instruments.length} Recs (${t.neft.length} NEFT)`, money(t.clearedAmt), money(t.pendingAmt), money(t.instrumentAmt)]
    ],
    styles: { fontSize: 7.8, cellPadding: 2 },
    headStyles: HEAD_STYLES,
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right', fontStyle: 'bold' } }
  });
  y = tableEnd(doc) + 7;

  // 2. Income & Expenses, as receipts and payments with balances
  addSectionTitle('2. Income & Expenses');
  const fullStatement = buildStatement({ ...state, entries: t.entries });
  const statement = statementCells(fullStatement);
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Receipts', 'Amount', 'Payments', 'Amount']],
    body: statement.map(({ cells }) => cells.map(c => (typeof c === 'number' ? money(c) : c))),
    styles: { fontSize: 7.6, cellPadding: 1.6 },
    headStyles: HEAD_STYLES,
    columnStyles: { 0: { cellWidth: 61 }, 1: { halign: 'right', cellWidth: 32 }, 2: { cellWidth: 61 }, 3: { halign: 'right', cellWidth: 32 } },
    didParseCell: data => {
      if (data.section !== 'body') return;
      if (statement[data.row.index]?.isTotal[data.column.index < 2 ? 0 : 1]) data.cell.styles.fontStyle = 'bold';
      if (data.row.index === statement.length - 1) data.cell.styles.fillColor = [226, 232, 240];
    }
  });
  y = tableEnd(doc) + 7;

  // The same statement with every line opened, as on the Dashboard
  const addDetails = (side: StatementSide, sectionFill: Rgb, lineFill: Rgb) => {
    const sections = statementDetails(side);
    if (!sections.length) return;
    addSectionTitle(`${side.title} in detail`);
    const table = {
      margin: { left: margin, right: margin, top: 14, bottom: 14 },
      rowPageBreak: 'avoid' as const,
      styles: { fontSize: 7.4, cellPadding: 1.4 },
      columnStyles: { 0: { cellWidth: 21 }, 2: { cellWidth: 36 }, 3: { cellWidth: 14 }, 4: { cellWidth: 32 } },
      didParseCell: ({ column, cell }: CellHookData) => { if (column.index === 4) cell.styles.halign = 'right'; }
    };
    const band = (label: string, amount: number) => [[{ content: label, colSpan: 4 }, money(amount)]];
    // Column widths apply only to body rows, so the headings are rows too.
    const headings = (body: RowInput[], styles: Partial<Styles>) => autoTable(doc, { ...table, startY: y, body, bodyStyles: { ...styles, fontStyle: 'bold' }, theme: 'plain' });
    headings([['Date', 'Particular', 'Reference', 'Book', 'Amount']], HEAD_STYLES);
    y = tableEnd(doc);
    for (const s of sections) {
      // Leaves room for the heading, its first category and one entry, so that no heading ends a page.
      if (y > pageH - 38) { doc.addPage(); y = 14; }
      headings(band(s.title, s.total), { fillColor: sectionFill, textColor: [15, 23, 42], fontSize: 8.4 });
      y = tableEnd(doc);
      for (const r of s.rows) {
        if (y > pageH - 30) { doc.addPage(); y = 14; }
        autoTable(doc, {
          ...table,
          startY: y,
          // The category is the table's head, so it repeats when its entries run on to another page.
          head: band(`${pdfText(r.label)} (${r.entries.length} ${plural(r.entries.length, 'entry', 'entries')})`, r.amount),
          headStyles: { fillColor: lineFill, textColor: [15, 23, 42] },
          body: r.entries.map(e => [pdfText(formatDisplayDate(e.date)), pdfText(e.particular || '-'), pdfText(e.reference || '-'), e.book, money(e.amount)])
        });
        y = tableEnd(doc);
      }
    }
    y += 7;
  };
  addDetails(fullStatement.receipts, [204, 251, 241], [240, 253, 250]);
  addDetails(fullStatement.payments, [254, 243, 199], [255, 251, 235]);

  // 3. Dashboard Visual Analytics
  const { category: catImg, balances: liqImg } = charts;
  if (catImg || liqImg) {
    if (y > pageH - 65) { doc.addPage(); y = 16; }
    addSectionTitle('3. Dashboard Visual Analytics');
    const imgW = (pageW - margin * 2 - 4) / 2;
    const imgH = 44;
    if (catImg) {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(71, 85, 105);
      doc.text('Payments by Category (incl. transfers)', margin, y + 2);
      doc.addImage(catImg, 'PNG', margin, y + 4, imgW, imgH);
    }
    if (liqImg) {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(71, 85, 105);
      doc.text('Balances, Collections & Instruments', margin + imgW + 4, y + 2);
      doc.addImage(liqImg, 'PNG', margin + imgW + 4, y + 4, imgW, imgH);
    }
    y += imgH + 10;
  }

  // 4. Monthly Cash Flow Summary
  addSectionTitle('4. Monthly Cash Flow Summary');
  const flow = computeMonthlyFlow(t.entries);
  const mRows = flow.rows;
  const mBody = mRows.length
    ? [
        ...mRows.map(r => [formatMonthLabel(r.period), String(r.count), money(r.inward), money(r.outward), money(r.net), money(r.cumulative)]),
        ['TOTAL', String(flow.totalCount), money(flow.totalIn), money(flow.totalOut), money(flow.totalNet), money(flow.cumulative)]
      ]
    : [['No Data', '0', money(0), money(0), money(0), money(0)]];
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Period', 'Entries', 'Receipt (+)', 'Payment (-)', 'Net Flow', 'Cumulative']],
    body: mBody,
    styles: { fontSize: 7.6, cellPadding: 1.8 },
    headStyles: HEAD_STYLES,
    columnStyles: { 1: { halign: 'center' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right', fontStyle: 'bold' } },
    didParseCell: boldTotalRow(mBody, mRows.length > 0)
  });
  y = tableEnd(doc) + 7;

  // 5. Category-wise Report
  addSectionTitle('5. Category-wise Report');
  const report = computeCategoryReport(t.entries);
  const cRows = report.rows;
  const share = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '0.0%');
  const cBody = cRows.length
    ? [
        ...cRows.map(r => [r.category, String(r.count), money(r.inward), money(r.outward), money(r.net), share(r.outward, report.totalOut)]),
        ['TOTAL', String(report.totalCount), money(report.totalIn), money(report.totalOut), money(report.totalNet), share(report.totalOut, report.totalOut)]
      ]
    : [['No Categories', '0', money(0), money(0), money(0), '0.0%']];
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Category', 'Entries', 'Receipt (+)', 'Payment (-)', 'Net Amount', 'Exp Share']],
    body: cBody,
    styles: { fontSize: 7.6, cellPadding: 1.8 },
    headStyles: HEAD_STYLES,
    columnStyles: { 1: { halign: 'center' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } },
    didParseCell: boldTotalRow(cBody, cRows.length > 0)
  });
  y = tableEnd(doc) + 7;

  // 6. Book Collection Summary & Grouped Breakdown
  addSectionTitle('6. Book Collection Summary & Breakdown');
  const bcGrouped = t.validBooks.slice().sort((a, b) => {
    if (a.stream !== b.stream) return a.stream === STREET ? -1 : 1;
    const cmp = compareBookNumbersNatural(a.bookLabel, b.bookLabel);
    return cmp !== 0 ? cmp : String(a.responsible || '').localeCompare(String(b.responsible || ''));
  });
  const bcBody = bcGrouped.length
    ? bcGrouped.map(b => [
        b.stream, b.bookLabel, b.date ? formatDisplayDate(b.date) : '-', b.responsible || '-', money(b.amount), b.remarks || '-', b.streetNames || '-', share(toNum(b.amount), t.totalBookAmt)
      ])
    : [['-', '-', '-', 'No Book Collection data', money(0), '-', '-', '0.0%']];
  if (bcGrouped.length > 0) {
    bcBody.push(['TOTAL', `${t.validBooks.length} Books`, '', `Street: ${money(t.streetAmt)} | Special: ${money(t.specialAmt)}`, money(t.totalBookAmt), '', '', share(t.totalBookAmt, t.totalBookAmt)]);
  }
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Book Type', 'Book No.', 'Date', 'Responsible', 'Total Amount', 'Remarks', 'Street Names', '% Share']],
    body: bcBody,
    styles: { fontSize: 7.0, cellPadding: 1.6 },
    headStyles: HEAD_STYLES,
    columnStyles: { 4: { halign: 'right', fontStyle: 'bold' }, 7: { halign: 'right' } },
    didParseCell: boldTotalRow(bcBody, bcGrouped.length > 0)
  });
  y = tableEnd(doc) + 7;

  // 7. Cheques & NEFT Register (BankBook & CashBook detailed ledgers intentionally excluded)
  addSectionTitle('7. Cheques & NEFT Register');
  const chqBody = t.instruments.length > 0
    ? t.instruments.map((c, idx) => [
        String(idx + 1),
        c.issuedDate ? formatDisplayDate(c.issuedDate) : '-',
        c.type || 'Cheque',
        c.chequeNumber || '-',
        c.payee || '-',
        c.purpose || '-',
        money(c.amount),
        c.clearedDate ? formatDisplayDate(c.clearedDate) : '-',
        c.status || 'Pending'
      ])
    : [['-', '-', '-', '-', 'No Cheques or NEFT records up to this date', '-', money(0), '-', '-']];

  if (t.instruments.length > 0) {
    chqBody.push([
      '',
      'TOTAL',
      `${t.instruments.length} Recs`,
      '',
      `Cleared: ${money(t.clearedAmt)} | Pending: ${money(t.pendingAmt)}`,
      '',
      money(t.instrumentAmt),
      '',
      ''
    ]);
  }

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['#', 'Date', 'Type', 'Ref #', 'Payee / Beneficiary', 'Remarks', 'Amount', 'Cleared', 'Status']],
    body: chqBody,
    styles: { fontSize: 7.2, cellPadding: 1.7 },
    headStyles: HEAD_STYLES,
    columnStyles: { 0: { halign: 'center' }, 6: { halign: 'right', fontStyle: 'bold' } },
    didParseCell: boldTotalRow(chqBody, t.instruments.length > 0)
  });

  // 8. Projection vs actual, once there is a projection for this year
  if (projection && isStarted(projection)) {
    y = tableEnd(doc) + 7;
    addSectionTitle(`8. Expense Projection vs Actual, ${projection.year}`);
    const pBody = reportRows(buildProjectionReport(projection.lines, t.entries)).map(r => r.map((c, i) => {
      if (typeof c !== 'number') return c;
      return i === 3 && c < 0 ? `${money(-c)} over` : money(c);
    }));
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Expense', 'Projected', 'Actual', 'Left']],
      body: pBody,
      styles: { fontSize: 7.6, cellPadding: 1.6 },
      headStyles: HEAD_STYLES,
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
      didParseCell: boldTotalRow(pBody, true)
    });
  }

  drawFooters(doc, `On-Date Summary (${asOfDate})`);

  return doc;
}
