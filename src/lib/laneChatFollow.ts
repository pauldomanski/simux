

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import {
  HIS_TURNS_MOST, HIS_TURNS_PATHS_MOST, readHisTurns, readTranscriptTail, TRANSCRIPT_TAIL_BYTES, type HisTurnAt,
  type TranscriptTail,
} from './transcriptTail';
import {
  CHAT_TURNS_KEPT, chatShows, DRAWN_TURNS_CAP, feedChatLines, firstTurnLine, freshChatScan, hisTurnsHeld, joinBefore,
  joinEarlier, laneChatModel, type ChatEarlier, type ChatHeard, type ChatHistory, type ChatScanState, type ChatTurn,
  type LaneChatModel,
} from './laneChat';
import { backgroundAllows, isBackground, onBackgroundChange } from './backgroundCadence';
import { noteJournal } from './bootJournal';
import { registerPageMemory } from './pageMemory';
import { laneTranscriptsNamedSince, laneTranscriptsSince, resetLaneTranscriptsForTest } from './laneWork';
import { whenReadsIdle } from './chatReads';
import { resetChatLastGoodForTest } from './chatLastGood';
import { readChatOpen, type ChatOpen, type OpenRange } from './chatOpen';
import { askChatProofs, chatProofsFor, onChatProofs } from './chatProofs';
import { rowVerdict } from './chatProvenance';
import type { LabSwitch } from './labSwitch';

/** The lane's live Claude session, as the dock's background block names it (lib/backgroundTypes `BgSession`). */
export interface LaneTranscriptRef {
  configDir: string;
  sessionId: string;
  transcript: string;
  /** The other session transcripts beside it, newest first (`SP`): where the lane's earlier sessions may be. Each is
   *  read only when its head names the same lane as the live one's. */
  previous?: readonly string[];
}

export type LaneChatRead =
  | { kind: 'reading' }
  | {
    kind: 'ready'; model: LaneChatModel; lastLineAt: number | null; youSeenAt: number | null;
    /** The follower this read came from, so "Show earlier" can ask it for more ({@link showEarlierChat}). */
    key?: string;
    /** The history read is still looking for his turns: none of his is held, and the walk has neither reached the
     *  lane's start nor spent its budget ({@link seekingHis}). The chat draws its loading line then, never "Nothing has
     *  been said here lately.", which is true only once the read has looked. */
    seeking?: boolean;
    /** How many of his turns this read shows: the chat's own, or more after "Show earlier". */
    show?: number;
    /** Where the lane changed runtime, from its sessions (lib/laneThread). Absent on a lane that never moved. */
    switches?: readonly LabSwitch[];
  }
  | { kind: 'unavailable'; detail: string };

/** How often an open chat asks for new lines. */
export const FOLLOW_MS = 2_000;
/** Ranges read back to back in one beat when the file grew by more than one range. */
const CATCH_UP_RANGES = 4;
/** The most bytes one chat's history may read, the first range and the lane's earlier sessions included: 16 MB. His
 *  newest message stood 14.2 MB back in the twite lane's live transcript on 9 Oct 2026 (2 MB until then). */
export const HISTORY_BYTES = 16 * 1024 * 1024;
/** The head of an earlier session read to learn whose it is: its `agent-name` row is the second line. */
export const HEAD_BYTES = 8 * 1024;


export const FIRST_READ_BYTES = 64 * 1024;

interface Follower {
  host: string;
  ref: LaneTranscriptRef;
  cursor: number | null;
  buffer: string;
  decoder: TextDecoder;
  scan: ChatScanState;
  read: LaneChatRead;
  lastLineAt: number | null;
  /** When this follower last saw a new message of his arrive, on this Mac's clock, so a send the chat drew at once
   *  gives way to the transcript's own row without comparing two machines' clocks. */
  youSeenAt: number | null;
  busy: boolean;
  /** When the last beat went out, so a background beat waits thirty seconds (lib/backgroundCadence). */
  beatAt: number;
  readers: number;
  timer: ReturnType<typeof setInterval> | null;
  /** Moves on every restart, so an earlier range asked for before one is dropped when it answers. */
  gen: number;
  /** The first byte of the first whole line the scan holds; null before the first read. */
  head: number | null;
  /** The lowest byte read. The bytes from here to `head` are `back`: part of a line whose start is not read yet. */
  reach: number;
  back: Uint8Array;
  /** The whole lines from `head` to the scan's first turn of his (all of them while none has come), kept so an earlier
   *  range can be joined to them; `leadChars` counts them, and past the budget they are let go (`leadLost`). */
  lead: string[];
  leadChars: number;
  leadOpen: boolean;
  leadLost: boolean;
  /** Bytes read for this transcript's history, the first range included. */
  spent: number;
  /** His turns the chat draws: {@link CHAT_TURNS_KEPT}, and that many more for each "Show earlier". */
  show: number;
  /** An earlier range is being read. */
  backBusy: boolean;
  /** How many earlier ranges have joined, which names the keys of the next one's turns. */
  joins: number;
  /** The transcript the earlier ranges come from: the live one, then each earlier session of the lane in turn. */
  source: string;
  /** The live transcript's own lane name (its `agent-name` row), once a line has carried it. */
  agent: string | null;
  /** How many of `ref.previous` have been looked at. */
  chainAt: number;
  /** The last {@link FIRST_READ_BYTES} read from the live end, and the byte of the file they start at: what
   *  lib/heldChats keeps on this Mac, so the chat draws at once after a restart (speed pass S4). */
  win: Uint8Array;
  winAt: number;
  /** Started from the copy on this Mac: its first beat reads on from where the copy ends (see {@link beat}). */
  seeded: boolean;
  /** THE CHAT THE TRANSCRIPT BEFORE DREW (a handoff), drawn above this one's own turns until its own fill the chat.
   *  `skipped`: it is an older session's, and a session between was never read here, so the history read still reads
   *  that one before the carried turns count as held. */
  carry: {
    model: LaneChatModel; lastLineAt: number | null; youSeenAt: number | null; skipped: boolean;
    /** The follower it came from: while it is held, its latest read is what is carried (the send proof's later
     *  checks may read on in the session before, lib/confirmedDraft `recheckQueued`), so a row of his it reads late
     *  is drawn in its place above the new session's turns. */
    source: Follower | null;
  } | null;
  /** A carry was offered once, so a later render never offers another. */
  carried: boolean;
  /** THE WALK FOR HIS TURNS ({@link walkBack}): 'on' until the host cannot walk at all, or fails {@link WALK_FAULTS}
   *  times running (`walkFaults`); then the history is read back range by range as before. */
  walk: 'on' | 'off';
  walkFaults: number;
  /** The turns of his the last walk named and the chat has not read yet, newest first, the transcripts its turns name
   *  (the paths handed, then the sessions it listed in the lane's folder itself), whether more may lie before the oldest
   *  of them, and where it stopped when it ran out of its budget first (the next walk goes on from there). */
  found: {
    turns: HisTurnAt[]; paths: string[]; more: boolean;
    cursor: { path: string; before: number; bound: number } | null;
  } | null;
  /** Walks running that found nothing of his and went on from where the last one stopped ({@link WALK_EMPTY_MOST}). */
  walkEmpty: number;
  /** The walk found the chat holds every turn of his the lane's sessions hold ('start'), or could go no further
   *  ('spent'); null while it may find more. */
  reached: 'start' | 'spent' | null;
  /** The bytes fed into the scan since its last restart: what the byte bound on chats held off screen counts
   *  ({@link IDLE_HELD_BYTES}). */
  fed: number;
  /** A FIRST VISIT IN ONE TRIP (silk build S3): the reply that opened this chat carried its walk and its newest turn,
   *  so the history read for his earlier turns waits until this moment, one beat on, and the link stays free for his
   *  next press ({@link readEarlier}); 0 when nothing waits. */
  historyFrom: number;
  /** When this follower's last history read stopped short of what the chat wants (a fault, a restart, off screen), so
   *  the next one's journal line says how long it waited ({@link historyJournal}); null after one that finished. */
  historyStopAt: number | null;
  /** Why the history read in flight stopped short, said by the step that stopped it; null while none has. */
  stopWhy: string | null;
}

const followers = new Map<string, Follower>();
/** THE COPIES ON THIS MAC, by follower key, not yet taken by a follower (speed pass S4, lib/heldChats). */
const seeds = new Map<string, Extract<TranscriptTail, { kind: 'tail' }>>();
/** HIS LAST EXCHANGES ON THIS MAC beside each copy (silk build S3, change b), by follower key, taken with it. */
const snaps = new Map<string, LaneChatSnapshot>();
/** WHAT A FOLLOWER LET GO OFF SCREEN KEPT OF HIS VIEW ({@link IDLE_HELD_BYTES}), by follower key, taken back with its copy
 *  in `seeds`: how many of his turns the chat drew (a "Show earlier" he pressed stays pressed), and the times the chat
 *  reads the lane's quiet from, so the chat he comes back to is the one he left. */
const keptViews = new Map<string, { show: number; lastLineAt: number | null; youSeenAt: number | null }>();
/** Moves on a wake that names no follower (a test reset): every reader reads again. */
let version = 0;
/** Moves on each wake of one follower, by its key: a chat redraws for its own transcript's change, never for another's. */
const keyVersions = new Map<string, number>();
/** Every wake, for the readers that watch the whole (lib/heldChats). */
const subs = new Set<() => void>();
/** The chats on screen, by the follower key each reads. */
const keyedSubs = new Map<string, Set<() => void>>();

/** A follower's read moved. Only the chats that read this one hear it, and everything that watches the whole. */
function wake(key?: string): void {
  if (key === undefined) {
    version += 1;
    subs.forEach((cb) => cb());
    keyedSubs.forEach((set) => set.forEach((cb) => cb()));
    return;
  }
  keyVersions.set(key, (keyVersions.get(key) ?? 0) + 1);
  subs.forEach((cb) => cb());
  keyedSubs.get(key)?.forEach((cb) => cb());
}

function wakeOf(f: Follower, seen: Set<Follower> = new Set()): void {
  seen.add(f);
  wake(laneChatKey(f.host, f.ref));
  /* A chat that carries this one's turns across a handoff draws them again (`carriedModel`). */
  for (const c of followers.values()) {
    if (c.carry?.source !== f || seen.has(c) || c.read.kind !== 'ready') continue;
    c.read = ready(c);
    wakeOf(c, seen);
  }
}

export function laneChatKey(host: string, ref: LaneTranscriptRef): string {
  return `${host}\u0000${ref.configDir}\u0000${ref.transcript}`;
}

