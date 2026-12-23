/* One observer for chat runs and durable tasks.
 *
 * The main window owns the lease and performs checks. Every other window reads
 * the same durable records. A check reads evidence and wakes the runner from a
 * settlement outbox row. It never writes lane input and never dispatches.
 */

import type { ProviderRunRef } from '../../types/providers';
import type {
  SupervisionObservation,
  SupervisionObservationSource,
  SupervisionRecord,
  SupervisionSnapshot,
} from '../../types/supervision';
import {
  readSupervision,
  updateSupervision,
} from '../../lib/persistence/supervisionFiles';
import { readEvents, readIndex, readTaskSettlements } from '../../lib/persistence/taskFiles';
import { projectLane } from '../../lib/lanes';
import { hostKey } from '../../lib/presence';
import type { LaneAgentNode, SubagentsRead } from '../../lib/laneIntel';
import { extendSupervisedSeatTurn } from '../../lib/seatTurnDeadline';
import { presenceOf, useStore } from '../../store/useStore';
import { announceTaskWake } from '../tasks/loopSignal';
import { reconcileTaskSettlementEvents } from '../tasks/TaskSettlement';
import { backgroundAllows, onBackgroundEnd } from '../../lib/backgroundCadence';

export const SUPERVISION_CHECK_INTERVAL_MS = 15_000;
export const SUPERVISION_SILENCE_DEADLINE_MS = 30 * 60 * 1000;
export const SUPERVISION_LEASE_MS = 45_000;
export const SUPERVISION_VIEW_REFRESH_MS = 1_000;
export const SUPERVISION_DOM_EVENT = 'dmux:supervision';

const ACTIVE_STATES = new Set(['armed', 'checking', 'overdue', 'unreachable']);
const listeners = new Set<() => void>();
let cached: SupervisionSnapshot = { lease: null, records: [] };
let refreshTimer: ReturnType<typeof setInterval> | null = null;
let stopSupervisionReturn: (() => void) | null = null;
const nativeSeatRuns = new Map<string, string>();

function iso(at: number): string {
  return new Date(at).toISOString();
}

function taskRecordId(projectId: string, taskId: string): string {
  return `task:${projectId}:${taskId}`;
}

function seatRecordId(projectId: string, threadId: string): string {
  return `seat:${projectId}:${threadId}`;
}

function notify(snapshot: SupervisionSnapshot): void {
  cached = snapshot;
  listeners.forEach((listener) => listener());
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SUPERVISION_DOM_EVENT));
  }
}

async function publish(
  update: (current: SupervisionSnapshot) => SupervisionSnapshot,
): Promise<SupervisionSnapshot> {
  const snapshot = await updateSupervision(update);
  notify(snapshot);
  return snapshot;
}

function observation(
  source: SupervisionObservationSource,
  at: number,
  summary: string,
): SupervisionObservation {
  return { source, at: iso(at), summary };
}

function active(record: SupervisionRecord): boolean {
  return ACTIVE_STATES.has(record.state);
}

function sameRunRef(left: ProviderRunRef, right: ProviderRunRef): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export interface ArmDurableTask {
  projectId: string;
  taskId: string;
  agentId: string;
  ptyId: string;
  now?: number;
}

/** Arm once. Re-arming after reload keeps the original observation deadline. */
export async function armDurableTaskSupervision(input: ArmDurableTask): Promise<SupervisionRecord> {
  const now = input.now ?? Date.now();
  let armed: SupervisionRecord | null = null;
  await publish((current) => {
    const id = taskRecordId(input.projectId, input.taskId);
    const index = current.records.findIndex((record) => record.id === id);
    const held = index >= 0 ? current.records[index] : null;
    if (held && held.target.kind === 'durable-task' && active(held)
      && held.target.agentId === input.agentId && held.target.ptyId === input.ptyId) {
      armed = held;
      return current;
    }
    armed = {
      id,
      projectId: input.projectId,
      target: {
        kind: 'durable-task',
        taskId: input.taskId,
        agentId: input.agentId,
        ptyId: input.ptyId,
      },
      state: 'armed',
      leaseOwner: null,
      lastObservation: observation('dispatch', now, 'Waiting for the task worker to report.'),
      deadlineAt: iso(now + SUPERVISION_SILENCE_DEADLINE_MS),
      nextCheckAt: iso(now),
      updatedAt: iso(now),
    };
    const records = [...current.records];
    if (index >= 0) records[index] = armed;
    else records.push(armed);
    return { ...current, records };
  });
  return armed!;
}

