


import { useEffect } from 'react';
import { isPublicEdition } from './edition';
import { sessionsOn } from './cmux';
import { macZone, zoneLabel } from './macClock';
import { isTauri } from './pty';
import { raiseNotice, resolveNotice, withdrawNotice } from './notices';
import { viewIsHidden } from './viewVisibility';

export const ESTATE_SERVER_KEY = 'estate-server-unanswered';
export const ESTATE_SERVER_SLOW_KEY = 'estate-server-slow';
export const ESTATE_SERVER_RESOLVED = 'The workspace server is answering again.';
export const ESTATE_PROBE_EVERY_MS = 30_000;
/** An answer that took at least this long is slow. */
export const ESTATE_SLOW_ANSWER_MS = 3_000;
/** A probe still unsettled after this long no longer holds the next one back; its answer still counts if it lands. */
export const ESTATE_PROBE_CAP_MS = 60_000;
/** No answer of any kind for this long... */
export const ESTATE_SILENT_WINDOW_MS = 120_000;
/** ...across at least this many probe times with the window in front, and the server is not answering. */
export const ESTATE_SILENT_PROBES = 5;
const SOURCE = 'estate-server';
const TMUX_WORDS = /no server running|error connecting to \/tmp\/tmux/i;
/** The core's own words when it cut a listing at its clock (crates/dmux-pty `TIMED_OUT`). */
const CORE_CUT = /^timed out after (\d+)\s*s/i;
/** OpenSSH's own words when the server REFUSED one more session on the connection the app already holds (sshd's
 *  MaxSessions, 10 by default; the client says "session request failed: Session open refused by peer"). The server
 *  spoke, so this is never silence: on 10 Nov it refused 1,435 times in an evening while every lane kept working. */
const SESSION_REFUSED = /session request failed|session open refused|no more sessions/i;
/** The core's wire gate (fix 606): "server busy" when the server answered and refused a session (its busy case), and
 *  "never started" when the listing waited out its place in the app's own queue and never ran: nothing learned. */
const GATE_BUSY = /^server busy\b|\(server busy:/i;
const GATE_NEVER_STARTED = /^never started\b/i;

/** "The workspace server is not answering since 10:35 (SAST). ..." in the zone given, 24 hour clock. */
export function estateServerSentence(firstMissAt: number, zone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(firstMissAt));
  const at = (type: string): string => parts.find((p) => p.type === type)?.value ?? '00';
  const time = `${at('hour')}:${at('minute')} (${zoneLabel(zone, firstMissAt)})`;
  return `The workspace server is not answering since ${time}. Your agents come back when it does.`;
}

const seconds = (n: number): string => `${n} ${n === 1 ? 'second' : 'seconds'}`;

/** The slow line's sheet: how long the last answer took, or the core's own cut. */
export function estateSlowSentence(slow: { tookMs: number } | { cutAfterS: number }): string {
  const said = 'tookMs' in slow
    ? `Its last answer took ${seconds(Math.max(1, Math.round(slow.tookMs / 1000)))}.`
    : `It did not answer within ${seconds(slow.cutAfterS)}.`;
  return `The workspace server is slow. ${said} Your agents are still there.`;
}

/* Whether a watch is mounted, so the host reach line can leave the estate host to this line alone. */
let mounts = 0;
const mountListeners = new Set<() => void>();
export function estateWatchActive(): boolean { return mounts > 0; }
export function subscribeEstateWatch(fn: () => void): () => void {
  mountListeners.add(fn);
  return () => { mountListeners.delete(fn); };
}
function setMounted(delta: number): void {
  mounts += delta;
  mountListeners.forEach((fn) => fn());
}

/* WHAT THE WATCH SAW, told to whoever listens (lib/hostReturn, 23 Nov 2026): the moment it called the server not
 * answering, and every answer after that. This file stays free of the store; the listener decides what to do. */
export type EstateServerTurn =
  /** The not answering line went up: nothing came back from `since` to `at`. */
  | { kind: 'not answering'; since: number; at: number }
  /** The server answered (or refused a session, which is the server speaking); `resolved` when this answer took the
   *  not answering line down. */
  | { kind: 'answering'; at: number; resolved: boolean };
const turnListeners = new Set<(turn: EstateServerTurn) => void>();
export function onEstateServerTurn(fn: (turn: EstateServerTurn) => void): () => void {
  turnListeners.add(fn);
  return () => { turnListeners.delete(fn); };
}
function tellTurn(turn: EstateServerTurn): void {
  turnListeners.forEach((fn) => {
    try { fn(turn); } catch { /* A listener that throws must never cost the watch its next probe. */ }
  });
}

type Outcome =
  | { kind: 'answer'; tookMs?: number }
  | { kind: 'busy' }
  | { kind: 'cut'; afterS: number }
  | { kind: 'nothing' }
  | { kind: 'none' };

