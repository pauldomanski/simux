


import type { ChatContentBlock } from '../../types/chat';
import type { ToolSpec } from '../../types/providers';
import { maybeAutoDispatch, type TaskTurnAuthority } from './autoDispatch';
import { createTask } from './TaskService';

export const CREATE_TASK_TOOL: ToolSpec = {
  name: 'create_task',
  description: [
    'On the first call, send both objective and instructions.',
    'Make objective one line and make instructions the work order body exactly as the worker will read it.',
    'Propose a durable task for a seat on this project.',
    'The task is created in the queued state and appears in this thread as a card.',
    'When a person asked for the task, it is sent at once on every project.',
    'During an automatic task loop, standing project policy decides whether it is sent at once.',
    'A task the loop cannot send stays queued with a confirmation control.',
    'Use it when the human asks for work to be done by a named seat rather than answered here.',
  ].join(' '),
  inputSchema: {
    type: 'object',
    properties: {
      objective: { type: 'string', description: 'Required on the first call. Send one line saying what is to be done.' },
      instructions: { type: 'string', description: 'Required on the first call. Send the work order body exactly as the worker will read it.' },
      assignee: { type: 'string', description: 'The id of the seat on this project that should do it, if one is named.' },
      acceptance: {
        type: 'array',
        items: { type: 'string' },
        description: 'How the work will be judged done, one criterion per entry.',
      },
    },
    required: ['objective', 'instructions'],
  },
};

/** What a tool input has to hold to be a proposal at all. A model that
 *  sends something else gets a refusal in the thread, never a task made out
 *  of guesses. */
function readInput(input: unknown): { objective: string; instructions: string; assignee?: string; acceptance?: string[] } | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const objective = typeof raw.objective === 'string' ? raw.objective.trim() : '';
  const instructions = typeof raw.instructions === 'string' ? raw.instructions.trim() : '';
  if (!objective || !instructions) return null;
  const assignee = typeof raw.assignee === 'string' && raw.assignee.trim() ? raw.assignee.trim() : undefined;
  const acceptance = Array.isArray(raw.acceptance)
    ? raw.acceptance.filter((v): v is string => typeof v === 'string')
    : undefined;
  return { objective, instructions, ...(assignee ? { assignee } : {}), ...(acceptance ? { acceptance } : {}) };
}

/**
 * Run one `create_task` call and hand back the block the thread draws.
 *
 * `knownAgent` is the caller's own check that the named seat exists on this
 * project. A model naming a seat that is not there does not get its guess
 * written into the task: the task is created UNASSIGNED and the card asks
 * for a seat, which is a true statement about what is known.
 */
export async function handleCreateTask(
  projectId: string,
  threadId: string,
  authority: TaskTurnAuthority,
  input: unknown,
  knownAgent: (id: string) => boolean,
): Promise<ChatContentBlock> {
  const read = readInput(input);
  if (read === null) {
    return {
      kind: 'error',
      detail: 'The model asked to create a task without an objective and instructions, so nothing was created.',
      retryable: false,
    };
  }
  try {
    const task = await createTask({
      projectId,
      title: read.objective,
      instructions: read.instructions,
      ...(read.assignee && knownAgent(read.assignee) ? { assignedAgentId: read.assignee } : {}),
      ...(read.acceptance ? { acceptanceCriteria: read.acceptance } : {}),
      createdFromThreadId: threadId,
      ...(authority.kind === 'asked' ? { createdFromMessageId: authority.messageId } : {}),
      origin: 'model',
    });
    if (task.assignedAgentId) {
      /* THE CARD READS AFTER THE ATTEMPT. A human ask therefore says sent off
       * its own events, while a loop policy refusal writes nothing and leaves
       * the CONFIRM control standing. */
      await maybeAutoDispatch(
        projectId,
        task.id,
        task.assignedAgentId,
        authority,
      ).catch(() => undefined);
    }
    return { kind: 'task', taskId: task.id };
  } catch (err) {
    return {
      kind: 'error',
      detail: `The task could not be written (${err instanceof Error ? err.message : String(err)}).`,
      retryable: false,
    };
  }
}
