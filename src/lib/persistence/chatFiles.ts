


import { invoke } from '@tauri-apps/api/core';
import { readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';
import { isTauri } from '../pty';
import type { ChatLoopProof, ChatMessage, ChatThread } from '../../types/chat';
import { normalizeProviderBinding, withProviderRunRef } from '../../types/providers';
import { decodeMessageArtifacts } from '../chatArtifacts';
import { chatIndexFile, ensureDir, safeId, threadFile, threadsDir } from './projectFiles';
import { mergeChatIndex } from './chatIndexMerge';
import { KeyedWriteChain } from './keyedWriteChain';

/** A thread as written down, with the keys this build does not know kept. */
export type SavedThread = ChatThread & { [key: string]: unknown };

/** The index as a whole: version, ordered threads, and any carried keys. */
export interface ChatIndexSnapshot {
  threads: SavedThread[];
  /** Top level index keys this build does not know, written back verbatim. */
  carried: Record<string, unknown>;
}

export interface ReadyThreadWindow {
  kind: 'ready';
  messages: ChatMessage[];
  loopProof: ChatLoopProof | null;
  /** Malformed complete lines this read skipped. Zero is the healthy answer;
   *  anything else is the thread's one system line to draw. */
  skipped: number;
  /** True when the file ended mid line: an interrupted append, worth one
   *  message and never the thread. */
  partialTail: boolean;
}

/** One thread read keeps a platform refusal distinct from an empty file. */
export type ThreadWindow =
  | ReadyThreadWindow
  | { kind: 'refused'; detail: string };

const INDEX_VERSION = 1;
const LOOP_PROOF_RECORD = 'dmux-loop-proof';
const INDEX_KEYS = new Set(['version', 'threads']);
const DEBOUNCE_MS = 2000;

/**
 * THIS WRITER'S OWN NAME, which is what a lease is taken under.
 *
 * It names the module instance rather than the window, because a window can
 * hold more than one and the busy answer is more useful when it says which. It
 * decides nothing: the core fences a publish by the lease's TOKEN, and it
 * releases a dead window's leases by the window label the request arrived on,
 * which this side never supplies and so can never get wrong. The temp file the
 * index is built in is named after the token, in the core, so two writers can
 * no longer collide in one sibling however they are named here.
 */
const WRITER = Math.random().toString(36).slice(2, 10);

/* ---------- the two homes ---------- */

const LS_PREFIX = 'dmux.chat';

function lsIndexKey(projectId: string): string {
  return `${LS_PREFIX}.${projectId}.index`;
}

function lsThreadKey(projectId: string, threadId: string): string {
  return `${LS_PREFIX}.${projectId}.thread.${threadId}`;
}

/**
 * WHAT ONE READ OF A HOME CAME BACK WITH, and a refusal is not an absence.
 *
 * Missing is the ordinary first answer for a project that has never chatted,
 * and its cure is to write the file. A refusal is the platform declining to
 * answer for a file that is there, and its cure is to write NOTHING: an index
 * write that treated a refusal as an empty index would replace every row two
 * windows share with the rows one window happens to hold.
 */
type HomeRead =
  | { kind: 'text'; text: string }
  | { kind: 'missing' }
  | { kind: 'refused'; detail: string };

/**
 * Which read failures mean the file is not there.
 *
 * The fs plugin gives one string and no code, so the string is all there is to
 * tell an absence from a refusal. An error this pattern does not recognise
 * counts as a REFUSAL, because the safe side of that guess is the one that
 * keeps somebody else's rows: a wrongly refused write is retried, a wrongly
 * accepted one is a thread he loses.
 */
const MISSING_FILE = /no such file|not found|does not exist|cannot find the (file|path)|os error 2\b|\benoent\b/i;

function readFailure(err: unknown): HomeRead {
  const detail = err instanceof Error ? err.message : String(err);
  return MISSING_FILE.test(detail) ? { kind: 'missing' } : { kind: 'refused', detail };
}

async function readHomeRead(projectId: string, threadId: string | null): Promise<HomeRead> {
  if (!isTauri()) {
    try {
      const text = localStorage.getItem(threadId === null ? lsIndexKey(projectId) : lsThreadKey(projectId, threadId));
      // localStorage says missing by answering null; a throw is the store
      // itself declining, which is a refusal whatever it says.
      return text === null ? { kind: 'missing' } : { kind: 'text', text };
    } catch (err) {
      return { kind: 'refused', detail: err instanceof Error ? err.message : String(err) };
    }
  }
  const path = threadId === null
    ? await chatIndexFile(projectId)
    : await threadFile(projectId, threadId);
  try {
    return { kind: 'text', text: await readTextFile(path) };
  } catch (err) {
    return readFailure(err);
  }
}

/* ---------- reading ---------- */

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function loopProofFrom(value: unknown): ChatLoopProof | null {
  if (!isPlainObject(value)) return null;
  const common = typeof value.session === 'string'
    && typeof value.seat === 'string'
    && typeof value.home === 'string'
    && typeof value.cwd === 'string'
    && typeof value.toolId === 'string'
    && Number.isSafeInteger(value.offset)
    && Number(value.offset) >= 0;
  if (!common) return null;
  const source = {
    session: value.session as string,
    seat: value.seat as string,
    home: value.home as string,
    cwd: value.cwd as string,
    toolId: value.toolId as string,
    offset: value.offset as number,
  };
  if (value.kind === 'armed'
    && typeof value.scheduledFor === 'number'
    && Number.isFinite(value.scheduledFor)) {
    return { ...source, kind: 'armed', scheduledFor: value.scheduledFor };
  }
  if (value.kind === 'stopped'
    && typeof value.cancelledWakeups === 'number'
    && Number.isSafeInteger(value.cancelledWakeups)
    && value.cancelledWakeups >= 0) {
    return { ...source, kind: 'stopped', cancelledWakeups: value.cancelledWakeups };
  }
  return value.kind === 'fired' ? { ...source, kind: 'fired' } : null;
}

/** A thread record must have its two ids; everything else is normalised or
 *  carried. A record without them is not a thread, whatever else it holds. */
function readThreadRecord(v: unknown): SavedThread | null {
  if (!isPlainObject(v)) return null;
  const id = typeof v.id === 'string' ? v.id : '';
  const projectId = typeof v.projectId === 'string' ? v.projectId : '';
  if (!id || !projectId) return null;
  const carried = { ...v };
  // The merge compares this, so a record whose revision is not a string is read
  // as having none rather than as having a value nothing can order.
  if (typeof carried.rev !== 'string') delete carried.rev;
  return {
    ...carried,
    id,
    projectId,
    providerBinding: normalizeProviderBinding(v.providerBinding),
    createdAt: typeof v.createdAt === 'string' ? v.createdAt : new Date(0).toISOString(),
    updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : new Date(0).toISOString(),
  } as SavedThread;
}

/** What one read of the index came back with. `missing` and `refused` are kept
 *  apart all the way to the write, which is the only caller that may not treat
 *  them alike. A mangled file reads as an index with no rows: the rows are
 *  already lost, and refusing to write would leave nothing able to repair it. */
export type IndexRead =
  | { kind: 'index'; snapshot: ChatIndexSnapshot }
  | { kind: 'missing' }
  | { kind: 'refused'; detail: string };

function parseIndex(text: string): ChatIndexSnapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { threads: [], carried: {} };
  }
  if (!isPlainObject(raw)) return { threads: [], carried: {} };
  const carried: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) if (!INDEX_KEYS.has(k)) carried[k] = v;
  const threads = Array.isArray(raw.threads)
    ? raw.threads.map(readThreadRecord).filter((t): t is SavedThread => t !== null)
    : [];
  return { threads, carried };
}

