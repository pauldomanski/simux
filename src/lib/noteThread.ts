

import { useSyncExternalStore } from 'react';
import { answerHeader, unquoteScalar } from './answerHeader';
import { rowHost, rowId, rowImportant, rowSupersedes, supersedesList, type AnswerRowRead, type AnswersFeed, type AnswersFetch } from './answers';
import { answerDelivers } from './answerFields';
import { rowWaitsOnHim } from './inboxPanelLook';
import type { ChatTurn, ChatYou } from './laneChat';

/** How long an answer stands in sight before its gold dot clears (the prototype's SEEN_MS; his default). */
export const THREAD_SEEN_MS = 1_200;
 
export const THREAD_WATCH_MS = 24 * 60 * 60 * 1000;
/** How far a stop note's `delivered:` stamp can stand from the end of the lane's turn it closes. The estate's stop hook
 *  writes the note before the CLI writes its end of turn row: measured on the SIMUX lead's transcript of 17 Nov 2026, the
 *  note delivered 05:59:04Z, the hook summary at 05:59:09.603Z and the end row at 05:59:09.612Z, so the end stands up to
 *  the hook's own 30 s limit after the note, and never long before it. */
export const STOP_NOTE_AFTER_MS = 45_000;
export const STOP_NOTE_SLACK_MS = 3 * 60 * 1000;
/** AFTER A RESTART (F8), how long a fresh stop note is held for the lane's record to be read once, from the first listing
 *  that showed it here. Past it the note is drawn as the row it is, as before F8, so no stop note is ever hidden longer. */
export const RECORD_WAIT_MS = 90_000;
/** A turn of the lane's still open this long after it began is not taken as the one a note was filed in. */
const OPEN_TURN_MS = 6 * 60 * 60 * 1000;

const STORE_KEY = 'simux.noteThread.v1';
const SENDS_KEPT = 60;
const FOLDED_KEPT = 400;
const GOLD_KEPT = 60;

/** One note by its box, lane and file. */
export interface ThreadNote {
  host: string;
  lane: string;
  file: string;
}

/** A note's key: its box, lane and file (the same key lib/pageChatFold keeps his unsent words by). */
export function threadKey(note: ThreadNote): string {
  return `${note.host}\u0000${note.lane}\u0000${note.file}`;
}

function laneKey(host: string, lane: string): string {
  return `${host}\u0000${lane}`;
}

/** A row's note, by its box, lane and file. */
export function threadNoteOf(row: AnswerRowRead): ThreadNote {
  return { host: rowHost(row), lane: row.lane, file: row.file };
}

/** One turn of the lane's, as the fold reads it. */
interface TurnSeen {
  startedAt: number | null;
  /** When it ended, or null while the lane is still at it. */
  endedAt: number | null;
   
  his: boolean;
  /** Each message of his in the turn: the note it answered, or null for words that answered no note. */
  about: (string | null)[];
   
  answered: boolean;
}

/* ---- THE ONE MEMORY ------------------------------------------------------------------------------------------------- */

let sends = new Map<string, ThreadNote & { at: number; was?: string[] }>();
let gold = new Set<string>();
let folded = new Map<string, number>();
const turns = new Map<string, TurnSeen[]>();
const seenSay = new Map<string, string | null>();
/** The lanes whose record a mounted watcher reads (components/terminal/PageChat `ThreadWatchFor`), by box and lane: how
 *  many threads of each are watched now. Only these lanes' stop notes wait for the record (F8). */
const watching = new Map<string, number>();
/** Each stop note this run's listing showed while its lane's record was unread (F8), by its row id: when it was first
 *  listed, its lane, and whether it is held. One not held at its first listing is never held later in the run, so a note
 *  once drawn as a row never leaves the list for the wait. */
const firstListed = new Map<string, { at: number; lane: string; held: boolean }>();
let inSight: string | null = null;
/** The pinned notes whose chats stand out in front of him now (lib/notePin; ask 83673e): in sight as the chosen one is. */
let pinnedSight = new Set<string>();
const seenTimers = new Map<string, ReturnType<typeof setTimeout>>();
let raw: AnswersFetch | null = null;
let stamp = 0;
let loaded = false;
const listeners = new Set<() => void>();

