

import { presenceOf, useStore } from '../store/useStore';
import { reportFailure, reportNotice } from './alert';
import { answerId, dispositionOf } from './answers';
import { ASK_SENTENCES, usageLimitSentence } from './askWords';
import { fileReply, lanePane, replyFileName, replyTyping, typeReply, watchReplyLate, type TypedFacts } from './reply';
import { seatForAddress } from './laneMap';
import { hostKey } from './presence';
import { hostLabel } from './lanes';
import { isHubHost } from './hub';
import { chromeActionable, chromeCopyMode } from './chrome';
import { onPaneScanChange, paneScan, paneScanAt } from './veil';
import { replyOutboxStorage, type ReplyOutboxStorage } from './replyOutbox';
import { filedBesideSentence, NUDGE_NOTE_PREFIX, NUDGE_OPENER, replyNote, type ReplyFiling } from './replyGrammar';
import type { ReplyDelivery } from './reply';
import { fileQueuedNudge, NUDGE_CARDS } from './nudge';
import { watchHisDelivery } from './backgroundCadence';
import { laneNamer } from './laneNames';
import { chatDoorFor } from './replyChatDoor';
import {
  boxEmpty, boxHoldsHisPlaceholder, boxHoldsHisWords, CARRIED_CLOCK_SLACK_MS, laneIdle, readDeliveryReceipt,
  recordProves, type DeliveryRead,
} from './confirmedDraft';
import { writePty } from './pty';
import { heldLaneTranscript } from './laneWork';
import { SEND_MARK_WORDS } from './sendMarkWords';
import { resetLaneTurnsForTest } from './laneTurn';

export type ReplyAttemptPhase = 'submitting' | 'queued' | 'delivering' | 'settled';
export type ReplyAttemptOutcome = 'delivered' | 'failed';
export interface ReplyAttemptTarget { host: string; lane: string; note: string }
export type ReplyAttemptSnapshot =
  | { attemptId: null; state: 'idle' }
  | { attemptId: string; state: 'submitting' }
  | { attemptId: string; state: 'queued'; why?: string }
  | { attemptId: string; state: 'delivering' }
  | { attemptId: string; state: 'settled'; outcome: ReplyAttemptOutcome };
export interface ReplyFilingIntent {
  text: string; at: number; done: boolean;
  /** Where the far side wrote it, once it has. */
  path?: string;
  /** The earlier reply file this one replaces, after an edit (P5). */
  supersedes?: string;
}
export interface QueuedReply extends ReplyAttemptTarget {
  attemptId: string;
  framed: string;
  why?: string;
  filing?: ReplyFilingIntent;
}
interface Receipt { pane: string; at: number }
type RecordBase = ReplyAttemptTarget & {
  attemptId: string; created: number; order: number; filing?: ReplyFilingIntent;
  /** The lane's Claude home as the dock named it when this reply was last typed ('' when it named none). Absent on
   *  every record written before 24 Oct 2026, which is read as old. */
  home?: string;
  /** When this reply was given its one late Enter (lib/lateEnter), written before the key, so no run gives a second. */
  lateEnter?: number;
  /** Set once an old reply (past REPLAY_FRESH_MS) was cleared to be typed by itself because its lane had written
   *  nothing since the send. The latch: a record carrying it is never cleared again, so it types at most once. */
  lateOnce?: true;
};
type ReplyAttemptRecord = RecordBase & (
  | { state: 'submitting'; framed?: string }
  /** `unsure`: its words may already be in the lane, so only his press sends it again. */
  | { state: 'queued'; framed: string; why?: string; unsure?: true }
  | { state: 'delivering'; framed: string }
  | { state: 'settled'; outcome: ReplyAttemptOutcome; receipt?: Receipt; cancelled?: true;
    /** Settled without being typed again by itself: too old, or its lane moved home since it was typed. */
    notResent?: NotResent; endedAt?: number }
);
/** Why a reply that may not have sent was settled rather than typed again by itself. */
export type NotResent = 'old' | 'moved';
export interface ReplyAttemptStart { attemptId: string; ready: Promise<boolean> }
const IDLE: ReplyAttemptSnapshot = Object.freeze({ attemptId: null, state: 'idle' });
const RETRY_MS = 5_000;
/** A settled record is kept a day: long enough for its card to read "Sent."
 *  and for the next reply's landing barrier, short enough that the file stays
 *  small. Queued records are never pruned. */
const SETTLED_KEEP_MS = 24 * 60 * 60 * 1000;
/** What the lane showed when it last refused each queued attempt (memory only). */
const refusedAt = new Map<string, string>();
const attempts = new Map<string, ReplyAttemptRecord>();
const listeners = new Map<string, Set<() => void>>();
let sequence = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let wake: ReturnType<typeof setTimeout> | null = null;
let stopScan: (() => void) | null = null;
let stopStore: (() => void) | null = null;
let ticking = false;
let storage: ReplyOutboxStorage | null = null;
let loaded = false;
let revision = 0;
let savedRevision = 0;
let writing: Promise<void> = Promise.resolve();
/** THE DURABLE TYPING RECORD, keyed on the reply file (see {@link sentKey}).
 *  `typing` is written and flushed before the first keystroke; `typed` is
 *  written with the landing. Kept a week, longer than any record it guards. */
interface SentRow { attemptId: string; at: number; phase: 'typing' | 'typed' }
const SENT_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
let sent = new Map<string, SentRow>();
/** The sentence on a reply whose words may already be in its lane: SIMUX is finishing it by itself. */
export const MAY_NOT_HAVE_SENT = 'This reply has not landed yet. SIMUX is sending it again by itself.';
export const MAY_NOT_HAVE_SENT_HEADLINE = 'Your reply has not landed yet.';
export const MAY_NOT_HAVE_SENT_DETAIL = 'SIMUX lost the link while typing it and is sending it again by itself. '
  + 'Nothing for you to do.';
/** The sentence once a reply has not landed for ten minutes of the outbox's passes. */
export const LONG_WAIT = 'This reply has not landed after 10 minutes. Open the lane and check it is running; '
  + 'SIMUX keeps trying.';

/* A REPLY OF HIS ON ITS WAY KEEPS ITS LANE'S SCANS (lib/backgroundCadence). Every record not yet settled, whatever its
 * phase, names the pane its passes read, so that pane is never slowed or skipped in background or in a hidden tab. The
 * five second floor below is this file's own and is never slowed either. */
watchHisDelivery(() => {
  const open = [...attempts.values()].filter((record) => record.state !== 'settled');
  if (open.length === 0) return [];
  const s = useStore.getState();
  return open.map((record) => lanePane(s.projects, s.sessions, record));
});

function targetKey(target: ReplyAttemptTarget): string {
  return `${target.host}\u0000${target.lane}\u0000${target.note}`;
}
function sameLane(a: ReplyAttemptTarget, b: ReplyAttemptTarget): boolean {
  return a.host === b.host && a.lane === b.lane;
}
/** The reply file a record carries, as the key of its typing row: the file
 *  name built off the note and the filing's own stamp, plus that stamp in ms,
 *  because two presses inside one minute share a file name. A record with no
 *  filing (a bare queued frame) is keyed on its attempt. */
export function sentKey(record: ReplyAttemptTarget & { attemptId: string; filing?: ReplyFilingIntent }): string {
  const file = record.filing
    ? `${replyFileName(record.note, record.filing.at)}\u0000${record.filing.at}`
    : `attempt:${record.attemptId}`;
  return `${record.host}\u0000${record.lane}\u0000${file}`;
}
function isUnsure(record: ReplyAttemptRecord | undefined): boolean {
  return record?.state === 'queued' && record.unsure === true;
}


const asides = new Set<string>();
/** Replies he deleted from the chat this run (memory only): the chat reads them as removed, not as sent. */
const deleted = new Set<string>();
/** Every reply that has ever waited, so a retry's short delivering phase
 *  still reads as waiting rather than flickering out of the queued pill. */
const waited = new Set<string>();
const outboxListeners = new Set<() => void>();
let outboxVersion = 0;
function announce(record: ReplyAttemptRecord): void {
  if (record.state === 'queued') waited.add(record.attemptId);
  if (record.state === 'settled') waited.delete(record.attemptId);
  outboxVersion += 1;
  outboxListeners.forEach((fn) => fn());
  listeners.get(targetKey(record))?.forEach((fn) => fn());
}
/* A ROLLBACK NEVER TYPES A HELD REPLY (dmux, 1 Oct, the ship F hazard). Every
 * build before this one (3882466f, and 6c5e15f0 on the shelf) reads a record
 * that is not settled as queued and types it on its next tick, and refuses the
 * whole file on a state it does not know. So a reply only his press may send
 * again (unsure), and one caught while typing (delivering), go to disk as
 * settled and failed: the one shape those builds read, keep and never type.
 * `held` names what this build restores from it (decode). */
