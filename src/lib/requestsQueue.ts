


import type { LaneAddress } from './laneMap';
import type { RequestView } from './requestsTypes';
import { macOffsetMs } from './macClock';
import { macZoneWord } from './macClock';

const DAY_MS = 86_400_000;

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

 
export function sastClock(at: number): string {
  const shifted = new Date(at + macOffsetMs(at));
  return `${String(shifted.getUTCHours()).padStart(2, '0')}:${String(shifted.getUTCMinutes()).padStart(2, '0')}`;
}

 
export function sastDay(at: number): string {
  const shifted = new Date(at + macOffsetMs(at));
  return `${DAYS[shifted.getUTCDay()]} ${shifted.getUTCDate()} ${MONTHS[shifted.getUTCMonth()]}`;
}

 
function sastDayNumber(at: number): number {
  return Math.floor((at + macOffsetMs(at)) / DAY_MS);
}

/** "09:00 (SAST)". */
export function sastTime(at: number): string {
  return `${sastClock(at)} (${macZoneWord(at)})`;
}

/** "Wed 30 Sep, 21:00 (SAST)", or "21:00 (SAST)" on the same day as `now`. */
export function sastWhen(at: number, now: number): string {
  return sastDayNumber(at) === sastDayNumber(now) ? sastTime(at) : `${sastDay(at)}, ${sastTime(at)}`;
}

 
export function queueDay(at: number, now: number): string {
  const diff = sastDayNumber(at) - sastDayNumber(now);
  if (diff === 0) return 'Today';
  if (diff === -1) return 'Yesterday';
  if (diff === 1) return 'Tomorrow';
  return sastDay(at);
}

/** "Today 08:25 (SAST)": a moment in a row's details, the zone in brackets. */
export function queueMoment(at: number, now: number): string {
  return `${queueDay(at, now)} ${sastTime(at)}`;
}