function linesFrom(tail: Extract<TranscriptTail, { kind: 'tail' }>, f: Follower): string[] {
  let bytes = tail.bytes;
  const restarted = f.cursor === null || tail.offset !== f.cursor;
  if (restarted) {
    /* A history read in flight is thrown away by this restart (its gen moves): the journal says so, once. */
    if (f.backBusy) historyJournal(f, 'history read restart: the scan started over under a read in flight');
    f.buffer = '';
    f.decoder = new TextDecoder();
    f.scan = freshChatScan();
    f.gen += 1;
    f.lead = [];
    f.leadChars = 0;
    f.leadOpen = true;
    f.leadLost = false;
    f.spent = tail.bytes.byteLength;
    f.show = CHAT_TURNS_KEPT;
    f.reach = tail.offset;
    f.back = new Uint8Array();
    f.source = f.ref.transcript;
    f.chainAt = 0;
    f.found = null;
    f.reached = null;
    f.walkFaults = 0;
    f.walkEmpty = 0;
    f.fed = 0;
    if (tail.offset > 0) {
      const newline = bytes.indexOf(10);
      f.back = newline === -1 ? bytes : bytes.slice(0, newline + 1);
      bytes = newline === -1 ? new Uint8Array() : bytes.slice(newline + 1);
    }
    f.head = tail.offset + f.back.byteLength;
  }
  f.cursor = tail.offset + tail.bytes.byteLength;
  f.fed += tail.bytes.byteLength;
  f.buffer += f.decoder.decode(bytes, { stream: true });
  const lines = f.buffer.split('\n');
  f.buffer = lines.pop() ?? '';
  return lines.filter((line) => line.trim() !== '');
}

/** Keep the last {@link FIRST_READ_BYTES} of the live end: a range after a restart replaces it, a range that carries on
 *  from the cursor joins it. */
function keepWindow(f: Follower, tail: Extract<TranscriptTail, { kind: 'tail' }>, restarted: boolean): void {
  if (!restarted && tail.bytes.byteLength === 0) return;
  let win = tail.bytes;
  let at = tail.offset;
  if (!restarted && f.win.byteLength > 0) {
    win = new Uint8Array(f.win.byteLength + tail.bytes.byteLength);
    win.set(f.win);
    win.set(tail.bytes, f.win.byteLength);
    at = f.winAt;
  }
  if (win.byteLength > FIRST_READ_BYTES) {
    at += win.byteLength - FIRST_READ_BYTES;
    win = win.slice(win.byteLength - FIRST_READ_BYTES);
  }
  f.win = win;
  f.winAt = at;
}

/** His latest message's key in the scan, which moves when a new one arrives. */
function yours(scan: ChatScanState): string {
  for (let i = scan.turns.length - 1; i >= 0; i -= 1) {
    const turn = scan.turns[i];
     
    if (turn.also.length > 0) return turn.also[turn.also.length - 1].you.key;
    if (turn.you !== null) return turn.you.key;
  }
  return '';
}

/** Keep lines before the scan's first turn of his, inside the budget. */
function keepLead(f: Follower, lines: readonly string[]): void {
  if (f.leadLost) return;
  for (const line of lines) {
    f.lead.push(line);
    f.leadChars += line.length;
  }
  if (f.leadChars > HISTORY_BYTES) {
    f.lead = [];
    f.leadChars = 0;
    f.leadLost = true;
  }
}

/** The lane a transcript's lines name in their `agent-name` row, or null when none of them is one. */
export function agentNameOf(lines: readonly string[]): string | null {
  for (const line of lines) {
    if (!line.includes('"agent-name"')) continue;
    try {
      const row = JSON.parse(line) as { type?: unknown; agentName?: unknown };
      if (row.type === 'agent-name' && typeof row.agentName === 'string' && row.agentName !== '') return row.agentName;
    } catch {
      /* a line cut in two by a range: not this one */
    }
  }
  return null;
}

/** Learn the live transcript's own lane name from the first line that carries it. */
function noteAgent(f: Follower, lines: readonly string[]): void {
  if (f.agent === null && f.source === f.ref.transcript) f.agent = agentNameOf(lines);
}

/** COULD THIS LINE OPEN A TURN: a user row that is not a tool's result, or a message taken in mid turn. A range with
 *  none is the middle of a turn whose start lies further back, and is kept as it is until that start is read. */
function mayOpen(line: string): boolean {
  return (line.includes('"type":"user"') && !line.includes('"tool_use_id"')) || line.includes('"queued_command"');
}

/** New lines from the live end, into the scan, keeping the ones before its first turn of his. */
function feedLive(f: Follower, lines: string[]): void {
  noteAgent(f, lines);
  const seq0 = f.scan.seq;
  feedChatLines(f.scan, lines);
  if (!f.leadOpen) return;
  const at = firstTurnLine(f.scan, seq0);
  keepLead(f, at === null ? lines : lines.slice(0, at));
  if (at !== null) f.leadOpen = false;
}

/** An earlier session of the lane may still be read: the live transcript named its lane, and the dock named a file
 *  not looked at yet. */
function chainLeft(f: Follower): boolean {
  return f.agent !== null && f.chainAt < (f.ref.previous?.length ?? 0);
}

function historyOf(f: Follower): ChatHistory {
  if (f.head === null || f.reached === 'start' || (f.reach === 0 && !chainLeft(f) && !walkLeft(f))) return 'start';
  if (f.reached === 'spent') return 'spent';
  return f.spent < HISTORY_BYTES && !f.leadLost ? 'more' : 'spent';
}

/**
 * THE HISTORY READ'S JOURNAL (late history, 26 Oct 2026; ~/scratch/dmux/late-history-20261026/CAUSE.md): one line for
 * each read's start, its stop and a restart under it, into lib/bootJournal's file by its normal queue and never into
 * the boot overlay's words. Nothing per beat, per range or per turn, so a chat that reads well writes two lines a visit.
 * The next walk reads them to confirm or drop the lead that a stopped read waits for a background beat. ALL MACS: lines
 * in the app's own data folder, by the path the journal already resolves on every Mac.
 */
function journalLine(key: string, word: string): void {
  try {
    noteJournal(key, word);
  } catch {
    /* A journal that throws must never cost the chat anything. */
  }
}

function historyJournal(f: Follower, word: string): void {
  journalLine('chat-history', `${f.ref.sessionId.slice(0, 8)} ${word}`);
}

/** Whether the window was in background when a line was written: the journal's own words for it. */
function windowWords(): string {
  return isBackground() ? 'in background' : 'in foreground';
}

function seconds(ms: number): string {
  return (Math.max(0, ms) / 1000).toFixed(1);
}

function ready(f: Follower): LaneChatRead {
  /* HIS BY PROOF (lib/chatProvenance): the lane's records of his sends, read once and again for a row they could not
   * prove (lib/chatProofs); while none could be read every row is judged by its shape, as before. */
  const own = laneChatModel(f.scan, { show: f.show, history: historyOf(f), proofs: chatProofsFor(f.host, f.agent) });
  askChatProofs(f.host, f.agent, own.unprovedAt ?? null);
  return {
    kind: 'ready',
    model: f.carry === null ? own : withCarry(f, own),
    lastLineAt: f.lastLineAt,
    youSeenAt: f.youSeenAt,
    key: laneChatKey(f.host, f.ref),
    seeking: seekingHis(f),
    show: f.show,
  };
}

/**
 * STILL LOOKING FOR HIS TURNS (walk A, take tb86fca5, 26 Oct 2026 00:43Z, the Fixes lane on 9b56fe79): the follower
 * holds none of his turns, its own or carried, and its history read will go on by itself: earlier bytes remain
 * ({@link historyOf} 'more'), the walk has not answered that it reached the start or spent its budget (`reached`), and
 * no carry already stands for the start. Read whether or not the chat is on screen: a chat read off screen (a warm read,
 * a copy from this Mac) goes on reading the moment it mounts. ALL MACS: pure state of this follower, on every Mac alike.
 */
function seekingHis(f: Follower): boolean {
  if (hisTurnsHeld(f.scan) > 0 || (f.carry !== null && hisIn(carriedModel(f).turns) > 0)) return false;
  return f.reached === null && !f.scan.trimmed && historyOf(f) === 'more' && !carryReachesStart(f);
}

/* A lane's records came: every chat that reads that lane draws again with them. */
onChatProofs((host, lane) => {
  followers.forEach((f) => {
    if (f.host !== host || f.agent !== lane || f.read.kind !== 'ready') return;
    f.read = ready(f);
    wakeOf(f);
  });
});

/** What a follower carries now: the latest read of the follower it came from while that one is held, else the chat
 *  it drew when the carry was made. */
function carriedModel(f: Follower): LaneChatModel {
  const source = f.carry?.source ?? null;
  if (source !== null && source.read.kind === 'ready' && followers.get(laneChatKey(source.host, source.ref)) === source) {
    return source.read.model;
  }
  return f.carry!.model;
}

const hisIn = (turns: readonly ChatTurn[]): number => turns.reduce((n, turn) => n + (turn.you !== null ? 1 : 0), 0);

/** The carried turns this follower still draws above its own: those its own read does not hold (`keys`), newest first,
 *  up to the number of his turns its own (`ownHis`) leave room for, and whether older ones were left out. */
function carriedTurns(f: Follower, keys: ReadonlySet<string>, ownHis: number): { turns: ChatTurn[]; cut: boolean } {
  if (f.carry === null) return { turns: [], cut: false };
  const pool = carriedModel(f).turns.filter((turn) => !keys.has(turn.key));
  const room = Math.max(0, f.show - ownHis);
  let start = pool.length;
  let his = 0;
  for (let i = pool.length - 1; i >= 0 && his < room; i -= 1) {
    start = i;
    if (pool[i].you !== null) his += 1;
  }
  return { turns: pool.slice(start), cut: start > 0 };
}

/** THE MODEL WITH THE CHAT CARRIED ACROSS A HANDOFF: before anything of its own is read, the old chat as it was drawn;
 *  after, its turns above this transcript's own, his messages heard in both, and everything else (the live line, the
 *  queue, the task list, the question) this transcript's own. Once its own turns fill the chat the carry is let go. */