export interface ArmSeatRun {
  projectId: string;
  threadId: string;
  runRef: ProviderRunRef;
  workerIds?: string[];
  nativeRun?: string;
  now?: number;
}

/** Arm a chat run. A later provider run reference enriches the same record. */
export async function armSeatRunSupervision(input: ArmSeatRun): Promise<SupervisionRecord> {
  const now = input.now ?? Date.now();
  let armed: SupervisionRecord | null = null;
  await publish((current) => {
    const id = seatRecordId(input.projectId, input.threadId);
    const index = current.records.findIndex((record) => record.id === id);
    const held = index >= 0 ? current.records[index] : null;
    if (held && held.target.kind === 'seat-run' && active(held)) {
      const target = held.target;
      const workerIds = input.workerIds ?? target.workerIds;
      if (sameRunRef(target.runRef, input.runRef)
        && workerIds.length === target.workerIds.length
        && workerIds.every((worker, at) => worker === target.workerIds[at])) {
        armed = held;
        return current;
      }
      armed = { ...held, target: { kind: 'seat-run', runRef: input.runRef, workerIds } };
    } else {
      armed = {
        id,
        projectId: input.projectId,
        threadId: input.threadId,
        target: { kind: 'seat-run', runRef: input.runRef, workerIds: input.workerIds ?? [] },
        state: 'armed',
        leaseOwner: null,
        lastObservation: observation('dispatch', now, 'Waiting for the chat turn to report.'),
        deadlineAt: iso(now + SUPERVISION_SILENCE_DEADLINE_MS),
        nextCheckAt: iso(now),
        updatedAt: iso(now),
      };
    }
    const records = [...current.records];
    if (index >= 0) records[index] = armed;
    else records.push(armed);
    return { ...current, records };
  });
  if (input.nativeRun) {
    const id = seatRecordId(input.projectId, input.threadId);
    nativeSeatRuns.set(id, input.nativeRun);
    await extendNativeSeatDeadline(id);
  }
  return armed!;
}

async function extendNativeSeatDeadline(id: string): Promise<void> {
  const run = nativeSeatRuns.get(id);
  if (!run) return;
  await extendSupervisedSeatTurn(run, SUPERVISION_SILENCE_DEADLINE_MS);
}

async function report(
  id: string,
  source: SupervisionObservationSource,
  at: number,
  summary: string,
  workerIds?: string[],
): Promise<SupervisionRecord | null> {
  let reported: SupervisionRecord | null = null;
  await publish((current) => {
    const index = current.records.findIndex((record) => record.id === id);
    if (index < 0) return current;
    const held = current.records[index];
    if (!active(held) || at < Date.parse(held.lastObservation.at)) return current;
    const target = held.target.kind === 'seat-run' && workerIds
      ? { ...held.target, workerIds: [...new Set(workerIds)] }
      : held.target;
    reported = {
      ...held,
      target,
      state: 'armed',
      lastObservation: observation(source, at, summary),
      deadlineAt: iso(at + SUPERVISION_SILENCE_DEADLINE_MS),
      nextCheckAt: iso(at + SUPERVISION_CHECK_INTERVAL_MS),
      updatedAt: iso(at),
    };
    const records = [...current.records];
    records[index] = reported;
    return { ...current, records };
  });
  const row = reported as SupervisionRecord | null;
  const liveWorker = source === 'provider'
    || source === 'subagent-telemetry'
    || source === 'attention';
  if (row?.target.kind === 'seat-run' && liveWorker) await extendNativeSeatDeadline(id);
  return row;
}

export function reportDurableTaskSupervision(
  projectId: string,
  taskId: string,
  input: { at?: number; summary?: string } = {},
): Promise<SupervisionRecord | null> {
  const at = input.at ?? Date.now();
  return report(
    taskRecordId(projectId, taskId),
    'task-watch',
    at,
    input.summary ?? 'The task worker reported progress.',
  );
}

