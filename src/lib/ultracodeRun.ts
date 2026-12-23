/* WHEN AN ULTRACODE IS RUNNING (Hairline bottom bar, 13 Oct 2026).
 *
 * The app cannot read "UltraCode is on" from the lane. It can read the lane's helper ledger (lane_subagents@1), whose
 * items carry a harness and a workflow id. A workflow run is many agents at once, so this file calls a run what the
 * ledger shows as two or more live items of one workflow. Two facts stay apart:
 *   - the MODE (the lane's effort reads "ultracode"), which lights the pill;
 *   - the RUN (this file's rule), which lights the pill and the light round the band.
 * Pure: no clock, no React, no I/O. Only top level items are read; helpers of helpers are not walked.
 * The rule is the brief's section 3.1; the number two is one named constant. */
import type { LaneSubagentItem } from './laneIntel';

/** "Many agents at once" needs this many live agents of one workflow. This draft's choice, held here alone. */
export const ULTRACODE_RUN_MIN_AGENTS = 2;

export interface UltracodeRun {
  /** The workflow id the agents share. */
  workflow: string;
  /** How many live agents of that workflow the ledger holds. */
  agents: number;
  /** The earliest start among them, or null when none states one. */
  startedAt: number | null;
}

export type RunItem = Pick<LaneSubagentItem, 'proof' | 'harness' | 'workflow' | 'startedAt'>;

/** Proof words that count as live. A pending item has no harness yet; an unproven one is not running. */
function liveProof(proof: string | null | undefined): boolean {
  return proof === 'open' || proof === 'ledger';
}

/** The run the ledger shows, or null. When two runs qualify, the one with more agents wins; on a tie, the earlier
 *  start wins (a run with no stated start loses a tie to one with a start). */
export function ultracodeRun(items: readonly RunItem[] | null): UltracodeRun | null {
  if (!items || items.length === 0) return null;
  const byWorkflow = new Map<string, { agents: number; startedAt: number | null }>();
  for (const item of items) {
    if (!item) continue;
    if (item.harness !== 'workflow') continue;
    if (typeof item.workflow !== 'string' || item.workflow === '') continue;
    if (!liveProof(item.proof)) continue;
    const start = typeof item.startedAt === 'number' && Number.isFinite(item.startedAt) ? item.startedAt : null;
    const seen = byWorkflow.get(item.workflow);
    if (!seen) {
      byWorkflow.set(item.workflow, { agents: 1, startedAt: start });
      continue;
    }
    seen.agents += 1;
    if (start !== null && (seen.startedAt === null || start < seen.startedAt)) seen.startedAt = start;
  }
  let best: UltracodeRun | null = null;
  for (const [workflow, { agents, startedAt }] of byWorkflow) {
    if (agents < ULTRACODE_RUN_MIN_AGENTS) continue;
    const candidate: UltracodeRun = { workflow, agents, startedAt };
    if (best === null || beats(candidate, best)) best = candidate;
  }
  return best;
}

function beats(a: UltracodeRun, b: UltracodeRun): boolean {
  if (a.agents !== b.agents) return a.agents > b.agents;
  const as = a.startedAt === null ? Number.POSITIVE_INFINITY : a.startedAt;
  const bs = b.startedAt === null ? Number.POSITIVE_INFINITY : b.startedAt;
  return as < bs;
}

/** The pill's state: "run" when a run is given, else "on" when the effort is "ultracode", else "rest". */
export function ultracodePillState(effort: string | null, run: UltracodeRun | null): 'rest' | 'on' | 'run' {
  if (run) return 'run';
  return effort === 'ultracode' ? 'on' : 'rest';
}
