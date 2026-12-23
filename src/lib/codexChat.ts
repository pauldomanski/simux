/**
 * A CODEX LANE'S CHAT (task 393, ask 37518c; the model switcher's build plan, part 2).
 *
 * A Codex lane's session is a rollout file, not a Claude transcript. The core reads it on the host, drops what the chat
 * never draws and maps the rest into the rows a Claude session writes (crates/dmux-pty/src/doccache/codex_rollout.rs), so
 * here those rows go through the chat's own scan (lib/laneChat `feedChatLines`, `laneChatModel`) and the lane draws
 * through the very code a Claude lane does: replies, steps, files, the Now card, "No reply in words". Nothing of the
 * Claude read is touched, because a rollout could not pass its guards and its follower's walk is Claude's alone.
 *
 * One follower per lane, kept when the chat unmounts so a lane he comes back to draws at once. While a chat is on screen
 * it asks for new rows every {@link FOLLOW_MS}, as the Claude follower does. The first read answers the session's newest
 * rows; while they hold fewer of his turns than the chat shows, the rows below them are read a page at a time, up to
 * {@link PAGES_MOST} a go.
 *
 * ACROSS THE LANE'S EARLIER SESSIONS (part 3 of the plan), as the Claude read goes on past a handoff. A read that looks for
 * the lane's session is told its other sessions by the lane's own record, newest first; when a session is read to its first
 * byte and the chat still holds fewer of his turns than it shows, the read goes on into the next one. Only the record
 * chains: lanes share working folders, so a folder proves nothing and two lanes' words never mix. The chat draws
 * {@link CHAT_TURNS_KEPT} of his turns and five more for each press of "Show earlier", never past
 * {@link DRAWN_TURNS_CAP}, and {@link HISTORY_BYTES} is the whole read's budget, the Claude chat's own limits. Each session
 * keeps its own rows and the scan is fed all of them in time order, because a resumed session goes on in its own file and
 * so stands on both sides of the sessions between. A session's rows are keyed by the session, so none shares a key.
 *
 * A LANE BACK ON CLAUDE reads this same way with `ended` naming its sessions: nothing there moves, so after its first read
 * a beat crosses to the host only for older rows the chat asked for (lib/laneThread joins the two).
 *
 * THE LANE'S SESSION IS LOOKED FOR AGAIN every {@link FIND_EVERY} beats, because a lane that restarted is on a new one.
 * A host that says the lane has no session here is not a fault: the chat reads ready with nothing in it, and draws its
 * own one plain line, "Nothing has been said here yet. Send a message below to start." (ALL MACS). A read that fails
 * keeps what is drawn; one that never read says so past {@link CODEX_LOAD_BOUND_MS}, as a Claude chat does.
 *
 * NO DASHES IN ANYTHING THIS FILE WRITES (canon 17a).
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { backgroundAllows } from './backgroundCadence';
import { countedChatRead } from './chatReads';
import { askChatProofs, chatProofsFor, onChatProofs } from './chatProofs';
import {
  CHAT_TURNS_KEPT, DRAWN_TURNS_CAP, feedChatLines, freshChatScan, hisTurnsHeld, laneChatModel, type ChatHistory,
  type ChatScanState,
} from './laneChat';
import { FOLLOW_MS, HISTORY_BYTES, type LaneChatRead } from './laneChatFollow';
import { dropCopiedTurns } from './laneThread';
import { isTauri } from './pty';
import { registerPageMemory } from './pageMemory';

/** Beats between two looks for the lane's session: about every 20 seconds, the dock's own beat. */
export const FIND_EVERY = 10;
/** Reads back to back in one beat when a reply came back full. */
const CATCH_UP_READS = 4;
/** Pages of older rows read in one go, for his last few turns or for one press of "Show earlier". */
export const PAGES_MOST = 8;
/** A chat that never read says so past this, the Claude chat's own bound (components/simple/LaneChat). */
export const CODEX_LOAD_BOUND_MS = 90_000;

