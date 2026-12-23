

import { useEffect, useState } from 'react';
import type { AgentStatus } from '../types/estate';
import { readDeliveryReceipt, type DeliveryRead } from './confirmedDraft';

/** How long a message of his may sit with nothing drawn from the agent before the mark says so. */
export const NO_ANSWER_AFTER_MS = 3 * 60_000;

/** The time is re-read once a minute, like the deadline on a decision card (lib/decisionDeadline DEADLINE_TICK_MS). */
export const NO_ANSWER_TICK_MS = 60_000;

/** What the chat knows of one turn. Every fact must hold for the mark to apply. */
export interface NoAnswerFacts {
  /** The turn is the newest turn of the chat. */
  latest: boolean;
  /** The turn has his message in it. */
  hasHisMessage: boolean;
  /** The agent has drawn anything for this turn: words, a card, a steps summary or a question waiting on him. */
  agentDrew: boolean;
  /** The lane is working now by the best fact the chat holds: its seat drawing, or an open turn the seat does not read
   *  at rest ({@link laneAtRest}). Never merely "the newest turn has no end row". */
  working: boolean;
  /** When his message was written, ms since the epoch; null when the row carried no stamp. */
  at: number | null;
}



export function laneAtRest(status: AgentStatus): boolean {
  return status === 'waiting';
}

/** What the lane's own CLI says of itself, as far as the mark needs it. */
export type OwnWord = 'rest' | 'busy' | 'unknown';

/** The statuses a lane at rest writes (lib/confirmedDraft keeps the same set for `laneIdle`). */
const OWN_REST = new Set(['idle', 'shell']);

/**
 * THE LANE'S OWN WORD, FROM ONE READ (lib/confirmedDraft `LaneStatus`: Claude Code writes `status` into its own session
 * record, "busy" from the moment a prompt is submitted until the turn ends, "idle" or "shell" at rest). A read that
 * failed, or carried no status (an older CLI, no one Claude process in the pane), says nothing: `unknown`. Any status
 * that is not rest, one this app does not know included, is `busy`: the mark never shows on a guess.
 */
export function ownWordOf(read: DeliveryRead | null): OwnWord {
  const status = read?.laneStatus?.status;
  if (status === undefined) return 'unknown';
  return OWN_REST.has(status) ? 'rest' : 'busy';
}

/**
 * AT REST, BY THE BEST FACTS THE CHAT HOLDS (ask a6e44f, the finding of 10 Nov 2026, second cut). The seat's word is
 * this Mac's reading of the lane's screen, and on a Mac with no marker for the lane, or a screen the classifier cannot
 * read, it says `idle` (unreadable) for a lane that is plainly sitting at its prompt. The lane's own word is written by
 * the lane and read on the lane's host, so it says the same thing to every Mac (the SIMUX build law of 22 Oct 2026).
 *   - a seat that reads `working` is never at rest, whatever an older read said: its screen drew in the last seconds;
 *   - the lane's own word decides when there is one: `rest` is rest, `busy` is not;
 *   - with no own word, only the seat's positive reading of rest ({@link laneAtRest}) is rest.
 */
export function restByBoth(seat: AgentStatus, own: OwnWord): boolean {
  if (seat === 'working') return false;
  if (own === 'rest') return true;
  if (own === 'busy') return false;
  return laneAtRest(seat);
}

/** True once `at` is `afterMs` old, with one timer set for that moment and none after it. Null `at` is never old. */
export function useOlderThan(at: number | null, afterMs: number): boolean {
  const [old, setOld] = useState<boolean>(() => at !== null && Date.now() - at >= afterMs);
  useEffect(() => {
    if (at === null) { setOld(false); return undefined; }
    const left = at + afterMs - Date.now();
    if (left <= 0) { setOld(true); return undefined; }
    setOld(false);
    const timer = window.setTimeout(() => setOld(true), left);
    return () => window.clearTimeout(timer);
  }, [at, afterMs]);
  return old;
}

/**
 * THE LANE'S OWN WORD, ASKED ONLY WHEN THE MARK HANGS ON IT. `wanted` is true only for a chat whose newest message of
 * his has sat three minutes with nothing from the agent on an open turn: then the lane is read once at that moment and
 * once a minute after, one round trip to its host each (lib/confirmedDraft `readDeliveryReceipt`, the read every send
 * already makes). Nothing is read for any other chat, and the word is forgotten the moment it is no longer wanted, so
 * an old `rest` never speaks for a new turn.
 */
export function useLaneOwnWord(
  host: string, lane: string, wanted: boolean,
  read: (host: string, lane: string) => Promise<DeliveryRead | null> = readDeliveryReceipt,
): OwnWord {
  const [word, setWord] = useState<OwnWord>('unknown');
  useEffect(() => {
    if (!wanted) { setWord('unknown'); return undefined; }
    let gone = false;
    const ask = (): void => {
      read(host, lane).then(
        (now) => { if (!gone) setWord(ownWordOf(now)); },
        () => { if (!gone) setWord('unknown'); },
      );
    };
    ask();
    const timer = window.setInterval(ask, NO_ANSWER_TICK_MS);
    return () => { gone = true; window.clearInterval(timer); };
  }, [host, lane, wanted, read]);
  return wanted ? word : 'unknown';
}

/** Everything except the clock: whether this turn could still become, or already is, a message with no answer. */
export function noAnswerPossible(f: NoAnswerFacts): boolean {
  return f.latest && f.hasHisMessage && !f.agentDrew && !f.working && f.at !== null;
}

/** Whether the mark under his message reads "No answer yet" at `now` (ms since the epoch). */
export function noAnswerYet(f: NoAnswerFacts, now: number): boolean {
  return noAnswerPossible(f) && now - (f.at as number) >= NO_ANSWER_AFTER_MS;
}

/**
 * THE DECISION, WITH ITS CLOCK. The time is read at most once a minute, and only while the answer could still change
 * from no to yes: nothing ticks for an older turn, a turn the agent answered, a lane at work, or a message that has
 * already waited long enough (it stays so until a fact changes).
 */
export function useNoAnswerYet(f: NoAnswerFacts): boolean {
  const [now, setNow] = useState<number>(() => Date.now());
  const possible = noAnswerPossible(f);
  const waiting = possible && now - (f.at as number) < NO_ANSWER_AFTER_MS;
  useEffect(() => {
    if (!waiting) return undefined;
    /* Read once as the wait starts, so a turn drawn long after it was sent is not a minute behind. */
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), NO_ANSWER_TICK_MS);
    return () => window.clearInterval(timer);
  }, [waiting, f.at]);
  return noAnswerYet(f, now);
}