function withCarry(f: Follower, own: LaneChatModel): LaneChatModel {
  const carry = { ...f.carry!, model: carriedModel(f) };
  if (f.head === null) return carry.model;
  if (hisIn(own.turns) >= f.show) {
    f.carry = null;
    return own;
  }
  const { turns: kept, cut } = carriedTurns(f, new Set(own.turns.map((turn) => turn.key)), hisIn(own.turns));
  if (kept.length === 0) return own;
  let turns = [...kept, ...own.turns];
  /* Nothing lies before the carried turns: this transcript is read from its first byte, and the chat carried had
   * reached the start of its own (its line above the oldest turn said nothing). */
  const atStart = !cut && !carry.skipped && carry.model.earlier === null && f.reach === 0 && f.source === f.ref.transcript;
  if (turns.length > DRAWN_TURNS_CAP) turns = turns.slice(turns.length - DRAWN_TURNS_CAP);
  const heardKeys = new Set(own.heard.map((h) => h.key));
  const heard: ChatHeard[] = [...carry.model.heard.filter((h) => !heardKeys.has(h.key)), ...own.heard];
  return {
    ...own,
    turns,
    heard: heard.slice(Math.max(0, heard.length - CARRIED_HEARD)),
    lastYouAt: own.lastYouAt ?? carry.model.lastYouAt,
    earlier: cut ? 'show' : atStart ? null : own.earlier ?? carry.model.earlier,
  };
}

/** The carry already reaches back to where the lane's chat starts: this transcript is read from its first byte, every
 *  carried turn is drawn, and the chat carried had nothing before it. No history read can add a turn. */
function carryReachesStart(f: Follower): boolean {
  if (f.carry === null || f.carry.skipped || f.head === null || f.reach > 0 || f.source !== f.ref.transcript
    || carriedModel(f).earlier !== null) return false;
  return !carriedFromScan(f).cut;
}

/** His messages kept for the echoes to find across a handoff: as many as one scan keeps (lib/laneChat). */
const CARRIED_HEARD = 40;

/** His turns the carry stands for in the history read: only once this transcript is read to its first byte and the
 *  read has not gone on into an earlier session, so a session read from its middle reads its own earlier part first. */
function carriedHis(f: Follower): number {
  if (f.carry === null || f.carry.skipped || f.head === null || f.reach > 0 || f.source !== f.ref.transcript) return 0;
  return hisIn(carriedFromScan(f).turns);
}

/** {@link carriedTurns} read off the scan itself (its turns carry the keys the model draws them by), so the history
 *  read's checks on every beat build no model of their own. */
function carriedFromScan(f: Follower): { turns: ChatTurn[]; cut: boolean } {
  return carriedTurns(f, new Set(f.scan.turns.map((turn) => turn.key)), Math.min(hisTurnsHeld(f.scan), f.show));
}



function wantsEarlier(f: Follower): boolean {
  return f.readers > 0 && f.head !== null && (f.reach > 0 || chainLeft(f) || walkLeft(f)) && f.spent < HISTORY_BYTES
    && !f.leadLost && f.reached === null && !f.scan.trimmed && !carryReachesStart(f)
    && hisTurnsHeld(f.scan) + carriedHis(f) < f.show;
}



let historyRunner: Follower | null = null;
const historyWaiting = new Set<Follower>();
/** Chats whose history read waits out a first visit's beat (`historyFrom`), each with one timer at most. */
const historyHeld = new WeakSet<Follower>();

/** The history slot came free: start the next waiting follower whose chat is on screen. */
function nextHistory(): void {
  if (historyRunner !== null) return;
  for (const w of historyWaiting) {
    if (w.readers <= 0) continue;
    historyWaiting.delete(w);
    if (wantsEarlier(w) && !w.backBusy) {
      void readEarlier(w);
      return;
    }
  }
}

/**
 * ONE EARLIER RANGE, JOINED BEFORE THE SCAN. The bytes of the line the range starts inside wait in `back` for the range
 * before it; every whole line after it is read, with the kept lead, into a scan of its own whose turns join before the
 * later ones. Its own lines before its first turn of his become the new lead.
 */
function takeEarlier(f: Follower, chunk: Uint8Array, from: number): void {
  f.fed += chunk.byteLength;
  const joined = new Uint8Array(chunk.byteLength + f.back.byteLength);
  joined.set(chunk, 0);
  joined.set(f.back, chunk.byteLength);
  f.reach = from;
  let start = 0;
  if (from > 0) {
    const newline = joined.indexOf(10);
    if (newline === -1) {
      f.back = joined;
      return;
    }
    start = newline + 1;
  }
  f.back = joined.slice(0, start);
  const pieces = new TextDecoder().decode(joined.subarray(start)).split('\n');
  /* The last piece is the empty one after the last line's own break, or (when the first range began inside one line
   * longer than a range) the start of a line that runs on past the scan's first: never a whole line. */
  pieces.pop();
  const read = pieces.filter((line) => line.trim() !== '');
  noteAgent(f, read);
  const lines = [...read, ...f.lead];
  f.head = from + start;
  /* The middle of a long turn: nothing here can open one, so it waits whole for the range that holds its start. */
  if (!read.some(mayOpen)) {
    f.lead = [];
    f.leadChars = 0;
    keepLead(f, lines);
    return;
  }
  f.joins += 1;
  const earlier = freshChatScan(`e${f.joins}.`);
  feedChatLines(earlier, lines);
  const at = firstTurnLine(earlier, 0);
  /* A forked session holds the rows of the one it came from, with their own uuids: a turn already held stays once. */
  if (f.source !== f.ref.transcript) {
    const held = new Set(f.scan.turns.map((turn) => turn.key));
    earlier.turns = earlier.turns.filter((turn) => !held.has(turn.key));
  }
  joinEarlier(f.scan, earlier, f.source === f.ref.transcript);
  f.lead = [];
  f.leadChars = 0;
  keepLead(f, at === null ? lines : lines.slice(0, at));
  if (at !== null) f.leadOpen = false;
}

/**
 * THE LANE'S SESSION BEFORE THIS ONE: the next file the dock named whose head names the same lane as the live
 * transcript's, read from its end. False when none is left, or a read failed (a later beat asks again).
 */
async function chainBack(f: Follower, gen: number): Promise<boolean> {
  const named = f.ref.previous ?? [];
  while (f.chainAt < named.length) {
     
    if (f.readers <= 0) return false;
    const path = named[f.chainAt];
    if (path === f.ref.transcript || path === f.source) {
      f.chainAt += 1;
      continue;
    }
    const head = await readTranscriptTail(f.host, f.ref.configDir, path, 0, HEAD_BYTES, true);
    if (gen !== f.gen) return false;
    if (head.kind !== 'tail' || head.offset !== 0) return false;
    f.chainAt += 1;
    f.spent += head.bytes.byteLength;
    if (agentNameOf(new TextDecoder().decode(head.bytes).split('\n')) !== f.agent) continue;
    f.source = path;
    f.reach = head.size;
    f.back = new Uint8Array();
    return true;
  }
  return false;
}

/** Read earlier ranges, newest first, while the chat wants one; each joins and is drawn as it comes. Only while this
 *  follower holds the one history slot ({@link historyRunner}); otherwise it waits its turn. */
async function readEarlier(f: Follower): Promise<void> {
  if (f.backBusy || !wantsEarlier(f)) return;
  /* ONE TRIP, THEN THE REST A BEAT LATER (silk build S3, change a): a chat the host opened in one reply holds his last
   * exchange already, so the read for his earlier turns starts one beat on, and nothing else of this lane crosses his
   * link in the moments after his press. His own "Show earlier" never waits ({@link showEarlierChat}). */
  if (f.historyFrom > Date.now()) {
    /* One wait per chat, however many beats ask in the meantime. */
    if (historyHeld.has(f)) return;
    historyHeld.add(f);
    const gen = f.gen;
    setTimeout(() => {
      historyHeld.delete(f);
      if (gen !== f.gen || followers.get(laneChatKey(f.host, f.ref)) !== f) return;
      if (f.historyFrom <= Date.now()) f.historyFrom = 0;
      void readEarlier(f);
    }, f.historyFrom - Date.now());
    return;
  }
  f.historyFrom = 0;
  if (historyRunner !== null && historyRunner !== f) {
    historyWaiting.add(f);
    return;
  }
  historyRunner = f;
  historyWaiting.delete(f);
  f.backBusy = true;
  const gen = f.gen;
  f.stopWhy = null;
  historyJournal(f, `history read start ${windowWords()}${f.historyStopAt === null ? ''
    : `, ${seconds(Date.now() - f.historyStopAt)} s after the last one stopped short`}`);
  try {
    while (gen === f.gen && wantsEarlier(f)) {
      /* His turns found where the bytes are, and only their ranges read; a walk refused for good falls through to the
       * read back below on the next pass. */
      if (walking(f)) {
        if ((await walkBack(f, gen)) === 'stop') return;
        continue;
      }
      if (f.reach === 0) {
        if (!(await chainBack(f, gen))) {
          if (gen === f.gen) {
            f.read = ready(f);
            wakeOf(f);
          }
          f.stopWhy = 'an earlier session could not be read';
          return;
        }
        continue;
      }
      const want = Math.min(TRANSCRIPT_TAIL_BYTES, f.reach, HISTORY_BYTES - f.spent);
      const from = f.reach - want;
      const tail = await readTranscriptTail(f.host, f.ref.configDir, f.source, from, want, true);
      if (gen !== f.gen) return;
      /* A fault, or a file that no longer holds those bytes: keep what is drawn, and a later beat asks again. */
      if (tail.kind !== 'tail' || tail.offset !== from || tail.bytes.byteLength < want) {
        f.stopWhy = 'a range read fell short';
        return;
      }
      f.spent += want;
      takeEarlier(f, tail.bytes.subarray(0, want), from);
      f.read = ready(f);
      wakeOf(f);
    }
  } finally {
    f.backBusy = false;
    if (historyRunner === f) historyRunner = null;
    /* ONE LINE FOR ITS STOP, with why: done, or short of what the chat wants (the next start says how long it waited). */
    let why: string;
    if (gen !== f.gen) why = followers.get(laneChatKey(f.host, f.ref)) === f ? 'the scan started over' : 'the chat was let go';
    else if (f.readers <= 0) why = 'off screen';
    else if (!wantsEarlier(f)) why = 'done';
    else why = f.stopWhy ?? 'stopped';
    f.historyStopAt = why === 'done' ? null : Date.now();
    historyJournal(f, `history read stop: ${why} ${windowWords()}${seekingHis(f) ? ', none of his found yet' : ''}`);
    /* A read that stopped looking without a step that drew again (a walk with nothing, then its budget or the start)
     * says so now, so the loading line never outlives the search. */
    if (f.read.kind === 'ready' && (f.read.seeking === true) !== seekingHis(f)) {
      f.read = ready(f);
      wakeOf(f);
    }
    nextHistory();
  }
}

/* ------------------------------------------------------------------------------------------------
 * HIS LAST WORDS, HOWEVER FAR BACK (ask d5e054; the header above): the walk on the host, and the ranges it names
 * --------------------------------------------------------------------------------------------- */