/** The core's read of a lane's own session. An Antigravity lane is read the same way. */
export const CODEX_ROLLOUT_READ = 'codex_rollout_read';

export interface CodexAsk {
  lane: string;
  path: string | null;
  find: boolean;
  from: number | null;
  before: number | null;
  opened: boolean;
}

export type CodexRead =
  | {
    kind: 'rows'; path: string; by: string; start: number; next: number; size: number; more: boolean; opened: boolean;
    rows: string[];
    /** The lane's other sessions, newest first, on a read that looked for its session; absent on any other. */
    earlier?: string[];
  }
  | { kind: 'noSession' }
  | { kind: 'unavailable'; detail: string };

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** The core's answer read strictly: anything but a whole answer is a fault, and the next beat asks again. */
export function codexReadFrom(raw: unknown): CodexRead {
  const answer = raw as Record<string, unknown> | null;
  if (answer?.kind === 'noSession') return { kind: 'noSession' };
  if (answer?.kind !== 'rows' || typeof answer.path !== 'string' || typeof answer.by !== 'string' || !whole(answer.start)
    || !whole(answer.next) || !whole(answer.size) || typeof answer.more !== 'boolean' || typeof answer.opened !== 'boolean'
    || !Array.isArray(answer.rows) || !answer.rows.every((row: unknown) => typeof row === 'string')
    || (answer.earlier !== undefined && !(Array.isArray(answer.earlier) && answer.earlier.every((path: unknown) => typeof path === 'string')))) {
    return { kind: 'unavailable', detail: typeof answer?.detail === 'string' ? answer.detail : 'the host did not answer with a session' };
  }
  return {
    kind: 'rows', path: answer.path, by: answer.by, start: answer.start, next: answer.next, size: answer.size, more: answer.more,
    opened: answer.opened, rows: answer.rows as string[],
    ...(answer.earlier !== undefined ? { earlier: answer.earlier as string[] } : {}),
  };
}

/** One read through the core. Never throws. */
export async function readCodexRows(host: string, ask: CodexAsk): Promise<CodexRead> {
  if (!isTauri()) return { kind: 'unavailable', detail: 'there is no link in this preview' };
  try {
    return codexReadFrom(await countedChatRead(() => invoke<unknown>(CODEX_ROLLOUT_READ, { host, ...ask })));
  } catch (error) {
    return { kind: 'unavailable', detail: error instanceof Error ? error.message : String(error) };
  }
}

/** One session's rows as far as they are read. */
interface CodexSession {
  path: string;
  /** The lowest byte read: older rows lie below it until it is 0. */
  start: number;
  rows: string[];
}

interface CodexFollower {
  host: string;
  lane: string;
  path: string | null;
  /** The byte the next read goes on from; null before the first read. */
  next: number | null;
  /** The session's first words are behind `next`. */
  opened: boolean;
  scan: ChatScanState;
  /** Every session read, the one `path` names first, then as the chain reached them. */
  sessions: CodexSession[];
  /** The lane's other sessions by its own record, newest first. */
  chain: readonly string[];
  /** The lane is on Claude now: these sessions are over, and only their rows are read. */
  ended: boolean;
  /** His turns the chat shows: {@link CHAT_TURNS_KEPT}, and more for each "Show earlier". */
  show: number;
  /** Bytes of rows read below the newest, against {@link HISTORY_BYTES}. */
  spent: number;
  /** Pages read in this go. */
  pages: number;
  backBusy: boolean;
  read: LaneChatRead | null;
  askedAt: number | null;
  failed: boolean;
  lastLineAt: number | null;
  youSeenAt: number | null;
  readers: number;
  timer: ReturnType<typeof setInterval> | null;
  busy: boolean;
  beats: number;
  beatAt: number;
  /** Moves on each wake, so a chat redraws for its own lane's change and every other lane is left alone. */
  version: number;
}

