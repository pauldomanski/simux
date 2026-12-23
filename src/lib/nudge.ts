


import { invoke } from '@tauri-apps/api/core';
import { reportFailure, reportNotice } from './alert';
import { laneSeat, seatForAddress, type LaneMapFeed } from './laneMap';
import { hostKey } from './presence';
import { laneNamer } from './laneNames';
import { isTauri } from './pty';
import { lanePane, replyTyping, typeReply, type ReplyDeps } from './reply';
import {
  nudgeFileRequest, nudgeLine, nudgeNoteKey, parseNudgeNote, type ReplyFiling,
} from './replyGrammar';
import {
  beginReplyAttempt, cancelWaitingReply, finishRelayAttempt, finishReplyAttempt, finishUntypedAttempt, flushReplyOutbox,
  prepareReply, queueLaneReply, replyAttemptsFor, replyFiled, startReplyDelivery, waitingReplies,
  type ReplyAttemptView,
} from './replyRetry';
import type { NudgeRoute, NudgeState, RequestAsk, RequestView } from './requestsTypes';
import type { Project, Session } from '../types/estate';
import { macOffsetMs, macZoneWord } from './macClock';

/** The lane names the core files a reply under: letters, digits, dash and
 *  underscore, up to 40 (dmux_pty's `is_shell_safe`, the check
 *  `answers_reply_write` runs first). An owner outside it has no road. */
const CORE_LANE_NAME = /^[A-Za-z0-9_-]{1,40}$/;

/** How long a delivered nudge hides the button: the outbox's own keep for a
 *  settled record (lib/replyRetry, SETTLED_KEEP_MS), so the two end together. */
export const NUDGE_SPELL_MS = 24 * 60 * 60 * 1000;

/** The outbox note key for one ask. */
export function nudgeNote(ask: Pick<RequestAsk, 'id' | 'askedAt'>): string {
  return nudgeNoteKey(ask.id, ask.askedAt);
}

/* ==========================================================================
 * THE ROAD
 * ========================================================================== */

/**
 * HOW A NUDGE WOULD REACH THE OWNER, decided now from the rail, the estate's
 * lane mapping and the mounted sessions. Pure.
 *
 * The pane road needs the seat the mapping names AND a pane the outbox can
 * find again by the same address (lib/reply's lanePane, by workspace on the
 * seat's host), because a queued nudge is drained through that address. A seat
 * the mapping names under another workspace name takes the relay road, which
 * is the safe direction: the estate delivers it and nothing is typed.
 */
export function nudgeRoute(
  projects: readonly Project[],
  laneMap: LaneMapFeed,
  sessions: Readonly<Record<string, Session>>,
  owner: string,
): NudgeRoute {
  if (!CORE_LANE_NAME.test(owner)) {
    return {
      kind: 'none',
      lane: owner,
      why: owner.trim() === ''
        ? 'This request names no lane, so there is no one to nudge.'
        : `${owner.trim()} is not a lane SIMUX can nudge.`,
    };
  }
  const { seat, project } = laneSeat(projects, laneMap, owner);
  if (seat && project) {
    const host = hostKey(project);
    const address = { host, lane: owner };
    const ptyId = seatForAddress(projects, address)?.id === seat.id ? lanePane(projects, sessions, address) : '';
    if (ptyId) return { kind: 'pane', host, lane: owner, seatId: seat.id, ptyId };
  }
  return { kind: 'relay', host: '', lane: owner };
}

/* ==========================================================================
 * THE BELTS ON THE BUTTON
 * ========================================================================== */

/** One outbox attempt as the button's belts read it. */
export type NudgeRecord = Pick<ReplyAttemptView, 'state' | 'outcome' | 'why' | 'created' | 'at'>;



