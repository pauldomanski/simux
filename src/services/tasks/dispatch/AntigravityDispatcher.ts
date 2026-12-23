/* The Antigravity dispatcher, and it REFUSES.
 *
 * The Antigravity lane's text goes to Google. A task packet carries estate and project words, and the lane's bridge
 * holds estate shaped text back by design, so SIMUX never types a packet at it. The card says why, in a plain line.
 */

import type { Agent } from '../../../types/estate';
import type { DispatchOutcome, TaskDispatch } from '../../../types/tasks';
import type { DispatchOptions } from '../TaskDispatcher';
import type { RuntimeDispatcher } from './AgentDispatcher';

export const ANTIGRAVITY_REFUSAL = 'An Antigravity seat is for chatting only, so SIMUX will not type a task packet at it.';

export const antigravityDispatcher: RuntimeDispatcher = {
  id: 'Antigravity',
  async dispatch(_agent: Agent, _packet: TaskDispatch, _opts: DispatchOptions): Promise<DispatchOutcome> {
    return { kind: 'refusal', at: new Date().toISOString(), detail: ANTIGRAVITY_REFUSAL };
  },
};
