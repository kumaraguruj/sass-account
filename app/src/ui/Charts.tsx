import { useEffect, useRef, useState } from 'react';
import type { Chart as ChartInstance, ChartConfiguration } from 'chart.js';
import { toNum } from '../core/format';
import type { Totals } from '../core/totals';
import type { AppState } from '../core/types';
import { useMoney } from './shared';

const EMPTY_COLOR = '#e2e8f0';
const CATEGORY_COLORS = ['#0f766e', '#d97706', '#0891b2', '#e11d48', '#4f46e5', '#059669', '#64748b'];

/** Draws a chart, and draws it again only when `dataKey` changes, so a background pull with no news does not replay the animation. */
function ChartCanvas({ id, dataKey, config }: { id: string; dataKey: string; config: () => ChartConfiguration }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const configRef = useRef(config);
  configRef.current = config;
  const [hasFailed, setHasFailed] = useState(false);
  useEffect(() => {
    let chart: ChartInstance | undefined;
    let isUnmounted = false;
    import('chart.js/auto').then(({ default: Chart }) => {
      if (!isUnmounted && canvasRef.current?.getContext('2d')) chart = new Chart(canvasRef.current, configRef.current());
      setHasFailed(false);
    }).catch((err: unknown) => {
      console.error('Chart failed to load:', err);
      setHasFailed(true);
    });
    return () => {
      isUnmounted = true;
      chart?.destroy();
    };
  }, [dataKey]);
  return (
    <div className="h-56 sm:h-64 w-full relative">
      <canvas id={id} ref={canvasRef} />
      {hasFailed && <p className="absolute inset-0 flex items-center justify-center text-xs text-slate-400">The chart could not be loaded.</p>}
    </div>
  );
}

/** The six largest payment categories, with the rest as one slice. */
function topExpenses(entries: AppState['entries']): { slices: [string, number][]; total: number } {
  const byCategory = new Map<string, number>();
  for (const e of entries) {
    if (e.type !== 'OUTWARD') continue;
    const category = String(e.category || '').trim() || 'Uncategorized';
    byCategory.set(category, (byCategory.get(category) ?? 0) + toNum(e.amount));
  }
  const sorted = Array.from(byCategory).sort((a, b) => b[1] - a[1]);
  const other = sorted.slice(6).reduce((s, [, v]) => s + v, 0);
  return {
    slices: [...sorted.slice(0, 6), ...(other > 0 ? [['Other Categories', other] as [string, number]] : [])],
    total: sorted.reduce((s, [, v]) => s + v, 0)
  };
}

export function Charts({ entries, totals: t }: { entries: AppState['entries']; totals: Totals }) {
  const money = useMoney();
  const { slices, total } = topExpenses(entries);
  const hasData = slices.length > 0 && total > 0;
  const bars = [t.bankBal, t.cashBal, t.totalBookAmt, t.neftAmt, t.pendingAmt];

  const expenseConfig = (): ChartConfiguration<'doughnut'> => ({
    type: 'doughnut',
    data: {
      labels: hasData ? slices.map(([name]) => name) : ['No Payments Yet'],
      datasets: [{
        data: hasData ? slices.map(([, v]) => v) : [1],
        backgroundColor: hasData ? CATEGORY_COLORS : [EMPTY_COLOR],
        borderWidth: 2,
        borderColor: '#ffffff'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      plugins: {
        legend: { position: 'right', labels: { boxWidth: 11, font: { size: 11 } } },
        tooltip: {
          callbacks: {
            label: ({ label, parsed }) => (hasData ? ` ${label}: ${money(parsed)} (${((parsed / total) * 100).toFixed(1)}%)` : ' No payments recorded')
          }
        }
      }
    }
  });

  const balanceConfig = (): ChartConfiguration<'bar'> => ({
    type: 'bar',
    data: {
      labels: ['Bank Bal', 'Cash Bal', 'Book Col', 'NEFT', 'Pending'],
      datasets: [{
        label: 'Amount', data: bars, backgroundColor: ['#0f766e', '#10b981', '#0891b2', '#0284c7', '#d97706'].map((c, i) => ((bars[i] ?? 0) < 0 ? '#e11d48' : c)), borderRadius: 8, maxBarThickness: 42
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: ({ parsed }) => ` ${money(parsed.y ?? 0)}` } } },
      scales: {
        y: { beginAtZero: true, grid: { color: 'rgba(148, 163, 184, 0.16)' }, ticks: { font: { size: 11 }, callback: v => money(v) } },
        x: { grid: { display: false }, ticks: { font: { size: 11 } } }
      }
    }
  });

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
      <div className="bg-white rounded-2xl border border-stone-200/80 shadow-soft p-5">
        <div className="flex items-start justify-between gap-2 mb-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">Expense Breakdown by Category</h2>
            <p className="text-xs text-slate-500">Top payment categories across BankBook &amp; CashBook</p>
          </div>
          <span id="catChartTotalBadge" className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 tabular-nums">{money(total)}</span>
        </div>
        <ChartCanvas id="categoryChartCanvas" dataKey={JSON.stringify([slices, money(0)])} config={expenseConfig as () => ChartConfiguration} />
      </div>
      <div className="bg-white rounded-2xl border border-stone-200/80 shadow-soft p-5">
        <div className="flex items-start justify-between gap-2 mb-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">Balances, Collections &amp; Instruments</h2>
            <p className="text-xs text-slate-500">Distribution across Bank, Cash, Book Collections, NEFT &amp; Pending</p>
          </div>
          <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800">Overview</span>
        </div>
        <ChartCanvas id="liquidityChartCanvas" dataKey={JSON.stringify([bars, money(0)])} config={balanceConfig as () => ChartConfiguration} />
      </div>
    </div>
  );
}
