/* The estate's single status affordance. Used by the rail rows and the status
 * bar, which is why size is a prop rather than a constant.
 *
 * It renders what it is handed and nothing else. Deriving the status honestly
 * from the PTY belongs to the liveness watcher; if a state cannot be derived,
 * that watcher sends `idle` rather than inventing activity.
 */

import type { AgentStatus } from '../../types/estate';
import css from './StatusDot.module.css';

interface Props {
  status: AgentStatus;
  /** Diameter in px. 7 in the rail and the status bar. */
  size?: number;
  /**
   * Drawn with NO accessible name of its own, for a mount whose WRAPPER is
   * the thing that speaks. The rail's activity slot (AgentRow, since the
   * 2026-08-22 rail states polish) composes this dot with the sub-agent orbit
   * into one fact and says the whole sentence on the slot; a labelled dot
   * inside a labelled slot would be the same fact read twice. Every other
   * mount keeps the default and the dot answers for itself.
   */
  bare?: boolean;
  /** THE ATTENTION OVERRIDE (2026-08-24): the pane behind this seat is asking
   *  a question a human must answer, so the dot flashes yellow over whatever
   *  the status fill would have been. Handed in, never derived here, exactly
   *  like the status itself. */
  asking?: boolean;
  

  /** THE LEFT SIDE'S ONE DOT, WORKING (rail/oneDot.ts, 13 Oct 2026): a row's working dot is this very dot, as it was,
   *  and it also answers to the one dot's own field (`data-one-dot`), so a reader of the left side finds every status
   *  dot by one name. Only the rail asks. */
  oneDot?: boolean;
}

export default function StatusDot({ status, size = 7, bare, asking, oneDot }: Props) {
  return (
    <span
      className={`${css.dot} ${css[status]} ${asking ? css.asking : ''}`}
      style={{ width: size, height: size }}
      data-dot={status}
      {...(oneDot ? { 'data-one-dot': status } : {})}
      {...(asking ? { 'data-dot-asking': 'true' } : {})}
      {...(bare ? { 'aria-hidden': true } : {
        role: 'img',
        'aria-label': asking ? 'status: waiting on your answer' : `status: ${status}`,
      })}
    />
  );
}
