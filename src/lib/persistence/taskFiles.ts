/* Tasks on disk: index.json, one append only event log per task, and the
 * settlement outbox.
 *
 * TASKS.md section 1 names the index and event family. The settlement outbox
 * sits beside them and uses the same atomic writer discipline. Every rule
 * below is chatFiles' discipline applied to the task tree rather than invented:
 *
 *  1. APPEND, NEVER REWRITE, for events. A task's history is one line per
 *     significant fact at the end of its own file. Nothing is ever edited
 *     in place, which is the plan's section 10.2 in one sentence.
 *  2. ATOMIC INDEX. index.json is built in a sibling temp file and renamed
 *     over the old one, so the file is only ever the complete old index or
 *     the complete new one.
 *  3. DEFENSIVE READ. A malformed line is skipped and counted, never fatal,
 *     and the count comes back with the read so a surface can say it once.
 *  4. UNKNOWN FIELDS CARRIED. A task record or index key this build does not
 *     know is written back exactly as read.
 *  5. A PARTIAL WRITE COSTS ONE EVENT. Only complete lines are read.
 *
 * WHERE THIS DIFFERS FROM chatFiles, and it is one line: THE INDEX IS NOT
 * DEBOUNCED. Chat debounces because a streaming thread touches its index on
 * every settle and the ordering it holds is a preference. A task index holds
 * the STATE MACHINE, a state is written a handful of times in a task's whole
 * life, and losing the write that says a task was dispatched would leave the
 * app offering to dispatch it again. The event is written first and the
 * index second, so a crash between them costs the index's copy of a fact the
 * event log still holds, never the fact.
 *
 * TWO HOMES, exactly as chatFiles: real files in the app, the same text in
 * localStorage in the browser harness, and that is the only reason
 * localStorage appears here.
 */

import { readTextFile, rename, writeTextFile } from '@tauri-apps/plugin-fs';
import { isTauri } from '../pty';
import {
  isTaskEventSource, isTaskEventType, isTaskStatus,
  type TaskDraft, type TaskEvent, type TaskSettlement,
} from '../../types/tasks';
import {
  batonDir, ensureDir, safeId, taskBatonFile, taskEventFile, taskEventsDir, taskIndexFile,
  taskSettlementsFile,
} from './projectFiles';
import { KeyedWriteChain } from './keyedWriteChain';

/** A task as written down, with the keys this build does not know kept.
 *  Built on `TaskDraft` rather than `Task`: this layer and the service move
 *  a record, everybody else gets a frozen snapshot of one. */
export type SavedTask = TaskDraft & { [key: string]: unknown };

export interface TaskIndexSnapshot {
  tasks: SavedTask[];
  /** Top level index keys this build does not know, written back verbatim. */
  carried: Record<string, unknown>;
}

export interface TaskEventRead {
  events: (TaskEvent & { [key: string]: unknown })[];
  /** Malformed complete lines this read skipped. Zero is the healthy answer. */
  skipped: number;
  /** True when the file ended mid line: an interrupted append, worth one
   *  event and never the history. */
  partialTail: boolean;
}

const INDEX_VERSION = 1;
const INDEX_KEYS = new Set(['version', 'tasks']);
const SETTLEMENT_VERSION = 1;

const LS_PREFIX = 'dmux.tasks';

function lsIndexKey(projectId: string): string {
  return `${LS_PREFIX}.${projectId}.index`;
}

function lsEventsKey(projectId: string, taskId: string): string {
  return `${LS_PREFIX}.${projectId}.events.${taskId}`;
}

