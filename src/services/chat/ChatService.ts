/* The chat domain owner: threads, messages, windows, and the run registry.
 *
 * CHAT_WIRING step B7, the plan's section 30: services own domain state and
 * STORES ARE PROJECTIONS. useChatStore holds presentation only; everything
 * durable goes through here, and everything here goes through
 * lib/persistence/chatFiles, which owns the on disk discipline.
 *
 * WHAT THIS FILE DECIDES:
 *  - identity: thread and message ids are minted here, 'thr_' and 'msg_'
 *    plus a monotonic ulid, so a jsonl tail sorts by id alone;
 *  - the index order: most recently updated first, maintained on write;
 *  - the title: a thread has none until the first user message names it,
 *    exactly as CHAT_DATA section 1 writes the field;
 *  - the run registry: ONE run across every composer (RUNLAWS), acquired
 *    atomically with an opaque token, cancel one call from anywhere, and
 *    the stream loop (PR C) owns what a cancelled run leaves behind, the
 *    partial message marked stopped.
 *
 * WHAT THIS FILE REFUSES: appending to a thread it has no row for. A message
 * invented onto a missing thread would be a file the index cannot explain.
 */

import {
  appendMessage as appendLine,
  appendLoopProof as appendLoopLine,
  flushChatFiles,
  flushChatProject,
  readIndexRead,
  readThread,
  scheduleIndexWrite,
  type ChatIndexSnapshot,
  type SavedThread,
  type ThreadWindow,
} from '../../lib/persistence/chatFiles';
import { isNewerThreadRow, isThreadTombstone } from '../../lib/persistence/chatIndexMerge';
import type { ChatArtifact, ChatLoopProof, ChatMessage, ChatThread } from '../../types/chat';
import {
  normalizeProviderBinding, withProviderRunRef, type ProviderBindingInput,
} from '../../types/providers';
import {
  decodeChatArtifact, decodeChatArtifacts, recordMessageArtifacts,
} from '../../lib/chatArtifacts';

/* ---------- identity ---------- */

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

let lastTime = 0;
let lastRandom: number[] = [];

/**
 * A ulid: 48 bits of time, 80 of randomness, Crockford base32, MONOTONIC
 * within this process: a second id in the same millisecond increments the
 * random half, so ids mint in sortable order even inside one burst. That
 * property is load bearing: CHAT_DATA section 1 says a jsonl tail sorts.
 */
export function ulid(now = Date.now()): string {
  let time = now;
  if (time === lastTime) {
    // Increment the previous random block by one, carrying.
    for (let i = lastRandom.length - 1; i >= 0; i -= 1) {
      lastRandom[i] += 1;
      if (lastRandom[i] < 32) break;
      lastRandom[i] = 0;
    }
  } else {
    lastTime = time;
    lastRandom = Array.from({ length: 16 }, () => Math.floor(Math.random() * 32));
  }
  let out = '';
  for (let i = 9; i >= 0; i -= 1) {
    out = CROCKFORD[time % 32] + out;
    time = Math.floor(time / 32);
  }
  return out + lastRandom.map((v) => CROCKFORD[v]).join('');
}

/* ---------- in memory index, one per project ----------
 *
 * The cache holds the in flight hydration promise, not the resolved value,
 * because hydration must be single flight per project. The first caller for
 * a cold project installs its promise SYNCHRONOUSLY, before the readIndex
 * await ever yields, so a sibling that arrives mid read joins the same
 * flight and both receive the SAME ProjectChat object. When the cache held
 * only the resolved state, two concurrent first mutations each read their
 * own copy off disk, each set the map in turn, and the later write dropped
 * the thread the earlier one had just added. One shared flight makes that
 * impossible: there is only ever one state, so every mutation lands on it.
 */

interface ProjectChat {
  threads: SavedThread[];
  carried: Record<string, unknown>;
}

const byProject = new Map<string, Promise<ProjectChat>>();

