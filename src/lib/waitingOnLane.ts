


import type { Agent, AgentStatus } from '../types/estate';
import { BG_WAITING_ON, type BackgroundBlock, type BgTaskRecord } from './backgroundTypes';
import { byId } from './waitingOn';
import { SUBAGENTS_READ_MAX_AGE_MS } from './laneIntel';
import { laneNamer, type LaneNamer } from './laneNames';

/** The status the task tools write for a task being worked now. */
const IN_PROGRESS = 'in_progress';

/** "Waiting on <lane>: <what for>", whitespace already folded. The lane is everything up to the
 *  first colon; the words after it may be empty. */
const LANE_WAIT = /^Waiting on ([^:]+):(.*)$/;

/** Names that are a person and never a lane. */
const NOT_A_LANE = new Set(['operator']);

/** What one task's subject says it waits on: the other lane's name as the lane wrote it, and what
 *  for. */
export interface LaneWaitWords {
  lane: string;
  what: string;
}

/** The lane's wait, and the task it came from (the task a lane with a stale wait has to close). */
export interface LaneWait extends LaneWaitWords {
  taskId: string;
}



export function laneWaitWords(subject: string | null): LaneWaitWords | null {
  if (subject === null) return null;
  const text = subject.replace(/\s+/g, ' ').trim();
  const match = LANE_WAIT.exec(text);
  if (match === null) return null;
  const lane = match[1].trim();
  if (lane === '' || NOT_A_LANE.has(lane.toLowerCase())) return null;
  return { lane, what: match[2].trim() };
}

/** A task as the wait grammar needs it: an id and a subject. */
export interface WaitTaskWords {
  id: string;
  subject: string | null;
}

/** The first of these tasks, in numeric id order (lib/waitingOn's order), whose subject
 *  {@link laneWaitWords} counts. The caller hands over only the IN PROGRESS tasks. The dock's
 *  block and the estate feed both run through this one helper, so the two read one grammar in one
 *  order. */
export function firstLaneWait(tasks: readonly WaitTaskWords[]): LaneWait | null {
  const going = tasks.slice().sort((a, b) => byId(a as BgTaskRecord, b as BgTaskRecord));
  for (const task of going) {
    const words = laneWaitWords(task.subject);
    if (words !== null) return { ...words, taskId: task.id };
  }
  return null;
}

/**
 * The lane's wait: the first IN PROGRESS task, in numeric id order (lib/waitingOn's order), whose
 * subject the parser counts. A pending task is not being waited on yet, and a completed or deleted
 * one is gone from the block, so the wait clears on the first read after the lane ticks it off.
 * A block with no live session binding carries no checklist and so no wait.
 */
export function waitingOnLane(block: BackgroundBlock): LaneWait | null {
  if (block.session === null) return null;
  return firstLaneWait(block.tasks.filter((task) => task.status === IN_PROGRESS));
}

/** Fold a name for comparison: one space, any case. */
function fold(name: string): string {
  return name.replace(/\s+/g, ' ').trim().toLowerCase();
}



export function laneWaitShown(
  written: string,
  agents: readonly Pick<Agent, 'id' | 'name' | 'workspace'>[],
  namer: LaneNamer = laneNamer(),
): string {
  const wanted = fold(written);
  const lockedName = (agent: Pick<Agent, 'workspace'>): string | null => namer.locked(agent.workspace)?.name ?? null;
  const byAddress = agents.find((agent) => fold(agent.workspace) === wanted);
  const addressed = byAddress === undefined ? null : lockedName(byAddress);
  if (addressed !== null) return addressed;
  const known = agents.find((agent) => {
    if (fold(agent.name) === wanted || fold(agent.workspace) === wanted || fold(agent.id) === wanted) return true;
    const locked = lockedName(agent);
    return locked !== null && fold(locked) === wanted;
  });
  const seated = known === undefined ? null : lockedName(known);
  if (seated !== null) return seated;
  const asAddress = namer.locked(written) ?? namer.locked(wanted);
  if (asAddress !== null) return asAddress.name;
  return known?.name ?? written;
}

/** The row's second line while it waits: "Waiting on The Lead". */
export function laneWaitLine(shown: string): string {
  return `${BG_WAITING_ON}${shown}`;
}