/** Read a project's chat index, and say which of the three answers it is. */
export async function readIndexRead(projectId: string): Promise<IndexRead> {
  const read = await readHomeRead(safeId(projectId), null);
  if (read.kind === 'missing') return { kind: 'missing' };
  if (read.kind === 'refused') return { kind: 'refused', detail: read.detail };
  if (!read.text) return { kind: 'index', snapshot: { threads: [], carried: {} } };
  return { kind: 'index', snapshot: parseIndex(read.text) };
}

/** Read a project's chat index, defensively: a mangled record costs that
 *  record, a mangled file costs the index and never throws. Unknown top
 *  level keys come back in `carried` for the next write. A read the platform
 *  refused comes back empty HERE, which is right for a reader and wrong for a
 *  writer: the write path uses `readIndexRead` and refuses to replace what it
 *  could not read. */
export async function readIndex(projectId: string): Promise<ChatIndexSnapshot> {
  const read = await readIndexRead(projectId);
  return read.kind === 'index' ? read.snapshot : { threads: [], carried: {} };
}

/** One thread's messages, complete lines only. */
export async function readThread(
  projectId: string,
  threadId: string,
  opts: { limit?: number } = {},
): Promise<ThreadWindow> {
  const read = await readHomeRead(safeId(projectId), safeId(threadId));
  if (read.kind === 'refused') return { kind: 'refused', detail: read.detail };
  if (read.kind === 'missing' || !read.text) {
    return { kind: 'ready', messages: [], loopProof: null, skipped: 0, partialTail: false };
  }
  const text = read.text;
  const partialTail = text.length > 0 && !text.endsWith('\n');
  const lines = text.split('\n');
  // The split leaves one empty tail after a terminated file, or the partial
  // line after an interrupted one. Neither is a message to parse.
  lines.pop();
  let skipped = 0;
  let loopProof: ChatLoopProof | null = null;
  const messages: ReadyThreadWindow['messages'] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      skipped += 1;
      continue;
    }
    if (isPlainObject(raw) && raw.type === LOOP_PROOF_RECORD) {
      const proof = loopProofFrom(raw.proof);
      if (proof === null) skipped += 1;
      else if (loopProof === null
        || proof.session !== loopProof.session
        || proof.offset > loopProof.offset) loopProof = proof;
      continue;
    }
    if (!isPlainObject(raw) || typeof raw.id !== 'string' || !Array.isArray(raw.content)) {
      skipped += 1;
      continue;
    }
    messages.push(decodeMessageArtifacts(
      withProviderRunRef(raw as unknown as ReadyThreadWindow['messages'][number]),
    ));
  }
  const limited = opts.limit !== undefined && opts.limit >= 0 ? messages.slice(-opts.limit) : messages;
  return { kind: 'ready', messages: limited, loopProof, skipped, partialTail };
}