function lsSettlementsKey(projectId: string): string {
  return `${LS_PREFIX}.${projectId}.settlements`;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

async function readHome(projectId: string, taskId: string | null): Promise<string | null> {
  if (!isTauri()) {
    try {
      return localStorage.getItem(taskId === null ? lsIndexKey(projectId) : lsEventsKey(projectId, taskId));
    } catch {
      return null;
    }
  }
  const path = taskId === null
    ? await taskIndexFile(projectId)
    : await taskEventFile(projectId, taskId);
  try {
    return await readTextFile(path);
  } catch {
    /* Missing is the ordinary first answer for a project with no tasks. A
     * read the platform refused also lands here and costs this read, never a
     * write: nothing in this file writes because a read failed. */
    return null;
  }
}

/* ---------- reading ---------- */

/** A task record must have its two ids, a title and a status this build
 *  knows; everything else is normalised or carried. A record without them is
 *  not a task, whatever else it holds, and a record whose STATUS is a word
 *  this build cannot place is refused rather than coerced: a task silently
 *  read back as `queued` would offer a second dispatch of work already out. */
export function readTaskRecord(v: unknown): SavedTask | null {
  if (!isPlainObject(v)) return null;
  const id = typeof v.id === 'string' ? v.id : '';
  const projectId = typeof v.projectId === 'string' ? v.projectId : '';
  if (!id || !projectId) return null;
  if (!isTaskStatus(v.status)) return null;
  return {
    ...v,
    id,
    projectId,
    title: typeof v.title === 'string' ? v.title : '',
    instructions: typeof v.instructions === 'string' ? v.instructions : '',
    status: v.status,
    createdAt: typeof v.createdAt === 'string' ? v.createdAt : new Date(0).toISOString(),
    updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : new Date(0).toISOString(),
  } as SavedTask;
}

/** Read a project's task index, defensively. A mangled record costs that
 *  record, a mangled file costs the index, and neither throws. */
export async function readIndex(projectId: string): Promise<TaskIndexSnapshot> {
  const text = await readHome(safeId(projectId), null);
  if (!text) return { tasks: [], carried: {} };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { tasks: [], carried: {} };
  }
  if (!isPlainObject(raw)) return { tasks: [], carried: {} };
  const carried: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) if (!INDEX_KEYS.has(k)) carried[k] = v;
  const tasks = Array.isArray(raw.tasks)
    ? raw.tasks.map(readTaskRecord).filter((t): t is SavedTask => t !== null)
    : [];
  return { tasks, carried };
}

/**
 * Is this row an event for THIS task, whole?
 *
 * WHAT ROUND 19 CHECKED, AND IT WAS TWO FIELDS OUT OF SEVEN: a string `id`
 * and a string `type`. So a file could hold `{ id: 'x', type: 'completed' }`
 * with no task, no project, no instant and no source, and `earnedStatus`
 * would walk it to a settled state; a file whose events explicitly named
 * ANOTHER task was accepted the same way. Both were reproduced before this
 * was written. The index is a cache and the log is the record, so a row the
 * log cannot vouch for must not be able to earn a word.
 *
 * THE ADDRESS IS CHECKED AGAINST THE CALLER'S, not against itself. A history
 * is read for one project and one task; a row naming another is not that
 * history, whatever it says about itself.
 *
 * AND THE TYPE HAS TO BE ONE OF THE FIFTEEN, on `readTaskRecord`'s own
 * precedent: a STATUS word this build cannot place is refused there rather
 * than coerced, and an event type this build cannot place is the same fact
 * about the same file. A refusal counts as skipped, which quarantines the
 * task rather than letting it earn a status out of a history half of which
 * this build could not read.
 */
function isEventFor(v: unknown, projectId: string, taskId: string): boolean {
  if (!isPlainObject(v)) return false;
  if (typeof v.id !== 'string' || v.id === '') return false;
  if (v.taskId !== taskId || v.projectId !== projectId) return false;
  if (typeof v.at !== 'string' || v.at === '') return false;
  if (!isTaskEventType(v.type)) return false;
  if (!isTaskEventSource(v.source)) return false;
  return isPlainObject(v.payload);
}

