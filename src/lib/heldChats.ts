

import { mkdir, readFile, writeFile } from '@tauri-apps/plugin-fs';
import { useStore, type State } from '../store/useStore';
import {
  dropLaneChatSeed, FIRST_READ_BYTES, laneChatHeard, laneChatSnapshot, laneChatTail, onLaneChat, seedLaneChat,
  type LaneChatSnapshot, type LaneTranscriptRef,
} from './laneChatFollow';
import { chatEchoesFor, ECHOES_KEPT, onChatEcho } from './chatEcho';
import { sayKey } from './laneChat';
import { projectHost } from './lanes';
import { dmuxDir } from './persistence/projectFiles';
import { heldLaneTranscripts, restoreLaneTranscript } from './laneWork';
import { isTauri } from './pty';
import type { TranscriptTail } from './transcriptTail';

/** The folder under the app's own folder (lib/persistence/projectFiles `dmuxDir`, where every file write is granted). */
export const HELD_CHATS_DIR = 'held-chats';
/** The index's name in it. The version is in the content, so a later shape never reads this one. */
export const HELD_CHATS_INDEX = 'index.json';
/** The most lanes kept: a guard only; the bytes of every file together are the bound ({@link HELD_CHATS_BYTES_MOST}). */
export const HELD_CHATS_MAX_LANES = 256;
/** Every lane's file together, at most: 128 MiB (the silk brief, S3 change b). */
export const HELD_CHATS_BYTES_MOST = 128 * 1024 * 1024;
/** A settled chat's snapshot is written this soon after the last write of its file, never sooner. */
export const HELD_SNAP_SETTLE_MS = 2_000;
/** The most transcript bytes kept for one lane: what a first visit reads (lib/laneChatFollow). */
export const HELD_CHAT_BYTES = FIRST_READ_BYTES;
/** The least time between two writes of one lane's file. */
export const HELD_CHAT_WRITE_MS = 60_000;
/** How long a change waits before the files are looked at, so a burst of beats is one look. */
export const HELD_CHATS_SWEEP_MS = 1_000;

type Tail = Extract<TranscriptTail, { kind: 'tail' }>;

/** One lane in the index. */
export interface HeldChatEntry {
  host: string;
  lane: string;
  file: string;
  ref: LaneTranscriptRef;
  at: number;
}

const laneKey = (host: string, lane: string): string => `${host}\u0000${lane}`;

/** A file name for one lane: its name made safe, and a hash of its host and lane so two lanes never share a file. */
export function heldChatFile(host: string, lane: string): string {
  let h = 0x811c9dc5;
  for (const ch of laneKey(host, lane)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const safe = lane.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 48);
  return `${safe}-${h.toString(16).padStart(8, '0')}.json`;
}

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';

function refOf(v: unknown): LaneTranscriptRef | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  if (!isText(r.configDir) || !isText(r.sessionId) || !isText(r.transcript)) return null;
  if (r.previous !== undefined && (!Array.isArray(r.previous) || !r.previous.every(isText))) return null;
  return {
    configDir: r.configDir, sessionId: r.sessionId, transcript: r.transcript,
    ...(r.previous !== undefined ? { previous: r.previous as string[] } : {}),
  };
}

/** The index as stored, or none: anything this app cannot read whole is none. */
export function parseHeldChatsIndex(text: string): HeldChatEntry[] {
  try {
    const raw = JSON.parse(text) as { v?: unknown; lanes?: unknown };
    if (raw.v !== 1 || !Array.isArray(raw.lanes)) return [];
    const out: HeldChatEntry[] = [];
    for (const e of raw.lanes as Array<Record<string, unknown>>) {
      if (!e || typeof e !== 'object') return [];
      const ref = refOf(e.ref);
      if (typeof e.host !== 'string' || !isText(e.lane) || !isText(e.file) || ref === null
        || typeof e.at !== 'number' || !Number.isFinite(e.at)) return [];
      if (e.file !== heldChatFile(e.host, e.lane)) return [];
      out.push({ host: e.host, lane: e.lane, file: e.file, ref, at: e.at });
    }
    return out.slice(0, HELD_CHATS_MAX_LANES);
  } catch {
    return [];
  }
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.byteLength; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** One lane's file as stored, read against the entry that names it, or null. */
export function parseHeldChatFile(text: string, entry: HeldChatEntry): Tail | null {
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    if (raw.v !== 1 || raw.host !== entry.host || raw.lane !== entry.lane || raw.transcript !== entry.ref.transcript) return null;
    if (typeof raw.offset !== 'number' || !Number.isSafeInteger(raw.offset) || raw.offset < 0 || typeof raw.base64 !== 'string') return null;
    const bytes = fromBase64(raw.base64);
    if (bytes.byteLength === 0 || bytes.byteLength > HELD_CHAT_BYTES) return null;
    return { kind: 'tail', offset: raw.offset, size: raw.offset + bytes.byteLength, bytes };
  } catch {
    return null;
  }
}

