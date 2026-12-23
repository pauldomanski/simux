/* The task domain owner: creation, the state machine, and the record.
 *
 * CHAT_WIRING step F, TASKS.md sections 2, 5 and 6, the plan's sections 10
 * and 11.3. The same architecture chat runs on: the service owns the domain,
 * the file layer owns the discipline, and the stores and surfaces are
 * projections over this. Nothing durable happens anywhere else.
 *
 * THE THREE LAWS THIS FILE EXISTS TO ENFORCE, each one in code rather than
 * in a comment:
 *
 *  1. DISPATCH HAS THREE DOORS, AND EACH WRITES WHICH ONE IT USED. `dispatch`
 *     SPENDS a `HumanPress`, which services/tasks/press mints only against a
 *     trusted native click, for one task and one use. `dispatchByAsk` carries
 *     the starting human message that asked the model to create the task and
 *     needs no press or project grant. `dispatchByPolicy` is the automatic
 *     loop door for a project task-policy.json names. Only the policy door is
 *     governed. None of the press-free doors mints, spends or imitates a
 *     press.
 *  2. NO STATE IS REACHED WITHOUT ITS EVIDENCE. `dispatching` is written
 *     when the bytes begin to leave, `dispatched` only against a transport
 *     RECEIPT, `acknowledged` only when the far side emitted this task's own
 *     id, `running` only on a progress signal, `completed` only when the
 *     lane named a result. Anything else leaves the task where it is, which
 *     is the plan's 11.3 in one sentence: do not fabricate successful
 *     execution from a send action alone. Both witnesses are values with an
 *     identity (services/tasks/evidence): a receipt this app's delivery path
 *     did not mint is treated as a refusal, and a signal the marker parser
 *     did not read off a lane moves nothing and writes nothing.
 *  3. NO STATE IS SKIPPED. Every move goes through `move`, which asks
 *     `lawfulMove` and throws by name when the answer is no. There is no
 *     second door.
 *
 * WHAT THE DISPATCHER IS AND IS NOT, AND WHY IT IS NO LONGER A PARAMETER.
 * This file owns WHEN a task may be dispatched and what it becomes
 * afterwards; the dispatcher owns HOW bytes reach a runtime. Round 19 handed
 * the transport IN, so that the state machine could be driven without a PTY,
 * and the price was that `dispatch` took its authority from its caller: any
 * module could hand over a function that resolves and buy a `dispatched`
 * state with nothing leaving the machine. Production dispatch is closed over
 * `TaskDispatcher.dispatchTask` now, which is the only transport this app
 * has. The call site still says that function's name and never
 * `writeStringToPty`, which is the wiring's own rule.
 *
 * A test still needs the state machine without a terminal, and it gets one
 * from `taskServiceForTest`, a separately constructed dispatch entry that is
 * behind `import.meta.env.DEV` and is therefore not in the shipped bundle.
 * Keeping the machine testable never required shipping the authority.
 *
 * WHAT IS STILL A PARAMETER, and it is a reading rather than an authority:
 * `laneFor` answers which pty a seat's lane is running in. That is a fact
 * about the live session tree, the service layer deliberately does not import
 * the estate store, and `TaskWatch.rearmWatches` takes the same resolver for
 * the same reason. A caller cannot buy a state with it; the worst it can do
 * is name a lane that is not there, which is a refusal.
 */

import {
  appendEvent, readEvents, readIndex, writeIndex,
  type SavedTask, type TaskEventRead, type TaskIndexSnapshot,
} from '../../lib/persistence/taskFiles';
import {
  lawfulMove, normalizeStateEvent, OBSERVATIONAL_TASK_EVENT_TYPES,
  type DispatchOutcome, type StateEvent, type Task, type TaskDispatch, type TaskDraft,
  type TaskEvent, type TaskOrigin, type TaskSignal, type TaskStatus,
} from '../../types/tasks';
import type { Agent } from '../../types/estate';
import { publish } from '../activity/ActivityService';
import { ulid } from '../chat/ChatService';
import { claimReceipt, claimSignal, UNPROVEN_RECEIPT } from './evidence';
import { autoDispatchAllowed, type PolicyProject } from './dispatchPolicy';
import { announceTaskWake } from './loopSignal';
import {
  recordTaskSettlement,
  TASK_SETTLEMENT_EVENT_KEY,
  type TaskSettlementEventSeed,
} from './TaskSettlement';
import { claimHumanPress, type HumanPress, type PressSource } from './press';
import { dispatchTask as deliverToSeat } from './TaskDispatcher';
import { laneNamer } from '../../lib/laneNames';

/* ---------- the in memory index, one per project ---------- */

interface ProjectTasks {
  tasks: SavedTask[];
  /** Rows this build could not earn a status for. Kept, written back to the
   *  index exactly as read, and shown to nobody as a task. */
  unreadable: SavedTask[];
  carried: Record<string, unknown>;
}

const byProject = new Map<string, ProjectTasks>();
const listeners = new Map<string, Set<() => void>>();

/**
 * Which state one decoded event moved a task to, or null when it moved none.
 *
 * THE DECODING HAPPENS ONCE, IN `normalizeStateEvent`, and this reads the
 * typed variant it returns rather than reaching back into the open payload.
 * `held` is the case the service writes when it RECORDED an event AND DID NOT
 * ACT ON IT, so a held event never moves this projection whatever its type. A
 * `completed` variant with `accepted: false` is the other refusal the service
 * writes: the lane said done and named nothing checkable, the completion claim
 * was refused, and the task moved to `review`.
 *
 * The switch is exhaustive over the discriminated variant, so a state bearing
 * name added to the type list without a rule here is a compile error rather
 * than a task that silently earns no move.
 */
function movedTo(decoded: StateEvent): TaskStatus | null {
  if (decoded.held) return null;
  switch (decoded.type) {
    case 'created': return 'queued';
    /* An assignment names the seat and moves no status; the assignee is read
     * off the variant in `earnedProjection`, not here. */
    case 'assigned': return null;
    case 'dispatch_started':
      return decoded.phase === 'delivered' ? 'dispatched'
        : decoded.phase === 'sending' ? 'dispatching' : null;
    case 'dispatch_acknowledged': return 'acknowledged';
    case 'started': return 'running';
    /* Histories written before the started event was wired used the first
     * progress event to earn running. Keep those records readable. */
    case 'progress': return 'running';
    case 'blocked': return 'blocked';
    case 'completed': return decoded.accepted ? 'completed' : 'review';
    case 'failed': return 'failed';
    case 'cancelled': return 'cancelled';
    default: {
      const unreached: never = decoded;
      return unreached;
    }
  }
}

