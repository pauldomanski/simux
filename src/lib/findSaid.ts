


import { useSyncExternalStore } from 'react';
import { hisMessage } from './laneChat';
import { readHisWords, HIS_TURNS_MOST, type HisTurns } from './transcriptTail';
import type { LaneTranscriptRef } from './laneChatFollow';

/** One lane find reads: the rail's seat, its lane address and host, the name he knows it by. */
export interface SaidLane {
  agentId: string;
  host: string;
  lane: string;
  name: string;
  archived: boolean;
}

/** One message he sent a lane, where the walk found it. */
export interface SaidTurn {
  /** Unique across lanes: host, lane, session file and his row's first byte. */
  key: string;
  agentId: string;
  host: string;
  lane: string;
  /** The session file that holds his row, and the row's first byte there. */
  transcript: string;
  start: number;
  /** When the CLI wrote his row, ms since the epoch; null with no stamp. */
  at: number | null;
   
  text: string;
  /** `text` in lower case, for the search. */
  lower: string;
}

/** One row of the results: his turn and the places in its words that match, [from, to) each, in order. */
export interface SaidHit {
  turn: SaidTurn;
  marks: Array<[number, number]>;
}

/** The most rows the panel draws at once: the newest that match. */
export const FIND_ROWS_MOST = 200;

/** The words of a query, lower case, each once. */
export function queryWords(query: string): string[] {
  const out: string[] = [];
  for (const word of query.toLowerCase().split(/\s+/)) {
    if (word !== '' && !out.includes(word)) out.push(word);
  }
  return out;
}

/** Every place one word stands in `lower`, merged with `marks` and kept in order. */
function markAll(lower: string, word: string, marks: Array<[number, number]>): void {
  let at = lower.indexOf(word);
  while (at !== -1) {
    marks.push([at, at + word.length]);
    at = lower.indexOf(word, at + word.length);
  }
}

/** Overlapping or touching marks, joined into one. */
function joinMarks(marks: Array<[number, number]>): Array<[number, number]> {
  marks.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Array<[number, number]> = [];
  for (const mark of marks) {
    const last = out[out.length - 1];
    if (last !== undefined && mark[0] <= last[1]) last[1] = Math.max(last[1], mark[1]);
    else out.push([mark[0], mark[1]]);
  }
  return out;
}

/**
 * THE SEARCH. `turns` newest first (as {@link allSaid} keeps them); a turn matches when every word of the query is in its
 * words, in any order and any case. At most `most` rows, newest first, each with every place a word stands marked. No
 * words, no rows.
 */
export function findSaid(turns: readonly SaidTurn[], query: string, most = FIND_ROWS_MOST): SaidHit[] {
  const words = queryWords(query);
  if (words.length === 0) return [];
  const out: SaidHit[] = [];
  for (const turn of turns) {
    let every = true;
    for (const word of words) {
      if (!turn.lower.includes(word)) { every = false; break; }
    }
    if (!every) continue;
    const marks: Array<[number, number]> = [];
     
    if (turn.lower.length === turn.text.length) for (const word of words) markAll(turn.lower, word, marks);
    out.push({ turn, marks: joinMarks(marks) });
    if (out.length >= most) break;
  }
  return out;
}

 
export function markedPieces(text: string, marks: ReadonlyArray<[number, number]>): Array<{ text: string; marked: boolean }> {
  const out: Array<{ text: string; marked: boolean }> = [];
  let at = 0;
  for (const [from, to] of marks) {
    if (from > at) out.push({ text: text.slice(at, from), marked: false });
    out.push({ text: text.slice(from, to), marked: true });
    at = to;
  }
  if (at < text.length) out.push({ text: text.slice(at), marked: false });
  return out;
}



export function rowWindow(hit: SaidHit): { text: string; marks: Array<[number, number]> } {
  const flat = hit.turn.text.replace(/\s+/g, ' ');
  /* The words were flattened to one line: place the marks again on the flat text. */
  const marks: Array<[number, number]> = [];
  if (hit.marks.length > 0) {
    const lower = flat.toLowerCase();
    if (lower.length === flat.length) {
      const words = new Set(hit.marks.map(([from, to]) => hit.turn.lower.slice(from, to).replace(/\s+/g, ' ')));
      for (const word of words) if (word !== '') markAll(lower, word, marks);
    }
  }
  return { text: flat, marks: joinMarks(marks) };
}

/* ------------------------------------------------------------------------------------------------
 * THE STORE: his turns per lane, as the walk named them.
 * --------------------------------------------------------------------------------------------- */

/** Where the next walk of one lane begins: the transcripts it is handed, the one it starts in, below which byte, and how
 *  far his newest turn there may run on (a cursor's). */
