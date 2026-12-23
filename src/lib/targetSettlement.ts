/* One settlement sequence for every hand that can create a seat target.
 *
 * The callers still own their transactions, ownership rules and store writes.
 * This module only asks the host, decides what the target means, creates when
 * that decision requires it, and reads a late existing session as an adopt.
 */

import { failureText } from './alert';
import {
  createLane, resolveLane,
  type CreateLaneResult, type LaneLifecycle,
} from './lanes';
import { decideTarget, type LaunchTarget } from './launchTarget';
import type { Project } from '../types/estate';

type OnlineTarget = Extract<LaunchTarget, { kind: 'online' }>;
type CreateFields = Omit<Parameters<typeof createLane>[0], 'host' | 'name'>;
type CreateRefusal = Exclude<LaneLifecycle<CreateLaneResult>, { kind: 'done' }>;

export type TargetSettlement =
  | { kind: 'blocked'; state: string }
  | { kind: 'stays'; name: string; because: 'none' | 'blind' }
  | { kind: 'canceled'; name: string }
  | {
    kind: 'adopt';
    workspace: string;
    source: 'resolve' | 'create';
    matched?: 'exact' | 'substring';
  }
  | { kind: 'created'; result: CreateLaneResult }
  | {
    kind: 'refused';
    name: string;
    outcome: CreateRefusal;
    /** Cancel must revoke because this result does not prove create stayed absent. */
    mayHaveCreated: boolean;
  };

/** Resolve, decide and interpret one target without changing application state. */
export async function settleTarget(o: {
  host: string;
  target: OnlineTarget;
  projects: Project[];
  exceptSeatId?: string;
  runs?: string;
  create: CreateFields;
  /** Read immediately before create so Cancel during resolve starts no lane. */
  createStillWanted?: () => boolean;
}): Promise<TargetSettlement> {
  const resolution = await resolveLane({ host: o.host, name: o.target.name })
    .catch((err) => ({ kind: 'refused' as const, detail: failureText(err) }));
  const decided = decideTarget(o.target, resolution, {
    projects: o.projects,
    ...(o.exceptSeatId ? { exceptSeatId: o.exceptSeatId } : {}),
    ...(o.runs !== undefined ? { runs: o.runs } : {}),
  });

  if (decided.kind === 'blocked' || decided.kind === 'stays') return decided;
  if (decided.kind === 'attach') {
    return {
      kind: 'adopt',
      workspace: decided.workspace,
      source: 'resolve',
      matched: decided.matched,
    };
  }

  /* The input is online, so `keep` is unreachable. Both `create` and `unknown`
   * ask the create receipt to settle what exists on the host. */
  const name = decided.kind === 'keep' ? o.target.name : decided.name;
  if (o.createStillWanted && !o.createStillWanted()) return { kind: 'canceled', name };
  const outcome = await createLane({ host: o.host, name, ...o.create })
    .catch((err): CreateRefusal => ({ kind: 'refused', detail: failureText(err) }));
  if (outcome.kind === 'done') return { kind: 'created', result: outcome.result };
  if (outcome.kind === 'refused' && outcome.existed) {
    return { kind: 'adopt', workspace: name, source: 'create' };
  }
  const mayHaveCreated = outcome.kind === 'refused'
    && !outcome.existed
    && !outcome.cwdMissing
    && !outcome.bootMissing
    && !outcome.seatMissing;
  return { kind: 'refused', name, outcome, mayHaveCreated };
}
