import { signIn } from '../google/auth';
import { useConnectionAlert, type ConnectionAlert as Alert } from '../sync/connection';
import { checkConnection, resumeSync, saveNow, signInAndPull } from '../sync/engine';

const act = (kind: Alert['kind']): void => {
  if (kind === 'signedOut') signInAndPull();
  else if (kind === 'denied') signIn(resumeSync, { chooseAccount: true });
  else if (kind === 'notSaved') void saveNow();
  else void checkConnection();
};

/** Sits in the sticky header, so it stays in view on every screen until the connection is back. */
export function ConnectionAlert() {
  const alert = useConnectionAlert();
  if (!alert) return null;
  return (
    <div id="connectionAlert" role="alert" className="bg-rose-700 text-white text-xs sm:text-sm border-t border-white/15">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2 flex items-center justify-between gap-3">
        <p className="min-w-0"><strong>{alert.title}</strong> {alert.detail}</p>
        <button id="btnReconnect" type="button" onClick={() => act(alert.kind)} className="shrink-0 min-h-[40px] px-4 py-2 rounded-xl bg-white text-rose-800 font-semibold hover:bg-rose-50 cursor-pointer transition">{alert.action}</button>
      </div>
    </div>
  );
}
