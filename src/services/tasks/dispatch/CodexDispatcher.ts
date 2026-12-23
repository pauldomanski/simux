/* The Codex dispatcher: a packet into a Codex lane.
 *
 * The plan's section 11.2. Same transport as Claude Code, because that is
 * what is true today: a Codex seat is a TUI in a pty and the app's measured
 * write sequence is how a message reaches it. It is a SEPARATE file because
 * the runtimes are separate protocols the moment either of them grows one,
 * and the wiring's whole point is that a daemon protocol arrives as a new
 * dispatcher rather than as a rewrite of a shared one.
 *
 * WHAT IS ALREADY DIFFERENT: the receipt names the Codex lane, so a history
 * says which runtime the bytes went to rather than leaving a reader to infer
 * it from the seat.
 */

import type { Agent } from '../../../types/estate';
import type { DispatchOutcome, TaskDispatch } from '../../../types/tasks';
import { renderPacket, type DispatchOptions } from '../TaskDispatcher';
import { deliverPacket, type RuntimeDispatcher } from './AgentDispatcher';

export const codexDispatcher: RuntimeDispatcher = {
  id: 'Codex',
  async dispatch(agent: Agent, packet: TaskDispatch, opts: DispatchOptions): Promise<DispatchOutcome> {
    const text = `${agent.name}, this is a task for you.\n\n${renderPacket(packet)}`;
    return deliverPacket('Codex lane', packet, text, opts);
  },
};
