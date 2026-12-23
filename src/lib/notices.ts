


export type NoticeTone = 'problem' | 'info';

/** One raiser of a condition: a lane, a host, a single failed press. */
export interface NoticeSource {
  id: string;
  /** How many of the condition this source holds (a lane with three unsent
   *  messages is one source with a count of three). */
  count: number;
  /** A short name for the details list, such as the lane. */
  label?: string;
  /** The underlying reason, verbatim, for the details. */
  detail?: string;
}

export interface Notice {
  /** The condition's key. Two raises with one key are one line. */
  key: string;
  tone: NoticeTone;
  /** The one line, already worded for the current count. */
  text: string;
  /** True when {@link text} already says the count, so the area draws no
   *  numeral beside it. */
  countInText: boolean;
  /** Sum of every source's count. */
  count: number;
  sources: NoticeSource[];
  /** Stays until resolved. Never dismissible, never on a clock. */
  persistent: boolean;
  /** `live` while true, `resolved` for the one line that says it cleared,
   *  `fading` for the fade before it is removed. */
  phase: 'live' | 'resolved' | 'fading';
  /** When this line last changed, for ordering. */
  at: number;
  

  hidden?: boolean;
  /** One quiet door the line carries: the words of a press and what it does, such as "Open Quarry's chat" (his inbox reply
   *  went through to a lane that is not on screen). Drawn as a text button beside the line; absent on most notices. */
  open?: NoticeDoor;
}

/** The door a notice may carry: the words on its button and the one act the press makes. */
export interface NoticeDoor {
  words: string;
  run: () => void;
}

export interface RaiseNotice {
  key: string;
  /** The sentence, or a function of the grouped count that words it. */
  text: string | ((count: number) => string);
  tone?: NoticeTone;
  /** A condition that stays until it is resolved. */
  persistent?: boolean;
  /** Who raises it. A raise with a source already present REPLACES that
   *  source's count (a lane saying "3 unsent" then "2 unsent" is 2, not 5).
   *  Without one, every raise is a fresh occurrence and the count grows. */
  source?: string;
  label?: string;
  count?: number;
  detail?: string;
  /** What the line says once, when the condition clears. */
  resolvedText?: string;
  /** A quiet door beside the line (see {@link Notice.open}). The newest raise's door is the one drawn. */
  open?: NoticeDoor;
}



export const NOTICE_LINGER_MS = 5_000;
/** The fade itself; NoticeArea.module.css's `.line` transition is this long,
 *  and it is the app's one exit token, --dur-exit (0.18s), since the motion
 *  round of 2026-09-25 (it was 320ms). tests/noticeArea holds the pair. */
export const NOTICE_FADE_MS = 180;

interface Entry {
  notice: Notice;
  words: string | ((count: number) => string);
  resolvedText?: string;
  held: boolean;
  timer: ReturnType<typeof setTimeout> | null;
   
  hiddenAt: number | null;
}

const entries = new Map<string, Entry>();
const subs = new Set<() => void>();
let seq = 0;
let clock = 0;
let snapshot: readonly Notice[] = [];

function word(words: Entry['words'], count: number): string {
  return typeof words === 'function' ? words(count) : words;
}

function publish(): void {
  snapshot = Array.from(entries.values(), (e) => e.notice);
  subs.forEach((cb) => cb());
}

function stopClock(e: Entry): void {
  if (e.timer !== null) clearTimeout(e.timer);
  e.timer = null;
}

/** Arm the stand-then-fade clock for anything that is not a live persistent
 *  condition. A held line (open, or under the pointer) waits. */
function arm(e: Entry): void {
  stopClock(e);
  if (e.held) return;
  if (e.notice.persistent && e.notice.phase === 'live') return;
  const key = e.notice.key;
  e.timer = setTimeout(() => {
    const now = entries.get(key);
    if (now !== e) return;
    e.notice = { ...e.notice, phase: 'fading' };
    publish();
    e.timer = setTimeout(() => {
      if (entries.get(key) !== e) return;
      entries.delete(key);
      publish();
    }, NOTICE_FADE_MS);
  }, NOTICE_LINGER_MS);
}

function total(sources: NoticeSource[]): number {
  return sources.reduce((n, s) => n + s.count, 0);
}

/**
 * Raise, or add to, one condition. Returns the source id, which is what
 * {@link resolveNotice} takes to withdraw just this raiser.
 */
export function raiseNotice(input: RaiseNotice): string {
  const source: NoticeSource = {
    id: input.source ?? `occurrence-${(seq += 1)}`,
    count: Math.max(0, input.count ?? 1),
    ...(input.label ? { label: input.label } : {}),
    ...(input.detail ? { detail: input.detail } : {}),
  };
  const prior = entries.get(input.key);
  const kept = prior && prior.notice.phase === 'live' ? prior.notice.sources : [];
  const sources = [...kept.filter((s) => s.id !== source.id), source];
  const count = total(sources);
  const persistent = input.persistent === true || (prior?.notice.phase === 'live' && prior.notice.persistent);
  const tone: NoticeTone = input.tone === 'problem' || (prior?.notice.phase === 'live' && prior.notice.tone === 'problem')
    ? 'problem' : (input.tone ?? 'problem');
  const entry: Entry = prior
    ?? { notice: undefined as unknown as Notice, words: input.text, held: false, timer: null, hiddenAt: null };
  /* PUT AWAY STAYS AWAY until there is more of it than he put away. A lane
   * repeating the same fact is not news; a new occurrence is. */
  if (prior?.notice.phase !== 'live' || (entry.hiddenAt !== null && count > entry.hiddenAt)) entry.hiddenAt = null;
  entry.words = input.text;
  if (input.resolvedText !== undefined) entry.resolvedText = input.resolvedText;
  entry.notice = {
    key: input.key,
    tone,
    text: word(input.text, count),
    countInText: typeof input.text === 'function',
    count,
    sources,
    persistent,
    phase: 'live',
    at: (clock += 1),
    ...(entry.hiddenAt !== null ? { hidden: true } : {}),
    ...(input.open ? { open: input.open } : {}),
  };
  entries.set(input.key, entry);
  arm(entry);
  publish();
  return source.id;
}