/**
 * ONE STATE OBJECT PER PROJECT, FOR THE LIFE OF THE WEBVIEW.
 *
 * Hydration used to build a fresh state per flight, and a flight off a refused
 * read was dropped so the next caller would ask the disk again. The state that
 * dropped flight had already handed out lived on as an orphan: a thread
 * created against it existed only there and in the pending index supplier, and
 * the next mutation's fresh hydration replaced that supplier with one that had
 * never seen the thread, so the thread left the disk and this webview alike
 * with nothing said (measured, third review, finding 2). One permanent state
 * object per project closes the whole family: every hydration FOLDS the file
 * into the same object every mutation holds, so there is no orphan to strand
 * and every scheduled supplier sees every row.
 */
const states = new Map<string, ProjectChat>();

function stateFor(projectId: string): ProjectChat {
  const have = states.get(projectId);
  if (have) return have;
  const fresh: ProjectChat = { threads: [], carried: {} };
  states.set(projectId, fresh);
  return fresh;
}

const handovers = new Map<string, Promise<unknown>>();

/**
 * ONE THREAD'S DURABLE WORK, IN THE ORDER IT WAS ASKED FOR.
 *
 * Every mutation now reads the index before it changes a row, which is an await
 * where there used to be none, and two appends racing across it could reach the
 * thread file in the other order. So the work is queued per thread: a job
 * starts only when the one asked for before it has settled. A handover uses the
 * same queue on the thread it hands over, which is why it was written first.
 */
function serializeThread<T>(projectId: string, threadId: string, job: () => Promise<T>): Promise<T> {
  const key = `${projectId}\u0000${threadId}`;
  const queue = handovers.get(key) ?? Promise.resolve();
  const run = queue.then(job, job);
  const settled = run.then(() => undefined, () => undefined);
  handovers.set(key, settled);
  void settled.then(() => { if (handovers.get(key) === settled) handovers.delete(key); });
  return run;
}

/**
 * The project's in memory state, hydrated once. This is deliberately NOT an
 * async function: its whole body runs synchronously, so the in flight
 * promise is in the map before the first await can yield to a sibling. A
 * caller that arrives while the read is still open finds that promise and
 * awaits the same hydration rather than opening a second read of its own.
 */
function loaded(projectId: string): Promise<ProjectChat> {
  const have = byProject.get(projectId);
  if (have) return have;
  const state = stateFor(projectId);
  const flight = readIndexRead(projectId).then((read) => {
    /* A HYDRATION OFF A REFUSED READ IS NOT KEPT. It reads as a project with no
     * threads, which is the same answer a project that has never chatted gives,
     * and holding that answer would leave this webview unable to name anything
     * for the rest of the session. It is used once and dropped, so the next
     * caller asks the disk again. What it hands out is the project's one
     * permanent state, so a row created against it stands in the state the
     * healed hydration folds the file into, never in an orphan. */
    if (read.kind === 'refused' && byProject.get(projectId) === flight) byProject.delete(projectId);
    /* The fold keeps most recently updated first, whatever order the file
     * held: the popover reads this list top down and the top is "where was I".
     * A tombstone is a row about a thread that is gone, so it is not one of
     * the threads. */
    if (read.kind === 'index') foldIndexIn(state, read.snapshot);
    return state;
  });
  byProject.set(projectId, flight);
  /* A hydration that rejects must not poison the project forever: drop it so
   * the next caller reads again. Drop it only while it is still the entry we
   * installed, never a newer flight that has since replaced it, so a project
   * disposed and loaded afresh is never evicted by an older read's late
   * failure. */
  void flight.catch(() => {
    if (byProject.get(projectId) === flight) byProject.delete(projectId);
  });
  return flight;
}

/**
 * THE INDEX WILL BE WRITTEN SHORTLY, WITH THIS WINDOW'S ROWS IN IT.
 *
 * What goes to disk is not this list: `chatFiles` reads the file again inside
 * the write and puts down the UNION of the two, per row, newest revision wins.
 * That is the difference between telling the file what this webview holds and
 * telling it what this webview holds INSTEAD of everything else, which is what
 * deleted the thread the other window had just made.
 */