/**
 * The status a task's own history earns, or null when the history cannot
 * earn one.
 *
 * TASKS.md's whole shape is that the events are the record and the index is a
 * projection over them, and until now startup believed the projection: a row
 * saying `completed` was installed because the WORD was one of the ten, so a
 * hand edited index, a restored backup or a leaked snapshot rendered a task
 * complete with nothing behind it but a `created` line. This walks the chain
 * instead and answers null for a history that is unreadable, empty, does not
 * begin at `created`, or takes a step the state machine forbids.
 *
 * A FORBIDDEN STEP QUARANTINES RATHER THAN BEING SKIPPED, because the service
 * cannot write one: `move` throws on an unlawful move and `noteSignal` records
 * a refused claim instead of making one. A chain that contains one is
 * therefore not a history this build wrote, and reducing it to the last
 * lawful state would be this function inventing a status out of a file
 * somebody edited.
 */
interface EarnedProjection {
  status: TaskStatus;
  assignedAgentId?: string;
}

function earnedProjection(read: TaskEventRead): EarnedProjection | null {
  if (read.skipped > 0 || read.partialTail) return null;
  if (read.events[0]?.type !== 'created') return null;
  let status: TaskStatus | null = null;
  let assignedAgentId: string | undefined;
  for (const event of read.events) {
    /* Observational events decode to null and change no state; they are
     * skipped here and their open payloads are read only by the surfaces. */
    const decoded = normalizeStateEvent(event);
    if (decoded === null) continue;
    if (decoded.type === 'created') {
      if (status !== null) return null;
      assignedAgentId = decoded.assignedAgentId;
    } else if (decoded.type === 'assigned') {
      if (status !== 'queued') return null;
      if (decoded.agentId === undefined) return null;
      assignedAgentId = decoded.agentId;
    }
    const to = movedTo(decoded);
    if (to === null) continue;
    if (status === null) {
      /* A history that does not open with `created` is not this task's. */
      if (to !== 'queued') return null;
      status = 'queued';
      continue;
    }
    if (!lawfulMove(status, to)) return null;
    status = to;
  }
  return status === null ? null : { status, ...(assignedAgentId ? { assignedAgentId } : {}) };
}

export function earnedStatus(read: TaskEventRead): TaskStatus | null {
  return earnedProjection(read)?.status ?? null;
}

async function loaded(projectId: string): Promise<ProjectTasks> {
  const have = byProject.get(projectId);
  if (have) return have;
  const snapshot = await readIndex(projectId);
  /* Most recently touched first: the surface reads this list top down and
   * the top is what is happening now. */
  const rows = [...snapshot.tasks].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  const tasks: SavedTask[] = [];
  const unreadable: SavedTask[] = [];
  for (const row of rows) {
    /* THE INDEX IS A CACHE AND THE LOG IS THE RECORD, so the log wins. This
     * also repairs the window the file layer has always named: a crash
     * between the append and the index write cost the index's copy of a fact
     * the events still held, and startup now reads the fact back. */
    const earned = earnedProjection(await readEvents(projectId, row.id));
    if (earned === null) {
      unreadable.push(row);
      continue;
    }
    let repaired: SavedTask = earned.status === row.status ? row : { ...row, status: earned.status };
    if (earned.assignedAgentId) {
      if (repaired.assignedAgentId !== earned.assignedAgentId) {
        repaired = { ...repaired, assignedAgentId: earned.assignedAgentId };
      }
    } else if (repaired.assignedAgentId !== undefined) {
      const { assignedAgentId: _stale, ...withoutAssignment } = repaired;
      repaired = withoutAssignment as SavedTask;
    }
    tasks.push(repaired);
  }
  const state: ProjectTasks = { tasks, unreadable, carried: snapshot.carried };
  byProject.set(projectId, state);
  return state;
}

function snapshotOf(state: ProjectTasks): TaskIndexSnapshot {
  /* The quarantined rows are written back untouched. DMUX will not act on a
   * task it cannot read the history of, and it will not delete one either. */
  return { tasks: [...state.tasks, ...state.unreadable], carried: state.carried };
}

export function subscribeTasks(projectId: string, cb: () => void): () => void {
  const set = listeners.get(projectId) ?? new Set<() => void>();
  set.add(cb);
  listeners.set(projectId, set);
  return () => {
    const live = listeners.get(projectId);
    if (!live) return;
    live.delete(cb);
    if (live.size === 0) listeners.delete(projectId);
  };
}

function announce(projectId: string): void {
  for (const cb of listeners.get(projectId) ?? []) cb();
}

/* ---------- one operation at a time, per project ----------
 *
 * Every task has its own event log, but every mutation also publishes one
 * shared project index. A per task queue kept one history ordered while a
 * mutation on another task could still publish an older project snapshot
 * over it and make an indexed row disappear at restart.
 *
 * So a status check, claim, event and index publication are one project
 * operation. Different projects never wait on each other, and the queue
 * drains to nothing when the operation settles.
 *
 * WHAT THIS DOES NOT DO: the region covers the transport call, so a
 * dispatcher that hangs holds that project's queue for as long as its own
 * bounded waits allow. That is the correct receipt order and the runtime
 * adapters bound their own waits.
 */
const inFlight = new Map<string, Promise<unknown>>();

function serialize<T>(projectId: string, job: () => Promise<T>): Promise<T> {
  const queue = inFlight.get(projectId) ?? Promise.resolve();
  const run = queue.then(job, job);
  const settled = run.then(() => undefined, () => undefined);
  inFlight.set(projectId, settled);
  void settled.then(() => { if (inFlight.get(projectId) === settled) inFlight.delete(projectId); });
  return run;
}

/* ---------- reading ---------- */

/**
 * Every field a public `Task` has, as a list this file can read at run time.
 *
 * A LIST RATHER THAN A SPREAD, and that is the whole of finding 10. The
 * snapshot used to copy the stored record wholesale and freeze the result,
 * which froze the OUTER object only. A row carrying a forward compatible key
 * the file layer keeps, say `metadata: { approved: false }`, arrived on the
 * public copy as a LIVE REFERENCE into the service's own record: a caster
 * could write `metadata.approved = true` through a read, and the next
 * legitimate write persisted it. Reproduced before this was written.
 *
 * Building from this list instead means an unknown key never reaches a
 * public copy at all, so there is nothing nested left to reach through. The
 * keys are still carried on disk, exactly as read, because that is the file
 * layer's law and it is about the FILE rather than about what a reader may
 * hold.
 */
const TASK_FIELDS = [
  'id', 'projectId', 'title', 'instructions', 'assignedAgentId', 'status',
  'createdAt', 'updatedAt', 'createdFromThreadId', 'createdFromMessageId',
  'resultSummary', 'relatedFiles', 'relatedCommit', 'relatedPullRequest',
] as const satisfies readonly (keyof Task)[];

