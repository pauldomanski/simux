

import { useSyncExternalStore } from 'react';
import type { BgModel } from './backgroundTypes';
import type { HubPillRead } from './hubPill';
import type { LaneJobsPillRead } from './laneJobsPill';
import type { LaneTranscriptRef } from './laneChatFollow';



export interface LaneWorkExtras {
  /** The long jobs pill, "Running · 1 hr 20 min", or null when the lane has no live job. */
  running: LaneJobsPillRead | null;
  /** The hub pills in the bar's order (`hubPills` over the bar's pills and the lane's hub feed); empty for none. */
  hub: readonly HubPillRead[];
  

  transcript?: LaneTranscriptRef | null;
  /** The sessions the lane's own record says it ran on Codex, newest first, in the block the dock already reads. Absent
   *  on a lane that never did, so such a lane reads nothing more (lib/laneThread). */
  codexSessions?: readonly string[];
}

/** Nothing beside the model. */
export const NO_LANE_WORK_EXTRAS: LaneWorkExtras = Object.freeze({ running: null, hub: Object.freeze([]) });

/** THE EXTRAS AS THE ISLAND DRAWS THEM, one string: the dock builds new reads on every render (its clock is read
 *  then), so a publish compares this and wakes the island only when a word, a time or a job moved. A hub read's own
 *  row is left out: it carries the worker file's source, and its words are already in the read. */
export function laneWorkExtrasKey(extras: LaneWorkExtras): string {
  const running = extras.running === null ? null : [
    extras.running.key, extras.running.face, extras.running.count, extras.running.span, extras.running.label,
    extras.running.tip, extras.running.jobs.map((job) => [job.pid, job.label, job.startedAt]),
  ];
  const hub = extras.hub.map((pill) => [
    pill.key, pill.row?.key ?? null, pill.words, pill.title, pill.state, pill.stateWords, pill.label, pill.tip,
  ]);
  const transcript = extras.transcript == null ? null
    : [extras.transcript.configDir, extras.transcript.sessionId, extras.transcript.transcript, extras.transcript.previous ?? []];
  return JSON.stringify(extras.codexSessions === undefined ? [running, hub, transcript] : [running, hub, transcript, extras.codexSessions]);
}

let published: Readonly<Record<string, BgModel>> = {};
let extrasPublished: Readonly<Record<string, { extras: LaneWorkExtras; sig: string }>> = {};
let version = 0;
const subs = new Set<() => void>();

function key(host: string, lane: string): string {
  return `${host}\u0000${lane}`;
}



const transcriptsHeld = new Map<string, LaneTranscriptRef>();
/** The Codex sessions the dock last named for each lane, kept past its withdraw as a transcript is. */
const codexSessionsHeld = new Map<string, readonly string[]>();
/** For each lane, every transcript the dock named this run, newest first, each with when the next one replaced it
 *  (null for the one it names now). */
const transcriptsNamed = new Map<string, Array<{ ref: LaneTranscriptRef; until: number | null }>>();
/** The most transcripts kept per lane: a lane hands off at most a few times an hour. */
export const TRANSCRIPTS_NAMED_KEPT = 12;

const sameFile = (a: LaneTranscriptRef, b: LaneTranscriptRef): boolean =>
  a.transcript === b.transcript && a.configDir === b.configDir;

/** One more word of the dock's, or the copy from disk, into the lane's list: a new file goes on top and the one before
 *  it stops now; the same file takes its newest ref (its earlier sessions may be named afresh). */
function nameTranscript(at: string, ref: LaneTranscriptRef): void {
  const named = transcriptsNamed.get(at) ?? [];
  if (named.length > 0 && sameFile(named[0].ref, ref)) {
    named[0] = { ref, until: null };
    return;
  }
  const now = Date.now();
  const rest = named.filter((n) => !sameFile(n.ref, ref)).map((n) => (n.until === null ? { ...n, until: now } : n));
  transcriptsNamed.set(at, [{ ref, until: null }, ...rest].slice(0, TRANSCRIPTS_NAMED_KEPT));
}

function holdTranscript(at: string, extras: LaneWorkExtras): void {
  if (extras.codexSessions !== undefined) codexSessionsHeld.set(at, extras.codexSessions);
  /* Absent: the dock did not say (its background block was not read), so what it said last stands. Null: no live
   * session is bound at this moment (a handoff's gap), so what it said last stands too. */
  if (extras.transcript == null) return;
  const was = transcriptsHeld.get(at);
  /* A copy from disk held before the dock's first word is the session before, if the dock names another. */
  if (was !== undefined && !transcriptsNamed.has(at)) nameTranscript(at, was);
  nameTranscript(at, extras.transcript);
  transcriptsHeld.set(at, extras.transcript);
}

/** The transcript the dock last named for one lane, kept past its withdraw and past a moment with no session bound,
 *  or null when it never named one. */
export function heldLaneTranscript(host: string, lane: string): LaneTranscriptRef | null {
  return transcriptsHeld.get(key(host, lane)) ?? null;
}

/** The Codex sessions the dock last named for one lane, newest first, or null when it never named any. */
export function heldLaneCodexSessions(host: string, lane: string): readonly string[] | null {
  return codexSessionsHeld.get(key(host, lane)) ?? null;
}