function schedule(projectId: string, state: ProjectChat): void {
  scheduleIndexWrite(projectId, () => ({ threads: state.threads, carried: state.carried }));
}

/* ---------- the domain acts ---------- */

export async function listThreads(projectId: string): Promise<ChatThread[]> {
  return (await loaded(projectId)).threads;
}

/** The two durable pin kinds the detached workspace projects into THREADS.
 * They live on the thread rows rather than in the estate or in a second
 * presentation store: row revisions already make those records safe when the
 * main and detached webviews write the same chat index at once. */
export interface ChatPins {
  threadIds: string[];
  artifacts: ChatArtifact[];
}

const THREAD_PIN = 'pinned';
const ARTIFACT_PINS = 'pinnedArtifacts';

function pinnedArtifacts(thread: SavedThread): ChatArtifact[] {
  return decodeChatArtifacts(thread[ARTIFACT_PINS]);
}

/** A pin is drawn before its write settles, but a refused write owns no cache
 * revision. Remember only the field this act changes and the revision it
 * advances. Restoring those two facts in place preserves the permanent state
 * object and also repairs the pending snapshot supplier, which closes both
 * ways the refused pin used to survive a refresh. */
async function persistPinChange(
  projectId: string,
  state: ProjectChat,
  thread: SavedThread,
  field: typeof THREAD_PIN | typeof ARTIFACT_PINS,
  change: () => void,
): Promise<void> {
  const hadField = Object.prototype.hasOwnProperty.call(thread, field);
  const beforeField = thread[field];
  const hadRevision = Object.prototype.hasOwnProperty.call(thread, 'rev');
  const beforeRevision = thread.rev;

  change();
  revised(thread);
  schedule(projectId, state);
  try {
    await flushChatProject(projectId);
  } catch (error) {
    if (hadField) thread[field] = beforeField;
    else delete thread[field];
    if (hadRevision) thread.rev = beforeRevision;
    else delete thread.rev;
    /* A refused index write remains pending for a bounded retry. Replace its
     * supplier after the rollback so that retry can carry unrelated changes,
     * but can never put the refused pin back. */
    schedule(projectId, state);
    throw error;
  }
}

export async function readChatPins(projectId: string): Promise<ChatPins> {
  const state = await current(projectId);
  return {
    threadIds: state.threads
      .filter((thread) => thread[THREAD_PIN] === true)
      .map((thread) => thread.id),
    artifacts: state.threads.flatMap(pinnedArtifacts),
  };
}

/** Pinning is a thread mutation even when the thing pinned is a document the
 * thread delivered. Bumping that row's revision means the existing chat index
 * merge settles two-window pin changes by the same rule as rename and archive.
 * The explicit flush closes the pin gesture before a reload can begin. */
export async function setThreadPinned(
  projectId: string,
  threadId: string,
  pinned: boolean,
): Promise<void> {
  return serializeThread(projectId, threadId, async () => {
    const state = await current(projectId);
    const thread = state.threads.find((row) => row.id === threadId);
    if (!thread) {
      throw new Error(`no thread ${threadId} in project ${projectId}, and SIMUX will not invent one`);
    }
    await persistPinChange(projectId, state, thread, THREAD_PIN, () => {
      if (pinned) thread[THREAD_PIN] = true;
      else delete thread[THREAD_PIN];
    });
  });
}

export async function setArtifactPinned(
  projectId: string,
  artifact: ChatArtifact,
  pinned: boolean,
): Promise<void> {
  const record = decodeChatArtifact(artifact);
  if (record === null) throw new Error('SIMUX cannot pin an artifact without one valid source.');
  return serializeThread(projectId, record.threadId, async () => {
    const state = await current(projectId);
    const thread = state.threads.find((row) => row.id === record.threadId);
    if (!thread) {
      throw new Error(`no thread ${record.threadId} in project ${projectId}, and SIMUX will not invent one`);
    }
    await persistPinChange(projectId, state, thread, ARTIFACT_PINS, () => {
      const without = pinnedArtifacts(thread).filter((row) => row.id !== record.id);
      const next = pinned ? [...without, record] : without;
      if (next.length > 0) thread[ARTIFACT_PINS] = next;
      else delete thread[ARTIFACT_PINS];
    });
  });
}



