


import { useCallback } from 'react';
import { useStore } from '../store/useStore';

/** The rule, pure: what the `data-tip` attribute should be when the preference
 *  is `on`. `undefined` removes the attribute entirely, which is what stands
 *  the TipLayer down for the element. An absent tip stays absent in both
 *  states, so a site that already drew no tooltip gains none. */
export function tipText(text: string | null | undefined, on: boolean): string | undefined {
  if (!on) return undefined;
  return text ?? undefined;
}

/**
 * The bound helper every render site calls: `const tip = useTip()` once at the
 * top of the component, then `data-tip={tip(whatever)}`.
 *
 * A HOOK AND NOT A BARE FUNCTION, and that is load-bearing. A module-level
 * `tip()` reading `useStore.getState().tooltips` would be a value React never
 * subscribed to: turning tooltips off would leave every mounted component
 * drawing its old attribute until something unrelated re-rendered it, which is
 * the stale-read class this estate has been bitten by repeatedly. `tipText`
 * stays pure so the rule is testable with no store at all, and this is the only
 * thing here that touches the store.
 */
export function useTip(): (text: string | null | undefined) => string | undefined {
  const on = useStore((s) => s.tooltips);
  return useCallback((text: string | null | undefined) => tipText(text, on), [on]);
}



export const TIP_ON_STRIP = 'data-tip-on-strip';
