

import { unmarkCut } from './cutMark';

/** Every word the fold puts on screen. */
export const CARD_MORE_WORDS = {
  /** The one quiet row at the card's foot. */
  more: 'More',
  /** The row as a screen reader names it, open and closed. */
  show: 'Show more about this message',
  hide: 'Show less about this message',
} as const;

/* ---- WHAT HE OPENED, REMEMBERED PER CARD WHILE THE APP RUNS ------------------------------------------------------- *
 * A card folds away with its row and opens again later; the fold under it opens as he left it. Kept in memory only, so
 * a new start of SIMUX opens every card folded again, as the brief asks ("remembered per card while the app runs"). */

const OPEN = new Map<string, boolean>();

/** The card's key for the memory: its machine, its lane and its note's file (lib/answers `rowId`). */
export function cardMoreKey(host: string, rowKey: string): string {
  return `${host}\u0000${rowKey}`;
}

/** Was this card's fold left open? Closed until he opens it. */
export function cardMoreOpen(key: string): boolean {
  return OPEN.get(key) === true;
}

/** Remember how he left this card's fold. */
export function rememberCardMore(key: string, open: boolean): void {
  if (open) OPEN.set(key, true);
  else OPEN.delete(key);
}

/** For the tests: every card folded again, as at a fresh start. */
export function forgetCardMoreForTest(): void {
  OPEN.clear();
}

/* ---- AN INNER LINE THAT ONLY REPEATS THE CARD'S HEAD --------------------------------------------------------------- *
 * The pitch card of 28 Oct drew "One client pitch for Wednesday" under its own title "One client pitch for 28 October":
 * the same words, the day named two ways. So two lines are compared word by word, with every way of naming a day read
 * as the day it names, counted from the day the note was filed (a weekday is the first such day on or after it; a day
 * and a month is that date in the filing's year; today, tonight and tomorrow are what they say). A line repeats the
 * head when its words are the head's words, or the head's opening words, in order: everything it says is already on
 * screen. Two days that differ are never the same, so "for Monday" never drops under "for Friday". Anything that says
 * more than the head is not a repeat, and folds instead. */

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEKDAY_SHORT = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_SHORT = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A weekday's number, Sunday 0. Its short form ("Wed") is a weekday only where a date follows it ("Wed 28 Oct"), since
 *  "sat" and "sun" are words of their own. */
function weekdayOf(word: string, short: boolean): number {
  const at = WEEKDAYS.indexOf(word);
  if (at >= 0 || !short) return at;
  const said = word === 'tues' ? 'tue' : word === 'thur' || word === 'thurs' ? 'thu' : word === 'weds' ? 'wed' : word;
  return WEEKDAY_SHORT.indexOf(said);
}

function monthOf(word: string): number {
  const at = MONTHS.indexOf(word);
  if (at >= 0) return at;
  return MONTH_SHORT.indexOf(word === 'sept' ? 'sep' : word);
}

/** A day of the month as written: 1 to 31, with or without its English ending. */
function dayOf(word: string): number | null {
  const m = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(word);
  if (m === null) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 31 ? n : null;
}

function stamp(year: number, month: number, day: number): string {
  const d = new Date(year, month, day);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `day:${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** A line's words, lower case, its quotes made one, each way of naming a day read as the day. */
export function headWords(line: string, filed: Date | null): string[] {
  const words = unmarkCut(line)
    .toLowerCase()
    .replace(/[‘’]/g, '\'')
    .match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu) ?? [];
  if (filed === null || Number.isNaN(filed.getTime())) return words;
  const y = filed.getFullYear();
  const m = filed.getMonth();
  const d = filed.getDate();
  /** The date two words name, a day and a month either way round, or null. */
  const dateAt = (a: string, b: string): string | null => {
    if (dayOf(a) !== null && monthOf(b) >= 0) return stamp(y, monthOf(b), dayOf(a)!);
    if (monthOf(a) >= 0 && dayOf(b) !== null) return stamp(y, monthOf(a), dayOf(b)!);
    return null;
  };
  const out: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    /* A weekday standing just before the date it names ("Wednesday 28 October", "Wed 28 Oct") is that date, said once. */
    const named = weekdayOf(word, true) >= 0 ? dateAt(words[i + 1] ?? '', words[i + 2] ?? '') : null;
    if (named !== null) { out.push(named); i += 2; continue; }
    const dated = dateAt(word, words[i + 1] ?? '');
    if (dated !== null) { out.push(dated); i += 1; continue; }
    if (word === 'today' || word === 'tonight') { out.push(stamp(y, m, d)); continue; }
    if (word === 'tomorrow') { out.push(stamp(y, m, d + 1)); continue; }
    const wd = weekdayOf(word, false);
    if (wd >= 0) { out.push(stamp(y, m, d + ((wd - filed.getDay() + 7) % 7))); continue; }
    out.push(word);
  }
  return out;
}

/** Does `line` only repeat one of `heads`, the lines the card's head already shows? `filed` is when the note was
 *  filed, which names the days a line counts from. An empty line repeats nothing. */
export function repeatsHead(line: string | null | undefined, heads: readonly (string | null | undefined)[], filed: Date | null): boolean {
  const said = headWords(line ?? '', filed);
  if (said.length === 0) return false;
  return heads.some((head) => {
    const shown = headWords(head ?? '', filed);
    return shown.length >= said.length && said.every((word, i) => shown[i] === word);
  });
}
