/* The durable return leg for settled tasks.
 *
 * A terminal task event creates one row keyed by that event id. Report
 * delivery and runner continuation then advance independently: the report is
 * never withheld because a model turn cannot start, and a crashed claimant
 * cannot own a continuation forever.
 */

import {
  readEvents,
  readIndex,
  readTaskSettlements,
  updateTaskSettlements,
} from '../../lib/persistence/taskFiles';
import type { TaskEvent, TaskSettlement, TaskSettlementKind } from '../../types/tasks';

export const TASK_SETTLEMENT_CLAIM_LEASE_MS = 30_000;

export interface RecordTaskSettlementInput {
  event: TaskEvent;
  threadId: string;
  settlement: TaskSettlementKind;
  reportText: string;
  wakeText: string;
}

export type TaskSettlementEventSeed = Omit<RecordTaskSettlementInput, 'event'>;

export const TASK_SETTLEMENT_EVENT_KEY = 'taskSettlement';

export type TaskSettlementWindow = 'main' | 'child';
export type TaskSettlementContinuation = 'done' | 'retry' | 'claimed';

export interface TaskSettlementConsumer {
  window: TaskSettlementWindow;
  by: string;
  now?: () => number;
  deliverReport: (settlement: TaskSettlement) => Promise<boolean>;
  continueWake: (settlement: TaskSettlement) => Promise<TaskSettlementContinuation>;
}

function reportMessageId(eventId: string): string {
  return `msg_task_report_${eventId}`;
}

function wakeMessageId(eventId: string): string {
  return `msg_task_wake_${eventId}`;
}

/** Persist one record before the live wake hint is raised. Repeating the same
 *  terminal event returns the first row and never creates another. */
export async function recordTaskSettlement(
  input: RecordTaskSettlementInput,
): Promise<TaskSettlement> {
  let recorded: TaskSettlement | null = null;
  await updateTaskSettlements(input.event.projectId, (current) => {
    const existing = current.find((row) => row.id === input.event.id);
    if (existing) {
      recorded = existing;
      return current;
    }
    recorded = {
      id: input.event.id,
      taskId: input.event.taskId,
      projectId: input.event.projectId,
      threadId: input.threadId,
      settledAt: input.event.at,
      settlement: input.settlement,
      reportMessageId: reportMessageId(input.event.id),
      reportText: input.reportText,
      report: { kind: 'owed' },
      wakeMessageId: wakeMessageId(input.event.id),
      wakeText: input.wakeText,
      wake: { kind: 'unclaimed' },
    };
    return [...current, recorded];
  });
  return recorded!;
}

function settlementSeedFromEvent(event: TaskEvent): TaskSettlementEventSeed | null {
  const raw = event.payload[TASK_SETTLEMENT_EVENT_KEY];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.threadId !== 'string' || row.threadId === '') return null;
  if (row.settlement !== 'completed' && row.settlement !== 'failed') return null;
  if (row.settlement !== event.type) return null;
  if (typeof row.reportText !== 'string' || row.reportText === '') return null;
  if (typeof row.wakeText !== 'string' || row.wakeText === '') return null;
  return {
    threadId: row.threadId,
    settlement: row.settlement,
    reportText: row.reportText,
    wakeText: row.wakeText,
  };
}

/** Repair the only two-file crash window. The terminal event is appended
 *  first and carries the full seed, so boot can recreate an outbox row when
 *  the process stopped before settlements.json was published. */
export async function reconcileTaskSettlementEvents(projectId: string): Promise<void> {
  const index = await readIndex(projectId);
  for (const task of index.tasks) {
    const history = await readEvents(projectId, task.id);
    if (history.skipped > 0 || history.partialTail) continue;
    for (const event of history.events) {
      const seed = settlementSeedFromEvent(event);
      if (seed) await recordTaskSettlement({ event, ...seed });
    }
  }
}

