


import {
  feedRows,
  filingStampTime,
  rowAnswerHeadline,
  rowHost,
  type AnswerRowRead,
  type AnswersFeed,
} from './answers';
import { askAge } from './laneAnswer';
import {
  SUBAGENTS_READ_MAX_AGE_MS,
  type AttentionMarker,
  type SubagentsFeed,
} from './laneIntel';
import { canonicalHost } from './lanes';
import { hostKey, type Presence } from './presence';
import { laneNamer, type LaneNamer } from './laneNames';
import { provenWorkOf, seatReading } from './seatReading';
import { subagentListFor } from './subagentList';
import type { AccountTrouble } from './accountTrouble';
import type { Agent, AgentStatus, Project } from '../types/estate';

/** The sentence when the rail has no live lane at all. */
export const GLANCE_NO_LANES = 'No lanes are on the rail yet.';
/** The sentence while the inbox has not been read once yet. */
export const GLANCE_INBOX_LOADING = 'Reading the inbox for each lane\'s latest update.';
/** The sentence when the inbox could not be read. */
export const GLANCE_INBOX_FAILED = 'The inbox could not be read, so some updates may be missing.';
/** A lane with no inbox note and no turn end on record. */
export const GLANCE_NO_UPDATE = 'No update on record.';
/** A lane with nothing running and no title. */
export const GLANCE_NO_TASK = 'No task on record.';
/** The update line a turn end stands for. */
export const GLANCE_TURN_END = 'Finished its last turn.';

/** Where a row's update came from. */
export type GlanceUpdateSource = 'inbox' | 'turn' | 'none';

export interface GlanceRow {
  agentId: string;
  projectId: string;
  name: string;
  lane: string;
  /** The one line task. */
  task: string;
  /** True when {@link task} names running work, false when it is the title. */
  taskRunning: boolean;
  status: AgentStatus;
  presence: Presence;
  asking: boolean;
  /** What is wrong with the lane's account (lib/accountTrouble), or null: the rail's red dot, never the asking yellow. */
  account: AccountTrouble | null;
  /** The one line update, or null while the inbox has not been read and the
   *  lane has no turn end either; the overlay says the inbox sentence then. */
  update: string | null;
  updateSource: GlanceUpdateSource;
  /** Epoch ms of the update, or null when nobody can say. */
  updateAt: number | null;
  /** "5 minutes ago", "just now", or null. */
  updateAge: string | null;
}

export interface GlanceGroup {
  projectId: string;
  name: string;
  rows: GlanceRow[];
}

export interface GlanceInput {
  projects: readonly Project[];
  answers: AnswersFeed;
  subagentsFeed: SubagentsFeed;
  /** The rail's presence for one seat (store `presenceOf`). */
  presence: (project: Project, agent: Agent) => Presence;
  /** The rail's asking reading for one seat (`agentAsking`). */
  asking: (agentId: string) => boolean;
  /** The rail's account trouble reading for one seat (`agentAccount`); absent reads as none. */
  account?: (agentId: string) => AccountTrouble | null;
  /** The lane's attention marker, or null (`laneAttention`). */
  marker: (lane: string, host: string) => AttentionMarker | null;
  now: number;
}



function glanceStatus(input: GlanceInput, host: string, project: Project, agent: Agent): AgentStatus {
  const work = provenWorkOf(input.subagentsFeed[host], agent.workspace, subagentListFor(host, agent.workspace), input.now);
  return seatReading(agent.status, {
    asking: input.asking(agent.id),
    present: input.presence(project, agent) === 'PRESENT',
    provenWork: work.total,
  });
}

/** "5 minutes ago" from an epoch ms, through the rail's own age words. */
export function glanceAge(at: number | null, now: number): string | null {
  if (at === null) return null;
  const age = askAge(at / 1000, now);
  if (age === null) return null;
  return age === 'just now' ? age : `${age} ago`;
}

/** The inbox's own sentence for the whole view, or null when it read cleanly. */
export function glanceInboxSentence(feed: AnswersFeed): string | null {
  if (feed.kind === 'unread') return GLANCE_INBOX_LOADING;
  if (feed.kind === 'absent') return GLANCE_INBOX_FAILED;
  return null;
}

function laneAt(host: string, lane: string): string {
  return `${canonicalHost(host)}\u0000${lane}`;
}

/**
 * The newest note each lane filed, keyed by host and lane, in ONE pass.
 *
 * Newest by the filing stamp; a note whose stamp does not read keeps its place
 * only when nothing dated has been seen, and ties keep the listing's order,
 * which is newest first already.
 */
export function newestNotes(feed: AnswersFeed): Map<string, { row: AnswerRowRead; at: number | null }> {
  const out = new Map<string, { row: AnswerRowRead; at: number | null }>();
  for (const row of feedRows(feed)) {
    const key = laneAt(rowHost(row), row.lane);
    const at = filingStampTime(row.asked);
    const held = out.get(key);
    if (!held) { out.set(key, { row, at }); continue; }
    if (at !== null && (held.at === null || at > held.at)) out.set(key, { row, at });
  }
  return out;
}

/** One running thing with a name, and when it began (epoch seconds). */
interface Running { label: string; since: number }

function said(value: string | null | undefined): string | null {
  const line = (value ?? '').replace(/\s+/g, ' ').trim();
  return line === '' ? null : line;
}

/** Which kind of running thing a lane's headline work is, in rank order. */
export type RunningKind = 'subagent' | 'codex' | 'shell';