/* ------------------------------------------------------------------------------------------------
 * PRECEDENCE, one rule.
 * --------------------------------------------------------------------------------------------- */

/** The four states the rule ranks, first wins. */
export const SEAT_WAIT_ORDER = ['operator', 'working', 'lane', 'idle'] as const;
export type SeatWait = typeof SEAT_WAIT_ORDER[number];



export function seatWait(status: AgentStatus, asking: boolean, waitsOnLane: boolean): SeatWait | null {
  if (asking) return 'operator';
  if (status === 'working') return 'working';
  if (status === 'idle' || status === 'waiting') {
    if (waitsOnLane) return 'lane';
    return status === 'waiting' ? 'operator' : 'idle';
  }
  return null;
}

/* ------------------------------------------------------------------------------------------------
 * THE CHANNEL, lib/subagentList's shape: what the dock read, a subscriber set and a version a
 * `useSyncExternalStore` reader compares. The reading lives as long as the dock draws its lane and
 * is withdrawn with null on unmount and on any change of lane.
 * --------------------------------------------------------------------------------------------- */

/** The dock layer: a string is the lane's wait as it wrote it, and null means the dock READ the
 *  lane and it waits on nobody (which, unlike no entry, hides an estate reading for that lane). */
let published: Record<string, string | null> = {};
/** The estate layer, one whole map per host, replaced by each sweep, with the app's clock at the
 *  reading. */
let estate: Record<string, { waits: Record<string, string | null>; readAt: number }> = {};
let version = 0;
const subs = new Set<() => void>();

function key(host: string, lane: string): string {
  return `${host}\u0000${lane}`;
}

/** The name one lane waits on, as it wrote it, or null when it waits on no lane or nobody is
 *  reading it. The dock's entry when one is present; else the estate feed's entry while its
 *  reading is within {@link SUBAGENTS_READ_MAX_AGE_MS}; else null. Subscribe through
 *  {@link onLaneWaitChange}; a reader that must see the age bound pass re-asks on its own tick. */
export function laneWaitFor(host: string, lane: string): string | null {
  const at = key(host, lane);
  if (at in published) return published[at];
  const reading = estate[host];
  if (reading === undefined || Date.now() - reading.readAt > SUBAGENTS_READ_MAX_AGE_MS) return null;
  return reading.waits[lane] ?? null;
}

function wake(): void {
  version += 1;
  subs.forEach((cb) => cb());
}

/** The dock publishes its lane's wait here: a name, or null for "read, waits on nobody". Subscribers
 *  wake only when the entry moves. {@link withdrawLaneWait} removes the entry. */
export function publishLaneWait(host: string, lane: string, written: string | null): void {
  const at = key(host, lane);
  if (at in published && published[at] === written) return;
  published = { ...published, [at]: written };
  wake();
}

/** The dock stops speaking for the lane (unmount, a change of lane, or a reading it does not
 *  have), so the estate feed's entry shows through. */
export function withdrawLaneWait(host: string, lane: string): void {
  const at = key(host, lane);
  if (!(at in published)) return;
  const next = { ...published };
  delete next[at];
  published = next;
  wake();
}

/** The estate sweep publishes one host's whole map of waits, replacing what that host had. A
 *  failed sweep publishes an empty map, so it clears at once. Wakes only when the map or its clock
 *  moved. */
export function publishEstateWaits(host: string, waits: Record<string, string | null>, readAt: number): void {
  const before = estate[host];
  const names = Object.keys(waits);
  if (before !== undefined && before.readAt === readAt) {
    const same = names.length === Object.keys(before.waits).length
      && names.every((lane) => before.waits[lane] === waits[lane]);
    if (same) return;
  }
  if (before === undefined && names.length === 0) return;
  estate = { ...estate, [host]: { waits: { ...waits }, readAt } };
  wake();
}

/** Subscribe to changes. Returns the unsubscribe. */
export function onLaneWaitChange(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** The counter a `useSyncExternalStore` reader compares. */
export function laneWaitVersion(): number {
  return version;
}

/** Test seam: back to a fresh module without a re-import. */
export function resetLaneWaitsForTest(): void {
  published = {};
  estate = {};
  version = 0;
  subs.clear();
}

