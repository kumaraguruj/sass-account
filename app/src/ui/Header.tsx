import logoUrl from '../assets/logo.png';
import type { Currency, ViewKey } from '../core/types';
import { update, useAppState } from '../store/appStore';
import { isSignedIn, useSession } from '../store/sessionStore';
import { openModal, toggleBanner, useUi } from '../store/uiStore';
import { pull } from '../sync/engine';
import { ConnectionAlert } from './ConnectionAlert';
import { booksYear } from './exports';
import { ValidationNotice } from './ValidationNotice';
import { useHub } from './useHub';
import { useSyncStatus, type SyncStatus } from '../sync/status';

const CURRENCIES: [Currency, string][] = [['INR', '₹ INR'], ['USD', '$ USD'], ['EUR', '€ EUR']];
/** Phones show the short name, so that the tabs fit. */
const TABS: [key: ViewKey, name: string, shortName: string][] = [
  ['dashboard', 'Executive Dashboard', 'Dashboard'], ['bankbook', 'BankBook', 'Bank'], ['cashbook', 'CashBook', 'Cash'],
  ['cheques', 'Cheque Tracker', 'Cheques'], ['projection', 'Projection', 'Plan'], ['hub', 'Predictive Hub', 'Hub'], ['import-export', 'Import / Export CSV', 'Import']
];
const TONES: Record<SyncStatus['tone'], string> = {
  idle: 'bg-white/10 border-white/15 text-teal-100',
  ok: 'bg-emerald-500/20 border-emerald-400/30 text-emerald-100',
  busy: 'bg-sky-500/20 border-sky-400/30 text-sky-100',
  warn: 'bg-amber-400/20 border-amber-300/40 text-amber-100',
  error: 'bg-rose-500/30 border-rose-400/50 text-rose-50'
};

function SyncIcon({ size }: { size: string }) {
  const isPulling = useSession(s => s.isPulling);
  return <span className={`sync-icon inline-block ${size} leading-none${isPulling ? ' animate-spin' : ''}`}>↻</span>;
}

/** How many findings need a look. Tidying up is not counted, so the number can reach zero. */
function HubCount({ isActive }: { isActive: boolean }) {
  const { fix, check } = useHub().counts;
  const count = fix + check;
  if (!count) return null;
  return <span id="hubCount" className={`ml-1 sm:ml-1.5 inline-block min-w-[18px] px-1 rounded-full text-center text-[11px] leading-[18px] font-bold tabular-nums ${isActive ? 'bg-amber-100 text-amber-950' : 'bg-amber-400 text-slate-950'}`}>{count}<span className="sr-only"> to look at</span></span>;
}