const followers = new Map<string, CodexFollower>();
const keyOf = (host: string, lane: string): string => `${host}\u0000${lane}`;
const subs = new Map<string, Set<() => void>>();

/** WHAT THE CODEX CHAT FOLLOWERS HOLD, for the page memory line (lib/pageMemory, task 1028). Read only: followers, the
 *  sessions they hold, and those sessions' rows and characters. */
export function codexChatMemory(): { followers: number; sessions: number; rows: number; rowChars: number } {
  const out = { followers: 0, sessions: 0, rows: 0, rowChars: 0 };
  for (const f of followers.values()) {
    out.followers += 1;
    for (const session of f.sessions) {
      out.sessions += 1;
      out.rows += session.rows.length;
      for (const row of session.rows) out.rowChars += row.length;
    }
  }
  return out;
}
registerPageMemory('codexChat', () => codexChatMemory());

function wake(f: CodexFollower): void {
  f.version += 1;
  subs.get(keyOf(f.host, f.lane))?.forEach((cb) => cb());
}

/** The next session of the chain not read yet, newest first; null when the chain is read. */
function nextInChain(f: CodexFollower): string | null {
  return f.chain.find((path) => !f.sessions.some((session) => session.path === path)) ?? null;
}

function historyOf(f: CodexFollower): ChatHistory {
  if (!f.sessions.some((session) => session.start > 0) && nextInChain(f) === null) return 'start';
  return f.spent >= HISTORY_BYTES ? 'spent' : 'more';
}

function drawn(f: CodexFollower): LaneChatRead {
  const model = laneChatModel(f.scan, { show: f.show, history: historyOf(f), proofs: chatProofsFor(f.host, f.lane) });
  /* HIS BY PROOF, as on a Claude lane (lib/chatProvenance): a row typed into the pane by a machine never draws as his. */
  askChatProofs(f.host, f.lane, model.unprovedAt ?? null);
  const turns = f.sessions.length > 1 ? dropCopiedTurns(model.turns) : model.turns;
  return { kind: 'ready', model: { ...model, turns }, lastLineAt: f.lastLineAt, youSeenAt: f.youSeenAt, show: f.show };
}

const rowTime = (row: string): number => {
  const said = /"timestamp":"([^"]{1,64})"/.exec(row);
  const at = said === null ? Number.NaN : Date.parse(said[1]);
  return Number.isFinite(at) ? at : Number.NEGATIVE_INFINITY;
};

/** Every row held in time order, a row with no stamp staying under the one before it. One session is in order already. */
function rowsInTime(f: CodexFollower): string[] {
  if (f.sessions.length === 1) return f.sessions[0].rows;
  const timed = f.sessions.flatMap((session) => {
    let at = Number.NEGATIVE_INFINITY;
    return session.rows.map((row) => {
      at = Math.max(at, rowTime(row));
      return { row, at };
    });
  });
  return timed.sort((a, b) => a.at - b.at).map((item) => item.row);
}

/** The scan made again from every row held: a row of an older page changes what the rows after it mean. A few thousand
 *  rows at most, a few times. */
function scanAgain(f: CodexFollower): void {
  const scan = freshChatScan();
  feedChatLines(scan, rowsInTime(f));
  f.scan = scan;
}

function newestYou(scan: ChatScanState): string {
  for (let i = scan.turns.length - 1; i >= 0; i -= 1) {
    const turn = scan.turns[i];
     
    if (turn.also.length > 0) return turn.also[turn.also.length - 1].you.key;
    if (turn.you !== null) return turn.you.key;
  }
  return '';
}