type HeldOnDisk = 'unsure' | 'delivering';
function onDisk(r: ReplyAttemptRecord): object {
  if (r.state !== 'delivering' && !isUnsure(r)) return r;
  const { why: _why, unsure: _unsure, ...rest } = r as Extract<ReplyAttemptRecord, { state: 'queued' }>;
  const held: HeldOnDisk = r.state === 'delivering' ? 'delivering' : 'unsure';
  return { ...rest, state: 'settled', outcome: 'failed', held };
}
function serialize(): string {
  return JSON.stringify({ version: 1, records: [...attempts.values()].filter((r) =>
    r.state === 'settled' || 'framed' in r && typeof r.framed === 'string').map(onDisk),
  sent: Object.fromEntries(sent) });
}
/** A rejected write remains retryable. Never acknowledge delivery before this. */
export async function flushReplyOutbox(): Promise<boolean> {
  if (!storage) return true; // Isolated callers in tests have no disk owner.
  if (!loaded) return false;
  if (savedRevision >= revision) return true; // Nothing new: no disk write.
  const text = serialize();
  const saving = revision;
  const own = storage;
  writing = writing.catch(() => undefined).then(async () => {
    await own.write(text);
    if (storage === own) savedRevision = Math.max(savedRevision, saving);
  });
  try { await writing; return true; } catch { return false; }
}
function settledAt(record: ReplyAttemptRecord): number {
  return record.state === 'settled' ? record.receipt?.at ?? record.endedAt ?? record.created : Infinity;
}
function prune(now = Date.now()): void {
  for (const [id, record] of attempts) {
    if (now - settledAt(record) > SETTLED_KEEP_MS) { attempts.delete(id); refusedAt.delete(id); asides.delete(id); }
  }
  for (const [key, row] of sent) if (now - row.at > SENT_KEEP_MS) sent.delete(key);
}
function changed(record: ReplyAttemptRecord): void {
  attempts.set(record.attemptId, Object.freeze(record));
  if (record.state === 'settled') refusedAt.delete(record.attemptId);
  prune();
  revision += 1;
  void flushReplyOutbox();
  syncTimer();
  announce(record);
}
function wakeSoon(): void {
  if (wake !== null) return;
  wake = setTimeout(() => { wake = null; void tick(true); }, 100);
}
function syncTimer(): void {
  const pending = [...attempts.values()].some((r) => r.state === 'queued' || refileOwed(r))
    || storage !== null && (!loaded || savedRevision < revision);
  if (pending && timer === null) {
    stopScan = onPaneScanChange(wakeSoon);
    stopStore = useStore.subscribe((s, before) => {
      if (s.sessions !== before.sessions || s.projects !== before.projects
        || s.hostPresence !== before.hostPresence || s.absentFacts !== before.absentFacts) wakeSoon();
    });
    timer = setInterval(() => { void tick(); }, RETRY_MS);
  } else if (!pending && timer !== null) {
    clearInterval(timer); timer = null;
    stopScan?.(); stopScan = null;
    stopStore?.(); stopStore = null;
    if (wake !== null) clearTimeout(wake);
    wake = null;
  }
}
/* A NUDGE IS NOT A REPLY TO A NOTE (the Requests tray, 2026-09-28). Its note
 * key is `nudge:<id>@<asked_at>` (lib/replyGrammar), which names no note in
 * the inbox, so no disposition is ever written for it. This one guard covers
 * every caller: the load, the queue and the drain. */
function isNudge(record: { note: string }): boolean {
  return record.note.startsWith(NUDGE_NOTE_PREFIX);
}
function clearNote(record: ReplyAttemptTarget): void {
  if (isNudge(record)) return;
  const s = useStore.getState();
  if (dispositionOf(s.answerDispositions, answerId(record.lane, record.note, record.host)) !== 'cleared') {
    s.markAnswerCleared(record.lane, record.note, record.host);
  }
}
interface Decoded {
  records: ReplyAttemptRecord[];
  /** The typing rows, or null for a file written before they existed. */
  sent: Map<string, SentRow> | null;
}
function decode(raw: string | null): Decoded {
  if (raw === null) return { records: [], sent: new Map() };
  const data = JSON.parse(raw);
  if (data?.version !== 1 || !Array.isArray(data.records)) throw new Error('Unreadable reply outbox');
  let rows: Map<string, SentRow> | null = null;
  if (data.sent !== undefined) {
    if (!data.sent || typeof data.sent !== 'object' || Array.isArray(data.sent)) throw new Error('Unreadable reply outbox');
    rows = new Map();
    for (const [key, row] of Object.entries(data.sent as Record<string, SentRow>)) {
      if (!row || typeof row.attemptId !== 'string' || !Number.isFinite(row.at)
        || (row.phase !== 'typing' && row.phase !== 'typed')) throw new Error('Unreadable reply outbox');
      rows.set(key, { attemptId: row.attemptId, at: row.at, phase: row.phase });
    }
  }
  const ids = new Set<string>();
  for (const r of data.records) {
    if (!r || typeof r.host !== 'string' || typeof r.lane !== 'string' || !r.lane
      || typeof r.note !== 'string' || typeof r.attemptId !== 'string' || ids.has(r.attemptId)
      || !Number.isFinite(r.order) || !Number.isFinite(r.created)
      || !['submitting', 'queued', 'delivering', 'settled'].includes(r.state)
      || (r.state !== 'settled' && typeof r.framed !== 'string')
      || (r.state === 'settled' && !['delivered', 'failed'].includes(r.outcome))
      || (r.filing && (typeof r.filing.text !== 'string' || !Number.isFinite(r.filing.at)
        || typeof r.filing.done !== 'boolean'))
      || (r.receipt && (typeof r.receipt.pane !== 'string' || !Number.isFinite(r.receipt.at)))
      || (r.unsure !== undefined && (r.unsure !== true || r.state === 'settled'))
      || (r.home !== undefined && typeof r.home !== 'string')
      || (r.notResent !== undefined && (!['old', 'moved'].includes(r.notResent) || r.state !== 'settled'
        || r.outcome !== 'failed'))
      || (r.endedAt !== undefined && !Number.isFinite(r.endedAt))
      || (r.lateEnter !== undefined && !Number.isFinite(r.lateEnter))
      || (r.lateOnce !== undefined && r.lateOnce !== true)
      || (r.held !== undefined && (!['unsure', 'delivering'].includes(r.held) || r.state !== 'settled'
        || r.outcome !== 'failed' || typeof r.framed !== 'string' || r.receipt !== undefined))) {
      throw new Error('Unreadable reply outbox');
    }
    ids.add(r.attemptId);
  }
  const records = data.records.map(fromDisk);
  return { records: records.sort((a: ReplyAttemptRecord, b: ReplyAttemptRecord) => a.order - b.order), sent: rows };
}
/** The record a `held` disk row stands for (onDisk). */
function fromDisk(r: ReplyAttemptRecord & { held?: HeldOnDisk }): ReplyAttemptRecord {
  if (r.held === undefined) return r;
  const { held, outcome: _outcome, cancelled: _cancelled, ...rest } = r as
    Extract<ReplyAttemptRecord, { state: 'settled' }> & { held: HeldOnDisk; framed: string };
  return held === 'delivering'
    ? { ...rest, state: 'delivering' }
    : { ...rest, state: 'queued', why: MAY_NOT_HAVE_SENT, unsure: true };
}
/** One record read off disk, as this run may hold it. A `delivering` record
 *  is the app having quit mid send: it is typed again by itself only when the
 *  typing rows prove no keystroke went out (no row for its reply file). A row
 *  still `typing` means it MAY NOT HAVE SENT, and it waits for his press; a row
 *  `typed` means it landed and only the settle was lost. A file written before
 *  the rows existed proves nothing either way, so its `delivering` records are
 *  read as may not have sent. `submitting` never typed a byte. */
function restored(record: ReplyAttemptRecord, rows: Map<string, SentRow> | null): ReplyAttemptRecord {
  if (record.state === 'settled') return record;
  const framed = ('framed' in record ? record.framed : '')!;
  const row = rows?.get(sentKey(record));
  if (row?.phase === 'typed') {
    return { host: record.host, lane: record.lane, note: record.note, attemptId: record.attemptId,
      created: record.created, order: record.order, filing: record.filing, state: 'settled', outcome: 'delivered' };
  }
  const unsure = isUnsure(record) || row?.phase === 'typing'
    || (rows === null && record.state === 'delivering');
  const { why: _why, unsure: _unsure, ...rest } = record as Extract<ReplyAttemptRecord, { state: 'queued' }>;
  return unsure
    ? { ...rest, state: 'queued', framed, why: MAY_NOT_HAVE_SENT, unsure: true }
    : { ...rest, state: 'queued', framed, ...(record.state === 'queued' && record.why !== undefined ? { why: record.why } : {}) };
}
async function load(): Promise<void> {
  if (!storage || loaded) return;
  try {
    const { records, sent: rows } = decode(await storage.read());
    // Loaded records precede any presses made while a local read was failing.
    const current = [...attempts.values()];
    attempts.clear();
    const fresh = sent;
    sent = new Map(rows ?? []);
    for (const [key, row] of fresh) sent.set(key, row);
    let doubtful = 0;
    for (const record of records) {
      const next = restored(record, rows);
      if (isUnsure(next) && !isUnsure(record)) doubtful += 1;
      attempts.set(next.attemptId, Object.freeze(next));
      sequence = Math.max(sequence, next.order);
    }
    for (const record of current) if (!attempts.has(record.attemptId)) {
      attempts.set(record.attemptId, Object.freeze({ ...record, order: ++sequence }));
    }
    prune();
    loaded = true; revision += 1;
    if (!await flushReplyOutbox()) return;
    /* A reply still waiting keeps its note archived across a restart. A
     * settled one is left alone, so a note he opened again stays open. */
    for (const record of attempts.values()) {
      if (record.state !== 'settled') clearNote(record);
      announce(record);
    }
    if (doubtful) reportNotice(MAY_NOT_HAVE_SENT_HEADLINE, MAY_NOT_HAVE_SENT_DETAIL);
  } catch {
    // A refused read is never an empty outbox. Retry without overwriting it.
  }
}
/** Called once by the main inbox window, after estate hydration, before paint. */
export async function startReplyRetries(backend: ReplyOutboxStorage = replyOutboxStorage): Promise<void> {
  storage = backend;
  await load();
  syncTimer();
  if (queuedReplyCount()) wakeSoon();
}
/** The latest attempt for one note. `asides: false` reads past the attempts begun aside from the note's own answer,
 *  which is how the note's own reply scope reads it. */
