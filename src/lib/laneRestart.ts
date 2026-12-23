

import type { BackgroundRead } from './backgroundTypes';
import type { LaneSleepWord } from './laneWake';
import { canonicalHost } from './lanes';
import { heldLaneTranscript } from './laneWork';

interface LaneSessionWords {
  /** The newest word: whether a live session was bound, and when the read that said so was asked. */
  live: boolean;
  at: number;
  /** An answered lane read of this run bound a live session for this lane. */
  seenLive: boolean;
  /** When the newest read that answered anything about the lane's session was asked. */
  answeredAt: number;
}

const words = new Map<string, LaneSessionWords>();
/* A LANE THE ESTATE PUT TO SLEEP (lib/laneWake): the newest answered lane read's `SL` record, or null when the newest
 * read said nothing of a sleep (a live session, an awake record, no record at all). Newest by when its read was asked. */
const sleeps = new Map<string, { word: LaneSleepWord | null; at: number }>();
const subs = new Set<() => void>();

function key(host: string, lane: string): string {
  return `${canonicalHost(host)}\u0000${lane}`;
}

/** Wake everyone waiting on a lane's word. */
function wake(): void {
  subs.forEach((cb) => { try { cb(); } catch { /* one waiter never stops another */ } });
}

/**
 * One answered word about a lane's session: `live` true when a live Claude session was seen ready for this lane, false
 * when the host said it has none. `bindsSessions` says the word came from the host's own session registry, the only
 * source whose "live" makes a later "none" mean a restart. `at` is when the read that said it was asked.
 */
export function noteLaneSession(host: string, lane: string, live: boolean, at: number, bindsSessions = true): void {
  if (!lane) return;
  const k = key(host, lane);
  const was = words.get(k);
  const seenLive = (was?.seenLive ?? false) || (live && bindsSessions);
  const answeredAt = Math.max(was?.answeredAt ?? at, at);
  if (was && at < was.at) {
    words.set(k, { ...was, seenLive, answeredAt });
    return;
  }
  words.set(k, { live, at, seenLive, answeredAt });
  if (!was || was.live !== live) wake();
}

/** The session word a lane read's background block carries, if it carries one (lib/laneIntel calls this on every
 *  answered read). A read with no block, or a block that names neither, says nothing. */
export function noteLaneIntelSession(host: string, lane: string, background: BackgroundRead | undefined, askedAt: number): void {
  if (background?.kind !== 'block') return;
  noteLaneSleep(host, lane, background.sleep ?? null, askedAt);
  if (background.session !== null) noteLaneSession(host, lane, true, askedAt);
  else if (background.unbound !== null) noteLaneSession(host, lane, false, askedAt);
}

/** Is this lane between sessions: known live (this run, or by the transcript the dock holds for it), and the newest
 *  answered word says it has no live session. */
export function laneRestarting(host: string, lane: string): boolean {
  const w = words.get(key(host, lane));
  if (!w || w.live) return false;
  if (w.seenLive) return true;
  try { return heldLaneTranscript(host, lane) !== null; } catch { return false; }
}

/** One answered read's word on whether the lane sleeps (lib/laneWake): its `SL` record, or null for none. */
export function noteLaneSleep(host: string, lane: string, word: LaneSleepWord | null, at: number): void {
  if (!lane) return;
  const k = key(host, lane);
  const was = sleeps.get(k);
  if (was && at < was.at) return;
  sleeps.set(k, { word, at });
  if (JSON.stringify(was?.word ?? null) !== JSON.stringify(word)) wake();
}

/** Is this lane asleep, waking or failing a wake by the sleep kit's own record, on the newest answered read? Null when
 *  it is not, or when no read has said. A paused lane with no such record is never asleep here. */
export function laneSleepWord(host: string, lane: string): LaneSleepWord | null {
  return sleeps.get(key(host, lane))?.word ?? null;
}

/** When the newest answered read that spoke of the lane's sleep was asked (ms on this app's clock), or null. */
export function laneSleepAskedAt(host: string, lane: string): number | null {
  return sleeps.get(key(host, lane))?.at ?? null;
}

/** Does the newest answered read bind a live Claude session for this lane? */
export function laneSessionLive(host: string, lane: string): boolean {
  return words.get(key(host, lane))?.live === true;
}

/** Did a read asked at or after `since` answer anything about the lane's session (live or none)? */
export function laneSessionAnsweredSince(host: string, lane: string, since: number): boolean {
  const w = words.get(key(host, lane));
  return !!w && w.answeredAt >= since;
}

/** Hear every change of a lane's word. Answers the stop. */
export function onLaneSessionWord(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** Tests only: forget every word. */
export function resetLaneRestartForTest(): void {
  words.clear();
  sleeps.clear();
}