/** One send of his the chat had not found in the transcript when its file was written, kept apart from the snapshot:
 *  never pruned (lib/heldChats {@link pruneHeldExchanges}) and never drawn from here (lib/composerOutbox owns delivery). */
export interface HeldPendingSend {
  id: string;
  words: string;
  at: number;
  replyTo: string | null;
  note: string | null;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const numOrNull = (v: unknown): boolean => v === null || isNum(v);
const strOrNull = (v: unknown): boolean => v === null || typeof v === 'string';

/** A turn as the snapshot keeps it, read as strictly as the shape the chat draws (lib/laneChat `ChatTurn`). */
function turnShaped(v: unknown): boolean {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const t = v as Record<string, unknown>;
  if (!isText(t.key) || !Array.isArray(t.rows) || !Array.isArray(t.lanes) || !Array.isArray(t.events) || !Array.isArray(t.answered)) {
    return false;
  }
  if (!numOrNull(t.endedAt) || !numOrNull(t.workedMs) || !numOrNull(t.startedAt) || typeof t.opener !== 'string') return false;
  if (t.you !== null) {
    const you = t.you as Record<string, unknown> | undefined;
    if (!you || typeof you.text !== 'string' || !isText(you.key) || !numOrNull(you.at) || !Array.isArray(you.images)
      || !strOrNull(you.replyTo) || !strOrNull(you.note)) return false;
  }
  return t.cross === null || (typeof t.cross === 'object' && !Array.isArray(t.cross));
}

/** One lane's snapshot as stored, read against the entry that names it, or null (an older file has none). */
export function parseHeldChatSnapshot(text: string, entry: HeldChatEntry): LaneChatSnapshot | null {
  try {
    const raw = JSON.parse(text) as { snap?: unknown; host?: unknown; lane?: unknown; transcript?: unknown };
    if (raw.host !== entry.host || raw.lane !== entry.lane || raw.transcript !== entry.ref.transcript) return null;
    const snap = raw.snap as Record<string, unknown> | undefined;
    if (!snap || snap.v !== 1 || snap.transcript !== entry.ref.transcript || !numOrNull(snap.cursor)) return null;
    if (!Array.isArray(snap.turns) || snap.turns.length === 0 || !snap.turns.every(turnShaped)) return null;
    if (!Array.isArray(snap.heard) || !numOrNull(snap.lastYouAt) || !numOrNull(snap.lastLineAt) || !numOrNull(snap.youSeenAt)) return null;
    if (snap.earlier !== null && snap.earlier !== 'show' && snap.earlier !== 'terminal') return null;
    if (typeof snap.settled !== 'boolean') return null;
    return snap as unknown as LaneChatSnapshot;
  } catch {
    return null;
  }
}

/** One lane's pending sends as stored, or none. */
export function parseHeldPendingSends(text: string, entry: HeldChatEntry): HeldPendingSend[] {
  try {
    const raw = JSON.parse(text) as { pending?: unknown; host?: unknown; lane?: unknown };
    if (raw.host !== entry.host || raw.lane !== entry.lane || !Array.isArray(raw.pending)) return [];
    return (raw.pending as unknown[]).filter((p): p is HeldPendingSend => {
      const r = p as Record<string, unknown> | null;
      return !!r && isText(r.id) && typeof r.words === 'string' && isNum(r.at) && strOrNull(r.replyTo) && strOrNull(r.note);
    });
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------------------------------------ the bound */

/** One exchange of his on this Mac's disk, as the bound counts it: the lane it is kept for, its own key, when it began,
 *  and the bytes it takes in its file. */
export interface HeldExchange {
  lane: string;
  key: string;
  at: number;
  bytes: number;
}

/**
 * THE BOUND, A PURE CHOICE: the exchanges to let go so every file together stays under `most` bytes, oldest first
 * across every lane (then by lane, then by key, so the same files always lose the same exchanges). `fixed` is what the
 * files hold besides their exchanges (the copies, the cursors, the pending sends, the words around them), which is never
 * let go. Answers `lane\u0001key` for each one let go.
 */
export function pruneHeldExchanges(exchanges: readonly HeldExchange[], fixed: number, most: number): Set<string> {
  let total = fixed + exchanges.reduce((n, e) => n + e.bytes, 0);
  const drop = new Set<string>();
  if (total <= most) return drop;
  const order = [...exchanges].sort((a, b) => a.at - b.at
    || (a.lane < b.lane ? -1 : a.lane > b.lane ? 1 : 0) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const e of order) {
    if (total <= most) break;
    drop.add(`${e.lane}\u0001${e.key}`);
    total -= e.bytes;
  }
  return drop;
}

/** When an exchange began, as the bound orders them: its turn's start, else his message, else its end. */
const exchangeAt = (turn: LaneChatSnapshot['turns'][number]): number => turn.startedAt ?? turn.you?.at ?? turn.endedAt ?? 0;

/* ------------------------------------------------------------------------------------------------ the disk */

let dirPath: string | null = null;
async function dir(): Promise<string> {
  if (dirPath === null) {
    const d = `${await dmuxDir()}/${HELD_CHATS_DIR}`;
    await mkdir(d, { recursive: true });
    dirPath = d;
  }
  return dirPath;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

async function readText(name: string): Promise<string | null> {
  try {
    return dec.decode(await readFile(`${await dir()}/${name}`));
  } catch {
    return null;
  }
}

async function writeText(name: string, text: string): Promise<number> {
  const bytes = enc.encode(text);
  await writeFile(`${await dir()}/${name}`, bytes);
  return bytes.byteLength;
}

/* ------------------------------------------------------------------------------------------------ the state */

let index: HeldChatEntry[] = [];
/** What each lane's file holds now (its transcript and range), and when it was written in this run. */
const written = new Map<string, string>();
const writtenAt = new Map<string, number>();
let restoring: Promise<number> | null = null;
/** What each lane's file keeps beside its copy (silk build S3): the snapshot and the pending sends written last, the
 *  signatures they were written with, and the file's bytes and exchanges, for the bound. */
const snapsKept = new Map<string, LaneChatSnapshot>();
const snapSigs = new Map<string, string>();
const pendingKept = new Map<string, HeldPendingSend[]>();


const pendingRestored = new Map<string, HeldPendingSend[]>();
const pendingSigs = new Map<string, string>();
const fileBytes = new Map<string, number>();
const fileExchanges = new Map<string, HeldExchange[]>();
let bytesMost = HELD_CHATS_BYTES_MOST;
let sweepTimer: ReturnType<typeof setTimeout> | null = null;
/** When the armed look is due, so a sooner one can take its place. */
let sweepDue = 0;
let sweeping = false;

const sig = (ref: LaneTranscriptRef, tail: Tail): string => `${ref.sessionId}|${ref.transcript}|${tail.offset}|${tail.bytes.byteLength}`;
/** A snapshot's signature: its exchanges, each by key, end and length, and whether it settled. */
const snapSig = (snap: LaneChatSnapshot | null): string => (snap === null ? '' : JSON.stringify([
  snap.settled, snap.earlier, snap.turns.map((t) => [t.key, t.endedAt, t.rows.length, JSON.stringify(t.rows[t.rows.length - 1] ?? null).length]),
]));
const pendingSig = (pending: readonly HeldPendingSend[]): string => JSON.stringify(pending.map((p) => [p.id, p.words.length, p.at]));

/** How far a transcript's stamp may run before the send's own, as the chat's echoes allow (components/simple/LaneChat). */
const PENDING_CLOCK_SLACK_MS = 60_000;

/** His sends the chat has not found in the transcript yet, for one lane, as the file keeps them: this run's echoes
 *  (lib/chatEcho, which end when the chat finds the row or he takes the send back), and before them those the file held
 *  when this run read it back, until the lane's chat reads their words. At most {@link ECHOES_KEPT}, newest kept. */
function pendingFor(host: string, lane: string, ref: LaneTranscriptRef): HeldPendingSend[] {
  const k = laneKey(host, lane);
  const now = chatEchoesFor(host, lane).map((e) => ({ id: e.id, words: e.words, at: e.at, replyTo: e.replyTo, note: e.note }));
  const heard = laneChatHeard(host, ref) ?? [];
  const restored = (pendingRestored.get(k) ?? []).filter((p) => {
    const match = sayKey(p.words);
    return !heard.some((h) => h.match === match && (h.at === null || h.at >= p.at - PENDING_CLOCK_SLACK_MS));
  });
  pendingRestored.set(k, restored);
  return [...restored, ...now].slice(-ECHOES_KEPT);
}

/** The exchanges one file holds, as the bound counts them. */
function exchangesOf(k: string, snap: LaneChatSnapshot | null): HeldExchange[] {
  return snap === null ? [] : snap.turns.map((t) => ({ lane: k, key: t.key, at: exchangeAt(t), bytes: JSON.stringify(t).length }));
}

/** One lane's file, as written: the copy, and beside it the snapshot and the pending sends. */
function fileText(host: string, lane: string, ref: LaneTranscriptRef, tail: Tail, snap: LaneChatSnapshot | null, pending: readonly HeldPendingSend[]): string {
  return JSON.stringify({
    v: 1, host, lane, transcript: ref.transcript, offset: tail.offset, base64: toBase64(tail.bytes),
    ...(snap !== null ? { snap } : {}), ...(pending.length > 0 ? { pending } : {}),
  });
}

/** How many lanes' copies are read at once after the selected lane's. */
export const HELD_RESTORE_GROUP = 6;

/** The key of the lane on screen, or null when none is. */
function selectedLaneKey(): string | null {
  const s = useStore.getState();
  for (const p of s.projects) {
    for (const a of p.agents) if (a.id === s.agent) return laneKey(projectHost(p), a.workspace);
  }
  return null;
}

/** Every lane he archived, or whose project he archived, by host and lane. */
function archivedLanes(s: Pick<State, 'projects'>): Set<string> {
  const out = new Set<string>();
  for (const p of s.projects) {
    for (const a of p.agents) if (p.archived || a.archived) out.add(laneKey(projectHost(p), a.workspace));
  }
  return out;
}

/**
 * READ WHAT WAS KEPT, once per run: every lane's transcript first (one small file), then each lane's copy, newest
 * first, handed to its follower. Answers how many copies were handed on.
 */
export function restoreHeldChats(): Promise<number> {
  if (restoring === null) {
    restoring = (async () => {
      const text = await readText(HELD_CHATS_INDEX);
      index = text === null ? [] : parseHeldChatsIndex(text);
      const archived = archivedLanes(useStore.getState());
      const live = index.filter((e) => !archived.has(laneKey(e.host, e.lane)));
      for (const e of live) restoreLaneTranscript(e.host, e.lane, e.ref);
      let handed = 0;
      const hand = async (e: HeldChatEntry): Promise<void> => {
        const body = await readText(e.file);
        const tail = body === null ? null : parseHeldChatFile(body, e);
        if (tail === null || body === null) return;
        const k = laneKey(e.host, e.lane);
        const snap = parseHeldChatSnapshot(body, e);
        const pending = parseHeldPendingSends(body, e);
        seedLaneChat(e.host, e.ref, tail, snap);
        written.set(k, sig(e.ref, tail));
        if (snap !== null) snapsKept.set(k, snap);
        snapSigs.set(k, snapSig(snap));
        pendingKept.set(k, pending);
        pendingRestored.set(k, pending);
        pendingSigs.set(k, pendingSig(pending));
        fileBytes.set(k, enc.encode(body).byteLength);
        fileExchanges.set(k, exchangesOf(k, snap));
        handed += 1;
      };
      /* THE LANE ON SCREEN FIRST AND ALONE, the rest in groups (speed pass, 17 Oct 2026): 51 reads one after another put
       * the selected lane's chat behind 50 others at launch. Its copy is read first, then the others six at a time, each
       * group handed on in its order. */
      const on = selectedLaneKey();
      const first = on === null ? undefined : live.find((e) => laneKey(e.host, e.lane) === on);
      if (first) await hand(first);
      const rest = live.filter((e) => e !== first);
      for (let i = 0; i < rest.length; i += HELD_RESTORE_GROUP) {
        await Promise.all(rest.slice(i, i + HELD_RESTORE_GROUP).map(hand));
      }
      return handed;
    })().catch(() => 0);
  }
  return restoring;
}



function schedule(ms: number): void {
  const due = Date.now() + ms;
  if (sweepTimer !== null) {
    if (sweepDue <= due) return;
    clearTimeout(sweepTimer);
  }
  sweepDue = due;
  sweepTimer = setTimeout(() => {
    sweepTimer = null;
    void sweepHeldChats();
  }, ms);
}

/**
 * THE 128 MiB BOUND OVER EVERY FILE (silk build S3, change b): past {@link HELD_CHATS_BYTES_MOST} the oldest exchanges
 * across every lane are let go ({@link pruneHeldExchanges}), each file rewritten from what it holds on disk with only
 * its snapshot cut (its copy, its cursor and its pending sends untouched), and the line above the oldest exchange left
 * kept says more lies before it. True when a file was rewritten.
 */
async function boundHeldChats(): Promise<boolean> {
  const kept = new Set(index.map((e) => laneKey(e.host, e.lane)));
  let total = 0;
  const all: HeldExchange[] = [];
  for (const [k, bytes] of fileBytes) {
    if (!kept.has(k)) continue;
    total += bytes;
    all.push(...(fileExchanges.get(k) ?? []));
  }
  const drop = pruneHeldExchanges(all, total - all.reduce((n, e) => n + e.bytes, 0), bytesMost);
  if (drop.size === 0) return false;
  let rewrote = false;
  for (const e of index) {
    const k = laneKey(e.host, e.lane);
    if (!(fileExchanges.get(k) ?? []).some((x) => drop.has(`${k}\u0001${x.key}`))) continue;
    const body = await readText(e.file);
    if (body === null) continue;
    try {
      const raw = JSON.parse(body) as Record<string, unknown>;
      const snap = parseHeldChatSnapshot(body, e);
      const turns = snap === null ? [] : snap.turns.filter((t) => !drop.has(`${k}\u0001${t.key}`));
      const next: LaneChatSnapshot | null = snap === null || turns.length === 0 ? null : { ...snap, turns, earlier: 'show' };
      const { snap: _old, ...rest } = raw;
      void _old;
      const bytes = await writeText(e.file, JSON.stringify(next === null ? rest : { ...rest, snap: next }));
      if (next !== null) snapsKept.set(k, next);
      else snapsKept.delete(k);
      snapSigs.set(k, snapSig(next));
      fileBytes.set(k, bytes);
      fileExchanges.set(k, exchangesOf(k, next));
      rewrote = true;
    } catch {
      /* A file that does not read whole is left; the next look tries again. */
    }
  }
  return rewrote;
}

/**
 * LOOK AT EVERY HELD LANE ONCE: write the file of each whose chat moved (at most once a minute, the first time in a run
 * at once; a settled chat or a pending send of his sooner), empty and drop each lane archived or past the bound, keep
 * every file together under its bound, and write the index when it changed.
 */
export async function sweepHeldChats(now = Date.now()): Promise<void> {
  if (sweeping) {
    schedule(HELD_CHATS_SWEEP_MS);
    return;
  }
  sweeping = true;
  try {
    await restoreHeldChats();
    const archived = archivedLanes(useStore.getState());
    let moved = false;
    let wait: number | null = null;
    for (const { host, lane, ref } of heldLaneTranscripts()) {
      const k = laneKey(host, lane);
      if (archived.has(k)) continue;
      const tail = laneChatTail(host, ref);
      if (tail === null || tail.bytes.byteLength > HELD_CHAT_BYTES) continue;
      const s = sig(ref, tail);
      /* The chat's snapshot now, or, for a chat nothing followed this run, the one its file already keeps. */
      const fresh = laneChatSnapshot(host, ref);
      const kept = snapsKept.get(k);
      const snap = fresh !== null && fresh.transcript === ref.transcript ? fresh
        : kept !== undefined && kept.transcript === ref.transcript ? kept : null;
      const ss = snapSig(snap);
      const pending = pendingFor(host, lane, ref);
      const ps = pendingSig(pending);
      const pendingMoved = (pendingSigs.get(k) ?? pendingSig([])) !== ps;
      const snapMoved = (snapSigs.get(k) ?? '') !== ss;
      if (written.get(k) === s && !snapMoved && !pendingMoved) continue;
      /* WHEN IT IS DUE (silk build S3): a send of his not yet in the transcript at once; a chat that settled within
       * HELD_SNAP_SETTLE_MS of the file's last write; anything else, the copy, at most once a minute. */
      const due = pendingMoved ? 0 : snapMoved && snap !== null && snap.settled ? HELD_SNAP_SETTLE_MS : HELD_CHAT_WRITE_MS;
      const since = now - (writtenAt.get(k) ?? -Infinity);
      if (since < due) {
        wait = Math.min(wait ?? Infinity, due - since);
        continue;
      }
      const file = heldChatFile(host, lane);
      const bytes = await writeText(file, fileText(host, lane, ref, tail, snap, pending));
      written.set(k, s);
      writtenAt.set(k, now);
      if (snap !== null) snapsKept.set(k, snap);
      else snapsKept.delete(k);
      snapSigs.set(k, ss);
      pendingKept.set(k, pending);
      pendingSigs.set(k, ps);
      fileBytes.set(k, bytes);
      fileExchanges.set(k, exchangesOf(k, snap));
      index = [{ host, lane, file, ref, at: now }, ...index.filter((e) => laneKey(e.host, e.lane) !== k)];
      moved = true;
    }
    const gone = index.filter((e, i) => i >= HELD_CHATS_MAX_LANES || archived.has(laneKey(e.host, e.lane)));
    for (const e of gone) {
      const k = laneKey(e.host, e.lane);
      await writeText(e.file, '');
      written.delete(k);
      for (const held of [snapsKept, snapSigs, pendingKept, pendingRestored, pendingSigs, fileBytes, fileExchanges]) held.delete(k);
      dropLaneChatSeed(e.host, e.ref);
      moved = true;
    }
    if (gone.length > 0) index = index.filter((e) => !gone.includes(e));
    if (await boundHeldChats()) moved = true;
    if (moved) await writeText(HELD_CHATS_INDEX, JSON.stringify({ v: 1, lanes: index }));
    if (wait !== null) schedule(wait + 50);
  } catch {
    /* A write that failed is tried again at the chat's next move. */
  } finally {
    sweeping = false;
  }
}

/** Keep each lane's last chat on this Mac for the life of the window; the answer stops it. In the app only. */
export function startHeldChats(): () => void {
  if (!isTauri()) return () => undefined;
  void restoreHeldChats();
  const offChat = onLaneChat(() => schedule(HELD_CHATS_SWEEP_MS));
  /* A send of his is kept on this Mac at once, apart from the snapshot (silk build S3). */
  const offEcho = onChatEcho(() => schedule(HELD_CHATS_SWEEP_MS));
  let archivedSig = [...archivedLanes(useStore.getState())].sort().join('\n');
  const offStore = useStore.subscribe((s) => {
    const next = [...archivedLanes(s)].sort().join('\n');
    if (next === archivedSig) return;
    archivedSig = next;
    schedule(HELD_CHATS_SWEEP_MS);
  });
  return () => {
    offChat();
    offEcho();
    offStore();
    if (sweepTimer !== null) clearTimeout(sweepTimer);
    sweepTimer = null;
  };
}

/** His sends a lane's file keeps apart (silk build S3, change b): never pruned, and never drawn from here, so the outbox
 *  that owns their delivery (lib/composerOutbox) can take them back after a restart. */
export function heldPendingSends(host: string, lane: string): readonly HeldPendingSend[] {
  return pendingKept.get(laneKey(host, lane)) ?? [];
}

/** The lanes whose chats this Mac kept, newest written first (lib/autoAttach reads the last ones he used from it). */
export function heldChatsRecent(): Array<{ host: string; lane: string }> {
  return index.map((e) => ({ host: e.host, lane: e.lane }));
}

/** Tests: the bound over every file in bytes; null puts {@link HELD_CHATS_BYTES_MOST} back. */
export function setHeldChatsBytesForTest(bytes: number | null): void {
  bytesMost = bytes ?? HELD_CHATS_BYTES_MOST;
}

/** Tests: forget this run's memory of the files, as a restart does; the files themselves stay. */
export function resetHeldChatsForTest(): void {
  index = [];
  written.clear();
  writtenAt.clear();
  for (const held of [snapsKept, snapSigs, pendingKept, pendingRestored, pendingSigs, fileBytes, fileExchanges]) held.clear();
  bytesMost = HELD_CHATS_BYTES_MOST;
  restoring = null;
  dirPath = null;
  if (sweepTimer !== null) clearTimeout(sweepTimer);
  sweepTimer = null;
  sweeping = false;
}