function told(): void {
  stamp += 1;
  for (const listen of listeners) listen();
}

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    const text = window.localStorage.getItem(STORE_KEY);
    if (text === null) return;
    const kept = JSON.parse(text) as { sends?: [string, ThreadNote & { at: number; was?: string[] }][]; gold?: string[]; folded?: [string, number][] };
    const cut = Date.now() - 3 * THREAD_WATCH_MS;
    sends = new Map((kept.sends ?? []).filter(([, s]) => typeof s?.at === 'number' && s.at > cut));
    gold = new Set((kept.gold ?? []).filter((k) => typeof k === 'string'));
    folded = new Map((kept.folded ?? []).filter(([k, at]) => typeof k === 'string' && typeof at === 'number'));
  } catch {
    /* Nothing kept, or nothing readable: start clean. */
  }
}

function save(): void {
  const tail = <T>(list: T[], most: number): T[] => list.slice(Math.max(0, list.length - most));
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify({
      sends: tail([...sends], SENDS_KEPT), gold: tail([...gold], GOLD_KEPT), folded: tail([...folded], FOLDED_KEPT),
    }));
  } catch {
    /* No storage here: the memory still holds for this run. */
  }
}

 

 
export function threadSent(note: ThreadNote, at = Date.now()): void {
  load();
  const key = threadKey(note);
  sends.delete(key);
  settled.delete(key);
  sends.set(key, { host: note.host, lane: note.lane, file: note.file, at });
  save();
  told();
}

/** The threads he has spoken in within the watch, newest last. */
export function threadsWatched(now = Date.now()): (ThreadNote & { at: number; was?: string[] })[] {
  load();
  return [...sends].filter(([key, s]) => now - s.at < THREAD_WATCH_MS && now < (settled.get(key) ?? Number.POSITIVE_INFINITY))
    .map(([, s]) => s);
}

/** The threads watched, kept current for the watcher (components/terminal/PageChat `NoteThreadWatch`). */
export function useThreadsWatched(): (ThreadNote & { at: number; was?: string[] })[] {
  useSyncExternalStore(subscribe, () => stamp, () => stamp);
  return threadsWatched();
}

/* ---- IS HE LOOKING AT IT ------------------------------------------------------------------------------------------- */

function hidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/** Is this note's chat in front of him now: its row chosen, or pinned, with its chat out, the window not hidden. */
export function threadInSight(key: string): boolean {
  return (inSight === key || pinnedSight.has(key)) && !hidden();
}

/** EACH CHAT IN SIGHT CLEARS ITS OWN GOLD DOT once it has stood there a moment: the chosen one and every pinned one out.
 *  A chat that leaves sight, or the window hidden, stops its clock; one still in sight keeps the clock it has. */
function armSeen(): void {
  const now = new Set(pinnedSight);
  if (inSight !== null) now.add(inSight);
  for (const [key, timer] of seenTimers) {
    if (now.has(key) && !hidden()) continue;
    clearTimeout(timer);
    seenTimers.delete(key);
  }
  if (hidden()) return;
  for (const key of now) {
    if (!gold.has(key) || seenTimers.has(key)) continue;
    seenTimers.set(key, setTimeout(() => {
      seenTimers.delete(key);
      if (!threadInSight(key) || !gold.delete(key)) return;
      save();
      told();
    }, THREAD_SEEN_MS));
  }
}

let watchingVisibility = false;
function watchVisibility(): void {
  if (watchingVisibility || typeof document === 'undefined') return;
  watchingVisibility = true;
  document.addEventListener('visibilitychange', armSeen);
}

/** The note whose chat stands open in front of him now, or null (components/terminal/InboxPanel says). Seeing it clears
 *  its gold dot once it has stood there {@link THREAD_SEEN_MS}. */
export function setThreadInSight(key: string | null): void {
  load();
  watchVisibility();
  if (inSight === key) return;
  inSight = key;
  armSeen();
}

/** The pinned notes whose chats stand out in front of him now (components/terminal/InboxPanel says). */
export function setPinnedThreadsInSight(keys: readonly string[]): void {
  load();
  watchVisibility();
  const next = new Set(keys);
  if (next.size === pinnedSight.size && [...next].every((key) => pinnedSight.has(key))) return;
  pinnedSight = next;
  armSeen();
}