/** The status word as written, with a capital. */
export function statusWord(word: string): string {
  return word === '' ? word : `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
}



export function closedWord(ask: Pick<RequestView, 'status' | 'effective'>): 'cancelled' | 'removed' | null {
  for (const word of [ask.status, ask.effective]) {
    if (word === 'removed') return 'removed';
    if (word === 'cancelled') return 'cancelled';
  }
  return null;
}



export function nudgeable(
  ask: Pick<RequestView, 'tone' | 'waitsOnOperator' | 'waitsOnOutside'> & Partial<Pick<RequestView, 'status' | 'effective'>>,
): boolean {
  if (closedWord({ status: ask.status ?? '', effective: ask.effective ?? '' }) !== null) return false;
  return ask.tone === 'stuck' && !ask.waitsOnOperator && ask.waitsOnOutside === null;
}

/** Whether an ask belongs to this lane's inbox: owned by the lane's seat, or,
 *  when the owner maps to no seat on the rail, owned by the lane by name. */
export function ownedBy(ask: Pick<RequestView, 'seatId' | 'owner'>, address: LaneAddress, seatId: string | null): boolean {
  if (seatId !== null && ask.seatId === seatId) return true;
  return ask.seatId === null && ask.owner === address.lane;
}

/** The kind of an ask, which decides its mark, its State word and its group. */
export type QueueKind = 'needs' | 'moving' | 'quiet' | 'done' | 'cancelled' | 'removed';



export function queueKind(ask: RequestView): QueueKind {
  const closed = closedWord(ask);
  if (closed !== null) return closed;
  if (ask.tone === 'landed' || ask.effective === 'landed') return 'done';
  if (ask.waitsOnOperator) return 'needs';
  if (ask.tone === 'stuck') return 'quiet';
  return 'moving';
}



export function laneNeedsYou(asks: readonly RequestView[], address: LaneAddress, seatId: string | null): number {
  return laneNeedsYouAsks(asks, address, seatId).length;
}

/** The asks {@link laneNeedsYou} counts, for the tray's new dot to remember by
 *  id (lib/inboxSeen): one rule, so the count and the dot cannot disagree. A
 *  cancelled or removed ask never needs him, whatever its waiting field says. */
export function laneNeedsYouAsks(
  asks: readonly RequestView[], address: LaneAddress, seatId: string | null,
): RequestView[] {
  return asks.filter((ask) => ownedBy(ask, address, seatId) && queueKind(ask) === 'needs');
}

/* ---------- the plain title ---------- */

/** Where a long request is cut for its fallback title: the first clause break
 *  past this many characters, so the title is never cut mid sentence. */
const CLAUSE_BREAKS = [': ', '; ', ' (', '. ', ' - '] as const;
const CLAUSE_MIN = 18;
/** About what the title column holds in the half width split at the title size
 *  (design 1: "Make Acme account switching reliable" is 43 and fits). */
export const FALLBACK_MAX = 44;



export function fallbackTitle(words: string): string {
  const questions = words.match(/(?:^|(?<=[.!?] ))[^.!?]+\?/g) ?? [];
  const question = questions.length > 0 ? questions[questions.length - 1].trim() : '';
  let out = question.length >= CLAUSE_MIN ? question : words.trim().replace(/\s+/g, ' ').replace(/\.$/, '');
  if (out !== question) {
    const cuts = CLAUSE_BREAKS.map((sep) => out.indexOf(sep)).filter((at) => at >= CLAUSE_MIN);
    if (cuts.length > 0) out = out.slice(0, Math.min(...cuts));
  }
  if (out.length > FALLBACK_MAX) {
    const space = out.lastIndexOf(' ', FALLBACK_MAX);
    out = space >= 12 ? out.slice(0, space) : out.slice(0, FALLBACK_MAX);
  }
  out = out.replace(/[\s,;:(]+$/, '');
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** The title a row draws, and whether a session wrote it. */
export function queueTitle(ask: Pick<RequestView, 'title' | 'words'>): { text: string; written: boolean } {
  const title = ask.title?.trim() ?? '';
  return title !== '' ? { text: title, written: true } : { text: fallbackTitle(ask.words), written: false };
}

/* ---------- one row ---------- */

/** The State word for an ask nobody has taken reads "Not started" (design 1). */
const MOVING_WORDS: Readonly<Record<string, string>> = {
  asked: 'Not started',
  taken: 'Taken',
  building: 'Building',
};

/** The State column's word. */
export function queueState(ask: Pick<RequestView, 'effective'>, kind: QueueKind): string {
  switch (kind) {
    case 'needs': return 'Needs you';
    case 'quiet': return 'Quiet';
    case 'done': return 'Done';
    case 'cancelled': return 'Cancelled';
    case 'removed': return 'Removed';
    default: return MOVING_WORDS[ask.effective] ?? statusWord(ask.effective);
  }
}

/** The When column's words, design 1's rule: a done or cancelled row says when
 *  it closed; a row with its due still ahead says "Due Tue 6 Oct 09:00"; a row
 *  that needs him or is quiet says since which day it last moved; a moving row
 *  says when it last moved. The zone is stated once beside Now. */
export function queueWhen(ask: RequestView, kind: QueueKind, now: number): string {
  const moved = `${queueDay(ask.updatedAtMs, now)} ${sastClock(ask.updatedAtMs)}`;
  if (kind === 'done' || kind === 'cancelled' || kind === 'removed') return moved;
  if (ask.dueAtMs !== null && ask.dueAtMs > now && (kind === 'needs' || kind === 'moving')) {
    return `Due ${queueDay(ask.dueAtMs, now)} ${sastClock(ask.dueAtMs)}`;
  }
  if (kind === 'needs' || kind === 'quiet') return `since ${queueDay(ask.updatedAtMs, now)}`;
  return moved;
}

/** One row as the Queue draws it. */
export interface QueueRow {
  ask: RequestView;
  kind: QueueKind;
  title: string;
  /** The title came from the ask's own title field, not the fallback. */
  written: boolean;
  state: string;
  when: string;
}

/** Make one row. */
export function queueRow(ask: RequestView, now: number): QueueRow {
  const kind = queueKind(ask);
  const title = queueTitle(ask);
  return { ask, kind, title: title.text, written: title.written, state: queueState(ask, kind), when: queueWhen(ask, kind, now) };
}

/* ---------- the whole Queue ---------- */

/** One topic heading and its rows. */
export interface QueueTopic {
  name: string;
  rows: readonly QueueRow[];
}

/** The heading at the foot. */
export type DoneLabel = 'Done today' | 'Done yesterday' | 'Done recently';

/** The whole Queue for one lane. */
export interface QueueAgenda {
  /** Every open request (needs him, moving, quiet), grouped. */
  topics: readonly QueueTopic[];
  /** The foot: finished and cancelled requests, newest first. */
  done: readonly QueueRow[];
  doneLabel: DoneLabel;
  /** The count line. */
  counts: { needs: number; moving: number; quiet: number; done: number };
  /** Open requests: the Queue tab's number. */
  open: number;
  /** The quiet asks a Nudge can reach (lib/nudge decides whether it is ready). */
  nudgeable: readonly RequestView[];
}

/** The topic a request with none files under. */
export const OTHER_TOPIC = 'Other';

/** How many closed rows the foot keeps when nothing closed today or yesterday. */
const DONE_RECENT = 2;
/** And how far back it looks for them. */
const DONE_RECENT_MS = 14 * DAY_MS;

const KIND_ORDER: Readonly<Record<QueueKind, number>> = { needs: 0, moving: 1, quiet: 2, done: 3, cancelled: 3, removed: 4 };

/** Inside a topic: needs him (earliest due first, no due last), then moving,
 *  then quiet, each newest first. */
function inTopic(a: QueueRow, b: QueueRow): number {
  const kinds = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  if (kinds !== 0) return kinds;
  if (a.kind === 'needs') {
    const da = a.ask.dueAtMs ?? Number.POSITIVE_INFINITY;
    const db = b.ask.dueAtMs ?? Number.POSITIVE_INFINITY;
    if (da !== db) return da < db ? -1 : 1;
  }
  return b.ask.updatedAtMs - a.ask.updatedAtMs || a.ask.askedAtMs - b.ask.askedAtMs || a.ask.key.localeCompare(b.ask.key);
}

/** One lane's Queue, from the judged rows, the clock and the lane's declared
 *  topic list (the order is only a tie break: what a topic holds decides). */
export function queueAgenda(
  asks: readonly RequestView[],
  address: LaneAddress,
  seatId: string | null,
  now: number,
  declared: readonly string[] = [],
): QueueAgenda {
  const rows = asks.filter((ask) => ownedBy(ask, address, seatId)).map((ask) => queueRow(ask, now))
    .filter((row) => row.kind !== 'removed');
  const open = rows.filter((row) => row.kind === 'needs' || row.kind === 'moving' || row.kind === 'quiet');

  const byTopic = new Map<string, QueueRow[]>();
  for (const row of open) {
    const name = row.ask.topic?.trim() || OTHER_TOPIC;
    const list = byTopic.get(name);
    if (list) list.push(row); else byTopic.set(name, [row]);
  }
  const band = (list: readonly QueueRow[]) =>
    list.some((row) => row.kind === 'needs') ? 0 : list.some((row) => row.kind === 'moving') ? 1 : 2;
  const newest = (list: readonly QueueRow[]) => Math.max(...list.map((row) => row.ask.updatedAtMs));
  const place = (name: string) => { const at = declared.indexOf(name); return at < 0 ? declared.length : at; };
  const topics = [...byTopic.entries()]
    .sort(([na, a], [nb, b]) => band(a) - band(b)
      || Number(na === OTHER_TOPIC) - Number(nb === OTHER_TOPIC)
      || newest(b) - newest(a)
      || place(na) - place(nb)
      || na.localeCompare(nb))
    .map(([name, list]) => ({ name, rows: [...list].sort(inTopic) }));

  const closed = rows.filter((row) => (row.kind === 'done' || row.kind === 'cancelled') && row.ask.updatedAtMs <= now)
    .sort((a, b) => b.ask.updatedAtMs - a.ask.updatedAtMs || a.ask.key.localeCompare(b.ask.key));
  const today = sastDayNumber(now);
  const onDay = (day: number) => closed.filter((row) => sastDayNumber(row.ask.updatedAtMs) === day);
  let done = onDay(today);
  let doneLabel: DoneLabel = 'Done today';
  if (done.length === 0) {
    done = onDay(today - 1);
    doneLabel = 'Done yesterday';
  }
  if (done.length === 0) {
    done = closed.filter((row) => now - row.ask.updatedAtMs <= DONE_RECENT_MS).slice(0, DONE_RECENT);
    doneLabel = 'Done recently';
  }

  const count = (kind: QueueKind) => open.filter((row) => row.kind === kind).length;
  return {
    topics,
    done,
    doneLabel,
    counts: { needs: count('needs'), moving: count('moving'), quiet: count('quiet'), done: done.length },
    open: open.length,
    nudgeable: open.filter((row) => nudgeable(row.ask)).map((row) => row.ask),
  };
}

/** "No move since Wed 30 Sep, 21:00 (SAST)." for a quiet row's tip. */
export function quietSince(ask: Pick<RequestView, 'updatedAtMs'>, now: number): string {
  return `No move since ${sastWhen(ask.updatedAtMs, now)}.`;
}