/** A field added to `Task` and forgotten above is a compile error that NAMES
 *  the field. This is `true` while the list is complete and the missing key's
 *  own name otherwise, and `true` is assignable to neither. */
export const EVERY_TASK_FIELD_IS_LISTED:
Exclude<keyof Task, typeof TASK_FIELDS[number]> extends never
  ? true
  : Exclude<keyof Task, typeof TASK_FIELDS[number]> = true;

/**
 * One public copy of a task, and never the record the service is moving.
 *
 * WHAT THIS IS FOR, in one sentence: `createTask`, `getTask`, `listTasks` and
 * `taskView` used to hand back the service's own object, so
 * `task.status = 'completed'` stuck, the next read agreed with it, and the
 * next legitimate write persisted a settled state nothing had earned. A
 * frozen copy costs one object per read and takes that door away: the
 * compiler refuses the assignment because `Task` is readonly, and a caller
 * who casts past the compiler gets a TypeError instead of a lie.
 *
 * THE ARRAY IS FROZEN TOO, because a frozen record holding a live array is
 * an object whose contents a caller can still edit. Every other declared
 * field is a string, so once the unknown keys are gone there is nothing left
 * on a public copy that a caller can reach into.
 */
function snapshot(task: SavedTask): Task {
  const held = task as Record<string, unknown>;
  const copy: Record<string, unknown> = {};
  for (const field of TASK_FIELDS) {
    const value = held[field];
    if (value === undefined) continue;
    copy[field] = field === 'relatedFiles' && Array.isArray(value)
      ? Object.freeze([...value])
      : value;
  }
  return Object.freeze(copy) as unknown as Task;
}

export async function listTasks(projectId: string): Promise<Task[]> {
  return (await loaded(projectId)).tasks.map(snapshot);
}

export async function getTask(projectId: string, taskId: string): Promise<Task | null> {
  const held = (await loaded(projectId)).tasks.find((t) => t.id === taskId);
  return held === undefined ? null : snapshot(held);
}

export async function taskEvents(projectId: string, taskId: string): Promise<TaskEventRead> {
  return readEvents(projectId, taskId);
}

/** The rows startup could not earn a status for: on file, named, and acted on
 *  by nothing. A surface draws them as what they are rather than letting them
 *  vanish, because a task that disappeared would be its own lie. */
export async function unreadableTasks(projectId: string): Promise<Task[]> {
  return (await loaded(projectId)).unreadable.map(snapshot);
}

/** Why a task id has no view: it was never here, or its history could not be
 *  read. The card draws a different sentence for each. */
export async function whyAbsent(projectId: string, taskId: string): Promise<'unreadable' | 'absent'> {
  const state = await loaded(projectId);
  return state.unreadable.some((t) => t.id === taskId) ? 'unreadable' : 'absent';
}

/** Everything one card or one row needs, read together so the status word
 *  and the sentence under it can never come from two different moments. */
export interface TaskView {
  task: Task;
  events: TaskEvent[];
  /** Which door made it: the composer, the model's tool, or a history this
   *  build could not read a created event out of. */
  origin: 'human' | 'model' | 'unknown';
  /** As recorded in the created event. An empty array means none were
   *  written down, which is different from a history this build could not
   *  read; `historyReadable` says which. */
  acceptance: string[];
  historyReadable: boolean;
}

export async function taskView(projectId: string, taskId: string): Promise<TaskView | null> {
  const task = await getTask(projectId, taskId);
  if (task === null) return null;
  const read = await readEvents(projectId, taskId);
  return {
    task,
    events: read.events,
    origin: originFrom(read.events),
    acceptance: acceptanceFrom(read.events),
    historyReadable: read.skipped === 0 && !read.partialTail,
  };
}

/**
 * Which door made this task, from the one place it was written down.
 *
 * A history this build cannot find a `created` event in answers `unknown`
 * rather than `human`: the card draws a different sentence for a task the
 * model proposed, and defaulting that to "a person made this" would be the
 * app asserting a fact about who asked.
 */
export function originFrom(events: TaskEvent[]): TaskOrigin {
  const created = events.find((e) => e.type === 'created');
  const decoded = created ? normalizeStateEvent(created) : null;
  return decoded?.type === 'created' ? decoded.origin : 'unknown';
}

/** The acceptance criteria, from the one place they were written down. Read
 *  through the same normalizer, so the created payload has exactly one
 *  reader. */
export function acceptanceFrom(events: TaskEvent[]): string[] {
  const created = events.find((e) => e.type === 'created');
  const decoded = created ? normalizeStateEvent(created) : null;
  return decoded?.type === 'created' ? [...decoded.acceptanceCriteria] : [];
}

/* ---------- writing ---------- */

async function record(
  state: ProjectTasks,
  task: SavedTask,
  event: Omit<TaskEvent, 'id' | 'taskId' | 'projectId' | 'at'> & { at?: string },
  patch: Partial<TaskDraft>,
): Promise<TaskEvent> {
  const at = event.at ?? new Date().toISOString();
  const written: TaskEvent = {
    id: `evt_${ulid()}`,
    taskId: task.id,
    projectId: task.projectId,
    at,
    type: event.type,
    source: event.source,
    payload: event.payload,
  };
  /* THE EVENT FIRST, ALWAYS. It is the append only record; the index is the
   * projection. A crash between the two costs the index's copy of a fact
   * the log still holds, never the fact. */
  await appendEvent(written);
  Object.assign(task, patch, { updatedAt: at });
  /* Most recently touched to the front, so the index order IS the surface
   * order and nothing downstream re-sorts. */
  const held = state.tasks.indexOf(task);
  if (held > 0) {
    state.tasks.splice(held, 1);
    state.tasks.unshift(task);
  }
  await writeIndex(task.projectId, snapshotOf(state));
  announce(task.projectId);
  return written;
}

/** The one door every status change goes through. An unlawful move throws
 *  by name: a caller that wanted to skip a state has a defect, and a defect
 *  that writes a file is worse than one that stops. */
async function move(
  state: ProjectTasks,
  task: SavedTask,
  to: TaskStatus,
  event: Omit<TaskEvent, 'id' | 'taskId' | 'projectId' | 'at'> & { at?: string },
  patch: Partial<TaskDraft> = {},
): Promise<TaskEvent> {
  if (!lawfulMove(task.status, to)) {
    throw new Error(`a task may not move from ${task.status} to ${to}, and SIMUX will not skip a state`);
  }
  return record(state, task, event, { ...patch, status: to });
}