export function reportSeatRunSupervision(
  projectId: string,
  threadId: string,
  input: { workerIds?: string[]; summary?: string; at?: number } = {},
): Promise<SupervisionRecord | null> {
  const at = input.at ?? Date.now();
  return report(
    seatRecordId(projectId, threadId),
    'provider',
    at,
    input.summary ?? 'The chat turn reported progress.',
    input.workerIds,
  );
}

async function wakeTaskSettlement(record: SupervisionRecord): Promise<void> {
  if (record.target.kind !== 'durable-task') return;
  const target = record.target;
  await reconcileTaskSettlementEvents(record.projectId);
  const rows = await readTaskSettlements(record.projectId);
  const row = [...rows].reverse().find((candidate) => (
    candidate.taskId === target.taskId && candidate.wake.kind !== 'done'
  ));
  if (!row) return;
  announceTaskWake({
    projectId: row.projectId,
    threadId: row.threadId,
    text: row.wakeText,
    settlementId: row.id,
  });
}

async function settle(
  id: string,
  at: number,
  summary: string,
  replayWake = false,
): Promise<SupervisionRecord | null> {
  let settled: SupervisionRecord | null = null;
  await publish((current) => {
    const index = current.records.findIndex((record) => record.id === id);
    if (index < 0) return current;
    const held = current.records[index];
    if (held.state === 'settled') {
      settled = held;
      return current;
    }
    settled = {
      ...held,
      state: 'settled',
      lastObservation: observation('settlement', at, summary),
      deadlineAt: iso(at),
      nextCheckAt: iso(at),
      updatedAt: iso(at),
    };
    const records = [...current.records];
    records[index] = settled;
    return { ...current, records };
  });
  nativeSeatRuns.delete(id);
  if (settled && replayWake) await wakeTaskSettlement(settled);
  return settled;
}

export function settleDurableTaskSupervision(
  projectId: string,
  taskId: string,
  input: { at?: number; summary?: string } = {},
): Promise<SupervisionRecord | null> {
  const at = input.at ?? Date.now();
  return settle(
    taskRecordId(projectId, taskId),
    at,
    input.summary ?? 'The task worker settled.',
  );
}

export function settleSeatRunSupervision(
  projectId: string,
  threadId: string,
  input: { at?: number; summary?: string } = {},
): Promise<SupervisionRecord | null> {
  const at = input.at ?? Date.now();
  return settle(
    seatRecordId(projectId, threadId),
    at,
    input.summary ?? 'The chat turn settled.',
  );
}

/** A read-back completes the lease claim so two contenders cannot both keep it. */
export async function acquireSupervisionLease(owner: string, now = Date.now()): Promise<boolean> {
  await publish((current) => {
    const expires = current.lease ? Date.parse(current.lease.expiresAt) : Number.NEGATIVE_INFINITY;
    if (current.lease && current.lease.owner !== owner && expires > now) return current;
    const lease = { owner, expiresAt: iso(now + SUPERVISION_LEASE_MS) };
    return {
      lease,
      records: current.records.map((record) => active(record)
        ? { ...record, leaseOwner: owner }
        : record),
    };
  });
  const confirmed = await readSupervision();
  notify(confirmed);
  return confirmed.lease?.owner === owner && Date.parse(confirmed.lease.expiresAt) > now;
}

export type SupervisionCheckResult =
  | { kind: 'silent' }
  | { kind: 'report'; source: SupervisionObservationSource; at: number; summary: string; workerIds?: string[] }
  | { kind: 'unreachable'; at: number; summary: string }
  | { kind: 'settled'; at: number; summary: string };

function nodesContain(items: readonly LaneAgentNode[], wanted: Set<string>): boolean {
  const pending = [...items];
  while (pending.length > 0) {
    const node = pending.pop();
    if (!node) continue;
    if (node.id && wanted.has(node.id)) return true;
    pending.push(...(node.children ?? []));
  }
  return false;
}