/** One task's whole history, complete lines only, oldest first. */
export async function readEvents(projectId: string, taskId: string): Promise<TaskEventRead> {
  const text = await readHome(safeId(projectId), safeId(taskId));
  if (!text) return { events: [], skipped: 0, partialTail: false };
  const partialTail = text.length > 0 && !text.endsWith('\n');
  const lines = text.split('\n');
  /* The split leaves one empty tail after a terminated file, or the partial
   * line after an interrupted one. Neither is an event to parse. */
  lines.pop();
  let skipped = 0;
  const events: TaskEventRead['events'] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      skipped += 1;
      continue;
    }
    if (!isEventFor(raw, projectId, taskId)) {
      skipped += 1;
      continue;
    }
    events.push(raw as TaskEventRead['events'][number]);
  }
  return { events, skipped, partialTail };
}

/** A settlement row is actionable only when every identity, state and message
 *  it needs is whole. A malformed row costs itself and never the other rows. */
export function readTaskSettlementRecord(v: unknown): TaskSettlement | null {
  if (!isPlainObject(v)) return null;
  if (typeof v.id !== 'string' || v.id === '') return null;
  if (typeof v.taskId !== 'string' || v.taskId === '') return null;
  if (typeof v.projectId !== 'string' || v.projectId === '') return null;
  if (typeof v.threadId !== 'string' || v.threadId === '') return null;
  if (typeof v.settledAt !== 'string' || v.settledAt === '') return null;
  if (v.settlement !== 'completed' && v.settlement !== 'failed') return null;
  if (typeof v.reportMessageId !== 'string' || v.reportMessageId === '') return null;
  if (typeof v.reportText !== 'string' || v.reportText === '') return null;
  if (typeof v.wakeMessageId !== 'string' || v.wakeMessageId === '') return null;
  if (typeof v.wakeText !== 'string' || v.wakeText === '') return null;
  if (!isPlainObject(v.report)
    || (v.report.kind !== 'owed'
      && !(v.report.kind === 'delivered' && typeof v.report.at === 'string'))) return null;
  if (!isPlainObject(v.wake)) return null;
  if (v.wake.kind !== 'unclaimed'
    && !(v.wake.kind === 'claimed'
      && typeof v.wake.by === 'string' && typeof v.wake.at === 'string')
    && !(v.wake.kind === 'done'
      && typeof v.wake.by === 'string' && typeof v.wake.at === 'string')) return null;
  return v as unknown as TaskSettlement;
}

async function readSettlementsHome(projectId: string): Promise<TaskSettlement[]> {
  let text: string | null = null;
  if (!isTauri()) {
    try {
      text = localStorage.getItem(lsSettlementsKey(safeId(projectId)));
    } catch {
      return [];
    }
  } else {
    try {
      text = await readTextFile(await taskSettlementsFile(projectId));
    } catch {
      return [];
    }
  }
  if (!text) return [];
  try {
    const raw = JSON.parse(text) as unknown;
    if (!isPlainObject(raw) || !Array.isArray(raw.settlements)) return [];
    return raw.settlements
      .map(readTaskSettlementRecord)
      .filter((row): row is TaskSettlement => row !== null);
  } catch {
    return [];
  }
}

/* ---------- writing ---------- */

/** One chain per file, so one task history cannot stall another resource. */
const writing = new KeyedWriteChain<string>();

function indexResource(projectId: string): string {
  return `index/${safeId(projectId)}`;
}

function eventResource(projectId: string, taskId: string): string {
  return `event/${safeId(projectId)}/${safeId(taskId)}`;
}

function settlementResource(projectId: string): string {
  return `settlements/${safeId(projectId)}`;
}

async function writeSettlementsHome(
  projectId: string,
  settlements: TaskSettlement[],
): Promise<void> {
  const text = `${JSON.stringify({ version: SETTLEMENT_VERSION, settlements }, null, 2)}\n`;
  if (!isTauri()) {
    localStorage.setItem(lsSettlementsKey(safeId(projectId)), text);
    return;
  }
  const file = await taskSettlementsFile(projectId);
  const dir = file.slice(0, file.lastIndexOf('/'));
  await ensureDir(dir);
  const tmp = `${file}.tmp`;
  await writeTextFile(tmp, text);
  await rename(tmp, file);
}

