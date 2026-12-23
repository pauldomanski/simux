/* The task domain's types: TASKS.md section 1, the plan's section 10.
 *
 * A freeze point like chat.ts, providers.ts and context.ts. Nothing else in
 * the app redefines these, and the dispatch layer translates a packet for
 * whatever runtime it is talking to rather than the other way round.
 *
 * WHY THE TWO EXTRA STATES EXIST, in the spec's own words: `dispatching`,
 * `dispatched` and `acknowledged` are the difference between "we are
 * sending", "we sent" and "something on the other side said it has it".
 * Collapsing them is how a surface comes to claim a task is running because
 * a string was written to a terminal. Every one of them is earned by
 * evidence here: the state machine below refuses a jump, TaskService writes
 * `dispatched` only on a transport receipt, and `acknowledged` only when the
 * far side emitted the task's own id.
 *
 * WHAT AN UNPROVEN STATE DOES: it stays where it is and the card says what
 * it is waiting for. There is no state for "probably running".
 */

import type { ChatReference } from './chat';

export type TaskStatus =
  | 'queued' | 'dispatching' | 'dispatched'
  | 'acknowledged'
  | 'running' | 'blocked' | 'review'
  | 'completed' | 'failed' | 'cancelled';

/** True when `v` is one of the eleven statuses. The persistence reader uses
 *  this so a mangled record costs that record and never the read, the same
 *  law every other file layer in this app follows. */
export function isTaskStatus(v: unknown): v is TaskStatus {
  return v === 'queued' || v === 'dispatching' || v === 'dispatched'
    || v === 'acknowledged' || v === 'running' || v === 'blocked'
    || v === 'review' || v === 'completed' || v === 'failed' || v === 'cancelled';
}

/**
 * The lawful next states, and there is no other door.
 *
 * THE SPEC'S SENTENCE IS "IT NEVER SKIPS A STATE", so the skip is refused
 * here rather than merely avoided by the callers. A task cannot reach
 * `running` without having been acknowledged, and it cannot reach
 * `acknowledged` without having been dispatched, because there is no edge.
 * `cancelled` is reachable from every live state because the human may stop
 * waiting at any point, and nothing is reachable out of a settled state:
 * a completed task is a record.
 */
export const LAWFUL_NEXT: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
  queued: ['dispatching', 'cancelled'],
  dispatching: ['dispatched', 'failed', 'cancelled'],
  dispatched: ['acknowledged', 'failed', 'cancelled'],
  acknowledged: ['running', 'blocked', 'review', 'completed', 'failed', 'cancelled'],
  running: ['blocked', 'review', 'completed', 'failed', 'cancelled'],
  blocked: ['running', 'review', 'completed', 'failed', 'cancelled'],
  review: ['running', 'completed', 'failed', 'cancelled'],
  completed: [],
  failed: [],
  cancelled: [],
};

/** Is this move one the state machine allows? A move to the state a task is
 *  already in is lawful and idempotent; every other unlisted move is not. */
export function lawfulMove(from: TaskStatus, to: TaskStatus): boolean {
  if (from === to) return true;
  return LAWFUL_NEXT[from].includes(to);
}

/**
 * The plan's section 10.1. Acceptance criteria are deliberately NOT a field
 * here: they are written once into the `created` event's payload, which is
 * the append only record the packet is built from, so there is one copy of
 * them and it is the one that was recorded.
 *
 * EVERY FIELD IS READONLY, and that is the whole difference between a status
 * a task EARNED and a status a caller TYPED. The service used to hand its own
 * live record to every reader, so `task.status = 'completed'` stuck, the next
 * read showed it, and the next service write persisted it: a settled state
 * reached with no move, no signal and no event. A public read is a snapshot
 * now, frozen as well as readonly, so the compiler refuses the assignment and
 * the run time throws on a caller who casts past it.
 */
export interface Task {
  readonly id: string;                    // 'tsk_' + ulid
  readonly projectId: string;
  readonly title: string;
  readonly instructions: string;
  readonly assignedAgentId?: string;
  readonly status: TaskStatus;

  readonly createdAt: string;
  readonly updatedAt: string;

  readonly createdFromThreadId?: string;
  readonly createdFromMessageId?: string;

  readonly resultSummary?: string;
  readonly relatedFiles?: readonly string[];
  readonly relatedCommit?: string;
  readonly relatedPullRequest?: string;
}

/**
 * The same record with the readonly taken off: what the service and the file
 * layer hold while a task is being moved, and what nothing outside them ever
 * receives. Derived from `Task` rather than written out twice, so a field
 * added above cannot be forgotten here.
 */