export interface CreateTaskInput {
  projectId: string;
  /** The objective: one line, required. */
  title: string;
  instructions: string;
  assignedAgentId?: string;
  acceptanceCriteria?: string[];
  createdFromThreadId?: string;
  createdFromMessageId?: string;
  /**
   * Which door made it. `human` is the composer, `model` is the create_task
   * tool. It records who created the task, while the chat turn's authority
   * decides whether a model-created task leaves now or stays queued.
   */
  origin: 'human' | 'model';
}

/**
 * Create one task, in `queued`, with its `created` event.
 *
 * THE CREATED EVENT CARRIES THE ACCEPTANCE CRITERIA and they are not copied
 * anywhere else, so the packet and the card both read the record rather than
 * a second copy that can drift from it.
 */
export async function createTask(input: CreateTaskInput): Promise<Task> {
  return serialize(input.projectId, () => createTaskNow(input));
}

/** Creating two tasks also changes one shared project index. Give that
 * index the same one-operation discipline individual task histories have. */
async function createTaskNow(input: CreateTaskInput): Promise<Task> {
  const state = await loaded(input.projectId);
  const now = new Date().toISOString();
  const acceptance = (input.acceptanceCriteria ?? [])
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const task: SavedTask = {
    id: `tsk_${ulid()}`,
    projectId: input.projectId,
    title: input.title.trim(),
    instructions: input.instructions,
    status: 'queued',
    createdAt: now,
    updatedAt: now,
    ...(input.assignedAgentId ? { assignedAgentId: input.assignedAgentId } : {}),
    ...(input.createdFromThreadId ? { createdFromThreadId: input.createdFromThreadId } : {}),
    ...(input.createdFromMessageId ? { createdFromMessageId: input.createdFromMessageId } : {}),
  };
  /* THE EVENT FIRST, exactly as `record` does it. The old order put the task
   * into the live index and THEN appended; an append that failed rejected the
   * promise and left a queued task in memory with no created event behind it,
   * which a later list would show and a later index write would make
   * durable. Nothing is in the index until its first fact is on disk. */
  await appendEvent({
    id: `evt_${ulid()}`,
    taskId: task.id,
    projectId: task.projectId,
    at: now,
    type: 'created',
    source: input.origin === 'model' ? 'chat' : 'human',
    payload: {
      origin: input.origin,
      objective: task.title,
      instructions: task.instructions,
      ...(task.assignedAgentId ? { assignedAgentId: task.assignedAgentId } : {}),
      ...(acceptance.length ? { acceptanceCriteria: acceptance } : {}),
      ...(task.createdFromThreadId ? { threadId: task.createdFromThreadId } : {}),
    },
  });
  /* THE INDEX BEFORE THE LIVE LIST, and that ordering is finding 15. The old
   * order put the task into `state.tasks` and THEN wrote the index, so an
   * index write that failed rejected this promise while leaving a live task
   * behind: `listTasks` showed it, the operator could see it, and the next
   * start read the stale index and lost it, because startup enumerates
   * indexed rows. The candidate snapshot below is built WITHOUT touching
   * live state, so a write that fails costs the task and never leaves a
   * ghost of one. The created event is already on disk either way, which is
   * the file layer's own order and is what makes the failure recoverable by
   * hand rather than silently wrong. */
  await writeIndex(task.projectId, {
    tasks: [task, ...state.tasks, ...state.unreadable],
    carried: state.carried,
  });
  state.tasks.unshift(task);
  announce(task.projectId);
  void publish({
    projectId: task.projectId,
    source: { kind: 'task', taskId: task.id },
    at: now,
    type: 'task.created',
    summary: input.origin === 'model'
      ? `The model created a task: ${task.title}.`
      : `A task was created: ${task.title}.`,
    detail: { origin: input.origin, status: 'queued' },
  });
  return snapshot(task);
}

/** Assign or reassign queued work. Once dispatch starts, the assignee names
 * the runtime that received the packet and cannot be edited into a new fact. */
export async function assignTask(
  projectId: string,
  taskId: string,
  agentId: string,
): Promise<Task | null> {
  const next = agentId.trim();
  if (!next) throw new Error('a task cannot be assigned without a seat id');
  return serialize(projectId, async () => {
    const state = await loaded(projectId);
    const task = state.tasks.find((candidate) => candidate.id === taskId);
    if (!task) return null;
    if (task.status !== 'queued') {
      throw new Error(`this task is ${task.status}, so its dispatched assignee cannot be replaced`);
    }
    if (task.assignedAgentId === next) return snapshot(task);
    const previousAgentId = task.assignedAgentId;
    await record(state, task, {
      type: 'assigned',
      source: 'human',
      payload: {
        agentId: next,
        ...(previousAgentId ? { previousAgentId } : {}),
      },
    }, { assignedAgentId: next });
    return snapshot(task);
  });
}

/** The events that record a fact without moving status, named once in the
 *  type domain and reused here so the appender and the reducer partition the
 *  event list the same way. */
export const INFORMATIONAL_TASK_EVENTS = OBSERVATIONAL_TASK_EVENT_TYPES;

export interface AppendTaskEventInput {
  type: TaskEvent['type'];
  source: TaskEvent['source'];
  payload: Record<string, unknown>;
  at?: string;
}

export type TaskWatchLifecycle =
  | { action: 'armed'; ptyId: string }
  | { action: 'kept'; ptyId: string }
  | { action: 'replaced'; oldPtyId: string; newPtyId: string }
  | { action: 'removed'; reason: string };

function watchDetail(life: TaskWatchLifecycle): string {
  switch (life.action) {
    case 'armed': return `The task watch is armed on ${life.ptyId}.`;
    case 'kept': return `The task watch stayed on ${life.ptyId} through the re-arm.`;
    case 'replaced': return `The task watch moved from ${life.oldPtyId} to ${life.newPtyId}.`;
    case 'removed': {
      const reason = life.reason.trim().replace(/\.+$/, '');
      const clause = reason ? `${reason[0].toLowerCase()}${reason.slice(1)}` : 'no reason was recorded';
      return `The task watch was removed because ${clause}.`;
    }
    default: {
      const unreached: never = life;
      return unreached;
    }
  }
}

/** Record TaskWatch's runtime evidence without opening the public event door.
 * WALK R12 HAD NO RECORD OF THE WATCH THAT VANISHED, so this constrained path
 * names its PTY life while leaving task status unchanged. Consecutive equal
 * readings are one fact, which also prevents the history refresh they trigger
 * from recording itself forever. */
export async function noteTaskWatchLifecycle(
  projectId: string,
  taskId: string,
  life: TaskWatchLifecycle,
): Promise<TaskEvent | null> {
  return serialize(projectId, async () => {
    const state = await loaded(projectId);
    const task = state.tasks.find((candidate) => candidate.id === taskId);
    if (!task) return null;
    const payload = { ...life, detail: watchDetail(life) };
    const history = await readEvents(projectId, taskId);
    const previous = history.events.at(-1);
    if (previous?.type === 'watch' && JSON.stringify(previous.payload) === JSON.stringify(payload)) {
      return previous;
    }
    return record(state, task, {
      type: 'watch',
      source: 'runtime',
      payload,
    }, {});
  });
}