export function nudgeAllowed(o: {
  ask: Pick<RequestView, 'tone' | 'waitsOnOperator' | 'updatedAtMs'> & Partial<Pick<RequestView, 'waitsOnOutside'>>;
  route: NudgeRoute;
  record: NudgeRecord | null;
  now: number;
}): NudgeState {
  if (o.ask.waitsOnOperator) return { kind: 'none', why: 'It waits on you, so there is no lane to nudge.' };
  if (o.ask.waitsOnOutside) {
    return { kind: 'none', why: `It waits on ${o.ask.waitsOnOutside}, outside the estate, so there is no lane to nudge.` };
  }
  if (o.ask.tone !== 'stuck') return { kind: 'none', why: 'It is not stuck.' };
  const r = o.record;
  if (r && (r.state === 'submitting' || r.state === 'delivering')) return { kind: 'sending' };
  if (r && r.state === 'queued') return { kind: 'queued', why: r.why ?? 'It waits for the lane to take it.' };
  if (r && r.state === 'settled' && r.outcome === 'delivered'
    && r.created > o.ask.updatedAtMs && o.now - r.at < NUDGE_SPELL_MS) {
    return { kind: 'nudged', at: r.at };
  }
  if (o.route.kind === 'none') return { kind: 'none', why: o.route.why };
  return { kind: 'ready' };
}

/** The button's state read live from the outbox: the latest attempt for this
 *  ask, whatever host or lane it went to, through {@link nudgeAllowed}. Read it
 *  under `subscribeReplyOutbox` (lib/replyRetry); `replyOutboxVersion` is the
 *  stable snapshot. */
export function nudgeSnapshot(
  ask: Pick<RequestView, 'id' | 'askedAt' | 'tone' | 'waitsOnOperator' | 'updatedAtMs'> & Partial<Pick<RequestView, 'waitsOnOutside'>>,
  route: NudgeRoute,
  now: number,
): NudgeState {
  const records = replyAttemptsFor(nudgeNote(ask));
  return nudgeAllowed({ ask, route, record: records[records.length - 1] ?? null, now });
}

/**
 * DROP A QUEUED NUDGE WHOSE ASK HAS MOVED. A nudge waits in the outbox with the
 * line it was pressed with, naming the stamp of no movement it saw. Once the
 * ask carries a newer row, or has landed, that line is out of date, so it is
 * settled as cancelled instead of typed. The cluster calls this whenever the
 * judged asks change. Answers how many it dropped.
 */
export function dropMovedNudges(
  asks: readonly Pick<RequestView, 'id' | 'askedAt' | 'updatedAtMs' | 'tone'>[],
): number {
  const byNote = new Map(asks.map((a) => [nudgeNote(a), a] as const));
  let dropped = 0;
  for (const waiting of waitingReplies()) {
    if (waiting.delivering) continue;
    const ask = byNote.get(waiting.note);
    if (!ask) continue;
    if (ask.tone === 'landed' || ask.updatedAtMs > waiting.since) {
      if (cancelWaitingReply(waiting.attemptId).kind === 'cancelled') dropped += 1;
    }
  }
  if (dropped > 0) void flushReplyOutbox();
  return dropped;
}

/* ==========================================================================
 * THE CARDS, ONE PER PRESS. Their words belong to this module.
 * ========================================================================== */

export const NUDGE_CARDS = {
  sent: (lane: string) => ({ headline: `Nudge sent to ${lane}.`, detail: '' }),
  queued: (lane: string, why: string) => ({
    headline: `Nudge queued for ${lane}.`, detail: `${why} It goes through by itself.`,
  }),
  filed: (lane: string) => ({
    headline: `Nudge filed for ${lane}.`, detail: 'The workspace delivers it within five minutes.',
  }),
  notSaved: { headline: 'The nudge could not be saved.', detail: 'Nothing was typed.' },
  noRoad: (why: string) => ({ headline: 'The nudge was not sent.', detail: `${why} Nothing was typed.` }),
} as const;

/** The filed card with its promise of a delivery left off, for a copy whose file nothing delivers (a press copy). The
 *  headline is the card's own; no sentence is written here. */
function filedAndNoMore(lane: string): { headline: string; detail: string } {
  return { headline: NUDGE_CARDS.filed(lane).headline, detail: '' };
}

/** "Nudged 14:05 (BST).", the row's line while a nudge stands, on the Mac's own clock. */
export function nudgedSentence(at: number): string {
  const d = new Date(at + macOffsetMs(at));
  const two = (n: number): string => String(n).padStart(2, '0');
  return `Nudged ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} (${macZoneWord(at)}).`;
}

/* ==========================================================================
 * THE SEND
 * ========================================================================== */

/**
 * FILE ONE NUDGE through the reply writer (`answers_reply_write`): the same
 * door, checks and never overwrite rule as a reply, and the same press root.
 * Never throws.
 */