/* ---------- writing ---------- */

/** One chain per file. An index's read, merge and publish stay together while
 *  an unrelated thread or project can keep writing. */
const writing = new KeyedWriteChain<string>();

function indexResource(projectId: string): string {
  return `index/${safeId(projectId)}`;
}

function threadResource(projectId: string, threadId: string): string {
  return `thread/${safeId(projectId)}/${safeId(threadId)}`;
}

function indexText(snapshot: ChatIndexSnapshot): string {
  const body = {
    // Carried keys first, so a key this build later learns to write wins
    // over the copy it used to carry blindly. persist.toEstate's own order.
    ...snapshot.carried,
    version: INDEX_VERSION,
    threads: snapshot.threads,
  };
  return `${JSON.stringify(body, null, 2)}\n`;
}

/** The browser home's whole write. The app home does not come through here:
 *  its temp file and its rename are the core's, because only the core can do
 *  them without letting go of the lease in between. */
function keepIndex(projectId: string, snapshot: ChatIndexSnapshot): void {
  localStorage.setItem(lsIndexKey(projectId), indexText(snapshot));
}

/* ---------- the lease the two windows take turns on ---------- */

/**
 * THE LEASE LIVES IN THE CORE, AND A TOKEN FENCES THE PUBLISH.
 *
 * Two webviews are two writers over one index.json, and rule 7's answer to
 * that, reading the file again inside the write, is only as good as the gap
 * between that read and the publish. The third review measured the gap and
 * this file's first answer was a lock FILE beside the index, created with the
 * fs plugin's exclusive create and dropped by rename. The fourth review
 * measured what that could not do, and none of it is fixable in JavaScript:
 *
 *  1. A LIVE writer paused longer than the staleness threshold lost the lock
 *     to a contender and was never told. It woke, renamed its own older merge
 *     over the index, and the contender's thread was gone. The threshold was
 *     the only thing standing between a slow write and a lost one.
 *  2. Dropping the lock compared no owner, so a straggler's `finally` could
 *     rename away a lock a NEWER holder was holding.
 *  3. Reading the lock and then renaming is two acts with a gap between them,
 *     so checking ownership in JavaScript only moves the race one line down.
 *
 * So the lease is `src-tauri/src/chatindex.rs`: a map in the Tauri core, one
 * entry per index path, behind a mutex that really is one critical section.
 * `chat_index_lease_acquire` hands back a fresh TOKEN. `chat_index_publish`
 * takes that token, compares it with the current holder, writes the sibling
 * temp file and renames it over the index WITHOUT LETTING THE MAP GO, so a
 * writer whose lease has moved on publishes nothing and is told `lost`. That
 * is the fence, and it is the whole reason a slow writer is now safe: it reads
 * again, merges again and publishes again under a fresh lease, and what lands
 * is still the union.
 *
 * A LEASE OF ITS OWN IS A WRITER'S TO TAKE BACK, at once, because one writer's
 * index writes run on one chain: a lease of its own still standing is one whose
 * release did not land, never a write of its own still running. That is what
 * keeps one window's own debounced flushes from ever waiting on themselves, and
 * it is safe for the same reason every reclaim is, the old token is fenced.
 *
 * A LEASE NOBODY IS HOLDING IS TAKEN, and there are two ways it stops being
 * held. A window that is destroyed loses its leases at once, because the
 * runtime says so and the core listens (`WindowEvent::Destroyed` in main.rs),
 * which is what stops a closed chat window from stalling the one still open.
 * A window that is neither alive nor destroyed, a webview reloaded out from
 * under its own `finally`, is covered by the core's own reclaim threshold of
 * sixty seconds. That threshold is safe in a way the file lock's five seconds
 * never was: reclaiming from a writer that IS alive costs it a retry and
 * nobody a thread.
 *
 * THE BROWSER HOME takes nothing. It has one window, no rename and no second
 * writer, so it reads, merges and writes its string.
 */

