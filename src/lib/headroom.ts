


import { dateFormat } from './intlCache';



export type Tone = 'green' | 'yellow' | 'orange' | 'red' | 'unknown';



export function tone(left: number | null): Tone {
  if (left === null || !Number.isFinite(left)) return 'unknown';
  if (left >= 60) return 'green';
  if (left >= 25) return 'yellow';
  return 'red';
}

/** The CSS custom property a tone paints in. One place, so a row's number and
 *  its battery can never end up in two different colours. */
export function toneVar(t: Tone): string {
  return `var(--t-tone-${t})`;
}

/**
 * The battery glyph for a reading.
 *
 * The estate's own statusline swaps the full battery for the low one when a
 * window runs down (measured live: `🪫 5H ░░░░░░░░ 8%`), and `lib/chrome`
 * already has to know both spellings for exactly that reason. This is the same
 * swap, on the same side of the same threshold the widget calls `red`.
 *
 * `unknown` gets neither: a battery glyph over a seat nobody has read would be
 * a claim about a charge level that was never observed.
 *
 * SUPERSEDED, and kept only until its last caller goes. `batteryState` below is
 * the replacement, and it exists because this function CANNOT tell SPENT from
 * NEARLY GONE: both are `tone === 'red'` and both get the same emoji, so a seat
 * with 8% left and a seat with nothing left print the same thing. The drawn
 * battery separates them. Delete this together with its call in
 * `AccountSwitcher` and the two `batteryGlyph` blocks in tests/headroom.test.ts;
 * nothing else reads it.
 */
export function batteryGlyph(t: Tone): string {
  if (t === 'unknown') return '\u{1F50C}';
  return t === 'red' ? '\u{1FAAB}' : '\u{1F50B}';
}

/**
 * The seven claims the drawn battery can make.
 *
 * A CLOSED union, and closed on purpose. `spent`, `dead` and `unread` all draw
 * five empty cells and differ only in the outline colour, so the one thing that
 * keeps them from silently collapsing into a single "empty" state is that they
 * are three named members which every consumer has to handle by name. The paint
 * table in `Battery.tsx` is a `Record<BatteryState, ...>`, so dropping one, or
 * merging two, is a compile error rather than a colour that quietly stops
 * meaning anything.
 *
 * The type does NOT stop a caller writing `unread` where `spent` was meant:
 * both are inhabited members of one union and no type system distinguishes
 * them. What it does enforce is stated where it is enforced - `batteryState`
 * cannot return `dead` (see `ReadBatteryState`), and the renderer refuses
 * `dead` rather than falling back to a state that looks like it.
 */
export type BatteryState =
  | 'green' | 'yellow' | 'orange' | 'red' | 'spent' | 'dead' | 'unread';

/**
 * The six states a READING can produce.
 *
 * `dead` is excluded at the type level, not by a comment: nothing in this app
 * means a seat is dead, so no function of a percentage may ever hand one back.
 * If a real dead fact arrives it arrives with its own source and its own
 * caller, and this exclusion is what makes that a deliberate change instead of
 * a threshold someone widened.
 */
export type ReadBatteryState = Exclude<BatteryState, 'dead'>;

/**
 * The design's `bat(left)`, with this repo's own definition of spent.
 *
 * It takes `left: number | null` and NOT a `Tone`, deliberately. `tone()` puts
 * everything under 25 in one bucket, so a Tone-taking selector cannot
 * tell SPENT from NEARLY GONE and would collapse the two claims the drawn
 * battery exists to keep apart. That collapse is the whole reason the emoji is
 * going.
 *
 * The spent test is `isSpent`, not the prototype's `left <= 0`. `percentText`
 * rounds, so 0.4% prints "0%": a literal `<= 0` would draw a red SLIVER beside
 * a printed 0% and put two definitions of spent on one row. The Fable window is
 * where this bites, because `spentWindow` never consults Fable, so a Fable
 * window at 0.4 reaches here unfiltered. One definition of spent in the
 * codebase, and it is `isSpent`'s.
 */
export function batteryState(left: number | null): ReadBatteryState {
  if (left === null || !Number.isFinite(left)) return 'unread';
  if (isSpent(left)) return 'spent';
  

  if (left >= 60) return 'green';
  if (left >= 25) return 'yellow';
  return 'red';
}



