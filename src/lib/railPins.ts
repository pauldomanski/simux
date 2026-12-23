


import type { Agent, Project } from '../types/estate';

type LaneRef = Pick<Agent, 'id'>;
type ProjectRef = { agents: readonly LaneRef[] };

/** Read the stored list: lane ids only, each once, in his order. A mangled value costs the value and never the read. */
export function readPinnedLanes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const id of raw) {
    if (typeof id !== 'string' || id === '' || out.includes(id)) continue;
    out.push(id);
  }
  return out;
}

/** The pins cleaned against the lanes as they are now: a pin naming no lane is dropped, the rest keep their order. The
 *  same array comes back when nothing needed cleaning, so a store write that changes nothing writes nothing. */
export function cleanPins(projects: readonly ProjectRef[], pins: readonly string[]): string[] {
  const known = new Set<string>();
  for (const project of projects) for (const lane of project.agents) known.add(lane.id);
  const kept = pins.filter((id, i) => known.has(id) && pins.indexOf(id) === i);
  return kept.length === pins.length ? pins as string[] : kept;
}

/** Pin a lane: it goes last among the pinned, after the ones he pinned before it. The same array when already pinned. */
export function withPin(pins: readonly string[], id: string): string[] {
  return pins.includes(id) ? pins as string[] : [...pins, id];
}

/** Unpin a lane. The same array when it was not pinned. */
export function withoutPin(pins: readonly string[], id: string): string[] {
  return pins.includes(id) ? pins.filter((p) => p !== id) : pins as string[];
}

/** May this lane be pinned? Not Assistant's own seat, not an archived lane and not a lane of an archived project. */
export function canPin(project: Pick<Project, 'archived'>, seat: Pick<Agent, 'archived'>, assistant: boolean): boolean {
  return !assistant && seat.archived !== true && project.archived !== true;
}

/** One pinned row: the lane and the project it belongs to. */
export interface PinnedRow<P extends Pick<Project, 'archived'> & { agents: readonly A[] }, A extends Pick<Agent, 'id' | 'archived'>> {
  project: P;
  seat: A;
}

/**
 * THE ROWS THE PINNED GROUP DRAWS, in the order he pinned them. A pin naming no lane is not drawn, nor one {@link canPin}
 * refuses. With a search (`query`, already trimmed and lower case), only the rows `matches` finds, the left side's own
 * test for every other row.
 */
export function pinnedRows<P extends Pick<Project, 'archived'> & { agents: readonly A[] }, A extends Pick<Agent, 'id' | 'archived'>>(
  projects: readonly P[],
  pins: readonly string[],
  opts: { query: string; isAssistant: (project: P, seat: A) => boolean; matches: (project: P, seat: A) => boolean },
): Array<PinnedRow<P, A>> {
  if (pins.length === 0) return [];
  const where = new Map<string, PinnedRow<P, A>>();
  for (const project of projects) for (const seat of project.agents) if (!where.has(seat.id)) where.set(seat.id, { project, seat });
  const out: Array<PinnedRow<P, A>> = [];
  const seen = new Set<string>();
  for (const id of pins) {
    const row = where.get(id);
    if (row === undefined || seen.has(id)) continue;
    seen.add(id);
    if (!canPin(row.project, row.seat, opts.isAssistant(row.project, row.seat))) continue;
    if (opts.query !== '' && !opts.matches(row.project, row.seat)) continue;
    out.push(row);
  }
  return out;
}

/** The lanes that stand in the Pinned group, by id, for taking them out of their projects' lists. */
export function pinnedIds(rows: ReadonlyArray<{ seat: Pick<Agent, 'id'> }>): ReadonlySet<string> {
  return new Set(rows.map((r) => r.seat.id));
}

/** The menu item's words. */
export const PIN_SAID = 'Pin to top';
export const UNPIN_SAID = 'Unpin';
/** The group's head. */
export const PINNED_HEAD = 'Pinned';
