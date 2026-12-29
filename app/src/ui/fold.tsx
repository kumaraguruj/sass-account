import { createContext, useContext, useEffect, useId, type ComponentProps } from 'react';
import type { ViewKey } from '../core/types';
import { useAppState } from '../store/appStore';
import { isFoldOpen, registerFold, setAllFolds, setFoldOpen, useFoldState } from '../store/foldStore';

/** The screen that the sections inside belong to. */
export const FoldScope = createContext<ViewKey>('dashboard');

/** Like useState(false), for a section that "Expand all" and "Collapse all" also open and close. */
export function useFold(): [isOpen: boolean, setOpen: (isOpen: boolean) => void] {
  const id = useId();
  const view = useContext(FoldScope);
  const isOpen = useFoldState(s => isFoldOpen(s, id, view));
  useEffect(() => registerFold(id, view), [id, view]);
  return [isOpen, open => setFoldOpen(id, view, open)];
}

/** A <details> that "Expand all" and "Collapse all" also open and close. */
export function Fold(props: Omit<ComponentProps<'details'>, 'open' | 'onToggle'>) {
  const [isOpen, setOpen] = useFold();
  return <details {...props} open={isOpen} onToggle={e => setOpen(e.currentTarget.open)} />;
}

const BUTTON = 'min-h-[40px] px-3.5 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-slate-700 text-xs sm:text-sm font-semibold shadow-sm transition cursor-pointer';

/** Opens or closes every section of the screen in view. Not shown where it would do no more than the section's own button. */
export function FoldAll() {
  const view = useAppState(s => s.activeView);
  const count = useFoldState(s => Object.values(s.folds).filter(f => f.view === view).length);
  if (count < 2) return null;
  return (
    <div id="foldAll" role="group" aria-label="All sections on this screen" className="flex justify-end gap-2 print:hidden">
      <button id="btnExpandAll" type="button" className={BUTTON} onClick={() => setAllFolds(view, true)}>Expand all</button>
      <button id="btnCollapseAll" type="button" className={BUTTON} onClick={() => setAllFolds(view, false)}>Collapse all</button>
    </div>
  );
}