export async function fileNudge(
  host: string,
  request: { lane: string; name: string; text: string },
): Promise<ReplyFiling> {
  if (!isTauri()) return { kind: 'refused', detail: 'no estate link in the browser harness' };
  try {
    return await invoke<ReplyFiling>('answers_reply_write', { host, ...request });
  } catch (err) {
    return { kind: 'refused', detail: err instanceof Error ? err.message : String(err) };
  }
}

/** A queued nudge filed again from the outbox's drain: id and asked stamp come
 *  back out of the note key, and it is always the pane road, because only a
 *  pane road nudge ever waits in the outbox. */
export async function fileQueuedNudge(entry: {
  host: string; lane: string; note: string; filing: { text: string; at: number };
}): Promise<ReplyFiling> {
  const key = parseNudgeNote(entry.note);
  if (!key) return { kind: 'refused', detail: 'that outbox entry is not a nudge' };
  return fileNudge(entry.host, nudgeFileRequest({
    lane: entry.lane, id: key.id, askedAt: key.askedAt, transport: 'pane', line: entry.filing.text, at: entry.filing.at,
  }));
}

/** The seams a nudge writes through: every seam of a reply's transport, plus
 *  its own filing. Injectable, so the whole flow is a fact a test can pin. */
export interface NudgeDeps extends Omit<ReplyDeps, 'file'> {
  fileNudge: typeof fileNudge;
}

const PRODUCTION: Pick<NudgeDeps, 'fileNudge' | 'notice' | 'failure' | 'queue' | 'now'> = {
  fileNudge: (host, request) => fileNudge(host, request),
  notice: (headline, detail) => { reportNotice(headline, detail); },
  failure: (headline, detail) => { reportFailure(headline, detail); },
  queue: (entry) => queueLaneReply(entry),
  now: () => Date.now(),
};

/** What one press of Nudge came to. */
export interface NudgeOutcome {
  /** `sent` typed into the pane; `queued` waits in the outbox; `filed` is on
   *  the relay road; `failed` was not saved; `refused` did nothing at all. */
  state: 'sent' | 'queued' | 'filed' | 'failed' | 'refused';
  attemptId: string | null;
  /** What the far side said about the file, or null when none was attempted. */
  filed: ReplyFiling | null;
}

/** The ask fields a press needs. `lane` is the rail name the cards say; the
 *  road's lane stands in when it is absent. */
export type NudgeAsk = Pick<RequestAsk, 'id' | 'askedAt' | 'askedAtMs' | 'words' | 'updatedAtMs'> & { lane?: string };

/**
 * THE WHOLE PRESS: build the line, save it on his Mac, file it, type it or hand
 * it to the estate, and say what happened in one card.
 *
 * The pane road runs lib/reply's sendReply order: begin an outbox attempt,
 * save the payload before any network call, file on the seat's host, then type
 * with typeReply and no reply frame. A failed file does not stop the typing,
 * because the line carries everything the lane needs; the outbox files it
 * again only if the typing queues. The relay road files on the estate tree and
 * settles the attempt at once, delivered or failed.
 *
 * A press while this ask's last attempt is still in flight does nothing: the
 * button is disabled then, and this is the belt under it.
 */
