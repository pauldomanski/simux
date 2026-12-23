/* WHICH SURFACE A SEAT IS ALLOWED TO DRAW, and which repairs it may offer.
 *
 * The gate, stated as two pure functions so it can be pinned without a DOM, a
 * store or an ssh. Everything structural about the seat lifecycle passes through
 * here. The pane, the dock and the state panel all read the same host verdict.
 *
 * THE LAW THIS FILE IS: the live surface is earned by proof.
 *
 *   LIVE            proven PRESENT, an open link gap on a blind host, or a pressed attach.
 *   PROVING         nothing has answered yet. One ssh round trip.
 *   GONE            a receipt proved the session is not there.
 *   HOST UNREACHED  the host did not answer, which proves nothing at all.
 *
 * TWO SPAWNS EXIST BELOW PRESENT AND BOTH ARE PRESSED. `BRING UP` on a proven-
 * gone lane the estate still has registered, because `online <lane>` is the
 * estate's own documented heal-and-attach path; `ATTACH ANYWAY` on a blind host,
 * the probe of last resort, because one flaky eight-second ssh timeout must not
 * strand a seat mosh could still reach. Neither is ever a side effect of
 * selection: `pressed` is set by a hand and by nothing else, which is why it is
 * an input here rather than something this file could infer.
 *
 * A blind read during an existing link gap keeps the dock mounted so the outbox
 * can hold a message. The two pressed attaches alone cannot open the dock.
 */

import { BLIND_REFRESH_MS, type Presence } from './presence';
import type { LaneOrigin } from '../types/estate';

/** What the middle band draws. LIVE is the only one with a terminal in it. */
export type Stage = 'LIVE' | 'PROVING' | 'GONE' | 'HOST UNREACHED';

/** Every verb a state panel may offer. Each one is a press, and each press is
 *  named on the control that performs it - there are no unnamed acts below
 *  PRESENT. */
export type Verb = 'BRING UP' | 'RECREATE' | 'ATTACH ANYWAY' | 'RE-CHECK' | 'DELETE SEAT';

/** An attach the operator pressed, and which verb pressed it. Runtime only, and
 *  never written to estate.json: it is a fact about a gesture, not about a
 *  seat. */
export interface PressedAttach {
  verb: 'BRING UP' | 'ATTACH ANYWAY';
  at: number;
}

/**
 * The stage this seat draws.
 *
 * UNPROVEN IS ITS OWN STATE AND NOT A SHADE OF GONE. Every launch begins there,
 * it is expected to last one ssh round trip, and painting it as death would make
 * the app's slowest moment its biggest lie.
 *
 * BLIND IS NEVER GONE, in either direction. A host that did not answer may be
 * holding a perfectly live lane; the estate's oldest rule is that silence is not
 * absence, and the two states may not even share a picture.
 */
export function seatStage(o: { presence: Presence | undefined; pressed: boolean; recovering?: boolean }): Stage {
  // A pressed attach can open the terminal even when the box stays closed.
  if (o.pressed || dockMounts(o.presence, o.recovering)) return 'LIVE';
  switch (o.presence) {
    case 'ABSENT': return 'GONE';
    case 'BLIND': return 'HOST UNREACHED';
    default: return 'PROVING';
  }
}

/** Keep a proven lane's box during a blind read while its link is down. */
export function dockMounts(presence: Presence | undefined, recovering = false): boolean {
  return presence === 'PRESENT' || (presence === 'BLIND' && recovering);
}

/** What the panel knows about this seat, in the shapes the decision states the
 *  repairs in. Every field is a RECORDED fact; nothing here may be inferred. */