/** The lane's headline running work, with its kind and when it began. */
export interface RunningWork {
  label: string;
  /** Every other named thing running beside it. */
  more: number;
   
  labels: readonly string[];
  kind: RunningKind;
  /** Epoch SECONDS the headline work began, or null when its row carries no stamp. */
  since: number | null;
}

/**
 * What the lane is running now, from a FRESH sweep reading only, or null.
 *
 * The three kinds are ranked, not merged: a sub-agent's description is the
 * lane's own words for the work, a Codex round's label is the dispatcher's,
 * and a shell's label is the narrowest. The count beside it is every named
 * thing running, and every label is carried, so the line names all of them.
 *
 * A Codex round's start is its `runSince` where the writer keeps one, because
 * a declared writer refreshes `startedAt` on every beat (laneIntel says so).
 */
export function runningWork(
  feed: SubagentsFeed,
  host: string,
  lane: string,
  now: number,
): RunningWork | null {
  const read = feed[host];
  if (!read || read.kind !== 'read' || now - read.readAt > SUBAGENTS_READ_MAX_AGE_MS) return null;
  const tiers: Running[][] = [[], [], []];
  const ledger = read.lanes[lane];
  if (ledger && ledger.kind === 'items' && ledger.dead === null) {
    for (const item of ledger.items) {
      const label = said(item.label);
      if (label) tiers[0].push({ label, since: item.startedAt ?? 0 });
    }
    for (const work of ledger.work ?? []) {
      const label = said(work.label);
      if (label && work.alive) tiers[2].push({ label, since: work.startedAt ?? 0 });
    }
  }
  const workers = read.workerLanes[lane];
  if (workers && workers.kind === 'items') {
    for (const item of workers.items) {
      const label = said(item.label) ?? said(item.purpose);
      if (label) tiers[1].push({ label, since: item.runSince ?? item.startedAt ?? 0 });
    }
  }
  const total = tiers[0].length + tiers[1].length + tiers[2].length;
  const at = tiers.findIndex((list) => list.length > 0);
  if (at < 0) return null;
  const newest = tiers[at].reduce((a, b) => (b.since > a.since ? b : a));
  const kinds: RunningKind[] = ['subagent', 'codex', 'shell'];
  const labels = [newest.label, ...tiers.flatMap((list) => [...list].sort((a, b) => b.since - a.since))
    .filter((r) => r !== newest).map((r) => r.label)];
  return {
    label: newest.label,
    more: total - 1,
    labels,
    kind: kinds[at],
    since: newest.since > 0 ? newest.since : null,
  };
}

/** {@link runningWork} as the glance view reads it: the label and the count. */
export function runningTask(
  feed: SubagentsFeed,
  host: string,
  lane: string,
  now: number,
): { label: string; more: number; labels: readonly string[] } | null {
  const work = runningWork(feed, host, lane, now);
  return work ? { label: work.label, more: work.more, labels: work.labels } : null;
}



export function runningLabel(work: { label: string; labels: readonly string[] }): string {
  const all = work.labels.length > 0 ? work.labels : [work.label];
  return all.length === 1 ? all[0]! : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`;
}

/** The task line: running work with its count, else the seat's title. */
function taskLine(running: { label: string; labels: readonly string[] } | null, title: string): { task: string; running: boolean } {
  if (running) return { task: runningLabel(running), running: true };
  return { task: said(title) ?? GLANCE_NO_TASK, running: false };
}

/** Every live lane, grouped by project in rail order. */
export function glanceGroups(input: GlanceInput, namer: LaneNamer = laneNamer()): GlanceGroup[] {
  const notes = newestNotes(input.answers);
  const inboxRead = input.answers.kind === 'read';
  const groups: GlanceGroup[] = [];
  for (const project of input.projects) {
    if (project.archived === true) continue;
    const host = hostKey(project);
    const rows: GlanceRow[] = [];
    for (const agent of project.agents) {
      if (agent.archived === true) continue;
      const lane = agent.workspace;
      const { task, running } = taskLine(runningTask(input.subagentsFeed, host, lane, input.now),
        namer.locked(lane, host) === null ? agent.title : '');
      const note = notes.get(laneAt(host, lane));
      let update: string | null = null;
      let updateSource: GlanceUpdateSource = 'none';
      let updateAt: number | null = null;
      if (note) {
        update = said(rowAnswerHeadline(note.row)) ?? GLANCE_NO_UPDATE;
        updateSource = 'inbox';
        updateAt = note.at;
      } else {
        const marker = input.marker(lane, host);
        if (marker && marker.askKind === 'idle' && typeof marker.since === 'number') {
          update = GLANCE_TURN_END;
          updateSource = 'turn';
          updateAt = marker.since * 1000;
        } else if (inboxRead) {
          update = GLANCE_NO_UPDATE;
        }
      }
      rows.push({
        agentId: agent.id,
        projectId: project.id,
        name: namer.name(lane, agent.name, host),
        lane,
        task,
        taskRunning: running,
        status: glanceStatus(input, host, project, agent),
        presence: input.presence(project, agent),
        asking: input.asking(agent.id),
        account: input.account?.(agent.id) ?? null,
        update,
        updateSource,
        updateAt,
        updateAge: glanceAge(updateAt, input.now),
      });
    }
    if (rows.length > 0) groups.push({ projectId: project.id, name: project.name, rows });
  }
  return groups;
}