/** A walk that fails this many times running is given up for this transcript, and its history read back as before. */
const WALK_FAULTS = 3;
/** A walk that runs out of its budget before it finds a turn of his goes on from where it stopped, this many times
 *  running at most (each walks up to 256 MiB on the host, doccache.rs `HIS_TURNS_BYTES_MOST`, so 4 GiB of a lane's
 *  sessions with nothing of his); then the chat says its earlier messages are in the terminal. */
export const WALK_EMPTY_MOST = 16;
/** A turn of his up to one range long is read whole. */
const TURN_WHOLE = TRANSCRIPT_TAIL_BYTES;
/** A longer one: its head, which holds his message (64 KB, or his whole row when longer), and its tail, which holds the
 *  lane's answer to it; the steps between are never read. One range for the two. */
const TURN_HEAD = FIRST_READ_BYTES;
const TURN_TAIL = TRANSCRIPT_TAIL_BYTES - FIRST_READ_BYTES;

/** The walk is how this follower reads its history while the host has not refused it, a handoff carry or none. A carry
 *  holds the chat of a session before this one (often none of his turns at all, when what this Mac held of it was a
 *  64 KB copy), and the walk goes back from this transcript's head newest first, so every turn it reads is newer than the
 *  carried ones it has not reached, or is one of them: those take the carried turn's place by its key (`withCarry`). */
function walking(f: Follower): boolean {
  return f.walk === 'on';
}

/** The transcripts a walk starts with: the live one, then the lane's earlier sessions the dock names, newest first. The
 *  host lists the lane's folder itself past the last of them (ship BT), so these only save it the listing. */
function walkPaths(f: Follower): string[] {
  return [f.ref.transcript, ...(f.ref.previous ?? []).filter((path) => path !== f.ref.transcript)].slice(0, HIS_TURNS_PATHS_MOST);
}

/** What a walk going on from `path` is handed, and which of them it begins in: the dock's names when `path` is one of
 *  them, else the live transcript and `path` (a session the host listed itself), past which it lists the folder again. */
function walkFrom(f: Follower, path: string): { paths: string[]; from: number } {
  const named = walkPaths(f);
  const at = named.indexOf(path);
  return at !== -1 ? { paths: named, from: at } : { paths: [f.ref.transcript, path], from: 1 };
}

/** The walk may still name a turn of his: one it named is unread, more may lie before them, or it has not yet looked
 *  before where the chat holds (in the live transcript, or in the lane's earlier sessions the dock says are there). */
function walkLeft(f: Follower): boolean {
  if (!walking(f) || f.reached !== null) return false;
  if (f.found !== null) return f.found.turns.length > 0 || f.found.more;
  if (f.reach > 0 || f.source !== f.ref.transcript || (f.ref.previous ?? []).some((path) => path !== f.ref.transcript)) {
    return true;
  }
  

  return hisTurnsHeld(f.scan) === 0 && (f.carry === null || hisIn(carriedModel(f).turns) === 0);
}

/** The whole lines of a range: one that starts inside a line drops that line's end, and the last piece (a line the range
 *  cut, or the empty piece after the last break) is never a whole line. */
function wholeLines(bytes: Uint8Array, inside: boolean): string[] {
  let from = 0;
  if (inside) {
    const newline = bytes.indexOf(10);
    if (newline === -1) return [];
    from = newline + 1;
  }
  const pieces = new TextDecoder().decode(bytes.subarray(from)).split('\n');
  pieces.pop();
  return pieces.filter((line) => line.trim() !== '');
}

/** The ranges one turn of his is read by, from his row's first byte to `to`: whole, or its head and its tail. */
function turnRanges(turn: HisTurnAt, to: number): Array<[number, number]> {
  if (to - turn.start <= TURN_WHOLE) return [[turn.start, to]];
  const headEnd = Math.max(turn.start + TURN_HEAD, turn.rowEnd);
  const tailFrom = to - TURN_TAIL;
  return headEnd >= tailFrom ? [[turn.start, to]] : [[turn.start, headEnd], [tailFrom, to]];
}

/** The bytes [from, to) of one transcript, read range by range; null on a fault, a file that no longer holds them, or a
 *  restart. Each range counts toward the history budget. */
async function readSpan(f: Follower, path: string, from: number, to: number, gen: number): Promise<Uint8Array | null> {
  const out = new Uint8Array(to - from);
  let at = from;
  while (at < to) {
    const want = Math.min(TRANSCRIPT_TAIL_BYTES, to - at);
    const range = await readTranscriptTail(f.host, f.ref.configDir, path, at, want, true);
    if (gen !== f.gen) return null;
    if (range.kind !== 'tail' || range.offset !== at || range.bytes.byteLength < want) return null;
    out.set(range.bytes.subarray(0, want), at - from);
    f.spent += want;
    at += want;
  }
  return out;
}

/** A walk's answer the follower can trust: newest first, each turn below the one before it, none in a transcript before
 *  the one the walk began in, and none in that one past the byte it was asked to stay below. */
function inOrder(turns: readonly HisTurnAt[], from: number, before: number): boolean {
  let last: HisTurnAt | null = null;
  for (const turn of turns) {
    if (turn.file < from || (turn.file === from && turn.end > before)) return false;
    if (last !== null && (turn.file < last.file || (turn.file === last.file && turn.end > last.start))) return false;
    last = turn;
  }
  return true;
}

/**
 * ONE STEP OF THE WALK: ask the host where his newest turns lie before what the chat holds when no turn it named is left
 * unread, then read the newest unread one and join it, so it is drawn at once. 'moved' when the chat holds more than
 * before (or learned there is nothing more), 'stop' on a fault or a restart (what is drawn stays, and a later beat asks
 * again), 'off' when the host cannot walk (the next pass reads the ranges back as before).
 */
async function walkBack(f: Follower, gen: number): Promise<'moved' | 'stop' | 'off'> {
  if (f.found === null || f.found.turns.length === 0) {
    /* From below the oldest turn the chat holds, or from where the last walk ran out of its budget. */
    const go = f.found?.cursor ?? null;
    const { paths, from } = walkFrom(f, go?.path ?? f.source);
    const before = go?.before ?? f.reach + f.back.byteLength;
    const bound = go?.bound ?? null;
    const want = Math.min(HIS_TURNS_MOST, Math.max(1, f.show - hisTurnsHeld(f.scan)) + CHAT_TURNS_KEPT);
    const walked = await readHisTurns(f.host, f.ref.configDir, paths, from, before, want, bound);
    if (gen !== f.gen) return 'stop';
    if (walked.kind !== 'turns' || !inOrder(walked.turns, from, bound ?? before)) {
      f.walkFaults += 1;
      if ((walked.kind === 'unavailable' && walked.lasting) || f.walkFaults >= WALK_FAULTS) {
        f.walk = 'off';
        return 'off';
      }
      f.stopWhy = walked.kind === 'turns' ? 'the walk answered out of order' : 'the walk was unavailable';
      return 'stop';
    }
    f.walkFaults = 0;
    f.spent += walked.bytes;
    const files = walked.files ?? paths;
    const cursor = walked.cursor === null ? null
      : { path: files[walked.cursor.file], before: walked.cursor.before, bound: walked.cursor.bound };
    f.found = { turns: [...walked.turns], paths: files, more: walked.more, cursor };
    if (walked.turns.length === 0) {
      

      if (walked.more && cursor !== null && f.walkEmpty < WALK_EMPTY_MOST) {
        f.walkEmpty += 1;
        return 'moved';
      }
      /* Nothing more of his in any session of the lane's; or walks that ran out of time or budget too often. */
      f.reached = walked.more ? 'spent' : 'start';
      f.read = ready(f);
      wakeOf(f);
      return 'moved';
    }
    f.walkEmpty = 0;
  }
  const turn = f.found.turns[0];
  const path = f.found.paths[turn.file];
  const before = f.reach + f.back.byteLength;
  /* His turn runs on into what the chat holds (the walk stopped at the byte it was given): it joins the lines the chat
   * keeps before its first turn, as an earlier range does. */
  const joined = path === f.source && turn.end >= before;
  const ranges = turnRanges(turn, joined ? before : turn.end);
   
  if (f.readers <= 0) return 'stop';
  

  const read = await Promise.all(ranges.map(([from, to]) => readSpan(f, path, from, to, gen)));
  const parts = read.filter((bytes): bytes is Uint8Array => bytes !== null);
  if (parts.length !== ranges.length) {
    f.stopWhy = 'a range of his turn fell short';
    return 'stop';
  }
  if (gen !== f.gen || f.found?.turns[0] !== turn) return 'stop';
  f.found.turns.shift();
  joinTurn(f, path, turn, parts, joined);
  if (f.found.turns.length === 0 && !f.found.more) f.reached = 'start';
  f.read = ready(f);
  wakeOf(f);
  return 'moved';
}

/* ------------------------------------------------------------------------------------------------
 * A FIRST VISIT IN ONE TRIP (silk build S3, change a; lib/chatOpen): the first read, the walk and his newest turn
 * --------------------------------------------------------------------------------------------- */

/** An open that fails this many times running for one host is given up for that host this run, and its chats are read
 *  as before (a first range, then the walk). */
const OPEN_FAULTS = 3;
/** Hosts whose core cannot answer the one trip (an older core, a preview), and each host's faults running. */
const openRefused = new Set<string>();
const openFaults = new Map<string, number>();

/**
 * ASK FOR THE ONE TRIP: the transcript's last 64 KB, the walk below them and his newest turn, in one reply; null when the
 * host cannot answer it now, so the first read is today's range read. A host refused for good, or one whose walk is off
 * for this transcript, is never asked.
 */
async function openFirst(f: Follower): Promise<Extract<ChatOpen, { kind: 'open' }> | null> {
  if (openRefused.has(f.host) || !walking(f)) return null;
  const answer = await readChatOpen(f.host, f.ref.configDir, walkPaths(f), f.show);
  if (answer.kind === 'open') {
    openFaults.delete(f.host);
    return answer;
  }
  const faults = (openFaults.get(f.host) ?? 0) + 1;
  openFaults.set(f.host, faults);
  if (answer.lasting || faults >= OPEN_FAULTS) openRefused.add(f.host);
  return null;
}

/** His newest turn's bytes as the open sent them, read against where the walk found the turn: the whole turn up to
 *  `to`, or his row and the turn's end, or (only for a turn that runs on into what the chat holds, whose answer the tail
 *  carries) his row alone, `partial`. Null for anything else, and the history read reads the turn as it always did. */