export function batteryCells(state: BatteryState, left: number | null): number {
  if (state === 'spent' || state === 'unread' || state === 'dead') return 0;
  if (left === null || !Number.isFinite(left)) return 0;
  if (state === 'red') return 1;
  return Math.min(5, Math.max(1, Math.round(left / 20)));
}

/** The widget's `windowLabel()`, in the app's own upper-case register. */
export function windowLabel(key: '5h' | '7d' | string): string {
  if (key === '5h') return 'SESSION 5H';
  if (key === '7d') return 'WEEKLY ALL';
  /* The operator's widget has no monthly window to transcribe - it meters
   * Claude seats and Claude prints none - so this name is built on the same
   * pattern as the weekly's rather than copied from anywhere: the span, then
   * the scope. The word MONTHLY itself is the lane's own, off the Codex row
   * that prints `monthly 98% left`. */
  if (key === 'monthly') return 'MONTHLY ALL';
  if (key.startsWith('scoped:')) return `WEEKLY ${key.slice(7).toUpperCase()}`;
  return key.toUpperCase();
}

/**
 * The short spelling of a window name, for the 15px slot the dock and the panel
 * rows give it: `5H`, `7D`, `f`.
 *
 * ADDITIVE, and never a repurposing of `windowLabel`. The long forms
 * ("SESSION 5H", "WEEKLY FABLE") are transcribed from the operator's own widget
 * on purpose - see the header of this file - and they go on carrying every
 * title and accessible name on both surfaces. This is a second SPELLING of one
 * name, not a second name: if the two ever disagree about which window is which,
 * the surface has two vocabularies for one meter.
 *
 * A scoped window shortens to its family's first letter, which is where `f` for
 * Fable comes from. That is a rendering of a name the estate already gave, not
 * a new fact about the window.
 */
export function windowShort(key: '5h' | '7d' | string): string {
  if (key === '5h') return '5H';
  if (key === '7d') return '7D';
  /* NOT SHORTENED, deliberately. `5H` and `7D` are the estate's own spellings,
   * lifted off statusline rows that print them; there is no `1M` or `30D`
   * anywhere on a Codex row, so any abbreviation here would be one this app
   * invented - and an invented abbreviation beside two transcribed ones reads
   * as though the estate wrote all three. The slot is content-sized, so the
   * whole word costs a few pixels and claims nothing. */
  if (key === 'monthly') return 'MONTHLY';
  if (key.startsWith('scoped:')) return key.slice(7).slice(0, 1).toLowerCase();
  return key.toUpperCase();
}

/** The widget's own rendering of a percentage: `Math.round(left)+"% left"`, and
 *  `n/a` when there is nothing to round. The word "left" is kept because it is
 *  the half of the number that stops it being read as consumption. */
export function percentText(left: number | null): string {
  if (left === null || !Number.isFinite(left)) return 'n/a';
  return `${Math.round(left)}%`;
}

/**
 * The one window that decides how a seat reads at a glance.
 *
 * A seat is only as good as its tightest window: 100% of a 5 hour window is
 * worth nothing behind an exhausted weekly. So the row's battery takes the
 * LOWEST reading it has, and a seat with no readings at all stays `unknown`
 * rather than borrowing a neighbour's health.
 */
export function bindingLeft(windows: readonly (number | null)[]): number | null {
  const read = windows.filter((w): w is number => w !== null && Number.isFinite(w));
  if (!read.length) return null;
  return Math.min(...read);
}

/** How a reading should be labelled for age. The widget demotes a stale row
 *  rather than hiding it, and so does this: an old number, labelled old, beats
 *  no number, which is the correction the operator himself forced. */
export function ageLabel(stale: boolean, minutesAgo: number | null): string | null {
  if (!stale) return null;
  if (minutesAgo === null) return 'LAST GOOD';
  if (minutesAgo < 60) return `LAST GOOD ${minutesAgo}M AGO`;
  const hours = Math.floor(minutesAgo / 60);
  const mins = minutesAgo % 60;
  return `LAST GOOD ${hours}H${mins ? ` ${mins}M` : ''} AGO`;
}





export const AGE_CHIP_FLOOR_MINUTES = 10;