function Chevron({ isDown }: { isDown: boolean }) {
  return (
    <svg className={`banner-chevron w-4 h-4 transition-transform${isDown ? ' rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
    </svg>
  );
}

export function Header() {
  const view = useAppState(s => s.activeView);
  const currency = useAppState(s => s.currency);
  const lastRefreshed = useAppState(s => s.lastRefreshed);
  const connected = useSession(s => isSignedIn(s));
  const isBannerHidden = useUi(s => s.isBannerHidden);
  const status = useSyncStatus();
  const year = useAppState(booksYear);
  return (
    <header className="bg-gradient-to-r from-[#0c2d2c] via-[#113f3c] to-[#1c2e35] text-white shadow-lg border-b border-white/10 sticky top-0 z-30">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2.5 sm:py-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 sm:gap-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start sm:items-center gap-2.5 sm:gap-3.5 min-w-0">
              <img src={logoUrl} alt="" width="137" height="137" className="w-11 h-11 sm:w-16 sm:h-16 shrink-0" />
              <div className="min-w-0">
                <h1 className="text-base sm:text-2xl font-extrabold tracking-tight text-white leading-snug break-words">Sri Ayyappa Swamy Seva Sangam</h1>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 mt-1 text-[11px] sm:text-xs">
                  <p className="hidden sm:block text-teal-200/85">Komaleeswaranpet, Chennai - 600 002 · Income &amp; Expenses - {year} · Chronological Order</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button id="syncStatePill" type="button" aria-haspopup="dialog" aria-controls="activityModal" title={`${status.detail} Click for recent activity.`} className={`px-2.5 py-0.5 rounded-full border cursor-pointer hover:bg-white/20 transition ${TONES[status.tone]}`} onClick={() => openModal({ kind: 'activity' })}>{status.text}</button>
                    <span id="oauthStatusBadge" className={`px-2.5 py-0.5 rounded-full border ${connected ? 'bg-emerald-500/20 border-emerald-400/30 text-emerald-100' : 'bg-white/10 border-white/15 text-teal-200'}`}>{connected ? 'OAuth Connected' : 'Read-Only'}</span>
                  </div>
                </div>
              </div>
            </div>
            <div className="flex lg:hidden items-center gap-1.5 shrink-0">
              <button id="btnManualSyncMobile" onClick={() => void pull()} type="button" title="Sync Now" aria-label="Sync Now" className="min-w-[40px] min-h-[40px] rounded-xl bg-white/10 hover:bg-white/20 active:bg-white/25 text-white border border-white/15 backdrop-blur-sm transition cursor-pointer flex items-center justify-center">
                <SyncIcon size="text-base" />
              </button>
              <button id="btnToggleBannerMobile" onClick={toggleBanner} type="button" title="Toggle status banner" aria-label="Toggle status banner" className="min-w-[40px] min-h-[40px] rounded-xl bg-white/10 hover:bg-white/20 active:bg-white/25 text-white border border-white/15 backdrop-blur-sm transition cursor-pointer flex items-center justify-center">
                <Chevron isDown={isBannerHidden} />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-2">
            <select id="currencySelect" value={currency} onChange={e => update({ currency: e.target.value as Currency })} aria-label="Currency" className="min-h-[40px] bg-white/10 hover:bg-white/15 text-white text-xs sm:text-sm font-medium border border-white/15 rounded-xl px-2.5 sm:px-3 py-2 focus:outline-none focus:ring-2 focus:ring-amber-400 cursor-pointer">
                {CURRENCIES.map(([value, label]) => <option key={value} value={value} className="text-slate-900">{label}</option>)}
            </select>
            <button id="btnContraTransfer" onClick={() => openModal({ kind: 'contra' })} type="button" className="min-h-[40px] bg-white/10 hover:bg-white/20 active:bg-white/25 text-white text-xs sm:text-sm font-medium px-3 sm:px-3.5 py-2 rounded-xl border border-white/15 backdrop-blur-sm transition cursor-pointer truncate">Contra Transfer</button>
            <button id="btnNewEntry" onClick={() => openModal({ kind: 'entry', entry: null, book: view === 'cashbook' ? 'Cash' : 'Bank' })} type="button" className="min-h-[40px] bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 active:from-amber-600 active:to-orange-600 text-slate-950 text-xs sm:text-sm font-bold px-3.5 sm:px-4 py-2 rounded-xl shadow-md shadow-amber-950/25 transition cursor-pointer truncate">+ New Entry</button>
          </div>
        </div>
        <nav aria-label="Primary Navigation" className="mt-2.5 sm:mt-4 pt-2 sm:pt-3 border-t border-white/10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
          <div className="flex items-center sm:gap-2 overflow-x-auto no-scrollbar pb-0.5 -mx-1 px-1">
            {TABS.map(([key, name, shortName]) => (
                <button
                  key={key}
                  data-nav={key}
                  type="button"
                  aria-current={view === key ? 'page' : undefined}
                  className={`nav-tab grow sm:grow-0 shrink-0 min-h-[40px] sm:min-h-[36px] px-1 sm:px-3.5 py-1.5 rounded-xl text-xs sm:text-sm cursor-pointer transition ${view === key ? 'font-semibold bg-white text-teal-950 shadow-sm' : 'font-medium text-teal-100/90 hover:bg-white/10'}`}
                  onClick={() => update({ activeView: key })}
                >
                  <span className="sm:hidden">{shortName}</span>
                  <span className="hidden sm:inline">{name}</span>
                  {key === 'hub' && <HubCount isActive={view === key} />}
                </button>
              ))}
          </div>
          <div className="hidden lg:flex items-center justify-end gap-2 text-xs text-teal-200/90">
            <div className="flex items-center gap-2">
              <span id="lastRefreshedLabel" className="text-teal-200/80">Last synced: {lastRefreshed}</span>
              {' '}
              <button id="btnManualSync" onClick={() => void pull()} type="button" title="Pull latest from Google Sheet (↻)" aria-label="Pull latest from Google Sheet" className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/15 transition cursor-pointer flex items-center gap-1">
                <SyncIcon size="text-sm" />
              </button>
              {' '}
              <button id="btnToggleBanner" onClick={toggleBanner} type="button" title="Collapse or expand status banner" aria-label="Collapse or expand status banner" className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/15 transition cursor-pointer">
                <Chevron isDown={isBannerHidden} />
              </button>
            </div>
          </div>
        </nav>
      </div>
      <ConnectionAlert />
      <ValidationNotice />
    </header>
  );
}
