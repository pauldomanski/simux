/* The Shell dispatcher, and it REFUSES.
 *
 * The plan's section 11.2 names three dispatchers and this is the third. It
 * exists as the seam and it answers honestly, which for a shell means no.
 *
 * WHY A REFUSAL IS THE CORRECT IMPLEMENTATION, rather than a stub or a
 * write: a Shell seat is a shell. There is no agent behind it to read a work
 * order, so typing a paragraph of English at it would put the packet on the
 * command line of whatever that shell is doing, produce a screen full of
 * "command not found", and leave a task sitting in `dispatched` claiming it
 * had been handed to somebody. Writing the packet to a file instead and
 * calling that a hand off would be the same lie with better spelling: a file
 * was written and nothing was handed off.
 *
 * The refusal names the reason, so the card says why rather than going dark,
 * and the operator's fix is a seat with a runtime that reads work.
 */

import type { Agent } from '../../../types/estate';
import type { DispatchOutcome, TaskDispatch } from '../../../types/tasks';
import type { DispatchOptions } from '../TaskDispatcher';
import type { RuntimeDispatcher } from './AgentDispatcher';

export const SHELL_REFUSAL = 'A Shell seat runs no agent that can read a task packet, so SIMUX will not type one at it.';

export const shellDispatcher: RuntimeDispatcher = {
  id: 'Shell',
  async dispatch(_agent: Agent, _packet: TaskDispatch, _opts: DispatchOptions): Promise<DispatchOutcome> {
    return { kind: 'refusal', at: new Date().toISOString(), detail: SHELL_REFUSAL };
  },
};