export function ageShort(stale: boolean, minutesAgo: number | null): string | null {
  if (!stale) return null;
  if (minutesAgo === null) return 'LAST GOOD';
  if (minutesAgo < AGE_CHIP_FLOOR_MINUTES) return null;
  if (minutesAgo < 60) return `${minutesAgo}M OLD`;
  return `${Math.floor(minutesAgo / 60)}H OLD`;
}




/** Which window has run out, and therefore what the row shows. */
export type SpentWindow = 'weekly' | 'session' | null;

/**
 * Is a window spent?
 *
 * Defined as WHAT THE ROW WOULD PRINT, not as a raw comparison with zero, and
 * that is deliberate. `percentText` rounds, so a window with 0.4% left renders
 * as `0%`. A threshold of `<= 0` would leave that row printing a flat `0%` with
 * no countdown beside it and no explanation, which reads as the surface being
 * broken rather than as the seat having a sliver left. Tying the two together
 * means the rule is simply: if it would show 0%, it shows the countdown
 * instead. Nothing usable is lost, because 0.4% of a window is not work.
 *
 * Zero, never null. A window the meter could not read is BLIND, and rendering
 * that as "seven days done" would tell him a seat is finished when nobody has
 * looked at it. That is the same distinction the whole switcher is built on.
 */
export function isSpent(left: number | null): boolean {
  if (left === null || !Number.isFinite(left)) return false;
  return Math.round(left) <= 0;
}



export function spentWindow(fiveHour: number | null, sevenDay: number | null): SpentWindow {
  if (isSpent(sevenDay)) return 'weekly';
  if (isSpent(fiveHour)) return 'session';
  return null;
}

/**
 * The windows this app reads, in the widget's own order (shortest span first).
 * Keys, not values: this module stays number-only and knows nothing about a
 * `Seat`.
 *
 * `monthly` is the odd one and it is odd for a reason: the other three belong
 * to a FAMILY (`meteredWindows` below answers which of them a Claude or Codex
 * seat has), while a monthly window belongs to a ROW - one live Codex seat
 * prints `weekly 83% left` and another prints `monthly 98% left`, so only the
 * row can say which. Nothing here can therefore hand it out from a family name;
 * the surface that read the row adds it. See `StatuslineRead.monthly`.
 */
export type WindowKey = '5h' | '7d' | 'monthly' | 'scoped:fable';

/**
 * WHICH windows a surface shows, given what is spent.
 *
 * This was written inside the account switcher, and it is lifted here because
 * the dock now needs the same three-way rule. Two components each spelling it
 * out is how one of them ends up a clause behind the other, and this particular
 * rule is the operator's own rather than a layout convenience:
 *
 * "if a seven-day limit is up, I don't need to see anything about the five-hour
 * limits... for five hours it should be slightly different because I still need
 * to see what the weekly is."
 *
 * A spent weekly hides the session window entirely, because refilling in an
 * hour changes nothing underneath a spent week. A spent session keeps weekly
 * and Fable, because those are what say whether the seat is worth coming back
 * to. Reuse this. Do not respell the rule in a component.
 */
export function shownWindows(spent: SpentWindow): WindowKey[] {
  if (spent === 'weekly') return [];
  if (spent === 'session') return ['7d', 'scoped:fable'];
  return ['5h', '7d', 'scoped:fable'];
}




/** The windows a meter family reports at all, as against which of them a
 *  surface currently shows. `family` is the estate's own word: it is what
 *  `seat-usage.py` is asked for and what it answers with.
 *
 *  `monthly` is never in this list and that is not an omission: a family name
 *  cannot answer for it, because two Codex seats on this estate print two
 *  different long windows. It is added by whoever read the row - the dock, off
 *  `StatuslineRead.monthly` - and the weekly it appears beside stays in the
 *  list, so a monthly row still draws the weekly's named absence rather than
 *  quietly losing the window. */
export function meteredWindows(family: string): WindowKey[] {
  if (family.trim().toLowerCase() === 'codex') return ['7d'];
  return ['5h', '7d', 'scoped:fable'];
}

/**
 * The windows a surface draws: what the family HAS, narrowed to what the spent
 * rule leaves showing.
 *
 * One function rather than an intersection written at each call site, because
 * the dock and the accounts panel both need it and two spellings of one rule is
 * how one surface ends up a clause behind the other - the same reason
 * `shownWindows` was lifted out of a component in the first place.
 */
