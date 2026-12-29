import { BACKUP_HEADERS, buildBackupRows } from '../core/backup';
import { downloadCsvFile } from '../core/csv';
import { toNum, todayIso } from '../core/format';
import { reportRows, type ProjectionReport } from '../core/projection';
import { reconciliationRows, type Reconciliation } from '../core/reconcile';
import { buildStatement, statementCells } from '../core/statement';
import { computeBookLedger, computeCategoryReport, getCombinedChequeTrackerRecords, type CategoryFilter } from '../core/totals';
import type { AppState, Book } from '../core/types';
import { yearOfBooks } from '../core/yearEnd';
import { getState } from '../store/appStore';
import { showToast } from '../store/uiStore';

/** The year in headings and file names: the one the books open in, as in the sheet's own title. */
export const booksYear = (state: Pick<AppState, 'booksStart' | 'entries'> = getState()): string => String(yearOfBooks(state, todayIso()).startYear);

export function exportBookCsv(book: Book): void {
  downloadCsvFile(
    ['Date', 'Particular', 'Category', 'Reference', 'Receipt (+)', 'Payment (-)', 'Running Balance'],
    computeBookLedger(getState(), book).map(r => [
      r.date, r.particular, r.category, r.reference, r.type === 'INWARD' ? r.amount : '', r.type === 'OUTWARD' ? r.amount : '', r.balance
    ]),
    `${book}Book_${booksYear()}.csv`
  );
  showToast(`${book}Book CSV exported.`);
}

export function exportChequesCsv(): void {
  downloadCsvFile(
    ['Date', 'Type', 'Ref #', 'Payee', 'Remarks', 'Amount', 'Cleared Date', 'Status'],
    getCombinedChequeTrackerRecords(getState()).all.map(c => [c.issuedDate, c.type, c.chequeNumber, c.payee, c.purpose, c.amount, c.clearedDate, c.status]),
    `Cheques_NEFT_${booksYear()}.csv`
  );
  showToast('Cheques & NEFT CSV exported.');
}

export function exportReconciliationCsv(r: Reconciliation): void {
  downloadCsvFile(['Item', 'Payee', 'Date', 'Cleared Date', 'Amount'], reconciliationRows(r), `Bank_Reconciliation_${r.asOn}.csv`);
  showToast('Bank reconciliation CSV exported.');
}

export function exportCollectionsCsv(): void {
  downloadCsvFile(
    ['Book Type', 'Book Number', 'Date', 'Responsible', 'Total Amount', 'Remarks', 'Street Names'],
    getState().bookCollections.map(b => [b.stream, b.bookLabel, b.date, b.responsible, toNum(b.amount), b.remarks, b.streetNames]),
    `Book_Collections_${booksYear()}.csv`
  );
  showToast('Book Collection CSV exported.');
}

export function exportAllLedgersCsv(): void {
  downloadCsvFile(
    ['Date', 'Book', 'Type', 'Particular', 'Category', 'Reference', 'Amount'],
    getState().entries.map(e => [e.date, e.book, e.type, e.particular, e.category, e.reference, toNum(e.amount)]),
    `All_Ledgers_${booksYear()}.csv`
  );
  showToast('All ledgers CSV exported.');
}

export function exportCategoryCsv(filter: CategoryFilter): void {
  const { rows, totalOut } = computeCategoryReport(getState().entries, filter);
  downloadCsvFile(
    ['Category', 'Entries', 'Receipt (+)', 'Payment (-)', 'Net Amount', 'Expense Share %'],
    rows.map(r => [r.category, r.count, r.inward, r.outward, r.net, totalOut > 0 ? ((r.outward / totalOut) * 100).toFixed(1) : '0.0']),
    `category_wise_report_${booksYear()}.csv`
  );
  showToast('Category-wise report CSV downloaded.');
}

export function exportIncomeExpenseCsv(period: string): void {
  downloadCsvFile(
    ['Receipts', 'Amount', 'Payments', 'Amount'],
    statementCells(buildStatement(getState(), period)).map(l => l.cells),
    `income_expenses_${period === 'ALL' ? booksYear() : period}.csv`
  );
  showToast('Income and expenses CSV downloaded.');
}

export function exportProjectionCsv(report: ProjectionReport, year: string): void {
  downloadCsvFile(['Expense', 'Projected', 'Actual', 'Left (minus = over)'], reportRows(report), `projection_vs_actual_${year}.csv`);
  showToast('Projection vs actual CSV downloaded.');
}

export function exportBackupCsv(): void {
  downloadCsvFile(BACKUP_HEADERS, buildBackupRows(getState()), `sass_full_backup_${todayIso()}.csv`);
  showToast('Full CSV backup downloaded.');
}
