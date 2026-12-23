


import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AnswerFault, AnswerFileFault } from '../../lib/answers';
import { reasonSentence } from '../../lib/answers';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { useBackdropDismiss } from '../dialogs/useBackdropDismiss';
import { useLaneWords } from '../../lib/laneWords';
import css from './FaultList.module.css';

/** The panel's own width, which the clamp measures against. It is the mail
 *  dropdown's 320 plus the room a file name stamp asks for on the head line. */
const PANEL_W = 360;

/** Where the panel stands: fixed, measured off the mark, clamped into the
 *  window. ProviderPicker's own shape, because that sheet also opens UPWARD off
 *  a control on a bottom edge and the two must not drift apart. */
interface Spot { left: number; bottom: number }

function spotFor(mark: HTMLElement | null): Spot {
  if (!mark || typeof window === 'undefined') return { left: 12, bottom: 120 };
  const box = mark.getBoundingClientRect();
  const max = Math.max(12, window.innerWidth - PANEL_W - 12);
  return {
    left: Math.round(Math.min(Math.max(12, box.left - 6), max)),
    bottom: Math.round(window.innerHeight - box.top + 18),
  };
}

export interface FaultListProps {
  faults: readonly AnswerFault[];
  onOpen: (fault: AnswerFileFault) => void;
  /** Put one row away. The core decides what that means; this hands it the
   *  fault it was drawing and nothing else. */
  onClear: (fault: AnswerFault) => void;
  /** Put the whole list away, in one gesture. It is handed the list this sheet
   *  is drawing rather than reading one back, so a sweep landing mid press
   *  cannot clear a row he never saw. */
  onClearAll: (faults: readonly AnswerFault[]) => void;
  onClose: () => void;
  anchor: HTMLElement | null;
}