export function replyAttemptSnapshot(
  target: ReplyAttemptTarget, options: { asides?: boolean } = {},
): ReplyAttemptSnapshot {
  const skip = options.asides === false;
  let latest: ReplyAttemptRecord | undefined;
  for (const record of attempts.values()) {
    if (targetKey(record) !== targetKey(target)) continue;
    if (skip && asides.has(record.attemptId)) continue;
    latest = record;
  }
  return latest ?? IDLE;
}
/** THE REPLY FILE HIS LANDED ANSWER LEFT, as the estate lists it (J5 of the stage ship, 16 Oct 2026). An eval he
 *  answered and sent, opened again before the listing's next sweep has brought his reply back, had no reply on file
 *  to read, so its screen took the landed attempt for a fresh send: "Sent." with his marks gone, and a close 1.5
 *  seconds later. The note's own latest attempt (read past asides, as its reply scope reads it) keeps the words it
 *  filed, so once it has landed they are rebuilt here by the one function the writer is handed (lib/replyGrammar
 *  `replyNote`), the same bytes the sweep brings back. Null until his latest answer to the note has landed, and for a
 *  record that carries no words. */
export function landedReplyFile(target: ReplyAttemptTarget): string | null {
  let latest: ReplyAttemptRecord | undefined;
  for (const record of attempts.values()) {
    if (targetKey(record) !== targetKey(target) || asides.has(record.attemptId)) continue;
    latest = record;
  }
  if (latest === undefined || latest.state !== 'settled' || latest.outcome !== 'delivered' || !latest.filing) return null;
  const { text, at, supersedes } = latest.filing;
  return replyNote({ lane: latest.lane, note: latest.note, text, at, ...(supersedes ? { supersedes } : {}) });
}
export function subscribeReplyAttempt(target: ReplyAttemptTarget, listener: () => void): () => void {
  const key = targetKey(target);
  const own = listeners.get(key) ?? new Set<() => void>();
  own.add(listener); listeners.set(key, own);
  return () => { own.delete(listener); if (!own.size) listeners.delete(key); };
}
/** Begin one reply to a note. `aside: true` marks it as words beside the note's answer rather than the answer itself
 *  (see {@link asides}), and the mark is made before anyone is told, so no reader of the note's own answer ever sees
 *  it as one. */
export function beginReplyAttempt(target: ReplyAttemptTarget, options: { aside?: boolean } = {}): ReplyAttemptStart {
  const attemptId = `reply-${Date.now()}-${++sequence}-${Math.random().toString(36).slice(2)}`;
  if (options.aside === true) asides.add(attemptId);
  changed({ ...target, attemptId, state: 'submitting', created: Date.now(), order: sequence });
  return { attemptId, ready: Promise.resolve(true) };
}
/** Preserve the payload while the first file operation is still in flight. */
export async function prepareReply(entry: QueuedReply): Promise<boolean> {
  const current = attempts.get(entry.attemptId);
  if (!current || current.state !== 'submitting') return false;
  changed({ ...current, ...entry, state: 'submitting' });
  return flushReplyOutbox();
}
export function replyFiled(attemptId: string, path?: string): void {
  const current = attempts.get(attemptId);
  if (current?.filing) {
    changed({ ...current, filing: { ...current.filing, done: true, ...(path ? { path } : {}) } });
  }
}
function mayDeliver(record: ReplyAttemptRecord): boolean {
  for (const other of attempts.values()) {
    if (!sameLane(record, other)) continue;
    /* A reply that may not have sent is out of its lane's line until he
     * decides, so it never holds the replies behind it. */
    if (other.order < record.order && other.state !== 'settled' && !isUnsure(other)) return false;
    if (other.state === 'settled' && other.receipt) {
      const s = useStore.getState();
      const pane = lanePane(s.projects, s.sessions, record);
      const scan = paneScan(pane);
      

      if (!pane || !scan || scan.composer === 'unknown'
        || (paneScanAt(pane) ?? 0) <= other.receipt.at) return false;
    }
  }
  return true;
}
export function startReplyDelivery(target: ReplyAttemptTarget, attemptId: string, framed: string): boolean {
  const current = attempts.get(attemptId);
  if (!current || targetKey(current) !== targetKey(target) || isUnsure(current)
    || !['queued', 'submitting'].includes(current.state) || isHeld(attemptId)) return false;
  /* THE KEYED CHECK BEFORE ANY TRY. A typing row for this reply file means
   * its words went out before, by this attempt or any other: a landing is
   * settled as one, and anything else waits for his press. */
  const row = sent.get(sentKey(current));
  if (row?.phase === 'typed') {
    changed({ host: current.host, lane: current.lane, note: current.note, attemptId, created: current.created,
      order: current.order, filing: current.filing, state: 'settled', outcome: 'delivered' });
    return false;
  }
  if (row) { markReplyUnsure(current); return false; }
  if (!mayDeliver(current)) return false;
  const { why: _why, ...rest } = current as Extract<ReplyAttemptRecord, { state: 'queued' }>;
  /* The home it is typed into, so a later look knows whether the record it reads is the one it went into. */
  changed({ ...rest, state: 'delivering', framed, home: laneHomeNow(current) });
  return true;
}
/**
 * WRITE THE TYPING ROW AND WAIT FOR THE DISK, the last act before the first
 * keystroke. False means the disk did not take it: the row is taken back and
 * NOTHING may be typed, so the caller queues the reply as it would any other
 * refusal before the first byte.
 */
export async function markReplyTyping(attemptId: string): Promise<boolean> {
  const current = attempts.get(attemptId);
  if (current?.state !== 'delivering') return false;
  const key = sentKey(current);
  sent.set(key, { attemptId, at: Date.now(), phase: 'typing' });
  revision += 1;
  if (await flushReplyOutbox()) return true;
  if (sent.get(key)?.attemptId === attemptId) sent.delete(key);
  revision += 1;
  return false;
}
/** Take the typing row back after a failure that proves nothing reached the
 *  lane (a refusal before the first byte, or a `payload` stage failure). */
export function clearReplyTyping(attemptId: string): void {
  const current = attempts.get(attemptId);
  if (!current) return;
  const key = sentKey(current);
  if (sent.get(key)?.attemptId !== attemptId || sent.get(key)?.phase !== 'typing') return;
  sent.delete(key);
  revision += 1;
  void flushReplyOutbox();
}
/** Whether this reply already had its one late Enter (lib/lateEnter), this run or an earlier one. */
export function replyLateEnterGiven(attemptId: string): boolean {
  return attempts.get(attemptId)?.lateEnter !== undefined;
}
/**
 * STAMP A REPLY WITH ITS ONE LATE ENTER (lib/lateEnter), before the key: the stamp is on the record at once, so any
 * later look in this run sees it, and true only once the outbox file holds it, so nothing is pressed on a stamp the
 * disk refused. A reply already stamped, or no longer held, answers false.
 */
export async function markReplyLateEnter(attemptId: string, at: number): Promise<boolean> {
  const current = attempts.get(attemptId);
  if (!current || current.lateEnter !== undefined) return false;
  changed({ ...current, lateEnter: at });
  return flushReplyOutbox();
}
/** Did this ending prove that not one byte of the reply reached the lane? */
export function nothingReached(out: ReplyDelivery): boolean {
  return out.kind === 'refused' || (out.kind === 'undelivered' && out.failed.stage === 'payload');
}
/**
 * PARK A REPLY THAT MAY NOT HAVE SENT. It stays in his list, out of its lane's
 * line, and nothing types it again until he presses Send now (or Cancel). Its
 * typing row stays, so no other road can type the same reply file either.
 */
export function markReplyUnsure(target: ReplyAttemptTarget & { attemptId: string }): boolean {
  const current = attempts.get(target.attemptId);
  if (!current || current.state === 'settled' || targetKey(current) !== targetKey(target)) return false;
  const key = sentKey(current);
  if (!sent.has(key)) sent.set(key, { attemptId: current.attemptId, at: Date.now(), phase: 'typing' });
  const framed = ('framed' in current ? current.framed : '')!;
  refusedAt.delete(current.attemptId);
  changed({ ...current, state: 'queued', framed, why: MAY_NOT_HAVE_SENT, unsure: true });
  return true;
}
export function finishReplyAttempt(
  target: ReplyAttemptTarget, attemptId: string, outcome: ReplyAttemptOutcome, pane?: string,
): boolean {
  const current = attempts.get(attemptId);
  if (!current || targetKey(current) !== targetKey(target) || current.state === 'settled'
    || outcome === 'delivered' && current.state !== 'delivering') return false;
  // The landing and its typing row go to disk in one write.
  if (outcome === 'delivered') sent.set(sentKey(current), { attemptId, at: Date.now(), phase: 'typed' });
  changed({ host: current.host, lane: current.lane, note: current.note,
    attemptId, created: current.created, order: current.order, filing: current.filing,
    state: 'settled', outcome,
    ...(pane && outcome === 'delivered' ? { receipt: { pane, at: Math.max(Date.now(), paneScanAt(pane) ?? 0) } } : {}),
  });
  return true;
}
/**
 * SETTLE AN ATTEMPT THAT WAS NEVER GOING TO BE TYPED: a Requests tray nudge on
 * the relay road (lib/nudge), filed on the estate tree for the estate to
 * deliver. It settles straight from submitting, with no pane and no receipt,
 * so the tray reads one state source and nothing waits in the outbox without
 * a pane to drain into. A settled record with no receipt never holds a later
 * reply to the same lane, because only a receipt does (mayDeliver).
 */
export function finishRelayAttempt(
  target: ReplyAttemptTarget, attemptId: string, outcome: ReplyAttemptOutcome,
): boolean {
  const current = attempts.get(attemptId);
  if (!current || targetKey(current) !== targetKey(target) || current.state !== 'submitting') return false;
  changed({ host: current.host, lane: current.lane, note: current.note,
    attemptId, created: current.created, order: current.order, filing: current.filing,
    state: 'settled', outcome });
  return true;
}
/**
 * SETTLE AN ATTEMPT A PRESS COPY FILED AND WILL NEVER TYPE (13 Oct 2026; lib/reply `replyTyping`). It settles from
 * submitting (a fresh press) or from queued (a reply found waiting in the outbox), and never from delivering, because
 * a copy that files only never starts a delivery. Like the relay settle above it leaves no receipt, so it holds no
 * later reply to the same lane, and it writes NO typing row: nothing was typed, and the row is the record that
 * something was.
 */
