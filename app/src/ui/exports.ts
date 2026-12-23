import { BACKUP_HEADERS, buildBackupRows } from '../core/backup';
import { downloadCsvFile } from '../core/csv';
import { toNum, todayIso } from '../core/format';
import { computeIncomeExpense } from '../core/incomeExpense';
import { computeBookLedger, computeCategoryReport, getCombinedChequeTrackerRecords, type CategoryFilter } from '../core/totals';
import type { Book } from '../core/types';
import { getState } from '../store/appStore';
import { showToast } from '../store/uiStore';

export function exportBookCsv(book: Book): void {
  downloadCsvFile(
    ['Date', 'Particular', 'Category', 'Reference', 'Receipt (+)', 'Payment (-)', 'Running Balance'],
    computeBookLedger(getState(), book).map(r => [
      r.date, r.particular, r.category, r.reference, r.type === 'INWARD' ? r.amount : '', r.type === 'OUTWARD' ? r.amount : '', r.balance
    ]),
    `${book}Book_2026.csv`
  );
  showToast(`${book}Book CSV exported.`);
}

export function exportChequesCsv(): void {
  downloadCsvFile(
    ['Date', 'Type', 'Ref #', 'Payee', 'Remarks', 'Amount', 'Cleared Date', 'Status'],
    getCombinedChequeTrackerRecords(getState()).all.map(c => [c.issuedDate, c.type, c.chequeNumber, c.payee, c.purpose, c.amount, c.clearedDate, c.status]),
    'Cheques_NEFT_2026.csv'
  );
  showToast('Cheques & NEFT CSV exported.');
}

export function exportCollectionsCsv(): void {
  downloadCsvFile(
    ['Book Type', 'Book Number', 'Date', 'Responsible', 'Total Amount', 'Remarks', 'Street Names'],
    getState().bookCollections.map(b => [b.stream, b.bookLabel, b.date, b.responsible, toNum(b.amount), b.remarks, b.streetNames]),
    'Book_Collections_2026.csv'
  );
  showToast('Book Collection CSV exported.');
}

export function exportAllLedgersCsv(): void {
  downloadCsvFile(
    ['Date', 'Book', 'Type', 'Particular', 'Category', 'Reference', 'Amount'],
    getState().entries.map(e => [e.date, e.book, e.type, e.particular, e.category, e.reference, toNum(e.amount)]),
    'All_Ledgers_2026.csv'
  );
  showToast('All ledgers CSV exported.');
}

export function exportCategoryCsv(filter: CategoryFilter): void {
  const { rows, totalOut } = computeCategoryReport(getState().entries, filter);
  downloadCsvFile(
    ['Category', 'Entries', 'Receipt (+)', 'Payment (-)', 'Net Amount', 'Expense Share %'],
    rows.map(r => [r.category, r.count, r.inward, r.outward, r.net, totalOut > 0 ? ((r.outward / totalOut) * 100).toFixed(1) : '0.0']),
    'category_wise_report_2026.csv'
  );
  showToast('Category-wise report CSV downloaded.');
}

export function exportIncomeExpenseCsv(period: string): void {
  const s = computeIncomeExpense(getState().entries, period);
  const share = (part: number, whole: number) => (whole > 0 ? ((part / whole) * 100).toFixed(1) : '0.0');
  downloadCsvFile(
    ['Type', 'Category', 'Entries', 'Amount', 'Share %'],
    [
      ...s.incomeCategories.map(c => ['Income', c.category, c.entries.length, c.amount, share(c.amount, s.income)]),
      ['Income', 'Total', s.incomeCategories.reduce((n, c) => n + c.entries.length, 0), s.income, ''],
      ...s.expenseCategories.map(c => ['Expense', c.category, c.entries.length, c.amount, share(c.amount, s.expense)]),
      ['Expense', 'Total', s.expenseCategories.reduce((n, c) => n + c.entries.length, 0), s.expense, ''],
      [s.surplus < 0 ? 'Shortfall' : 'Surplus', '', '', s.surplus, '']
    ],
    `income_expenses_${period === 'ALL' ? '2026' : period}.csv`
  );
  showToast('Income and expenses CSV downloaded.');
}

export function exportBackupCsv(): void {
  downloadCsvFile(BACKUP_HEADERS, buildBackupRows(getState()), `sass_full_backup_${todayIso()}.csv`);
  showToast('Full CSV backup downloaded.');
}