export async function sendNudge(
  o: { ask: NudgeAsk; route: NudgeRoute },
  deps: Partial<NudgeDeps> = {},
): Promise<NudgeOutcome> {
  const d = { ...PRODUCTION, ...deps };
  const { ask, route } = o;
  const lane = ask.lane || route.lane;
  /* The word the cards print: the locked name (with its project where the name is not unique), else the address. The
   * address still goes to the route and to the typing. */
  const name = laneNamer().words(lane, lane, route.kind === 'none' ? undefined : route.host);
  const card = (c: { headline: string; detail: string }, failure = false): void => {
    if (failure) d.failure(c.headline, c.detail); else d.notice(c.headline, c.detail);
  };
  if (route.kind === 'none') {
    card(NUDGE_CARDS.noRoad(route.why), true);
    return { state: 'refused', attemptId: null, filed: null };
  }
  const note = nudgeNote(ask);
  const earlier = replyAttemptsFor(note);
  const last = earlier[earlier.length - 1];
  if (last && last.state !== 'settled') return { state: 'refused', attemptId: null, filed: null };

  const at = d.now();
  const line = nudgeLine({ words: ask.words, id: ask.id, askedAt: ask.askedAtMs, since: ask.updatedAtMs });
  const target = { host: route.host, lane: route.lane, note };
  const { attemptId } = beginReplyAttempt(target);

  if (route.kind === 'relay') {
    let filed: ReplyFiling;
    try {
      filed = await d.fileNudge('', nudgeFileRequest({
        lane: route.lane, id: ask.id, askedAt: ask.askedAt, transport: 'relay', line, at,
      }));
    } catch (err) {
      filed = { kind: 'refused', detail: err instanceof Error ? err.message : String(err) };
    }
    const done = filed.kind === 'done';
    finishRelayAttempt(target, attemptId, done ? 'delivered' : 'failed');
    await flushReplyOutbox();
    /* A press copy's file lies under its own scratch root, where the estate reads nothing, so its card says the nudge
     * is filed and stops there (lib/reply `replyTyping`). NO LANE IS PASSED HERE, ON PURPOSE (10 Nov 2026): this asks
     * where the file went, not whether to type, and a relay types nothing on any lane; a stub lane's relay file lies
     * under the same scratch root, so its card must not promise the estate's delivery either. */
    if (done) card(replyTyping() === 'files' ? filedAndNoMore(name) : NUDGE_CARDS.filed(name));
    else card(NUDGE_CARDS.notSaved, true);
    return { state: done ? 'filed' : 'failed', attemptId, filed };
  }

  const entry = { ...target, attemptId, framed: line, filing: { text: line, at, done: false } };
  let filed: ReplyFiling | null = null;
  const queued = async (why: string): Promise<NudgeOutcome> => {
    if (d.queue({ ...entry, why })) {
      await flushReplyOutbox();
      // A hold with no reason of its own (see below) leaves no space where the reason would stand.
      const waits = NUDGE_CARDS.queued(name, why);
      card({ headline: waits.headline, detail: waits.detail.trim() });
      return { state: 'queued', attemptId, filed };
    }
    card(NUDGE_CARDS.notSaved, true);
    return { state: 'failed', attemptId, filed };
  };
  try {
    if (!await prepareReply(entry)) return queued('The local save is still pending. SIMUX retries automatically.');
    try {
      filed = await d.fileNudge(route.host, nudgeFileRequest({
        lane: route.lane, id: ask.id, askedAt: ask.askedAt, transport: 'pane', line, at,
      }));
      if (filed.kind === 'done') { entry.filing.done = true; replyFiled(attemptId, filed.remotePath); }
    } catch { /* The outbox files it again if the typing queues. */ }
    /* A PRESS COPY FILES THE NUDGE AND NEVER TYPES IT (lib/reply `replyTyping`). The attempt settles here, before any
     * delivery starts, so the outbox holds nothing it could type; the file keeps `transport: pane`, the word that asks
     * the estate for nothing. An agent instance that has decoded no listing yet queues it, typed by nothing, and the
     * outbox holds it until the first listing says which copy this is. */
    const copy = replyTyping(route.lane);
    if (copy === 'files') {
      const done = filed?.kind === 'done';
      finishUntypedAttempt(target, attemptId, done ? 'delivered' : 'failed');
      await flushReplyOutbox();
      if (done) card(filedAndNoMore(name)); else card(NUDGE_CARDS.notSaved, true);
      return { state: done ? 'filed' : 'failed', attemptId, filed };
    }
    if (copy === 'holds') return queued('');
    if (!startReplyDelivery(target, attemptId, line)) {
      return queued(`An earlier message to ${name} is still going in.`);
    }
    if (!await flushReplyOutbox()) return queued('The local save is still pending. SIMUX retries automatically.');
    const out = await typeReply(route.ptyId, line, d, lane, route.host);
    if (out.kind !== 'typed') {
      return queued(out.kind === 'refused' ? out.why : 'The connection was interrupted. SIMUX retries automatically.');
    }
    finishReplyAttempt(target, attemptId, 'delivered', route.ptyId);
    await flushReplyOutbox();
    card(NUDGE_CARDS.sent(name));
    return { state: 'sent', attemptId, filed };
  } catch {
    return queued('The connection was interrupted. SIMUX retries automatically.');
  }
}
