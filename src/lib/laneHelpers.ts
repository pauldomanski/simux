

import { useSyncExternalStore } from 'react';
import { useStore } from '../store/useStore';
import { bgIsRunning, displaySentence, purposeSentence } from './backgroundStates';
import type { BgKind, BgModel, BgRow } from './backgroundTypes';
import { laneJobsOf, SUBAGENTS_READ_MAX_AGE_MS, type HostSubagentsRead } from './laneIntel';
import { laneJobWords } from './laneJobsPill';
import { useLaneWork, useLaneWorkExtras, type LaneWorkExtras } from './laneWork';
import { provenWorkOf, subagentProvesWork, workerProvesWork } from './seatReading';
import { onSubagentListChange, subagentListFor } from './subagentList';

/** The kinds of the background model that are a lane's helpers. Shells and monitors are not. */
export const HELPER_KINDS: readonly BgKind[] = ['subagent', 'workflow', 'codex', 'job'];

/** How many helpers the lane has live in the dock's model and beside it: each live helper row once by its key, plus
 *  each labelled long job. Zero for no model and no extras. */
export function liveHelperCount(model: BgModel | null, extras: LaneWorkExtras | null): number {
  const seen = new Set<string>();
  if (model !== null) {
    const rows: BgRow[] = [...model.pills, ...model.groups.flatMap((group) => group.rows), ...model.ended];
    for (const row of rows) {
      if (seen.has(row.key) || !HELPER_KINDS.includes(row.kind) || !bgIsRunning(row)) continue;
      seen.add(row.key);
    }
  }
  return seen.size + (extras?.running?.count ?? 0);
}

let listVersion = 0;
function subscribeList(cb: () => void): () => void {
  return onSubagentListChange(() => { listVersion += 1; cb(); });
}
const readListVersion = (): number => listVersion;

/**
 * THE ONE EXPORT THE NOW CARD READS (helpersLive): how many helpers one lane has live, never null. The open lane's
 * count comes from the model the dock published; any other lane's from the estate sweep's proven work. Re-read when
 * the dock publishes, when the sweep answers and when the dock's sub-agent list moves.
 */
export function useLaneHelpersLive(host: string | null, lane: string | null): number {
  const model = useLaneWork(host, lane);
  const extras = useLaneWorkExtras(host, lane);
  const sweep = useStore((s) => (host === null ? undefined : s.subagentsFeed[host]));
  useSyncExternalStore(subscribeList, readListVersion, readListVersion);
  if (host === null || lane === null) return 0;
  if (model !== null) return liveHelperCount(model, extras);
  return provenWorkOf(sweep, lane, subagentListFor(host, lane), Date.now()).total;
}




/** One piece of the lane's running work, by its own sentence. */
export interface LiveWorkItem {
  /** Stable across reads: the model row's key, a workflow step's agent under its run, a job's pid. */
  key: string;
  /** Its own sentence, the label the estate wrote ("Check the phone build on a small screen"), through the plain
   *  sentence seam every helper's purpose passes, so never a code, a path or an id. */
  words: string;
  /** When it started, epoch ms, for its own clock; null when no start is on record. */
  since: number | null;
}

/** A helper's words as the live block says them: its label as the estate wrote it, through the pill's own seam
 *  (`purposeSentence`, then `displaySentence` for its capital and no trailing stop). A label that is a code, a path, a
 *  command or carries an estate word reads the kind's own sentence instead, as its pill did. */
export function liveWorkWords(kind: BgKind, sources: string | null | readonly (string | null)[]): string {
  return displaySentence(purposeSentence(kind, sources));
}

const seconds = (s: number | null | undefined): number | null => (
  s === null || s === undefined || !Number.isFinite(s) ? null : s * 1000
);

/** Newest first; a piece with no start on record after every one with a start, each kind in the order it came. */
function newestFirst(items: LiveWorkItem[]): LiveWorkItem[] {
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => {
      const sa = a.item.since;
      const sb = b.item.since;
      if (sa === null || sb === null) return sa === sb ? a.i - b.i : sa === null ? 1 : -1;
      return sb - sa || a.i - b.i;
    })
    .map(({ item }) => item);
}

