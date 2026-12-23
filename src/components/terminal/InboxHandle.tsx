

import { forwardRef, useEffect, useRef, useState, type MouseEvent } from 'react';
import { OneDot } from '../rail/RailMarks';
import { useTip } from '../../lib/tips';
import css from './InboxHandle.module.css';

/** The handle's words. */
export const HANDLE_WORDS = {
  fold: 'Fold the inbox away',
  open: 'Show the inbox',
  /** Its spoken name while folded: what waits, and how much of it is unread. */
  openSaid: (waiting: number, unread: boolean): string => (waiting > 0
    ? `Show the inbox, ${waiting} waiting here${unread ? ', unread' : ''}`
    : unread ? 'Show the inbox, unread notes here' : 'Show the inbox'),
  /** What a press says while nothing waits: everyone's inbox, or this lane's or project's. */
  nothing: (everyone: boolean): string => (everyone ? 'Nothing waiting' : 'Nothing waiting here'),
} as const;

/** Where the handle stands and what one press does. */
export type HandleState = 'open' | 'folded' | 'rest';

/** How long the words a press on the resting handle says stay up. */
export const HANDLE_SAY_MS = 1800;

export const InboxHandle = forwardRef<HTMLButtonElement, {
  state: HandleState;
  /** Something unread waits in the inbox's scope: the gold dot, while it is folded. */
  gold: boolean;
  /** Notes waiting on him in the scope, for its spoken name. */
  waiting: number;
  /** The inbox shows everyone (HQ): its resting words say so. */
  everyone: boolean;
  /** The column slides: the handle rides it on its curve (never on the first frame of a launch). */
  slides: boolean;
  /** The inbox stands as the column (lib/inboxFold): the handle stands over the design stage and Assistant's chat, so a
   *  folded column can always be brought back (InboxHandle.module.css). */
  overStage?: boolean;
  onPress: (event: MouseEvent<HTMLButtonElement>) => void;
}>(function InboxHandle({ state, gold, waiting, everyone, slides, overStage = false, onPress }, ref) {
  const tip = useTip();
  const [saying, setSaying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current); }, []);
  /* The words go the moment the handle is no longer resting. */
  useEffect(() => { if (state !== 'rest') setSaying(false); }, [state]);
  const nothing = HANDLE_WORDS.nothing(everyone);
  const said = state === 'open' ? HANDLE_WORDS.fold : state === 'folded' ? HANDLE_WORDS.openSaid(waiting, gold) : `The inbox. ${nothing}`;
  const press = (event: MouseEvent<HTMLButtonElement>): void => {
    if (state === 'rest') {
      /* NOTHING BEHIND IT: it opens no empty column; it says so, and nothing moves. */
      setSaying(true);
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => { setSaying(false); }, HANDLE_SAY_MS);
      return;
    }
    onPress(event);
  };
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={`${css.handle} ${slides ? css.slides : ''}`}
        data-inbox-handle={state}
        data-inbox-handle-gold={state === 'folded' && gold ? '' : undefined}
        data-inbox-handle-over-stage={overStage ? '' : undefined}
        aria-expanded={state === 'open'}
        aria-label={said}
        data-tip={tip(state === 'rest' ? undefined : state === 'open' ? HANDLE_WORDS.fold : HANDLE_WORDS.open)}
        onClick={press}
      >
        {state === 'folded' && gold && (
          <span className={css.gold} data-inbox-handle-dot="" aria-hidden="true">
            <OneDot tone="read" motion="row" />
          </span>
        )}
        <svg className={css.arrow} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <path d="M9.5 6l6 6-6 6" />
        </svg>
      </button>
      {/* Its words while it rests: shown under it on a press, and after a moment under the pointer. The button's own name
          already says them, so they are not read twice. */}
      <span
        className={`${css.say} ${saying ? css.sayOn : ''}`}
        data-inbox-handle-say={saying ? 'on' : ''}
        data-inbox-handle-over-stage={overStage ? '' : undefined}
        aria-hidden="true"
      >
        {state === 'rest' ? nothing : ''}
      </span>
    </>
  );
});