export async function refreshThreads(projectId: string): Promise<ChatThread[]> {
  const state = await loaded(projectId);
  await takeTheFile(projectId, state);
  return state.threads;
}

async function takeTheFile(projectId: string, state: ProjectChat): Promise<void> {
  const read = await readIndexRead(projectId);
  /* A REFUSED READ TAKES NOTHING AND LOSES NOTHING. There is no file to merge,
   * and this webview's rows stand exactly as they were. */
  if (read.kind !== 'index') return;
  foldIndexIn(state, read.snapshot);
}

/** The fold itself, shared by hydration and every refresh: the file's rows are
 *  taken into the one state object per row, newer wins, and a carried key the
 *  state does not hold yet is taken too. */
function foldIndexIn(state: ProjectChat, snapshot: ChatIndexSnapshot): void {
  state.carried = { ...snapshot.carried, ...state.carried };
  let moved = false;
  for (const row of snapshot.threads) {
    const at = state.threads.findIndex((candidate) => candidate.id === row.id);
    const held = at < 0 ? null : state.threads[at];
    if (!held) {
      if (isThreadTombstone(row)) continue;
      state.threads.push(row);
      moved = true;
      continue;
    }
    if (!isNewerThreadRow(row, held)) continue;
    if (isThreadTombstone(row)) {
      state.threads.splice(at, 1);
      moved = true;
      continue;
    }
    for (const key of Object.keys(held)) {
      if (!(key in row)) delete (held as Record<string, unknown>)[key];
    }
    Object.assign(held, row);
    moved = true;
  }
  if (moved) state.threads.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

/**
 * THE PROJECT'S STATE WITH THE FILE ALREADY TAKEN INTO IT.
 *
 * Every mutation starts here rather than at `loaded`, because a mutation is a
 * read, a change and a write, and reading a cache another window has moved on
 * from is how one window's change came to be written over the other's. The
 * index write merges again on its own chain; this is the half that makes THIS
 * window's row the later one honestly, by changing the row the file holds
 * rather than the row it remembers.
 */
async function current(projectId: string): Promise<ProjectChat> {
  const state = await loaded(projectId);
  await takeTheFile(projectId, state);
  return state;
}

/**
 * THIS ROW CHANGED, SO ITS REVISION MOVES. Every mutation calls this, which is
 * what makes the merge able to see the change at all.
 *
 * IT COUNTS PAST WHAT IT READ, IT DOES NOT JUST STAMP THE CLOCK. The revision
 * is the millisecond clock or one more than the revision already on the row,
 * whichever is greater, so a change made after reading another window's change
 * always sorts after it. A stamp alone could not promise that: two webviews are
 * two processes, and a ulid minted in the same millisecond in each carries a
 * different random half, so the later act sorted first about half the time and
 * a restore he had just pressed was undone by the archive it replaced. Fixed
 * width, so the string order the merge uses is the number order.
 */
function revised(thread: SavedThread): void {
  const was = Number.parseInt(typeof thread.rev === 'string' ? thread.rev : '', 10);
  const next = Math.max(Date.now(), Number.isFinite(was) ? was + 1 : 0);
  thread.rev = String(next).padStart(15, '0');
}



export async function createThread(projectId: string, binding: ProviderBindingInput): Promise<ChatThread> {
  const state = await loaded(projectId);
  const now = new Date().toISOString();
  const thread: SavedThread = {
    id: `thr_${ulid()}`,
    projectId,
    providerBinding: normalizeProviderBinding(binding),
    createdAt: now,
    updatedAt: now,
  };
  revised(thread);
  state.threads.unshift(thread);
  schedule(projectId, state);
  return thread;
}

/**
 * EVERY PENDING INDEX WRITE ON DISK NOW, because another webview is about to be
 * asked to name something this one created.
 *
 * The index write is debounced by two seconds, which is right for a field that
 * changes as he types and wrong for the one moment two windows have to agree:
 * the other webview reads the FILE, so a thread that exists only in this
 * window's memory is a thread it cannot name, and his next message would wait on
 * a queue with nothing able to release it. Whoever announces a thread over the
 * chat window bridge calls this first, so the announcement is never ahead of the
 * fact it announces. The debounce is untouched for everything else.
 */
export async function settleThreadIndex(): Promise<void> {
  await flushChatFiles();
}



function titleFrom(message: ChatMessage): string | null {
  if (message.role !== 'user') return null;
  const text = message.content.find((b) => b.kind === 'text');
  if (!text || text.kind !== 'text') return null;
  const line = text.text.trim().split('\n')[0]?.trim() ?? '';
  if (!line) return null;
  return line;
}

/**
 * Append one SETTLED message: the append only law's front door. Streaming
 * text never reaches here; the run loop calls this once, when a turn
 * settles, complete or stopped.
 */
export async function appendMessage(message: ChatMessage): Promise<void> {
  return serializeThread(message.projectId, message.threadId, () => appendMessageNow(message));
}

export async function appendLoopProof(
  projectId: string,
  threadId: string,
  proof: ChatLoopProof,
): Promise<void> {
  return serializeThread(projectId, threadId, async () => {
    const state = await loaded(projectId);
    if (!state.threads.some((thread) => thread.id === threadId)) {
      throw new Error(`no thread ${threadId} in project ${projectId}, and SIMUX will not invent one`);
    }
    await appendLoopLine(projectId, threadId, proof);
  });
}

async function appendMessageNow(message: ChatMessage): Promise<void> {
  const state = await current(message.projectId);
  const thread = state.threads.find((t) => t.id === message.threadId);
  if (!thread) {
    throw new Error(`no thread ${message.threadId} in project ${message.projectId}, and SIMUX will not invent one`);
  }
  await persistMessageNow(state, thread, message);
}

/** The no-await tail of a serialized append. A run commit claims immediately
 * before entering this tail, after every hydration and older thread write. */
async function persistMessageNow(
  state: ProjectChat,
  thread: SavedThread,
  message: ChatMessage,
): Promise<void> {
  const persisted = recordMessageArtifacts(withProviderRunRef(message), () => `art_${ulid()}`);
  await appendLine(message.projectId, message.threadId, persisted);
  thread.updatedAt = message.createdAt;
  /* THE NAME HE TYPED IS A NAME. `current` has just taken the file, so a title
   * the other window wrote is on this row already and the auto title does not
   * fire over it. */
  if (!thread.title) {
    const title = titleFrom(message);
    if (title) thread.title = title;
  }
  revised(thread);
  /* Most recently touched to the front, so the index order IS the popover
   * order and nothing downstream re-sorts. */
  const at = state.threads.indexOf(thread);
  if (at > 0) {
    state.threads.splice(at, 1);
    state.threads.unshift(thread);
  }
  schedule(message.projectId, state);
}

/**
 * Replace a thread's provider binding. The switch mechanics around it,
 * the system line for an account move, no history replay, run ids left
 * alone, live in stream.ts per CHAT_PROVIDERS section 2; this is only the
 * durable half. Added in PR C and named in its commit: the provider layer
 * needs one domain door the B manifest did not foresee.
 */
export async function updateThreadBinding(
  projectId: string,
  threadId: string,
  binding: ProviderBindingInput,
): Promise<void> {
  const state = await current(projectId);
  const thread = state.threads.find((t) => t.id === threadId);
  if (!thread) {
    throw new Error(`no thread ${threadId} in project ${projectId}, and SIMUX will not invent one`);
  }
  thread.providerBinding = normalizeProviderBinding(binding);
  revised(thread);
  schedule(projectId, state);
}

/**
 * Archive or restore a thread: reversible, per thread, and never a delete
 * (CHAT_SPEC section 4; deleting is not offered in v1). Added in PR D and
 * named in its commit: the thread list needs one domain door the B manifest
 * did not foresee, the same way PR C added updateThreadBinding.
 */
export async function setThreadArchived(
  projectId: string,
  threadId: string,
  archived: boolean,
): Promise<void> {
  const state = await current(projectId);
  const thread = state.threads.find((t) => t.id === threadId);
  if (!thread) {
    throw new Error(`no thread ${threadId} in project ${projectId}, and SIMUX will not invent one`);
  }
  if (archived) thread.archivedAt = new Date().toISOString();
  else delete thread.archivedAt;
  revised(thread);
  schedule(projectId, state);
}



export async function setThreadTitle(
  projectId: string,
  threadId: string,
  title: string,
): Promise<void> {
  const name = title.trim();
  if (!name) return;
  const state = await current(projectId);
  const thread = state.threads.find((t) => t.id === threadId);
  if (!thread) {
    throw new Error(`no thread ${threadId} in project ${projectId}, and SIMUX will not invent one`);
  }
  thread.title = name;
  revised(thread);
  schedule(projectId, state);
}

export function batonTakeoverSentence(path: string): string {
  return `Read the baton at ${path} and take over this project from it.`;
}

export interface BatonThreadStart {
  thread: ChatThread;
  firstMessage: ChatMessage;
}

/** Start a clean provider session from a baton. The new thread contains no
 * provider run id, so SeatAdapter has nothing to resume and turn one starts
 * a fresh Claude Code session. */
export async function startThreadFromBaton(
  projectId: string,
  oldThreadId: string,
  batonPath: string,
): Promise<BatonThreadStart> {
  if (batonPath !== batonPath.trim()
    || !batonPath.startsWith('/')
    || /[\u0000-\u001f\u007f]/.test(batonPath)) {
    throw new Error('the baton path must be one absolute path without control characters');
  }
  return serializeThread(projectId, oldThreadId, () => (
    startThreadFromBatonNow(projectId, oldThreadId, batonPath)
  ));
}

async function startThreadFromBatonNow(
  projectId: string,
  oldThreadId: string,
  batonPath: string,
): Promise<BatonThreadStart> {
  const state = await current(projectId);
  const old = state.threads.find((thread) => thread.id === oldThreadId);
  if (!old) {
    throw new Error(`no thread ${oldThreadId} in project ${projectId}, and SIMUX will not invent a handover`);
  }
  if (old.handedOverToThreadId) {
    throw new Error(`thread ${oldThreadId} was already handed over to ${old.handedOverToThreadId}`);
  }

  const thread = await createThread(projectId, { ...old.providerBinding }) as SavedThread;
  const at = new Date().toISOString();
  thread.handedOverFromThreadId = old.id;
  thread.handedOverAt = at;
  thread.handoverBatonPath = batonPath;
  revised(thread);
  const firstMessageId = mintMessageId();
  const firstMessage: ChatMessage = {
    id: firstMessageId,
    threadId: thread.id,
    projectId,
    role: 'user',
    content: [{ kind: 'text', text: batonTakeoverSentence(batonPath) }],
    createdAt: at,
    artifacts: [{
      id: `art_${ulid()}`,
      kind: 'baton',
      title: 'Handover baton',
      source: { kind: 'file', path: batonPath, host: 'mac' },
      threadId: thread.id,
      messageId: firstMessageId,
      createdAt: at,
    }],
  };
  await appendMessage(firstMessage);

  old.handedOverToThreadId = thread.id;
  old.handedOverAt = at;
  old.handoverBatonPath = batonPath;
  revised(old);
  schedule(projectId, state);
  await flushChatFiles();
  return { thread, firstMessage };
}

export async function loadWindow(
  projectId: string,
  threadId: string,
  opts: { limit?: number } = {},
): Promise<ThreadWindow> {
  return readThread(projectId, threadId, opts);
}

export const THREAD_ARTIFACT_PAGE_SIZE = 50;
const THREAD_ARTIFACT_PAGE_MAX = 100;

export type ThreadArtifactPage =
  | { kind: 'ready'; artifacts: ChatArtifact[]; nextCursor: string | null }
  | { kind: 'refused'; detail: string };

/**
 * Read confirmed artifacts from the whole append only thread, newest turn
 * first. Artifacts inside one turn keep their recorded block order. Pages are
 * artifact rows, not message windows: the default is 50, the maximum is 100,
 * and `cursor` is the last artifact id returned by the prior page.
 */
export async function listThreadArtifacts(
  projectId: string,
  threadId: string,
  opts: { cursor?: string; limit?: number } = {},
): Promise<ThreadArtifactPage> {
  const state = await current(projectId);
  if (!state.threads.some((thread) => thread.id === threadId)) {
    return { kind: 'ready', artifacts: [], nextCursor: null };
  }
  const windowRead = await readThread(projectId, threadId);
  if (windowRead.kind === 'refused') return windowRead;
  const all = [...windowRead.messages].reverse().flatMap((message) => (
    decodeChatArtifacts(message.artifacts).filter((artifact) => (
      artifact.threadId === threadId && artifact.messageId === message.id
    ))
  ));
  const cursorAt = opts.cursor === undefined
    ? -1
    : all.findIndex((artifact) => artifact.id === opts.cursor);
  if (opts.cursor !== undefined && cursorAt < 0) {
    return {
      kind: 'refused',
      detail: 'This artifact page could not continue because its cursor is no longer in the thread.',
    };
  }
  const asked = typeof opts.limit === 'number' && Number.isFinite(opts.limit)
    ? Math.floor(opts.limit)
    : THREAD_ARTIFACT_PAGE_SIZE;
  const limit = Math.max(1, Math.min(THREAD_ARTIFACT_PAGE_MAX, asked));
  const start = cursorAt + 1;
  const artifacts = all.slice(start, start + limit);
  const nextCursor = start + artifacts.length < all.length
    ? artifacts[artifacts.length - 1]?.id ?? null
    : null;
  return { kind: 'ready', artifacts, nextCursor };
}

export function mintMessageId(): string {
  return `msg_${ulid()}`;
}

/* ---------- the run registry (RUNLAWS, r18 P1 two) ----------
 *
 * THE LAW IS GLOBAL SINGLE FLIGHT, which is what the presentation store has
 * claimed all along ("the one run that can be in flight"). The old registry
 * was per thread while the store's run and live slots were global, so run
 * A's finally could clear run B's stream, the freed composer could start
 * run C, and B's blind endRun deleted C's controller. The cure is minted
 * here: at most ONE live acquisition across every composer, each
 * acquisition carrying an opaque token, and every release comparing the
 * token before it touches anything. Acquisition is synchronous, so a
 * caller who acquires BEFORE its first awaited send work cannot race a
 * sibling into a second stream.
 */

/** One acquisition's identity. The comparison is OBJECT identity, so a
 *  stale or forged token can never match; the threadId rides along for the
 *  presentation slot and for STOP's addressing. */
export interface RunToken {
  readonly threadId: string;
  readonly generation?: number;
}

/** What an acquisition hands the stream loop: its token and the abort
 *  signal STOP fires. */
export interface RunHandle { token: RunToken; signal: AbortSignal }

export type RunCommitOutcome = 'settled' | 'stopped';
type RunPhase =
  | { kind: 'running' }
  | { kind: 'stopping' }
  | { kind: 'committing'; outcome: RunCommitOutcome }
  | { kind: 'committed'; outcome: RunCommitOutcome };

let nextRunGeneration = 1;
let liveRun: {
  token: RunToken;
  controller: AbortController;
  phase: RunPhase;
} | null = null;

/**
 * Acquire THE run slot, or be refused. A refusal is null and aborts
 * nothing: a send gesture may never cancel somebody else's run, that is
 * STOP's job and STOP is its own key. Callers acquire before their first
 * awaited send work and hand the token to `runTurn`.
 */
export function acquireRun(threadId: string): RunHandle | null {
  if (liveRun !== null) return null;
  const controller = new AbortController();
  const token: RunToken = { threadId, generation: nextRunGeneration++ };
  liveRun = { token, controller, phase: { kind: 'running' } };
  return { token, signal: controller.signal };
}

export function runInFlight(): boolean {
  return liveRun !== null;
}

/** Release the slot IF the token still owns it. Idempotent, and a stale
 *  token is a no-op: the compare is the whole point. */
export function endRun(token: RunToken): void {
  if (liveRun !== null && liveRun.token === token) liveRun = null;
}

/** The human's STOP. Aborting is all this does; the slot itself frees when
 *  the stream settles, so a cancelled run's settling write can never
 *  interleave with a fresh stream on the same thread. What the cancelled
 *  run leaves behind, the partial turn marked stopped, is the stream
 *  loop's contract (CHAT_PROVIDERS section 4, PR C). Idempotent. */
export function cancelRun(threadId: string): void {
  if (liveRun === null || liveRun.token.threadId !== threadId) return;
  if (liveRun.phase.kind === 'running') {
    liveRun.phase = { kind: 'stopping' };
    liveRun.controller.abort();
  } else if (liveRun.phase.kind === 'stopping') {
    liveRun.controller.abort();
  } else if (liveRun.phase.kind === 'committing') {
    /* Claiming is not committing. Until the claim is synchronously sealed,
     * STOP changes its outcome and aborts the exact provider generation. */
    liveRun.phase = { kind: 'committing', outcome: 'stopped' };
    liveRun.controller.abort();
  }
}

/** May this exact generation still fold provider events? */
export function runAcceptsEvents(token: RunToken): boolean {
  return liveRun?.token === token && liveRun.phase.kind === 'running';
}

/** Claim the sole durable append for this generation. STOP may still change a
 * claimed settlement to stopped until `markRunCommitted` seals it. */
export function claimRunCommit(
  token: RunToken,
  requested: RunCommitOutcome,
): RunCommitOutcome | null {
  if (liveRun?.token !== token) return null;
  if (liveRun.phase.kind === 'running') {
    liveRun.phase = { kind: 'committing', outcome: requested };
    return requested;
  }
  if (liveRun.phase.kind === 'stopping') {
    liveRun.phase = { kind: 'committing', outcome: 'stopped' };
    return 'stopped';
  }
  return null;
}

export function markRunCommitted(token: RunToken, outcome: RunCommitOutcome): boolean {
  if (liveRun?.token !== token
    || liveRun.phase.kind !== 'committing'
    || liveRun.phase.outcome !== outcome) return false;
  liveRun.phase = { kind: 'committed', outcome };
  return true;
}

/**
 * Serialize, then claim and seal one run's durable message in the same
 * synchronous turn immediately before its append is submitted. Hydration and
 * older thread writes happen first, so STOP wins throughout every await that
 * precedes the durable commit point.
 */
export function commitRunMessage(
  token: RunToken,
  projectId: string,
  requested: RunCommitOutcome,
  messageFor: (outcome: RunCommitOutcome) => ChatMessage,
): Promise<ChatMessage | null> {
  return serializeThread(projectId, token.threadId, async () => {
    const state = await current(projectId);
    const thread = state.threads.find((row) => row.id === token.threadId);
    if (!thread) {
      throw new Error(`no thread ${token.threadId} in project ${projectId}, and SIMUX will not invent one`);
    }
    const claimed = claimRunCommit(token, requested);
    if (claimed === null) return null;
    const message = messageFor(claimed);
    if (message.projectId !== projectId || message.threadId !== token.threadId) {
      throw new Error('a run commit may write only to the project and thread it owns');
    }
    /* No await exists between claim and seal. A synchronous STOP that somehow
     * re-enters through message construction changes the claim to stopped and
     * makes this seal fail instead of writing the wrong outcome. */
    if (!markRunCommitted(token, claimed)) return null;
    await persistMessageNow(state, thread, message);
    return message;
  });
}

/** True while the live run is this thread's. Presentation reads this
 *  through the store's projection, never the slot. */
export function runLive(threadId: string): boolean {
  return liveRun !== null && liveRun.token.threadId === threadId;
}

/** Drop the slot cold, for tests whose harness resets the world under a
 *  stream that never settled. Production has exactly one release path,
 *  `endRun` with the owning token. */
export function resetRunsForTest(): void {
  liveRun = null;
}