export function finishUntypedAttempt(
  target: ReplyAttemptTarget, attemptId: string, outcome: ReplyAttemptOutcome,
): boolean {
  const current = attempts.get(attemptId);
  if (!current || targetKey(current) !== targetKey(target)
    || (current.state !== 'submitting' && current.state !== 'queued')) return false;
  holds.delete(attemptId);
  changed({ host: current.host, lane: current.lane, note: current.note,
    attemptId, created: current.created, order: current.order, filing: current.filing,
    state: 'settled', outcome });
  return true;
}
/** One attempt as a reader outside the outbox sees it, read only. `at` is when
 *  it settled (its landing, else when it was pressed), the time the outbox
 *  keeps it by; for a record not settled it is when it was pressed. */
export interface ReplyAttemptView extends ReplyAttemptTarget {
  attemptId: string;
  state: ReplyAttemptPhase;
  outcome?: ReplyAttemptOutcome;
  cancelled?: true;
  why?: string;
  created: number;
  at: number;
}
/** Every attempt filed under one note key, oldest first, whatever host or lane
 *  it went to. The Nudge's belts read a nudge's attempts through this. */
export function replyAttemptsFor(note: string): readonly ReplyAttemptView[] {
  return [...attempts.values()].filter((r) => r.note === note).sort((a, b) => a.order - b.order).map((r) => ({
    host: r.host, lane: r.lane, note: r.note, attemptId: r.attemptId, state: r.state, created: r.created,
    at: r.state === 'settled' ? settledAt(r) : r.created,
    ...(r.state === 'settled' ? { outcome: r.outcome, ...(r.cancelled ? { cancelled: true as const } : {}) } : {}),
    ...(r.state === 'queued' && r.why !== undefined ? { why: r.why } : {}),
  }));
}


export function replyAttemptMark(
  attemptId: string,
): 'sending' | 'delivered' | 'not-confirmed' | 'not-delivered' | 'cancelled' | 'gone' {
  const r = attempts.get(attemptId);
  if (!r) return deleted.has(attemptId) ? 'cancelled' : 'gone';
  if (r.state === 'queued') return r.unsure ? 'not-confirmed' : 'sending';
  if (r.state !== 'settled') return 'sending';
  if (r.cancelled) return 'cancelled';
  return r.outcome === 'delivered' ? 'delivered' : 'not-delivered';
}
export function queueLaneReply(entry: QueuedReply): boolean {
  const current = attempts.get(entry.attemptId);
  if (!current || current.state === 'settled' || targetKey(current) !== targetKey(entry)) return false;
  changed({ ...current, ...entry, filing: current.filing ?? entry.filing, state: 'queued' });
  return true;
}
function provenGone(record: ReplyAttemptRecord): boolean {
  const s = useStore.getState();
  const seat = seatForAddress(s.projects, record);
  const project = s.projects.find((p) => p.agents.some((a) => a.id === seat?.id));
  const fact = seat && s.absentFacts[seat.id];
  return !!(seat && project && fact?.kind === 'absent' && !fact.declared
    && fact.registered === false && fact.at - (fact.ms ?? 0) > record.created
    && presenceOf(s, project, seat) === 'ABSENT');
}
/** What a refusal depended on. Equal prints mean a retry would refuse again. */
function laneLooks(pane: string): string {
  const scan = paneScan(pane);
  return JSON.stringify([pane, scan?.composer ?? null, scan?.mode ?? null, scan?.queued ?? null,
    scan?.usageLimit ?? null, scan?.actionable ?? null, scan?.copyMode ?? null]);
}
/** A lane as a sentence made now names it: its locked name (with its project where the name is not unique), else the
 *  address. The address still goes to every act. A lane that is gone has no seat, so the table is asked by its address
 *  alone. */
function laneWords(lane: string, host: string): string {
  return laneNamer().words(lane, lane, host);
}
async function drain(
  entry: Extract<ReplyAttemptRecord, { state: 'queued' }>, fromWake = false,
): Promise<void> {
  if (!await flushReplyOutbox() || attempts.get(entry.attemptId) !== entry) return;
  if (isHeld(entry.attemptId) || isUnsure(entry)) return;
  /* WHICH COPY THIS IS, before anything can start a delivery (lib/reply `replyTyping`). A press copy files what
   * waits here and types none of it; an agent instance that has decoded no listing yet leaves it exactly as it is,
   * so a reply restored when the app starts is never typed in the moments before the copy knows what it is. */
  const copy = replyTyping(entry.lane);
  if (copy === 'holds') return;
  if (copy === 'files') { await fileWithoutTyping(entry); return; }
  if (provenGone(entry)) {
    finishReplyAttempt(entry, entry.attemptId, 'failed');
    if (await flushReplyOutbox()) reportFailure(`${laneWords(entry.lane, entry.host)} no longer exists.`, 'Your reply stays saved here.');
    clearNote(entry);
    return;
  }
  const s = useStore.getState();
  const pane = lanePane(s.projects, s.sessions, entry);
  /* A LANE AT WORK IS NOT A REASON TO WAIT. Claude Code and Codex both take
   * input mid turn and show it in their own queue, and typeReply's belts
   * (a dialog, copy mode, a limit, an unreadable box) refuse what truly
   * cannot go in. */
  if (!pane) return;
  const looks = laneLooks(pane);
  if (fromWake && refusedAt.get(entry.attemptId) === looks) return;
  if (!startReplyDelivery(entry, entry.attemptId, entry.framed)) return;
  let typing = false;
  try {
    if (!await flushReplyOutbox()) { queueLaneReply(entry); return; }
    if (entry.filing && !entry.filing.done) {
      /* A nudge files through its own grammar (lib/nudge, nudgeFileRequest),
       * its id and asked stamp read back out of the note key. */
      const filed = isNudge(entry)
        ? await fileQueuedNudge({ host: entry.host, lane: entry.lane, note: entry.note, filing: entry.filing })
        : await fileReply(entry.host, entry.lane, entry.note, entry.filing.text, entry.filing.at,
          entry.filing.supersedes);
      if (filed.kind === 'done') replyFiled(entry.attemptId, filed.remotePath);
    }
    if (!await markReplyTyping(entry.attemptId)) { queueLaneReply(entry); return; }
    typing = true;
    let typedFacts = null as TypedFacts | null;
    const out = await typeReply(pane, entry.framed, { typed: (facts) => { typedFacts = facts; } }, entry.lane, entry.host);
    if (out.kind !== 'typed') {
      if (!nothingReached(out)) { parkUnsure(entry); return; }
      clearReplyTyping(entry.attemptId);
      refusedAt.set(entry.attemptId, looks);
      queueLaneReply({ ...entry, why: out.kind === 'refused' ? out.why : 'The connection was interrupted. SIMUX retries automatically.' });
      return;
    }
    finishReplyAttempt(entry, entry.attemptId, 'delivered', pane);
    if (typedFacts !== null) {
      watchReplyLate({ host: entry.host, lane: entry.lane, ptyId: pane, framed: entry.framed, attemptId: entry.attemptId },
        typedFacts);
    }
    if (await flushReplyOutbox()) {
      clearNote(entry);
      if (isNudge(entry)) reportNotice(NUDGE_CARDS.sent(laneWords(entry.lane, entry.host)).headline, '');
      else {
        const door = chatDoorFor(entry.host, entry.lane);
        if (door) reportNotice(ASK_SENTENCES.queuedWentThrough, '', door);
        else reportNotice(ASK_SENTENCES.queuedWentThrough, '');
      }
    }
  } catch {
    /* A throw after the typing row may have followed keystrokes; one before
     * it cannot have, so only the first is his to decide. */
    if (typing) { parkUnsure(entry); return; }
    refusedAt.set(entry.attemptId, looks);
    queueLaneReply({ ...entry, why: 'The connection was interrupted. SIMUX retries automatically.' });
  }
}
/**
 * A PRESS COPY'S DRAIN: FILE WHAT WAITS, TYPE NONE OF IT, AND SETTLE (lib/reply `replyTyping`). This is every road
 * that types by itself (the five second floor, a scan or store wake, the restore when the app starts) and the one
 * press that types from the outbox (Send now), closed in one place. No delivery starts, so no typing row is written.
 * A reply the far side holds settles as delivered and its note leaves the inbox, as a landing's does; one it does not
 * hold settles as failed and says so, once, and is not tried again. The words are the app's own.
 */
async function fileWithoutTyping(entry: Extract<ReplyAttemptRecord, { state: 'queued' }>): Promise<void> {
  let filed: ReplyFiling = entry.filing?.done
    ? { kind: 'done', remotePath: entry.filing.path ?? '' }
    : { kind: 'refused', detail: '' };
  try {
    if (entry.filing && !entry.filing.done) {
      filed = isNudge(entry)
        ? await fileQueuedNudge({ host: entry.host, lane: entry.lane, note: entry.note, filing: entry.filing })
        : await fileReply(entry.host, entry.lane, entry.note, entry.filing.text, entry.filing.at,
          entry.filing.supersedes);
      if (filed.kind === 'done') replyFiled(entry.attemptId, filed.remotePath);
    }
  } catch { /* Not filed: it settles as failed below and says so. */ }
  const done = filed.kind === 'done';
  if (!finishUntypedAttempt(entry, entry.attemptId, done ? 'delivered' : 'failed')) return;
  if (!await flushReplyOutbox()) return;
  if (done) {
    clearNote(entry);
    reportNotice(isNudge(entry) ? NUDGE_CARDS.filed(laneWords(entry.lane, entry.host)).headline : ASK_SENTENCES.filed, '');
  } else if (isNudge(entry)) {
    reportFailure(NUDGE_CARDS.notSaved.headline, NUDGE_CARDS.notSaved.detail);
  } else {
    reportFailure(ASK_SENTENCES.notSent, filedBesideSentence(filed));
  }
}
/** Park a drained reply that may not have sent. No notice: the chat's mark says it is being sent again, and the
 *  outbox finishes it by itself ({@link confirmUnsure}). */