/** A WORKFLOW'S RUNNING STEPS, each by its own label and its own start: the ledger items the model folded into the
 *  run (lib/backgroundWork `workflowSources`; the real dmux ledger of 18 Oct carries one per step, each with its plain
 *  label and `started_at`), less any the run's journal has a result for. A run whose ledger names no step it still
 *  runs is drawn as one line by its own name. */
function workflowSteps(row: BgRow): LiveWorkItem[] {
  if (row.source.kind !== 'workflow') return [];
  const ended = new Set((row.workflow?.agents ?? [])
    .filter((agent) => agent.state === 'done' || agent.state === 'paused')
    .map((agent) => agent.agentId));
  const out: LiveWorkItem[] = [];
  row.source.items.forEach((item, i) => {
    if (item.proof === 'unproven' || (item.id !== null && ended.has(item.id))) return;
    out.push({
      key: `${row.key}:${item.id ?? `at-${i}`}`,
      words: liveWorkWords('subagent', item.label),
      since: seconds(item.startedAt) ?? row.startedAt,
    });
  });
  return out;
}

/**
 * THE LINES, FROM THE DOCK'S OWN MODEL: every row {@link liveHelperCount} counts (a live sub-agent, workflow, Codex
 * round or job, once by its key), a workflow opened into its running steps, plus each labelled long job beside the
 * model. Newest first. Empty for no model and nothing beside it.
 */
export function liveWorkOf(model: BgModel | null, extras: LaneWorkExtras | null): LiveWorkItem[] {
  const out: LiveWorkItem[] = [];
  const seen = new Set<string>();
  if (model !== null) {
    const rows: BgRow[] = [...model.pills, ...model.groups.flatMap((group) => group.rows), ...model.ended];
    for (const row of rows) {
      if (seen.has(row.key) || !HELPER_KINDS.includes(row.kind) || !bgIsRunning(row)) continue;
      seen.add(row.key);
      const steps = row.kind === 'workflow' ? workflowSteps(row) : [];
      if (steps.length > 0) out.push(...steps);
      else out.push({ key: row.key, words: liveWorkWords(row.kind, row.purpose), since: row.startedAt });
    }
  }
  for (const job of extras?.running?.jobs ?? []) {
    out.push({ key: `running:${job.pid}`, words: laneJobWords(job), since: job.startedAt });
  }
  return newestFirst(out);
}

/**
 * THE LINES FOR A LANE THE DOCK HAS NOT SPOKEN FOR YET (the first read after a click, about a second on his link), from
 * the estate sweep the rail reads, by its own proofs (lib/seatReading): sub-agents the ledger proves running (a
 * workflow's steps are its ledger items, so each is its own line), observed Codex rounds, and live labelled jobs.
 * Nothing for a sweep that has not answered or has aged past its window.
 */
export function liveWorkOfSweep(read: HostSubagentsRead | undefined, lane: string, now: number): LiveWorkItem[] {
  if (read === undefined || read.kind !== 'read' || now - read.readAt > SUBAGENTS_READ_MAX_AGE_MS) return [];
  const out: LiveWorkItem[] = [];
  const ledger = read.lanes[lane];
  if (ledger !== undefined && ledger.kind === 'items' && ledger.dead === null) {
    ledger.items.forEach((item, i) => {
      if (!subagentProvesWork(item.proof)) return;
      out.push({
        key: `subagent:${item.id ?? `at-${i}`}`,
        words: liveWorkWords('subagent', item.label),
        since: seconds(item.startedAt),
      });
    });
  }
  const workers = read.workerLanes[lane];
  if (workers !== undefined && workers.kind === 'items') {
    workers.items.forEach((item, i) => {
      if (!workerProvesWork(item)) return;
      out.push({
        key: `codex:${item.pid ?? `at-${i}`}`,
        words: liveWorkWords('codex', [item.purpose, item.label]),
        since: seconds(item.runSince ?? item.startedAt),
      });
    });
  }
  for (const job of laneJobsOf(read, lane, now)) {
    out.push({ key: `running:${job.pid}`, words: laneJobWords(job), since: job.startedAt });
  }
  return newestFirst(out);
}
