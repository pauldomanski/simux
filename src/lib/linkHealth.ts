/* A LANE'S TERMINAL LINK AND ITS REPLACEMENT (link reconnect, 14 Oct 2026).
 *
 * At 04:47:41Z his send to `system` failed at its paste with "pty i/o failed: Input/output error (os error 5)", and
 * the pane's link never came back until he quit the app two hours later. The attach's child process never reported
 * an exit, and an exit was the only thing this app read as a dead link (lib/autoAttach, the dock's TerminalLink), so
 * the outbox typed into the same dead pty every 18 s and filed a send record each time, while the geometry tick heard
 * "reclaim noClient" every 90 s and did nothing with it.
 *
 * This file records which links died, which answered, and when each pane lost
 * its link. autoAttach schedules the replacement. The pane reads these marks
 * to show its quiet line or its reattach button.
 *
 * A DEAD PTY STAYS DEAD. Pty ids are never reused inside one run of the app, so a mark is never cleared: an old pty
 * that came back to life would be a second link to the same lane, and nothing should type into it.
 */
import type { Presence } from './presence';
import { noteBoot } from './bootJournal';

/** The words of the core's own i/o refusal (crates/dmux-pty `PtyError::Io`). */
export const PTY_IO_FAILED = 'pty i/o failed';

/** A REACHED LANE HOST THAT KEEPS FINDING NO CLIENT AT THE PANE'S GRID MEANS THE PANE'S LINK IS DEAD, once it has said
 *  so this many times... */
export const NO_CLIENT_DEAD_ANSWERS = 3;
/** ...across at least this long. Measured on his Mac's journal (4 to 14 Oct): of 155 noClient runs that ended in a
 *  drive, 151 lasted under 5 s and the longest two 177 s and 288 s; the dead links of 14 Oct ran 358 s and 3108 s, and
 *  pty-59's run reached this span at 04:45:03Z, before his first send into it failed. */
export const NO_CLIENT_DEAD_SPAN_MS = 90_000;
/** A gap longer than this between two noClient answers starts the count again: the answers are no longer one run. */
export const NO_CLIENT_GAP_MS = 150_000;

/** How many answered ptys are remembered; the oldest go first. */
const ANSWERED_KEPT = 500;

interface DeadMark { at: number; why: string }
interface NoClientRun { first: number; last: number; count: number }

const dead = new Map<string, DeadMark>();
const answered = new Set<string>();
/** After a minute without a byte the pane offers a manual reattach. A held send still waits. */
export const RECONNECT_MANUAL_MS = 60_000;

interface Retry {
  since: number;
  previousPty: string;
  queued: boolean;
  timer?: ReturnType<typeof setTimeout>;
}
const reconnecting = new Map<string, Retry>();
const noClientRuns = new Map<string, NoClientRun>();
const subs = new Set<() => void>();

function bump(): void {
  subs.forEach((cb) => {
    try { cb(); } catch { /* A subscriber that throws must not cost the others their news. */ }
  });
}

function journal(key: string, word: string): void {
  try {
    noteBoot(key, word.replace(/\s+/g, ' ').slice(0, 200));
  } catch {
    /* A journal that throws must never cost the link its mark. */
  }
}

/** Whether a write's error is the core's i/o refusal: the pty's far end is gone, so bytes written to it reach nobody. */
export function isPtyIoFailure(error: unknown): boolean {
  const words = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return words.includes(PTY_IO_FAILED);
}

/** Mark this pty's link dead, once. Journals one line and tells every subscriber; a second mark changes nothing. */
export function markLinkDead(ptyId: string, why: string, at: number = Date.now()): void {
  if (!ptyId || dead.has(ptyId)) return;
  dead.set(ptyId, { at, why });
  journal(ptyId, `link dead: ${why}`);
  bump();
}

/** A write to this pty failed. An i/o refusal marks the link dead; any other failure proves nothing about the link. */
export function noteLinkWriteError(ptyId: string, error: unknown): void {
  if (!isPtyIoFailure(error)) return;
  markLinkDead(ptyId, error instanceof Error ? error.message : String(error));
}

/** Whether this pty's link is proved dead. */
export function linkDead(ptyId: string | null | undefined): boolean {
  return !!ptyId && dead.has(ptyId);
}

/** Bytes came from this pty: its link answers. Cheap on every chunk; tells subscribers only on a pty's first byte, and
 *  only while a pane is reconnecting, because that is the one moment a byte is news here. */
export function noteLinkBytes(ptyId: string): void {
  if (!ptyId || answered.has(ptyId)) return;
  answered.add(ptyId);
  if (answered.size > ANSWERED_KEPT) answered.delete(answered.values().next().value as string);
  if (reconnecting.size > 0) bump();
}