/* ---- THE LANE'S ANSWER, AND THE GOLD DOT ---------------------------------------------------------------------------- */

/** THE NEWEST LINE OF THE LANE'S ABOUT A NOTE, as the watcher reads the lane's transcript. The first reading is where the
 *  thread stands; a newer line after it lights the gold dot unless the chat is in front of him. */
export function heardThreadTalk(note: ThreadNote, newest: string | null): void {
  load();
  const key = threadKey(note);
  if (!seenSay.has(key)) { seenSay.set(key, newest); return; }
  if (newest === null || seenSay.get(key) === newest) return;
  seenSay.set(key, newest);
  if (threadInSight(key) || gold.has(key)) return;
  gold.add(key);
  save();
  told();
}

/** Does this note wear the gold dot of an answer in its thread he has not seen? */
export function threadGold(key: string): boolean {
  load();
  return gold.has(key);
}

/** The gold of one note, kept current. */
export function useThreadGold(key: string): boolean {
  /* The snapshot is this note's own yes or no, so a mark that moves draws again only its own row, never every card. */
  return useSyncExternalStore(subscribe, () => threadGold(key), () => threadGold(key));
}

/** Every gold note's key, and a number that moves when they change (for a memo). */
export function useThreadGoldStamp(): number {
  return useSyncExternalStore(subscribe, () => stamp, () => stamp);
}

/* ---- THE FOLD OF THE LANE'S NOTE INTO THE THREAD -------------------------------------------------------------------- */

function aboutOf(you: ChatYou): string | null {
  return you.note ?? null;
}



export function heardThreadTurns(host: string, lane: string, read: readonly ChatTurn[]): boolean {
  /* EVERY TURN, his or the lane's own, so a stop note is matched to the turn it truly closes and never to an earlier
   * one of his that a turn of the lane's own followed. */
  const seen: TurnSeen[] = [];
  for (const turn of read) {
    const opened = turn.you !== null && turn.opener === 'you';
    const his: ChatYou[] = opened ? [turn.you!, ...(turn.also ?? [])] : [];
    let answered = false;
    for (const row of turn.rows) {
      if (row.kind === 'you') { his.push(row); answered = false; continue; }
      if (row.kind === 'say') answered = true;
    }
    seen.push({ startedAt: turn.startedAt, endedAt: turn.endedAt, his: opened, about: his.map(aboutOf), answered });
  }
  const key = laneKey(host, lane);
  const was = turns.get(key);
  if (was !== undefined && JSON.stringify(was) === JSON.stringify(seen)) return false;
  turns.set(key, seen);
  /* A TURN THAT WAS OPEN AND HAS NOW ENDED: the lane's note for it is on its way or already filed, so the inbox is read
   * once at once (lib/inboxCadence `readInboxNow`) and lands in seconds, not at the next tick. */
  if (was !== undefined && seen.some((turn) => turn.endedAt !== null && was.some((old) => old.endedAt === null && old.startedAt === turn.startedAt))) {
    turnEndHeard?.();
  }
  settleWatch(host, lane, seen);
  return true;
}

/** A WATCHER NOW READS THIS LANE'S RECORD (components/terminal/PageChat `ThreadWatchFor`, a seat here and the inbox's
 *  watch mounted). Returns its own end, for the watcher's unmount: when the last one goes, a note held for the record is
 *  drawn at once, since nothing will read it now. */
export function threadWatchMounted(host: string, lane: string): () => void {
  const key = laneKey(host, lane);
  watching.set(key, (watching.get(key) ?? 0) + 1);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    const left = (watching.get(key) ?? 1) - 1;
    if (left > 0) { watching.set(key, left); return; }
    watching.delete(key);
    /* Released for good: a watch that comes back later never takes a drawn note off the list again. */
    for (const one of firstListed.values()) if (one.lane === key) one.held = false;
    if (holdTimer !== null) armHold(Date.now());
  };
}

