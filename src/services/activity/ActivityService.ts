/* The project activity bus: one vocabulary, one log, one writer.
 *
 * The plan's section 12. Chat, tasks and the browser all need to be able to
 * say "this happened on this project" in the same words, and a surface that
 * wants the project's history should read one file rather than three.
 *
 * WHAT PUBLISHES INTO IT IN THIS BUILD, named so the bound is checkable:
 * TaskService, and nothing else. It publishes ten facts, one per meaningful
 * move in a task's life, and every one of them is a fact a person would want
 * in a history: created, dispatch refused, dispatched, acknowledged,
 * running, blocked, sent for review, completed, failed, cancelled. Chat does
 * not publish a message, the terminal does not publish a byte, and the
 * plan's own rule (do not stream every PTY byte into it) is therefore true
 * of this build by construction rather than by discipline.
 *
 * DECISION D4: activity is a FILTER inside the tasks surface, not a second
 * surface with its own door. This service is the data behind that filter.
 */

import { appendActivity, readActivity, type ActivityRead } from '../../lib/persistence/activityFiles';
import type { ProjectActivityEvent, ActivitySource } from '../../types/activity';
import { ulid } from '../chat/ChatService';

/* Listeners, per project. A surface subscribes and re-reads; the bus never
 * hands a partial view out of memory, so a reader and the file cannot
 * disagree. */
const listeners = new Map<string, Set<() => void>>();

export function subscribeActivity(projectId: string, cb: () => void): () => void {
  const set = listeners.get(projectId) ?? new Set<() => void>();
  set.add(cb);
  listeners.set(projectId, set);
  return () => {
    const live = listeners.get(projectId);
    if (!live) return;
    live.delete(cb);
    if (live.size === 0) listeners.delete(projectId);
  };
}

function announce(projectId: string): void {
  for (const cb of listeners.get(projectId) ?? []) cb();
}

export interface PublishInput {
  projectId: string;
  source: ActivitySource;
  type: string;
  summary: string;
  detail?: Record<string, unknown>;
  /** The moment the fact happened, when the caller knows it. Absent means
   *  now, which is the moment it was published. */
  at?: string;
}

/**
 * Write one project level fact. Never throws for a file that would not
 * write: an activity log is a record of work, and losing the record must
 * never lose the work. The failure is returned as `null` so a caller that
 * cares can say so, and every caller in this build carries on.
 */
export async function publish(input: PublishInput): Promise<ProjectActivityEvent | null> {
  const event: ProjectActivityEvent = {
    id: `act_${ulid()}`,
    projectId: input.projectId,
    at: input.at ?? new Date().toISOString(),
    source: input.source,
    type: input.type,
    summary: input.summary,
    ...(input.detail ? { detail: input.detail } : {}),
  };
  try {
    await appendActivity(event);
  } catch {
    return null;
  }
  announce(input.projectId);
  return event;
}

/** The project's history, oldest first, with whatever the read could not
 *  parse counted rather than hidden. */
export async function listActivity(projectId: string): Promise<ActivityRead> {
  return readActivity(projectId);
}
