import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable/es';
import type { BookReport } from '../core/bookReport';
import { formatDisplayDate, formatMoneyPdf, getEntryPeriod, plural } from '../core/format';
import type { Currency } from '../core/types';
import { drawBanner, drawFooters, HEAD_STYLES, MARGIN } from './letterhead';

// BankBook or CashBook as a table. This module loads only when a PDF is asked for.

/** The PDF's built-in font has only Western letters. Others would come out as wrong letters, so they become "?". */
export const pdfText = (text: string): string => text
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—−]/g, '-').replace(/…/g, '...').replace(/₹\s*/g, 'Rs. ')
  .replace(/\s+/g, ' ')
  .replace(/[^\x20-\x7e\xa0-\xff]+/g, '?');

/** "01-Apr-2026 to 30-Dec-2026", from the rows that have a readable date. */
function dateRange({ rows }: BookReport): string {
  const dates = rows.map(r => r.date).filter(d => getEntryPeriod(d) !== 'Undated').map(formatDisplayDate);
  if (!dates.length) return 'No dated entries';
  return dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} to ${dates.at(-1)}`;
}

export function buildBookPdf(report: BookReport, year: string, currency: Currency): jsPDF {
  const { book, rows, received, paid, balances, filters } = report;
  const money = (amount: number) => formatMoneyPdf(amount, currency);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const width = doc.internal.pageSize.getWidth() - MARGIN * 2;
  const name = `${book} Book`;

  drawBanner(doc, `${name} - ${year}`, `${name} Ledger (${dateRange(report)})`);
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  const shown = filters.length ? `Showing: ${filters.map(pdfText).join('  |  ')}` : 'Showing: all entries';
  const lines: string[] = doc.splitTextToSize(`${shown}  (${rows.length} ${plural(rows.length, 'entry', 'entries')})`, width);
  doc.text(lines, MARGIN, 34);

  const span = (label: string) => ({ content: label, colSpan: 4 });
  const bold = { fontStyle: 'bold' as const, fillColor: [241, 245, 249] as [number, number, number] };
  autoTable(doc, {
    startY: 34 + lines.length * 3.7,
    margin: { left: MARGIN, right: MARGIN, top: 14, bottom: 14 },
    head: [['Date', 'Particular', 'Category', 'Reference', 'Receipt (+)', 'Payment (-)', 'Balance']],
    body: [
      ...(balances ? [[{ ...span('Opening Balance'), styles: bold }, { content: '', styles: bold }, { content: '', styles: bold }, { content: money(balances.opening), styles: bold }]] : []),
      ...rows.map(r => [
        pdfText(formatDisplayDate(r.date)), pdfText(r.particular || '-'), pdfText(r.category || '-'), pdfText(r.reference || '-'),
        r.type === 'INWARD' ? money(r.amount) : '', r.type === 'OUTWARD' ? money(r.amount) : '', money(r.balance)
      ])
    ],
    foot: [[span(balances ? 'Total and Closing Balance' : 'Total of the entries shown'), money(received), money(paid), balances ? money(balances.closing) : '']],
    showFoot: 'lastPage',
    rowPageBreak: 'avoid',
    styles: { fontSize: 7.6, cellPadding: 1.6, overflow: 'linebreak' },
    headStyles: HEAD_STYLES,
    footStyles: { fillColor: [226, 232, 240], textColor: [15, 23, 42], fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 19 }, 2: { cellWidth: 28 }, 3: { cellWidth: 28 }, 4: { cellWidth: 24 }, 5: { cellWidth: 24 }, 6: { cellWidth: 25 } },
    didParseCell: ({ column, cell }) => { if (column.index >= 4) cell.styles.halign = 'right'; }
  });

  drawFooters(doc, `${name} ${year}`);
  return doc;
}