function parkUnsure(entry: ReplyAttemptTarget & { attemptId: string }): void {
  if (markReplyUnsure(entry)) confirmFor(entry.attemptId);
}

/* ==========================================================================
 * FINISHING A REPLY THAT MAY NOT HAVE SENT, BY THE LANE'S OWN RECORD (23 Oct 2026, this file's header).
 * ========================================================================== */

/** Where one reply that may not have sent stands, in memory: counted in the outbox's own timer passes, never by a
 *  clock, so no Mac's clock or time zone moves it. */
interface Confirming { passes: number; due: number; checks: number; enters: number; resends: number }
const confirming = new Map<string, Confirming>();
/** The passes between two looks at the lane's record: 5, 10, 20, 30 seconds, then every minute. */
export const CONFIRM_BACKOFF_PASSES = [1, 2, 4, 6, 12] as const;
/** Ten minutes of five second passes. */
export const LONG_WAIT_PASSES = (10 * 60_000) / RETRY_MS;
/** The most Enters a reply's stranded box is given; after that it waits for the record, never a retype. */
export const CONFIRM_ENTERS = 2;
function confirmFor(attemptId: string): Confirming {
  let c = confirming.get(attemptId);
  if (!c) { c = { passes: 0, due: CONFIRM_BACKOFF_PASSES[0], checks: 0, enters: 0, resends: 0 }; confirming.set(attemptId, c); }
  return c;
}

/** The seams the finishing reads and presses through: the lane's record and one Enter into its pane. */
export interface LandingSeams {
  read: (host: string, lane: string) => Promise<DeliveryRead | null>;
  enter: (pane: string) => Promise<void>;
}
const LANDING: LandingSeams = { read: readDeliveryReceipt, enter: (pane) => writePty(pane, '\r') };
let landing: LandingSeams = LANDING;
export function setLandingSeamsForTest(seams: Partial<LandingSeams> | null): void {
  landing = seams ? { ...LANDING, ...seams } : LANDING;
}

/** Settle a reply the lane's own record holds: delivered, its typing row `typed`, its mark cleared. */
function settleLanded(entry: Extract<ReplyAttemptRecord, { state: 'queued' }>, pane: string): void {
  sent.set(sentKey(entry), { attemptId: entry.attemptId, at: Date.now(), phase: 'typed' });
  confirming.delete(entry.attemptId);
  changed({ host: entry.host, lane: entry.lane, note: entry.note, attemptId: entry.attemptId,
    created: entry.created, order: entry.order, filing: entry.filing, state: 'settled', outcome: 'delivered',
    ...(pane ? { receipt: { pane, at: Math.max(Date.now(), paneScanAt(pane) ?? 0) } } : {}) });
}

/** `unread`: the lane's record could not be read, so nothing was typed. */
export type ConfirmEnd = 'landed' | 'entered' | 'resent' | 'waiting' | 'unread' | 'old';
/**
 * ONE LOOK AT A REPLY THAT MAY NOT HAVE SENT. Reads the lane's own record first, every time, so nothing is typed
 * on a guess and nothing is typed twice into the record. See this file's header for the four endings.
 */
async function confirmUnsure(
  entry: Extract<ReplyAttemptRecord, { state: 'queued' }>, auto = false,
): Promise<ConfirmEnd> {
  /* A copy that files only, or cannot yet know that it does not, never presses or types (lib/reply `replyTyping`). */
  if (replyTyping(entry.lane) !== 'types') return 'unread';
  const id = entry.attemptId;
  const c = confirmFor(id);
  c.checks += 1;
  let read: DeliveryRead | null = null;
  try { read = await landing.read(entry.host, entry.lane); } catch { read = null; }
  if (attempts.get(id) !== entry || !isUnsure(entry)) return 'waiting';
  const s = useStore.getState();
  const pane = lanePane(s.projects, s.sessions, entry);
  /* The record's rows carry the lane host's clock: a row up to five minutes older than the typing row still
   * counts, and each row proves one reply only (confirmedDraft's claims), so a Mac clock that is off changes
   * nothing. */
  const since = (sent.get(sentKey(entry))?.at ?? entry.created) - CARRIED_CLOCK_SLACK_MS;
  if (read && recordProves(read, entry.framed, since, entry)) {
    settleLanded(entry, pane);
    /* A landing clears his note, as the drain's own landing does, so the card leaves his inbox. */
    if (await flushReplyOutbox()) clearNote(entry);
    return 'landed';
  }
  /* AN OLD REPLY, BY THE OUTBOX'S OWN PASS (6 Nov 2026, this file's header): one shared verdict. Unknown waits. */
  const late = auto && Date.now() - entry.created > REPLAY_FRESH_MS;
  if (late) {
    const verdict = lateVerdict(read, entry, Date.now());
    if (verdict === 'wait') return 'waiting';
    if (verdict === 'old' || verdict === 'moved') { settleNotResent(entry, verdict); return 'old'; }
  }
  if (!read?.history) return 'unread';
  if (!laneIdle(read)) return 'waiting';
  if (boxHoldsHisPlaceholder(read, entry.framed) || boxHoldsHisWords(read, entry.framed)) {
    if (!pane || c.enters >= CONFIRM_ENTERS) return 'waiting';
    c.enters += 1;
    try { await landing.enter(pane); } catch { /* The next look reads what it did. */ }
    return 'entered';
  }
  if (!pane || !boxEmpty(read)) return 'waiting';
  /* THE RECORD MUST BE ABLE TO HOLD IT (24 Oct 2026, task 65): the home read now is the one it was typed into, and
   * the rows handed over reach back to the send. Otherwise no row of it proves nothing, and nothing is typed; his
   * press may still send it (sendWaitingReplyNow reads `unread` as his word). */
  if (homeNow(entry) !== 'same' || !recordReaches(read, since)) return 'unread';
  /* PROVED ABSENT: the record holds no row of it and the idle lane's box is empty. It goes back in its lane's line
   * as an ordinary queued reply, its typing row cleared, and the drain types it on its next pass. */
  const key = sentKey(entry);
  if (sent.get(key)?.attemptId === id) sent.delete(key);
  c.resends += 1;
  c.enters = 0;
  const { why: _why, unsure: _unsure, ...rest } = entry;
  refusedAt.delete(id);
  changed({ ...rest, why: MAY_NOT_HAVE_SENT, ...(late ? { lateOnce: true as const } : {}) });
  return 'resent';
}

/* ==========================================================================
 * AN OLD OR MOVED REPLY IS NEVER TYPED AGAIN BY ITSELF (24 Oct 2026, task 65, this file's header).
 * ========================================================================== */

/** THIRTY MINUTES FROM HIS PRESS. The chat tells him at ten minutes that SIMUX keeps trying (LONG_WAIT_PASSES), so
 *  the bound sits well past that line, and the backoff has looked at the lane about thirty times by then. A reply
 *  that has not landed in half an hour is no longer the instruction he would give now: the lane has moved on, and
 *  its record as read (the last twelve rows) may no longer reach back to it. Measured from `created`, the app's own
 *  record of his press, against the same app's clock, so a restart, a time zone or a machine changes nothing. */
export const REPLAY_FRESH_MS = 30 * 60_000;
/** TWENTY FOUR HOURS FROM HIS PRESS: past it a reply is never typed by itself, whatever the lane's record says. */
export const REPLAY_HARD_STOP_MS = 24 * 60 * 60_000;
/** The statuses a lane at rest writes (lib/confirmedDraft keeps the same set for `laneIdle`). */
const LANE_AT_REST = new Set(['idle', 'shell']);
/** A row of the lane's prompt record that a machine writes, not the lane moving on: the resume prompt a restart or
 *  seat rotation types ("Session resumed ...") and the usage limit chooser's command ("/rate-limit-options"). These
 *  are machine rows. A host that writes no such rows simply never matches, so this holds on every Mac. */
export function isMachineRow(display: string): boolean {
  const d = display.trimStart();
  return d.startsWith('Session resumed') || d.startsWith('/rate-limit-options');
}
/** THE ONE VERDICT FOR A REPLY PAST {@link REPLAY_FRESH_MS}, shared by the unsure path and the queued path.
 *  'type': the lane has not taken other instructions and the record can prove his row absent: type it once.
 *  'wait': nothing is proved either way (unread, busy, at a chooser or question, box not empty): keep waiting.
 *  'old' / 'moved': settle with the plain line. Only the host's own stamps and this app's `created` are used. */
export function lateVerdict(
  read: DeliveryRead | null, record: ReplyAttemptRecord, now: number,
): 'type' | 'wait' | 'old' | 'moved' {
  if (now - record.created > REPLAY_HARD_STOP_MS) return 'old';
  const home = homeNow(record);
  if (home === 'moved') return 'moved';
  const framed = (record as { framed?: string }).framed ?? '';
  const unsure = isUnsure(record);
  if (unsure && (record.home === undefined || record.lateOnce === true)) return 'old';
  /* A lane mid restart names no home for a moment: nothing is proved, so it waits rather than gives up. */
  if (unsure && home !== 'same') return 'wait';
  const s = useStore.getState();
  const pane = lanePane(s.projects, s.sessions, record);
  if (!read?.history || !pane) return 'wait';
  const status = read.laneStatus;
  if (status && !LANE_AT_REST.has(status.status)) return 'wait';
  if (!laneIdle(read) || !boxEmpty(read) || boxHoldsHisPlaceholder(read, framed)
    || boxHoldsHisWords(read, framed)) return 'wait';
  if (!status) return 'old';
  const floor = record.created - CARRIED_CLOCK_SLACK_MS;
  const since = read.history.filter((row) => row.at >= floor);
  if (since.some((row) => !isMachineRow(row.display))) return 'old';
  const resumed = since.length > 0;
  if (!resumed && (status.at === null || status.at >= floor)) return 'old';
  return recordReaches(read, floor) ? 'type' : 'old';
}
/** The rows the far side hands over from the lane's record (crates/dmux-pty PANE_TURN_RECEIPT_PY, `rows[-12:]`). */
export const RECORD_ROWS_HANDED = 12;

