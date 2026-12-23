

import { useEffect } from 'react';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { openPageChat } from '../../lib/pageChatFold';
import {
  bringPageBack, SECOND_SCREEN_LINE_MS, SECOND_SCREEN_WORDS as W, sayOneScreen, sendToOtherScreen, setSecondScreenPointed,
  useOneScreen, type AwayPage, type SendHow,
} from '../../lib/secondScreen';
import { useTip } from '../../lib/tips';
import css from './SecondScreen.module.css';

/** A WINDOW WITH AN ARROW OUT OF IT, on the glyph set's 24 grid (components/avatar/glyphSet: one 1.25 line with round
 *  ends, currentColor, no colour of its own): the window's frame left open at its top right corner, where the arrow
 *  leaves it. The same drawing as the prototype browser's Open in its own window key, which the shipped line does not
 *  carry, so it is drawn here (full join, 27 Oct 2026). */
function WindowOutGlyph({ size = 16 }: { size?: number }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-browser-window-glyph=""
    >
      <path d="M10.75 4.75h-4a3 3 0 0 0-3 3v9.5a3 3 0 0 0 3 3h9.5a3 3 0 0 0 3-3v-4" />
      <path d="M11.75 12.25l8.5-8.5" />
      <path d="M14.75 3.75h5.5v5.5" />
    </svg>
  );
}

/** TWO SCREENS SIDE BY SIDE, the page's arrow going to the second: the key for the other display. */
export function OtherScreenGlyph({ size = 14 }: { size?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-second-screen-glyph="other">
      <rect x="2.75" y="5.25" width="8.5" height="10.5" rx="1.75" />
      <rect x="12.75" y="5.25" width="8.5" height="10.5" rx="1.75" />
      <path d="M5 19.25h4M15 19.25h4" />
    </svg>
  );
}

/* ---- THE KEY IN THE STAGE'S HEAD ------------------------------------------------------------------------------------ */

/**
 * TO OTHER SCREEN, beside Point, in the head's door dress (`doorClass`). His press first reads his displays: with two or
 * more the page goes full screen on the other at once; with one the key gives its place to one plain line and Pop out
 * instead, until he answers it, presses Escape, or a few seconds go by.
 */
export function SendKey({ doorClass, send }: {
  doorClass: string;
  send: (how: SendHow) => void;
}): JSX.Element {
  const tip = useTip();
  const one = useOneScreen();
  useEffect(() => {
    if (!one) return undefined;
    const timer = window.setTimeout(() => sayOneScreen(false), SECOND_SCREEN_LINE_MS);
    const off = armEscapeLayer(() => { sayOneScreen(false); });
    return () => {
      window.clearTimeout(timer);
      off();
    };
  }, [one]);
  if (one) {
    return (
      <span className={css.one} role="status" data-second-screen-one="">
        <span className={css.oneWords}>{W.oneScreen}</span>
        <button
          type="button"
          className={`${doorClass} ${css.key}`}
          data-tip={tip(W.popOutInsteadTip)}
          data-second-screen-instead=""
          onClick={() => {
            sayOneScreen(false);
            send('pop');
          }}
        >
          <WindowOutGlyph size={14} />
          {W.popOutInstead}
        </button>
      </span>
    );
  }
  return (
    <button type="button" className={`${doorClass} ${css.key}`} data-second-screen-key="other" data-tip={tip(W.toOtherTip)}
      aria-label={W.toOther} onClick={() => sendToOtherScreen(() => send('other'))}>
      <OtherScreenGlyph />
      {/* On a narrow stage the words step back and the glyph stays (SecondScreen.module.css `.keyWords`). */}
      <span className={css.keyWords}>{W.toOther}</span>
    </button>
  );
}

/* ---- THE HEAD WHILE THE PAGE IS OVER THERE --------------------------------------------------------------------------- */

/** ON YOUR OTHER SCREEN, in the head's quiet state dress, and Bring back with its key. */
export function AwayDoors({ away, doorClass, stateClass, dotClass }: {
  away: AwayPage;
  doorClass: string;
  stateClass: string;
  dotClass: string;
}): JSX.Element {
  const tip = useTip();
  /* Popped out on this display (one screen), the page is in its own window, not on another screen. */
  const words = away.phase === 'opening' ? W.opening : away.how === 'pop' ? W.awayHere : W.away;
  return (
    <span className={css.away} data-second-screen-away={away.how} data-second-screen-phase={away.phase}>
      <span className={`${stateClass} ${css.awayState}`} role="status" data-second-screen-state="">
        <span className={`${dotClass} ${css.awayDot}`} aria-hidden="true" />
        {words}
      </span>
      <button type="button" className={`${doorClass} ${css.key}`} data-tip={tip(W.bringBackTip)} data-second-screen-back=""
        onClick={() => bringPageBack()}>
        {W.bringBack}
        <kbd className={css.chord}>Esc</kbd>
      </button>
    </span>
  );
}

/** The plain line about the page coming back, in the head's quietest words, while it stands. */
export function BackLine({ words, className }: { words: string; className: string }): JSX.Element {
  return <span className={`${className} ${css.line}`} role="status" data-second-screen-line="">{words}</span>;
}

/* ---- THE STAGE'S KEYS ---------------------------------------------------------------------------------------------- */

/**
 * WHILE A DOOR CAN MAKE THE PAGE'S WINDOW: Escape brings the page back from anywhere on this screen while it is over
 * there (the one way back, one step: a second Escape then leaves the stage as always), and a point or a letter from over
 * there opens the chat with its letter in the box (lib/secondScreen then gives this window the keyboard).
 */
export function useSecondScreenStage({ on, away }: { on: boolean; away: AwayPage | null }): void {
  const isAway = away !== null;
  useEffect(() => {
    if (!isAway) return undefined;
    return armEscapeLayer(() => { bringPageBack(); });
  }, [isAway]);
  useEffect(() => {
    if (!on) return undefined;
    setSecondScreenPointed((chatKey, letter) => { openPageChat(chatKey, letter); });
    return () => { setSecondScreenPointed(null); };
  }, [on]);
}
