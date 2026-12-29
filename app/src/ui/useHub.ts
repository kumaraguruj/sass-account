import { useMemo } from 'react';
import type { Level } from '../core/hub';
import { useAppState } from '../store/appStore';
import { hubOf, useHubState } from '../store/hubStore';

/** The findings, with the ones the user hid kept apart. */
export function useHub() {
  const { checks, forecast } = hubOf(useAppState(s => s));
  const hidden = useHubState(s => s.hidden);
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
