/* Whether the seat's LANE is there, drawn in the rail's existing dot slot.
 *
 * A different question from {@link StatusDot}, which says what a live lane is
 * DOING. Activity is only meaningful inside PRESENT: a working dot on a seat
 * whose session no longer exists is the app asserting a fact it cannot prove,
 * which is the whole defect this axis was added to close. So the row draws this
 * mark whenever presence is anything but PRESENT, and the activity dot only
 * when it is.
 *
 * THE MARKS ARE SQUARES, not dots, and that is the point rather than a flourish:
 * a different axis may not be spelled in activity's alphabet, where five
 * near-identical 1.5px rings already live. See the module CSS for the measured
 * tones and for the pair that must never converge - ABSENT is proven gone, BLIND
 * is a host that did not answer and might be holding a perfectly live lane, and
 * they are opposite claims that may not share a picture.
 */

import type { Presence } from '../../lib/presence';
import css from './PresenceDot.module.css';

interface Props {
  presence: Presence;
  /** Diameter in px. 7 in the rail, matching StatusDot so the slot does not
   *  jump as a seat moves between the two axes. */
  size?: number;
  /** THE ATTENTION OVERRIDE (2026-08-24), the same prop StatusDot carries and
   *  for the same reason: the row draws the activity dot or this mark and
   *  never both, so without it a seat that is not PRESENT could never flash,
   *  whatever its lane proved. Handed in, never derived here. */
  asking?: boolean;
}

/** The word each mark carries for a screen reader. Spelled here rather than
 *  derived from the enum so the sentence is the operator's, not the model's. */
export const PRESENCE_SAID: Record<Presence, string> = {
  UNPROVEN: 'Lane status unavailable',
  PRESENT: 'Lane present',
  ABSENT: 'Lane gone',
  BLIND: 'Lane host did not answer',
};

export default function PresenceDot({ presence, size = 7, asking }: Props) {
  return (
    <span
      className={`${css.dot} ${css[presence]} ${asking ? css.asking : ''}`}
      style={{ width: size, height: size }}
      role="img"
      /* THE MARK KEEPS ITS OWN VOICE AND GAINS THE FACT. The presence sentence
         is not replaced: a reader still needs to know the lane is gone or that
         its host did not answer, and the question is the thing that has just
         become urgent about it. The live region in EstateRail announces the
         TRANSITION once; this is the name of the thing itself. */
      aria-label={asking ? `${PRESENCE_SAID[presence]}, waiting on your answer` : PRESENCE_SAID[presence]}
      data-presence={presence}
      {...(asking ? { 'data-presence-asking': 'true' } : {})}
    />
  );
}