export interface RepairFacts {
  /** From a POINT probe only. Null when the absence was proven by a listing,
   *  which proves the session gone and says nothing about the registry. Null is
   *  therefore "not recorded" and it must never be read as `false`: refusing a
   *  repair we cannot justify is the whole of "refuse over guess". */
  registered: boolean | null;
  /**
   * WHERE THE LANE CAME FROM, whole, as the seat records it.
   *
   * One value rather than the `owned` boolean and the loose `seatHome` this pair
   * used to be, which are still the two keys estate.json spells, because the two
   * were never independent: a boot home is a fact about a lane DMUX created, and
   * a panel handed one beside `owned: false` was being asked to decide something
   * the estate cannot mean. The union cannot
   * spell that pair, so RECREATE's condition below is a question about one
   * recorded value instead of a rule this file re-derives from two.
   */
  origin: LaneOrigin;
  /**
   * HOST UNREACHED only: when the blind host last answered (presence
   * `lastProven`, absent when it has not answered in this run) and the clock to
   * read it against. Absent altogether when the caller did not say, and then
   * DELETE SEAT stays where it always was. See {@link blindDeleteOffered}.
   */
  blind?: { lastProven?: number; now: number };
}

/**
 * HOW LONG A HOST THAT ANSWERED IN THIS RUN MUST HAVE BEEN SILENT BEFORE ITS
 * BLIND PANEL OFFERS DELETE SEAT: five minutes, presence's own BLIND_REFRESH_MS.
 *
 * That is the ceiling of the blind host's retry ladder (60 s, 120 s, then 300 s
 * apart, `BLIND_RETRY_DELAYS_MS`), the point where presence itself stops asking
 * briskly. By then the cadence has asked the host at least twice more and the
 * estate server watch's not answering window (two minutes and five probe times)
 * has passed. The slow minute on 10 Nov 2026 had answers under a minute apart,
 * so a slow server never reaches it.
 */
export const BLIND_DELETE_AFTER_MS = BLIND_REFRESH_MS;

/**
 * May the HOST UNREACHED panel offer DELETE SEAT?
 *
 * A BLIND HOST PROVES NOTHING, so a recent proof or a short silence keeps the
 * one act with no undo off the panel: an operator reading HOST UNREACHED over a
 * lane that answered a minute ago must not be one press from deleting it (hub
 * press SLOWHQ, 22 Nov 2026, where a busy connection drew this panel over live
 * lanes for 300 s). Kept: a host that has been silent at least
 * {@link BLIND_DELETE_AFTER_MS} since it last answered, and a host that has not
 * answered at all in this run, because a seat typed with a wrong host is never
 * going to answer and must not trap its operator. A silence whose age cannot be
 * read (a stamp ahead of this clock: the wall clock stepped back) authorises no
 * act, as everywhere in lib/presence. The Inspector's REMOVE SEAT runs the same
 * delete and is not held, so nothing is lost while the panel waits.
 */
export function blindDeleteOffered(blind: RepairFacts['blind']): boolean {
  if (!blind || blind.lastProven === undefined) return true;
  const silent = blind.now - blind.lastProven;
  return silent >= BLIND_DELETE_AFTER_MS;
}



export function stageVerbs(stage: Stage, facts: RepairFacts): Verb[] {
  switch (stage) {
    case 'GONE': {
      const repair: Verb[] = facts.registered === true
        ? ['BRING UP']
        : (facts.origin.kind === 'created' && !!facts.origin.seatHome
          && facts.registered === false ? ['RECREATE'] : []);
      return [...repair, 'RE-CHECK', 'DELETE SEAT'];
    }
    case 'HOST UNREACHED':
      return blindDeleteOffered(facts.blind)
        ? ['RE-CHECK', 'ATTACH ANYWAY', 'DELETE SEAT']
        : ['RE-CHECK', 'ATTACH ANYWAY'];
    /* PROVING offers nothing, on purpose. It is one ssh round trip and every
     * verb on this list acts on evidence that has not arrived; a repair pressed
     * against no answer is the guess the receipt law exists to forbid. LIVE
     * offers nothing because the terminal is the surface there. */
    default:
      return [];
  }
}
