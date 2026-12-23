/* THE ONE STATE LADDER OF A ROW (left side option A, PLAN.md section 3; dmux, 11 Oct 2026).
 *
 * A row on the left side shows one state and never two: the first true reading, from the top of this ladder down. A
 * need is the one thing the rail must never hide, so a fault and a need outrank everything; the clay tray of an
 * open inbox is his own act and comes next; then work, then a wait; a row with none of them is quiet and draws
 * nothing. Pure, no React: the rows and Assistant's block read it, and a fourth kind of state is one line here (a reading,
 * a name in {@link RailState} and a place in {@link RAIL_STATES}) and one class in the sheet that draws it.
 */

export type RailState = 'fault' | 'needs' | 'inbox' | 'working' | 'waiting' | 'quiet';

export interface RailReadings {
  /** The lane, or the project's host, has a fault. */
  fault: boolean;
  /** Something waits on him (a question, a card). */
  needs: boolean;
  /** His inbox is open on this lane. */
  inboxOpen: boolean;
  /** The lane is working. */
  working: boolean;
  /** The lane is waiting on another lane. */
  waiting: boolean;
}

/** The ladder, top to bottom. `quiet` is the floor and is always last. */
export const RAIL_STATES: readonly RailState[] = Object.freeze(
  ['fault', 'needs', 'inbox', 'working', 'waiting', 'quiet'] as RailState[],
);

export function railState(r: RailReadings): RailState {
  if (r.fault) return 'fault';
  if (r.needs) return 'needs';
  if (r.inboxOpen) return 'inbox';
  if (r.working) return 'working';
  if (r.waiting) return 'waiting';
  return 'quiet';
}
