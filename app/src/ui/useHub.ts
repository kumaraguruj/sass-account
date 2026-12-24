import { useMemo } from 'react';
import { formatMoney, todayIso } from '../core/format';
import { buildHub, type Hub, type Level } from '../core/hub';
import type { AppState } from '../core/types';
import { useAppState } from '../store/appStore';
import { useHiddenFindings } from '../store/hubStore';

const INPUTS = ['entries', 'cheques', 'bookCollections', 'openingBank', 'openingCash', 'booksStart', 'currency'] as const;

let last: { state: AppState; today: string; hub: Hub } | null = null;

/** The header and the hub's screen both need the result, so it is worked out once for both. */
function hubOf(state: AppState): Hub {
  const today = todayIso();
  const previous = last;
  if (previous && previous.today === today && INPUTS.every(k => previous.state[k] === state[k])) return previous.hub;
  const hub = buildHub(state, today, amount => formatMoney(amount, state.currency));
  last = { state, today, hub };
  return hub;
}

/** The findings, with the ones the user hid kept apart. */
export function useHub() {
  const { checks, forecast } = hubOf(useAppState(s => s));
  const hidden = useHiddenFindings();
  return useMemo(() => {
    const hiddenKeys = new Set(hidden);
    const open = checks.map(c => ({ ...c, items: c.items.filter(i => !hiddenKeys.has(i.key)) }));
    const count = (level: Level) => open.filter(c => c.level === level).reduce((n, c) => n + c.items.length, 0);
    return {
      forecast, open,
      hidden: checks.flatMap(c => c.items.filter(i => hiddenKeys.has(i.key)).map(item => ({ check: c, item }))),
      counts: { fix: count('fix'), check: count('check'), tidy: count('tidy') }
    };
  }, [checks, forecast, hidden]);
}