let turnEndHeard: (() => void) | null = null;
/** The one who reads the inbox says what to do when a watched lane's turn ends (App.tsx: an inbox read at once). */
export function onThreadTurnEnd(run: (() => void) | null): void {
  turnEndHeard = run;
}

 
function onlyAbout(turn: TurnSeen, file: string): boolean {
  return turn.his && turn.about.length > 0 && turn.about.every((one) => one === file);
}



const settled = new Map<string, number>();
let settleTimer: ReturnType<typeof setTimeout> | null = null;
function settleWatch(host: string, lane: string, seen: readonly TurnSeen[]): void {
  let next: number | null = null;
  for (const [key, sent] of sends) {
    if (sent.host !== host || sent.lane !== lane || settled.has(key)) continue;
    const done = seen.find((turn) => (onlyAbout(turn, sent.file) || (sent.was ?? []).some((old) => onlyAbout(turn, old))) && turn.answered && turn.endedAt !== null && turn.endedAt >= sent.at - 60_000);
    if (done === undefined) continue;
    const until = done.endedAt! + STOP_NOTE_SLACK_MS + STOP_NOTE_AFTER_MS;
    settled.set(key, until);
    next = next === null ? until : Math.min(next, until);
  }
  if (next === null) return;
  if (settleTimer !== null) clearTimeout(settleTimer);
  settleTimer = setTimeout(() => { settleTimer = null; told(); }, Math.max(0, next - Date.now()) + 1_000);
}

function topField(head: string, name: string): string | null {
  for (const line of head.split('\n')) {
    const m = new RegExp(`^${name}:[ \\t]*(.*)$`).exec(line);
    if (m !== null) {
      const value = unquoteScalar(m[1]!.trim());
      return value === '' ? null : value;
    }
  }
  return null;
}

/** When a note was filed: its `delivered:` stamp, else the stamp its name starts with, else its `asked:`; ms or null. */
function filedAt(row: AnswerRowRead, head: string): number | null {
  const delivered = topField(head, 'delivered');
  const read = delivered === null ? Number.NaN : Date.parse(delivered);
  if (Number.isFinite(read)) return read;
  const named = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?Z/.exec(row.file);
  if (named !== null) {
    const [, y, mo, d, h, mi, s] = named;
    return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? '0'));
  }
  const asked = Date.parse(row.asked);
  return Number.isFinite(asked) ? asked : null;
}



export function threadFollowed(from: ThreadNote, to: ThreadNote): void {
  load();
  const fromKey = threadKey(from);
  const toKey = threadKey(to);
  if (fromKey === toKey) return;
  let changed = false;
  const sent = sends.get(fromKey);
  if (sent !== undefined) {
    sends.delete(fromKey);
    sends.set(toKey, { host: to.host, lane: to.lane, file: to.file, at: sent.at, was: [...(sent.was ?? []), from.file] });
    const until = settled.get(fromKey);
    settled.delete(fromKey);
    if (until !== undefined) settled.set(toKey, until);
    changed = true;
  }
  if (gold.delete(fromKey)) { gold.add(toKey); changed = true; }
  if (seenSay.has(fromKey)) { seenSay.set(toKey, seenSay.get(fromKey) ?? null); seenSay.delete(fromKey); }
  if (!changed) return;
  save();
  told();
}

 
function sendOf(host: string, lane: string, file: string): (ThreadNote & { at: number; was?: string[] }) | null {
  const own = sends.get(threadKey({ host, lane, file }));
  if (own !== undefined) return own;
  for (const one of sends.values()) {
    if (one.host === host && one.lane === lane && one.was?.includes(file) === true) return one;
  }
  return null;
}

/** The lane's stop note, as the estate's stop hook names it. */
const STOP_REPLY = /-stop-reply-\d{6}\.md$/;

/** Nothing on it that he must act on or open beyond its own one page of details: no question, no important mark, at
 *  most one page handed, and no prototype or website. */
function onlyWords(row: AnswerRowRead, text: string, head: string): boolean {
  if (rowWaitsOnHim(row) || rowImportant(row)) return false;
  const kind = topField(head, 'kind')?.toLowerCase() ?? '';
  if (kind === 'prototype' || kind === 'website') return false;
  const handed = answerDelivers(text);
  return handed.length === 0 || (handed.length === 1 && handed[0]!.kindWord?.trim().toLowerCase() === 'html');
}



