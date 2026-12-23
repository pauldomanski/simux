/* Active tasks, an always layer, now read off the task service.
 *
 * CHAT_WIRING step E1, the plan's 8.4. The table says the task layer is
 * always included, with title, assignee, state and blocker only. PR F built
 * `TaskService`, so this file is what it always said it would be: the seam
 * with the real read behind it, and the same shape.
 *
 * THE ABSENCE THIS FILE USED TO CARRY IS GONE because the reason for it is
 * gone. What replaces it is the same discipline at a smaller scale: a
 * project with NO tasks says it has none, and a read that could not be made
 * says THAT, and the two sentences are different sentences. An empty list
 * dressed as a proven empty list was the exact lie this file was written to
 * refuse, and moving from "no service" to "no tasks" does not retire the
 * rule.
 *
 * WHAT TRAVELS IS FOUR FIELDS, per the plan: what the task is, who has it,
 * where it is, and what it is waiting for. Not the instructions, which are
 * the packet's business and would be a second copy of a work order in a
 * context window, and not the history.
 */

import { LAYER_PRIORITY, type ContextFragment } from '../../types/context';
import { listTasks } from '../tasks/TaskService';
import { unreadableTasks } from '../tasks/TaskService';
import type { Task } from '../../types/tasks';

/** The task facts one send shares across every context source that names
 * them. The records already leave TaskService frozen; the arrays and this
 * wrapper are frozen here so no source can change another source's view. */
export type TaskContextSnapshot =
  | Readonly<{
    kind: 'ready';
    at: string;
    tasks: readonly Task[];
    unreadable: readonly Task[];
  }>
  | Readonly<{
    kind: 'unreadable';
    at: string;
    detail: string;
  }>;

export async function readTaskContextSnapshot(
  projectId: string,
  now = (): Date => new Date(),
): Promise<TaskContextSnapshot> {
  const at = now().toISOString();
  try {
    const tasks = Object.freeze(await listTasks(projectId));
    const unreadable = Object.freeze(await unreadableTasks(projectId));
    return Object.freeze({ kind: 'ready', at, tasks, unreadable });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return Object.freeze({ kind: 'unreadable', at, detail });
  }
}

/** A task's line in the roster of work. The state word is the task's own. */
export function taskLine(task: Task, seatName: (id: string) => string): string {
  const who = task.assignedAgentId ? seatName(task.assignedAgentId) : 'no seat named';
  const waiting = task.status === 'dispatched' ? ', nothing back from the lane yet'
    : task.status === 'review' ? ', the lane claimed done and named no result'
      : '';
  return `- ${task.title} | ${who} | ${task.status}${waiting}`;
}

/**
 * The active tasks fragment for one project.
 *
 * SETTLED TASKS DO NOT TRAVEL. `completed`, `failed` and `cancelled` are
 * history, and the layer the plan names is ACTIVE tasks; a window spent on
 * finished work is a window not spent on the question. The count of what was
 * left out is stated, so the model is never told there are three tasks when
 * there are thirty.
 */
export async function taskFragments(
  projectId: string,
  seatName: (id: string) => string,
  now = (): Date => new Date(),
  pendingSnapshot?: Promise<TaskContextSnapshot>,
): Promise<ContextFragment[]> {
  const snapshot = await (pendingSnapshot ?? readTaskContextSnapshot(projectId, now));
  if (snapshot.kind === 'unreadable') {
    return [{
      source: 'task',
      title: 'Active tasks',
      content: `The task index could not be read: ${snapshot.detail}. `
        + 'This is a named absence, not an empty task list.',
      priority: LAYER_PRIORITY.tasks,
      provenance: { kind: 'evidence', at: snapshot.at, detail: 'tasks/index.json' },
    }];
  }
  const settled = new Set(['completed', 'failed', 'cancelled']);
  const active = snapshot.tasks.filter((t) => !settled.has(t.status));
  const done = snapshot.tasks.length - active.length;
  const body = active.length === 0
    ? `This project has no active tasks.${done ? ` ${done} settled ${done === 1 ? 'task is' : 'tasks are'} on file and are not listed here.` : ''}`
    : [
      ...active.map((t) => taskLine(t, seatName)),
      ...(done ? [`(${done} settled ${done === 1 ? 'task is' : 'tasks are'} on file and are not listed here.)`] : []),
    ].join('\n');
  return [{
    source: 'task',
    title: 'Active tasks',
    content: body,
    priority: LAYER_PRIORITY.tasks,
    provenance: { kind: 'evidence', at: snapshot.at, detail: 'tasks/index.json' },
  }];
}