function openTurnParts(
  ranges: readonly OpenRange[], turn: HisTurnAt, to: number, joined: boolean,
): { bytes: Uint8Array[]; partial: boolean } | null {
  if (ranges.length === 0 || ranges.some((r) => r.file !== turn.file)) return null;
  const [head, end] = ranges;
  if (head.from !== turn.start || head.to < turn.rowEnd || head.to > to) return null;
  if (end === undefined) {
    if (head.to === to) return { bytes: [head.bytes], partial: false };
    return joined ? { bytes: [head.bytes], partial: true } : null;
  }
  if (end.from <= head.to || end.to !== to) return null;
  return { bytes: [head.bytes, end.bytes], partial: false };
}

/**
 * TAKE THE ONE TRIP'S WALK AND ITS NEWEST TURN, after its tail went in as a first read: the walk is the follower's
 * `found`, exactly as {@link walkBack} would have set it from its own call, and the newest turn joins as walkBack joins
 * it, so the chat draws his last exchange from this one reply. The read for his earlier turns waits one beat
 * (`historyFrom`). True when the chat holds more than before or learned where its start is.
 */
function tookOpen(f: Follower, open: Extract<ChatOpen, { kind: 'open' }>): boolean {
  const walked = open.walk;
  if (walked === null) return false;
  const before = f.reach + f.back.byteLength;
  if (!inOrder(walked.turns, 0, before)) return false;
  f.walkFaults = 0;
  f.spent += walked.bytes + open.ranges.reduce((n, r) => n + r.bytes.byteLength, 0);
  const files = walked.files ?? walkPaths(f);
  const cursor = walked.cursor === null ? null
    : { path: files[walked.cursor.file], before: walked.cursor.before, bound: walked.cursor.bound };
  f.found = { turns: [...walked.turns], paths: files, more: walked.more, cursor };
  f.historyFrom = Date.now() + FOLLOW_MS;
  if (walked.turns.length === 0) {
    /* As walkBack: a walk that ran out of its budget with nothing goes on from where it stopped; else the start. */
    if (walked.more && cursor !== null) f.walkEmpty += 1;
    else f.reached = walked.more ? 'spent' : 'start';
    return true;
  }
  f.walkEmpty = 0;
  const turn = f.found.turns[0];
  const path = files[turn.file];
  const joined = path === f.source && turn.end >= before;
  const parts = openTurnParts(open.ranges, turn, joined ? before : turn.end, joined);
  if (parts === null) return true;
  f.found.turns.shift();
  joinTurn(f, path, turn, parts.bytes, joined, parts.partial);
  if (f.found.turns.length === 0 && !f.found.more) f.reached = 'start';
  return true;
}

/**
 * ONE TURN OF HIS, READ WHERE THE WALK FOUND IT, JOINED BEFORE THE SCAN. Its head is fed to a scan of its own; when its
 * tail was read apart, the bytes between were not, and the walk proved no turn opens in them, so the run was still going
 * where the tail begins whatever its head's last row said (a prompt there once the run had ended would have opened a
 * turn), and the tail follows. A turn that runs on into what the chat holds takes the kept lines after it, with the
 * lane's run as the walk found it at that byte, and joins as an earlier range does (lib/laneChat `joinEarlier`); any
 * other stands before every turn the scan holds (lib/laneChat `joinBefore`). The chat now holds from his row's first byte.
 *
 * THE APP'S OWN RULE JUDGES EVERY TURN THE WALK NAMES, HERE AND ONLY HERE: its lines go through lib/laneChat
 * `feedChatLines`, which decides what is his (`isHumanRow`, `notHisMessage`, `estateLine`). The host's walk (its
 * `opener`, ported from that rule and held equal to it by tests/hisTurnsRule.script.test.ts) only says where to read. A
 * turn it names that the app holds is not his (a rule the server cannot know, such as a send record on this Mac) is read,
 * drawn as nothing, and the walk goes on to the next.
 */
function joinTurn(
  f: Follower, path: string, turn: HisTurnAt, parts: readonly Uint8Array[], joined: boolean, partial = false,
): void {
  const head = wholeLines(parts[0], false);
  if (path === f.ref.transcript && f.source === f.ref.transcript) noteAgent(f, head);
  f.joins += 1;
  f.fed += parts.reduce((n, part) => n + part.byteLength, 0);
  const earlier = freshChatScan(`w${f.joins}.`);
  feedChatLines(earlier, head);
  if (parts.length > 1) {
    earlier.ended = false;
    feedChatLines(earlier, wholeLines(parts[1], true));
  }
  if (joined) {
    /* The bytes between what was read and what the chat holds were not read (a tail apart, or, from the one trip, his
     * row alone): the run is as the walk found it at that byte. */
    if (parts.length > 1 || partial) earlier.ended = turn.ended;
    feedChatLines(earlier, f.lead);
  }
  /* A forked session holds the rows of the one it came from, with their own uuids: a turn already held stays once. */
  if (path !== f.ref.transcript) {
    const held = new Set(f.scan.turns.map((t) => t.key));
    earlier.turns = earlier.turns.filter((t) => !held.has(t.key));
  }
  if (joined) joinEarlier(f.scan, earlier, path === f.ref.transcript);
  else joinBefore(f.scan, earlier);
  f.source = path;
  f.reach = turn.start;
  f.head = turn.start;
  f.back = new Uint8Array();
  f.lead = [];
  f.leadChars = 0;
  f.leadOpen = false;
  f.leadLost = false;
  const named = (f.ref.previous ?? []).indexOf(path);
  if (named !== -1) f.chainAt = Math.max(f.chainAt, named + 1);
}

async function beat(f: Follower, most = CATCH_UP_RANGES): Promise<void> {
  if (f.busy) return;
  f.busy = true;
  f.beatAt = Date.now();
  try {
    let moved = false;
    for (let i = 0; i < most; i += 1) {
       
      const limit = f.cursor === null ? FIRST_READ_BYTES : TRANSCRIPT_TAIL_BYTES;
      /* A FIRST READ IS THE ONE TRIP (silk build S3, change a): those 64 KB, the walk below them and his newest turn in
       * one reply ({@link openFirst}); a host that cannot answer it is read as before. */
      const open = f.cursor === null ? await openFirst(f) : null;
      const tail = open !== null ? open.tail
        : await readTranscriptTail(f.host, f.ref.configDir, f.ref.transcript, f.cursor, limit, true);
      if (tail.kind !== 'tail') {
        /* Never read: say so once (the chat shows the terminal). Read before: keep what is drawn. */
        if (f.read.kind === 'reading' || (f.read.kind === 'unavailable' && f.read.detail !== tail.detail)) {
          f.read = { kind: 'unavailable', detail: tail.detail };
          wakeOf(f);
        }
        return;
      }
      /* A CHAT STARTED FROM THE COPY ON THIS MAC (speed pass S4) reads on from where the copy ends. A file that moved on
       * by more than a range since is read afresh from its end, as a first visit reads it, not caught up range by
       * range; the copy's rows stay drawn until that read answers. */
      if (f.seeded) {
        f.seeded = false;
        if (f.cursor !== null && tail.offset === f.cursor && tail.size - f.cursor > TRANSCRIPT_TAIL_BYTES) {
          f.cursor = null;
          continue;
        }
      }
      const first = f.read.kind !== 'ready';
      const restarted = f.cursor === null || tail.offset !== f.cursor;
      const lines = linesFrom(tail, f);
      keepWindow(f, tail, restarted);
      if (lines.length > 0) {
        const before = yours(f.scan);
        feedLive(f, lines);
        f.lastLineAt = Date.now();
        if (yours(f.scan) !== before) f.youSeenAt = Date.now();
      }
      if (lines.length > 0 || first) moved = true;
      if (open !== null && tookOpen(f, open)) moved = true;
      if (moved) f.read = ready(f);
      if (tail.offset + tail.bytes.byteLength >= tail.size || tail.bytes.byteLength === 0) break;
    }
    if (moved) wakeOf(f);
    if (wantsEarlier(f)) void readEarlier(f);
  } finally {
    f.busy = false;
  }
}

/** Start following one transcript for one reader; the answer stops that reader's share of it. */
/**
 * THE FOLLOWER FOR ONE TRANSCRIPT, made the first time it is asked for. A transcript with a copy on this Mac (speed pass
 * S4, lib/heldChats) is made from it, through the same path a first read takes, so its chat reads ready at once and the
 * first beat carries on from the copy's end.
 */
function followerFor(host: string, ref: LaneTranscriptRef): Follower {
  const key = laneChatKey(host, ref);
  const held = followers.get(key);
  if (held) return held;
  const f: Follower = {
    host, ref, cursor: null, buffer: '', decoder: new TextDecoder(), scan: freshChatScan(),
    read: { kind: 'reading' }, lastLineAt: null, youSeenAt: null, busy: false, beatAt: 0, readers: 0, timer: null,
    gen: 0, head: null, reach: 0, back: new Uint8Array(), lead: [], leadChars: 0, leadOpen: true, leadLost: false,
    spent: 0, show: CHAT_TURNS_KEPT, backBusy: false, joins: 0, source: ref.transcript, agent: null, chainAt: 0,
    win: new Uint8Array(), winAt: 0, seeded: false, carry: null, carried: false,
    walk: 'on', walkFaults: 0, found: null, reached: null, walkEmpty: 0, fed: 0, historyFrom: 0,
    historyStopAt: null, stopWhy: null,
  };
  followers.set(key, f);
  const seed = seeds.get(key);
  if (seed) {
    seeds.delete(key);
    /* A follower let go while idle comes back as he left it: its view, kept beside the copy, goes back on before the
     * chat is drawn (takeSeed). */
    takeSeed(f, seed, keptViews.get(key), snaps.get(key) ?? null);
    keptViews.delete(key);
    snaps.delete(key);
  }
  return f;
}

/** Start a follower that has read nothing from the copy on this Mac: the copy's rows, the window kept, the chat ready.
 *  A follower let go off screen ({@link IDLE_HELD_BYTES}) brings back the view it kept: the first read above set the
 *  turns drawn back to five, so what he had opened is put back before the chat is drawn, and history reads on to it as
 *  for any "Show earlier". */
function takeSeed(
  f: Follower,
  seed: Extract<TranscriptTail, { kind: 'tail' }>,
  view?: { show: number; lastLineAt: number | null; youSeenAt: number | null },
  snap: LaneChatSnapshot | null = null,
): void {
  feedLive(f, linesFrom(seed, f));
  keepWindow(f, seed, true);
  if (view !== undefined) {
    f.show = Math.min(Math.max(f.show, view.show), DRAWN_TURNS_CAP);
    f.lastLineAt = view.lastLineAt;
    f.youSeenAt = view.youSeenAt;
  }
  if (snap !== null) carrySnapshot(f, snap);
  f.read = ready(f);
  f.seeded = true;
}




