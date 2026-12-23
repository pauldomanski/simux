


import { rowId, type AnswerGroup } from './answers';

/** One snoozed answer. */
export interface SnoozeEntry {
  /** When it comes back, epoch ms. */
  until: number;
  /** When he snoozed it, epoch ms. The bound drops the oldest first. */
  at: number;
  /** The head filing's id when he snoozed it. */
  head: string;
}

/** Every snooze this Mac holds, by answer group key. */
export type AnswerSnoozes = Record<string, SnoozeEntry>;

/** The bound on the map. Entries leave when their note is finished or refiled,
 *  so this only ever trims a long tail of notes the feed no longer carries. */
export const SNOOZES_MAX = 200;

/** Where one answer stands: hidden until later, back from a snooze, or neither. */
export type SnoozeState = 'snoozed' | 'back' | null;

const HOUR = 60 * 60_000;

/** A snooze entry read defensively, as every read of estate.json is. */
export function readSnoozeEntry(value: unknown): SnoozeEntry | null {
  if (typeof value !== 'object' || value === null) return null;
  const { until, at, head } = value as Record<string, unknown>;
  if (typeof until !== 'number' || !Number.isFinite(until)) return null;
  if (typeof at !== 'number' || !Number.isFinite(at)) return null;
  if (typeof head !== 'string' || head === '') return null;
  return { until, at, head };
}

/** The whole map read defensively: a mangled entry costs that one snooze, and
 *  the note it named is simply on the list again, which is the safe direction. */
export function readSnoozes(value: unknown): AnswerSnoozes {
  const out: AnswerSnoozes = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const read = readSnoozeEntry(entry);
    if (read) out[key] = read;
  }
  return out;
}

/** Where this answer stands against the snoozes at `now`. */
export function snoozeOf(snoozes: AnswerSnoozes, group: AnswerGroup, now: number): SnoozeState {
  if (!Object.prototype.hasOwnProperty.call(snoozes, group.key)) return null;
  const entry = snoozes[group.key];
  if (entry.head !== rowId(group.head)) return null;
  return entry.until > now ? 'snoozed' : 'back';
}

/** Snooze one answer until `until`, bounded. */
export function snooze(snoozes: AnswerSnoozes, group: AnswerGroup, until: number, now: number): AnswerSnoozes {
  const next: AnswerSnoozes = { ...snoozes, [group.key]: { until, at: now, head: rowId(group.head) } };
  const keys = Object.keys(next);
  if (keys.length <= SNOOZES_MAX) return next;
  const rest = keys.filter((key) => key !== group.key).sort((a, b) => next[b].at - next[a].at);
  const kept: AnswerSnoozes = { [group.key]: next[group.key] };
  for (const key of rest.slice(0, SNOOZES_MAX - 1)) kept[key] = next[key];
  return kept;
}

/** Take the snooze off one answer. The same map back when there was none. */
export function unsnooze(snoozes: AnswerSnoozes, key: string): AnswerSnoozes {
  if (!Object.prototype.hasOwnProperty.call(snoozes, key)) return snoozes;
  const next = { ...snoozes };
  delete next[key];
  return next;
}

/** The earliest return still ahead of `now`, or null. */
export function nextReturn(snoozes: AnswerSnoozes, now: number): number | null {
  let next: number | null = null;
  for (const entry of Object.values(snoozes)) {
    if (entry.until > now && (next === null || entry.until < next)) next = entry.until;
  }
  return next;
}

/** Does any snooze fall due in (`from`, `to`]? The sweep asks this so a Mac that
 *  slept through a timer still brings the note back on its next reading. */
export function dueBetween(snoozes: AnswerSnoozes, from: number, to: number): boolean {
  return Object.values(snoozes).some((entry) => entry.until > from && entry.until <= to);
}

/* ==========================================================================
 * THE CHOICES AND THEIR LOCAL TIMES
 * ========================================================================== */

export type SnoozeChoiceId = 'later' | 'tomorrow' | 'monday';

export interface SnoozeChoice {
  id: SnoozeChoiceId;
  label: string;
  until: number;
}

function at(base: number, days: number, hour: number): number {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
}

/** "Later today": three hours on, or 18:00 local when that is sooner and still
 *  at least an hour away. A snooze to a minute from now would bring the note
 *  straight back, so a press at 17:30 waits the three hours. */
export function laterToday(now: number): number {
  const threeHours = now + 3 * HOUR;
  const six = at(now, 0, 18);
  return six - now >= HOUR && six < threeHours ? six : threeHours;
}

/** "Tomorrow morning": 09:00 local tomorrow. */
export function tomorrowMorning(now: number): number {
  return at(now, 1, 9);
}

/** "Monday morning": 09:00 local on the next Monday after today. */
export function mondayMorning(now: number): number {
  const day = new Date(now).getDay();
  const ahead = ((8 - day) % 7) || 7;
  return at(now, ahead, 9);
}

/** The three set choices, with their times worked out from `now`. "Pick a
 *  time" is the fourth, drawn as a field by the menu. */
export function snoozeChoices(now: number): SnoozeChoice[] {
  return [
    { id: 'later', label: 'Later today', until: laterToday(now) },
    { id: 'tomorrow', label: 'Tomorrow morning', until: tomorrowMorning(now) },
    { id: 'monday', label: 'Monday morning', until: mondayMorning(now) },
  ];
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const two = (n: number) => String(n).padStart(2, '0');

/** A local clock time, 24 hour, "18:00". */
export function clockWords(time: number): string {
  const d = new Date(time);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** When a snoozed note comes back, in plain words relative to `now`: "today at
 *  18:00", "tomorrow at 09:00", "Monday at 09:00", "Mon 5 Oct at 09:00". */
export function returnWords(until: number, now: number): string {
  const days = Math.round((at(until, 0, 12) - at(now, 0, 12)) / (24 * HOUR));
  const clock = clockWords(until);
  if (days <= 0) return `today at ${clock}`;
  if (days === 1) return `tomorrow at ${clock}`;
  const d = new Date(until);
  if (days < 7) return `${DAYS[d.getDay()]} at ${clock}`;
  return `${SHORT_DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} at ${clock}`;
}

/** A time as the "Pick a time" field's own value, local: "2026-09-25T09:00". */
export function pickValue(time: number): string {
  const d = new Date(time);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** The field's value back as a time, local, or null for a value that is not a
 *  whole date and time. */
export function readPickValue(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0);
  return Number.isFinite(d.getTime()) ? d.getTime() : null;
}