/** The lane's Claude home as the dock names it now, or '' when it names none. */
function laneHomeNow(target: ReplyAttemptTarget): string {
  return heldLaneTranscript(target.host, target.lane)?.configDir ?? '';
}
/** Whether the lane's home now is the one this reply was typed into. `unknown` when either side is not named. */
function homeNow(record: ReplyAttemptRecord): 'same' | 'moved' | 'unknown' {
  if (!record.home) return 'unknown';
  const now = laneHomeNow(record);
  if (!now) return 'unknown';
  return now === record.home ? 'same' : 'moved';
}
/** Does the record handed over reach back to the send? It does when it is the whole record (fewer rows than the far
 *  side hands over) or its oldest row is no newer than the send. Only then can a record without his row prove that
 *  the row is not there. */
export function recordReaches(read: DeliveryRead, since: number): boolean {
  const rows = read.history ?? [];
  if (rows.length < RECORD_ROWS_HANDED) return true;
  return Math.min(...rows.map((row) => row.at)) <= since;
}
/** Why a reply that may not have sent must not be typed again by itself, or null when it may. */
function notResentWhy(record: ReplyAttemptRecord, now = Date.now()): NotResent | null {
  const age = now - record.created;
  if (age > REPLAY_HARD_STOP_MS || age < -REPLAY_FRESH_MS) return 'old';
  // A record written before the stamp existed cannot say where it went: it is read as old.
  if (record.home === undefined) return 'old';
  const home = homeNow(record);
  if (home === 'moved') return 'moved';
  /* Past thirty minutes it is read by the confirm path (the lane's record and its silence), unless it already had its
   * one late retype. A home that cannot be compared right now is a lane mid restart: lateVerdict makes it wait. */
  if (age > REPLAY_FRESH_MS && record.lateOnce === true) return 'old';
  return null;
}


export function queuedTooOld(record: ReplyAttemptRecord, now = Date.now()): boolean {
  if (record.state !== 'queued' || isUnsure(record) || isNudge(record) || isHeld(record.attemptId, now)) return false;
  const age = now - record.created;
  if (age > REPLAY_HARD_STOP_MS) return true;
  if (!record.filing?.done || record.lateOnce) return false;
  return age > REPLAY_FRESH_MS || age < -REPLAY_FRESH_MS;
}
/** The old queued replies one pass vets before the line moves (6 Nov 2026). A reply past thirty minutes whose file
 *  reached the lane is no longer settled on the guess that the lane read it: the lane is read once, and one that has
 *  written nothing since the send leaves the reply in its place to be typed, latched (`lateOnce`) so the check is not
 *  made again. A lane that has spoken, a read that fails, a moved home, a reply past the hard stop and a copy that
 *  cannot read settle it as before. The 30 Oct case below stays true: those lanes had answered from the filed copy. */
async function vetOldQueued(stale: ReplyAttemptRecord[], waiting: Set<string>): Promise<void> {
  const old = [...attempts.values()].filter((r) => queuedTooOld(r));
  if (old.length === 0) return;
  const now = Date.now();
  const reads = new Map<string, Promise<DeliveryRead | null>>();
  const readOf = (r: ReplyAttemptRecord): Promise<DeliveryRead | null> => {
    const key = `${r.host}\u0000${r.lane}`;
    if (!reads.has(key)) reads.set(key, (async () => { try { return await landing.read(r.host, r.lane); } catch { return null; } })());
    return reads.get(key)!;
  };
  for (const record of old) {
    const age = now - record.created;
    let verdict: ReturnType<typeof lateVerdict> = 'old';
    if (age <= REPLAY_HARD_STOP_MS && age > 0 && replyTyping(record.lane) === 'types') {
      /* A waiting lane is read on the existing confirm backoff, never faster; between looks it keeps its place. */
      const c = confirmFor(record.attemptId);
      c.passes += 1;
      if (c.passes < c.due) { waiting.add(record.attemptId); continue; }
      c.checks += 1;
      c.due = c.passes + CONFIRM_BACKOFF_PASSES[Math.min(c.checks, CONFIRM_BACKOFF_PASSES.length - 1)];
      const read = await readOf(record);
      if (attempts.get(record.attemptId) !== record) continue;
      verdict = lateVerdict(read, record, Date.now());
    }
    if (verdict === 'wait') waiting.add(record.attemptId);
    else if (verdict === 'type') changed({ ...record, lateOnce: true } as ReplyAttemptRecord);
    else { settleNotResent(record, verdict); stale.push(record); }
  }
}
/** The day he pressed Send, as the sentence names it ("14 Oct"), in this Mac's own zone. */
function dayOf(at: number): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(at));
}
/** The day of `at` in this Mac's own zone, as a comparable key. */
function dayKey(at: number): string {
  return new Intl.DateTimeFormat('en-GB', { year: 'numeric', month: 'numeric', day: 'numeric' }).format(new Date(at));
}
/** The clock time of `at` in this Mac's own zone ("09:38"). */
function clockOf(at: number): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));
}
/** Where a reply is from: the time when it is from today in the Mac's zone ("09:38 today"), else its day ("14 Oct"). */
function whenOf(at: number): string {
  return dayKey(at) === dayKey(Date.now()) ? `${clockOf(at)} today` : dayOf(at);
}
/** The one plain line of a reply settled rather than typed again, or null for any other reply. */
export function replyNotResentWords(attemptId: string): string | null {
  const r = attempts.get(attemptId);
  if (r?.state !== 'settled' || !r.notResent) return null;
  return r.notResent === 'old'
    ? `Not sent again: this reply is from ${whenOf(r.created)}. Send it again if you still want it.`
    : 'Not sent again: the lane moved to another account since this reply. Send it again if you still want it.';
}


export function deleteNotResent(attemptId: string): boolean {
  const record = attempts.get(attemptId);
  if (record?.state !== 'settled' || !record.notResent) return false;
  attempts.delete(attemptId);
  refusedAt.delete(attemptId); asides.delete(attemptId); confirming.delete(attemptId);
  refiling.delete(attemptId); holds.delete(attemptId); waited.delete(attemptId);
  deleted.add(attemptId);
  revision += 1;
  void flushReplyOutbox();
  syncTimer();
  announce(record);
  return true;
}
/** Settle a reply that may not have sent and must not be typed again by itself. Its typing row stays, so no other
 *  road types the same reply file either. */
function settleNotResent(record: ReplyAttemptRecord, why: NotResent): void {
  confirming.delete(record.attemptId);
  changed({ host: record.host, lane: record.lane, note: record.note, attemptId: record.attemptId,
    created: record.created, order: record.order, filing: record.filing, ...(record.home !== undefined ? { home: record.home } : {}),
    state: 'settled', outcome: 'failed', notResent: why, endedAt: Date.now() });
}
/** One notice for the replies one pass settled: the line itself and its chat's door for one, a count for several. */
function tellNotResent(settled: readonly ReplyAttemptRecord[]): void {
  if (settled.length === 0) return;
  if (settled.length === 1) {
    const words = replyNotResentWords(settled[0].attemptId) ?? '';
    const door = chatDoorFor(settled[0].host, settled[0].lane);
    if (door) reportNotice(words, '', door); else reportNotice(words, '');
    return;
  }
  const days = settled.map((r) => r.created).sort((a, b) => a - b);
  const first = days[0];
  const last = days[days.length - 1];
  const today = dayKey(first) === dayKey(Date.now()) && dayKey(last) === dayKey(Date.now());
  const span = today
    ? (clockOf(first) === clockOf(last) ? `from ${clockOf(first)} today` : `from ${clockOf(first)} to ${clockOf(last)} today`)
    : dayOf(first) === dayOf(last) ? `from ${dayOf(first)}` : `from ${dayOf(first)} to ${dayOf(last)}`;
  reportNotice(`SIMUX did not send ${settled.length} older replies again.`,
    `They are ${span}. Send any of them again if you still want it.`);
}

/** The chat's line for a reply that may not have sent, or null for any other reply. */
export function replyLandingWords(attemptId: string): string | null {
  const r = attempts.get(attemptId);
  if (!isUnsure(r)) return null;
  const c = confirming.get(attemptId);
  return c && c.passes >= LONG_WAIT_PASSES ? SEND_MARK_WORDS.landing.longWait : SEND_MARK_WORDS.landing.resending;
}

/** A landed or filed reply whose file the far side has not confirmed whole: filed again until it is. */
function refileOwed(r: ReplyAttemptRecord): boolean {
  return r.state === 'settled' && !r.cancelled && !r.notResent && !!r.filing && !r.filing.done && !isNudge(r)
    && (refiling.get(r.attemptId) ?? 0) < REFILE_PASSES * REFILE_TRIES;
}
const refiling = new Map<string, number>();
/** Every six passes (30 seconds). */
export const REFILE_PASSES = 6;
/** Twenty tries (ten minutes), then it stops: a refusal that lasts that long (a name or size the far side will never
 *  take, no transport) is not a dropped link, and his Mac is not asked to try it every 30 seconds for a day. */
