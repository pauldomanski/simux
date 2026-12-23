/* QUIET A LANE FOR AN HOUR (pitch 89, ask 6819e6). A right click on a lane row offers "Quiet for an hour": for that
 * hour the lane's notes raise no badge, no menu bar count and no sound, and they wait unseen. When the hour ends they
 * arrive together as new, in their order. "Unquiet" ends it early.
 *
 * ONLY NEW NOTES WAIT. A note of the lane that is already unread when he presses Quiet keeps every mark it had. Only a
 * note filed AFTER the press is held back (see `quietHolds`); the press time rides with the entry.
 *
 * HOW IT STAYS HONEST. Quiet is a VIEW, exactly as a snooze is. Two readings carry it: the alert marks
 * (`inboxWaiting.alertMarks`) read a held note as filed, so the badges, the mail drop, the summons, the sound and the
 * inbox that opens by itself go quiet; and the quieted waiting list (`inboxWaiting`, with the quiet argument) leaves a
 * held note off the top bar count, the menu bar count (which reads that list, not the alert marks), Needs you and the
 * rail notes. The real marks are never touched, so when the hour ends the held notes are simply unread again and arrive.
 *
 * WHERE IT LIVES. `lanesQuiet` in estate.json, by lane address key, beside the snoozes. Absent reads as no lane quiet.
 */

import { laneAddressKey, type LaneAddress } from './laneMap';

/** One quiet lane. */
export interface QuietEntry {
  /** When the hour ends, epoch ms. */
  until: number;
  /** When he quieted it, epoch ms. */
  at: number;
}

/** Every quiet lane this Mac holds, by lane address key. */
export type QuietLanes = Record<string, QuietEntry>;

export const QUIET_MS = 60 * 60_000;

/** The map bound: an entry is spent when its hour ends, so this only trims a mangled file. */
export const QUIET_MAX = 200;

export const NO_QUIET: QuietLanes = {};

/** `readAt` is the press time given to an entry that carries none (an older estate.json): it quiets nothing filed
 *  before the read, so nothing old vanishes. */
export function readQuietEntry(value: unknown, readAt: number = Date.now()): QuietEntry | null {
  if (typeof value !== 'object' || value === null) return null;
  const { until, at } = value as Record<string, unknown>;
  if (typeof until !== 'number' || !Number.isFinite(until)) return null;
  if (at === undefined) return { until, at: Math.min(readAt, until) };
  if (typeof at !== 'number' || !Number.isFinite(at)) return null;
  return { until, at };
}

/** The whole map read defensively: a mangled entry costs that one lane's quiet, the safe direction (it is loud). */
export function readQuiet(value: unknown, readAt: number = Date.now()): QuietLanes {
  const out: QuietLanes = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>).slice(0, QUIET_MAX)) {
    const read = readQuietEntry(entry, readAt);
    if (read) out[key] = read;
  }
  return out;
}

export function quietKeyIsQuiet(quiet: QuietLanes, key: string, now: number): boolean {
  if (!Object.prototype.hasOwnProperty.call(quiet, key)) return false;
  return quiet[key].until > now;
}

/** Does quiet hold this note back? Only when its lane is quiet at `now` AND it was filed after the press. A note with
 *  no readable filing time is never held: that is the loud direction, so nothing old vanishes. */
export function quietHolds(quiet: QuietLanes, key: string, filedAt: number | null, now: number): boolean {
  if (!quietKeyIsQuiet(quiet, key, now)) return false;
  return filedAt !== null && filedAt > quiet[key].at;
}

/** Is this lane quiet at `now`? */
export function laneIsQuiet(quiet: QuietLanes, address: LaneAddress, now: number): boolean {
  return quietKeyIsQuiet(quiet, laneAddressKey(address), now);
}

/** Quiet one lane for an hour from `now`. */
export function quietLane(quiet: QuietLanes, address: LaneAddress, now: number): QuietLanes {
  return { ...quiet, [laneAddressKey(address)]: { until: now + QUIET_MS, at: now } };
}

/** End one lane's quiet. The same map back when it was not quiet. */
export function unquietLane(quiet: QuietLanes, address: LaneAddress): QuietLanes {
  const key = laneAddressKey(address);
  if (!Object.prototype.hasOwnProperty.call(quiet, key)) return quiet;
  const next = { ...quiet };
  delete next[key];
  return next;
}

/** The earliest end still ahead of `now`, or null. */
export function nextQuietEnd(quiet: QuietLanes, now: number): number | null {
  let next: number | null = null;
  for (const entry of Object.values(quiet)) {
    if (entry.until > now && (next === null || entry.until < next)) next = entry.until;
  }
  return next;
}

/** Keys of lanes whose hour ended in (`from`, `to`]. */
export function endedBetween(quiet: QuietLanes, from: number, to: number): string[] {
  return Object.entries(quiet).filter(([, entry]) => entry.until > from && entry.until <= to).map(([key]) => key);
}

/** The zone word beside a clock time: SAST in South Africa, else the zone's own short name (TopBar.clockZoneWord's rule). */
export function quietZoneWord(at: Date): string {
  let zone = '';
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''; } catch { zone = ''; }
  if (zone === 'Africa/Johannesburg') return 'SAST';
  try {
    const part = new Intl.DateTimeFormat('en-GB', { timeZoneName: 'short' }).formatToParts(at)
      .find((p) => p.type === 'timeZoneName')?.value;
    return (part ?? '').toUpperCase();
  } catch {
    return '';
  }
}

const two = (n: number) => String(n).padStart(2, '0');

/** The end time in his zone, 24 hour, with the zone in brackets: "15:45 (SAST)". `zone` is the zone word. */
export function quietEndWords(until: number, zone: string): string {
  const d = new Date(until);
  const clock = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return zone === '' ? clock : `${clock} (${zone})`;
}
