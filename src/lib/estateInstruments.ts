/* Shared readings for the top bar's estate cluster. */

import { invoke } from '@tauri-apps/api/core';
import {
  filingStampTime, isCleared, rowCategory, rowHost, rowId, struckAnswers,
  type AnswerMarks, type AnswerRowRead,
} from './answers';
import type { LaneAddress } from './laneMap';
import { isTauri } from './pty';
import { NO_SUCH_FILE } from './seats';

/* ---------- 1. the inbox roll up ---------- */

 
export interface InboxLaneRollup {
  address: LaneAddress;
  /** Notes he has not ticked, struck notes excluded. */
  unticked: number;
  /** Age in milliseconds of the oldest unticked DECISION or QUESTION note, or
   *  null when the lane holds none. A note whose asked stamp cannot be read
   *  counts as open but carries no age. */
  oldestAskMs: number | null;
  /** True when an open ask carried no readable stamp, so the age is a floor. */
  undatedAsk: boolean;
}

 
const ASK_CATEGORIES: readonly string[] = ['DECISION', 'QUESTION'];

/** Every lane in the feed with what it still holds, lanes in name order so
 *  the inbox tray does not reorder under the pointer as notes arrive. */
export function inboxRollup(
  rows: readonly AnswerRowRead[],
  marks: AnswerMarks,
  now: number,
): InboxLaneRollup[] {
  const struck = struckAnswers(rows);
  const byLane = new Map<string, InboxLaneRollup>();
  for (const row of rows) {
    if (struck.has(rowId(row))) continue;
    if (isCleared(marks, row)) continue;
    const address = { host: rowHost(row), lane: row.lane };
    const key = `${address.host}\u0000${address.lane}`;
    let lane = byLane.get(key);
    if (!lane) {
      lane = { address, unticked: 0, oldestAskMs: null, undatedAsk: false };
      byLane.set(key, lane);
    }
    lane.unticked += 1;
    if (!ASK_CATEGORIES.includes(rowCategory(row))) continue;
    const asked = filingStampTime(row.asked);
    if (asked === null) {
      lane.undatedAsk = true;
      continue;
    }
    const age = Math.max(0, now - asked);
    if (lane.oldestAskMs === null || age > lane.oldestAskMs) lane.oldestAskMs = age;
  }
  return [...byLane.values()].sort((a, b) => a.address.lane.localeCompare(b.address.lane)
    || a.address.host.localeCompare(b.address.host));
}

/* ---------- 2. the seat battery tone ---------- */

export type BatteryTone = 'red' | 'amber' | 'rest';

/** Red under 15 percent, amber under 40, the seat rotation thresholds of
 *  rule 7 (under 40 launch nothing new, under 15 stop). */
export function batteryTone(left: number | null): BatteryTone | null {
  if (left === null || !Number.isFinite(left)) return null;
  if (left < 15) return 'red';
  if (left < 40) return 'amber';
  return 'rest';
}

/* ---------- the observation feeds ---------- */

export const OBSERVATIONS_DIR = '~/.dmux/state/observations';

/** How often the cluster re-asks its observation feed. The cron rewrites it
 *  every five minutes, and the doc cache answers a stamp it already holds
 *  without moving the bytes, so a minute costs one short ssh per file. */
export const OBSERVATION_TICK_MS = 60_000;
/** How often the cluster re-asks the clock whether its readings are still
 *  current, between sweeps. A feed expires on its own stamp, not on a read. */
export const CLOCK_TICK_MS = 30_000;

/** How often the cluster re-asks the meter. A meter request is a twenty second
 *  read on the far side (components/chat/seatBand), so this is deliberately
 *  slow; the top bar battery is the door for a reading right now. */
export const SEAT_TICK_MS = 300_000;

/**
 * One feed file, read. Three absences and one reading, and the reading carries
 * its own freshness so no drawer re-judges it:
 *
 *   absent      the far side proved there is no such file, so the feed has
 *               not been written yet; every row draws blind;
 *   unreadable  ssh missing, a refusal, bytes that are not JSON, or a body
 *               that is not this schema; blind, with the reason;
 *   read        the body, with `stale` true when `expires_at` is behind the
 *               clock the reader was handed.
 */
export type Observation<T> =
  | { kind: 'absent' }
  | { kind: 'unreadable'; detail: string }
  | { kind: 'read'; stale: boolean; observedAt: string; expiresAt: string; body: T;
      /** The reader's clock when the read landed, epoch ms: separate from the
       *  feed's own observed_at so a late arrival is visible as such. */
      receivedAt: number };

/** The wire shape `read_doc` answers (dmux_pty::RemoteDoc, serde). */
interface RawRemoteDoc {
  kind?: 'transportMissing' | 'unavailable' | 'file';
  detail?: string;
  base64?: string;
}

/** base64 to text, the doc pane's own decoding: one character per byte, then
 *  UTF-8. */
