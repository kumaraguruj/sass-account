import type { Currency } from './types';

export function toNum(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  let s = String(v ?? '').trim();
  if (!s || s === '-' || s === '—' || s.toLowerCase() === 'nil') return 0;
  s = s.replace(/^(?:rs\.?|inr|₹|\$|€)\s*/i, '').replace(/\/-$/i, '').replace(/,/g, '').trim();
  const isParenNeg = /^\(.*\)$/.test(s);
  const cleaned = s.replace(/[^0-9.-]/g, '');
  const n = parseFloat(cleaned);
  if (Number.isNaN(n)) return 0;
  return isParenNeg ? -Math.abs(n) : n;
}

export function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function normalizeDateStr(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  // Google gviz Date(YYYY,M,D) format (0-indexed month)
  const gviz = s.match(/^Date\(\s*(\d{4})\s*,\s*(\d{1,2})\s*,\s*(\d{1,2})/);
  if (gviz) {
    const y = gviz[1];
    const m = String(parseInt(gviz[2], 10) + 1).padStart(2, '0');
    const d = String(parseInt(gviz[3], 10)).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  // YYYY-MM-DD or YYYY/MM/DD
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    const y = iso[1];
    let a = parseInt(iso[2], 10), b = parseInt(iso[3], 10);
    if (a > 12 && b <= 12) { const tmp = a; a = b; b = tmp; }
    if (a >= 1 && a <= 12 && b >= 1 && b <= 31) {
      return `${y}-${String(a).padStart(2, '0')}-${String(b).padStart(2, '0')}`;
    }
  }
  // DD/MM/YYYY or DD-MM-YYYY or MM/DD/YYYY
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (dmy) {
    const p1 = parseInt(dmy[1], 10);
    const p2 = parseInt(dmy[2], 10);
    const y = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    let day, month;
    if (p1 > 12 && p2 <= 12) {
      day = p1; month = p2;
    } else if (p2 > 12 && p1 <= 12) {
      month = p1; day = p2;
    } else {
      // Default DD/MM/YYYY (Indian format)
      day = p1; month = p2;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  // DD-Mmm-YYYY or Mmm DD, YYYY
  const monthMap: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const dMonY = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3,9})[\s,-]+(\d{2,4})$/);
  if (dMonY) {
    const mon = monthMap[dMonY[2].slice(0, 3).toLowerCase()];
    if (mon) {
      const y = dMonY[3].length === 2 ? `20${dMonY[3]}` : dMonY[3];
      return `${y}-${String(mon).padStart(2, '0')}-${String(parseInt(dMonY[1], 10)).padStart(2, '0')}`;
    }
  }
  const monDY = s.match(/^([A-Za-z]{3,9})[\s-]+(\d{1,2})[\s,-]+(\d{2,4})$/);
  if (monDY) {
    const mon = monthMap[monDY[1].slice(0, 3).toLowerCase()];
    if (mon) {
      const y = monDY[3].length === 2 ? `20${monDY[3]}` : monDY[3];
      return `${y}-${String(mon).padStart(2, '0')}-${String(parseInt(monDY[2], 10)).padStart(2, '0')}`;
    }
  }
  return s;
}

export const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatMonthLabel(ym: string): string {
  if (!ym || ym === 'Undated') return 'Undated';
  const m = String(ym).match(/^(\d{4})-(\d{2})$/);
  if (!m) return String(ym);
  const idx = parseInt(m[2], 10) - 1;
  if (idx < 0 || idx > 11) return String(ym);
  return `${SHORT_MONTHS[idx]}-${m[1]}`;
}

export function formatDisplayDate(dateStr: unknown): string {
  const norm = normalizeDateStr(dateStr);
  const m = norm.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return norm || '-';
  const idx = parseInt(m[2], 10) - 1;
  if (idx < 0 || idx > 11) return norm;
  return `${m[3]}-${SHORT_MONTHS[idx]}-${m[1]}`;
}

export function getEntryPeriod(dateStr: unknown): string {
  const norm = normalizeDateStr(dateStr);
  const m = norm.match(/^(\d{4})-(\d{2})-\d{2}$/);
  if (!m) return 'Undated';
  const mo = parseInt(m[2], 10);
  if (mo < 1 || mo > 12) return 'Undated';
  return `${m[1]}-${m[2]}`;
}

/** Distinct periods in order, with undated rows last. */
export function sortedPeriods(dates: unknown[]): string[] {
  return Array.from(new Set(dates.map(getEntryPeriod))).sort(comparePeriods);
}

export function comparePeriods(a: string, b: string): number {
  if (a === 'Undated') return 1;
  if (b === 'Undated') return -1;
  return a.localeCompare(b);
}

function getCurrencyMeta(currency: Currency) {
  if (currency === 'USD') return { symbol: '$', pdfSymbol: '$', locale: 'en-US' };
  if (currency === 'EUR') return { symbol: '€', pdfSymbol: 'EUR ', locale: 'de-DE' };
  return { symbol: '₹', pdfSymbol: 'Rs. ', locale: 'en-IN' };
}

export function formatMoney(amount: unknown, currency: Currency): string {
  const { symbol, locale } = getCurrencyMeta(currency);
  const num = toNum(amount);
  const sign = num < 0 ? '-' : '';
  return `${sign}${symbol}${Math.abs(num).toLocaleString(locale, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function formatMoneyPdf(amount: unknown, currency: Currency): string {
  const { pdfSymbol, locale } = getCurrencyMeta(currency);
  const num = toNum(amount);
  const sign = num < 0 ? '-' : '';
  return `${sign}${pdfSymbol}${Math.abs(num).toLocaleString(locale, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function formatClock(ts: number): string {
  return new Date(ts).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

export function localTimestamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);