/** One answer into the scan: rows that go on from where the last read stopped, or a session read afresh. */
function take(f: CodexFollower, answer: Extract<CodexRead, { kind: 'rows' }>): void {
  const first = f.read === null || f.path === null;
  const before = newestYou(f.scan);
  if (answer.earlier !== undefined) f.chain = answer.earlier;
  if (answer.path !== f.path || f.next === null || answer.start !== f.next) {
    /* A session read afresh, or one the lane moved on to: what was read of the others stays above it. */
    f.path = answer.path;
    f.sessions = [{ path: answer.path, start: answer.start, rows: [...answer.rows] }, ...f.sessions.filter((s) => s.path !== answer.path)];
    f.pages = 0;
    scanAgain(f);
  } else {
    feedChatLines(f.scan, answer.rows);
    f.sessions[0].rows.push(...answer.rows);
  }
  f.next = answer.next;
  f.opened = answer.opened;
  f.failed = false;
  if (answer.rows.length > 0) {
    f.lastLineAt = Date.now();
    if (newestYou(f.scan) !== before) f.youSeenAt = Date.now();
  }
  if (answer.rows.length > 0 || first) {
    f.read = drawn(f);
    wake(f);
  }
}

/** Older rows, a page at a time, while the chat holds fewer of his turns than it shows: down each session held, then on
 *  into the next one of the chain. */
async function readBack(f: CodexFollower): Promise<void> {
  if (f.backBusy) return;
  f.backBusy = true;
  try {
    while (f.readers > 0 && f.pages < PAGES_MOST && f.spent < HISTORY_BYTES && hisTurnsHeld(f.scan) < f.show) {
      const part = f.sessions.find((session) => session.start > 0);
      const path = part?.path ?? nextInChain(f);
      if (path === null) return;
      const answer = await readCodexRows(f.host, {
        lane: f.lane, path, find: false, from: null, before: part?.start ?? null, opened: part !== undefined,
      });
      if (answer.kind !== 'rows' || answer.path !== path) return;
      if (part === undefined) f.sessions.push({ path, start: answer.start, rows: answer.rows });
      else if (answer.start >= part.start) return;
      else {
        part.rows = [...answer.rows, ...part.rows];
        part.start = answer.start;
      }
      f.pages += 1;
      f.spent += answer.rows.reduce((n, row) => n + row.length, 0);
      scanAgain(f);
      f.read = drawn(f);
      wake(f);
    }
  } finally {
    f.backBusy = false;
  }
}

async function beat(f: CodexFollower): Promise<void> {
  if (f.busy) return;
  f.busy = true;
  f.beatAt = Date.now();
  f.askedAt ??= f.beatAt;
  try {
    /* A session that is over is read once; a beat after that crosses only for older rows. */
    const reads = f.ended && f.read !== null ? 0 : CATCH_UP_READS;
    for (let i = 0; i < reads; i += 1) {
      const find = !f.ended && (f.path === null || (i === 0 && f.beats % FIND_EVERY === 0));
      if (i === 0) f.beats += 1;
      const path = f.ended ? f.path ?? f.chain[0] ?? null : f.path;
      const answer = await readCodexRows(f.host, { lane: f.lane, path, find, from: f.next, before: null, opened: f.opened });
      if (answer.kind === 'noSession') {
        /* Nothing to read is an answer: the chat reads ready and says its own plain line. */
        if (f.read === null) {
          f.read = drawn(f);
          wake(f);
        }
        return;
      }
      if (answer.kind === 'unavailable') {
        if (f.read === null && !f.failed && Date.now() - f.askedAt >= CODEX_LOAD_BOUND_MS) {
          f.failed = true;
          wake(f);
        }
        return;
      }
      take(f, answer);
      if (!answer.more) break;
    }
    await readBack(f);
  } finally {
    f.busy = false;
  }
}

function followerFor(host: string, lane: string): CodexFollower {
  const key = keyOf(host, lane);
  const held = followers.get(key);
  if (held !== undefined) return held;
  const f: CodexFollower = {
    host, lane, path: null, next: null, opened: false, scan: freshChatScan(), sessions: [], chain: [], ended: false,
    show: CHAT_TURNS_KEPT, spent: 0, pages: 0, backBusy: false, read: null, askedAt: null, failed: false, lastLineAt: null, youSeenAt: null, readers: 0, timer: null, busy: false, beats: 0, beatAt: 0,
    version: 0,
  };
  followers.set(key, f);
  return f;
}

