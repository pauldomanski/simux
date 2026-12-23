


import { useLayoutEffect, useState, type CSSProperties } from 'react';
import { stepEyebrow } from '../../lib/onboarding/types';
import { useOnboardingStore, type CoachState } from '../../store/onboardingStore';
import overlay from '../dialogs/overlay.module.css';
import css from './SetupSheet.module.css';

/** Anything a coach card can point at carries this attribute. */
export const COACH_ANCHOR_ATTR = 'data-coach-anchor';

const GAP = 10;
const CARD_WIDTH = 300;

/** Where the card goes: above its anchor, right edges aligned, kept on screen.
 *  With no anchor on screen, bottom centre, clear of the composer. */
export function coachPlacement(anchor: DOMRect | null, viewport: { width: number; height: number }): CSSProperties {
  if (!anchor) {
    return { left: Math.max(12, (viewport.width - CARD_WIDTH) / 2), bottom: 140 };
  }
  const left = Math.min(Math.max(12, anchor.right - CARD_WIDTH), viewport.width - CARD_WIDTH - 12);
  return { left, bottom: Math.max(12, viewport.height - anchor.top + GAP) };
}

export function CoachCard({
  coach,
  style,
  onAction,
  onDismiss,
}: {
  coach: CoachState;
  style?: CSSProperties;
  onAction?: (id: string) => void;
  onDismiss?: () => void;
}): JSX.Element {
  return (
    <div className={css.coach} style={style} role="status" aria-live="polite" data-coach={coach.step}>
      <span className={css.coachEyebrow}>{stepEyebrow(coach.step)}</span>
      <p className={css.coachText}>{coach.text}</p>
      {coach.lines && coach.lines.length > 0 && (
        <pre className={css.details} data-coach-lines="">{coach.lines.join('\n')}</pre>
      )}
      {(coach.action || coach.secondary || onDismiss) && (
        <div className={css.coachActions}>
          {coach.action && (
            <button type="button" className={overlay.primary} onClick={() => onAction?.(coach.action!.id)}>
              {coach.action.label}
            </button>
          )}
          {coach.secondary && (
            <button type="button" className={overlay.cancel} onClick={() => onAction?.(coach.secondary!.id)}>
              {coach.secondary.label}
            </button>
          )}
          {onDismiss && (
            <button type="button" className={css.link} onClick={onDismiss}>Skip</button>
          )}
        </div>
      )}
    </div>
  );
}

/** Coach actions are routed by id to whoever registered for them. */
const actionHandlers = new Map<string, () => void>();

export function onCoachAction(id: string, run: () => void): () => void {
  actionHandlers.set(id, run);
  return () => {
    if (actionHandlers.get(id) === run) actionHandlers.delete(id);
  };
}

/** The one mount, in App.tsx. Draws nothing while there is no coach. */
export function CoachLayer(): JSX.Element | null {
  const coach = useOnboardingStore((s) => s.coach);
  const [style, setStyle] = useState<CSSProperties>({});

  useLayoutEffect(() => {
    if (!coach) return undefined;
    const place = () => {
      const anchor = document.querySelector(`[${COACH_ANCHOR_ATTR}="${coach.anchor}"]`);
      setStyle(coachPlacement(anchor ? anchor.getBoundingClientRect() : null, {
        width: window.innerWidth,
        height: window.innerHeight,
      }));
    };
    place();
    window.addEventListener('resize', place);
    const timer = window.setInterval(place, 1000);
    return () => {
      window.removeEventListener('resize', place);
      window.clearInterval(timer);
    };
  }, [coach]);

  if (!coach) return null;
  return <CoachCard coach={coach} style={style} onAction={(id) => actionHandlers.get(id)?.()} />;
}
