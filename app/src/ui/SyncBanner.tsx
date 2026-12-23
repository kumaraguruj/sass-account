import { useState } from 'react';
import { IS_PREVIEW } from '../config';
import { useAppState } from '../store/appStore';
import { isSignedIn, useSession } from '../store/sessionStore';
import { toggleBanner, useUi } from '../store/uiStore';
import { useConnectionAlert } from '../sync/connection';
import { push, signInAndPull } from '../sync/engine';
import { switchYear } from '../sync/yearSwitch';
import { booksYear } from './exports';

function PreviewNotice() {
  return (
    <p id="previewNotice" className="bg-indigo-700 text-white text-xs sm:text-sm text-center px-3 py-2">
      <strong>Practice version.</strong> It reads the live sheet but never writes to it, and keeps its own data on this device.
      To try saving, set the ID of a copy of the sheet under Import / Export CSV.
    </p>
  );
}

/** Shown on every device that is still on a closed year's sheet. */
function YearClosedNotice() {
  const next = useSession(s => s.years.next);
  const [stopped, setStopped] = useState<string | null>(null);
  const [isBusy, setBusy] = useState(false);
  if (!next) return null;
  const go = async () => {
    setBusy(true);
    setStopped(await switchYear(next));
    setBusy(false);
  };
  return (
    <div id="yearClosedNotice" role="status" className="bg-teal-800 text-white text-xs sm:text-sm">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1 basis-60">
          <strong>These books are closed.</strong> Make new entries in {next.label}. Unsaved entries on this device come along.
          {stopped && <span id="yearSwitchStopped" className="block mt-1 text-amber-200">{stopped}</span>}
        </p>
        <button id="btnSwitchYear" type="button" disabled={isBusy} onClick={() => void go()} className="min-h-[40px] px-4 py-2 rounded-xl bg-white text-teal-900 font-semibold hover:bg-teal-50 disabled:opacity-60 cursor-pointer transition">{isBusy ? 'Switching…' : `Switch to ${next.label}`}</button>
      </div>
    </div>
  );
}

export function SyncBanner() {
  const isHidden = useUi(s => s.isBannerHidden);
  const connected = useSession(s => isSignedIn(s));
  const year = useAppState(booksYear);
  const hasAlert = useConnectionAlert() !== null; // "Connected to" would contradict it
  return (
    <>
      {IS_PREVIEW && <PreviewNotice />}
      <YearClosedNotice />
      {!isHidden && !hasAlert && (
        <div id="syncBanner" className="bg-amber-50/90 backdrop-blur-sm border-b border-amber-200/70 text-stone-800 text-xs sm:text-sm">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2 flex items-center justify-between gap-3">
            <p id="syncBannerText" className="line-clamp-2 sm:truncate text-stone-800">
              Connected to <strong className="font-semibold text-teal-950">Income &amp; Expenses - {year}</strong>
              {connected
                ? ' — Google OAuth 2.0 active (auto-pull every 5s · manual push via Push Now).'
                : ' — Live public sheet reading active; connect Google OAuth 2.0 for two-way writes & 5-second auto-sync.'}
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button id="btnBannerSignIn" type="button" className="text-xs font-semibold px-3 py-1.5 rounded-xl bg-teal-700 text-white hover:bg-teal-800 shadow-sm transition cursor-pointer" onClick={() => (connected ? void push() : signInAndPull())}>
                {connected ? 'Push Now' : 'Connect Google'}
              </button>
              <button id="btnDismissBanner" type="button" className="text-xs font-medium text-stone-600 hover:text-stone-950 py-1 px-1.5 cursor-pointer" onClick={toggleBanner}>Hide</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
