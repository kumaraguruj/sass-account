import { ChequesView } from './ChequesView';
import { Dashboard } from './Dashboard';
import { FoldAll, FoldScope } from './fold';
import { Header } from './Header';
import { HubView } from './HubView';
import { ImportExportView } from './ImportExportView';
import { LedgerView } from './LedgerView';
import { Modals, Toasts } from './modals';
import { ProjectionView } from './ProjectionView';
import { SyncBanner } from './SyncBanner';

/** Every screen stays mounted, so its filters survive a change of tab. CSS shows the active one. */
export function App() {
  return (
    <>
      <Header />
      <SyncBanner />
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-7 space-y-6">
        <FoldAll />
        <Dashboard />
        <LedgerView book="Bank" />
        <LedgerView book="Cash" />
        <FoldScope value="cheques"><ChequesView /></FoldScope>
        <FoldScope value="projection"><ProjectionView /></FoldScope>
        <FoldScope value="hub"><HubView /></FoldScope>
        <FoldScope value="import-export"><ImportExportView /></FoldScope>
      </main>
      <Modals />
      <Toasts />
    </>
  );
}