export function isThreadAnswer(row: AnswerRowRead, onList: (note: ThreadNote) => boolean): boolean {
  load();
  const host = rowHost(row);
  const text = typeof row.body === 'string' ? row.body : typeof row.frontMatter === 'string' ? row.frontMatter : null;
  if (text === null) return false;
  const head = answerHeader(text);
  if (!onlyWords(row, text, head)) return false;
  const at = filedAt(row, head);
  const seen = turns.get(laneKey(host, row.lane));
  if (at === null || seen === undefined) return false;
  const sentFor = (file: string): (ThreadNote & { at: number }) | null => sendOf(host, row.lane, file);
  

  const replies = topField(head, 'replies');
  if (replies !== null && replies !== row.file) {
    const sent = sentFor(replies);
    const inTurn = seen.some((turn) => onlyAbout(turn, replies) && (turn.answered || turn.endedAt === null)
      && (turn.startedAt ?? Number.NEGATIVE_INFINITY) <= at + 5_000
      && (turn.endedAt === null ? at - (turn.startedAt ?? at) <= OPEN_TURN_MS : at <= turn.endedAt + STOP_NOTE_SLACK_MS));
    if (sent !== null && at >= sent.at - 60_000 && inTurn && onList(sent)) return true;
  }
  

  if (!STOP_REPLY.test(row.file)) return false;
  let closed: TurnSeen | null = null;
  for (const turn of seen) {
    if (turn.endedAt === null || turn.endedAt > at + STOP_NOTE_AFTER_MS || at - turn.endedAt > STOP_NOTE_SLACK_MS) continue;
    if (closed === null || Math.abs(turn.endedAt - at) < Math.abs(closed.endedAt! - at)) closed = turn;
  }
  if (closed === null || !closed.answered) return false;
  const about = closed.about[0];
  if (about === null || about === undefined || !onlyAbout(closed, about)) return false;
  const sent = sentFor(about);
  return sent !== null && sent.at <= at + 5_000 && onList(sent);
}



export function holdOfStopNote(row: AnswerRowRead, onList: (note: ThreadNote) => boolean, now = Date.now()): number | null {
  load();
  if (!STOP_REPLY.test(row.file)) return null;
  const host = rowHost(row);
  const text = typeof row.body === 'string' ? row.body : typeof row.frontMatter === 'string' ? row.frontMatter : null;
  if (text === null) return null;
  const head = answerHeader(text);
  if (!onlyWords(row, text, head)) return null;
  const at = filedAt(row, head);
  const seen = turns.get(laneKey(host, row.lane));
  if (at === null) return null;
  if (seen === undefined) {
    /* AFTER A RESTART (F8) the lane's record has not been read yet, so nothing is known of its turns: a stop note of a
     * lane he spoke to from a note's chat is held until the record is read once, but only while a watcher reads that
     * lane's record (a seat here and the inbox's watch mounted; nothing else ever reads it), and only for
     * {@link RECORD_WAIT_MS} from the first listing here that showed it. Then it is the row it is, as before. */
    const lane = laneKey(host, row.lane);
    const id = rowId(row);
    let first = firstListed.get(id);
    if (first === undefined) {
      /* Its first listing here decides, whatever it is: held only if a watcher reads the lane's record now and he spoke
       * to the lane from a note's chat before it was filed. */
      const spoke = [...sends.values()].some((sent) => sent.host === host && sent.lane === row.lane && sent.at <= at + 5_000
        && now - sent.at < THREAD_WATCH_MS && onList(sent));
      first = { at: now, lane, held: watching.has(lane) && spoke };
      firstListed.set(id, first);
    }
    if (!first.held || !watching.has(lane) || now >= first.at + RECORD_WAIT_MS) return null;
    return first.at + RECORD_WAIT_MS;
  }
  if (now >= at + STOP_NOTE_AFTER_MS) return null;
  for (const turn of seen) {
    if (turn.endedAt !== null || !turn.his || turn.about.length === 0) continue;
    if (turn.startedAt !== null && (turn.startedAt > at + 5_000 || at - turn.startedAt > OPEN_TURN_MS)) continue;
    const file = turn.about[0];
    if (file === null || file === undefined || !onlyAbout(turn, file)) continue;
    const sent = sendOf(host, row.lane, file);
    if (sent !== null && sent.at <= at + 5_000 && onList(sent)) return at + STOP_NOTE_AFTER_MS;
  }
  return null;
}

