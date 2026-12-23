/* The dispatch seam: `dispatchTask(agent, packet)`, and never a pty write.
 *
 * TASKS.md section 5, the plan's section 11.2. The chain is:
 *
 *   TaskService.dispatch(task)
 *     -> TaskDispatcher.dispatchTask(agent, packet)
 *          -> ClaudeCodeDispatcher | CodexDispatcher | ShellDispatcher
 *               -> the existing runtime delivery path
 *
 * THE RULE THE WIRING WRITES IN CAPITALS: "It must not be a
 * `writeStringToPty` call at the call site. Wrap it, so a future daemon
 * protocol is a new dispatcher rather than a rewrite." So the call site says
 * this function's name, this function chooses a dispatcher by the seat's own
 * declared runtime, and only the dispatcher at the bottom knows there is a
 * terminal at all. Swapping a runtime for a daemon is a new file in
 * dispatch/ and one line of the table below.
 *
 * WHAT A DISPATCHER MAY RETURN, and there are two answers: a RECEIPT, minted
 * only where the transport itself said every write landed, or a REFUSAL
 * carrying whatever went wrong in its own words. There is no third answer
 * and in particular there is no optimistic one. The distance between "we
 * wrote bytes" and "the far side has this" is a whole state, and this layer
 * is only ever allowed to prove the first half.
 *
 * THE PACKET IS THE PACKET. `renderPacket` takes a TaskDispatch and a
 * project line and there is no parameter through which a conversation could
 * arrive; the composer's promise is a property of this signature.
 */

import type { Agent, Project } from '../../types/estate';
import type { DispatchOutcome, TaskDispatch } from '../../types/tasks';
import { markerInstructions } from './marker';
import { claudeCodeDispatcher } from './dispatch/ClaudeCodeDispatcher';
import { codexDispatcher } from './dispatch/CodexDispatcher';
import { antigravityDispatcher } from './dispatch/AntigravityDispatcher';
import { shellDispatcher } from './dispatch/ShellDispatcher';
import type { RuntimeDispatcher } from './dispatch/AgentDispatcher';

/** Which dispatcher speaks to which runtime. One table, and adding a
 *  protocol is a row here plus a file beside the three. */
const BY_RUNTIME: Record<Agent['runtime'], RuntimeDispatcher> = {
  'Claude Code': claudeCodeDispatcher,
  Codex: codexDispatcher,
  Antigravity: antigravityDispatcher,
  Shell: shellDispatcher,
};

/**
 * The packet as text, for a runtime that reads text.
 *
 * IT IS THE PACKET AND NOT THE THREAD, and that is checkable rather than
 * promised: the only inputs are a `TaskDispatch` and nothing else, and
 * `TaskDispatch` has no field that can hold a message. A round that wanted
 * to send the conversation would have to change the type, the builder and
 * this function, and the test that pins a thread's other words out of the
 * bytes would fail first.
 */
export function renderPacket(packet: TaskDispatch): string {
  const lines: string[] = [
    `A task from SIMUX. Task id ${packet.taskId}.`,
    '',
    `Objective: ${packet.objective}`,
    '',
    'Instructions:',
    packet.instructions.trim(),
  ];
  if (packet.acceptanceCriteria && packet.acceptanceCriteria.length) {
    lines.push('', 'Acceptance criteria:');
    for (const line of packet.acceptanceCriteria) lines.push(`- ${line}`);
  }
  if (packet.references.length) {
    lines.push('', 'References:');
    for (const ref of packet.references) lines.push(`- ${ref.kind} ${ref.id}`);
  }
  if (packet.projectContext.trim()) {
    lines.push('', 'Project:', packet.projectContext.trim());
  }
  lines.push('', ...markerInstructions(packet.taskId));
  return lines.join('\n');
}

/** The project line a packet carries: identity, not instructions. The worker
 *  runs inside this workspace and reads its own AGENTS.md there, so sending
 *  a copy would be paying twice for a file DMUX did not read. */
export function projectContextLine(project: Project): string {
  const parts = [
    `name ${project.name}`,
    project.path ? `path ${project.path}` : '',
    project.branch ? `branch ${project.branch}` : '',
    project.host ? `host ${project.host}` : 'host the workspace server',
  ].filter((p) => p !== '');
  return parts.join('\n');
}

/** Everything a dispatcher may be handed besides the seat and the packet.
 *  All optional, and the defaults are the production ones. */
export interface DispatchOptions {
  /** The pty this seat's lane is running in, resolved by the caller off the
   *  live session tree. Empty means the seat has no terminal, which is a
   *  refusal and never a wait. */
  ptyId?: string;
  /** The raw write, injected so a test can pin the bytes without a PTY.
   *  Production hands `writePty`. */
  write?: (data: string) => Promise<void>;
  /** The settle, injected for the same reason. */
  wait?: (ms: number) => Promise<void>;
}

/**
 * Hand one packet to one seat. The whole public surface of this layer.
 *
 * A seat whose runtime has no dispatcher is a refusal that NAMES the
 * runtime, because a silent fall through to a text write would be this
 * module guessing what a protocol it has never met wants to read.
 */
export async function dispatchTask(
  agent: Agent,
  packet: TaskDispatch,
  opts: DispatchOptions = {},
): Promise<DispatchOutcome> {
  const dispatcher = BY_RUNTIME[agent.runtime];
  if (!dispatcher) {
    return {
      kind: 'refusal',
      at: new Date().toISOString(),
      detail: `No dispatcher is built for the runtime "${agent.runtime}".`,
    };
  }
  return dispatcher.dispatch(agent, packet, opts);
}