/** The core's three doors. `src-tauri/src/chatindex.rs` holds the same three
 *  strings and the same answer words; change them together. */
const LEASE_ACQUIRE = 'chat_index_lease_acquire';
const LEASE_RELEASE = 'chat_index_lease_release';
const LEASE_PUBLISH = 'chat_index_publish';

/** How long a writer waits for a lease before it gives the write back to the
 *  pending map. Short on purpose, exactly as the file lock's wait was: a live
 *  window holds this for the milliseconds of one read and one publish, so a
 *  lease still held after this is a window that is not handing it over soon,
 *  and stalling the write chain any longer would hold up the message appends
 *  queued behind it. The change is not lost by giving up: `flushIndex` puts it
 *  back and arms the retry ladder, and the ladder outlives any hold. */
const LEASE_WAIT_MS = 1500;
const LEASE_POLL_MS = 25;

/** How many times one write may lose its lease, merge again and publish again
 *  before it gives up and leaves the change pending. Bounded so a pathological
 *  pair cannot keep handing the lease to each other forever; four attempts is
 *  far past anything two windows do to each other in practice, because losing
 *  a lease at all needs a writer to have been quiet for a minute. */
const LEASE_LOST_TRIES = 3;

/** What a write that could not take the lease says. Thrown like the refused
 *  read, and for the same reason: the change is still pending, and the caller
 *  that flushed before announcing must not announce. */
export const INDEX_LOCK_BUSY = 'SIMUX will not write a chat index another window is writing';

/** What a write says when the platform would not let it take the lease at all.
 *  It carries the platform's own sentence, because that sentence is what the
 *  composer draws and what names the real fault: a core that refuses this path
 *  is not another window holding a lease. */
export const INDEX_LOCK_REFUSED = 'SIMUX could not lock the chat index';

/** What a write says when it lost the lease on every attempt it was given. The
 *  index on disk is somebody else's complete merge, never a half of one, so
 *  this is a change still pending rather than a file in trouble. */
export const INDEX_PUBLISH_LOST = 'SIMUX could not publish a chat index before another window took the lease';

/** The core's own answers, as the webview reads them. */
type LeaseAnswer =
  | { status: 'granted'; token: string }
  | { status: 'busy'; owner: string; heldMs: number };

type PublishAnswer = { status: 'ok' } | { status: 'lost' };

function pause(ms: number): Promise<void> {
  return new Promise((done) => { setTimeout(done, ms); });
}