/** Append a significant fact that does not move status. Status-bearing
 * events have branded receipt and signal paths and are refused here. */
export async function appendTaskEvent(
  projectId: string,
  taskId: string,
  input: AppendTaskEventInput,
): Promise<TaskEvent | null> {
  if (!(INFORMATIONAL_TASK_EVENTS as readonly string[]).includes(input.type)) {
    throw new Error(`the ${input.type} event requires its evidence path, so it cannot be appended directly`);
  }
  if (input.source === 'agent' || input.source === 'runtime') {
    throw new Error(`the ${input.source} source requires runtime evidence, so it cannot be reported directly`);
  }
  return serialize(projectId, async () => {
    const state = await loaded(projectId);
    const task = state.tasks.find((candidate) => candidate.id === taskId);
    if (!task) return null;
    return record(state, task, {
      type: input.type,
      source: input.source,
      payload: input.payload,
      ...(input.at ? { at: input.at } : {}),
    }, {});
  });
}

/** What the transport layer must look like from here: an addressee and a
 *  packet in, a receipt or a refusal out. `TaskDispatcher.dispatchTask` is
 *  this shape once its lane is bound, and so is the fake a test hands to
 *  `taskServiceForTest`. */
export type DispatchFn = (agent: Agent, packet: TaskDispatch) => Promise<DispatchOutcome>;

/** What a quarantined task is told, in one place so the surfaces agree. */
export const UNREADABLE_REFUSAL = 'SIMUX could not read this task\'s history, so it will not act on it.';

export interface DispatchDeps {
  /** The seat this task is addressed to, resolved by the caller off the
   *  live estate. A task with no addressee is refused here, not guessed. */
  agent: Agent | null;
  /** What the packet says about the project it is for. */
  projectContext: string;
  /** Which pty a seat's lane is running in, read off the live session tree
   *  by the caller. An empty answer is a refusal that names the reason, and
   *  never a lane this layer invents. */
  laneFor: (agentId: string) => string;
}

/** The starting human message that authorizes one model-created task. */
export interface AskedDispatchAuthority {
  kind: 'asked';
  threadId: string;
  messageId: string;
}

type DispatchClaim =
  | { kind: 'press'; source: PressSource }
  | { kind: 'policy' }
  | { kind: 'asked'; authority: AskedDispatchAuthority };

/**
 * Dispatch one task. THE ONLY PATH from `queued` to anything else.
 *
 * The order is deliberate and each step is a fact:
 *   1. the press is SPENT before anything is read, synchronously, so the
 *      same press can never buy a second dispatch and a press made for
 *      another task buys none;
 *   2. the addressee is resolved before anything is written;
 *   3. `dispatching` is written BEFORE the transport is called, so a run
 *      that dies mid send leaves a task that says bytes were leaving, which
 *      is exactly what was true;
 *   4. `dispatched` is written only against the transport's own receipt;
 *   5. a refusal fails the task with the transport's own words.
 */
export async function dispatch(
  projectId: string,
  taskId: string,
  press: HumanPress,
  deps: DispatchDeps,
): Promise<DispatchOutcome> {
  return dispatchThrough(productionTransport(deps), projectId, taskId, press, deps);
}

/** The one transport this app has, bound to the lane the caller read. */
function productionTransport(deps: DispatchDeps): DispatchFn {
  return (agent, packet) => deliverToSeat(agent, packet, { ptyId: deps.laneFor(agent.id) });
}

/**
 * The policy door for an automatic task-loop turn. The policy file is asked
 * fresh on every call, a project it does not name keeps the CONFIRM control,
 * and the event says `chat` with `project-policy`. The governor lives before
 * this door in autoDispatch.ts. No press is minted, spent or imitated here.
 */
export async function dispatchByPolicy(
  project: PolicyProject,
  taskId: string,
  deps: DispatchDeps,
): Promise<DispatchOutcome> {
  return policyThrough(productionTransport(deps), project, taskId, deps);
}

/**
 * The ask door for a task created during a human-started chat turn. The
 * authority is bound to the created task's own thread and starting message,
 * so it cannot be carried to another model-created task. The event source is
 * `human-ask`, which keeps this act distinct from a click and from policy.
 */
export async function dispatchByAsk(
  projectId: string,
  taskId: string,
  authority: AskedDispatchAuthority,
  deps: DispatchDeps,
): Promise<DispatchOutcome> {
  return askThrough(productionTransport(deps), projectId, taskId, authority, deps);
}

/* THE POLICY IS ABOUT A PROJECT, so it is handed one. An id alone cannot say
 * which project it belongs to: the id is derived from the name, so a grant
 * keyed on it would follow the name onto whatever project next wears it. */
async function policyThrough(
  transport: DispatchFn,
  project: PolicyProject,
  taskId: string,
  deps: DispatchDeps,
): Promise<DispatchOutcome> {
  const projectId = project.id;
  const at = new Date().toISOString();
  if (!(await autoDispatchAllowed(project))) {
    return {
      kind: 'refusal',
      at,
      detail: 'This project keeps the confirm press, so a person must press the card.',
    };
  }
  return serialize(projectId, () => (
    sendClaimed(transport, projectId, taskId, { kind: 'policy' }, deps, at)
  ));
}

async function askThrough(
  transport: DispatchFn,
  projectId: string,
  taskId: string,
  authority: AskedDispatchAuthority,
  deps: DispatchDeps,
): Promise<DispatchOutcome> {
  const at = new Date().toISOString();
  return serialize(projectId, () => (
    sendClaimed(transport, projectId, taskId, { kind: 'asked', authority }, deps, at)
  ));
}

/**
 * TEST HARNESS ONLY. A dispatch entry that runs the state machine against a
 * transport the probe supplies, so the machine can be driven without a PTY.
 *
 * NOT IN THE SHIPPED APP. `import.meta.env.DEV` is replaced by the literal
 * `false` by `vite build`, so this refuses in a production build and the
 * branch that would substitute a transport is removed from the bundle. That
 * is the same door `allowUntrustedPressForTest` opens, for the same reason
 * and with the same limit.
 */
