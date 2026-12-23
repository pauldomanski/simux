

import {
  boxHoldsHisWords, boxShowsStart, LATE_RECEIPT_FOR_MS, readDeliveryReceipt, recordProves, RECORD_CLOCK_SLACK_MS,
  type DeliveryRead,
} from './confirmedDraft';
import { LATE_ENTER_MS } from './lateEnter';
import { canonicalHost } from './lanes';
import { paneScan, paneScanAt } from './veil';

/** How long the turn waits between two reads of the lane while an earlier send is not yet proved: each read is one ssh
 *  round trip to the lane's host (its screen and its record), so at most one every two seconds, and only while a send
 *  truly waits. */
export const LANE_TURN_READ_MS = 2_000;
/** Past the first minute of a hold, the turn reads the lane this often: the earlier send's own road reads it every
 *  5 s meanwhile and settles it, and a host under load is not read every two seconds for twenty minutes. */
export const LANE_TURN_SLOW_READ_MS = 10_000;
/** The longest an earlier send whose road keeps its own proof holds the next one: the whole time that road looks for
 *  it after its Enter (lib/confirmedDraft LATE_RECEIPT_FOR_MS). */
export const LANE_TURN_HOLD_MS = LATE_RECEIPT_FOR_MS;


export const LANE_TURN_UNREACHED_MS = 120_000;


export const LANE_TURN_STUCK_MS = 120_000;
/** The longest one read of the lane is waited on before the loop reads again and checks the bound. */
const LANE_TURN_READ_CAP_MS = 30_000;

/** The statuses a lane at rest writes (lib/confirmedDraft keeps the same set for `laneIdle`). */
const AT_REST = new Set(['idle', 'shell']);

/** Why a turn was given. `clear`: nothing earlier was in flight. A lane that cannot be read is no reason: the turn
 *  waits on (ask d8db8d). */
export type LaneTurnEnd = 'clear' | 'recorded' | 'queued' | 'at rest' | 'ended' | 'timeout' | 'unreached' | 'stuck';

/** The words each ending journals, after "going: ". */
export const LANE_TURN_LINES: Record<Exclude<LaneTurnEnd, 'clear'>, string> = {
  recorded: 'the lane record now holds the earlier send',
  queued: 'the lane holds the earlier send in its own queue',
  'at rest': 'the lane CLI says its turn on the earlier send has ended',
  ended: 'the earlier send was let go by its own road',
  timeout: 'the earlier send was not proved within its wait',
  unreached: 'no read of the lane answered within its wait, so nothing was typed and his words are kept',
  stuck: 'his earlier words still sit in the lane box past its wait, so nothing was typed over them and his words are kept',
};

/** One send typed into the lane, not yet proved taken. */
interface InFlight {
  id: string;
  pty: string;
  message: string;
  sentAt: number;
  enterAt: number;
  /** Its own road still waits on a proof of it; absent for a road that keeps no proof of its own. */
  still?: () => boolean;
  /** Its own road has no proof of it at all yet (not even the chat's transcript row): it holds the next send for the
   *  long hold, not the minute. */
  unproved?: () => boolean;
}

interface LaneLine {
  last: InFlight | null;
  /** The turn: each taker waits for the one before it to type or give up. */
  line: Promise<void>;
}

const lanes = new Map<string, LaneLine>();

function laneKey(host: string, lane: string): string {
  return `${canonicalHost(host)}\u0000${lane}`;
}

function lineOf(host: string, lane: string): LaneLine {
  const key = laneKey(host, lane);
  let l = lanes.get(key);
  if (!l) {
    l = { last: null, line: Promise.resolve() };
    lanes.set(key, l);
  }
  return l;
}

/** A lane's turn, once taken. */
export interface LaneTurn {
  /** Why it was given. */
  end: LaneTurnEnd;
  /** This send's Enter went into the lane: the next send waits on it. */
  typed(s: {
    pty: string; message: string; sentAt: number; enterAt?: number; still?: () => boolean; unproved?: () => boolean;
  }): void;
  /** This send is done typing, or gave up: the next taker may go. Safe to call more than once. */
  done(): void;
}