export const REFILE_TRIES = 20;
async function refile(record: ReplyAttemptRecord): Promise<void> {
  if (!record.filing || replyTyping(record.lane) !== 'types') return;
  const passes = (refiling.get(record.attemptId) ?? 0) + 1;
  refiling.set(record.attemptId, passes);
  if (passes % REFILE_PASSES !== 1) return;
  try {
    const filed = await fileReply(record.host, record.lane, record.note, record.filing.text, record.filing.at,
      record.filing.supersedes);
    if (filed.kind === 'done') { refiling.delete(record.attemptId); replyFiled(record.attemptId, filed.remotePath); }
  } catch { /* Filed again on a later pass. */ }
}
async function tick(fromWake = false): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    await load();
    if (!await flushReplyOutbox()) return;
    const heads: Extract<ReplyAttemptRecord, { state: 'queued' }>[] = [];
    const looks: Extract<ReplyAttemptRecord, { state: 'queued' }>[] = [];
    const files: ReplyAttemptRecord[] = [];
    const stale: ReplyAttemptRecord[] = [];
    const lanes = new Set<string>();
    const waiting = new Set<string>();
    if (!fromWake) await vetOldQueued(stale, waiting);
    for (const record of [...attempts.values()]) {
      /* A reply that may not have sent is out of the line and is finished by the lane's own record, on the timer's
       * passes only (a wake from a repaint is not a pass), on its backoff. */
      if (isUnsure(record)) {
        if (fromWake || replyTyping(record.lane) !== 'types') continue;
        /* An old reply, or one whose lane moved home since it was typed, settles here with its plain line, before
         * any read and before any key: nothing types it by itself (24 Oct 2026, task 65). */
        const why = notResentWhy(record);
        if (why) { settleNotResent(record, why); stale.push(record); continue; }
        const c = confirmFor(record.attemptId);
        c.passes += 1;
        if (c.passes >= c.due) {
          looks.push(record as Extract<ReplyAttemptRecord, { state: 'queued' }>);
          c.due = c.passes + CONFIRM_BACKOFF_PASSES[Math.min(c.checks, CONFIRM_BACKOFF_PASSES.length - 1)];
        }
        continue;
      }
      if (refileOwed(record)) { if (!fromWake) files.push(record); continue; }
      if (record.state === 'settled') continue;
      /* An old reply still waiting in the line, whose file the lane already has, settles here with its plain line and
       * types nothing (30 Oct 2026, {@link queuedTooOld}). */
      if (queuedTooOld(record)) {
        /* Vetted on the timer's passes only. A reply read as 'wait' (or not yet due for its next look) keeps its
         * place, types nothing and settles nothing; its lane's line stays behind it, other lanes move on. */
        if (fromWake || waiting.has(record.attemptId)) { lanes.add(`${record.host}\u0000${record.lane}`); continue; }
        settleNotResent(record, 'old'); stale.push(record); continue;
      }
      if (!fromWake && record.state === 'queued' && record.lateOnce && homeNow(record) === 'moved') {
        settleNotResent(record, 'moved'); stale.push(record); continue;
      }
      const key = `${record.host}\u0000${record.lane}`;
      if (lanes.has(key)) continue;
      lanes.add(key);
      // A reply he is editing holds its lane's line: nothing behind it jumps ahead.
      if (record.state === 'queued' && !isHeld(record.attemptId)) heads.push(record);
    }
    if (stale.length > 0 && await flushReplyOutbox()) tellNotResent(stale);
    const [, ends] = await Promise.all([
      Promise.all(heads.map((head) => drain(head, fromWake))),
      Promise.all(looks.map((look) => confirmUnsure(look, true))),
      Promise.all(files.map((file) => refile(file))),
    ]);
    const late = looks.filter((_, i) => ends[i] === 'old').map((r) => attempts.get(r.attemptId)).filter((r): r is ReplyAttemptRecord => !!r);
    if (late.length > 0 && await flushReplyOutbox()) tellNotResent(late);
  } finally { ticking = false; syncTimer(); }
}
export function queuedReplyCount(): number {
  return [...attempts.values()].filter((r) => r.state === 'queued' && !isUnsure(r)).length;
}
/** Replies parked because they may not have sent, waiting for his press. */
export function unsureReplyCount(): number {
  return [...attempts.values()].filter(isUnsure).length;
}


export interface WaitingReply {
  attemptId: string; host: string; lane: string; text: string; since: number;
  /** The note it answers, by file, and that note's own line. */
  note: string; headline: string;
  /** True while its bytes are being typed into the lane. */
  delivering: boolean;
  /** Present on a Requests tray nudge, whose words are fixed: it can be sent
   *  now or cancelled, never edited. */
  nudge?: true;
}
 
function wordsOf(r: ReplyAttemptRecord): string {
  if (r.filing) return r.filing.text;
  const framed = 'framed' in r ? r.framed ?? '' : '';
  const nl = framed.indexOf('\n');
  return nl >= 0 && framed.startsWith('Answering your note') ? framed.slice(nl + 1) : framed;
}


function headlineOf(r: ReplyAttemptRecord): string {
  const framed = 'framed' in r ? r.framed ?? '' : '';
  if (isNudge(r)) {
    const words = framed.startsWith(NUDGE_OPENER) ? /^ "([^"]*)" \(/.exec(framed.slice(NUDGE_OPENER.length)) : null;
    return words ? `Nudge: "${words[1]}"` : 'Nudge';
  }
  const first = framed.split('\n', 1)[0];
  const quoted = /^Answering your note "(.*)" at .*:$/.exec(first);
  return quoted ? quoted[1] : r.note.replace(/\.md$/i, '');
}
/** Replies that are waiting: queued, or being typed after having waited. A
 *  fresh reply to an idle lane is never listed, so the pill does not flash. */
export function waitingReplies(): readonly WaitingReply[] {
  const out: WaitingReply[] = [];
  for (const r of attempts.values()) {
    if (r.state !== 'queued' && !(r.state === 'delivering' && waited.has(r.attemptId))) continue;
    out.push({ attemptId: r.attemptId, host: r.host, lane: r.lane, note: r.note,
      text: wordsOf(r), since: r.created, headline: headlineOf(r), delivering: r.state === 'delivering',
      ...(isNudge(r) ? { nudge: true as const } : {}) });
  }
  return out;
}




/** How long an open editor may hold a reply before it goes on without him. */
export const EDIT_HOLD_MS = 10 * 60_000;
const holds = new Map<string, number>();
function isHeld(attemptId: string, now = Date.now()): boolean {
  const until = holds.get(attemptId);
  if (until === undefined) return false;
  if (until > now) return true;
  holds.delete(attemptId);
  return false;
}
/** Hold a queued reply while he edits it. False when it is not queued. */
export function holdWaitingReply(attemptId: string, now = Date.now()): boolean {
  const current = attempts.get(attemptId);
  // A nudge's words are fixed, so no editor ever holds one (see editWaitingReply).
  if (!current || current.state !== 'queued' || isNudge(current)) return false;
  holds.set(attemptId, now + EDIT_HOLD_MS);
  announce(current);
  return true;
}
/** Let a held reply go on; it is tried again at once. */
export function releaseWaitingReply(attemptId: string): void {
  if (!holds.delete(attemptId)) return;
  const current = attempts.get(attemptId);
  if (current) announce(current);
  if (current?.state === 'queued') wakeSoon();
}
export function waitingReplyHeld(attemptId: string): boolean { return isHeld(attemptId); }

export type WaitingChange =
  | { kind: 'changed' }
  | { kind: 'landed' }
  | { kind: 'delivering' }
  | { kind: 'gone' }
  | { kind: 'empty' };
function raceOf(record: ReplyAttemptRecord | undefined): WaitingChange | null {
  if (!record) return { kind: 'gone' };
  if (record.state === 'settled') return record.outcome === 'delivered' ? { kind: 'landed' } : { kind: 'gone' };
  if (record.state !== 'queued') return { kind: 'delivering' };
  return null;
}
function baseName(path: string): string { return path.slice(path.lastIndexOf('/') + 1); }

/** Replace the words of a queued reply. The frame and the place stay. */
export function editWaitingReply(attemptId: string, text: string, now = Date.now()): WaitingChange {
  const current = attempts.get(attemptId);
  const race = raceOf(current);
  if (race) { holds.delete(attemptId); return race; }
  /* A NUDGE IS REFUSED. Its line is the fixed sentence of lib/replyGrammar with
   * his quoted words, so there is nothing of his to correct: it goes in as
   * written, or he cancels it. Nothing changes, and the answer is the one that
   * says so without a new kind every caller would have to learn. */
  if (current && isNudge(current)) { holds.delete(attemptId); return { kind: 'delivering' }; }
  const record = current as Extract<ReplyAttemptRecord, { state: 'queued' }>;
  if (text.trim() === '') return { kind: 'empty' };
  const nl = record.framed.indexOf('\n');
  const framed = nl >= 0 ? `${record.framed.slice(0, nl)}\n${text}` : text;
  /* THE FILED COPY. Reply files are never edited on the far side, so words
   * already filed are followed by a new file that names the one it replaces;
   * words not filed yet are simply filed as edited. */
  const filing: ReplyFilingIntent | undefined = !record.filing ? undefined
    : record.filing.done
      ? { text, at: now, done: false,
        supersedes: record.filing.path ? baseName(record.filing.path) : replyFileName(record.note, record.filing.at) }
      : { ...record.filing, text };
  holds.delete(attemptId);
  refusedAt.delete(attemptId);
  changed({ ...record, framed, ...(filing ? { filing } : {}) });
  wakeSoon();
  return { kind: 'changed' };
}

export type WaitingCancel =
  | { kind: 'cancelled'; host: string; lane: string; note: string; text: string }
  | Exclude<WaitingChange, { kind: 'changed' } | { kind: 'empty' }>;