function telemetryContains(read: SubagentsRead | undefined, wanted: Set<string>): boolean {
  return read?.kind === 'items' && read.dead === null && nodesContain(read.items, wanted);
}

async function observeDurable(record: SupervisionRecord): Promise<SupervisionCheckResult> {
  if (record.target.kind !== 'durable-task') return { kind: 'silent' };
  const target = record.target;
  const index = await readIndex(record.projectId);
  const task = index.tasks.find((candidate) => candidate.id === target.taskId);
  if (task && (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled')) {
    return { kind: 'settled', at: Date.parse(task.updatedAt), summary: 'The task worker settled.' };
  }
  const events = await readEvents(record.projectId, target.taskId);
  const latest = events.events[events.events.length - 1];
  if (latest && Date.parse(latest.at) > Date.parse(record.lastObservation.at)) {
    return {
      kind: 'report', source: 'task-watch', at: Date.parse(latest.at),
      summary: 'The task worker reported progress.',
    };
  }
  const state = useStore.getState();
  const project = state.projects.find((candidate) => candidate.id === record.projectId);
  const agent = project?.agents.find((candidate) => candidate.id === target.agentId);
  if (!project || !agent) return { kind: 'silent' };
  const verdict = presenceOf(state, project, agent);
  const at = Math.max(
    state.hostPresence[hostKey(project)]?.at ?? 0,
    state.absentFacts[agent.id]?.at ?? 0,
  );
  if (verdict === 'ABSENT') {
    return { kind: 'unreachable', at: at || Date.now(), summary: 'The task worker cannot be reached.' };
  }
  if (verdict === 'PRESENT' && at > Date.parse(record.lastObservation.at)) {
    return { kind: 'report', source: 'presence', at, summary: 'The task worker is present.' };
  }
  return { kind: 'silent' };
}

function observeSeat(record: SupervisionRecord): SupervisionCheckResult {
  if (record.target.kind !== 'seat-run') return { kind: 'silent' };
  const state = useStore.getState();
  const project = state.projects.find((candidate) => candidate.id === record.projectId);
  if (!project) return { kind: 'silent' };
  const host = hostKey(project);
  const lane = projectLane(project);
  const feed = state.subagentsFeed[host];
  const wanted = new Set(record.target.workerIds);
  if (wanted.size > 0 && feed?.kind === 'read'
    && telemetryContains(feed.lanes[lane], wanted)
    && feed.readAt > Date.parse(record.lastObservation.at)) {
    return {
      kind: 'report', source: 'subagent-telemetry', at: feed.readAt,
      summary: 'The chat worker is still running.', workerIds: record.target.workerIds,
    };
  }
  const attention = state.attentionFeed[host];
  if (attention?.kind === 'read' && attention.lanes[lane]?.kind === 'read'
    && attention.lanes[lane].asking
    && attention.readAt > Date.parse(record.lastObservation.at)) {
    return {
      kind: 'report', source: 'attention', at: attention.readAt,
      summary: 'The chat worker is waiting for attention.', workerIds: record.target.workerIds,
    };
  }
  const presence = state.hostPresence[host];
  if (presence?.kind === 'blind' && presence.at > Date.parse(record.lastObservation.at)) {
    return { kind: 'unreachable', at: presence.at, summary: 'The chat host cannot be reached.' };
  }
  if (presence?.kind === 'proven' && presence.at > Date.parse(record.lastObservation.at)) {
    return {
      kind: 'report', source: 'presence', at: presence.at,
      summary: 'The chat host reported its presence.', workerIds: record.target.workerIds,
    };
  }
  return { kind: 'silent' };
}

async function observeFromFeeds(record: SupervisionRecord): Promise<SupervisionCheckResult> {
  return record.target.kind === 'durable-task' ? observeDurable(record) : observeSeat(record);
}

export interface RunSupervisionCheckOptions {
  now?: number;
  observe?: (record: SupervisionRecord) => Promise<SupervisionCheckResult>;
  wake?: (record: SupervisionRecord) => Promise<void> | void;
}

/** Check every due target once under one main-window lease. */
export async function runSupervisionCheck(
  owner: string,
  options: RunSupervisionCheckOptions = {},
): Promise<boolean> {
  const now = options.now ?? Date.now();
  if (!(await acquireSupervisionLease(owner, now))) return false;
  const before = await readSupervision();
  const due = before.records.filter((record) => (
    active(record) && Date.parse(record.nextCheckAt) <= now
  ));
  const check = options.observe ?? observeFromFeeds;
  for (const candidate of due) {
    await publish((current) => {
      const index = current.records.findIndex((record) => record.id === candidate.id);
      if (index < 0 || !active(current.records[index])) return current;
      const records = [...current.records];
      records[index] = { ...records[index], state: 'checking', leaseOwner: owner, updatedAt: iso(now) };
      return { ...current, records };
    });
    const result = await check(candidate);
    if (result.kind === 'report') {
      await report(candidate.id, result.source, result.at, result.summary, result.workerIds);
    } else if (result.kind === 'settled') {
      const row = await settle(candidate.id, result.at, result.summary, true);
      if (row) await options.wake?.(row);
    } else {
      await publish((current) => {
        const index = current.records.findIndex((record) => record.id === candidate.id);
        if (index < 0 || !active(current.records[index])) return current;
        const held = current.records[index];
        const overdue = now >= Date.parse(held.deadlineAt);
        const state = result.kind === 'unreachable' && !overdue ? 'unreachable'
          : overdue ? 'overdue' : 'armed';
        const records = [...current.records];
        records[index] = {
          ...held,
          state,
          ...(result.kind === 'unreachable'
            ? { lastObservation: observation('presence', result.at, result.summary) }
            : {}),
          nextCheckAt: iso(now + SUPERVISION_CHECK_INTERVAL_MS),
          updatedAt: iso(now),
        };
        return { ...current, records };
      });
    }
  }
  return true;
}

export async function refreshSupervision(): Promise<SupervisionSnapshot> {
  const snapshot = await readSupervision();
  notify(snapshot);
  return snapshot;
}

export function supervisionRecordForProject(projectId: string): SupervisionRecord | null {
  const records = cached.records.filter((record) => record.projectId === projectId && active(record));
  return records.sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))[0] ?? null;
}