export type TaskDraft = {
  -readonly [K in keyof Task]: K extends 'relatedFiles' ? string[] : Task[K];
};

/** The plan's section 10.2: significant events, append only, and never one
 *  opaque status object overwritten in place. Walk r12 adds `watch` as the
 *  runtime observation that names which PTY could hear a dispatched task.
 *
 *  THE PAYLOAD IS WHERE DETAIL LIVES, which is why the plan typed it open.
 *  Two facts ride there and are named here so no reader has to guess:
 *  `created` carries the objective, the instructions, the assignee and the
 *  acceptance criteria as recorded; `dispatch_started` carries a `phase`,
 *  `sending` when the bytes begin to leave and `delivered` when the
 *  transport handed back a receipt. Those are two different moments of one
 *  dispatch and the type list has one name for them, so the phase says
 *  which. */
export const TASK_EVENT_TYPES = [
  'created',
  'assigned',
  'dispatch_started',
  'dispatch_acknowledged',
  'started',
  'progress',
  'blocked',
  'question',
  'file_changed',
  'test_result',
  'commit',
  'pull_request',
  'watch',
  'completed',
  'failed',
  'cancelled',
] as const;

export type TaskEventType = typeof TASK_EVENT_TYPES[number];

export const TASK_EVENT_SOURCES = [
  'chat', 'agent', 'runtime', 'human', 'human-ask', 'connection',
] as const;

export type TaskEventSource = typeof TASK_EVENT_SOURCES[number];

/** True when `v` is one of the task event types. WRITTEN ONCE AND DERIVED,
 *  so the list a reader checks against and the union a writer satisfies are
 *  the same set of words: a hand kept second copy is the defect family this
 *  package has already paid for twice. */
export function isTaskEventType(v: unknown): v is TaskEventType {
  return typeof v === 'string' && (TASK_EVENT_TYPES as readonly string[]).includes(v);
}

/** True when `v` is one of the six sources. */
export function isTaskEventSource(v: unknown): v is TaskEventSource {
  return typeof v === 'string' && (TASK_EVENT_SOURCES as readonly string[]).includes(v);
}

export interface TaskEvent {
  id: string;                    // 'evt_' + ulid
  taskId: string;
  projectId: string;
  at: string;
  type: TaskEventType;
  source: TaskEventSource;
  payload: Record<string, unknown>;
}

export type TaskSettlementKind = 'completed' | 'failed';

export type TaskSettlementReportState =
  | { kind: 'owed' }
  | { kind: 'delivered'; at: string };

export type TaskSettlementWakeState =
  | { kind: 'unclaimed' }
  | { kind: 'claimed'; by: string; at: string }
  | { kind: 'done'; by: string; at: string };

/** One durable return leg for one terminal task event. The report and wake
 *  advance independently because the thread must receive its report even
 *  when no continuation can start. */
export interface TaskSettlement {
  id: string;
  taskId: string;
  projectId: string;
  threadId: string;
  settledAt: string;
  settlement: TaskSettlementKind;
  reportMessageId: string;
  reportText: string;
  report: TaskSettlementReportState;
  wakeMessageId: string;
  wakeText: string;
  wake: TaskSettlementWakeState;
}

/* ---------- discriminating the events that change task state ---------- */

/**
 * Which events change a task's state and which merely observe it. The list
 * above enumerates every name; these two constants partition them, and
 * that partition is the whole of C10.
 *
 * A STATE BEARING EVENT MOVES THE PROJECTION, so its payload carries facts the
 * reducer reads and those facts are typed below. AN OBSERVATIONAL EVENT
 * records something true that changed no status, so its payload stays an open
 * record: a `test_result` may grow a field a card wants to draw and nothing in
 * the reducer needs to know it grew. WRITTEN ONCE AND DERIVED is the same law
 * the type lists already follow, which is why the service's own
 * `INFORMATIONAL_TASK_EVENTS` is this list rather than a hand kept second copy
 * of it: a divergence between the two is the defect family this package has
 * paid for before.
 */
export const OBSERVATIONAL_TASK_EVENT_TYPES = [
  'question', 'file_changed', 'test_result', 'commit', 'pull_request', 'watch',
] as const satisfies readonly TaskEventType[];

export type ObservationalTaskEventType = typeof OBSERVATIONAL_TASK_EVENT_TYPES[number];

export const STATE_BEARING_TASK_EVENT_TYPES = [
  'created', 'assigned', 'dispatch_started', 'dispatch_acknowledged',
  'started', 'progress', 'blocked', 'completed', 'failed', 'cancelled',
] as const satisfies readonly TaskEventType[];