/** Read after every earlier settlement mutation for this project. */
export async function readTaskSettlements(projectId: string): Promise<TaskSettlement[]> {
  return writing.run(settlementResource(projectId), () => readSettlementsHome(projectId));
}

/** Read, change and atomically publish one project's outbox on one keyed
 *  chain. Returning the same array means the observation was a no-op. */
export async function updateTaskSettlements(
  projectId: string,
  update: (current: TaskSettlement[]) => TaskSettlement[],
): Promise<TaskSettlement[]> {
  return writing.run(settlementResource(projectId), async () => {
    const current = await readSettlementsHome(projectId);
    const next = update(current);
    if (next !== current) await writeSettlementsHome(projectId, next);
    return next;
  });
}

/** Append one event: one line, never a rewrite. */
export async function appendEvent(event: TaskEvent): Promise<void> {
  const line = `${JSON.stringify(event)}\n`;
  await writing.run(eventResource(event.projectId, event.taskId), async () => {
    if (!isTauri()) {
      const key = lsEventsKey(safeId(event.projectId), safeId(event.taskId));
      localStorage.setItem(key, `${localStorage.getItem(key) ?? ''}${line}`);
      return;
    }
    await ensureDir(await taskEventsDir(event.projectId));
    await writeTextFile(await taskEventFile(event.projectId, event.taskId), line, { append: true });
  });
}

/** Write the index, now, atomically. No debounce: see the header. */
export async function writeIndex(projectId: string, snapshot: TaskIndexSnapshot): Promise<void> {
  const body = {
    /* Carried keys first, so a key this build later learns to write wins
     * over the copy it used to carry blindly. persist.toEstate's own order. */
    ...snapshot.carried,
    version: INDEX_VERSION,
    tasks: snapshot.tasks,
  };
  const text = `${JSON.stringify(body, null, 2)}\n`;
  await writing.run(indexResource(projectId), async () => {
    if (!isTauri()) {
      localStorage.setItem(lsIndexKey(safeId(projectId)), text);
      return;
    }
    const file = await taskIndexFile(projectId);
    const dir = file.slice(0, file.lastIndexOf('/'));
    await ensureDir(dir);
    const tmp = `${file}.tmp`;
    await writeTextFile(tmp, text);
    await rename(tmp, file);
  });
}

/** Wait for every task write already handed over. The shutdown half, and
 *  cheap when nothing is in flight. */
export async function flushTaskFiles(): Promise<void> {
  await writing.flush();
}

/**
 * Write one packet to a file a person can open, and say only that.
 *
 * THE CONTROL THAT CALLS THIS IS NOT A HAND OFF and this function's answer is
 * the reason: it returns the absolute path it wrote and nothing else. A file
 * is a file. Nothing was dispatched, nobody was told, and the task's status
 * does not move, because none of those things happened. The surface says so
 * in those words.
 *
 * THE BROWSER HARNESS REFUSES rather than putting the text in localStorage.
 * Everywhere else in this layer localStorage is an honest stand in for a file
 * DMUX itself reads back. This file exists to be OPENED BY A PERSON, and a
 * localStorage key is not a file, so pretending would be the exact class of
 * claim this control is written against.
 */
export async function fileToBaton(
  projectId: string,
  taskId: string,
  text: string,
): Promise<{ kind: 'wrote'; path: string } | { kind: 'refused'; detail: string }> {
  if (!isTauri()) {
    return { kind: 'refused', detail: 'There is no filesystem in the browser harness, so nothing was written.' };
  }
  try {
    const file = await taskBatonFile(projectId, taskId);
    await ensureDir(await batonDir(projectId));
    await writeTextFile(file, text.endsWith('\n') ? text : `${text}\n`);
    return { kind: 'wrote', path: file };
  } catch (err) {
    return { kind: 'refused', detail: err instanceof Error ? err.message : String(err) };
  }
}
