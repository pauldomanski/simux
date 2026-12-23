


import { dateFormat, systemZone } from './intlCache';

const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** The zone the Mac is set to, as the webview reports it; UTC only when it reports none. */
export function macZone(): string {
  /* Read once a task (lib/intlCache; silk S2): a lane press asks it for every clock time it draws. */
  return systemZone();
}

/** The Mac's own offset from UTC at `at`, in milliseconds: what turns a moment into the person's wall clock. */
export function macOffsetMs(at: number): number {
  return (zoneOffsetMinutes(macZone(), at) ?? 0) * MINUTE_MS;
}

/** The Mac zone's short name at `at` ("BST", "EDT"), or its offset when the engine has no name. */
export function macZoneWord(at: number): string {
  return zoneLabel(macZone(), at);
}

/** The zone's offset from UTC at `at`, in minutes, from the engine's own zone data; null when the
 *  engine does not know the zone. */
export function zoneOffsetMinutes(zone: string, at: number): number | null {
  try {
    const parts = dateFormat('en-GB', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    }, `offset\u0000${zone}`).formatToParts(new Date(at));
    const n = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
    const wall = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour') % 24, n('minute'));
    if (!Number.isFinite(wall)) return null;
    const floor = Math.floor(at / MINUTE_MS) * MINUTE_MS;
    return Math.round((wall - floor) / MINUTE_MS);
  } catch {
    return null;
  }
}

/** A short name that reads as a zone's own word ("SAST", "BST", "EDT") rather than an offset. */
function isWord(name: string): boolean {
  return /^[A-Z]{2,5}$/.test(name);
}

/**
 * THE ZONE'S SHORT NAME AT `at`, as a person there says it: "SAST", "BST", "CEST", "EDT". Engines name
 * a zone only in the locales that use it (en-GB and en-US both call Johannesburg "GMT+2"; en-ZA says
 * "SAST"), so the locales are asked in turn and the first word wins; with none, the offset form the
 * engine gives ("GMT+5:45"), and with no zone data at all, the zone's own id.
 */
export function zoneLabel(zone: string, at: number): string {
  let offsetForm: string | null = null;
  for (const locale of ['en-GB', 'en-US', 'en-ZA', 'en-AU', 'en-IN', 'en-CA']) {
    try {
      const name = dateFormat(locale, { timeZone: zone, timeZoneName: 'short' }, `zoneName\u0000${zone}`)
        .formatToParts(new Date(at)).find((p) => p.type === 'timeZoneName')?.value ?? '';
      if (isWord(name)) return name;
      if (offsetForm === null && name !== '') offsetForm = name;
    } catch {
      return zone;
    }
  }
  return offsetForm ?? zone;
}

function two(n: number): string {
  return String(n).padStart(2, '0');
}

/** The weekday a lane wrote ("Tue", "Tues", "Tuesday"), as an index into the week, and whether it
 *  wrote the whole name, so the answer is written the same way. */
function weekdayOf(word: string): { day: number; long: boolean } | null {
  const lower = word.toLowerCase();
  const day = WEEKDAYS_SHORT.findIndex((d) => d.toLowerCase() === lower.slice(0, 3));
  if (day < 0) return null;
  return { day, long: WEEKDAYS_LONG[day].toLowerCase() === lower };
}

/* What may stand before a clock time: the start, or anything but a word character or a colon, so
 * "1106:55Z" and "12:06:55Z" never read as a time they are not. It is captured and written back,
 * because a lookbehind is not safe on the webview this app targets (vite's safari15). */
const LEAD = String.raw`(^|[^\w:])`;
const WEEKDAY = String.raw`(?:(Mon(?:day)?|Tue(?:s|sday)?|Wed(?:nesday)?|Thu(?:rs|rsday)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)\s+)?`;
/* HH:MM with optional seconds, or HH:Mx, then Z or " UTC"; the last part keeps "06:55Zulu" out. */
const TIME = String.raw`([01]?\d|2[0-3]):([0-5])([0-9x])(?::([0-5]\d))?(?:Z|\s?UTC)(?!\w)`;
const CLOCK_RE = new RegExp(LEAD + WEEKDAY + TIME, 'g');