export function taskServiceForTest(dispatchTask: DispatchFn): {
  dispatch: (
    projectId: string, taskId: string, press: HumanPress, deps: DispatchDeps,
  ) => Promise<DispatchOutcome>;
  dispatchByPolicy: (
    project: PolicyProject, taskId: string, deps: DispatchDeps,
  ) => Promise<DispatchOutcome>;
  dispatchByAsk: (
    projectId: string, taskId: string, authority: AskedDispatchAuthority, deps: DispatchDeps,
  ) => Promise<DispatchOutcome>;
} {
  if (!import.meta.env.DEV) {
    throw new Error('taskServiceForTest is a harness door and this is not a development build');
  }
  return {
    dispatch: (projectId, taskId, press, deps) => (
      dispatchThrough(dispatchTask, projectId, taskId, press, deps)
    ),
    dispatchByPolicy: (project, taskId, deps) => (
      policyThrough(dispatchTask, project, taskId, deps)
    ),
    dispatchByAsk: (projectId, taskId, authority, deps) => (
      askThrough(dispatchTask, projectId, taskId, authority, deps)
    ),
  };
}

async function dispatchThrough(
  transport: DispatchFn,
  projectId: string,
  taskId: string,
  press: HumanPress,
  deps: DispatchDeps,
): Promise<DispatchOutcome> {
  const at = new Date().toISOString();
  /* SPENT FIRST, AND BEFORE THE FIRST AWAIT. `claimHumanPress` is
   * synchronous, so nothing can interleave between the check and the
   * delete: whichever call reaches this line first is the only one that
   * gets to keep going. */
  const claim = claimHumanPress(press, { projectId, taskId });
  if (claim.kind === 'refused') {
    return { kind: 'refusal', at, detail: claim.detail };
  }
  /* And the rest is one operation on this task. Two presses on one card, or
   * a press racing an arriving signal, take turns rather than interleaving. */
  return serialize(projectId, () => (
    sendClaimed(transport, projectId, taskId, { kind: 'press', source: claim.source }, deps, at)
  ));
}

async function sendClaimed(
  transport: DispatchFn,
  projectId: string,
  taskId: string,
  claim: DispatchClaim,
  deps: DispatchDeps,
  at: string,
): Promise<DispatchOutcome> {
  const state = await loaded(projectId);
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) {
    return {
      kind: 'refusal',
      at,
      detail: state.unreadable.some((t) => t.id === taskId)
        ? UNREADABLE_REFUSAL
        : `There is no task ${taskId} in this project.`,
    };
  }
  if (claim.kind === 'asked' && (
    task.createdFromThreadId !== claim.authority.threadId
    || task.createdFromMessageId !== claim.authority.messageId
  )) {
    return {
      kind: 'refusal',
      at,
      detail: 'This chat ask does not belong to this task, so SIMUX will not dispatch it.',
    };
  }
  if (task.status !== 'queued') {
    return {
      kind: 'refusal',
      at,
      detail: `This task is ${task.status}, so there is nothing to dispatch.`,
    };
  }
  if (!task.assignedAgentId) {
    return {
      kind: 'refusal',
      at,
      detail: 'This task has no assigned seat, so SIMUX will not guess who should receive it.',
    };
  }
  if (deps.agent === null) {
    return {
      kind: 'refusal',
      at,
      detail: 'This task names no seat that exists on this project, so there is nobody to hand it to.',
    };
  }
  const agent = deps.agent;
  if (agent.id !== task.assignedAgentId) {
    return {
      kind: 'refusal',
      at,
      detail: `This task is assigned to ${task.assignedAgentId}, not ${agent.id}, so SIMUX will not redirect it.`,
    };
  }

  const read = await readEvents(projectId, taskId);
  const packet: TaskDispatch = {
    taskId: task.id,
    projectId: task.projectId,
    agentId: agent.id,
    objective: task.title,
    instructions: task.instructions,
    projectContext: deps.projectContext,
    references: [],
    ...(acceptanceFrom(read.events).length
      ? { acceptanceCriteria: acceptanceFrom(read.events) }
      : {}),
  };

  await move(state, task, 'dispatching', {
    type: 'dispatch_started',
    /* WHICH DOOR THE PACKET LEFT THROUGH, readable forever. A click names its
     * control, policy names its grant, and a chat ask names the exact message
     * that carried the person's authority. */
    source: claim.kind === 'asked' ? 'human-ask' : claim.kind === 'policy' ? 'chat' : 'human',
    payload: {
      phase: 'sending',
      ...(claim.kind === 'press' ? { pressedFrom: claim.source } : {}),
      ...(claim.kind === 'policy' ? { pressedFrom: 'project-policy' } : {}),
      ...(claim.kind === 'asked' ? {
        askedFrom: {
          threadId: claim.authority.threadId,
          messageId: claim.authority.messageId,
        },
      } : {}),
      agentId: agent.id,
      runtime: agent.runtime,
    },
    at,
  });

  let outcome: DispatchOutcome;
  try {
    outcome = await transport(agent, packet);
  } catch (err) {
    /* A dispatcher that throws broke its own contract. The task still gets
     * the truth rather than being left in `dispatching` for ever. */
    outcome = {
      kind: 'refusal',
      at: new Date().toISOString(),
      detail: `the dispatcher threw (${err instanceof Error ? err.message : String(err)})`,
    };
  }

  if (outcome.kind === 'receipt' && !claimReceipt(outcome, { projectId, taskId })) {
    /* THE SHAPE IS NOT THE PROOF, AND NEITHER IS SOMEBODY ELSE'S PROOF. The
     * claim asks three questions at once: did this app's delivery path mint
     * it, was it minted for THIS task, and is it still unspent. A receipt
     * kept from task A used to answer the first question and was never asked
     * the other two, so it moved task B with nothing of B's leaving. */
    outcome = { kind: 'refusal', at: outcome.at, detail: UNPROVEN_RECEIPT };
  }

  if (outcome.kind === 'receipt') {
    await move(state, task, 'dispatched', {
      type: 'dispatch_started',
      source: 'runtime',
      payload: { phase: 'delivered', transport: outcome.transport, receipt: outcome.detail, agentId: agent.id },
      at: outcome.at,
    });
    void publish({
      projectId,
      source: { kind: 'task', taskId },
      at: outcome.at,
      type: 'task.dispatched',
      summary: `The packet for "${task.title}" left SIMUX for ${laneNamer().name(agent.workspace, agent.name)}. Nothing has answered yet.`,
      detail: { transport: outcome.transport, agentId: agent.id },
    });
    return outcome;
  }

  const reportText = failureReport(task, `The packet never left SIMUX: ${reasonWords(outcome.detail)}.`);
  const wakeText = `A task you dispatched has settled. ${task.title} never left SIMUX: ${clipForWake(outcome.detail)}. Decide whether one retry is worth it; if a retry also fails, stop and report the blocker instead of trying again.`;
  const settlement = task.createdFromThreadId ? {
    threadId: task.createdFromThreadId,
    settlement: 'failed' as const,
    reportText,
    wakeText,
  } : null;
  const terminal = await move(state, task, 'failed', {
    type: 'failed',
    source: 'runtime',
    payload: {
      phase: 'dispatch', detail: outcome.detail, agentId: agent.id,
      ...(settlement ? { [TASK_SETTLEMENT_EVENT_KEY]: settlement } : {}),
    },
    at: outcome.at,
  });
  void publish({
    projectId,
    source: { kind: 'task', taskId },
    at: outcome.at,
    type: 'task.dispatch_refused',
    summary: `The packet for "${task.title}" did not leave SIMUX: ${outcome.detail}`,
    detail: { agentId: agent.id },
  });
  /* A DISPATCH THAT DIED IS A SETTLED TASK TOO (the review of 2026-08-29,
   * confirmed): the loop went deaf on exactly the failures a policy project
   * has nobody watching for, because the wake rode only the lane-signal
   * reader and a transport refusal never reaches a lane. Same leg, same
   * honesty rule: the reason is the transport's, quoted capped, and the
   * model is told to decide rather than to blindly resend. */
  if (settlement) await settleTaskThread(task, terminal, settlement);
  return outcome;
}