/** Whether this pty has answered with at least one byte. */
export function linkAnswered(ptyId: string | null | undefined): boolean {
  return !!ptyId && answered.has(ptyId);
}

/**
 * WHAT THE LANE HOST SAID WHEN ASKED TO DRIVE THE WINDOW TO THIS PANE'S GRID (lib/laneGeometry). `noClient` means no
 * client of his stands at that grid; a client catching up after a resize says it for a second or two, so only a long
 * run of it, with no drive between, marks the link dead. A drive ends the run; any other answer (the ask's own ssh
 * failed) is no evidence either way and leaves the run as it is.
 */
export function noteReclaimAnswer(ptyId: string, kind: string, at: number = Date.now()): void {
  if (!ptyId) return;
  if (kind === 'drove') { noClientRuns.delete(ptyId); return; }
  if (kind !== 'noClient') return;
  const run = noClientRuns.get(ptyId);
  const next: NoClientRun = run && at - run.last <= NO_CLIENT_GAP_MS
    ? { first: run.first, last: at, count: run.count + 1 }
    : { first: at, last: at, count: 1 };
  noClientRuns.set(ptyId, next);
  if (next.count >= NO_CLIENT_DEAD_ANSWERS && next.last - next.first >= NO_CLIENT_DEAD_SPAN_MS) {
    markLinkDead(ptyId, `the lane host found no client of this pane for ${Math.round((next.last - next.first) / 1000)} s`, at);
  }
}

/** Record the lost handle and whether the controller will retry. An unanswered replacement keeps the gap open. */
export function noteReconnecting(paneId: string, at = Date.now(), previousPty = '', queued = true): void {
  if (!paneId) return;
  const prior = reconnecting.get(paneId);
  if (prior?.queued === queued && prior.previousPty === previousPty) return;
  if (prior) clearTimeout(prior.timer);
  const continuing = prior && !(previousPty && prior.previousPty !== previousPty && linkAnswered(previousPty));
  const since = continuing ? (prior.queued ? prior.since : at) : dead.get(previousPty)?.at ?? at;
  const timer = queued ? setTimeout(bump, Math.max(0, since + RECONNECT_MANUAL_MS - Date.now())) : undefined;
  reconnecting.set(paneId, { since, previousPty, queued, timer });
  bump();
}

/** The controller stopped. Keep a send off the unanswered replacement until its first byte. */
export function stopReconnectRetry(paneId: string): void {
  const retry = reconnecting.get(paneId);
  if (!retry) return;
  clearTimeout(retry.timer);
  retry.queued = false;
  bump();
}

export function clearReconnecting(paneId: string): void {
  const retry = reconnecting.get(paneId);
  if (!retry) return;
  clearTimeout(retry.timer);
  reconnecting.delete(paneId);
  bump();
}

/** The controller owns a replacement for this pane, in backoff, queued, starting or waiting for its first byte. */
export function reconnectAsked(paneId: string): boolean {
  return reconnecting.get(paneId)?.queued === true;
}

/** The outbox can keep its queue key while the pane has no pty during spawn. */
export function replacedPty(paneId: string): string {
  return reconnecting.get(paneId)?.previousPty ?? '';
}

export function linkReconnecting(paneId: string, ptyId: string | null | undefined): boolean {
  if (linkDead(ptyId)) return true;
  const retry = reconnecting.get(paneId);
  return !!retry && (!ptyId || ptyId === retry.previousPty || !linkAnswered(ptyId));
}

/** The start of this gap, including while its replacement is still silent. */
export function linkDownSince(paneId: string, ptyId: string | null | undefined): number | null {
  if (!linkReconnecting(paneId, ptyId)) return null;
  return reconnecting.get(paneId)?.since ?? dead.get(ptyId ?? '')?.at ?? null;
}

type ReconnectState = number | 'reattach' | null;

/** An owned retry keeps the box open until the replacement answers. */
export function reconnectState(
  paneId: string, pty: string, exited: boolean, failed: boolean, presence: Presence | undefined,
): ReconnectState {
  if (failed) return 'reattach';
  const since = linkDownSince(paneId, pty);
  if (since === null) return exited ? 'reattach' : null;
  return presence === 'ABSENT' || !reconnectAsked(paneId) ? 'reattach' : since;
}

/** After a minute the pane offers a press. The controller and outbox keep waiting. */
export function reconnectView(state: ReconnectState): ReconnectState {
  return typeof state === 'number' && Date.now() - state >= RECONNECT_MANUAL_MS ? 'reattach' : state;
}

/** Subscribe to any change here. Returns its own unsubscribe. */
export function onLinkHealthChange(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** Tests only. */
export function resetLinkHealthForTest(): void {
  dead.clear();
  answered.clear();
  for (const retry of reconnecting.values()) clearTimeout(retry.timer);
  reconnecting.clear();
  noClientRuns.clear();
  subs.clear();
}
