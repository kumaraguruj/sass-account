import { IS_PREVIEW } from '../config';
import { isSignedIn, useSession } from '../store/sessionStore';
import { toggleBanner, useUi } from '../store/uiStore';
import { push, signInAndPull } from '../sync/engine';

function PreviewNotice() {
  return (
    <p id="previewNotice" className="bg-indigo-700 text-white text-xs sm:text-sm text-center px-3 py-2">
      <strong>Preview of the new version.</strong> It reads the live sheet but never writes to it, and keeps its own data on this device.
      To try saving, set the ID of a copy of the sheet under Import / Export CSV.
    </p>
  );
}

export function SyncBanner() {
  const isHidden = useUi(s => s.isBannerHidden);
  const connected = useSession(s => isSignedIn(s));
  return (
    <>
      {IS_PREVIEW && <PreviewNotice />}
      {!isHidden && (
        <div id="syncBanner" className="bg-amber-50/90 backdrop-blur-sm border-b border-amber-200/70 text-stone-800 text-xs sm:text-sm">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2 flex items-center justify-between gap-3">
            <p id="syncBannerText" className="line-clamp-2 sm:truncate text-stone-800">
              Connected to <strong className="font-semibold text-teal-950">Income &amp; Expenses - 2026</strong>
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