export function windowsFor(family: string, spent: SpentWindow): WindowKey[] {
  const has = meteredWindows(family);
  return shownWindows(spent).filter((key) => has.includes(key));
}

/**
 * `spentWindow`, asked only about windows the family actually has.
 *
 * Without this, a family with no five-hour window could still be told its
 * session was DONE off a figure that means nothing for it - and "session spent"
 * is not a cosmetic state, it suppresses the five-hour reading and prints a
 * banner saying when the window is back (`backText`) in its place. The weekly
 * is asked about unconditionally because every family this app meters has one.
 */
export function spentFor(
  family: string,
  fiveHour: number | null,
  sevenDay: number | null,
): SpentWindow {
  const has = meteredWindows(family);
  return spentWindow(has.includes('5h') ? fiveHour : null, sevenDay);
}




/**
 * The furthest reset instant this app can render, in epoch SECONDS.
 *
 * `new Date(at * 1000)` is an Invalid Date past 8.64e15 milliseconds, which is
 * where the readers of one reset stop agreeing: `resetText` answers "reset time
 * not reported" and `untilText` answers in units nobody reads. There was a
 * third, `windowProgress`, which answered 0 and drew a bar at the very start of
 * a window beside those two; it went with the bar on 2026-08-20 ("There
 * shouldn't be a bar there"), and the line it shared stays exactly where it
 * was. One threshold, named once and tested by everything that reads the field,
 * so a number no surface can draw is an absence rather than several different
 * sentences. `lib/seats` refuses it when it reads the reset map and
 * `scripts/seat-usage.py` refuses it at the meter; this is the definition all
 * three share.
 */
export const MAX_RESET_AT = 8_640_000_000_000;

/** How long until it rolls over, in the operator's own shorthand. Past due
 *  reads as due rather than as a negative, because a meter reading a minute
 *  stale must not render as "-1m". */
export function untilText(at: number, now: number): string {
  const seconds = Math.round(at - now / 1000);
  if (seconds <= 0) return 'rolling over now';
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${Math.max(1, mins)}m to go`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  if (hours < 24) return rest ? `${hours}h ${rest}m to go` : `${hours}h to go`;
  const days = Math.floor(hours / 24);
  const spareHours = hours % 24;
  return spareHours ? `${days}d ${spareHours}h to go` : `${days}d to go`;
}



export function untilShort(at: number, now: number): string {
  const seconds = Math.round(at - now / 1000);
  if (seconds <= 0) return 'now';
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `in ${Math.max(1, mins)}m`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  if (hours < 24) return rest ? `in ${hours}h ${rest}m` : `in ${hours}h`;
  const days = Math.floor(hours / 24);
  const spareHours = hours % 24;
  return spareHours ? `in ${days}d ${spareHours}h` : `in ${days}d`;
}



export interface PaceLine {
  kind: 'spare' | 'runout';
  text: string;
}

/** A span in the app's countdown words without the leading "in": "38m", "3h 38m", "2d 17h", rounded to the minute. */
function spanShort(ms: number): string {
  const mins = Math.max(1, Math.round(ms / 60000));
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  if (hours < 24) return rest ? `${hours}h ${rest}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const spare = hours % 24;
  return spare ? `${days}d ${spare}h` : `${days}d`;
}

export function paceLine(left: number, msToReset: number, weekMs: number): PaceLine | null {
  if (!Number.isFinite(left) || !Number.isFinite(msToReset) || !(weekMs > 0) || msToReset <= 0) return null;
  

  if (left < 0.5) return null;
  const toRun = Math.min(1, msToReset / weekMs);
  const even = toRun * 100;
  const gone = weekMs - msToReset;
  const used = 100 - left;
  if (left >= even || gone <= 0 || used <= 0) {
    return { kind: 'spare', text: `On pace \u00b7 ${Math.max(0, Math.round(left - even))}% to spare` };
  }
  const burn = used / gone;
  return { kind: 'runout', text: `Runs out in ${spanShort(left / burn)} at this rate` };
}