/**
 * Withdraw a raiser. With no source, the whole condition clears. When the last
 * source goes, a persistent line says its resolved sentence once and fades; a
 * transient one simply goes, because an event that is taken back was never a
 * condition that could be "resolved".
 */
export function resolveNotice(key: string, source?: string, resolvedText?: string): void {
  const e = entries.get(key);
  if (!e || e.notice.phase !== 'live') return;
  const sources = source === undefined ? [] : e.notice.sources.filter((s) => s.id !== source);
  if (sources.length === e.notice.sources.length && source !== undefined) return;
  if (sources.length > 0) {
    const count = total(sources);
    e.notice = { ...e.notice, sources, count, text: word(e.words, count) };
    publish();
    return;
  }
  if (!e.notice.persistent) {
    stopClock(e);
    entries.delete(key);
    publish();
    return;
  }
  const said = resolvedText ?? e.resolvedText ?? `Resolved: ${e.notice.text}`;
  e.notice = {
    ...e.notice, sources: [], count: 0, text: said, countInText: true, phase: 'resolved', at: (clock += 1),
  };
  arm(e);
  publish();
}

/** Take a raiser back WITHOUT saying anything resolved: the raiser went away
 *  (a surface unmounted) and saw nothing clear. The line goes when its last
 *  source does. */
export function withdrawNotice(key: string, source: string): void {
  const e = entries.get(key);
  if (!e || e.notice.phase !== 'live') return;
  const sources = e.notice.sources.filter((s) => s.id !== source);
  if (sources.length === e.notice.sources.length) return;
  if (sources.length === 0) {
    stopClock(e);
    entries.delete(key);
  } else {
    const count = total(sources);
    e.notice = { ...e.notice, sources, count, text: word(e.words, count) };
  }
  publish();
}



export function dismissNotice(key: string): boolean {
  const e = entries.get(key);
  if (!e) return false;
  if (e.notice.persistent && e.notice.phase === 'live') return false;
  stopClock(e);
  entries.delete(key);
  publish();
  return true;
}



export function holdNotice(key: string, held: boolean): void {
  const e = entries.get(key);
  if (!e || e.held === held) return;
  e.held = held;
  if (!held && e.notice.phase === 'fading') e.notice = { ...e.notice, phase: e.notice.count > 0 ? 'live' : 'resolved' };
  arm(e);
  publish();
}



export function hideNotice(key: string): boolean {
  const e = entries.get(key);
  if (!e) return false;
  if (!(e.notice.persistent && e.notice.phase === 'live')) return dismissNotice(key);
  e.hiddenAt = e.notice.count;
  e.notice = { ...e.notice, hidden: true };
  publish();
  return true;
}

/* THE PILL ROW CLAIMS THE NOTICES. While a dock is mounted its lower row draws
 * every notice as a pill, and the floating notice area draws nothing, so no
 * notice floats over a pane. A window with no dock (a detached chat) keeps the
 * area, because a notice must always have somewhere to be seen. */
let pillHosts = 0;

/** Called by the dock's pill row on mount; the returned function releases it. */
export function claimNoticeHost(): () => void {
  pillHosts += 1;
  publish();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    pillHosts = Math.max(0, pillHosts - 1);
    publish();
  };
}

/** Whether a dock's pill row is drawing the notices. */
export function noticeHostClaimed(): boolean {
  return pillHosts > 0;
}

export function subscribeNotices(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

export function noticesSnapshot(): readonly Notice[] {
  return snapshot;
}

/** Tests only: a clean store between cases. */
export function resetNotices(): void {
  entries.forEach(stopClock);
  entries.clear();
  publish();
}

/* ---- THE UNDELIVERED MESSAGE CONDITION --------------------------------------
 * For the lost send fix: a message typed to a lane that DMUX could not confirm
 * as delivered. DMUX does not resend it; its words stay in the lane's draft.
 * One persistent line for the whole estate, one source per lane with that
 * lane's count, resolved when every lane is clear. */

export const NOT_DELIVERED_KEY = 'not-delivered';

export function notDeliveredSentence(n: number): string {
  return n === 1
    ? '1 message is not delivered yet. It is kept in its lane.'
    : `${n} messages are not delivered yet. They are kept in their lanes.`;
}

/** Say that `count` messages to `lane` are not confirmed yet. Call again
 *  with the new count as it changes; a count of zero is the same as
 *  {@link resolveNotDelivered}. */
export function reportNotDelivered(lane: string, count: number, detail?: string): void {
  if (count <= 0) {
    resolveNotDelivered(lane);
    return;
  }
  raiseNotice({
    key: NOT_DELIVERED_KEY,
    tone: 'problem',
    persistent: true,
    source: lane,
    label: lane,
    count,
    detail,
    text: notDeliveredSentence,
    resolvedText: 'Every message is delivered.',
  });
}

/** Every message to `lane` is confirmed. */
export function resolveNotDelivered(lane: string): void {
  resolveNotice(NOT_DELIVERED_KEY, lane);
}