/** Start following one lane's session for one reader; the answer stops that reader's share of it. `ended` names the
 *  sessions of a lane now on Claude, newest first; null for a lane on Codex, whose own read finds them. */
export function followCodexChat(
  host: string, lane: string, ended: readonly string[] | null = null,
): () => void {
  const f = followerFor(host, lane);
  f.readers += 1;
  f.ended = ended !== null;
  if (ended !== null) f.chain = ended;
  if (f.timer === null) {
    /* In background a beat crosses to the host at most once in thirty seconds (lib/backgroundCadence), as a Claude chat's. */
    f.timer = setInterval(() => { if (backgroundAllows(f.beatAt, FOLLOW_MS)) void beat(f); }, FOLLOW_MS);
    void beat(f);
  }
  return () => {
    f.readers -= 1;
    if (f.readers <= 0 && f.timer !== null) {
      clearInterval(f.timer);
      f.timer = null;
    }
  };
}

/* A lane's records came: its chat draws again with them. */
onChatProofs((host, lane) => {
  const f = followers.get(keyOf(host, lane));
  if (f === undefined || f.read?.kind !== 'ready') return;
  f.read = drawn(f);
  wake(f);
});

/** "Show earlier" on a lane with Codex sessions: five more of his turns, read back as far as that takes. No follower, no
 *  effect, so the chat asks this on every lane. */
export function showEarlierCodexChat(host: string, lane: string): void {
  const f = followers.get(keyOf(host, lane));
  if (f !== undefined) showTurns(f, f.show + CHAT_TURNS_KEPT);
}

/** Draw at least `need` of his turns, for find what you said (lib/laneChatFollow `showChatTurns`). */
export function showCodexChatTurns(host: string, lane: string, need: number): void {
  const f = followers.get(keyOf(host, lane));
  if (f !== undefined && need > f.show) showTurns(f, need);
}

function showTurns(f: CodexFollower, show: number): void {
  f.show = Math.min(show, DRAWN_TURNS_CAP);
  f.pages = 0;
  if (f.read?.kind !== 'ready') return;
  f.read = drawn(f);
  wake(f);
  void readBack(f);
}

function onCodexChat(key: string, cb: () => void): () => void {
  const set = subs.get(key) ?? new Set();
  subs.set(key, set);
  set.add(cb);
  return () => {
    set.delete(cb);
    if (set.size === 0 && subs.get(key) === set) subs.delete(key);
  };
}

/** What a Codex lane's chat draws, in {@link SimpleChatSource}'s own shape; null for any other lane. */
export type CodexChatSource = { kind: 'chat'; read: LaneChatRead | null } | { kind: 'failed' };

/** React reader: follows the lane while mounted. Always called, so a lane's runtime can change between renders. `ended`
 *  names the Codex sessions of a lane now on Claude, newest first, and is null on a lane that is on Codex. */
export function useCodexLaneChat(
  host: string, lane: string, on: boolean, ended: readonly string[] | null = null,
): CodexChatSource | null {
  const key = keyOf(host, lane);
  const named = ended === null ? null : ended.join('\u0000');
  useEffect(() => (on ? followCodexChat(host, lane, ended) : undefined), [host, lane, on, named]);
  const subscribe = useCallback((cb: () => void) => (on ? onCodexChat(key, cb) : () => {}), [key, on]);
  const read = useCallback(() => (on ? followers.get(key)?.version ?? 0 : 0), [key, on]);
  useSyncExternalStore(subscribe, read, read);
  if (!on) return null;
  const f = followers.get(key);
  if (f?.failed === true) return { kind: 'failed' };
  return { kind: 'chat', read: f?.read ?? null };
}

/** Forget every follower, for a test. */
export function resetCodexChatForTest(): void {
  followers.forEach((f) => { if (f.timer !== null) clearInterval(f.timer); });
  followers.clear();
  subs.clear();
}