interface WalkAt {
  paths: string[];
  from: number;
  before: number | null;
  bound: number | null;
}

interface LaneSaid {
  lane: SaidLane;
  /** His turns, newest first. */
  turns: SaidTurn[];
  /** The keys held, so a turn the walk names twice (a forked session copies its rows) is kept once. */
  held: Set<string>;
  /** Where the walk further back goes on from; null before the first walk. */
  deep: WalkAt | null;
  /** The walk reached the lane's first session's first byte. */
  reached: boolean;
  /** The newest end was read in this opening of the panel. */
  topped: boolean;
  /** While the newest end is read: where its next new turn goes, below the new ones already put above what was held. */
  topAt: number;
  faults: number;
}

const lanes = new Map<string, LaneSaid>();
const listeners = new Set<() => void>();
let version = 0;
let flat: SaidTurn[] | null = null;

const laneKey = (host: string, lane: string): string => `${host}\u0000${lane}`;

function changed(): void {
  version += 1;
  flat = null;
  for (const cb of listeners) cb();
}

/** Subscribe to the store; the answer unsubscribes. */
export function onSaid(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** The store's version: it moves whenever a turn joins. */
export function saidVersion(): number {
  return version;
}

/** Every turn held, across every lane, newest first (a turn with no time last). Kept until a turn joins. */
export function allSaid(): readonly SaidTurn[] {
  if (flat !== null) return flat;
  const out: SaidTurn[] = [];
  for (const one of lanes.values()) for (const turn of one.turns) out.push(turn);
  out.sort((a, b) => (b.at ?? -Infinity) - (a.at ?? -Infinity));
  flat = out;
  return out;
}

/** React to the store: the version, so a render reads {@link allSaid} afresh when a turn joins. */
export function useSaidVersion(): number {
  return useSyncExternalStore(onSaid, saidVersion, saidVersion);
}

/** His turns held for one lane, newest first. */
export function laneSaid(host: string, lane: string): readonly SaidTurn[] {
  return lanes.get(laneKey(host, lane))?.turns ?? [];
}

/** How many lanes the walk has not yet read to their start. */
export function lanesStillReading(): number {
  let n = 0;
  for (const one of lanes.values()) if (!one.reached || !one.topped || one.faults > 0) n += 1;
  return n;
}

/** A turn of the walk's as find keeps it, or null when it carries no words. */
function saidOf(lane: SaidLane, transcript: string, start: number, at: string | null, words: string | undefined): SaidTurn | null {
  if (words === undefined) return null;
  const text = hisMessage(words).text;
  if (text === '') return null;
  const ms = at === null ? NaN : Date.parse(at);
  return {
    key: `${lane.host}\u0000${lane.lane}\u0000${transcript}\u0000${start}`,
    agentId: lane.agentId,
    host: lane.host,
    lane: lane.lane,
    transcript,
    start,
    at: Number.isFinite(ms) ? ms : null,
    text,
    lower: text.toLowerCase(),
  };
}

/** Put turns into the store for a test or a fixture (the timing test's 20,000), newest first per lane. */
export function holdSaidForTest(lane: SaidLane, turns: ReadonlyArray<{ transcript: string; start: number; at: string | null; words: string }>): void {
  const one = laneState(lane);
  for (const t of turns) {
    const said = saidOf(lane, t.transcript, t.start, t.at, t.words);
    if (said === null || one.held.has(said.key)) continue;
    one.held.add(said.key);
    one.turns.push(said);
  }
  one.reached = true;
  one.topped = true;
  changed();
}

/** Forget everything (tests). */
export function resetSaidForTest(): void {
  lanes.clear();
  changed();
}

function laneState(lane: SaidLane): LaneSaid {
  const k = laneKey(lane.host, lane.lane);
  let one = lanes.get(k);
  if (one === undefined) {
    one = { lane, turns: [], held: new Set(), deep: null, reached: false, topped: false, topAt: 0, faults: 0 };
    lanes.set(k, one);
  } else {
    one.lane = lane;
  }
  return one;
}

/** The most walks one opening spends on a lane's newest end. */
export const TOP_UP_WALKS = 20;

/** A walk that failed this many times in a row stops for this lane until the panel opens again. */
export const WALK_FAULTS = 3;

/** The walk find asks: lib/transcriptTail `readHisWords`, or a test's stand in. */
export type SaidWalk = (
  host: string, home: string, paths: readonly string[], from: number, before: number | null, want: number, bound: number | null,
) => Promise<HisTurns>;

/** Where a walk that answered goes on from: its cursor, else below its oldest turn, else nowhere (it reached the start). */
function nextFrom(ref: LaneTranscriptRef, answer: Extract<HisTurns, { kind: 'turns' }>, asked: WalkAt): WalkAt | null {
  if (!answer.more) return null;
  const files = answer.files ?? asked.paths;
  const place = (file: number): { paths: string[]; from: number } => {
    const path = files[file] ?? ref.transcript;
    return path === ref.transcript ? { paths: [ref.transcript], from: 0 } : { paths: [ref.transcript, path], from: 1 };
  };
  if (answer.cursor !== null) {
    return { ...place(answer.cursor.file), before: answer.cursor.before, bound: answer.cursor.bound };
  }
  const oldest = answer.turns[answer.turns.length - 1];
  if (oldest === undefined) return null;
  return { ...place(oldest.file), before: oldest.start, bound: null };
}



export async function walkLaneOnce(
  lane: SaidLane, ref: LaneTranscriptRef, top: boolean, walk: SaidWalk = readHisWords,
  at: WalkAt | null = null,
): Promise<{ result: 'more' | 'done' | 'fault'; next: WalkAt | null }> {
  const one = laneState(lane);
  /* A lane read for the first time: its newest end is where its walk further back begins. */
  const first = one.turns.length === 0 && one.deep === null && !one.reached;
  const asked: WalkAt = at ?? (top || one.deep === null
    ? { paths: [ref.transcript], from: 0, before: null, bound: null }
    : one.deep);
  const answer = await walk(lane.host, ref.configDir, asked.paths, asked.from, asked.before, HIS_TURNS_MOST, asked.bound);
  if (answer.kind !== 'turns') {
    one.faults += 1;
    return { result: 'fault', next: null };
  }
  one.faults = 0;
  const files = answer.files ?? asked.paths;
  const fresh: SaidTurn[] = [];
  let met = false;
  for (const t of answer.turns) {
    const said = saidOf(lane, files[t.file] ?? ref.transcript, t.start, t.at, t.words);
    if (said === null) continue;
    if (one.held.has(said.key)) { met = true; if (top) break; continue; }
    one.held.add(said.key);
    fresh.push(said);
  }
  const next = nextFrom(ref, answer, asked);
  if (top) {
    /* Newer turns stand above those held, each page of the newest end below the page before it; a lane read for the
     * first time keeps them as its first page. A walk from the newest end (no `at`) starts a new top up. */
    if (at === null) one.topAt = 0;
    one.turns.splice(one.topAt, 0, ...fresh);
    one.topAt += fresh.length;
    if (first) {
      one.deep = next;
      if (next === null) one.reached = true;
    }
  } else {
    one.turns.push(...fresh);
    one.deep = next;
    if (next === null) one.reached = true;
  }
  if (fresh.length > 0) changed();
  if (top) return { result: met || next === null ? 'done' : 'more', next };
  return { result: next === null ? 'done' : 'more', next };
}

/** The transcript a lane read names, for a lane this Mac holds none of (an archived lane, one never opened). */
export type SaidNamer = (host: string, lane: string) => Promise<LaneTranscriptRef | null>;

/** What a reading pass needs: the lanes, the held transcript of each, the namer, the walk, and whether to go on. */
export interface SaidReadDeps {
  lanes: () => readonly SaidLane[];
  held: (host: string, lane: string) => LaneTranscriptRef | null;
  name: SaidNamer;
  walk?: SaidWalk;
  /** False once the panel closed: the pass stops between two walks. */
  going: () => boolean;
}

/** Every lane's newest end is read again at the next reading pass, and a lane whose walk failed is tried again. */
export function markSaidStale(): void {
  for (const one of lanes.values()) {
    one.topped = false;
    one.faults = 0;
  }
  changed();
}

/**
 * ONE READING PASS, while the panel is open: first every lane's newest end (its newest turns, or those since the last
 * opening), one walk each in rail order, then further back lane by lane, newest lanes first, until every lane is read to
 * its start or the panel closes. One walk at a time: each is a bounded walk on the host (at most 256 MB and six seconds).
 */
export async function readSaid(deps: SaidReadDeps): Promise<void> {
  const walk = deps.walk ?? readHisWords;
  const refs = new Map<string, LaneTranscriptRef>();
  const refOf = async (lane: SaidLane): Promise<LaneTranscriptRef | null> => {
    const k = laneKey(lane.host, lane.lane);
    const had = refs.get(k);
    if (had !== undefined) return had;
    let ref = deps.held(lane.host, lane.lane);
    if (ref === null) {
      try { ref = await deps.name(lane.host, lane.lane); } catch { ref = null; }
    }
    if (ref !== null) refs.set(k, ref);
    return ref;
  };
  const all = deps.lanes();
  for (const lane of all) laneState(lane);
  changed();
  for (const lane of all) {
    if (!deps.going()) return;
    const one = laneState(lane);
    if (one.topped) continue;
    const ref = await refOf(lane);
    /* An unavailable lane remains incomplete; a failed read cannot prove an empty search. */
    if (ref === null) { one.faults = WALK_FAULTS; continue; }
    if (!deps.going()) return;
    /* A lane read for the first time reads one page here and goes on further back in the loop below; a lane held
     * already reads its newest end until it meets what is held (a lane that wrote many turns since may take several). */
    const first = one.turns.length === 0 && one.deep === null && !one.reached;
    let at: WalkAt | null = null;
    for (let step = 0; step < TOP_UP_WALKS; step += 1) {
      const { result, next } = await walkLaneOnce(lane, ref, true, walk, at);
      one.topped = first || result === 'done';
      if (first || result !== 'more' || next === null || !deps.going()) break;
      at = next;
    }
    changed();
  }
  let moved = true;
  while (moved && deps.going()) {
    moved = false;
    for (const lane of all) {
      if (!deps.going()) return;
      const one = laneState(lane);
      if (one.reached || one.faults >= WALK_FAULTS) continue;
      const ref = await refOf(lane);
      if (ref === null) continue;
      const { result } = await walkLaneOnce(lane, ref, false, walk);
      changed();
      if (result !== 'fault') moved = true;
      else if (one.faults < WALK_FAULTS) moved = true;
    }
  }
}

/** How many of his turns are held for one lane before `turn`'s place, newer than it: the chat must draw that many and one
 *  more to show it. -1 when the turn is not held. */
export function newerThan(turn: Pick<SaidTurn, 'host' | 'lane' | 'key'>): number {
  return laneSaid(turn.host, turn.lane).findIndex((t) => t.key === turn.key);
}

/* ------------------------------------------------------------------------------------------------
 * PRESSING A ROW: the lane's chat opens and brings that turn into view.
 * --------------------------------------------------------------------------------------------- */

/** A turn of his the lane's chat is asked to bring into view: which lane, how to know the turn, and how many of his
 *  turns the chat must draw to hold it (find's own count of his turns newer than it, and one). */
export interface SaidFocus {
  host: string;
  lane: string;
  agentId: string;
  key: string;
  at: number | null;
  text: string;
  need: number;
}

let focus: SaidFocus | null = null;
const focusListeners = new Set<() => void>();

/** Ask the lane's chat to bring `turn` into view: it draws as many of his turns as it needs to, then scrolls to it. */
export function askSaidFocus(turn: SaidTurn): SaidFocus {
  const newer = newerThan(turn);
  focus = {
    host: turn.host, lane: turn.lane, agentId: turn.agentId, key: turn.key, at: turn.at, text: turn.text,
    need: Math.max(1, newer + 1),
  };
  for (const cb of focusListeners) cb();
  return focus;
}

/** The turn a lane's chat is asked to bring into view, or null. */
export function saidFocus(): SaidFocus | null {
  return focus;
}

/** The chat brought it into view (or gave up): the ask is spent. */
export function clearSaidFocus(asked: SaidFocus): void {
  if (focus !== asked) return;
  focus = null;
  for (const cb of focusListeners) cb();
}

function onFocus(cb: () => void): () => void {
  focusListeners.add(cb);
  return () => { focusListeners.delete(cb); };
}

/** React to the ask. */
export function useSaidFocus(): SaidFocus | null {
  return useSyncExternalStore(onFocus, saidFocus, saidFocus);
}

/** The first characters two readings of one message must share: the chat reads a message taken in mid run by its own
 *  route, so its words can differ from the walk's at the edges. */
const SAME_HEAD = 60;

/**
 * WHICH OF THE CHAT'S TURNS IS THE ONE ASKED FOR: the turn of his whose row was written at the same moment (the CLI's
 * own stamp, to the millisecond); with no stamp, the one with the same words or the same opening words. Newest first.
 * Null while the chat does not hold it yet. The time decides because the chat draws a message taken in mid run with the
 * CLI's reminder round it, which find's words leave off.
 */
export function focusedTurn<T extends {
  key: string; you: { text: string; at: number | null } | null; also?: ReadonlyArray<{ text: string; at: number | null }>;
}>(
  turns: readonly T[], asked: Pick<SaidFocus, 'at' | 'text'>,
): T | null {
  const head = asked.text.slice(0, SAME_HEAD);
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const opener = turns[i].you;
    if (opener === null) continue;
     
    for (const you of [opener, ...(turns[i].also ?? [])]) {
      if (asked.at !== null) {
        if (you.at === asked.at) return turns[i];
        continue;
      }
      if (you.text === '') continue;
      if (you.text === asked.text || you.text.startsWith(head) || asked.text.startsWith(you.text.slice(0, SAME_HEAD))) {
        return turns[i];
      }
    }
  }
  return null;
}
