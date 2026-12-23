


import type { AgentStatus } from '../types/estate';
import {
  isCodexKindWord, laneJobsOf, subagentTally, SUBAGENTS_READ_MAX_AGE_MS,
  type HostSubagentsRead,
} from './laneIntel';
import type { Presence } from './presence';
import { subagentRowLedgerItem, type SubagentListRead } from './subagentList';

/** The proven parts of a lane's background work, each counted by its own proof. */
export interface ProvenWork {
  /** Sub-agents the ledger proves active. */
  subagents: number;
  /** Stamped Codex rounds the lane host saw running. */
  codex: number;
  /** The lane's own long jobs, proven live. */
  running: number;
  /** The three together. */
  total: number;
}

export const NO_PROVEN_WORK: ProvenWork = { subagents: 0, codex: 0, running: 0, total: 0 };

/** Does this proof word say the ledger proves the sub-agent running? Only `open` and `ledger`. */
export function subagentProvesWork(proof: string | null): boolean {
  return proof === 'open' || proof === 'ledger';
}

/** Is this worker item a stamped Codex round the lane host saw running? A desk round is not. */
export function workerProvesWork(item: { proof: string | null; kind: string | null }): boolean {
  return item.proof === 'observed' && item.kind !== 'desk' && isCodexKindWord(item.kind);
}

/** The sweep, when it answered and is still fresh; else null (the ring's own rule). */
function freshSweep(read: HostSubagentsRead | undefined, now: number): Extract<HostSubagentsRead, { kind: 'read' }> | null {
  return read !== undefined && read.kind === 'read' && now - read.readAt <= SUBAGENTS_READ_MAX_AGE_MS ? read : null;
}

/** Sub-agents the dock's own list proves: its direct rows backed by a ledger item whose proof is
 *  `open` or `ledger`, whether the row is that item or a screen row whose title claimed it (the
 *  sign off check of 4 Oct 2026: a running sub-agent listed on the docked seat's own screen is a
 *  title joined row, and reading only `item` left that seat idle). A declared count and a screen
 *  row that claimed nothing (a stopped workflow the TUI still lists) prove nothing. */
function provenOfList(list: SubagentListRead): number {
  if (list.source === 'declared') return 0;
  return list.rows.filter((row) => {
    if (row.depth !== 0) return false;
    const item = subagentRowLedgerItem(row);
    return item !== null && subagentProvesWork(item.proof);
  }).length;
}

/**
 * THE PROVEN WORK UNDER ONE LANE, from the same sources the rail row's count is drawn from, so the
 * proven part is always inside the count and a seat can never read working with no ring under it.
 *
 * For the seat a dock is drawing, its sub-agents come from the dock's published list (`drawn`), as
 * the rail's count does; for every other seat, from the sweep's copy of the lane's ledger. Codex
 * rounds and long jobs come from the fresh sweep for every seat.
 */
export function provenWorkOf(
  read: HostSubagentsRead | undefined,
  lane: string,
  drawn: SubagentListRead | null,
  now: number,
): ProvenWork {
  const sweep = freshSweep(read, now);
  let subagents = 0;
  if (drawn !== null && drawn.count !== null) {
    subagents = Math.min(drawn.count, provenOfList(drawn));
  } else {
    const ledger = sweep?.lanes[lane];
    if (ledger !== undefined && ledger.kind === 'items' && ledger.dead === null) {
      const live = subagentTally(ledger).live;
      subagents = live > 0
        ? Math.min(live, ledger.items.filter((item) => subagentProvesWork(item.proof)).length)
        : 0;
    }
  }
  const workers = sweep?.workerLanes[lane];
  const codex = workers !== undefined && workers.kind === 'items'
    ? workers.items.filter(workerProvesWork).length
    : 0;
  const running = laneJobsOf(read, lane, now).length;
  return { subagents, codex, running, total: subagents + codex + running };
}

/** What one seat is, for the rule: the PTY's reading and the three facts that may change it. */
export interface SeatFacts {
   
  asking: boolean;
  /** The seat's lane is proven present, or no presence reader is wired (which claims nothing). */
  present: boolean;
  /** How much proven background work runs under the seat ({@link provenWorkOf}'s total). */
  provenWork: number;
}



export function seatReading(status: AgentStatus, seat: SeatFacts): AgentStatus {
  if (seat.asking || !seat.present || seat.provenWork <= 0) return status;
  return status === 'idle' || status === 'waiting' ? 'working' : status;
}

/** Is a presence verdict one the rule may read activity under? Undefined claims nothing. */
export function presentForReading(presence: Presence | undefined): boolean {
  return presence === undefined || presence === 'PRESENT';
}