export function clockTime(when: Date, locale?: string): string {
  /* ONE FORMATTER PER LOCALE AND ZONE (lib/intlCache; silk S2): this is drawn many times inside one lane press. */
  const format = dateFormat(locale, { hour: 'numeric', minute: '2-digit' }, 'clock');
  /* `format` and not a join of `formatToParts`: the two disagree on the space before a meridiem
   * (ICU gives `format` a narrow no break space and the parts a plain one), and every other reader
   * of these strings takes `format`'s. The parts only answer whether this is a 12 hour clock, which is
   * the formatter's own fact, the same for every moment, so it is asked once per formatter. */
  const text = format.format(when);
  let twelveHour = TWELVE_HOUR.get(format);
  if (twelveHour === undefined) {
    twelveHour = format.formatToParts(when).some((part) => part.type === 'dayPeriod');
    TWELVE_HOUR.set(format, twelveHour);
  }
  return !twelveHour && /^\d(?!\d)/.test(text) ? `0${text}` : text;
}

/** Whether each kept clock formatter writes a 12 hour clock (a meridiem part), asked once per formatter. */
const TWELVE_HOUR = new WeakMap<Intl.DateTimeFormat, boolean>();



export function resetParts(at: number, nowMs?: number): { day: string; time: string } {
  const whole = resetText(at, nowMs);
  /* The day word is everything up to the last space before the clock, and the
   * clock is the rest. `today 10:00 PM` and `Wed 6:00` both split on the FIRST
   * space; a 12 hour clock keeps its meridiem with the time because the two are
   * one reading. A string with no space at all is a refusal sentence and takes
   * the time slot whole, where the caller already lets it span. */
  const cut = whole.indexOf(' ');
  if (cut < 0) return { day: '', time: whole };
  return { day: whole.slice(0, cut), time: whole.slice(cut + 1) };
}

export function resetText(at: number, nowMs?: number): string {
  const when = new Date(at * 1000);
  if (Number.isNaN(when.getTime())) return 'reset time not reported';
  try {
    

    const time = clockTime(when);
    if (nowMs !== undefined && at * 1000 > nowMs) {
      const today = new Date(nowMs);
      if (
        when.getFullYear() === today.getFullYear() &&
        when.getMonth() === today.getMonth() &&
        when.getDate() === today.getDate()
      ) {
        return `today ${time}`;
      }
      if (at * 1000 - nowMs < 7 * 24 * 3600 * 1000) {
        const weekday = dateFormat(undefined, { weekday: 'short' }, 'weekday').format(when);
        return `${weekday} ${time}`;
      }
    }
    

    return `${dateFormat(undefined, { weekday: 'short' }, 'weekday').format(when)} ${time}`;
  } catch {
    // A runtime without Intl still has to answer, just less prettily.
    return when.toISOString();
  }
}



export function resetClockText(at: number): string {
  const when = new Date(at * 1000);
  if (Number.isNaN(when.getTime())) return 'reset time not reported';
  try {
    return clockTime(when);
  } catch {
    // A runtime without Intl still has to answer, just less prettily.
    return when.toISOString();
  }
}



export function backText(at: number, nowMs: number, window: WindowKey = '7d'): string | null {
  if (!Number.isFinite(at) || at > MAX_RESET_AT || at * 1000 <= nowMs) return null;
  if (window === '5h') return `Back at ${resetClockText(at)}`;
  const { day, time } = resetParts(at, nowMs);
  return day ? `Back ${day} at ${time}` : `Back at ${time}`;
}

/** A relayed reset tail in the older statusline's duration spelling (`4h6m`,
 *  `2d3h`, `54m`). */
export const RELAYED_DURATION_TAIL = /^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?$/;

/** A relayed clock tail: an optional weekday, a clock with an optional
 *  meridiem, and an optional zone the host named (`1:00pm`, `Fri 1:00pm`,
 *  `Fri 09:00`, `9:00am UTC`, `Fri 09:00 +02:00`). */