/** His exchanges a snapshot keeps: the last five the chat drew. */
export const SNAPSHOT_EXCHANGES = CHAT_TURNS_KEPT;



export interface LaneChatSnapshot {
  v: 1;
  /** The transcript it was read from, and the byte the follower had read to. */
  transcript: string;
  cursor: number | null;
  /** His last exchanges, oldest first, as the chat drew them. */
  turns: ChatTurn[];
  heard: ChatHeard[];
  lastYouAt: number | null;
  lastLineAt: number | null;
  youSeenAt: number | null;
  /** What the chat said above the oldest exchange kept. */
  earlier: ChatEarlier;
  /** The newest turn had ended when it was taken: the chat settled. */
  settled: boolean;
}

/** A turn with the bytes of his pictures let go (their file stays, lib/laneChat `ChatPicture.path`). */
function withoutPictureBytes(turn: ChatTurn): ChatTurn {
  if (turn.you === null || turn.you.images.length === 0) return turn;
  return {
    ...turn,
    you: { ...turn.you, images: turn.you.images.map((p) => (p.src.startsWith('data:') ? { ...p, src: '' } : p)) },
  };
}

/** What one transcript's chat would keep on this Mac now, or null before it has read or drawn an exchange of his. */
export function laneChatSnapshot(host: string, ref: LaneTranscriptRef): LaneChatSnapshot | null {
  /* Only a chat followed this run answers: lib/heldChats keeps what its file holds for every other one, its bound's
   * cuts included. */
  const f = followers.get(laneChatKey(host, ref));
  if (f === undefined || f.read.kind !== 'ready') return null;
  /* Only the follower's OWN turns are held: f.read.model also folds in turns carried in from an older chat, and a held
   * chat that kept them would file them under this transcript and draw them again at the next start. */
  const model = laneChatModel(f.scan, { show: f.show, history: historyOf(f) });
  /* HIS EXCHANGES ONLY: the lane's latest update is a turn the chat draws too ('turn'), but it is none of his, and the
   * snapshot holds his last exchanges alone (the update is drawn again once the chat's own read reaches it). */
  const his = model.turns.filter((turn) => turn.you !== null && chatShows(turn) === 'turn');
  if (his.length === 0) return null;
  const kept = his.slice(Math.max(0, his.length - SNAPSHOT_EXCHANGES));
  return {
    v: 1,
    transcript: ref.transcript,
    cursor: f.cursor,
    turns: kept.map(withoutPictureBytes),
    heard: model.heard.slice(Math.max(0, model.heard.length - CARRIED_HEARD)),
    lastYouAt: model.lastYouAt,
    lastLineAt: f.lastLineAt,
    youSeenAt: f.youSeenAt,
    earlier: his.length > kept.length ? 'show' : model.earlier,
    settled: !model.open,
  };
}

/** The chat a snapshot draws before anything of its own is read: its exchanges, and nothing at work. */
function snapshotModel(snap: LaneChatSnapshot): LaneChatModel {
  return {
    turns: snap.turns, live: null, open: false, stalled: false, ask: null, lastYouAt: snap.lastYouAt, since: null,
    activity: '', tasks: [], queued: [], waiting: [], working: null, goal: '', plan: null, steps: null, said: null,
    waitOn: null, finished: null, turnSince: null, heard: snap.heard, earlier: snap.earlier,
  };
}

/**
 * A SNAPSHOT IS JUDGED BY TODAY'S RULE (the journeys press of 25 Oct 2026 05:47Z, step 03 on 9adb76845, the Fixes lane).
 * A snapshot keeps the turns as the build that wrote it drew them. One written before HIS BY PROOF (lib/chatProvenance,
 * 24 Oct) held the capacity actor's seat move row of 23 Oct, a paste of task notifications, as his message; this build
 * drew it as his in the very render he pressed, then its own read reached that row, judged it a machine's and drew it as
 * nothing, and the chat was left with only "Show earlier". So each kept turn is judged again here by the rule used where
 * no record can judge (its shape): a seat move line or another lane's message alone is never carried as his. ALL MACS:
 * the snapshot is this Mac's own file, judged by the same pure rule on every Mac.
 */
function snapshotJudgedNow(snap: LaneChatSnapshot): LaneChatSnapshot {
  const turns = snap.turns.filter((turn) => turn.you !== null && rowVerdict(turn.you.text, null, null).side === 'his');
  return turns.length === snap.turns.length ? snap : { ...snap, turns };
}

/**
 * DRAW HIS LAST EXCHANGES FROM THE SNAPSHOT, through the carry a handoff uses (`withCarry`): above what the copy's own
 * bytes hold, each exchange once by its key, until this transcript's own read fills the chat, when it is let go. A
 * snapshot of another transcript, or one whose every exchange the copy already holds, carries nothing; once carried, no
 * handoff's carry takes its place (`carried`).
 */
function carrySnapshot(f: Follower, held: LaneChatSnapshot): void {
  const snap = snapshotJudgedNow(held);
  if (snap.transcript !== f.ref.transcript || f.carry !== null || snap.turns.length === 0) return;
  const own = new Set(f.scan.turns.map((turn) => turn.key));
  if (snap.turns.every((turn) => own.has(turn.key)) || hisTurnsHeld(f.scan) >= f.show) return;
  f.carry = { model: snapshotModel(snap), lastLineAt: snap.lastLineAt, youSeenAt: snap.youSeenAt, skipped: false, source: null };
  f.carried = true;
  if (f.lastLineAt === null) f.lastLineAt = snap.lastLineAt;
  if (f.youSeenAt === null) f.youSeenAt = snap.youSeenAt;
}

/**
 * A COPY OF A TRANSCRIPT'S LAST BYTES FROM THIS MAC (speed pass S4): lib/heldChats hands back what it kept before a
 * restart. It is taken by the transcript's follower when one is first made, and ignored once one exists.
 */
export function seedLaneChat(
  host: string, ref: LaneTranscriptRef, tail: Extract<TranscriptTail, { kind: 'tail' }>, snap: LaneChatSnapshot | null = null,
): void {
  const key = laneChatKey(host, ref);
  const f = followers.get(key);
  if (f) {
    /* A FOLLOWER STILL ON ITS FIRST READ TAKES THE COPY (speed pass, 17 Oct 2026): the selected lane's chat mounts before
     * the copy is read back, and its first read is an ssh away, so the copy is drawn now and the read, when it lands,
     * replaces it as it would a seeded chat's. One that has read, or has been seeded, is left as it is. */
    if ((f.read.kind === 'reading' || f.carry !== null) && f.cursor === null && f.head === null && !f.seeded) {
      takeSeed(f, tail, undefined, snap);
      /* Only this transcript's chat redraws, and the readers of the whole (the chat wave's per key wake). */
      wakeOf(f);
    }
    return;
  }
  seeds.set(key, tail);
  if (snap !== null) snaps.set(key, snap);
  else snaps.delete(key);
}

/** Drop a copy no follower has taken (an archived lane's, lib/heldChats). */
export function dropLaneChatSeed(host: string, ref: LaneTranscriptRef): void {
  seeds.delete(laneChatKey(host, ref));
  snaps.delete(laneChatKey(host, ref));
  keptViews.delete(laneChatKey(host, ref));
}

/**
 * WHAT TO KEEP ON THIS MAC FOR ONE TRANSCRIPT (speed pass S4): the last {@link FIRST_READ_BYTES} of its live end as one
 * range, or the copy itself while nothing has followed it this run; null before a chat has read it.
 */
export function laneChatTail(host: string, ref: LaneTranscriptRef): Extract<TranscriptTail, { kind: 'tail' }> | null {
  const key = laneChatKey(host, ref);
  const f = followers.get(key);
  if (!f) return seeds.get(key) ?? null;
  if (f.read.kind !== 'ready' || f.win.byteLength === 0) return null;
  return { kind: 'tail', offset: f.winAt, size: f.winAt + f.win.byteLength, bytes: f.win };
}



export const IDLE_HELD_BYTES = 96 * 1024 * 1024;
/** What one follower is counted at, at most: its history budget and a catch up beat's ranges. Its scan keeps no more
 *  than the drawn cap of turns however long it was followed (lib/laneChat), so the bytes it was fed past this are let
 *  go with the turns they made. */
const FOLLOWER_BYTES_MOST = HISTORY_BYTES + CATCH_UP_RANGES * TRANSCRIPT_TAIL_BYTES;
/** The most copies kept for chats let go, newest kept: about 8 MB. */
export const SEEDS_KEPT = 128;
/** A follower mid read when the bound came due is looked at again this much later. */
const BOUND_RETRY_MS = 1_000;
let idleBytesMost = IDLE_HELD_BYTES;
/** Each follower no chat reads, by key, with the order its last reader left in (the smallest left longest ago). */
const idleSince = new Map<string, number>();
let idleSeq = 0;
let boundRetry: ReturnType<typeof setTimeout> | null = null;

/** The bytes one follower holds, as the bound counts them. */
function heldBytes(f: Follower): number {
  return Math.min(f.fed, FOLLOWER_BYTES_MOST) + f.win.byteLength + f.back.byteLength + f.leadChars;
}

/** WHAT THE LANE CHAT READERS HOLD, for the page memory line (lib/pageMemory, task 1028). Read only, never changes a
 *  follower: how many there are, how many no chat reads (`idle`), the bytes the bound counts, and what their scans keep
 *  (turns, the agent's blocks, monitor events, other lanes' messages with the characters of their text, and the
 *  once-only keys). A walk of the scans, cheap at a few dozen followers. */
export function laneChatMemory(): {
  readers: number; idle: number; heldBytes: number; turns: number; blocks: number; events: number; lanes: number;
  lanesChars: number; noted: number;
} {
  const out = { readers: 0, idle: 0, heldBytes: 0, turns: 0, blocks: 0, events: 0, lanes: 0, lanesChars: 0, noted: 0 };
  for (const f of followers.values()) {
    out.readers += 1;
    if (f.readers <= 0) out.idle += 1;
    out.heldBytes += heldBytes(f);
    for (const turn of f.scan.turns) {
      out.turns += 1;
      out.blocks += turn.done.length;
      out.events += turn.events.length;
      out.lanes += turn.lanes.length;
      for (const note of turn.lanes) out.lanesChars += note.text.length + note.body.length + note.title.length;
      out.noted += turn.noted.size;
    }
  }
  return out;
}
registerPageMemory('laneChat', () => laneChatMemory());