export async function markTaskSettlementReportDelivered(
  projectId: string,
  settlementId: string,
  at: string,
): Promise<TaskSettlement | null> {
  let marked: TaskSettlement | null = null;
  await updateTaskSettlements(projectId, (current) => {
    const index = current.findIndex((row) => row.id === settlementId);
    if (index < 0) return current;
    const held = current[index];
    if (held.report.kind === 'delivered') {
      marked = held;
      return current;
    }
    marked = { ...held, report: { kind: 'delivered', at } };
    const next = [...current];
    next[index] = marked;
    return next;
  });
  return marked;
}

function claimExpired(settlement: TaskSettlement, now: number, leaseMs: number): boolean {
  if (settlement.wake.kind !== 'claimed') return false;
  const claimedAt = Date.parse(settlement.wake.at);
  return !Number.isFinite(claimedAt) || now - claimedAt >= leaseMs;
}

export async function claimTaskSettlementWake(
  projectId: string,
  settlementId: string,
  by: string,
  now: number,
  leaseMs = TASK_SETTLEMENT_CLAIM_LEASE_MS,
): Promise<TaskSettlement | null> {
  let claimed: TaskSettlement | null = null;
  await updateTaskSettlements(projectId, (current) => {
    const index = current.findIndex((row) => row.id === settlementId);
    if (index < 0) return current;
    const held = current[index];
    if (held.report.kind !== 'delivered' || held.wake.kind === 'done') return current;
    if (held.wake.kind === 'claimed' && !claimExpired(held, now, leaseMs)) return current;
    claimed = { ...held, wake: { kind: 'claimed', by, at: new Date(now).toISOString() } };
    const next = [...current];
    next[index] = claimed;
    return next;
  });
  return claimed;
}

export async function releaseTaskSettlementWake(
  projectId: string,
  settlementId: string,
  by: string,
): Promise<void> {
  await updateTaskSettlements(projectId, (current) => {
    const index = current.findIndex((row) => row.id === settlementId);
    if (index < 0) return current;
    const held = current[index];
    if (held.wake.kind !== 'claimed' || held.wake.by !== by) return current;
    const next = [...current];
    next[index] = { ...held, wake: { kind: 'unclaimed' } };
    return next;
  });
}

export async function completeTaskSettlementWake(
  projectId: string,
  settlementId: string,
  by: string,
  at: string,
): Promise<void> {
  await updateTaskSettlements(projectId, (current) => {
    const index = current.findIndex((row) => row.id === settlementId);
    if (index < 0) return current;
    const held = current[index];
    if (held.wake.kind !== 'claimed' || held.wake.by !== by) return current;
    const next = [...current];
    next[index] = { ...held, wake: { kind: 'done', by, at } };
    return next;
  });
}

/** Drain the records visible at this boot or settlement hint. A child window
 *  is a view and cannot take either durable effect. Each record is isolated
 *  so one refused thread never withholds another report. */
export async function drainTaskSettlements(
  projectId: string,
  consumer: TaskSettlementConsumer,
): Promise<void> {
  if (consumer.window !== 'main') return;
  const records = await readTaskSettlements(projectId);
  for (const observed of records) {
    let current = observed;
    if (current.report.kind === 'owed') {
      try {
        if (!(await consumer.deliverReport(current))) continue;
        const marked = await markTaskSettlementReportDelivered(
          projectId,
          current.id,
          new Date((consumer.now ?? Date.now)()).toISOString(),
        );
        if (marked === null) continue;
        current = marked;
      } catch {
        continue;
      }
    }
    const now = (consumer.now ?? Date.now)();
    const claimed = await claimTaskSettlementWake(projectId, current.id, consumer.by, now);
    if (claimed === null) continue;
    try {
      const result = await consumer.continueWake(claimed);
      if (result === 'done') {
        await completeTaskSettlementWake(
          projectId,
          claimed.id,
          consumer.by,
          new Date((consumer.now ?? Date.now)()).toISOString(),
        );
      } else if (result === 'retry') {
        await releaseTaskSettlementWake(projectId, claimed.id, consumer.by);
      }
    } catch {
      /* The claim stays leased. A later boot reclaims it after the bound. */
    }
  }
}