/** One probe, never abandoned here: it settles when the core does. */
async function ask(): Promise<Outcome> {
  try {
    const listing = await sessionsOn('');
    /* The core's own time for the answer, from its place on the held connection (fix 606): time spent waiting in the
     * app's own gate is never the server being slow. */
    if (listing.kind === 'workspaces') {
      return typeof listing.tookMs === 'number' ? { kind: 'answer', tookMs: listing.tookMs } : { kind: 'answer' };
    }
    const detail = listing.kind === 'unparseable' ? listing.detail ?? '' : '';
    /* tmux's own words mean ssh reached the server: it answers before its lanes start after a reboot. */
    if (TMUX_WORDS.test(detail)) return { kind: 'answer' };
    /* A refused session is the server answering "not one more": alive, and the asking was the app's own. */
    if (SESSION_REFUSED.test(detail) || GATE_BUSY.test(detail)) return { kind: 'busy' };
    /* The listing never ran: neither an answer nor a silence. */
    if (GATE_NEVER_STARTED.test(detail.trim())) return { kind: 'nothing' };
    const cut = CORE_CUT.exec(detail.trim());
    if (cut) return { kind: 'cut', afterS: Number(cut[1]) };
    return { kind: 'none' };
  } catch {
    return { kind: 'none' };
  }
}

/** Mounted once at app level. Does nothing in the public edition or outside the native app. */
export function useEstateServerWatch(): void {
  useEffect(() => {
    if (isPublicEdition() || !isTauri()) return undefined;
    setMounted(1);
    let stopped = false;
    /** When the probe still out was sent, or null. */
    let inFlightAt: number | null = null;
    /** The send time of the probe whose answer is the newest one drawn: an older probe landing later says nothing. */
    let newestSettled = -Infinity;
    /** The first probe time with no answer since, and how many probe times have passed in front since then. */
    let silentSince: number | null = null;
    let silentProbes = 0;
    let deadRaised = false;
    let slowRaised = false;

    const raiseSlow = (text: string): void => {
      slowRaised = true;
      raiseNotice({ key: ESTATE_SERVER_SLOW_KEY, tone: 'info', persistent: true, source: SOURCE, text });
    };
    const clearSlow = (): void => {
      if (slowRaised) withdrawNotice(ESTATE_SERVER_SLOW_KEY, SOURCE);
      slowRaised = false;
    };

    const checkSilence = (now: number): void => {
      if (deadRaised || silentSince === null) return;
      if (silentProbes < ESTATE_SILENT_PROBES || now - silentSince < ESTATE_SILENT_WINDOW_MS) return;
      deadRaised = true;
      clearSlow();
      raiseNotice({
        key: ESTATE_SERVER_KEY,
        tone: 'problem',
        persistent: true,
        source: SOURCE,
        text: estateServerSentence(silentSince, macZone()),
        resolvedText: ESTATE_SERVER_RESOLVED,
      });
      tellTurn({ kind: 'not answering', since: silentSince, at: now });
    };

    const settle = (startedAt: number, outcome: Outcome): void => {
      if (stopped || startedAt < newestSettled) return;
      /* NOTHING LEARNED: the probe never ran, so it neither raises nor clears anything, and its own probe time is not
       * counted toward silence. */
      if (outcome.kind === 'nothing') {
        silentProbes = Math.max(0, silentProbes - 1);
        return;
      }
      newestSettled = startedAt;
      const now = Date.now();
      if (outcome.kind === 'answer') {
        silentSince = null;
        silentProbes = 0;
        if (deadRaised) resolveNotice(ESTATE_SERVER_KEY, SOURCE, ESTATE_SERVER_RESOLVED);
        tellTurn({ kind: 'answering', at: now, resolved: deadRaised });
        deadRaised = false;
        const tookMs = outcome.tookMs ?? now - startedAt;
        /* An answer that took longer than the cap crossed a sleep of the Mac or a stall of the app, not a slow server:
         * it is an answer, and it claims no seconds. */
        if (tookMs >= ESTATE_SLOW_ANSWER_MS && tookMs < ESTATE_PROBE_CAP_MS) raiseSlow(estateSlowSentence({ tookMs }));
        else clearSlow();
        return;
      }
      /* A REFUSED SESSION ENDS THE SILENCE AND SAYS NOTHING ELSE: the server is there, so "not answering" is taken back
       * if it stood; whether it is slow is left as the last real answer said, because a refusal times nothing. */
      if (outcome.kind === 'busy') {
        silentSince = null;
        silentProbes = 0;
        if (deadRaised) resolveNotice(ESTATE_SERVER_KEY, SOURCE, ESTATE_SERVER_RESOLVED);
        tellTurn({ kind: 'answering', at: now, resolved: deadRaised });
        deadRaised = false;
        return;
      }
      /* No answer: the silence runs on. A core cut is slow while the server is not yet called gone. */
      if (outcome.kind === 'cut' && !deadRaised) raiseSlow(estateSlowSentence({ cutAfterS: outcome.afterS }));
      checkSilence(now);
    };

    const probe = (): void => {
      if (viewIsHidden()) return;
      const now = Date.now();
      /* A probe time in front with no answer since the silence began counts toward it, even while one is still out. */
      if (silentSince === null) silentSince = now;
      silentProbes += 1;
      checkSilence(now);
      if (inFlightAt !== null && now - inFlightAt < ESTATE_PROBE_CAP_MS) return;
      const startedAt = now;
      inFlightAt = startedAt;
      void ask().then((outcome) => {
        if (inFlightAt === startedAt) inFlightAt = null;
        settle(startedAt, outcome);
      });
    };

    probe();
    const timer = setInterval(probe, ESTATE_PROBE_EVERY_MS);
    return () => {
      stopped = true;
      setMounted(-1);
      clearInterval(timer);
      /* LEAVING IS NOT RESOLVING: an unmount saw nothing come back. */
      if (deadRaised) withdrawNotice(ESTATE_SERVER_KEY, SOURCE);
      if (slowRaised) withdrawNotice(ESTATE_SERVER_SLOW_KEY, SOURCE);
    };
  }, []);
}