function stopEvict(key: string): void {
  idleSince.delete(key);
}

/** No chat reads this follower now: it joins the chats held off screen, newest, and the bound is looked at. */
function armEvict(f: Follower): void {
  idleSince.set(laneChatKey(f.host, f.ref), idleSeq += 1);
  boundIdle();
}



function letGo(key: string, f: Follower): void {
  const tail = laneChatTail(f.host, f.ref);
   
  const snap = laneChatSnapshot(f.host, f.ref);
  if (f.head !== null) keepHeard(key, f.scan.heard, f.beatAt);
  followers.delete(key);
  keyVersions.delete(key);
  idleSince.delete(key);
  historyWaiting.delete(f);
  if (historyRunner === f) historyRunner = null;
  f.gen += 1;
  if (tail !== null) {
    seeds.delete(key);
    seeds.set(key, tail);
    if (snap !== null) snaps.set(key, snap);
    keptViews.set(key, { show: f.show, lastLineAt: f.lastLineAt, youSeenAt: f.youSeenAt });
    while (seeds.size > SEEDS_KEPT) {
      const oldest = seeds.keys().next().value as string;
      seeds.delete(oldest);
      snaps.delete(oldest);
      keptViews.delete(oldest);
    }
  }
}

/** THE BOUND: while the chats off screen hold more than {@link IDLE_HELD_BYTES}, the one left longest ago is let go. */
function boundIdle(): void {
  const idle: Array<{ key: string; f: Follower; at: number }> = [];
  let total = 0;
  for (const [key, at] of idleSince) {
    const f = followers.get(key);
    if (f === undefined || f.readers > 0) {
      idleSince.delete(key);
      continue;
    }
    idle.push({ key, f, at });
    total += heldBytes(f);
  }
  if (total <= idleBytesMost) return;
  idle.sort((a, b) => a.at - b.at);
  let waits = false;
  for (const { key, f } of idle) {
    if (total <= idleBytesMost) break;
    /* Mid read: looked at again a little later, never a range cut in half. */
    if (f.busy || f.backBusy) {
      waits = true;
      continue;
    }
    total -= heldBytes(f);
    letGo(key, f);
  }
  if (waits && boundRetry === null) {
    boundRetry = setTimeout(() => {
      boundRetry = null;
      boundIdle();
    }, BOUND_RETRY_MS);
  }
}

/** Tests: the bound in bytes for the chats held off screen; null puts {@link IDLE_HELD_BYTES} back. */
export function setIdleHeldBytesForTest(bytes: number | null): void {
  idleBytesMost = bytes ?? IDLE_HELD_BYTES;
  boundIdle();
}

/** Tests: whether one transcript's chat is held now (its follower kept), and the bytes the bound counts for it. */
export function laneChatHeldForTest(host: string, ref: LaneTranscriptRef): { held: boolean; bytes: number } {
  const f = followers.get(laneChatKey(host, ref));
  return { held: f !== undefined, bytes: f === undefined ? 0 : heldBytes(f) };
}

export function followLaneChat(host: string, ref: LaneTranscriptRef): () => void {
  const f = followerFor(host, ref);
  stopEvict(laneChatKey(host, ref));
  if (JSON.stringify(f.ref.previous ?? []) !== JSON.stringify(ref.previous ?? [])) {
    /* The same live transcript, its earlier sessions named afresh: the chain reads from the new names. */
    f.ref = ref;
  }
  const held = f;
  held.readers += 1;
  if (held.timer === null) {
    /* A transcript that could not be read is asked again on this beat as well, so a lane whose session binds a
     * moment later becomes a chat by itself. */
    /* IN BACKGROUND a beat crosses to the host at most once in thirty seconds (lib/backgroundCadence); the clock is
     * the same. */
    held.timer = setInterval(() => { if (backgroundAllows(held.beatAt, FOLLOW_MS)) void beat(held); }, FOLLOW_MS);
    void beat(held);
    

    if (held.read.kind === 'ready') void readEarlier(held);
    hearReturn();
  }
  return () => {
    held.readers -= 1;
    if (held.readers <= 0 && held.timer !== null) {
      clearInterval(held.timer);
      held.timer = null;
    }
    if (held.readers <= 0) armEvict(held);
  };
}

/**
 * "SHOW EARLIER": five more of his turns. Those the scan already holds are drawn at once; for the rest the follower
 * reads earlier ranges inside the same budget. Never more than the drawn cap.
 */
export function showEarlierChat(key: string): void {
  const f = followers.get(key);
  if (!f || f.read.kind !== 'ready') return;
  f.show = Math.min(f.show + CHAT_TURNS_KEPT, DRAWN_TURNS_CAP);
  f.read = ready(f);
  wakeOf(f);
  /* His own press reads at once, whatever a first visit's one trip set to wait (`historyFrom`). */
  f.historyFrom = 0;
  void readEarlier(f);
}

/**
 * FIND WHAT YOU SAID (pitch 81, ask 270243): draw at least `need` of his turns, so a turn of his find named, that many
 * back from his newest, is drawn, however far back the read must go for it (the walk reads only those turns' ranges, as
 * "Show earlier" does). Never past {@link DRAWN_TURNS_CAP}; never fewer than the chat draws already. True when the
 * follower is there to ask.
 */
export function showChatTurns(key: string, need: number): boolean {
  const f = followers.get(key);
  if (!f) return false;
  const show = Math.min(Math.max(f.show, need), DRAWN_TURNS_CAP);
  if (show === f.show) return true;
  f.show = show;
  /* A follower still on its first read reads its history to `show` when that read lands, as it does for any chat. */
  if (f.read.kind !== 'ready') return true;
  f.read = ready(f);
  wakeOf(f);
  /* His own press reads at once, whatever a first visit's one trip set to wait (`historyFrom`). */
  f.historyFrom = 0;
  void readEarlier(f);
  return true;
}

/**
 * What one transcript reads as now, or reading before its first answer. `before` is every transcript the dock named for
 * the lane before this one, newest first (a handoff, or several, lib/laneWork `laneTranscriptsBefore`; one ref or null
 * reads as a list of one or none): the chat the newest of them this Mac holds drew is carried, so the new transcript
 * reads ready in this very render.
 */
export function laneChatRead(
  host: string, ref: LaneTranscriptRef, before: LaneTranscriptRef | readonly LaneTranscriptRef[] | null = null,
): LaneChatRead {
  const key = laneChatKey(host, ref);
  /* A transcript with a copy on this Mac reads from it in the very render that first asks (speed pass S4). */
  let f = followers.get(key) ?? (seeds.has(key) ? followerFor(host, ref) : undefined);
  const earlier = before === null ? [] : Array.isArray(before) ? before : [before as LaneTranscriptRef];
  if (earlier.length > 0 && f?.carried !== true) {
    for (let i = 0; i < earlier.length; i += 1) {
      const from = laneChatKey(host, earlier[i]);
      if (from === key) continue;
      const source = followers.get(from) ?? (seeds.has(from) ? followerFor(host, earlier[i]) : undefined);
      if (source === undefined || source.read.kind !== 'ready') continue;
      f ??= followerFor(host, ref);
      carryInto(f, source, i > 0);
      break;
    }
  }
  return f?.read ?? { kind: 'reading' };
}

/** Carry what `source` draws into `f`, once: not when `f`'s own read already fills the chat. `skipped` when a session
 *  between the two was never read here. */
function carryInto(f: Follower, source: Follower, skipped = false): void {
  f.carried = true;
  if (source.read.kind !== 'ready' || hisTurnsHeld(f.scan) >= f.show) return;
  f.carry = { model: source.read.model, lastLineAt: source.lastLineAt, youSeenAt: source.youSeenAt, skipped, source };
  if (f.head === null) {
    f.lastLineAt = source.lastLineAt;
    f.youSeenAt = source.youSeenAt;
  }
  f.read = ready(f);
}

/**
 * WARM ONE LANE'S CHAT OFF SCREEN (lib/chatWarm): one beat of one range for a transcript no chat on screen reads, so
 * its newest turns are held before he clicks. The first range of a transcript never read is the usual first read
 * ({@link FIRST_READ_BYTES}); after that only what the file grew by. No history is read for it (that waits for its
 * chat), and a follower warmed and never opened is held off screen under {@link IDLE_HELD_BYTES} as any other. False when it was
 * on screen or mid read, so nothing was asked.
 */
export async function warmLaneChat(host: string, ref: LaneTranscriptRef): Promise<boolean> {
  const f = followerFor(host, ref);
  if (f.readers > 0 || f.busy) return false;
  stopEvict(laneChatKey(host, ref));
  await beat(f, 1);
  if (f.readers <= 0 && followers.get(laneChatKey(host, ref)) === f) armEvict(f);
  return true;
}

/** His messages one transcript's own rows hold, newest last, as far as this Mac has read it: its chat's, or what that
 *  chat heard before it was let go, or what {@link lookBackHeard} read; null when nothing of it was read this run
 *  (lib/confirmedDraft reads them to prove a send in whatever session of the lane took it in). */
export function laneChatHeard(host: string, ref: LaneTranscriptRef): readonly ChatHeard[] | null {
  const key = laneChatKey(host, ref);
  const f = followers.get(key);
  if (f !== undefined && f.head !== null) return f.scan.heard;
  return heardKept.get(key)?.heard ?? null;
}

/** WHAT EACH TRANSCRIPT'S CHAT HEARD, KEPT PAST ITS FOLLOWER, by follower key, with when it was read: a follower let go
 *  while idle, and each transcript read back for the send proof. The newest {@link HEARD_TRANSCRIPTS_KEPT} transcripts. */
const heardKept = new Map<string, { heard: readonly ChatHeard[]; at: number }>();
export const HEARD_TRANSCRIPTS_KEPT = 64;

/** The most of his messages kept for one transcript: two scans' worth. */
const HEARD_ROWS_KEPT = 80;

/** Keep what a read heard, joined to what an earlier read of the same transcript kept (a later read of one range must
 *  not lose a row an earlier, longer one held). */
function keepHeard(key: string, heard: readonly ChatHeard[], at = Date.now()): void {
  const fresh = new Set(heard.map((h) => h.key));
  const joined = [...(heardKept.get(key)?.heard ?? []).filter((h) => !fresh.has(h.key)), ...heard];
  heardKept.delete(key);
  heardKept.set(key, { heard: joined.slice(Math.max(0, joined.length - HEARD_ROWS_KEPT)), at });
  while (heardKept.size > HEARD_TRANSCRIPTS_KEPT) heardKept.delete(heardKept.keys().next().value as string);
}

 
export const PROOF_LOOK_BYTES = 4 * TRANSCRIPT_TAIL_BYTES;