function sentence(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** What one attempt at the lease came to. A refusal is kept apart from a busy
 *  lease all the way to the caller, for the same reason the read keeps them
 *  apart: they are different faults and only one of them is another window. */
type LeaseTake =
  | { kind: 'took'; token: string }
  | { kind: 'busy' }
  | { kind: 'refused'; detail: string };

async function takeLease(path: string): Promise<LeaseTake> {
  const began = Date.now();
  for (;;) {
    let answer: LeaseAnswer;
    try {
      answer = await invoke<LeaseAnswer>(LEASE_ACQUIRE, { path, owner: WRITER });
    } catch (err) {
      return { kind: 'refused', detail: sentence(err) };
    }
    /* AN ANSWER THIS BUILD CANNOT READ IS A REFUSAL, never a granted lease and
     * never a wait to sit out. A publish that went ahead on one would be the
     * unfenced rename this whole file exists to end. */
    if (!answer || (answer.status !== 'granted' && answer.status !== 'busy')) {
      return { kind: 'refused', detail: `the core did not answer the chat index lease: ${JSON.stringify(answer ?? null)}` };
    }
    if (answer.status === 'granted') return { kind: 'took', token: answer.token };
    if (Date.now() - began >= LEASE_WAIT_MS) return { kind: 'busy' };
    await pause(LEASE_POLL_MS);
  }
}

/** Let the lease go, by the token that holds it, and never throw doing it: a
 *  release that failed is a lease the core reclaims by itself, whereas a
 *  release that threw would lose the write's own error. The core ignores a
 *  token that is not the holder's, which is what stops a straggler from
 *  releasing the lease somebody else now has. */
async function dropLease(path: string, token: string): Promise<void> {
  try {
    await invoke(LEASE_RELEASE, { path, token });
  } catch {
    /* The core is refusing this path, or the window is going away. Either way
     * the write this released is finished and there is nothing to say. */
  }
}

/** Publish the index through the core, fenced by the token. `lost` means the
 *  lease moved while this writer was reading and merging: nothing was written
 *  and the caller merges again. */
async function publishIndex(path: string, token: string, text: string): Promise<'ok' | 'lost'> {
  const answer = await invoke<PublishAnswer>(LEASE_PUBLISH, { path, token, bytes: text });
  if (answer && answer.status === 'ok') return 'ok';
  if (answer && answer.status === 'lost') return 'lost';
  throw new Error(`${INDEX_LOCK_REFUSED}: the core did not answer the chat index publish: ${JSON.stringify(answer ?? null)}`);
}

/** What a blocked index write says. It is thrown rather than swallowed, so the
 *  caller that flushed on purpose before announcing a thread learns that the
 *  announcement has nothing behind it. */
export const INDEX_READ_REFUSED = 'SIMUX will not replace a chat index it could not read';

/**
 * THE WRITE READS FIRST, AND WHAT GOES DOWN IS THE UNION.
 *
 * The read is inside this function and this function runs on the write chain,
 * so no second write from THIS webview can split the read from the publish.
 * The other webview has no such chain to join, which is what the LEASE is for:
 * it is held across the read, the merge and the publish, and the publish
 * carries its token so the core can refuse it if the lease moved anyway. Both
 * writers put down the union rather than the last one winning, and neither has
 * to guess whether the other moved underneath it.
 *
 * A LOST PUBLISH IS A RETRY, not a failure and never a lost row: the file on
 * disk is the other window's complete merge, and this window's answer to it is
 * to read that merge and put down the union of it and its own rows.
 */
async function writeIndexNow(projectId: string, mine: ChatIndexSnapshot): Promise<void> {
  if (!isTauri()) {
    const read = await readIndexRead(projectId);
    if (read.kind === 'refused') throw new Error(`${INDEX_READ_REFUSED}: ${read.detail}`);
    const held = read.kind === 'index' ? read.snapshot : { threads: [], carried: {} };
    keepIndex(projectId, mergeChatIndex(held, mine));
    return;
  }
  const path = await chatIndexFile(projectId);
  await ensureDir(path.slice(0, path.lastIndexOf('/')));
  for (let attempt = 0; ; attempt += 1) {
    const took = await takeLease(path);
    if (took.kind === 'refused') throw new Error(`${INDEX_LOCK_REFUSED}: ${took.detail}`);
    if (took.kind !== 'took') throw new Error(`${INDEX_LOCK_BUSY}: ${projectId}`);
    let landed: 'ok' | 'lost';
    try {
      const read = await readIndexRead(projectId);
      if (read.kind === 'refused') throw new Error(`${INDEX_READ_REFUSED}: ${read.detail}`);
      const held = read.kind === 'index' ? read.snapshot : { threads: [], carried: {} };
      landed = await publishIndex(path, took.token, indexText(mergeChatIndex(held, mine)));
    } finally {
      await dropLease(path, took.token);
    }
    if (landed === 'ok') return;
    if (attempt >= LEASE_LOST_TRIES) throw new Error(`${INDEX_PUBLISH_LOST}: ${projectId}`);
  }
}

/** Append one settled message: one line, never a rewrite. The caller settles
 *  the message first; nothing streaming reaches this function. */
export async function appendMessage(projectId: string, threadId: string, message: ChatMessage): Promise<void> {
  const line = `${JSON.stringify(decodeMessageArtifacts(message))}\n`;
  await writing.run(threadResource(projectId, threadId), async () => {
    if (!isTauri()) {
      const key = lsThreadKey(safeId(projectId), safeId(threadId));
      localStorage.setItem(key, `${localStorage.getItem(key) ?? ''}${line}`);
      return;
    }
    await ensureDir(await threadsDir(projectId));
    await writeTextFile(await threadFile(projectId, threadId), line, { append: true });
  });
}

export async function appendLoopProof(
  projectId: string,
  threadId: string,
  proof: ChatLoopProof,
): Promise<void> {
  const line = `${JSON.stringify({ type: LOOP_PROOF_RECORD, proof })}\n`;
  await writing.run(threadResource(projectId, threadId), async () => {
    if (!isTauri()) {
      const key = lsThreadKey(safeId(projectId), safeId(threadId));
      localStorage.setItem(key, `${localStorage.getItem(key) ?? ''}${line}`);
      return;
    }
    await ensureDir(await threadsDir(projectId));
    await writeTextFile(await threadFile(projectId, threadId), line, { append: true });
  });
}

/* The index debounce: latest snapshot supplier per project, written two
 * seconds after the burst ends and on shutdown. A supplier rather than a
 * value so the flush writes what is true THEN, not what was true when the
 * burst started. */
interface PendingIndexRecord {
  supplier: () => ChatIndexSnapshot;
  generation: number;
  retryCount: number;
  timer?: ReturnType<typeof setTimeout>;
}

const pending = new Map<string, PendingIndexRecord>();
let nextIndexGeneration = 0;

/** Writes that were blocked or refused, per project, so a disk that will not
 *  answer is retried a few times and then left to the next mutation rather
 *  than polled forever. Cleared by a fresh change and by a write that lands.
 *
 *  THE FIRST RETRY IS SOON, and each one after it waits three times as long.
 *  A refusal is usually an instant rather than a condition, and the change it
 *  holds up is a thread the OTHER window may already be waiting to be able to
 *  name; two seconds of debounce is the right pace for his typing and much too
 *  slow for a write that has not happened at all. Four tries reach about eight
 *  seconds, after which the change waits for the next mutation or for the
 *  shutdown flush, both of which try again. */
const STALLED_TRIES = 4;
const STALLED_FIRST_MS = 200;

function currentIndexRecord(projectId: string, generation: number): PendingIndexRecord | null {
  const record = pending.get(projectId);
  return record?.generation === generation ? record : null;
}

function clearIndexTimer(projectId: string, generation: number): void {
  const record = currentIndexRecord(projectId, generation);
  if (!record?.timer) return;
  clearTimeout(record.timer);
  delete record.timer;
}

function armIndexTimer(projectId: string, generation: number, delay = DEBOUNCE_MS): void {
  const record = currentIndexRecord(projectId, generation);
  if (!record) return;
  if (record.timer) clearTimeout(record.timer);
  const timer = setTimeout(() => {
    const current = currentIndexRecord(projectId, generation);
    if (!current || current.timer !== timer) return;
    delete current.timer;
    /* THE REJECTION IS THIS TIMER'S TO HOLD. `flushIndex` keeps the current
     * generation on the pending map when it rethrows, so a write that could
     * not go is a write that has not happened yet, never a change that was
     * dropped in silence. */
    void flushIndex(projectId, generation).catch(() => undefined);
  }, delay);
  record.timer = timer;
}

export function scheduleIndexWrite(projectId: string, snapshot: () => ChatIndexSnapshot): void {
  const id = safeId(projectId);
  const prior = pending.get(id);
  if (prior?.timer) clearTimeout(prior.timer);
  nextIndexGeneration += 1;
  const record: PendingIndexRecord = {
    supplier: snapshot,
    generation: nextIndexGeneration,
    retryCount: 0,
  };
  pending.set(id, record);
  armIndexTimer(id, record.generation);
}

async function flushIndex(projectId: string, generation?: number): Promise<void> {
  const record = pending.get(projectId);
  if (!record || (generation !== undefined && record.generation !== generation)) return;
  const capturedGeneration = record.generation;
  try {
    await writing.run(indexResource(projectId), async () => {
      if (!currentIndexRecord(projectId, capturedGeneration)) return;
      await writeIndexNow(projectId, record.supplier());
    });
    if (currentIndexRecord(projectId, capturedGeneration)) {
      clearIndexTimer(projectId, capturedGeneration);
      pending.delete(projectId);
    }
  } catch (err) {
    /* A WRITE THAT DID NOT GO LEAVES THE CHANGE WHERE IT WAS. Only that same
     * generation gains a retry, so an older failure cannot change the timer or
     * retry count of newer work that took its place. */
    const current = currentIndexRecord(projectId, capturedGeneration);
    if (current && current.retryCount < STALLED_TRIES && !current.timer) {
      const spent = current.retryCount;
      current.retryCount = spent + 1;
      armIndexTimer(projectId, capturedGeneration, STALLED_FIRST_MS * (3 ** spent));
    }
    throw err;
  }
}

/** Write one project's pending index now and wait for that write alone.
 * A gesture that promises its own durability must not reject because a
 * different project's older pending write was refused. Keeping this scoped
 * also returns a refused pin write to its caller before the retry timer can
 * outrun the caller's rollback. */
export async function flushChatProject(projectId: string): Promise<void> {
  const id = safeId(projectId);
  const record = pending.get(id);
  if (!record) return;
  clearIndexTimer(id, record.generation);
  await flushIndex(id, record.generation);
}

/** What the flush says when it could not write every project. One error after
 *  every project had its turn, naming each one that was refused, so the caller
 *  learns what is still pending rather than only that something is. */
export const INDEX_FLUSH_INCOMPLETE = 'SIMUX could not flush every chat index';

/** Write everything still pending, now, and wait for it. The shutdown half
 *  of rule 2; ChatService calls it from the same hooks persist.ts flushes
 *  on. Idempotent and cheap when nothing is pending.
 *
 *  EVERY PROJECT GETS ITS TURN. A refused project used to abort this loop with
 *  every timer already cleared, so the projects behind it kept their pending
 *  changes and nothing was left to write them; at the shutdown flush, which is
 *  the last call, that silently discarded their renames and archives at quit
 *  (measured, third review, finding 3). Each failure is kept, the loop
 *  continues, and one error afterwards reports every project that could not be
 *  flushed. */
export async function flushChatFiles(): Promise<void> {
  const refused = new Map<string, { generation: number; detail: string }>();
  for (;;) {
    const batch = [...pending.entries()]
      .filter(([id, record]) => refused.get(id)?.generation !== record.generation);
    for (const [id, record] of batch) {
      clearIndexTimer(id, record.generation);
    }
    await Promise.all(batch.map(async ([id, record]) => {
      try {
        await flushIndex(id, record.generation);
        refused.delete(id);
      } catch (err) {
        refused.set(id, {
          generation: record.generation,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }));
    /* An append chain can settle while the index batch is open and schedule a
     * new index only after its own write promise resolves. Drain those chains,
     * let their continuations publish pending work, then take another batch. */
    await writing.flush();
    await Promise.resolve();
    const hasFresh = [...pending.entries()]
      .some(([id, record]) => refused.get(id)?.generation !== record.generation);
    if (!hasFresh) break;
  }
  if (refused.size > 0) {
    const named = [...refused].map(([id, failure]) => `${id} (${failure.detail})`).join('; ');
    throw new Error(`${INDEX_FLUSH_INCOMPLETE}: ${named}`);
  }
}
