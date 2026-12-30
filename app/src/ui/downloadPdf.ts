import { bookPdfName, buildBookReport, NO_FILTER, type BookFilter } from '../core/bookReport';
import { formatDisplayDate, normalizeDateStr, plural, todayIso } from '../core/format';
import type { AppState, Book, LedgerRow } from '../core/types';
import { yearOfBooks } from '../core/yearEnd';
import { getState } from '../store/appStore';
import { getProjection } from '../store/projectionStore';
import { getPdfDate, showToast } from '../store/uiStore';
import { booksYear } from './exports';

/** Today, or the newest record's date if that is later. */
export function defaultPdfDate(state: AppState): string {
  const dates = [...state.entries.map(e => e.date), ...state.cheques.map(c => c.issuedDate)].map(normalizeDateStr);
  return dates.reduce((max, d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) && d > max ? d : max), todayIso());
}

/** A chart as a picture on white, since its canvas is transparent. */
function captureChart(canvasId: string): string | null {
  const source = document.getElementById(canvasId);
  if (!(source instanceof HTMLCanvasElement) || !source.width || !source.height) return null;
  const copy = document.createElement('canvas');
  copy.width = source.width;
  copy.height = source.height;
  const ctx = copy.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, copy.width, copy.height);
  ctx.drawImage(source, 0, 0);
  return copy.toDataURL('image/png');
}

export async function downloadPdf(): Promise<void> {
  const state = getState();
  const asOfDate = (getPdfDate() ?? defaultPdfDate(state)) || todayIso();
  const { saved } = getProjection();
  const projection = saved?.year === yearOfBooks(state, todayIso()).label ? saved : null;
  try {
    const { buildSummaryPdf } = await import('../pdf/summaryPdf');
    buildSummaryPdf(state, asOfDate, { category: captureChart('categoryChartCanvas'), balances: captureChart('liquidityChartCanvas') }, projection)
      .save(`SASS_OnDate_Summary_${asOfDate}.pdf`);
    showToast(`Downloaded PDF summary as of ${formatDisplayDate(asOfDate)}.`);
  } catch (err) {
    console.error('downloadPdf:', err);
    showToast('Could not create the PDF. Check your connection and try again.');
  }
}

/** The entries that the BankBook or CashBook screen shows, on all of its pages. Without `rows`, the whole book. */
export async function downloadBookPdf(book: Book, filter: BookFilter = NO_FILTER, rows?: LedgerRow[]): Promise<void> {
  const state = getState();
  const report = buildBookReport(state, book, filter, rows);
  const year = booksYear(state);
  try {
    const { buildBookPdf } = await import('../pdf/bookPdf');
    buildBookPdf(report, year, state.currency).save(bookPdfName(book, year, filter));
    const count = `${report.rows.length} ${plural(report.rows.length, 'entry', 'entries')}`;
    showToast(`Downloaded ${book}Book PDF: ${report.filters.length ? `the ${count} shown by your filters` : `all ${count}`}.`);
  } catch (err) {
    console.error('downloadBookPdf:', err);
    showToast('Could not create the PDF. Check your connection and try again.');
  }
}