const RELAYED_CLOCK_TAIL = /^(?:(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\s+)?(\d{1,2}):(\d{2})\s*(am|pm)?(?:\s+(\S+))?$/i;

const RELAYED_DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** The zone a lane host prints its statusline in when nothing names another.
 *  The server and the Acme box both run UTC, which is the estate's
 *  contract for a lane host. */
export const LANE_HOST_ZONE = 'UTC';

/** A zone as the offset it had at one instant, in milliseconds east of UTC,
 *  or null when no runtime can name it. A fixed offset (`+02:00`) answers
 *  itself; a name (`UTC`, `Africa/Johannesburg`) is asked of Intl. */
function zoneOffsetMs(zone: string, atMs: number): number | null {
  const fixed = zone.match(/^([+-])(\d{2}):?(\d{2})$/);
  if (fixed) {
    const minutes = Number(fixed[2]) * 60 + Number(fixed[3]);
    return (fixed[1] === '-' ? -1 : 1) * minutes * 60_000;
  }
  const name = /^(?:Z|GMT)$/i.test(zone) ? 'UTC' : zone;
  try {
    const parts = dateFormat('en-US', {
      timeZone: name, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    }, `offset\u0000${name}`).formatToParts(new Date(atMs));
    const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? NaN);
    const wall = Date.UTC(part('year'), part('month') - 1, part('day'),
      part('hour') % 24, part('minute'), part('second'));
    if (Number.isNaN(wall)) return null;
    return wall - Math.floor(atMs / 1000) * 1000;
  } catch {
    return null;
  }
}



export function relayedResetAt(
  tail: string,
  nowMs: number,
  { hostZone = LANE_HOST_ZONE, rollPast = true }: { hostZone?: string; rollPast?: boolean } = {},
): number | null {
  const text = tail.trim();
  const duration = text.match(RELAYED_DURATION_TAIL);
  if (duration && duration.slice(1).some((part) => part !== undefined)) {
    const minutes = Number(duration[1] ?? 0) * 24 * 60
      + Number(duration[2] ?? 0) * 60
      + Number(duration[3] ?? 0);
    return nowMs + minutes * 60_000;
  }

  const clock = text.match(RELAYED_CLOCK_TAIL);
  if (!clock) return null;
  const [, dayWord, hourText, minuteText, meridiem, zoneWord] = clock;
  let hour = Number(hourText);
  const minute = Number(minuteText);
  if (minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (meridiem.toLowerCase() === 'pm' ? 12 : 0);
  } else if (hour > 23) {
    return null;
  }
  const zone = zoneWord ?? hostZone;

  

  const nowOffset = zoneOffsetMs(zone, nowMs);
  if (nowOffset === null) return null;
  const hostNow = new Date(nowMs + nowOffset);
  const year = hostNow.getUTCFullYear();
  const month = hostNow.getUTCMonth();
  const date = hostNow.getUTCDate();
  const todayDow = hostNow.getUTCDay();

  /* The host's wall clock on a given day, as an instant. The offset is asked
   * at the wall time and asked again at the answer, so a day that crosses a
   * daylight saving change on the host still lands on the hour it printed. */
  const instant = (daysAhead: number): number | null => {
    const wall = Date.UTC(year, month, date + daysAhead, hour, minute);
    const first = zoneOffsetMs(zone, wall);
    if (first === null) return null;
    const second = zoneOffsetMs(zone, wall - first);
    return wall - (second ?? first);
  };

  let daysAhead = 0;
  if (dayWord) {
    daysAhead = (RELAYED_DAYS.indexOf(dayWord.toLowerCase() as typeof RELAYED_DAYS[number]) - todayDow + 7) % 7;
  }
  const at = instant(daysAhead);
  if (at === null) return null;
  if (at > nowMs) return at;
  if (!rollPast) return null;
  return instant(daysAhead + (dayWord ? 7 : 1));
}



export function relayedResetText(
  tail: string,
  nowMs: number,
  deadlineMs: number | null = null,
  hostZone: string = LANE_HOST_ZONE,
): string {
  const at = deadlineMs ?? relayedResetAt(tail, nowMs, { hostZone });
  return at === null ? tail : resetText(at / 1000, nowMs);
}



export function relayedResetClockText(
  tail: string,
  nowMs: number,
  deadlineMs: number | null = null,
  hostZone: string = LANE_HOST_ZONE,
): string {
  const text = tail.trim().replace(/^today\s+/i, '');
  const at = deadlineMs ?? relayedResetAt(text, nowMs, { hostZone });
  return at === null ? text : resetClockText(at / 1000);
}
