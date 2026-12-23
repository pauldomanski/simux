


import type { SeatUsage } from './seats';

/** A read out this long with no answer is slow. */
export const SEAT_READ_SLOW_MS = 8_000;
/** No answer of any kind for this long, and the meter did not answer. */
export const SEAT_METER_SILENT_MS = 120_000;
/** A read the core cut late is asked again after this. */
export const SEAT_READ_LATE_RETRY_MS = 5_000;

/** How a read that brought no seats ended. */
export type SeatAnswerKind = 'late' | 'refused';

/** The core's words for a read that ran out of time, waited out its place, or met a busy server: the read did not happen,
 *  so nothing was learned about the meter (crates/dmux-pty `TIMED_OUT`, wire_gate `SERVER_BUSY` and `NEVER_STARTED`, and
 *  the blocking pool's own "stopped before it answered"). The dock's late rule (ComposerDock) reads the same words. */
const LATE_WORDS = /timed out|^server busy\b|\(server busy:|^never started\b|stopped before it answered/i;

/** Good, late or refused: what one answer says about the meter. */
export function seatAnswerKind(usage: SeatUsage): 'good' | SeatAnswerKind {
  if (usage.kind === 'seats') return 'good';
  if (usage.kind === 'unavailable' && LATE_WORDS.test(usage.detail.trim())) return 'late';
  return 'refused';
}

/** One family's reading as the tray's line needs it (a `BatteryReading` carries every field). */
export interface SeatReadState {
  usage: SeatUsage | null;
  /** When the read now out was asked; absent while none is out. */
  askedAt?: number;
  /** When the stretch with no good answer began; absent once a good answer landed. */
  waitingSince?: number;
  /** How the last read that brought no seats ended; absent once a good answer landed. */
  answered?: SeatAnswerKind;
  /** When the figures in `usage` were read. */
  readAt?: number;
}

export type SeatReadLineKind = 'loading' | 'slow' | 'dead' | 'refused';

export interface SeatReadLine {
  kind: SeatReadLineKind;
  text: string;
  /** Whether the line carries Try again. */
  retry: boolean;
}

const drawn = (state: SeatReadState): boolean => state.usage?.kind === 'seats';

const LOADING: SeatReadLine = { kind: 'loading', text: 'Loading your seats.', retry: false };

/** "45 seconds", "1 minute", "3 minutes", "2 hours": how long, in the words a person says it. */
export function spanWords(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} second${s === 1 ? '' : 's'}`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.floor(m / 60);
  return `${h} hour${h === 1 ? '' : 's'}`;
}

/** The age sentence for figures the late families still draw, or the slow sentence when none of them draws any. */
function heldWords(late: readonly SeatReadState[], now: number): string {
  const ages = late.filter((state) => drawn(state) && state.readAt !== undefined).map((state) => now - (state.readAt ?? now));
  if (ages.length === 0) return 'The meter is slow to answer.';
  return `The figures shown are from ${spanWords(Math.max(...ages))} ago.`;
}

/** How one family stands, judged on its own stretch only. */
function familyState(state: SeatReadState, now: number): 'working' | 'loading' | 'slow' | 'dead' | 'refused' {
  const kind = state.answered ?? (state.usage !== null && !drawn(state) ? seatAnswerKind(state.usage) : undefined);
  if (state.waitingSince === undefined) {
    if (drawn(state)) return 'working';
    if (state.usage === null) return 'loading';
    /* A reading handed in with no timing (an older caller, a fixture): judged by its answer alone. */
    return kind === 'refused' ? 'refused' : 'slow';
  }
  const elapsed = now - state.waitingSince;
  if (kind === 'refused') return 'refused';
  if (elapsed >= SEAT_METER_SILENT_MS) return 'dead';
  if (elapsed >= SEAT_READ_SLOW_MS || kind === 'late') return 'slow';
  return drawn(state) ? 'working' : 'loading';
}

/**
 * The tray's one line about reading the meter, or null when there is nothing to say (working).
 *
 * EACH FAMILY IS JUDGED ON ITS OWN STRETCH: a family the meter refused for hours never makes the other family's
 * five minute sweep read as hours of reading, and the seconds and the age in the line are those of the families the
 * line is about.
 *
 * @param states one per family, in the tray's order.
 * @param now the app's clock (ms).
 */
export function seatReadLine(states: readonly SeatReadState[], now: number): SeatReadLine | null {
  const judged = states.map((state) => ({ state, as: familyState(state, now) }));
  const of = (as: string): SeatReadState[] => judged.filter((each) => each.as === as).map((each) => each.state);
  const span = (list: readonly SeatReadState[]): number | null => {
    const starts = list.map((state) => state.waitingSince).filter((at): at is number => at !== undefined);
    return starts.length === 0 ? null : now - Math.min(...starts);
  };
  const dead = of('dead');
  if (dead.length > 0) {
    const held = dead.some(drawn) ? ` ${heldWords(dead, now).replace('The figures shown are', 'The figures shown are still those')}` : '';
    return {
      kind: 'dead',
      text: `The seat meter did not answer for ${spanWords(span(dead) ?? 0)}. SIMUX keeps trying.${held}`,
      retry: true,
    };
  }
  const slow = of('slow');
  if (slow.length > 0) {
    const elapsed = span(slow);
    return {
      kind: 'slow',
      text: elapsed === null
        ? `Still reading your seats. ${heldWords(slow, now)}`
        : `Still reading your seats, ${spanWords(elapsed)} so far. ${heldWords(slow, now)}`,
      retry: false,
    };
  }
  const refused = of('refused');
  if (refused.length > 0 && of('loading').length === 0 && of('working').length === 0) {
    return { kind: 'refused', text: 'The seat meter could not read your seats. SIMUX keeps trying.', retry: true };
  }
  if (of('loading').length > 0 && !states.some(drawn)) return LOADING;
  return null;
}

/** One family's own quiet sentence in the figure chips when it has no figures to draw (UsageChips). Kept as short as the
 *  words it replaced ("The meter did not answer."), because the chips' row is as wide as its widest family: the seconds so
 *  far live in the tray's head line, which never widens the tray. */
export function seatFamilyLine(state: SeatReadState | undefined, usage: SeatUsage | null, now: number): string {
  if (usage === null && (state?.waitingSince === undefined || now - state.waitingSince < SEAT_READ_SLOW_MS)) {
    return 'Reading the meter.';
  }
  const kind = state?.answered ?? (usage !== null && usage.kind !== 'seats' ? seatAnswerKind(usage) : undefined);
  if (kind === 'refused') return 'Could not read the meter.';
  const since = state?.waitingSince;
  if (since !== undefined && now - since >= SEAT_METER_SILENT_MS) return 'The meter did not answer.';
  return 'Still reading the meter.';
}