export interface TakeLaneTurn {
  host: string;
  lane: string;
  /** This send's own id: an earlier send with the same id is this send typed before, and never holds it. */
  id: string;
  /** No longer this send's to type (removed, or a newer attempt owns it): the wait ends with null. */
  gone?: () => boolean;
  /** Told once, when the send starts to wait behind an earlier one. */
  onWait?: () => void;
  /** Told once, when a send that waited may go, with why. */
  onGo?: (end: Exclude<LaneTurnEnd, 'clear'>) => void;
  /** Where the lane is read; the real reading unless a test hands its own. */
  read?: (host: string, lane: string) => Promise<DeliveryRead | null>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => { setTimeout(done, Math.max(0, ms)); });
}

/** A read of the lane, or null once `ms` has passed without one. */
async function readWithin(
  read: (host: string, lane: string) => Promise<DeliveryRead | null>, host: string, lane: string, ms: number,
): Promise<DeliveryRead | null | 'late'> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<'late'>((done) => { timer = setTimeout(() => done('late'), Math.max(0, ms)); });
  try {
    return await Promise.race([read(host, lane).catch(() => null), late]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/** The pane, scanned after the earlier send's Enter, shows the lane holding a queue of its own, and no draft in its box
 *  (a draft there may be the earlier send's own words, stranded). */
function queuedSince(p: { pty: string; enterAt: number }): boolean {
  const scanAt = paneScanAt(p.pty);
  const scan = paneScan(p.pty);
  return scanAt !== null && scanAt >= p.enterAt && scan?.queued === true && scan.composer !== 'draft';
}

/** How long an earlier send may hold the next one, from its Enter: as long as its road looks for it while that road has
 *  no proof of it at all, else the minute. */
function holdOf(p: { unproved?: () => boolean }): number {
  return p.unproved?.() === true ? LANE_TURN_HOLD_MS : LATE_ENTER_MS;
}

/** This read shows the earlier send's words still in the lane's box. */
function earlierInBox(p: { message: string }, read: DeliveryRead): boolean {
  return boxShowsStart(read, p.message, true) || boxHoldsHisWords(read, p.message);
}

/** Has the earlier send been taken, by what this read and the pane say? Null while it has not. */
export function earlierTaken(p: {
  message: string; sentAt: number; enterAt: number; pty: string;
}, read: DeliveryRead | null): Exclude<LaneTurnEnd, 'clear' | 'ended' | 'timeout'> | null {
  if (read?.history && recordProves(read, p.message, p.sentAt)) return 'recorded';
  /* His earlier words still in the box: nothing below can call them taken, and nothing may be typed over them. */
  if (read && earlierInBox(p, read)) return null;
  if (queuedSince(p)) return 'queued';
  /* A read that failed outright (null), or came back without the lane's record (the pane holds no one Claude process
   * to read it from), proves nothing either way: the caller reads again and waits. */
  if (!read?.history) return null;
  const s = read.laneStatus;
  if (s && AT_REST.has(s.status) && s.at !== null && s.at >= p.enterAt + RECORD_CLOCK_SLACK_MS) return 'at rest';
  return null;
}

/** Wait until the earlier send is taken, its road settles it, the minute passes, or this send is gone. */
async function waitForEarlier(p: InFlight, o: TakeLaneTurn): Promise<Exclude<LaneTurnEnd, 'clear'> | null> {
  const read = o.read ?? readDeliveryReceipt;
  /* What the last read that answered showed of the box: his earlier words in it, or not. None yet: no read answered. */
  let lastBox: 'his' | 'clear' | null = null;
  /* When a read of the lane last answered, or when this wait began: the bound of {@link LANE_TURN_UNREACHED_MS}. */
  let lastAnswerAt = Date.now();
  for (;;) {
    if (o.gone?.()) return null;
    if (p.still && !p.still()) return 'ended';
    /* A lane no read answers for the whole bound: stop holding and say so. Never typed over, never a silent wait. */
    if (Date.now() - lastAnswerAt >= LANE_TURN_UNREACHED_MS) return 'unreached';
    const until = p.enterAt + holdOf(p);
    /* His earlier words still in the box well past the hold: nothing will press them (its own looks are over), so this
     * send stops waiting, says so, and types nothing over them. */
    if (Date.now() >= until + LANE_TURN_STUCK_MS && lastBox === 'his') return 'stuck';
    /* The hold's end lets the next send go only over a box the last answered read found without his earlier words. */
    if (Date.now() >= until && lastBox === 'clear') return 'timeout';
    /* Past the hold a read is given the whole cap, not the slow gap: a host that answers in fifteen seconds is slow, never
     * unreachable (polish audit F5 verdict, "a slow host is called unreachable"). */
    const left = Date.now() >= until ? LANE_TURN_READ_CAP_MS
      : Math.min(Math.max(until - Date.now(), LANE_TURN_SLOW_READ_MS), LANE_TURN_READ_CAP_MS);
    const now = await readWithin(read, o.host, o.lane, left);
    if (o.gone?.()) return null;
    if (p.still && !p.still()) return 'ended';
    /* A read that failed or came late is no answer: read again, and wait (ask d8db8d). */
    const answer = now === 'late' ? null : now;
    if (answer !== null) { lastBox = earlierInBox(p, answer) ? 'his' : 'clear'; lastAnswerAt = Date.now(); }
    const taken = answer === null ? null : earlierTaken(p, answer);
    if (taken !== null) return taken;
    const gap = Date.now() - p.enterAt < LATE_ENTER_MS ? LANE_TURN_READ_MS : LANE_TURN_SLOW_READ_MS;
    const toEnd = p.enterAt + holdOf(p) - Date.now();
    await sleep(toEnd > 0 ? Math.min(gap, toEnd) : gap);
  }
}

/**
 * TAKE THE LANE'S TURN before typing into it: wait for any send ahead in the line to type or give up, then, if the
 * last send typed into this lane is not yet proved taken, wait until it is (see this file's header). Answers the turn,
 * or null when the send was gone before its turn came. Call `typed` at its Enter and `done` once it is through typing,
 * on every road out.
 */
export async function takeLaneTurn(o: TakeLaneTurn): Promise<LaneTurn | null> {
  const l = lineOf(o.host, o.lane);
  let free: () => void = () => undefined;
  const mine = new Promise<void>((done) => { free = done; });
  const ahead = l.line;
  /* A taker that never calls `done` (a road that threw past its finally) frees the line by itself two minutes after its
   * turn was given. Armed only then: a taker still waiting for an earlier send holds the line for those behind it, so a
   * third send never passes a second that waits (ask d8db8d). */
  let leak: ReturnType<typeof setTimeout> | null = null;
  l.line = ahead.then(() => mine);
  let finished = false;
  const release = (): void => {
    if (finished) return;
    finished = true;
    if (leak !== null) clearTimeout(leak);
    free();
  };
  const turn = (end: LaneTurnEnd): LaneTurn => {
    if (!finished && leak === null) leak = setTimeout(() => free(), 2 * LATE_ENTER_MS);
    return given(end);
  };
  const given = (end: LaneTurnEnd): LaneTurn => ({
    end,
    typed: (s) => {
      l.last = {
        id: o.id, pty: s.pty, message: s.message, sentAt: s.sentAt, enterAt: s.enterAt ?? Date.now(),
        ...(s.still ? { still: s.still } : {}),
        ...(s.unproved ? { unproved: s.unproved } : {}),
      };
    },
    done: release,
  });
  await ahead;
  if (o.gone?.()) { release(); return null; }
  const p = l.last;
  if (!p || p.id === o.id) return turn('clear');
  if (p.still && !p.still()) return turn('clear');
  

  if (Date.now() - p.enterAt >= holdOf(p) && p.unproved?.() !== true) return turn('clear');
  /* The pane may already say the lane queued it, with no read at all. */
  if (queuedSince(p)) return turn('clear');
  o.onWait?.();
  const end = await waitForEarlier(p, o);
  if (end === null) { release(); return null; }
  o.onGo?.(end);
  return turn(end);
}

/** Whether a send to this lane would wait now: the last send typed into it is not yet proved and not past its hold.
 *  For the queued list's first look only; {@link takeLaneTurn} decides. */
export function laneTurnBusy(host: string, lane: string): boolean {
  const p = lanes.get(laneKey(host, lane))?.last;
  if (!p) return false;
  if (p.still && !p.still()) return false;
  return Date.now() - p.enterAt < holdOf(p);
}

/** Tests only: forget every lane's line. */
export function resetLaneTurnsForTest(): void {
  lanes.clear();
}