export function subscribeSupervision(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && typeof window !== 'undefined') {
    if (cached.records.length === 0) void refreshSupervision();
    /* IN BACKGROUND, ONE READ IN TEN SECONDS, and one at once on the return (lib/backgroundCadence). The read is a
     * local file, so this is battery, not the link. */
    let readAt = Date.now();
    const read = (): void => {
      readAt = Date.now();
      void refreshSupervision();
    };
    refreshTimer = setInterval(() => {
      if (backgroundAllows(readAt, SUPERVISION_VIEW_REFRESH_MS, Date.now(), 'local')) read();
    }, SUPERVISION_VIEW_REFRESH_MS);
    stopSupervisionReturn = onBackgroundEnd(read);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && refreshTimer !== null) {
      clearInterval(refreshTimer);
      refreshTimer = null;
      stopSupervisionReturn?.();
      stopSupervisionReturn = null;
    }
  };
}

export type SupervisionWindowRole = 'main' | 'child';

/** Start the cadence only in the main window. A child performs one shared read. */
export function startSupervision(
  role: SupervisionWindowRole,
  owner = `main-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`,
): () => void {
  if (role === 'child') {
    void refreshSupervision();
    return () => {};
  }
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const beat = async (): Promise<void> => {
    await runSupervisionCheck(owner);
    if (!stopped) timer = setTimeout(() => { void beat(); }, SUPERVISION_CHECK_INTERVAL_MS);
  };
  void beat();
  return () => {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
  };
}

export function supervisionSentence(record: SupervisionRecord): string {
  if (record.state === 'checking') return 'Checking on the running work.';
  if (record.state === 'overdue') return 'This work is overdue for a report.';
  if (record.state === 'unreachable') return 'This worker cannot be reached right now.';
  return record.lastObservation.summary;
}

export async function resetSupervisionRuntimeForTest(): Promise<void> {
  cached = { lease: null, records: [] };
  if (refreshTimer !== null) clearInterval(refreshTimer);
  refreshTimer = null;
  listeners.clear();
  nativeSeatRuns.clear();
}
