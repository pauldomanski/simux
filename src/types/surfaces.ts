/* The project surface model, exactly as the implementation plan's section 4.1.
 *
 * This file is the seam Chat and Browser both sit on: which surface the middle
 * band is showing, per project, as ids only. It deliberately imports nothing
 * from estate.ts. A surface selection names things by id and never holds the
 * objects, so a selection can never go stale against the estate it points into;
 * whoever renders a surface resolves the ids at render time, the same rule the
 * store already keeps for `proj` and `agent`.
 *
 * `proj` and `agent` keep their existing meaning (plan section 4.2). The
 * selection here is a THIRD fact beside them: clicking a seat sets all three,
 * pressing a chat or browser chip sets `proj` and the surface and leaves
 * `agent` alone, so returning to the agent surface returns to the seat the
 * operator left.
 */

/** Every surface a project can show in the middle band. `agent` is the
 *  existing Console; the others land behind their own PRs. */
export type ProjectSurfaceKind =
  | 'agent'
  | 'chat'
  | 'tasks'
  | 'activity'
  | 'files';

/** What the middle band is showing right now. Ids only, never objects. */
export type ProjectSurfaceSelection =
  | {
      kind: 'agent';
      projectId: string;
      agentId: string;
    }
  | {
      kind: 'chat';
      projectId: string;
      threadId?: string;
    }
  | {
      kind: 'tasks';
      projectId: string;
      /** A task the selection is filtered to, by id. OPEN on a card in a
       *  thread sets it (TASKS.md section 4); the tasks door in the project
       *  row menu leaves it absent, which is the whole list. Ids only, like
       *  every other member here, so a task that has gone costs a filter
       *  and never the surface. */
      taskId?: string;
    }
  | {
      kind: 'activity';
      projectId: string;
    }
  | {
      kind: 'files';
      projectId: string;
    };

/** True when `v` is one of the six surface kinds. The persistence reader uses
 *  this so a mangled preference costs one preference and never the read, the
 *  same law every other estate field follows. */
export function isSurfaceKind(v: unknown): v is ProjectSurfaceKind {
  return v === 'agent' || v === 'chat' || v === 'tasks'
    || v === 'activity' || v === 'files';
}



export function isRestorableSurface(v: unknown): v is ProjectSurfaceKind {
  return isSurfaceKind(v) && v !== 'chat' && v !== 'tasks';
}
