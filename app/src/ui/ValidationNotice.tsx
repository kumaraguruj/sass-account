import { update } from '../store/appStore';
import { setNotice, useHubState } from '../store/hubStore';
import { closeModal } from '../store/uiStore';
import { applyFix } from './applyFix';

const BUTTON = 'min-h-[40px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer transition';
const FINDINGS_SHOWN = 3;

const openHub = () => {
  setNotice(null);
  closeModal();
  update({ activeView: 'hub' });
};

/** Says what recent changes brought up. Sits in the header, and in a form that stays open after saving. */
export function ValidationNotice({ inForm = false }: { inForm?: boolean }) {
  const notice = useHubState(s => s.notice);
  const hidden = useHubState(s => s.hidden);
  const findings = notice?.findings.filter(f => !hidden.includes(f.item.key)) ?? [];
  if (!notice || !findings.length) return null;
  const count = findings.length;
  const fix = count === 1 ? findings[0].item.fixes.find(f => f.kind !== 'deleteEntry') : undefined;
  return (
    <div id={inForm ? 'formValidation' : 'validationNotice'} role={inForm ? undefined : 'status'} className={`bg-amber-100 text-amber-950 text-xs sm:text-sm ${inForm ? 'rounded-xl border border-amber-300 px-3.5 py-3' : 'border-t border-amber-300'}`}>
      <div className={inForm ? 'space-y-2.5' : 'max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 lg:gap-6'}>
        <div className="min-w-0 tabular-nums break-words">
          <p className="font-bold">{notice.isFromSheet ? 'New data from the sheet' : 'Your change'} needs a look{count > 1 ? `: ${count} findings` : ''}</p>
          <ul className={count > 1 ? 'list-disc pl-4' : ''}>
            {findings.slice(0, FINDINGS_SHOWN).map(({ item, title }) => <li key={item.key}><span className="font-semibold">{title}:</span> {item.title}</li>)}
          </ul>
          {count > FINDINGS_SHOWN && <p>and {count - FINDINGS_SHOWN} more</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
          {fix && <button type="button" data-notice-fix="" className={`${BUTTON} bg-teal-700 hover:bg-teal-800 text-white`} onClick={() => applyFix(fix)}>{fix.label}</button>}
          <button type="button" data-notice-hub="" className={`${BUTTON} bg-white border border-amber-300 hover:bg-amber-50`} onClick={openHub}>See in the Hub</button>
          <button type="button" data-notice-close="" aria-label="Close this notice" className={`${BUTTON} hover:bg-amber-200/70`} onClick={() => setNotice(null)}>Close</button>
        </div>
      </div>
    </div>
  );
}
