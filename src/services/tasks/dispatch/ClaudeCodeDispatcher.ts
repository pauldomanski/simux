/* The Claude Code dispatcher: a packet into a Claude Code lane.
 *
 * The plan's section 11.2, first implementation. What it knows that the
 * layer above does not: a Claude Code lane reads a message in its own
 * composer, so the packet travels as one message down the app's measured
 * delivery path and the reply comes back as terminal output, which is where
 * the acknowledgment reader is listening.
 *
 * IT ADDS NO INSTRUCTION OF ITS OWN beyond naming who is being asked. The
 * packet is the packet; a dispatcher that quietly appended to it would be a
 * second author of the work order, and the card in the thread would no
 * longer be showing what was sent.
 */

import type { Agent } from '../../../types/estate';
import type { DispatchOutcome, TaskDispatch } from '../../../types/tasks';
import { renderPacket, type DispatchOptions } from '../TaskDispatcher';
import { deliverPacket, type RuntimeDispatcher } from './AgentDispatcher';

export const claudeCodeDispatcher: RuntimeDispatcher = {
  id: 'Claude Code',
  async dispatch(agent: Agent, packet: TaskDispatch, opts: DispatchOptions): Promise<DispatchOutcome> {
    const text = `${agent.name}, this is a task for you.\n\n${renderPacket(packet)}`;
    return deliverPacket('Claude Code lane', packet, text, opts);
  },
};
