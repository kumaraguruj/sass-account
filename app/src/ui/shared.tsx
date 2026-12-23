import { useCallback, type ComponentProps, type ReactNode } from 'react';
import { formatMoney, formatMonthLabel } from '../core/format';
import { useAppState } from '../store/appStore';

const FOCUS = 'focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-600';
/** Search boxes and dropdowns above a table. */
export const FILTER = `min-h-[42px] w-full px-3.5 py-2 rounded-xl border border-stone-200 bg-stone-50/60 focus:bg-white text-sm ${FOCUS} transition`;
/** Fields in a pop-up form. */
export const FIELD = `min-h-[42px] w-full px-3 py-2 rounded-xl border border-stone-200 bg-stone-50/60 focus:bg-white text-sm ${FOCUS}`;
/** Filters on the white dashboard cards. */
export const CARD_FILTER = `rounded-xl bg-white border border-stone-200 shadow-sm ${FOCUS}`;
export const TABLE_HEAD = 'sticky-head border-b border-slate-200/80 text-[11px] uppercase tracking-wider text-slate-500';

/** Formats an amount in the chosen currency. */
export function useMoney(): (amount: unknown) => string {
  const currency = useAppState(s => s.currency);
  return useCallback(amount => formatMoney(amount, currency), [currency]);
}

/** The selected option, or ALL when it no longer exists. */
export const validOption = (value: string, options: string[]): string => (options.includes(value) ? value : 'ALL');

/** A dropdown of periods found in the data. */
export function PeriodSelect({ periods, allLabel, onPick, ...props }: { periods: string[]; allLabel: string; onPick: (v: string) => void } & Omit<ComponentProps<'select'>, 'onChange'>) {
  return (
    <select {...props} onChange={e => onPick(e.target.value)}>
      <option value="ALL">{allLabel}</option>
      {periods.map(p => <option key={p} value={p}>{formatMonthLabel(p)}</option>)}
    </select>
  );
}

type Column = string | [label: string, align: 'text-right' | 'text-center'];

export function TableHead({ id, columns, cell }: { id?: string; columns: Column[]; cell: string }) {
  return (
    <thead id={id} className={TABLE_HEAD}>
      <tr>
        {columns.map(c => {
          const [label, align] = typeof c === 'string' ? [c, ''] : c;
          return <th key={label} className={`${cell} ${align} font-semibold`}>{label}</th>;
        })}
      </tr>
    </thead>
  );
}

export function EmptyRow({ span, children }: { span: number; children: ReactNode }) {
  return <tr><td colSpan={span} className="py-8 text-center text-slate-400">{children}</td></tr>;
}

export function EmptyCards({ children }: { children: ReactNode }) {
  return <div className="text-center text-xs text-slate-400 py-6">{children}</div>;
}

const LINK_COLORS = { teal: 'text-teal-700', rose: 'text-rose-600', amber: 'text-amber-700', emerald: 'text-emerald-700' };

/** An Edit, Delete or status button in a table row. index.css sizes it through its data attribute. */
export function RowAction({ color, className = '', ...props }: { color: keyof typeof LINK_COLORS } & ComponentProps<'button'>) {
  // The space keeps neighbouring actions apart.
  return <><button type="button" className={`text-xs font-semibold ${LINK_COLORS[color]} hover:underline cursor-pointer ${className}`} {...props} />{' '}</>;
}

export const typeBadge = (type: string): string => (type === 'NEFT' ? 'bg-cyan-50 text-cyan-800' : 'bg-stone-100 text-slate-700');
export const statusBadge = (status: string): string => (status === 'Cleared' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800');