let holdEnd: (() => void) | null = null;
let holdTimer: ReturnType<typeof setTimeout> | null = null;
/** The writer of the listing says what to do when a hold runs out: read the raw listing again through itself. */
export function onThreadHoldEnd(run: (() => void) | null): void {
  holdEnd = run;
}
/** When the armed timer fires: the earliest hold's end, so a later hold never puts off an earlier one. */
let holdAt = Number.POSITIVE_INFINITY;
function armHold(until: number): void {
  if (holdTimer !== null && holdAt <= until) return;
  if (holdTimer !== null) clearTimeout(holdTimer);
  holdAt = until;
  holdTimer = setTimeout(() => { holdTimer = null; holdAt = Number.POSITIVE_INFINITY; told(); holdEnd?.(); }, Math.max(0, until - Date.now()) + 500);
}



export function foldThreadAnswers<F extends AnswersFeed>(feed: F, onList: (note: ThreadNote) => boolean): F {
  if (feed.kind !== 'read') return feed;
  load();
  const out = new Map<string, AnswerRowRead>();
  let added = false;
  for (const row of feed.rows) {
    const id = rowId(row);
    if (folded.has(id)) { out.set(id, row); continue; }
    if (!isThreadAnswer(row, onList)) {
      const until = holdOfStopNote(row, onList);
      if (until !== null) { out.set(id, row); armHold(until); }
      continue;
    }
    folded.set(id, Date.now());
    out.set(id, row);
    added = true;
  }
  if (added) save();
  /* The F8 stamps of notes no longer listed go, once there are many. */
  if (firstListed.size > FOLDED_KEPT) {
    const listedNow = new Set(feed.rows.map(rowId));
    for (const id of firstListed.keys()) if (!listedNow.has(id)) firstListed.delete(id);
  }
  if (out.size === 0) return feed;
  /* What a folded row replaced, by its lane, file and box, followed through a chain of folded rows. */
  const replaced = (host: string, lane: string, file: string, depth = 0): string[] => {
    const gone = out.get(rowId({ lane, file, host } as AnswerRowRead));
    if (gone === undefined || depth > 16) return [file];
    return supersedesList(rowSupersedes(gone)).flatMap((next) => replaced(host, lane, next, depth + 1));
  };
  const rows: AnswerRowRead[] = [];
  for (const row of feed.rows) {
    if (out.has(rowId(row))) continue;
    const names = supersedesList(rowSupersedes(row));
    if (names.some((file) => out.has(rowId({ lane: row.lane, file, host: rowHost(row) } as AnswerRowRead)))) {
      const now = [...new Set(names.flatMap((file) => replaced(rowHost(row), row.lane, file)))].filter((file) => file !== row.file);
      rows.push({ ...row, supersedes: now.join(', ') });
      continue;
    }
    rows.push(row);
  }
  return { ...feed, rows } as F;
}

/** The listing as the sweep last brought it, before the fold (the store keeps it here for a fold again). */
export function keepRawAnswers(feed: AnswersFetch): void {
  raw = feed;
}

/** The listing as the sweep last brought it, or null before one. */
export function rawAnswers(): AnswersFetch | null {
  return raw;
}

/** Back to the window's first state, for a test. Storage is the caller's to clear. */
export function resetNoteThreadForTest(): void {
  sends = new Map();
  gold = new Set();
  folded = new Map();
  turns.clear();
  settled.clear();
  if (settleTimer !== null) { clearTimeout(settleTimer); settleTimer = null; }
  if (holdTimer !== null) { clearTimeout(holdTimer); holdTimer = null; }
  holdAt = Number.POSITIVE_INFINITY;
  seenSay.clear();
  watching.clear();
  firstListed.clear();
  turnEndHeard = null;
  inSight = null;
  pinnedSight = new Set();
  for (const timer of seenTimers.values()) clearTimeout(timer);
  seenTimers.clear();
  raw = null;
  loaded = false;
  told();
}