export type StateBearingTaskEventType = typeof STATE_BEARING_TASK_EVENT_TYPES[number];

/** True when this event type changes task state. The reducer decodes only
 *  these; every other type is observed and its payload is left open. */
export function isStateBearingEventType(v: TaskEventType): v is StateBearingTaskEventType {
  return (STATE_BEARING_TASK_EVENT_TYPES as readonly string[]).includes(v);
}

/** Where the ask came from, read off the `created` event and nowhere else.
 *  `unknown` is the honest answer for a history with no readable `created`
 *  line, because defaulting it to `human` would assert a fact about who
 *  asked that the record does not hold. */
export type TaskOrigin = 'human' | 'model' | 'unknown';

/** The two moments of one dispatch the wire has always carried in `phase`:
 *  `sending` when the bytes begin to leave and `delivered` when the transport
 *  handed back a receipt. Any other word, or none, is not a phase this build
 *  minted and earns no move. */
export type DispatchPhase = 'sending' | 'delivered';

/**
 * The decoded form of a state bearing event: the facts the reducer reads,
 * lifted out of the open payload once, here, rather than poked at with
 * `event.payload?.x` in the middle of a fold. This is the discriminated
 * variant C10 asks for, and it is deliberately narrow. It holds only what
 * earns or names a state: the fields a card merely draws (`receipt`,
 * `pressedFrom`, `reason`, `detail`, `raw`) are not here, because the drawing
 * side reads the open payload for itself and must stay free to grow.
 *
 * `held` is shared across every variant and rides above the discriminant. It
 * is true when the service RECORDED an event and DID NOT ACT ON IT, which the
 * wire marks with a `heldAt` field naming the status the task stayed in. A
 * held event changes nothing in the projection whatever its type, which is
 * why the reducer reads this flag before it reads the type at all.
 */
export type StateEvent =
  | { readonly type: 'created'; readonly held: boolean; readonly origin: TaskOrigin; readonly assignedAgentId?: string; readonly acceptanceCriteria: readonly string[] }
  | { readonly type: 'assigned'; readonly held: boolean; readonly agentId?: string }
  | { readonly type: 'dispatch_started'; readonly held: boolean; readonly phase: DispatchPhase | null }
  | { readonly type: 'dispatch_acknowledged'; readonly held: boolean }
  | { readonly type: 'started'; readonly held: boolean }
  | { readonly type: 'progress'; readonly held: boolean }
  | { readonly type: 'blocked'; readonly held: boolean }
  | { readonly type: 'completed'; readonly held: boolean; readonly accepted: boolean }
  | { readonly type: 'failed'; readonly held: boolean }
  | { readonly type: 'cancelled'; readonly held: boolean };

/**
 * The legacy normalizer: one raw event in, its decoded variant out, or null
 * when the event observes rather than changes state. It is the narrow codec
 * the audit asks for, so the wire format never changes: the events on disk
 * keep their open `payload` and this reads a typed value back out of it,
 * preserving the words the service has always written, `heldAt`, `accepted`
 * and `phase` among them.
 *
 * IT NEVER THROWS AND IT INVENTS NOTHING. A malformed payload costs only the
 * field it mangled: a `dispatch_started` with no readable `phase` decodes to
 * `phase: null` and earns no move, an `assigned` with no readable `agentId`
 * decodes to `agentId: undefined` and the projection refuses the history, a
 * `created` with a non array `acceptanceCriteria` decodes to none. The reducer
 * downstream turns those honest absences into a quarantine rather than a
 * guessed state, which is the whole reason the reading is done once, here,
 * against a typed shape instead of scattered through the fold.
 */