/** Take a queued reply out of the outbox and hand its words back. */
export function cancelWaitingReply(attemptId: string): WaitingCancel {
  const current = attempts.get(attemptId);
  const race = raceOf(current);
  if (race) { holds.delete(attemptId); return race as WaitingCancel; }
  const record = current!;
  holds.delete(attemptId);
  changed({ host: record.host, lane: record.lane, note: record.note, attemptId,
    created: record.created, order: record.order, filing: record.filing,
    state: 'settled', outcome: 'failed', cancelled: true });
  return { kind: 'cancelled', host: record.host, lane: record.lane, note: record.note, text: wordsOf(record) };
}

/** The name he knows a machine by. Blank is the workspace server. */
export function machineName(host: string): string {
  if (!host.trim()) return 'Estate server';
  if (isHubHost(host)) return 'The hub';
  return hostLabel(host, useStore.getState().projects);
}

/** Why a reply waits, read live from the outbox and the lane, and whether the
 *  outbox could deliver it this moment. `ready` is what gates Send now. */
export interface WaitingState {
  why: string;
  ready: boolean;
  /** Present only when the reply's lane is gone from DMUX (see laneGoneWhy). */
  gone?: true;
}

/* A LANE THAT IS GONE (bugs-15 item 6). A reply to a lane closed out of DMUX,
 * archived, or whose machine's project was removed can never be sent, and it
 * used to sit in the list for ever: Cancel refused because the words had no
 * message field to go back to. So a gone lane is named here, once, and the
 * list offers a Cancel that puts the words on the clipboard instead
 * (lib/queuedReplyActions). Only the list reads this; the drain is unchanged.
 * A name held by two seats on one machine is ambiguous, not gone. */
export function laneGoneWhy(host: string, lane: string): string | null {
  const word = laneWords(lane, host);
  const projects = useStore.getState().projects;
  const seats = projects.filter((p) => hostKey(p) === host)
    .flatMap((p) => p.agents.filter((a) => a.workspace === lane).map((a) => ({ p, a })));
  if (seats.length === 0) return `${word} is no longer in SIMUX, so this reply cannot be sent.`;
  if (seats.every(({ p, a }) => a.archived || p.archived)) return `${word} is archived, so this reply cannot be sent.`;
  return null;
}

export function waitingReplyState(attemptId: string): WaitingState {
  const r = attempts.get(attemptId);
  if (!r || r.state === 'settled') return { why: 'It is no longer waiting.', ready: false };
  if (r.state !== 'queued') return { why: 'It is going in now.', ready: false };
  if (isHeld(attemptId)) return { why: 'Held while you edit it.', ready: false };
  const gone = laneGoneWhy(r.host, r.lane);
  if (gone) return { why: gone, ready: false, gone: true };
  /* MAY NOT HAVE SENT: the lane's own readiness decides whether Send now is
   * offered, and the sentence leads with what he must know first. */
  if (isUnsure(r)) {
    const lane = laneReadiness(r);
    return { why: `${MAY_NOT_HAVE_SENT} ${lane.ready ? 'Check the lane, then press Send now to send it once more, or Cancel.' : lane.why}`,
      ready: lane.ready };
  }
  const lane = laneWords(r.lane, r.host);
  for (const other of attempts.values()) {
    if (sameLane(r, other) && other.order < r.order && other.state !== 'settled' && !isUnsure(other)) {
      return { why: `Your earlier reply to ${lane} goes in first.`, ready: false };
    }
  }
  return laneReadiness(r);
}
/** Whether the lane itself could take this reply now, and if not why. */
function laneReadiness(r: ReplyAttemptRecord): WaitingState {
  const lane = laneWords(r.lane, r.host);
  const s = useStore.getState();
  const seat = seatForAddress(s.projects, r);
  const project = seat ? s.projects.find((p) => p.agents.some((a) => a.id === seat.id)) : undefined;
  const named = machineName(r.host);
  // Mid sentence the two fixed names read lower case; a project name keeps its own.
  const machine = named === 'Estate server' || named === 'The hub' ? named.toLowerCase() : named;
  if (!seat || !project) return { why: `${lane} is not set up in SIMUX on ${machine}.`, ready: false };
  if (s.hostPresence[hostKey(project)]?.kind === 'blind') {
    return { why: `${machine} is offline or cannot be reached.`, ready: false };
  }
  if (presenceOf(s, project, seat) === 'ABSENT') return { why: `${lane} is not running on ${machine}.`, ready: false };
  const pane = lanePane(s.projects, s.sessions, r);
  if (!pane) return { why: `${lane} is not open in SIMUX yet.`, ready: false };
  if (isUnsure(r)) return laneScreenReadiness(lane, pane) ?? { why: '', ready: true };
  return laneScreenReadiness(lane, pane)
    ?? (!mayDeliver(r) ? { why: `Waiting for ${lane} to take your last reply.`, ready: false }
      : { why: `${lane} can take it now. It goes in within a few seconds.`, ready: true });
}
/** The lane's screen, read for a reply: null when nothing on it is in the way. */
function laneScreenReadiness(lane: string, pane: string): WaitingState | null {
  const scan = paneScan(pane);
  if (!scan) return { why: `SIMUX has not read ${lane}'s screen yet.`, ready: false };
  if (scan.usageLimit) return { why: usageLimitSentence(lane, scan.usageLimit, true), ready: false };
  if (chromeActionable(scan)) return { why: `${lane} has a question of its own on screen.`, ready: false };
  if (chromeCopyMode(scan)) return { why: `${lane} is showing its history.`, ready: false };
  if (scan.composer !== 'empty' && scan.composer !== 'draft') {
    return { why: `SIMUX cannot read ${lane}'s message box yet.`, ready: false };
  }
  return null;
}

export type SendNowResult =
  | { kind: 'landed' }
  | { kind: 'waiting'; why: string }
  | Exclude<WaitingChange, { kind: 'changed' } | { kind: 'empty' }>;
/** Deliver one queued reply now, through the outbox's own drain and belts. */
export async function sendWaitingReplyNow(attemptId: string): Promise<SendNowResult> {
  let current = attempts.get(attemptId);
  const race = raceOf(current);
  if (race) return race as SendNowResult;
  const state = waitingReplyState(attemptId);
  if (!state.ready) return { kind: 'waiting', why: state.why };
  /* An agent instance that has decoded no listing yet types nothing and changes nothing (lib/reply `replyTyping`): the
   * reply keeps waiting as it stands, its may not have sent flag included. */
  if (replyTyping(current?.lane) === 'holds') return { kind: 'waiting', why: state.why };
  refusedAt.delete(attemptId);
  /* HIS ONE PRESS on a reply that may not have sent reads the lane's own record first, exactly as the outbox's own
   * look does, so his press never types it twice into the record: landed settles it, a stranded box gets its Enter,
   * and only a proved absence sends it again. */
  if (isUnsure(current)) {
    const end = await confirmUnsure(current as Extract<ReplyAttemptRecord, { state: 'queued' }>);
    if (end === 'landed') return { kind: 'landed' };
    if (end === 'old') return { kind: 'gone' };
    if (end === 'entered' || end === 'waiting') return { kind: 'waiting', why: MAY_NOT_HAVE_SENT };
    /* A lane whose record cannot be read at all (no Claude home this app can read): his press is the word, as
     * before, so its typing row and its flag go and it is an ordinary queued reply again from this press on. */
    if (end === 'unread' && isUnsure(attempts.get(attemptId))) {
      const { why: _why, unsure: _unsure, ...rest } = attempts.get(attemptId) as Extract<ReplyAttemptRecord, { state: 'queued' }>;
      const key = sentKey(rest);
      if (sent.get(key)?.phase === 'typing') sent.delete(key);
      confirming.delete(attemptId);
      changed({ ...rest });
    }
    current = attempts.get(attemptId);
  }
  /* ON A PRESS COPY his press files the reply and types nothing (the drain's own belt), and the drain has said where
   * it is. `landed` would have the list say it went in to the lane, so the answer is that it no longer waits. */
  const filesOnly = replyTyping(current?.lane) === 'files';
  await drain(current as Extract<ReplyAttemptRecord, { state: 'queued' }>);
  const after = attempts.get(attemptId);
  if (after?.state === 'settled') return after.outcome === 'delivered' && !filesOnly ? { kind: 'landed' } : { kind: 'gone' };
  /* THE SAME RECORD BACK means the drain never tried: the lane started a turn,
   * or went away, between the press and the drain. Its stored why is the
   * reason it was FIRST queued, possibly hours old, so the lane is read again.
   * A new queued record is this press's own refusal, and its why is current. */
  if (after === current) return { kind: 'waiting', why: waitingReplyState(attemptId).why };
  if (after?.state === 'queued') return { kind: 'waiting', why: after.why ?? waitingReplyState(attemptId).why };
  return after ? { kind: 'delivering' } : { kind: 'gone' };
}
/** Any change to any reply in the outbox. */
export function subscribeReplyOutbox(listener: () => void): () => void {
  outboxListeners.add(listener);
  return () => { outboxListeners.delete(listener); };
}
export function replyOutboxVersion(): number { return outboxVersion; }
export function queuedRepliesForTest(): readonly QueuedReply[] {
  return [...attempts.values()].filter((r) => r.state === 'queued').map((r) => ({
    host: r.host, lane: r.lane, note: r.note, attemptId: r.attemptId,
    framed: 'framed' in r ? r.framed! : '',
  }));
}
export function replyRetryArmedForTest(): boolean { return timer !== null; }
export async function tickForTest(fromWake = false): Promise<void> { await tick(fromWake); }
export function resetReplyQueueForTest(): void {
  const old = [...attempts.values()];
  attempts.clear(); refusedAt.clear(); waited.clear(); holds.clear(); sent.clear(); asides.clear(); deleted.clear(); sequence = 0;
  confirming.clear(); refiling.clear(); landing = LANDING;
  resetLaneTurnsForTest();
  storage = null; loaded = false;
  writing = Promise.resolve(); revision = 0; savedRevision = 0; ticking = false; syncTimer();
  old.forEach(announce);
  waited.clear();
}
