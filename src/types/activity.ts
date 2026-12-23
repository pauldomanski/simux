/* The project activity bus's types: the plan's section 12, unchanged.
 *
 * One event vocabulary that chat, tasks and the browser all publish into, so
 * a project has one readable history rather than three private logs. The
 * plan's own bound is the important half and it is enforced by the publisher
 * rather than by hope: DO NOT STREAM EVERY PTY BYTE INTO IT. Only meaningful
 * project level facts are published, and every publisher in this build is
 * named in ActivityService's header.
 *
 * DECISION D4, taken and recorded: there is ONE tasks door, and activity is a
 * filter inside the tasks surface rather than a second surface with a second
 * door. The surface kind exists in types/surfaces.ts and stays reachable, so
 * the decision is reversible without a migration.
 */

export type ActivitySource =
  | { kind: 'agent'; agentId: string }
  | { kind: 'chat'; threadId: string }
  | { kind: 'task'; taskId: string }
  | { kind: 'browser'; browserProfileId: string }
  | { kind: 'connection'; connectionId: string }
  | { kind: 'system' };

export interface ProjectActivityEvent {
  id: string;                    // 'act_' + ulid
  projectId: string;
  at: string;
  source: ActivitySource;
  /** A short machine word for the kind of fact, e.g. 'task.dispatched'. */
  type: string;
  /** One sentence a human reads. It says what happened and nothing else. */
  summary: string;
  detail?: Record<string, unknown>;
}