/* An ISO stamp: 2026-09-29T06:55Z, with optional seconds and a fraction. */
const ISO_RE = new RegExp(
  String.raw`(^|[^\w-])(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?Z(?!\w)`, 'g',
);

/**
 * EVERY UTC CLOCK TIME IN `text`, IN `zone`'s WALL CLOCK WITH THE ZONE IN BRACKETS.
 *
 * "Tue 06:55Z: confirm the batch" reads "Tue 08:55 (SAST): confirm the batch" on a Mac in South
 * Africa. A weekday is the one nearest `at`, so its day can move across midnight ("Tue 23:10Z"
 * reads "Wed 01:10 (SAST)"). A bare "23:29Z" is taken on the UTC day of `at`, which fixes only the
 * zone's offset for that day, since no day is shown. An ISO stamp reads "29 Sep 08:55 (SAST)". The
 * estate's "12:4xZ" keeps its unknown digit when the zone's offset is whole tens of minutes, and
 * reads "about 12:45" in the zone otherwise.
 */
export function localClockTimes(text: string, at: number, zone: string = macZone()): string {
  if (text === '' || !/\d:\d/.test(text)) return text;
  const clock = (instant: number, seconds: string | undefined, wild: boolean, offset: number): string => {
    const wall = new Date(instant + offset * MINUTE_MS);
    const hh = two(wall.getUTCHours());
    if (wild) {
      if (offset % 10 === 0) return `${hh}:${Math.floor(wall.getUTCMinutes() / 10)}x`;
      /* The unknown digit was taken as five, the middle of its ten minutes. */
      return `about ${hh}:${two(wall.getUTCMinutes())}`;
    }
    return `${hh}:${two(wall.getUTCMinutes())}${seconds !== undefined ? `:${seconds}` : ''}`;
  };

  const iso = text.replace(ISO_RE, (
    whole: string, lead: string, y: string, mo: string, d: string, h: string, mi: string, s?: string,
  ) => {
    const instant = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0));
    if (!Number.isFinite(instant) || Number(h) > 23 || Number(mi) > 59) return whole;
    const offset = zoneOffsetMinutes(zone, instant);
    if (offset === null) return whole;
    const wall = new Date(instant + offset * MINUTE_MS);
    const time = clock(instant, s, false, offset);
    return `${lead}${wall.getUTCDate()} ${MONTHS[wall.getUTCMonth()]} ${time} (${zoneLabel(zone, instant)})`;
  });

  return iso.replace(CLOCK_RE, (
    whole: string, lead: string, day: string | undefined, h: string, tens: string, unit: string, s?: string,
  ) => {
    const wild = unit === 'x';
    const minutes = Number(tens) * 10 + (wild ? 5 : Number(unit));
    const base = new Date(at);
    let dayStart = Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate());
    let long = false;
    if (day !== undefined) {
      const named = weekdayOf(day);
      if (named === null) return whole;
      long = named.long;
      /* The named weekday nearest `at`: from three days back to three days on. */
      const delta = ((named.day - base.getUTCDay() + 10) % 7) - 3;
      dayStart += delta * DAY_MS;
    }
    const instant = dayStart + (Number(h) * 60 + minutes) * MINUTE_MS + Number(s ?? 0) * 1000;
    const offset = zoneOffsetMinutes(zone, instant);
    if (offset === null) return whole;
    const time = clock(instant, s, wild, offset);
    const label = zoneLabel(zone, instant);
    if (day === undefined) return `${lead}${time} (${label})`;
    const wallDay = new Date(instant + offset * MINUTE_MS).getUTCDay();
    const word = long ? WEEKDAYS_LONG[wallDay] : WEEKDAYS_SHORT[wallDay];
    return `${lead}${word} ${time} (${label})`;
  });
}