/** The transcript the dock named for one lane before the one it names now (a handoff, a restart), or null when it
 *  has named only one this run. The chat of the new one starts from what this one drew. */
export function laneTranscriptBefore(host: string, lane: string): LaneTranscriptRef | null {
  return laneTranscriptsBefore(host, lane)[0] ?? null;
}

/** Every transcript the dock named for one lane before the one it names now, newest first: the sessions a handoff,
 *  or several, left behind this run. */
export function laneTranscriptsBefore(host: string, lane: string): LaneTranscriptRef[] {
  return (transcriptsNamed.get(key(host, lane)) ?? []).slice(1).map((n) => n.ref);
}

/** Every transcript that held the lane at or after `at` (ms, this Mac's clock), newest first: the one the dock names
 *  now and each one it named that was still named then. A send at `at` went into the oldest of them, and any later one
 *  may have taken it in. Empty when the dock never named one. */
export function laneTranscriptsSince(host: string, lane: string, at: number): LaneTranscriptRef[] {
  return laneTranscriptsNamedSince(host, lane, at).map((n) => n.ref);
}

/** {@link laneTranscriptsSince}, each with when the dock stopped naming it (null for the one it names now). */
export function laneTranscriptsNamedSince(
  host: string, lane: string, at: number,
): Array<{ ref: LaneTranscriptRef; until: number | null }> {
  return (transcriptsNamed.get(key(host, lane)) ?? []).filter((n) => n.until === null || n.until >= at);
}

/**
 * A TRANSCRIPT KEPT ON DISK FROM BEFORE A RESTART (speed pass S4, 14 Oct 2026, lib/heldChats): held as the dock's last
 * word only while the dock has said nothing this run, so the dock's own word, said or to come, always wins.
 */
export function restoreLaneTranscript(host: string, lane: string, ref: LaneTranscriptRef): void {
  const at = key(host, lane);
  if (!transcriptsHeld.has(at)) transcriptsHeld.set(at, ref);
}

/** Every held transcript with its host and lane, for lib/heldChats to keep on disk. */
export function heldLaneTranscripts(): Array<{ host: string; lane: string; ref: LaneTranscriptRef }> {
  return [...transcriptsHeld].map(([at, ref]) => {
    const cut = at.indexOf('\u0000');
    return { host: at.slice(0, cut), lane: at.slice(cut + 1), ref };
  });
}

/** Forget every held transcript (lib/laneChatFollow `resetLaneChatForTest` calls it, so every suite that resets the
 *  chat starts with none). */
export function resetLaneTranscriptsForTest(): void {
  transcriptsHeld.clear();
  transcriptsNamed.clear();
  codexSessionsHeld.clear();
}

function wake(): void {
  version += 1;
  subs.forEach((cb) => cb());
}

/** The dock publishes the background model it built for its lane, and what the bar draws beside it. Subscribers wake
 *  only when the model object moves or the extras say something new. */
export function publishLaneWork(
  host: string, lane: string, model: BgModel, extras: LaneWorkExtras = NO_LANE_WORK_EXTRAS,
): void {
  const at = key(host, lane);
   
  holdTranscript(at, extras);
  const sig = laneWorkExtrasKey(extras);
  const modelMoved = published[at] !== model;
  const extrasMoved = extrasPublished[at]?.sig !== sig;
  if (!modelMoved && !extrasMoved) return;
  if (modelMoved) published = { ...published, [at]: model };
  if (extrasMoved) extrasPublished = { ...extrasPublished, [at]: { extras, sig } };
  wake();
}



export function withdrawLaneWork(host: string, lane: string): void {
  const at = key(host, lane);
  if (!(at in published) && !(at in extrasPublished)) return;
  const next = { ...published };
  delete next[at];
  published = next;
  const nextExtras = { ...extrasPublished };
  delete nextExtras[at];
  extrasPublished = nextExtras;
  wake();
}

/** The model the dock last published for one lane, or null when the dock does not speak for it. */
export function laneWorkFor(host: string, lane: string): BgModel | null {
  return published[key(host, lane)] ?? null;
}

/** What the bar draws beside the model for one lane, as the dock last published it, or null when the dock does not
 *  speak for the lane. The same object until something in it moves. */
export function laneWorkExtrasFor(host: string, lane: string): LaneWorkExtras | null {
  return extrasPublished[key(host, lane)]?.extras ?? null;
}

export function onLaneWorkChange(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** The counter a `useSyncExternalStore` reader compares. */
export function laneWorkVersion(): number {
  return version;
}

/** React reader: the published model for one lane, re-read whenever any lane's entry moves. */
export function useLaneWork(host: string | null, lane: string | null): BgModel | null {
  useSyncExternalStore(onLaneWorkChange, laneWorkVersion, laneWorkVersion);
  return host !== null && lane !== null ? laneWorkFor(host, lane) : null;
}

/** React reader: what the bar draws beside the model for one lane (the long jobs pill and the hub pills), or null. */
export function useLaneWorkExtras(host: string | null, lane: string | null): LaneWorkExtras | null {
  useSyncExternalStore(onLaneWorkChange, laneWorkVersion, laneWorkVersion);
  return host !== null && lane !== null ? laneWorkExtrasFor(host, lane) : null;
}