export function normalizeStateEvent(event: TaskEvent): StateEvent | null {
  const type = event.type;
  if (!isStateBearingEventType(type)) return null;
  const payload: Record<string, unknown> =
    event.payload && typeof event.payload === 'object' ? event.payload : {};
  const held = payload.heldAt !== undefined;
  switch (type) {
    case 'created': {
      const rawAgent = payload.assignedAgentId;
      const assignedAgentId = typeof rawAgent === 'string' && rawAgent.trim() ? rawAgent : undefined;
      const origin: TaskOrigin = payload.origin === 'model' ? 'model'
        : payload.origin === 'human' ? 'human' : 'unknown';
      const rawCriteria = payload.acceptanceCriteria;
      const acceptanceCriteria = Array.isArray(rawCriteria)
        ? rawCriteria.filter((v): v is string => typeof v === 'string' && v.trim() !== '')
        : [];
      return { type, held, origin, acceptanceCriteria, ...(assignedAgentId ? { assignedAgentId } : {}) };
    }
    case 'assigned': {
      const rawAgent = payload.agentId;
      const agentId = typeof rawAgent === 'string' && rawAgent.trim() ? rawAgent : undefined;
      return { type, held, ...(agentId ? { agentId } : {}) };
    }
    case 'dispatch_started': {
      const phase: DispatchPhase | null = payload.phase === 'delivered' ? 'delivered'
        : payload.phase === 'sending' ? 'sending' : null;
      return { type, held, phase };
    }
    case 'completed':
      /* `accepted` defaults to true and is false only when the wire says so:
       * a `done` that named no checkable result was refused as a completion
       * and moved the task to review instead. */
      return { type, held, accepted: payload.accepted !== false };
    case 'dispatch_acknowledged': return { type, held };
    case 'started': return { type, held };
    case 'progress': return { type, held };
    case 'blocked': return { type, held };
    case 'failed': return { type, held };
    case 'cancelled': return { type, held };
    default: {
      /* Exhaustive over the state bearing names: a name added to the list
       * above without a case here is a compile error, never a silent null. */
      const unreached: never = type;
      return unreached;
    }
  }
}

/**
 * The plan's section 11.1: what the worker gets, and it is not the thread.
 *
 * THE COMPOSER DRAWS A PROMISE ON THIS TYPE. "This sends a packet, not this
 * conversation" is true because there is no field here that can hold a
 * conversation: no messages, no thread, no transcript. `buildPacket` takes
 * a task and a project and has no way to reach a ChatMessage, which is the
 * enforcement rather than the intention.
 *
 * `projectContext` is the project's own identity, not its instruction files:
 * the worker runs inside the workspace this packet names and reads AGENTS.md
 * there for itself. Re-sending a file the far side already has would be
 * paying for it twice and would still be a claim about a file DMUX did not
 * read at dispatch time.
 *
 * `references` are the app's own ChatReference objects. The plan writes
 * `ContextReference[]`; master has one reference type and it is this one, so
 * master wins, per the package's own rule.
 */
export interface TaskDispatch {
  taskId: string;
  projectId: string;
  agentId: string;

  objective: string;
  instructions: string;
  projectContext: string;
  references: ChatReference[];
  acceptanceCriteria?: string[];
}

/**
 * What a dispatcher hands back, and there is no third answer.
 *
 * A RECEIPT IS PROOF THE BYTES LEFT, nothing more and nothing less. It is
 * minted only where the transport itself said every write landed; a write
 * that was refused, that never answered, or that a queue never reached is a
 * refusal carrying the transport's own words. Neither one says anything at
 * all about the far side having read anything, which is why `acknowledged`
 * is a different state with a different witness.
 *
 * THE RECEIPT CARRIES A BRAND AND THE REFUSAL DOES NOT, because only one of
 * them is evidence. A refusal costs a task nothing but the truth, so anybody
 * may write one; a receipt moves a task to `dispatched`, so it comes from
 * services/tasks/evidence and the state machine checks that it did. The
 * brand is a phantom, which makes an object literal a compile error, and the
 * mint records identity as well, which makes a cast a run time refusal.
 */
declare const RECEIPT_BRAND: unique symbol;

/** The facts a receipt carries, which is what the delivery path knows. */
export interface ReceiptFacts {
  at: string;
  transport: string;
  detail: string;
}

export type DispatchReceipt = ReceiptFacts & { kind: 'receipt' } & { readonly [RECEIPT_BRAND]: true };

export interface DispatchRefusal {
  kind: 'refusal';
  at: string;
  detail: string;
}

export type DispatchOutcome = DispatchReceipt | DispatchRefusal;

/**
 * What the far side said about a task, read off its own output. Each one is
 * the witness for exactly one state, and `progress` is the only one that may
 * repeat.
 *
 * BRANDED FOR THE SAME REASON AND WITH A SHARPER EDGE: a signal is minted by
 * the marker parser, which produces one only from text carrying a properly
 * anchored marker line for that task's own id. Writing that text is a
 * deliberate act, and the echo of DMUX's own packet cannot do it.
 */
declare const SIGNAL_BRAND: unique symbol;

export type TaskSignalFacts =
  | { kind: 'ack'; at: string; raw: string }
  | { kind: 'progress'; at: string; detail: string; raw: string }
  | { kind: 'blocked'; at: string; detail: string; raw: string }
  | { kind: 'done'; at: string; detail: string; raw: string }
  | { kind: 'failed'; at: string; detail: string; raw: string };

export type TaskSignal = TaskSignalFacts & { readonly [SIGNAL_BRAND]: true };
