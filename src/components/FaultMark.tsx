


import type { ReactNode } from 'react';
import css from './FaultMark.module.css';

export interface FaultMarkProps {
  /** The whole sentence. It is the accessible name and the tooltip, and it is
   *  never printed: this mark says nothing itself. */
  reason: string;
  /** One more clause on the TOOLTIP only, never on the accessible name. The
   *  inbox mark says what a press will do ("Press to see them."), which is a
   *  mouse affordance; the name stays the fact alone, because rule 2 of
   *  lib/tips is that an accessible name never moves when tooltips go off. */
  hint?: string;
  /** How many faults stand behind it. A badge is drawn only past one, because
   *  one fault is the bare mark and that is what the rail has always drawn. */
  count?: number;
  /** The core capped the list, so the badge reads `50+` rather than a number
   *  it cannot vouch for. See lib/answers.AnswerFault. */
  countMore?: boolean;
  /** Present makes it a button; absent makes it a span. */
  onPress?: () => void;
  /** Stop the click and the pointer press at this element. True only where the
   *  surface underneath would otherwise act on them too. */
  stopPress?: boolean;
  /** Whether the thing the press opens is open. Only meaningful with onPress. */
  expanded?: boolean;
  /** The tips hook's bound helper, from the calling component. */
  tip: (text: string | null | undefined) => string | undefined;
  /** Which surface this is, and the one DOM hook all three share. */
  /** `lane` is the estate rail's SEAT row, added 2026-09-09 for the Anvil belt
   *  marker. It is a fourth surface and not a fourth dress: the whole point of
   *  this file is that all of them draw the same 14px mark, and the value is
   *  the DOM hook that lets a test say WHICH one it found. */
  where: 'host' | 'inbox' | 'dock' | 'lane';
  

  dot?: boolean;
}

export default function FaultMark(props: FaultMarkProps): ReactNode {
  const { reason, hint, count, countMore, onPress, stopPress, expanded, tip, where, dot } = props;
  /* PAST ONE, AND NEVER AT ONE. `count` is the number of faults, so a lone
   * fault draws the bare mark; the number would be furniture there and the
   * accessible name already carries it. */
  const badge = count !== undefined && count > 1;
  const body = (
    <>
      {dot ? <span className={css.markDot} data-fault-dot="" aria-hidden="true" /> : (
      <svg className={css.markGlyph} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        {/* Heavy on purpose. At 14px a hairline ring is the one thing the mark
            cannot afford: `tests/tokens.contrast.test.ts` measures this tone at
            3.85:1 on an open module head in ink, which clears what a GRAPHIC owes
            and nothing more, so the shape carries the rest. */}
        <circle cx="50" cy="50" r="41" fill="none" stroke="currentColor" strokeWidth="13" />
        <rect x="42.5" y="22" width="15" height="36" rx="7.5" fill="currentColor" />
        <circle cx="50" cy="72" r="8.5" fill="currentColor" />
      </svg>
      )}
      {badge && (
        /* THE NUMERAL IS aria-hidden BECAUSE THE NAME ALREADY CARRIES IT. A
           screen reader that heard the button's name and then the numeral would
           hear the count twice, which is the same fact wearing two voices. */
        <span className={`mono ${css.count}`} aria-hidden="true">
          {countMore ? `${count}+` : count}
        </span>
      )}
    </>
  );
  const dress = `${css.mark}${badge ? ` ${css.counted}` : ''}`;
  /* AN EMPTY NAME IS WORSE THAN NO NAME. A band that has a fault state but no
   * sentence for it would otherwise ship `aria-label=""`, which a screen reader
   * reads as an unlabelled control rather than as an image with nothing to say;
   * the dock's own mark has always dropped the attribute in that case. */
  const name = reason || undefined;
  if (!onPress) {
    return (
      <span
        className={dress}
        data-fault-mark={where}
        role="img"
        aria-label={name}
        data-tip={tip(hint ? `${reason} ${hint}` : reason)}
      >
        {body}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={dress}
      data-fault-mark={where}
      aria-label={name}
      /* HASPOPUP FOLLOWS `expanded`, because they are the same claim: a mark
         that tracks an open state is a mark that opens something, and a mark
         that opens nothing (the rail's, which REPAIRS) must not say it does. */
      aria-haspopup={expanded === undefined ? undefined : 'true'}
      aria-expanded={expanded}
      data-tip={tip(hint ? `${reason} ${hint}` : reason)}
      onClick={(e) => {
        if (stopPress) e.stopPropagation();
        onPress();
      }}
      onPointerDown={stopPress ? (e) => e.stopPropagation() : undefined}
    >
      {body}
    </button>
  );
}