function clipForWake(words: string | null | undefined): string {
  const text = reasonWords(words);
  return text.length > 300 ? `${text.slice(0, 300)} [${text.length - 300} more characters are in the task's report]` : text;
}

/** Lane and transport words, whole, for the report a person reads in the thread. */
function reasonWords(words: string | null | undefined): string {
  const text = (words ?? '').replace(/\s+/g, ' ').trim();
  return text || 'no reason was given';
}

/**
 * What a completion claim named, or null when it named nothing.
 *
 * TASKS.md section 6 is exact: `completed` is "the lane said so AND named a
 * result (files, commit, PR)". A lane that says done and nothing else has
 * made a claim, not delivered a result, so this returns null and the task
 * goes to `review` for a person to look at rather than to `completed`.
 */
export function resultFrom(detail: string): {
  summary: string;
  files?: string[];
  commit?: string;
  pullRequest?: string;
} | null {
  const text = detail.trim();
  if (!text) return null;
  const files = [...text.matchAll(/(?:^|[\s(,])([A-Za-z0-9_@.-]*\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+)/g)]
    .map((m) => m[1])
    .filter((v, i, all) => all.indexOf(v) === i);
  const pr = /(?:pull\/(\d+)|(?:^|\s)PR\s*#?(\d+)|(?:^|\s)#(\d+))/i.exec(text);
  const pullRequest = pr ? (pr[1] ?? pr[2] ?? pr[3]) : undefined;
  const sha = /(?:^|[\s(,])([0-9a-f]{7,40})(?![0-9a-zA-Z])/.exec(text);
  const commit = sha ? sha[1] : undefined;
  if (!files.length && !pullRequest && !commit) return null;
  return {
    summary: text,
    ...(files.length ? { files } : {}),
    ...(commit ? { commit } : {}),
    ...(pullRequest ? { pullRequest } : {}),
  };
}

/**
 * Take one signal the far side emitted.
 *
 * THE EVENT IS ALWAYS RECORDED and the STATUS MOVES ONLY WHERE THE EVIDENCE
 * EARNS IT. Those are two different things and keeping them apart is the
 * whole receipt discipline: the history says what the lane claimed, the
 * status says what DMUX accepted. A blocked claim with no reason, a failure
 * with no reason and a completion with no result are all recorded and none
 * of them moves the task, because none of them is the thing the spec asks
 * for. An unlawful move is not attempted at all: `Anything else stays where
 * it is` is a branch here, not an exception.
 */
export async function noteSignal(
  projectId: string,
  taskId: string,
  signal: TaskSignal,
): Promise<Task | null> {
  /* READ OFF THIS TASK'S LANE, ONCE, OR NOT TAKEN AT ALL. A signal is minted
   * by the marker parser, which produces one only from text carrying an
   * anchored marker line for this task's own id, and it is minted FOR that
   * task. The claim spends it here, synchronously and before the first await,
   * so a value that merely wears the shape moves nothing, a signal read off
   * another task's lane moves nothing, and the same signal submitted twice
   * moves nothing the second time. */
  if (!claimSignal(signal, { projectId, taskId })) return null;
  /* IN SOURCE ORDER, ONE AT A TIME. `TaskWatch` starts one of these per
   * marker line without awaiting, so the queue is what keeps an `ack` and
   * the `progress` under it from both reading the state before either
   * wrote. */
  return serialize(projectId, () => takeSignal(projectId, taskId, signal));
}

async function takeSignal(
  projectId: string,
  taskId: string,
  signal: TaskSignal,
): Promise<Task | null> {
  const state = await loaded(projectId);
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return null;

  const wanted = ((): { to: TaskStatus; patch: Partial<TaskDraft> } | null => {
    switch (signal.kind) {
      case 'ack':
        return { to: 'acknowledged', patch: {} };
      case 'progress':
        return { to: 'running', patch: {} };
      case 'blocked':
        return signal.detail.trim() ? { to: 'blocked', patch: {} } : null;
      case 'failed':
        return signal.detail.trim() ? { to: 'failed', patch: {} } : null;
      case 'done': {
        const result = resultFrom(signal.detail);
        if (result === null) {
          /* The lane says it is finished and named nothing that can be
           * checked. That is not a completion; it is work for a person to
           * look at, which is exactly what `review` is for. */
          return { to: 'review', patch: {} };
        }
        return {
          to: 'completed',
          patch: {
            resultSummary: result.summary,
            ...(result.files ? { relatedFiles: result.files } : {}),
            ...(result.commit ? { relatedCommit: result.commit } : {}),
            ...(result.pullRequest ? { relatedPullRequest: result.pullRequest } : {}),
          },
        };
      }
      default:
        return null;
    }
  })();

  const type: TaskEvent['type'] = signal.kind === 'ack' ? 'dispatch_acknowledged'
    : signal.kind === 'progress' && task.status === 'acknowledged' ? 'started'
      : signal.kind === 'progress' ? 'progress'
      : signal.kind === 'blocked' ? 'blocked'
        : signal.kind === 'done' ? 'completed'
          : 'failed';

  /* A CLAIM IS ACCEPTED OR IT IS NOT, and that is a different question from
   * whether a state moved. A `done` with nothing named DOES move the task,
   * to `review`, and the claim it made, completion, was still refused: the
   * event type says what the lane said and `accepted: false` says what DMUX
   * did with it. Without this the history would carry a `completed` event on
   * a task nobody accepted as complete. */
  const claimRefused = wanted === null
    || (signal.kind === 'done' && wanted.to !== 'completed');
  const payload: Record<string, unknown> = {
    raw: signal.raw,
    ...(signal.kind !== 'ack' ? { detail: signal.detail } : {}),
    ...(claimRefused ? { accepted: false } : {}),
  };

  if (wanted === null || !lawfulMove(task.status, wanted.to)) {
    /* Recorded, not acted on. The card reads the log and can say what the
     * lane claimed without the status pretending it was granted. */
    await record(state, task, {
      type, source: 'agent', payload: { ...payload, accepted: false, heldAt: task.status }, at: signal.at,
    }, {});
    return snapshot(task);
  }

  const before = task.status;
  const projected = { ...task, ...wanted.patch, status: wanted.to } as Task;
  let settlement: TaskSettlementEventSeed | null = null;
  if (task.createdFromThreadId && before !== 'completed' && wanted.to === 'completed') {
    settlement = {
      threadId: task.createdFromThreadId,
      settlement: 'completed',
      reportText: completionReport(projected),
      wakeText: `A task you dispatched has settled. ${task.title} is complete. The lane's own summary, quoted: ${clipForWake(projected.resultSummary)}. Review the result against the acceptance criteria and continue the plan; if a next step is due, create its task.`,
    };
  } else if (task.createdFromThreadId && before !== 'failed' && wanted.to === 'failed') {
    const reason = signal.kind === 'failed' ? signal.detail : null;
    settlement = {
      threadId: task.createdFromThreadId,
      settlement: 'failed',
      reportText: failureReport(projected, `The lane reported this reason: ${reasonWords(reason)}.`),
      wakeText: `A task you dispatched has settled. ${task.title} failed. The lane's own reason, quoted: ${clipForWake(reason)}. Decide the repair and create the task that carries it, or say why the plan stops here.`,
    };
  }
  if (settlement) payload[TASK_SETTLEMENT_EVENT_KEY] = settlement;
  const moved = await move(
    state,
    task,
    wanted.to,
    { type, source: 'agent', payload, at: signal.at },
    wanted.patch,
  );
  if (settlement) await settleTaskThread(task, moved, settlement);
  if (before !== task.status) {
    void publish({
      projectId,
      source: { kind: 'task', taskId },
      at: signal.at,
      type: `task.${task.status}`,
      summary: sentenceFor(task, signal),
      detail: { from: before },
    });
  }
  return snapshot(task);
}

/** The section 7 report body. It remains words rather than a second task card,
 *  and it keeps naming the absent diff door instead of drawing a dead one. */
function completionReport(task: Task): string {
  const lines = [`${task.title} is complete.`];
  if (task.resultSummary) lines.push(task.resultSummary);
  if (task.relatedFiles?.length) lines.push(`files  ${task.relatedFiles.join(', ')}`);
  if (task.relatedCommit) lines.push(`commit  ${task.relatedCommit}`);
  if (task.relatedPullRequest) lines.push(`pull request  ${task.relatedPullRequest}`);
  lines.push('SIMUX draws no diff in this build, so there is no door to one here yet.');
  return lines.join('\n');
}

function failureReport(task: Task, reason: string): string {
  return `Task "${task.title}" failed.\n${reason}`;
}

/** Persist the two owed effects before raising the live hint. A task born on
 *  the tasks surface has no thread and therefore no settlement return leg. */
async function settleTaskThread(
  task: Task,
  event: TaskEvent,
  settlement: TaskSettlementEventSeed,
): Promise<void> {
  await recordTaskSettlement({
    event,
    ...settlement,
  });
  announceTaskWake({
    projectId: task.projectId,
    threadId: settlement.threadId,
    text: settlement.wakeText,
    settlementId: event.id,
  });
}

function sentenceFor(task: Task, signal: TaskSignal): string {
  switch (task.status) {
    case 'acknowledged': return `${task.title}: the lane echoed the task id.`;
    case 'running': return `${task.title}: the lane reported progress.`;
    case 'blocked': return `${task.title} is blocked: ${signal.kind === 'blocked' ? signal.detail : 'no reason was given'}`;
    case 'review': return `${task.title}: the lane said it is done and named no result, so it waits for a look.`;
    case 'completed': return `${task.title} is complete: ${task.resultSummary ?? ''}`;
    case 'failed': return `${task.title} failed: ${signal.kind === 'failed' ? signal.detail : 'no reason was given'}`;
    default: return `${task.title} is ${task.status}.`;
  }
}

/** The human stops waiting. Lawful from every live state and from none of
 *  the settled ones, so a completed task cannot be un-completed. */
export async function cancelTask(projectId: string, taskId: string, reason: string): Promise<Task | null> {
  return serialize(projectId, () => cancelNow(projectId, taskId, reason));
}

async function cancelNow(projectId: string, taskId: string, reason: string): Promise<Task | null> {
  const state = await loaded(projectId);
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return null;
  if (!lawfulMove(task.status, 'cancelled')) return snapshot(task);
  await move(state, task, 'cancelled', {
    type: 'cancelled',
    source: 'human',
    payload: { reason },
  });
  void publish({
    projectId,
    source: { kind: 'task', taskId },
    type: 'task.cancelled',
    summary: `${task.title} was cancelled: ${reason}`,
  });
  return snapshot(task);
}

/**
 * What a dispatched task is waiting for, in words, or null when it is not
 * waiting on anybody.
 *
 * TASKS.md section 4: "an unacknowledged task after a timeout says so on the
 * card: `sent 4m ago, nothing back`. It does not become `running` and it
 * does not become `failed` because neither is known." This is that sentence,
 * DERIVED from the delivery event's own time. No status changes, no timer
 * fires, and nothing here writes: a card that is on screen re-renders and
 * the sentence grows older with the task.
 */
export const ACK_PATIENCE_MS = 60_000;

export function waitingSentence(task: Task, events: TaskEvent[], now: number): string | null {
  if (task.status === 'dispatching') return 'Sending the packet now.';
  if (task.status !== 'dispatched') return null;
  const delivered = [...events].reverse().find((e) => {
    const decoded = normalizeStateEvent(e);
    return decoded?.type === 'dispatch_started' && decoded.phase === 'delivered';
  });
  const at = delivered ? Date.parse(delivered.at) : Number.NaN;
  if (!Number.isFinite(at)) return 'Sent, and nothing has come back.';
  const ms = Math.max(0, now - at);
  if (ms < ACK_PATIENCE_MS) return 'Sent, waiting for the lane to answer.';
  return `Sent ${humanAge(ms)} ago, nothing back.`;
}

/** A coarse age, in the words a person uses. Minutes are the smallest unit
 *  that matters here, and the patience bound is a minute. */
export function humanAge(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/** Drop every project's in memory index, for a test whose harness resets the
 *  world. Production never calls this: the index is loaded once and kept. */
export function resetTasksForTest(): void {
  byProject.clear();
  listeners.clear();
  inFlight.clear();
}
