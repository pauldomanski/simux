import type { ProviderRunRef } from './providers';

export type SupervisionState =
  | 'idle' | 'armed' | 'checking' | 'overdue' | 'unreachable' | 'settled';

export type SupervisionTarget =
  | { kind: 'seat-run'; runRef: ProviderRunRef; workerIds: string[] }
  | { kind: 'durable-task'; taskId: string; agentId: string; ptyId: string };

export type SupervisionObservationSource =
  | 'dispatch' | 'provider' | 'subagent-telemetry'
  | 'attention' | 'task-watch' | 'presence' | 'settlement';

export interface SupervisionObservation {
  source: SupervisionObservationSource;
  at: string;
  summary: string;
}

/** One durable account of one target. The supervisor state is separate from
 *  task status and provider outcome because it records what DMUX has observed,
 *  never what the worker should do next. */
export interface SupervisionRecord {
  id: string;
  projectId: string;
  threadId?: string;
  target: SupervisionTarget;
  state: SupervisionState;
  leaseOwner: string | null;
  lastObservation: SupervisionObservation;
  deadlineAt: string;
  nextCheckAt: string;
  updatedAt: string;
}

export interface SupervisionLease {
  owner: string;
  expiresAt: string;
}

export interface SupervisionSnapshot {
  lease: SupervisionLease | null;
  records: SupervisionRecord[];
}