export async function lookBackHeard(
  host: string, ref: LaneTranscriptRef, budget = PROOF_LOOK_BYTES,
): Promise<readonly ChatHeard[] | null> {
  const key = laneChatKey(host, ref);
  const f = followers.get(key);
  if (f !== undefined && f.head !== null) return f.scan.heard;
  const last = await readTranscriptTail(host, ref.configDir, ref.transcript, null, Math.min(budget, TRANSCRIPT_TAIL_BYTES), true);
  if (last.kind !== 'tail') return null;
  const chunks: Uint8Array[] = [last.bytes];
  let start = last.offset;
  let spent = last.bytes.byteLength;
  while (start > 0 && spent < budget) {
    const want = Math.min(TRANSCRIPT_TAIL_BYTES, start, budget - spent);
    const from = start - want;
    const range = await readTranscriptTail(host, ref.configDir, ref.transcript, from, want, true);
    if (range.kind !== 'tail' || range.offset !== from || range.bytes.byteLength < want) break;
    chunks.unshift(range.bytes.subarray(0, want));
    start = from;
    spent += want;
  }
  const bytes = new Uint8Array(spent);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  /* A range that starts inside a line drops that line's end; a last line still being written waits for a later read. */
  const newline = start > 0 ? bytes.indexOf(10) : -1;
  const pieces = new TextDecoder().decode(start > 0 ? bytes.subarray(newline + 1) : bytes).split('\n');
  pieces.pop();
  const scan = freshChatScan();
  feedChatLines(scan, pieces.filter((line) => line.trim() !== ''));
  keepHeard(key, scan.heard);
  return scan.heard;
}

/** The lane one transcript's head names (its `agent-name` row), null when it names none, undefined when it could not
 *  be read: a session beside the live one is the lane's only when its head names the same lane. */
export async function transcriptLane(host: string, ref: LaneTranscriptRef): Promise<string | null | undefined> {
  const f = followers.get(laneChatKey(host, ref));
  if (f?.agent) return f.agent;
  const head = await readTranscriptTail(host, ref.configDir, ref.transcript, 0, HEAD_BYTES, true);
  if (head.kind !== 'tail' || head.offset !== 0) return undefined;
  return agentNameOf(new TextDecoder().decode(head.bytes).split('\n'));
}

/** Sessions beside the live one whose head proved them this lane's, by host and lane: the send proof reads them as it
 *  reads the ones the dock named. Those whose head named another lane, never read again. */
const sessionsBesideProved = new Map<string, Map<string, LaneTranscriptRef>>();
const sessionsBesideRefused = new Set<string>();
/** How many sessions beside the live one the send proof looks at: those newer than the one the send went into. */
export const PROOF_SESSIONS_BESIDE = 4;

const laneAt = (host: string, lane: string): string => `${host}\u0000${lane}`;

/** Every session of one lane that held it at or after `since` (ms, this Mac's clock) as far as this Mac knows, newest
 *  first: each one the dock named (lib/laneWork `laneTranscriptsSince`), then each one beside them a head proved the
 *  lane's ({@link readLaneSessions}). */
export function laneSessionsSince(host: string, lane: string, since: number): LaneTranscriptRef[] {
  const out = [...laneTranscriptsSince(host, lane, since)];
  if (out.length === 0) return out;
  const seen = new Set(out.map((ref) => laneChatKey(host, ref)));
  for (const ref of sessionsBesideProved.get(laneAt(host, lane))?.values() ?? []) {
    if (!seen.has(laneChatKey(host, ref))) out.push(ref);
  }
  return out;
}



export function laneHeardRow(
  host: string, lane: string, match: string, since: number, skip?: ReadonlySet<string>,
): { key: string; at: number } | null {
  if (match === '') return null;
  for (const ref of laneSessionsSince(host, lane, since)) {
    const row = laneChatHeard(host, ref)?.find((h) => h.match === match && (h.at === null || h.at >= since)
      && !skip?.has(h.key));
    if (row !== undefined) return { key: row.key, at: row.at ?? Date.now() };
  }
  return null;
}

/**
 * READ EVERY SESSION OF THE LANE SINCE `since` AS FAR AS IT HAS GONE, for the send proof's later checks. Each session
 * the dock named: a chat on screen keeps its own read; a chat held off screen reads on from where it stopped, unless it
 * last read after its session ended; one no chat holds is read back ({@link lookBackHeard}), the live one by one range
 * on each check and an ended one once, back to {@link PROOF_LOOK_BYTES}, after it ended. Then the files the dock names
 * beside the live one that are newer than the session the send went into (a handoff while he was in another lane is
 * never named to this Mac), at most {@link PROOF_SESSIONS_BESIDE}, each read back once its head names the same lane as
 * the live transcript's. One read at a time, each only once no chat read is in flight (lib/chatReads), so his click
 * always goes first.
 */
export async function readLaneSessions(host: string, lane: string, since: number): Promise<void> {
  const sessions = laneTranscriptsNamedSince(host, lane, since);
  if (sessions.length === 0) return;
  for (const { ref, until } of sessions) {
    const key = laneChatKey(host, ref);
    const f = followers.get(key);
    if (f !== undefined && f.head !== null) {
      if (f.readers > 0 || f.busy || (until !== null && f.beatAt >= until)) continue;
      await whenReadsIdle();
      if (followers.get(key) === f && f.readers <= 0) await beat(f);
      continue;
    }
    const kept = heardKept.get(key);
    if (until !== null && kept !== undefined && kept.at >= until) continue;
    await whenReadsIdle();
    await lookBackHeard(host, ref, until === null ? TRANSCRIPT_TAIL_BYTES : PROOF_LOOK_BYTES);
  }
  const named = sessions.map((n) => n.ref);
  const live = named[0];
  const into = named[named.length - 1];
  const beside = live.previous ?? [];
  const cut = beside.indexOf(into.transcript);
  const candidates = (cut === -1 ? beside : beside.slice(0, cut))
    .filter((path) => !named.some((ref) => ref.transcript === path))
    /* Inside the live config folder's projects only, in any of its folders (the dock lists them all). */
    .filter((path) => path.startsWith(`${live.configDir.replace(/\/+$/, '')}/projects/`) && !path.includes('/../'))
    .slice(0, PROOF_SESSIONS_BESIDE);
  if (candidates.length === 0) return;
  const proved = sessionsBesideProved.get(laneAt(host, lane)) ?? new Map<string, LaneTranscriptRef>();
  let mine: string | null | undefined;
  for (const path of candidates) {
    const ref: LaneTranscriptRef = {
      configDir: live.configDir, sessionId: path.replace(/^.*\//, '').replace(/\.jsonl(?:\.gz)?$/, ''), transcript: path,
    };
    const key = laneChatKey(host, ref);
    if (sessionsBesideRefused.has(`${laneAt(host, lane)}\u0000${key}`)) continue;
    if (!proved.has(key)) {
      mine ??= await transcriptLane(host, live);
      if (typeof mine !== 'string') return;
      await whenReadsIdle();
      const theirs = await transcriptLane(host, ref);
      if (theirs === undefined) continue;
      if (theirs !== mine) {
        sessionsBesideRefused.add(`${laneAt(host, lane)}\u0000${key}`);
        continue;
      }
      proved.set(key, ref);
      sessionsBesideProved.set(laneAt(host, lane), proved);
    }
    if (laneChatHeard(host, ref) !== null) continue;
    await whenReadsIdle();
    await lookBackHeard(host, ref);
  }
}

export function onLaneChat(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** The chat for one transcript hears only that transcript's wakes. */
function onKeyed(key: string, cb: () => void): () => void {
  let set = keyedSubs.get(key);
  if (set === undefined) {
    set = new Set();
    keyedSubs.set(key, set);
  }
  set.add(cb);
  return () => {
    set!.delete(cb);
    if (set!.size === 0 && keyedSubs.get(key) === set) keyedSubs.delete(key);
  };
}

function versionOf(key: string | null): number {
  return key === null ? version : version + (keyVersions.get(key) ?? 0);
}

/** React reader: follows the transcript while mounted and answers what it reads as; null with no transcript. `before`
 *  is every transcript the lane had before this one, newest first, the newest held chat of which is carried across the
 *  handoff ({@link laneChatRead}). */
export function useLaneChat(
  host: string, ref: LaneTranscriptRef | null, before: LaneTranscriptRef | readonly LaneTranscriptRef[] | null = null,
): LaneChatRead | null {
  const key = ref === null ? null : laneChatKey(host, ref);
  /* The key names the transcript, so a new object with the same words is the same transcript and no new follow. */
  const held = ref;
  useEffect(() => (held === null ? undefined : followLaneChat(host, held)), [key]);
  const subscribe = useCallback((cb: () => void) => (key === null ? () => {} : onKeyed(key, cb)), [key]);
  const read = useCallback(() => versionOf(key), [key]);
  useSyncExternalStore(subscribe, read, read);
  return ref === null ? null : laneChatRead(host, ref, before);
}

/* THE RETURN FROM BACKGROUND reads every chat on screen at once (lib/backgroundCadence): a follower with a timer has
 * a reader, and a reader is a chat on screen. Heard once for the module, from the first follow on. Both edges, to
 * background and back, are one journal line each (late history, 26 Oct 2026: in background a beat crosses at most once
 * in thirty seconds, which may be what a stopped history read waits for). */
let stopReturn: (() => void) | null = null;
function hearReturn(): void {
  if (stopReturn) return;
  stopReturn = onBackgroundChange((inBackground) => {
    journalLine('app-background', inBackground ? 'window to background' : 'window back to foreground');
    if (!inBackground) followers.forEach((f) => { if (f.timer !== null) void beat(f); });
  });
}

export function resetLaneChatForTest(): void {
  followers.forEach((f) => { if (f.timer !== null) clearInterval(f.timer); });
  idleSince.clear();
  idleSeq = 0;
  idleBytesMost = IDLE_HELD_BYTES;
  if (boundRetry !== null) clearTimeout(boundRetry);
  boundRetry = null;
  openRefused.clear();
  openFaults.clear();
  keyVersions.clear();
  followers.clear();
  seeds.clear();
  snaps.clear();
  keptViews.clear();
  heardKept.clear();
  sessionsBesideProved.clear();
  sessionsBesideRefused.clear();
  historyRunner = null;
  historyWaiting.clear();
  /* And each lane's held transcript (lib/laneWork), the chat's own memory of the dock's last word. */
  resetLaneTranscriptsForTest();
  /* And the last good history each lane's chat keeps for itself (lib/chatLastGood). */
  resetChatLastGoodForTest();
  wake();
}