export default function FaultList(
  { faults, onOpen, onClear, onClearAll, onClose, anchor }: FaultListProps,
) {
  const laneNames = useLaneWords();
  const panel = useRef<HTMLDivElement | null>(null);
  const backdrop = useBackdropDismiss(onClose);
  const [spot, setSpot] = useState<Spot>(() => spotFor(anchor));

  /* MEASURED BEFORE THE BROWSER PAINTS, so the panel never appears at the
   * fallback spot and then jumps to its real one. */
  useLayoutEffect(() => { setSpot(spotFor(anchor)); }, [anchor]);

  /* THE SPOT FOLLOWS THE MARK. The panel is position fixed, so a resize or a
   * scroll under it would leave it hanging where the mark used to stand. */
  useEffect(() => {
    const measure = (): void => setSpot(spotFor(anchor));
    window.addEventListener('resize', measure);
    document.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      document.removeEventListener('scroll', measure, true);
    };
  }, [anchor]);

  /* ESCAPE, THROUGH THE ONE LAYER STACK. The disarm runs on unmount for ANY
   * reason, not only an Escape: a layer left on the stack would eat the next
   * press meant for something else. */
  useEffect(() => armEscapeLayer(onClose), [onClose]);

  /* THE FIRST CONTROL IN THE LIST TAKES THE KEYBOARD, so the sheet can be
   * finished without the pointer that opened it, and Tab walks the rest: a list
   * of real buttons needs no arrow machinery.
   *
   * IN THE LIST, AND DELIBERATELY NOT IN THE PANEL. CLEAR ALL now stands in the
   * band above, so the panel's first button is CLEAR ALL, and a sheet that
   * opened with the keyboard already on it would put the whole strip one Enter
   * away from a press he never meant. The rows are what he opened this to read,
   * so the rows take the focus.
   *
   * With no row control at all the PANEL takes it at tabIndex -1, rather than
   * leaving focus on a mark that is now behind an overlay. */
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const first = el.querySelector<HTMLButtonElement>('[data-fault-rows] button');
    if (first) first.focus();
    else el.focus();
  }, []);

  const open = useCallback((fault: AnswerFileFault) => {
    onOpen(fault);
    onClose();
  }, [onOpen, onClose]);

  /* CLEAR ALL EMPTIES THE STRIP AND THE PANE CLOSES THIS BEHIND IT, because
   * `answersFooter` then reads `none` and the sheet unmounts with its mark. It
   * is not closed here: a surface that closed itself AND left the mark standing
   * would be two authorities on one state. */
  const clearAll = useCallback(() => { onClearAll(faults); }, [onClearAll, faults]);

  return (
    /* THE BACKDROP IS INVISIBLE AND IT IS NOT A SCRIM, the mail dropdown's own
       rule: the pane behind this is still the thing he is reading, and dimming
       it would be this surface claiming a weight it does not have. What it is
       FOR is the press and release outside (useBackdropDismiss's law: a press
       inside that releases outside is a text drag, not a dismissal) and
       swallowing that press, so the terminal under it is not acted on by the
       click that put the panel away. */
    <div className={css.backdrop} data-fault-backdrop="" {...backdrop}>
      <div
        ref={panel}
        className={css.panel}
        /* NOT `aria-modal`. There is no focus trap here, and aria-modal without
           one is a claim rather than a mechanism; see lib/modalFocus. */
        aria-label="Messages that can't be shown"
        data-fault-list=""
        tabIndex={-1}
        style={{ left: `${spot.left}px`, bottom: `${spot.bottom}px` }}
      >
        {/* THE PANEL NAMES ITSELF, in the app's own eyebrow idiom, and the words
            are the footer's old phrase promoted rather than a new one invented:
            what the strip used to say per file, the panel now says once. */}
        <div className={css.head}>
          <span className={`mono ${css.eyebrow}`}>{"// CAN'T BE SHOWN"}</span>
          {/* THE BAND'S OWN DOOR, in the family's small caps mono: the dress
              the mail dropdown's OPEN ALL MESSAGES row wears, transcribed
              rather than resembled, so this panel keeps having one style. */}
          <button
            type="button"
            className={`mono ${css.clearAll}`}
            data-fault-clear-all=""
            aria-label="Clear all"
            onClick={clearAll}
          >
            CLEAR ALL
          </button>
        </div>

        {/* THE LIST IS THE ONLY BAND THAT SCROLLS, capped at six rows and a
            half. The half row is the affordance: a list cut mid row says "there
            is more" without a second mark saying it again. The cap is reachable
            and real, because the core relays up to fifty refusals. */}
        <ul className={css.list} data-fault-rows="">
          {faults.map((fault, i) => {
            /* KEYED BY POSITION, exactly as the footer's lines were: two files
               in two lanes can lawfully carry the same name and the same
               reason, so nothing about a fault is a key.
               `lib/answers.faultKey` is not a React key and is not one here:
               it is what a CLEARED MARK is remembered by, and it is allowed to
               repeat across a listing where two rows say the same thing. A list
               keyed on it would then drop a row it was only asked to redraw. */
            const line = fault.file ? reasonSentence(fault.reason) : fault.sentence;
            const body = (
              <>
                {/* NOTHING IS INVENTED TO FILL A COLUMN, AND THE HEAD LINE IS
                    THE FILE'S LINE. A fault with no lane draws no lane cell and
                    no placeholder. A fault with NO FILE draws its whole
                    sentence and no head line at all, which is the same rule
                    `line` above reads from the other end: the core's finished
                    sentence already names the lane it came from ("One answer
                    from dmux can't be shown..."), so a lane cell standing over
                    it would print that lane twice in one row and build a head
                    line out of half a fact. */}
                {fault.file && (
                  <span className={css.top}>
                    {fault.lane && <span className={`mono ${css.lane}`}>{laneNames.words(fault.lane, (fault.kind === 'file' ? fault.target.host : fault.host) ?? '')}</span>}
                    <span className={`mono ${css.file}`} data-fault-file="">{fault.file}</span>
                  </span>
                )}
                <span className={css.line}>{line}</span>
              </>
            );
            /* THE CLEAR STANDS BESIDE THE ROW AND NEVER INSIDE IT. An
               openable row IS a button, and a button inside a button is not a
               thing a browser can lay out or a keyboard can walk. So the `li`
               holds the two of them side by side, and the row keeps the whole
               width it had minus this one control. */
            const clear = (
              <button
                type="button"
                className={`${css.clear} hit-target`}
                data-fault-clear=""
                aria-label={`Clear this message: ${fault.sentence}`}
                onClick={() => onClear(fault)}
              >
                ✕
              </button>
            );
            if (fault.kind !== 'file') {
              return (
                <li key={`fault-${i}`} className={css.rowLine}>
                  <span className={css.row} data-fault-row="">{body}</span>
                  {clear}
                </li>
              );
            }
            return (
              <li key={`fault-${i}`} className={css.rowLine}>
                <button
                  type="button"
                  className={css.row}
                  data-fault-row=""
                  aria-label={`${fault.sentence} Press to open this file.`}
                  onClick={() => open(fault)}
                >
                  {body}
                </button>
                {clear}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