function textFromBase64(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** A stamp off a feed, or null when it is not a time this app can read. */
function stampMs(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

/**
 * The read_doc answer turned into an observation. `decode` reads the schema's
 * body or returns null for a body that is not it. `now` is handed in rather
 * than read here so the stale rule is provable with a written clock.
 */
export function readObservation<T>(
  raw: unknown,
  schema: string,
  decode: (body: Record<string, unknown>) => T | null,
  now: number,
): Observation<T> {
  if (!raw || typeof raw !== 'object') {
    return { kind: 'unreadable', detail: 'the workspace server answered in a shape this app cannot read' };
  }
  const doc = raw as RawRemoteDoc;
  if (doc.kind === 'transportMissing') {
    return { kind: 'unreadable', detail: 'ssh is not installed on this Mac, so the feed cannot be read' };
  }
  if (doc.kind !== 'file' || typeof doc.base64 !== 'string') {
    const detail = typeof doc.detail === 'string' && doc.detail ? doc.detail : 'the workspace server said nothing';
    if (detail.toLowerCase().includes(NO_SUCH_FILE)) return { kind: 'absent' };
    return { kind: 'unreadable', detail };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(textFromBase64(doc.base64));
  } catch {
    return { kind: 'unreadable', detail: 'the feed is not JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { kind: 'unreadable', detail: 'the feed is not a JSON object' };
  }
  const body = parsed as Record<string, unknown>;
  if (body.schema !== schema) {
    return { kind: 'unreadable', detail: `the feed says schema ${String(body.schema)}, this app reads ${schema}` };
  }
  const observedAt = stampMs(body.observed_at);
  const expiresAt = stampMs(body.expires_at);
  if (observedAt === null || expiresAt === null) {
    return { kind: 'unreadable', detail: 'the feed carries no readable observed_at and expires_at' };
  }
  const decoded = decode(body);
  if (decoded === null) return { kind: 'unreadable', detail: `the feed body is not ${schema}` };
  return {
    kind: 'read',
    stale: expiresAt < now,
    receivedAt: now,
    observedAt: body.observed_at as string,
    expiresAt: body.expires_at as string,
    body: decoded,
  };
}

/** One feed off the workspace server through the doc door. Never throws. */
export async function fetchObservation<T>(
  path: string,
  schema: string,
  decode: (body: Record<string, unknown>) => T | null,
  now = Date.now(),
  clock: () => number = () => Date.now(),
): Promise<Observation<T>> {
  if (!isTauri()) return { kind: 'unreadable', detail: 'no estate link in the browser harness' };
  let raw: unknown;
  try {
    raw = await invoke<unknown>('read_doc', { host: '', path });
  } catch (err) {
    return { kind: 'unreadable', detail: err instanceof Error ? err.message : String(err) };
  }
  /* THE RECEIPT IS STAMPED AFTER THE DOOR ANSWERS (Astra third verdict, item
   * 9): the clock handed in names the request, and a read that took a minute
   * must not carry the minute old stamp as its receipt. */
  return readObservation(raw, schema, decode, Math.max(now, clock()));
}

/** A short age: `4m`, `3h`, `2d`. Minutes under an hour, hours under a day. */
export function ageShortText(ms: number): string {
  const mins = Math.max(0, Math.floor(ms / 60_000));
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/** A plain age in words for a tip: `4 minutes`, `3 hours 10 minutes`, `2 days 5 hours`. */
export function ageWords(ms: number): string {
  const mins = Math.max(0, Math.floor(ms / 60_000));
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'}`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  if (hours < 24) {
    return `${hours} hour${hours === 1 ? '' : 's'}${rest ? ` ${rest} minute${rest === 1 ? '' : 's'}` : ''}`;
  }
  const days = Math.floor(hours / 24);
  const hoursLeft = hours % 24;
  return `${days} day${days === 1 ? '' : 's'}${hoursLeft ? ` ${hoursLeft} hour${hoursLeft === 1 ? '' : 's'}` : ''}`;
}

/** THE SAME READING, JUDGED AGAINST THE CLOCK OF THE MOMENT (Astra, 2026-09-08
 *  review, finding 9). A feed's stale flag was fixed when it was read, against
 *  a clock taken before the read began, so a feed could expire during the read
 *  and be drawn current, and a hung refresh kept that word for as long as it
 *  hung. The reading is a fact; whether it is still current is a question for
 *  the clock at render, so every drawing asks it here. */
export function observationAt<T>(observation: Observation<T> | null, now: number): Observation<T> | null {
  if (!observation || observation.kind !== 'read') return observation;
  const expiresAt = Date.parse(observation.expiresAt);
  const stale = Number.isFinite(expiresAt) ? expiresAt < now : observation.stale;
  return stale === observation.stale ? observation : { ...observation, stale };
}
