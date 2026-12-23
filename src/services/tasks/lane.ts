/* Which pty a seat's lane is running in, for the task layer.
 *
 * The task layer needs one answer to "where would a packet for this seat
 * land", and it is the same answer ComposerDock's band already derives: the
 * seat's session, the first pane in tab order that carries a composer and
 * holds a pty. That reading is deliberate and it is the dock's own, quoted
 * here rather than reinvented: a doc pane, a chooser or an answers inbox is
 * a pane and none of them is a lane, so a seat reading a document still has
 * its lane and a packet still has somewhere to go.
 *
 * AN EMPTY ANSWER IS AN ANSWER. A seat with no terminal in any tab resolves
 * to the empty string, and every caller treats that as a refusal with the
 * reason named. Nothing here invents a pty, and nothing here spawns one:
 * dispatching a task may not quietly attach a lane the operator did not ask
 * for.
 */

import { useStore } from '../../store/useStore';
import { paneHasComposer } from '../../types/estate';

/** The lane pty for one seat, or the empty string when it has none. */
export function laneFor(agentId: string): string {
  if (!agentId) return '';
  const session = useStore.getState().sessions[agentId];
  if (!session) return '';
  for (const tab of session.tabs) {
    const pty = tab.panes.find((pane) => paneHasComposer(pane) && !!pane.ptyId)?.ptyId;
    if (pty) return pty;
  }
  return '';
}
