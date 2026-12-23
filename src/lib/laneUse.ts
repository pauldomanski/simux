


import type { Project } from '../types/estate';

/** How far back a send or an open keeps a lane on the list. */
export const LANE_USE_DAYS = 14;
export const LANE_USE_WINDOW_MS = LANE_USE_DAYS * 24 * 60 * 60 * 1000;

/** His choice for one lane: always on the list, or never on it. No choice is the 14 day rule. */
export type LaneShow = 'always' | 'hidden';

/** The last time each seat was opened or left, epoch ms, by seat id. */
export type LaneUse = Readonly<Record<string, number>>;

/**
 * The record with these seats stamped at `at`. The SAME map when nothing moves, so a lane switch that stamps the lane
 * it already stamped this millisecond does not tell every reader the record changed.
 */
export function noteLaneUse(use: LaneUse, ids: readonly string[], at: number): LaneUse {
  if (!Number.isFinite(at)) return use;
  let next: Record<string, number> | null = null;
  for (const id of ids) {
    if (typeof id !== 'string' || id === '') continue;
    const held = (next ?? use)[id];
    if (held !== undefined && held >= at) continue;
    next ??= { ...use };
    next[id] = at;
  }
  return next ?? use;
}

/** What the rule reads, all handed in. */
export interface VisibilityInput {
  projects: readonly Project[];
  laneUse: LaneUse;
  laneShow: Readonly<Record<string, LaneShow>>;
  /** When the app started recording, or null when it has not. */
  laneUseSince: number | null;
  now: number;
  /** The seats that need him now (the Needs you list). */
  needs: ReadonlySet<string>;
  /** The open seat. */
  selected: string;
  /** The latest note each seat's lane filed to his inbox, epoch ms, by seat id. Read only during the record's first
   *  fortnight. */
  noted?: Readonly<Record<string, number>>;
}

/** Why a lane is on the list, or why it is not. */
export type LaneVisibility = 'always' | 'needs' | 'open' | 'used' | 'noted' | 'unrecorded' | 'hidden' | 'unused';

/** One seat's answer. */
export function laneVisibility(input: VisibilityInput, seatId: string): LaneVisibility {
  const choice = input.laneShow[seatId];
  if (choice === 'always') return 'always';
  if (choice === 'hidden') return 'hidden';
  if (input.laneUseSince === null) return 'unrecorded';
  if (input.needs.has(seatId)) return 'needs';
  if (seatId === input.selected) return 'open';
  const used = input.laneUse[seatId];
  if (used !== undefined && input.now - used <= LANE_USE_WINDOW_MS) return 'used';
  if (input.now - input.laneUseSince < LANE_USE_WINDOW_MS) {
    const noted = input.noted?.[seatId];
    if (noted !== undefined && input.now - noted <= LANE_USE_WINDOW_MS) return 'noted';
  }
  return 'unused';
}



export function shownBy(visibility: LaneVisibility): boolean {
  return visibility !== 'hidden';
}

/** A lane that is not on the list, with the project it belongs to. */
export interface HiddenLane {
  projectId: string;
  agentId: string;
}

/**
 * The rail's split: every live seat of every project, shown or hidden. A one lane project is never split (its one row
 * IS the project, and projects always show), and an archived seat is in neither half: it lives in the archive drawer.
 */
export function railSplit(input: VisibilityInput): { hidden: HiddenLane[]; shown: ReadonlySet<string> } {
  const hidden: HiddenLane[] = [];
  const shown = new Set<string>();
  for (const project of input.projects) {
    const live = project.agents.filter((a) => !a.archived);
    for (const agent of live) {
      if (project.archived || live.length === 1 || shownBy(laneVisibility(input, agent.id))) shown.add(agent.id);
      else hidden.push({ projectId: project.id, agentId: agent.id });
    }
  }
  return { hidden, shown };
}
