/* THE RECEIPT LAW, and the whole of it.
 *
 * A seat is a persistent claim: the operator's configuration asserting that a
 * tmux session of this name should exist on this host. Whether it DOES is a
 * runtime fact this app is only ever allowed to know by receipt, and this file
 * is the one place that reads one. No DOM, no ssh, no store, no clock of its
 * own: everything here is a pure function of an answer and the moment it
 * arrived, so every rule below is pinnable without a network.
 *
 * ONLY AN EXPLICIT RECEIPT IS PROOF OF ABSENCE.
 *
 *   PRESENT is proven by a sighted listing that CONTAINS the name, a point
 *   probe answering JSON `running: true`, a create receipt (tmux printed the
 *   name of a session it had just made), or a live PTY whose classifier is
 *   producing activity readings. The fourth one is the narrowest and
 *   {@link readActivity} states why: it may CONTINUE a proof already on record
 *   and it may never mint one, because bytes on a pane are not a session.
 *
 *   ABSENT is proven by a sighted listing that LACKS the name, or a point probe
 *   answering JSON `running: false`. Nothing else, ever.
 *
 *   BLIND is everything else: a transport that is missing, a connection that
 *   timed out, an empty reply, a body that is not JSON, a refusal, a listing
 *   this app will not parse. Blind is UNKNOWN. It never reaps, it is never
 *   painted dead, and it never shares ABSENT's paint.
 *
 *   UNPROVEN is the absence of any answer at all. Every launch begins here and
 *   it is expected to last one ssh round trip.
 *
 *   NOTHING LEARNED is none of these and changes nothing: a call the app's own
 *   wire gate never started, or a session the server refused on the held
 *   connection. The record stays as it was, whatever it was (see
 *   {@link listingLearnedNothing}; hub press SLOWHQ, 22 Nov 2026).
 *
 * THE LISTING EDGE, which is why the point probe exists at all. `tmux
 * list-sessions` exits non-zero when there is no tmux server, and the core can
 * only read a non-zero exit as `unparseable`. So a REACHABLE host whose tmux
 * server is down can never be proven empty by listing, and reads BLIND, the
 * conservative side. The point probe is the prover of record there, because
 * `lane-lifecycle.py status` answers `running: false` as JSON even when tmux has
 * no server at all. A host without that script (a client box) simply keeps its
 * seats BLIND, which is also the conservative side.
 */

import { canonicalHost, type LaneLifecycle, type StatusLaneResult } from './lanes';
import type { Listing } from './cmux';
import type { AgentStatus, OwnedLaneIdentity } from '../types/estate';
import { wireFaultLine } from './wireFault';

/**
 * DID THIS ANSWER LEARN ANYTHING ABOUT THE HOST AT ALL?
 *
 * The core's wire gate (crates/dmux-pty/src/wire_gate.rs) answers in two fixed
 * openings, read by {@link wireFaultLine} and by nothing else here. "never
 * started" is a call that waited out its place in the app's OWN queue on the
 * held connection and never ran, so nothing reached the host; "server busy" is
 * the host answering that it will take no more sessions on that connection,
 * which proves it is up. Neither says one word about which sessions exist.
 *
 * SO NEITHER IS A RECEIPT, AND NEITHER IS A FAILURE. Hub press SLOWHQ, 22 Nov
 * 2026: every ssh took 15 s, slow calls held every place on the connection, the
 * listing waited out its 8 s for one and came back "never started", and this
 * file read that as blindness. For 300 s the pane said HOST UNREACHED with
 * DELETE SEAT over lanes that were there, while the bar's own slow line said,
 * correctly, that the server was slow. The workspace server watch and the host
 * reach line already read these two openings as "the machine is up, nothing
 * learned"; this is the same rule on the channel that decides the seats.
 *
 * The caller leaves the record exactly as it was: a proven host stays proven
 * with its own `at` and `ms`, so its age goes on counting; a blind host stays
 * blind with its failure count unchanged; a host nobody has heard from stays
 * UNPROVEN. Only the openings count. A cut that names the busy server inside
 * its own words ("timed out after ...") is a call that RAN and missed its
 * deadline, which is evidence, and it keeps its old reading.
 */
export function listingLearnedNothing(listing: Listing): boolean {
  return listing.kind === 'unparseable' && wireFaultLine(listing.detail) !== null;
}

/** The same rule on the point channel: a lane status refused with the gate's
 *  own opening never reached the lane script, so it proves nothing either way.
 *  See {@link listingLearnedNothing}. */
export function laneStatusLearnedNothing(answer: LaneLifecycle<StatusLaneResult>): boolean {
  return answer.kind === 'refused' && wireFaultLine(answer.detail) !== null;
}

/** The four answers. Runtime only: presence is never read from, and never
 *  written to, estate.json, exactly like `Agent.status`. */
export type Presence = 'UNPROVEN' | 'PRESENT' | 'ABSENT' | 'BLIND';

/**
 * Which host a seat's presence is a fact about.
 *
 * The trimmed `project.host`, with blank meaning the workspace server. Blank is a
 * KEY, not a missing one: `lane_host_or` resolves it to the workspace server on the
 * far side, and every project written before a client had a box of its own means
 * exactly that. Presence and attach both resolve through this, because proof on
 * host A followed by a spawn on host B is the lie the whole probe exists to
 * prevent.
 */
export type HostKey = string;

export function hostKey(project: { host?: string }): HostKey {
  return canonicalHost(project.host);
}

/** What one host answered, with WHEN it answered. Held per host and never per
 *  seat: one ssh answers every seat on that host at once, and blindness is a
 *  fact about a host rather than about a seat. */
export type HostPresence =
  | { kind: 'proven'; names: string[]; at: number; ms: number }
  /** `lastProven` is the moment this host last ANSWERED, carried forward across
   *  the blindness so the HOST UNREACHED panel can say how old the silence is.
   *  Absent when the host has never been sighted in this run. It is a record of
   *  a proof that HAPPENED, never a claim about now: a host proven at 10:04 and
   *  blind since proves nothing about 10:09, which is why it is drawn as a
   *  timestamp and never as a presence.
   *
   *  `lastNames` is WHAT that sighting said, carried beside WHEN it said it and
   *  written by the line next to the one that carries the moment, so the two can
   *  never come apart. {@link decide} needs the verdict and not only the moment:
   *  a proof the other channel merely PREDATES is not a proof the other channel
   *  beat, and disqualifying it on age alone erases a verdict both channels
   *  agreed on. Held as the names rather than as one verdict because a single
   *  listing answers every seat on the host and each of them reads a different
   *  answer out of it.
   *
   *  `lastProvenMs` is WHAT THAT SIGHTING COST, written by the line beside the
   *  other two for the reason `ms` rides on every record here: `at` is when
   *  an answer LANDED and `at - ms` is when it LOOKED (see {@link askedAt}).
   *  {@link decide} ranks the proofs still standing by when they looked, so a
   *  retired proof that can only be asked when it ARRIVED is a retired proof the
   *  two halves of that comparison read in different units. Absent wherever
   *  `lastProven` is absent, and absent on a hand written record that measured
   *  nothing, which {@link askedAt} reads as a round trip of zero. */
  | {
    kind: 'blind'; detail: string; at: number; ms: number;
    /** Consecutive failed host reads in this run. Older fixtures without the
     *  field are one failure, which is the only fact their shape proves. */
    failures?: number;
    lastProven?: number; lastProvenMs?: number; lastNames?: readonly string[];
  };

/** Which prover filed a PRESENT point fact. Each word selects its own shape. */
export type PresentBy = 'point probe' | 'create receipt' | 'pty activity';

/**
 * What ONE point channel receipt said about ONE seat. `registered` rides along
 * on an absence because it selects the honest repair, and a repair chosen from
 * anything but a recorded fact is a guess.
 *
 * `ms` is the round trip the answer cost, recorded for the same reason
 * `HostPresence` records one: it is what says when this record's own question
 * went out (see {@link askedAt}). Optional because a create receipt waited on no
 * probe and a hand written fixture measured nothing. It is not always the same
 * question as the one the seat's verdict rests on, and {@link lookedAt} is where
 * that gap is stated.
 *
 * `retires` is the moment of the proof this blindness replaced, `retiresMs` is
 * how far back that proof's evidence reached (`retires - retiresMs` is when it
 * LOOKED) and `retiredVerdict` is WHAT it said, all three carried forward across
 * successive blindnesses exactly as `HostPresence.lastProven` and
 * `lastProvenMs` are. None of them is a claim about now. What they are for is
 * {@link decide}: a proof this channel has already CONTRADICTED may not come
 * back to decide a seat merely because the answer that overruled it went blind.
 * The verdict is needed because a proof that merely predates an agreeing one was
 * never overruled by anything, and the span is needed because "already
 * contradicted" is a question about when the two answers LOOKED (see
 * {@link askedAt}), which a moment on its own cannot be asked.
 *
 * `continues` is THE MOMENT THE PROOF THIS READING STANDS ON LOOKED: the ask
 * moment of whichever receipt was deciding the seat when this one was filed,
 * carried forward while this receipt goes on standing and adopted afresh when a
 * later proof takes over. It is a SECOND number because one could not do both
 * jobs, and here is the whole of what each does. `at` is when the reading
 * landed: it bounds the write rate through {@link readActivity}'s own guard, it
 * breaks the arrival tie in {@link decide}, and with `ms` it is the ask moment
 * `useStore.proveByActivity` ranks this reading at against the record already on
 * file. `continues` is what {@link decide} ranks this receipt by, what
 * {@link pointDue}'s cadence is measured from, AND, whenever `decide` picks this
 * receipt, what {@link provenAt} answers the seat's freshness question at. See
 * {@link readActivity} for why a re-file may not restart either of them.
 *
 * (HISTORICAL, because the split is right and the line between the two moved.
 * This said `at` "is what freshness is measured from", which was true while
 * {@link provenAt} answered a re-file's own arrival. Round 5's `provenAt` fix
 * moved that question onto `continues`, so a re-file now hands the same
 * freshness answer back until a later proof takes over. The one reader left
 * measuring a re-file's own `at` against {@link PRESENCE_TTL_MS} was
 * `SeatPanel`'s selection gate, which the same round ruled DEFECTIVE and queued;
 * loop 3 landed the shape {@link proofFresh} names, on 2026-08-17, so no reader
 * measures a re-file's own arrival any more.)
 *
 * `continues` exists only on a PRESENT filed by `pty activity`. The provenance
 * union enforces that, so every cadence and ranking reader narrows on `by`
 * before using the carried proof clock.
 *
 * `by` NAMES THE PROVER, and it is required rather than optional. Three
 * different things can put a PRESENT fact on this channel and they are not
 * equally strong: a point probe asked the host, a create receipt watched tmux
 * print the name, and a classifier reading watched an attach that a proof had
 * already earned. The first question asked of a seat that read PRESENT when it
 * should not have is WHICH answer said so.
 *
 * Readers narrow on `by` to reach the fields that prover is allowed to carry.
 * The word itself does not rank a proof and nothing on the screen draws it.
 * WHAT RANKS AN ACTIVITY RECORD IS `continues`: narrowing proves that the clock
 * exists, while the number still decides.
 *
 * (HISTORICAL, because the reasoning is what went wrong rather than the field.
 * Between the field's first shape and this one, this paragraph said one rule DID
 * read it: loop 2's
 * first guard in `useStore.probeSeat` exempted a record filed by `pty activity`
 * from the slot's ordering test, which made the word load-bearing. That guard
 * was measured throwing away the rank of the proof the exempted receipt was
 * carrying, and it was replaced by one that ranks the record at `continues`
 * instead, which reads the number and not the name. The render half of this
 * paragraph was never overturned and is still queued.)
 */
export type PointFact =
  | {
    kind: 'present'; by: 'point probe'; at: number; ms?: number;
    /**
     * WHICH SESSION the host said was running: `#{session_created}`, the moment
     * tmux made it, `#{session_id}`, tmux's own handle for it, and `#{pid}`, the
     * tmux server that issued both.
     *
     * ALL THREE, because the stamp is a unix SECOND and two sessions of one name
     * can share it, and because a session id is unique only for the life of one
     * server. Both were measured on this estate 2026-08-17 (the shared second in
     * round 3, the same-second server restart reissuing `$0` in round 4) and it
     * is why `lanes.destroyClaim` compares an identity rather than a number.
     *
     * Only the POINT PROBE can carry these, because only the `status` verb asks
     * tmux about one named session; a host listing proves a session exists
     * without saying which session it is, and the create receipt files its
     * identity on the seat rather than here. So an absent identity on a present
     * fact is ordinary and means "nothing has looked at the instance", never "it
     * matches".
     *
     * NOTHING ABOUT PRESENCE READS THEM. They are evidence for
     * `lanes.destroyClaim`, which asks whether the lane running under this name
     * is still the one DMUX created; a presence derivation that branched on any
     * of them would be deciding whether a session EXISTS from a fact about WHICH
     * one it is.
     */
    identity?: OwnedLaneIdentity;
  }
  | { kind: 'present'; by: 'create receipt'; at: number; ms?: number }
  | { kind: 'present'; by: 'pty activity'; at: number; ms?: number; continues: number }
  | { kind: 'absent'; registered: boolean | null; declared: boolean; at: number; ms?: number }
  | {
    kind: 'blind'; detail: string; at: number; ms?: number;
    retires?: number; retiresMs?: number; retiredVerdict?: 'PRESENT' | 'ABSENT';
  };

/**
 * WHEN AN ANSWER WENT OUT, which is the only honest lower bound on when it
 * looked at the host.
 *
 * `at` is the moment the answer landed here and `ms` the round trip it cost, so
 * `at - ms` is the moment the question left. The host was looked at somewhere
 * inside that window and never before it. A record with no round trip on it
 * answers its own `at`, which is the same thing when nothing was waited on.
 *
 * A SIGHTING IS A WINDOW AND NOT A MOMENT, and every rule downstream is written
 * against that sentence. `[at - ms, at]` is the whole of what an ssh answer
 * knows: the far side looked once, somewhere inside it, and nothing here can say
 * where. This function answers the SENT edge because it is the only edge that is
 * a bound in the safe direction; the LANDED edge is what a person reads and what
 * ties are broken on.
 *
 * SO TWO SIGHTINGS ARE ONLY ORDERED WHEN THEIR WINDOWS DO NOT OVERLAP, and where
 * they do, this key is a NAMED BIAS rather than an ordering: the question that
 * left last wins. What that costs is real and is L3-1 in the night baton. Probe
 * B leaves at 500, looks at 600 and lands at 700 holding the lane; the lane dies
 * at 800; probe A left at 0, looked at 900, saw nothing and lands at 1_000. A is
 * the later SIGHTING and it is discarded, because its question left first.
 *
 * THE BIAS IS DELIBERATE AND THE ALTERNATIVE IS WORSE, which is the whole of why
 * it stands. Ranking on arrival takes A here and also takes every eight second
 * timeout that lands on top of a one second answer, which is the defect measured
 * on this estate and the one {@link observedLater} was written to close: a
 * listing taken before a lane died overwriting the one that watched it go. The
 * only key that would order A and B honestly is one the far side stamps, on its
 * own clock, inside the same command - a change to the Rust listing command
 * and its response shape, this file's Listing types and the reading rule (the
 * lifecycle script is the POINT probe's path and is untouched by the listing
 * case). Recorded as the open answer in SEAT-LIFECYCLE 16 rather than guessed
 * at here.
 */
export function askedAt(record: { at: number; ms?: number }): number {
  return record.at - (record.ms ?? 0);
}

/**
 * HOW FAR BACK ONE POINT FACT'S EVIDENCE REACHES, which is not always how far
 * back its own question went.
 *
 * For a probe, a create receipt and an absence it is {@link askedAt}: the record
 * asked the host itself, so the moment its question left is the moment its
 * evidence looked. For the fourth receipt it is `continues`, because that record
 * asked the CLASSIFIER and not a host: its round trip is a local core call of a
 * few milliseconds, and what it knows about the session is only ever as old as
 * the proof it is continuing. Ranking it by its own question would let a re-file
 * mint an ask moment no host ever gave it - see {@link readActivity}, which
 * states what that cost when it was measured.
 *
 * {@link observedLater} deliberately does NOT ask this itself. It is handed two
 * stamps and ranks them, and WHICH stamps it is handed is the caller's question,
 * because only the caller knows which QUESTION each record asked.
 *
 * AND THE TWO CALLERS ON THIS CHANNEL HAND IT DIFFERENT STAMPS, on purpose,
 * which is the whole of the slot rule and is stated here because the function's
 * own doc cannot see it. `useStore.proveByActivity` hands both records as they
 * stand, so each is ranked by its own round trip: a classifier reading taken now
 * IS the later observation of the pane, which is the right reading of one pane
 * reading against another.
 * `useStore.probeSeat` hands the standing record's `continues` instead, because
 * an ssh answer is about the SESSION and a re-file knows about the session only
 * as far back as the proof it continues. Ranking the re-file at its own
 * classifier call there let it veto an answer that looked later, and skipping
 * the ordering test there threw the carried proof's rank away with it; both were
 * measured, and {@link readActivity} and `useStore.probeSeat` state what each
 * cost. {@link decide} ranks the live point channel at this number too, so the
 * slot and the cross-channel ranking measure a re-file from one moment.
 */
function lookedAt(fact: PointFact): number {
  return fact.kind === 'present' && fact.by === 'pty activity'
    ? fact.continues
    : askedAt(fact);
}

/**
 * May this answer overwrite the one already on record for the same channel?
 *
 * A CHANNEL HOLDS THE ANSWER WHOSE EVIDENCE LOOKED LATEST, and which of two
 * stamps looked later is decided by when each question went out, never by which
 * reply came back first. Probes of one host overlap constantly here - the launch
 * sweep, the focus sweep, the cadence and a pressed RE-CHECK all reach for the same
 * listing - and ssh offers no ordering whatsoever: an eight second timeout that
 * started at 10:00:00 lands well AFTER a one second answer that started at
 * 10:00:05.
 *
 * Writing that late arrival down is how a listing taken before a lane died
 * overwrites the one that watched it go, which flips the seat back to PRESENT,
 * mounts the composer over a dead lane and spends a pressed arm on a receipt
 * that saw nothing of the kind. It is also how a slow timeout paints HOST
 * UNREACHED over a host that answered perfectly well two seconds ago. Both are
 * the same defect: an OLDER observation overwriting a NEWER one.
 *
 * Equal ask times pass, and the last write wins them. Two probes that went out
 * together share a lower bound and nothing else, so the only thing left to rank
 * them by is the upper bound - the moment each answer LANDED - and the later
 * arrival owns the later one. That is the same direction the rule points
 * everywhere else, not a coin toss. The sweep no longer manufactures these
 * anyway: `useStore.sweepPresence` refuses to start a second probe of a host it
 * already has one out for, which is where a window restore used to make two.
 *
 * AND A BLINDNESS THAT WENT OUT LATER STILL OVERWRITES AN EARLIER PROOF, which
 * looks like the file header being broken and is not. "Blind never outranks a
 * proof" is a rule about {@link decide}, where two CHANNELS are ranked against
 * each other. Inside one channel there is one slot and it holds whichever answer
 * looked latest, so a probe started at 10:00:02 that fails fast retires the proof
 * a probe started at 10:00:01 brings back a moment later. The seat reads BLIND,
 * which is the conservative side, and the retired verdict travels with the
 * blindness so the other channel is not disqualified for agreeing with it.
 *
 * AND A RANK BEYOND THIS ANSWER'S OWN REACH IS A STEPPED CLOCK, NOT AN OLDER
 * ANSWER, which is the second clause and the only thing that keeps this rule
 * from silencing its own channel. The record on file was written BEFORE this
 * answer landed, so on a clock that only moves forwards its ask moment cannot be
 * later than this answer's ARRIVAL: every lawful refusal happens inside the
 * flight this answer just paid for, and `ms` is that flight measured. A standing
 * rank later than `next.at` is therefore not an observation this answer came
 * second to. It is a wall clock that moved backwards between the two, and a
 * clock that moved may not take a channel out of service.
 *
 * MEASURED, ON HEAD, and it needs no clamp and no ssh in the air. An ordinary
 * probe leaves at 59_900 and lands at 60_000, a real 100ms round trip. NTP steps
 * the wall clock back one minute - this is a desktop app that sweeps on `focus`,
 * which is exactly when a slept Mac wakes and is corrected - and two further
 * REAL probes, each costing a real 100ms and each explicitly listing an EMPTY
 * tmux, carry ask moments a minute below the standing record. Ranked on ask
 * times alone BOTH are discarded, the channel holds a listing that is a minute
 * out of date, and {@link proofFresh} reads its stamp as fresh because
 * `now - at` is negative: the seat draws PRESENT over a dead lane and a pressed
 * RE-CHECK spends no ssh at all, for the length of the step. Pinned in
 * `tests/presenceProbe.test.ts` and `tests/seatStage.test.ts`.
 *
 * THE OTHER TWO ANSWERS LOST, and they are recorded in SEAT-LIFECYCLE 16. A
 * monotonic clock for the ordering keys is the textbook cure and it is a second
 * clock on every record and in every fixture, for a defect this clause closes
 * with the numbers already on the record. A constant ceiling (the longest flight
 * ssh can produce) needs a number nobody can defend and still freezes the
 * channel for every step smaller than it. `ms` is the exact ceiling, per answer,
 * measured.
 *
 * (HISTORICAL, and the reasoning is the part worth keeping. Both sentences above
 * said LATEST OBSERVATION, full stop, and that was true of every record this file
 * held when they were written: each one asked a host, so the moment its question
 * went out WAS the moment it observed. Loop 2's pane re-file is the record that
 * separates the two - it observes the PANE now and knows about the SESSION only
 * as far back as the proof it continues - so `useStore.probeSeat` hands this
 * function that record's `continues` in place of its own ASK moment (`at - ms`,
 * which on a re-file is the classifier call), and the channel
 * gives up a later observation of the pane to keep an honest observation of the
 * session. See {@link lookedAt}, which carries that rule and names both callers.
 * THIS FUNCTION IS STILL HANDED TWO STAMPS and still has no way to ask what
 * either one looked at; what the clause above added is a bound on what a
 * comparison of two stamps can honestly mean.)
 */
export function observedLater(
  next: { at: number; ms?: number },
  previous?: { at: number; ms?: number },
): boolean {
  if (previous === undefined) return true;
  if (askedAt(next) >= askedAt(previous)) return true;
  return askedAt(previous) > next.at;
}

/**
 * Read a host listing under the receipt law.
 *
 * `workspaces` is the ONLY variant that proves anything, and it proves both
 * directions at once: every name in it is present and every seat on that host
 * whose name is not in it is absent. Zero sessions is a real answer: a host
 * with an empty tmux is a host that answered, which is why the emptiness has to
 * come from tmux and never from a failure swallowed into an empty list.
 */
export function readListing(
  listing: Listing,
  at: number,
  ms: number,
  /** What this host last answered, so a blindness can carry forward WHEN it was
   *  last sighted. Optional: a caller with no record hands over nothing and the
   *  blind answer simply has no last-proven moment, which is the honest reading
   *  of a host that has never answered in this run. */
  previous?: HostPresence,
): HostPresence {
  /* The moment this host was last SIGHTED, carried across a blindness. Read off
   * the previous answer rather than kept in a second map, so it cannot disagree
   * with the record it is a fact about. */
  const lastProven = previous?.kind === 'proven' ? previous.at : previous?.lastProven;
  /* AND WHAT IT COST, on the line beside the one that carries WHEN it landed, so
   * a retired proof can be asked when it LOOKED. {@link decide} compares it
   * against live proofs that all say how far back they reach; a retired one that
   * could not would be compared in different units. On this channel the two are
   * the same number, because a listing has no way to look at a host other than
   * by asking it. */
  const lastProvenMs = previous?.kind === 'proven' ? previous.ms : previous?.lastProvenMs;
  /* AND WHAT IT SAID, written by the line beside the one that carries WHEN, so a
   * record can never hold a moment whose verdict this file has forgotten.
   * {@link decide} reads the seat's own answer out of these names. */
  const lastNames = previous?.kind === 'proven' ? previous.names : previous?.lastNames;
  const failures = previous?.kind === 'blind' ? (previous.failures ?? 1) + 1 : 1;
  const blind = (detail: string): HostPresence => ({
    kind: 'blind',
    detail,
    at,
    ms,
    failures,
    // Spread rather than assigned, so an absent sighting leaves no key at all
    // rather than a key holding `undefined`.
    ...(lastProven === undefined ? {} : { lastProven }),
    ...(lastProvenMs === undefined ? {} : { lastProvenMs }),
    ...(lastNames === undefined ? {} : { lastNames }),
  });
  switch (listing.kind) {
    case 'workspaces':
      return { kind: 'proven', names: [...listing.names], at, ms };
    case 'unparseable':
      return blind(listing.detail);
    case 'transportMissing':
      return blind('ssh is not on this Mac, so no host can be reached');
    default: {
      /* An unknown tag is a core this build does not understand, and the safe
       * reading of "I do not understand the answer" is that there was no answer.
       * Never the other way: a variant added later must not default to proving
       * a seat gone. */
      const unknown: never = listing;
      return blind(`unreadable listing ${JSON.stringify(unknown)}`);
    }
  }
}

/**
 * Read one point probe under the same law.
 *
 * `lifecycle()` in the core already separates a JSON answer from a transport
 * failure, so `refused` and `transportMissing` are transport and read BLIND
 * without inspection. Inside a `done`, `running` must be a real boolean: a body
 * that reached us without one is a script this build does not understand, and
 * the safe reading of that is again blindness.
 *
 * A REFUSAL IS NOT A RECEIPT. The core refuses to point-probe a workspace name
 * it will not put in a remote command (possible on an adopted seat, because tmux
 * is more permissive than the guard). That arrives here as `refused` and reads
 * BLIND, which leaves such a seat on listing-based presence, the behaviour the
 * decision names, rather than a relaxed guard.
 */
export function readLaneStatus(
  answer: LaneLifecycle<StatusLaneResult>,
  at: number,
  /** The round trip this answer cost, so the record says when it LOOKED and not
   *  only when it landed. See {@link askedAt} and {@link observedLater}. */
  ms?: number,
  /** What this seat's point channel last said, so a blindness can carry the
   *  moment of the proof it retires. Optional: a caller with no record hands
   *  over nothing, which is the honest reading of a channel that has never
   *  answered about this seat. */
  previous?: PointFact,
): PointFact {
  const stamp = ms === undefined ? { at } : { at, ms };
  /* The moment this channel last PROVED anything, carried across a blindness
   * the way `readListing` carries a sighting. Read off the previous fact rather
   * than kept in a second map, so it cannot disagree with the record it is a
   * fact about. */
  const retired = previous === undefined || previous.kind === 'blind'
    ? previous?.retires
    : previous.at;
  /* AND HOW FAR BACK IT REACHED, for the reason `readListing` carries
   * `lastProvenMs`: the question {@link decide} asks of a retired proof is when
   * it LOOKED, and a moment with no span beside it can only answer when it
   * landed. Written as `at - lookedAt` rather than as the round trip, because
   * those differ on the fourth receipt: a pane re-file's own round trip is the
   * classifier's few milliseconds, and carrying that forward would retire the
   * re-file moment in place of the moment of the proof the re-file stands on.
   * A span of zero is left off the record entirely, because a record that
   * measured nothing says nothing and {@link askedAt} reads a missing span as
   * zero anyway. */
  const retiredSpan = previous === undefined || previous.kind === 'blind'
    ? previous?.retiresMs
    : previous.at - lookedAt(previous);
  const retiresMs = retiredSpan === 0 ? undefined : retiredSpan;
  /* AND WHAT IT SAID, for the reason `readListing` carries the names: a moment
   * with no verdict on it cannot tell {@link decide} whether the other channel's
   * older proof was CONTRADICTED or merely predated. */
  const retiredVerdict = previous === undefined
    ? undefined
    : previous.kind === 'blind'
      ? previous.retiredVerdict
      : (previous.kind === 'present' ? 'PRESENT' as const : 'ABSENT' as const);
  const blind = (detail: string): PointFact => ({
    kind: 'blind',
    detail,
    ...stamp,
    ...(retired === undefined ? {} : { retires: retired }),
    ...(retiresMs === undefined ? {} : { retiresMs }),
    ...(retiredVerdict === undefined ? {} : { retiredVerdict }),
  });
  if (answer.kind === 'transportMissing') {
    return blind('ssh is not on this Mac, so no host can be reached');
  }
  if (answer.kind === 'refused') {
    return blind(answer.detail);
  }
  const { running, registry, declared, created, instance, server } = answer.result;
  if (running === true) {
    /* THE INSTANCE IDENTITY RIDES ALONG, and it changes nothing about presence.
     * `created`, `instance` and `server` say WHICH session answered, which is
     * what `lanes.destroyClaim` needs and what no listing can supply. The whole
     * triple is carried or none is: an older script sending fewer has not
     * supplied an identity this build can compare. */
    const identity = typeof created === 'number' && Number.isFinite(created)
      && typeof instance === 'string' && instance !== ''
      && typeof server === 'string' && server !== ''
      ? { created, instance, server }
      : undefined;
    return {
      kind: 'present',
      by: 'point probe',
      ...stamp,
      ...(identity === undefined ? {} : { identity }),
    };
  }
  if (running === false) {
    const registered = registry === 'registered'
      ? true
      : (registry === 'unregistered' ? false : null);
    return { kind: 'absent', registered, declared: declared === true, ...stamp };
  }
  return blind('the lane host answered without saying whether it is running');
}

/**
 * THE FOURTH RECEIPT: read one seat's classifier reading, or file nothing.
 *
 * 4.1 lists a live PTY whose classifier is producing activity readings as a
 * prover of PRESENT, and nothing filed one. The seat it is FOR is a seat
 * mid-session: its attach is up, the operator is typing into it, and one host
 * listing times out. Nothing else re-proves that seat for a whole cadence
 * interval, so the rail withdraws it to HOST UNREACHED and the composer goes
 * with it, while the very terminal the operator is looking at goes on printing.
 *
 * WHICH READINGS ARE A RECEIPT. `working` and `waiting` only. The classifier
 * derives them in Rust from a PTY that has a session AND a live child
 * (`dmux_pty::classify` returns `offline` or `blocked` before it looks at
 * anything else), so both mean a live attach that is drawing. `idle` is the
 * classifier's own words for "alive but unreadable" - it is the reading that
 * says nothing was read - and filing a receipt off it would be filing off
 * silence, which is the one thing this file never does.
 *
 * AND IT MAY ONLY CONTINUE A PROOF, NEVER MINT ONE, which is the whole of why
 * this is safe. A pane's PTY is `mosh <host> -- bash -lc '<launch>'`, and the
 * default launch line is `online <workspace>`, which HEALS before it attaches.
 * So a live PTY producing bytes is not a session: press BRING UP on a seat
 * proven gone and the same `working` reading arrives while there is no session
 * at all. Minting a receipt there is never-must 6 (never promote on bytes)
 * reached through the classifier, and it would spend the operator's arm on a
 * lane that never came up. It would also flap: a spawn that fell through to a
 * bare shell on the far side keeps producing readings forever, and a receipt
 * that could mint would fight every listing that proved the lane gone.
 *
 * AND THE RANKING SAYS IT TOO, not only the guard above. {@link decide} ranks
 * this receipt at `continues`, the moment the proof it stands on LOOKED, so a
 * re-file mints no ask time of its own and can never outrank an answer that
 * looked later than the proof it is continuing. The first shape of this receipt
 * was ranked at its own round trip, which is the classifier IPC call and a few
 * milliseconds old whatever the seat has been through, and it was measured
 * doing exactly what the paragraph above forbids: a listing that went out at
 * 14s and landed at 16s WITHOUT the name lost to a re-file at 15s, so a lane a
 * receipt had proven gone read PRESENT, and every re-file after it renewed the
 * win.
 *
 * What the reading DOES prove is that the attach a PRESENT receipt already
 * earned is still alive: `tmux attach-session` exits the moment its session is
 * killed, so a live attach on a seat that was proven present is that same proof,
 * still true, with a newer moment on it. So the seat's evidence has to read
 * PRESENT at the moment the reading lands, and once a receipt has proven the
 * lane gone this channel goes quiet for that seat rather than arguing with it.
 *
 * AND THE PREMISE UNDER THAT SENTENCE IS NOT GUARANTEED, which is stated here
 * because the paragraph above would otherwise read as if it were. "The attach is
 * still alive" takes the pane's PTY to be AN ATTACH TO THIS SEAT'S SESSION, and
 * nothing enforces it: `Agent.launch` is free text, so the pane may be running a
 * bare shell, an editor, a lane on another host, or a launch line that fell
 * through to a login prompt, and every one of those classifies `working` while
 * proving nothing about the session.
 *
 * ON A SIGHTED HOST WHAT ENDS IT IS THE NEXT LISTING, and ending it is a
 * different thing from outranking it. Every listing that goes out after the
 * proof this receipt stands on outranks the receipt, because the receipt is
 * ranked at that proof's ask moment and never at the re-file; and a listing that
 * comes back WITHOUT the name does more than outrank it, it silences the
 * channel, because `seatPresence` is then ABSENT and the PRESENT guard at the
 * top of this function files nothing more. So the exposure on a sighted host is bounded by
 * one sighted interval. (HISTORICAL, because the reasoning is the part worth
 * keeping: this said the listing "outranks this receipt whatever it says", which
 * was false while the receipt was ranked at its own classifier round trip. A
 * receipt filed inside the in-flight window of the very listing that proved the
 * lane gone had the fresher ask time and won, and the false PRESENT then held
 * for a full sighted interval. Ranking the receipt at `continues` is what makes
 * the sentence above true rather than hopeful.)
 *
 * ON A HOST THAT HAS GONE BLIND IT IS THE WHOLE HAZARD: a seat proven PRESENT
 * once, whose launch line never attached to anything, would go on re-filing this
 * receipt forever and draw a live composer with no ssh asked, and there is no
 * next listing to end it. What bounds it is {@link pointDue}, and that is why
 * the moment the standing proof LOOKED is carried forward here on `continues`
 * rather than restarted by each re-file: the cadence point-probes such a seat
 * once per blind interval, and the first answer that proves the lane gone
 * silences this channel FOR AS LONG AS THE HOST STAYS BLIND.
 *
 * THAT PREMISE IS THE WHOLE OF IT AND IS NAMED RATHER THAN LEFT IMPLIED. Nothing
 * here is permanent, because nothing here is a fact about the seat: it is a fact
 * about a host that is not answering. The instant a listing comes back naming
 * the lane, `seatPresence` reads PRESENT off that listing and this function files
 * again on the next reading, ranked at the new listing's ask moment. Measured on
 * this module: blind host and an ABSENT point fact file nothing; the host answers
 * at T+30000 still holding the lane and the next reading files
 * `{by: 'pty activity', continues: T+29800}`. So the sentence above is bounded by
 * the blindness and is not the last word about the seat.
 *
 * AND THAT TAKES TWO RULES, WHICH IS WHY THE SECOND IS NAMED HERE RATHER THAN
 * ASSUMED. Carrying `continues` is what makes the probe GO OUT. What makes its
 * answer STICK is that `useStore.probeSeat` ranks the record it is replacing at
 * `continues` too, rather than at the record's own round trip: this receipt's is
 * the classifier's few milliseconds and the probe's is the whole ssh flight, so
 * ranking each by its own discarded the probe's answer whenever that flight
 * spanned one re-file. Measured before that guard: a probe out at T+299880
 * answered `running: false` at T+302000 and lost to a re-file that landed at
 * T+299996, so the seat read PRESENT for another whole cadence tick and a
 * refusal could not reach BLIND either. With both rules the first answer really
 * is the last word WHILE THE HOST IS BLIND: an ABSENT verdict fails the PRESENT
 * guard at the top of this function, so nothing more is filed here, and
 * {@link pointDue} asks for a PRESENT point fact, so nothing more is asked
 * there. Both of those read the seat's evidence AS IT STANDS, which is why a
 * host that comes back ends the silence and neither of them has to.
 *
 * NOT ON EVERY POLL. The classifier is asked every 1.2 seconds and nothing here
 * needs an answer that often: between writes this record says the same thing,
 * and the moment it stands on moves only when a LATER proof takes over. So
 * re-filing on every reading would rebuild the point map around twenty five
 * times per TTL for a fact that has not changed - and every surface that draws
 * presence subscribes to that map, so the rail, the inspector and the dock would
 * all recompute on a timer. See {@link ACTIVITY_REFRESH_MS} for what the
 * interval actually bounds.
 *
 * (HISTORICAL: this said the record "only has to be FRESH", which was the
 * premise that a re-file renewed the seat's proof. Round 5's {@link provenAt}
 * fix deleted it: a re-file answers `continues`, so it renews nothing. The map
 * churn half of the sentence was never overturned and is kept above.)
 *
 * ONE READING NOW REACHES THIS FUNCTION FROM A SECOND PLACE, and the law does
 * not move for it. Since 2026-08-24 a lane's WAITING MARKER can raise a seat to
 * `waiting` in `lib/status` (a permission or question chooser the lane host
 * reported, with no pane attached to that seat), so a `waiting` arriving here
 * may now stand on a fact from another machine rather than on this app's own
 * classifier. What that changes is nothing: the guard one line below still
 * refuses to file for any seat `seatPresence` does not already read PRESENT,
 * so a marker may CONTINUE a presence proof under the refresh guard and may
 * NEVER mint one. The receipt law at the top of this file is why: bytes on a
 * pane are not a session, and a claim about a pane on a host that has gone
 * BLIND is not a session either. A BLIND host may neither flash nor be
 * reported quiet.
 */
export function readActivity(
  o: SeatEvidence,
  status: AgentStatus,
  at: number,
  /** What the CLASSIFIER call cost, and not what any host cost: this record's
   *  own question went to the local core.
   *
   *  WHO RANKS THIS RECORD ON IT, named rather than left general, because the two
   *  callers of {@link observedLater} on this channel do not agree and both are
   *  right. `useStore.proveByActivity` ranks the record it is about to write on
   *  this number, because a reading taken now IS the later observation of the
   *  pane, and it hands the record already on file over as it stands, so each is
   *  ranked by its own question. `probeSeat` ranks this same record at
   *  `continues` when it is the one ALREADY on file, because an ssh answer is
   *  about the SESSION. The seat's verdict is ranked on `continues` too.
   *  {@link lookedAt} carries the whole rule. */
  ms: number,
  every = ACTIVITY_REFRESH_MS,
): PointFact | null {
  if (status !== 'working' && status !== 'waiting') return null;
  if (seatPresence(o) !== 'PRESENT') return null;
  // Only a PRESENT record holds the refresh off: an absence or a blindness on
  // this channel is not a proof going stale, and under a PRESENT verdict it is
  // one the other channel has already beaten.
  const proof = o.point?.kind === 'present' ? o.point : undefined;
  if (proof && at - proof.at < every) return null;
  /* WHEN THE PROOF THIS READING STANDS ON LOOKED, which is the number
   * {@link decide} ranks this receipt at, the number {@link pointDue}'s cadence
   * is measured from, and the number {@link provenAt} answers this seat's
   * freshness question with. Read off whichever proof is standing right now:
   * `standing` is what `decide` just ranked highest, and it is never null here
   * because `seatPresence` answered PRESENT one line above, which is why the
   * `at` fallback is unreachable and is there for the type.
   *
   * A RE-FILE CANNOT MOVE IT, and that is the coupling this whole field exists
   * for rather than a second rule to remember. When this receipt is the standing
   * proof, `decide` ranks it at exactly this number, so reading the standing
   * proof's ask moment hands the same number back, re-file after re-file, and
   * both clocks measured from it keep running: `pointDue`'s cadence and
   * {@link provenAt}'s freshness answer. A clock read off `at` restarted twenty
   * times per blind interval and never came due, on precisely the seat
   * `pointDue` exists for.
   *
   * WHAT `at` MOVES INSTEAD, said here because a number that changes every
   * re-file and decides no clock reads like a spare one. It is the write rate
   * guard just above (`at - proof.at < every`), the arrival tie-break in
   * `decide` when two answers share an ask moment, and, with `ms`, the stamp
   * `useStore.proveByActivity` ranks this reading at against the record already
   * on file.
   *
   * (HISTORICAL: this paragraph ended "and `pointDue`'s clock keeps running
   * while `at` keeps the proof fresh". Round 5's {@link provenAt} fix overturned
   * the second half - the seat's freshness question is answered at `continues`
   * too now, so a re-file renews no proof - and the first half is what survived.)
   *
   * A LATER PROOF DOES MOVE IT, and should: a listing that re-proved this seat
   * while the pane went on drawing is the proof the reading now continues, so
   * the cadence measures from that answer rather than from an older one the
   * record happens to be carrying. */
  const standing = decide(o);
  const continues = standing === null ? at : askedAt(standing);
  return { kind: 'present', by: 'pty activity', at, ms, continues };
}

/**
 * What this seat's presence IS, derived at read time from the receipts on
 * record. Never stored per seat: a stored per-seat verdict is a copy of a fact
 * that can go stale on its own, and the whole point of this axis is that it
 * cannot.
 *
 * WHICH RECEIPT WINS WHEN THERE ARE TWO. The later one, by the moment it
 * OBSERVED, and only among receipts that PROVE something. A blind answer never
 * outranks a proof, in either direction: a host listing that went blind at
 * 10:05 does not erase a point probe that proved the session gone at 10:04, and
 * a point probe that could not be built does not erase a sighted listing. That
 * is the dead-listing edge working in both directions: a host whose tmux server
 * is down reads BLIND by listing and ABSENT by point probe, and the point probe
 * is the prover of record.
 *
 * AND A BLINDNESS RETIRES ITS OWN CHANNEL'S PROOF WITHOUT PROMOTING THE OTHER
 * CHANNEL'S OLDER ONE. Each channel holds one answer, so a host that goes blind
 * stops proving anything and a point probe that is refused stops proving
 * anything: that much is the ruled reading of a sighting that is over. What a
 * blindness may not do is hand the verdict back to a proof the retired one had
 * already beaten - see {@link decide}, where the retired proof carried on each
 * blindness (`HostPresence.lastProven` with `lastProvenMs` and `lastNames`,
 * `PointFact.retires` with `retiresMs` and `retiredVerdict`) does that work. It
 * is carried as a moment, a span and a verdict because all three are needed:
 * WHEN it looked, so it can be compared with the proofs still standing in their
 * own units, and WHAT it said, so a proof that merely agreed is not thrown away
 * with it.
 *
 * BLIND ONLY WHEN NOTHING PROVES ANYTHING, and UNPROVEN only when nothing has
 * answered at all. There is no path from here to ABSENT that does not pass
 * through one of the two receipts.
 */
export interface SeatEvidence {
  host?: HostPresence;
  point?: PointFact;
  workspace: string;
}

/** A receipt that proves something, with everything needed to rank it: what it
 *  said, when it landed, and how far back its evidence reaches - which is the
 *  only thing that says when it LOOKED. See {@link askedAt} for the arithmetic
 *  and {@link lookedAt} for why the span is not always the round trip: on a
 *  probe or a listing it is what the answer cost, and on a pane re-file it is
 *  the distance back to the proof that reading continues, because a re-file
 *  asked no host at all.
 *
 *  `from` names WHICH CHANNEL the winner came down, and it is here because
 *  {@link provenAt} has to ask that question and no arithmetic on the other
 *  three fields answers it. Two answers can land in the same millisecond, so an
 *  `at` matching the point record does not mean the point record won: a listing
 *  that went out 10ms before and landed in the same millisecond as a re-file
 *  beats that re-file on ask times whenever the proof it continues is older,
 *  and a `provenAt` keyed on `at` alone handed back the re-file's carried moment
 *  for a host that had just answered. Pinned in `tests/presence.test.ts`. This
 *  field is read by {@link provenAt} and by nothing else. */
type Proof = { verdict: 'PRESENT' | 'ABSENT'; at: number; ms?: number; from: 'listing' | 'point' };

/** The receipt that decides this seat, and the moment it arrived. Null when
 *  nothing proves anything, which is BLIND or UNPROVEN and never a verdict. One
 *  copy of the ranking, because {@link seatPresence} and {@link provenAt} are the
 *  same question asked for the word and for the clock, and two copies of a
 *  ranking is how a verdict and its timestamp come to disagree. */
function decide(o: SeatEvidence): Proof | null {
  const listing: Proof | null = o.host?.kind === 'proven'
    ? {
      verdict: o.host.names.includes(o.workspace) ? 'PRESENT' : 'ABSENT',
      at: o.host.at,
      ms: o.host.ms,
      from: 'listing',
    }
    : null;
  const point: Proof | null = o.point && o.point.kind !== 'blind'
    ? {
      verdict: o.point.kind === 'present' ? 'PRESENT' : 'ABSENT',
      at: o.point.at,
      // {@link lookedAt} and not the record's own round trip, so a pane re-file
      // is ranked at the proof it continues. Filing the round trip here ranked
      // it at the classifier call, which is a few milliseconds old whatever the
      // seat has been through: see {@link readActivity} for the listing that
      // proved a lane gone and lost to a re-file that asked nobody.
      ms: o.point.at - lookedAt(o.point),
      from: 'point',
    }
    : null;

  /* A PROOF THAT HAS ALREADY BEEN BEATEN MAY NOT COME BACK, and this is the
   * half of "blind never outranks a proof" that ranking alone cannot state.
   *
   * Each channel holds ONE answer, so a blindness retires its own channel's
   * proof: that is the ruled reading of a host sighted at 10:04 and silent
   * since, which proves nothing about 10:09. What must not follow is the other
   * channel's OLDER proof stepping into the gap. A seat proven gone by a point
   * probe at 10:04, on a host whose listing last saw the lane at 10:03, would
   * derive PRESENT the moment one point probe was refused - a transport failure
   * turning a proven-gone lane into a live surface with a composer on it, off a
   * receipt the refused probe had already superseded. That is a blindness
   * CREATING a claim, which is the one thing blindness may never do.
   *
   * So a blindness carries the proof it retired - the moment AND the verdict -
   * and an older proof from the other channel is disqualified only when it
   * DISAGREES with that retired one. Blindness can still take a claim away. It
   * can never hand a different one back.
   *
   * THE VERDICT IS HALF THE RULE AND LEAVING IT OUT COSTS A VERDICT. Age alone
   * disqualifies an older proof that AGREED, where there is nothing to
   * resurrect: an attach exits and the point probe proves the lane gone, the
   * next listing lands and also finds it gone, the listing after that times out,
   * and a seat both channels proved ABSENT reads BLIND off two agreeing
   * receipts. The panel then swaps GONE for HOST UNREACHED and offers ATTACH
   * ANYWAY on a lane a receipt proved was not there. Two ssh round trips rarely
   * LAND in the same millisecond, so this is the ordinary shape and not the
   * edge, though two that GO OUT together are not rare at all, which is what
   * the tie-break in `overruled` below is for.
   *
   * AN UNKNOWN RETIRED VERDICT COUNTS AS DISAGREEMENT. `readListing` and
   * `readLaneStatus` write the moment and the verdict on the same line, so a
   * record holding one without the other is hand written; the safe reading of
   * "something was retired and this file cannot say what" is the one that
   * refuses to hand a claim back. */
  const listingRetired = o.host?.kind === 'blind' && o.host.lastProven !== undefined
    ? {
      at: o.host.lastProven,
      ms: o.host.lastProvenMs,
      verdict: o.host.lastNames === undefined
        ? undefined
        : (o.host.lastNames.includes(o.workspace) ? 'PRESENT' as const : 'ABSENT' as const),
    }
    : undefined;
  const pointRetired = o.point?.kind === 'blind' && o.point.retires !== undefined
    ? { at: o.point.retires, ms: o.point.retiresMs, verdict: o.point.retiredVerdict }
    : undefined;

  /** Has the other channel's blindness already overruled this proof? Beaten AND
   *  saying something different: a proof that agreed was never beaten by
   *  anything, and it is still the only receipt left standing.
   *
   *  BEATEN IS THE RANKING'S OWN WORD FOR IT, all three keys of it. A retired
   *  proof carries how far back it reached (`HostPresence.lastProvenMs`,
   *  `PointFact.retiresMs`), so ask times decide first, exactly as they do in
   *  the ranking below; where the ask times are level the ranking falls through
   *  to the arrival moment, so this does too; and dead level on both the ranking
   *  awards it to the POINT channel, so this does that too, which is what
   *  `retiredTakesDeadLevel` carries in from the two call sites.
   *
   *  THE THIRD KEY WAS MISSING AND IT COST A VERDICT. Loop 2's first shape ended
   *  `proof.at <= retired.at`, which awards every dead level to the retired
   *  proof whichever channel it came down. Measured: a listing answering ABSENT
   *  and a point probe answering PRESENT, both out at T+900 and both back at
   *  T+1000, leave the seat PRESENT because the ranking below awards the dead
   *  level to the point channel. The LOSING listing then goes blind, carrying
   *  the ABSENT it just lost with, and the point proof - still live, and the
   *  winner of that very ranking - was discarded, so the seat read BLIND. A
   *  proof that WON is not a proof that was BEATEN, and disqualifying it is not
   *  the conservative reading of anything: it is the two halves of this function
   *  disagreeing about who won, which is the defect the whole block exists to
   *  close. Pinned in `tests/presence.test.ts`.
   *
   *  HISTORICAL, and kept because the reasoning is what went wrong rather than
   *  the code. Loop 2's own first shape, which was never committed, compared
   *  ARRIVAL moments deliberately, on the argument that a retired proof is one
   *  number, that both sides were then at least in the same units, and that
   *  widening it would mean carrying a round trip forward through every
   *  successive blindness "for no verdict this file can name". THAT LAST CLAIM
   *  IS FALSE, and the verdict has now been measured. A listing goes out at
   *  T+700 and lands at T+1500 still holding the lane. A point probe goes out at
   *  T+900, lands at T+1000 with `running: false`, and the seat reads ABSENT,
   *  correctly. Then one REFUSED probe lands at T+2000: ranked on arrival the
   *  listing was never beaten (it landed at 1500, after the 1000 it contradicts),
   *  so it came back and drew PRESENT over a lane a receipt had proven gone - a
   *  blindness handing a claim back, which is the one thing blindness may never
   *  do. Ranked on ask times the listing looked first (700 before 900), it is
   *  overruled, and the seat reads BLIND. The same construction with the
   *  channels swapped had the same defect and now reads BLIND too.
   *
   *  AND ASK TIMES ALONE WERE NOT THE WHOLE OF IT EITHER, which is the second
   *  thing this block records rather than hides. The shape that replaced the
   *  arrival comparison asked `askedAt(proof) < askedAt(retired)` with no
   *  tie-break, while the ranking under it never ranked on ask times alone. Two
   *  answers that go out in the same millisecond are not the edge they look:
   *  `probeHost` and `probeSeat` snapshot their own `Date.now()` and are fired
   *  from independent surfaces in one task, so a window restore landing in the
   *  same turn as a pty exit gives both the same number. Measured there, the
   *  same three steps flipped a seat from ABSENT to PRESENT on a blindness
   *  again. Every construction named in this block is pinned in
   *  `tests/presence.test.ts`. The two carried numbers were the price and this
   *  is what they buy.
   *
   *  AND {@link observedLater}'S REACH CLAUSE IS DELIBERATELY NOT COPIED HERE,
   *  named so the omission reads as a decision rather than as a miss. That
   *  clause is sound only because a record in a SLOT was written before the
   *  answer being ranked against it landed, so its ask moment can never
   *  honestly exceed that answer's arrival. Nothing orders these two: the
   *  retired proof came down the OTHER channel and may honestly have looked
   *  after this proof landed, which is the ordinary disqualification this block
   *  exists to make. So a backwards wall clock step can still let a pre-step
   *  retired proof disqualify a post-step live one. What that costs is BLIND on
   *  a seat that would otherwise read a verdict - a claim taken away, never one
   *  handed back - and it ends the moment the blind channel answers again, which
   *  it now does, because the slot that was frozen is not frozen any more. */
  const overruled = (
    proof: Proof,
    retired?: { at: number; ms?: number; verdict?: 'PRESENT' | 'ABSENT' },
    /** Who takes it when the two are level on the ask key AND on the arrival
     *  key, in the ranking's own words: the POINT channel, because it is the
     *  prover of record on the edge where the two disagree at all. So this is
     *  true where `retired` came down the point channel and false where it came
     *  down the listing's, which is what the two call sites below say. Both of
     *  them pass it explicitly; the default is here only because `retired` above
     *  it is optional and a required parameter may not follow one. */
    retiredTakesDeadLevel = false,
  ): boolean => {
    if (retired === undefined || proof.verdict === retired.verdict) return false;
    const apart = askedAt(proof) - askedAt(retired);
    if (apart !== 0) return apart < 0;
    if (proof.at !== retired.at) return proof.at < retired.at;
    return retiredTakesDeadLevel;
  };

  const fromListing = listing && !overruled(listing, pointRetired, true) ? listing : null;
  const fromPoint = point && !overruled(point, listingRetired, false) ? point : null;

  /* WHICH OF TWO PROOFS LOOKED LATER, which is what "later" honestly means once
   * the two came down different channels.
   *
   * Ranking by ARRIVAL was the within-channel defect (see {@link observedLater})
   * wearing a cross-channel costume, and it has a live consequence of its own:
   * a create receipt is filed the instant tmux prints the name, and the cadence
   * listing already in the air went out BEFORE the lane existed. Landing after
   * the birth, that listing outranked the birth receipt on arrival order and
   * drew LANE GONE over a seat that had just been made, for as long as it took
   * the next listing to go out and come back.
   *
   * Equal ask times fall through to the arrival moment, for the reason
   * {@link observedLater} gives: two answers that went out together share a
   * lower bound and nothing else, so the only thing left to rank them by is the
   * upper bound. Dead level on both, the point channel wins, because it is the
   * prover of record on the edge where the two disagree at all. The
   * disqualifier above ranks on all three keys too, and it has to: it ranking on
   * ask times alone was the gap a blindness walked back through, and it awarding
   * the dead level to the retired proof instead of to the point channel threw
   * away a live point proof that had just WON this ranking.
   *
   * A RECORD WITH NO SPAN IS RANKED AT ITS ARRIVAL MOMENT, which is the most
   * recent reading this function can give anything, and it is worth being exact
   * about who that flatters. The birth above is the honest case: tmux printed
   * the name as the receipt was filed, so there was nothing to wait on. Anything
   * that DID wait and recorded nothing is ranked later than it looked, by
   * exactly what it waited. All three writers that can record a span always do
   * (`useStore` hands `readListing` and `readLaneStatus` the elapsed time on
   * every call, and `readActivity` requires it and carries `continues` besides),
   * so what is left is create receipts and hand written fixtures. */
  if (fromListing && fromPoint) {
    const apart = askedAt(fromPoint) - askedAt(fromListing);
    if (apart !== 0) return apart > 0 ? fromPoint : fromListing;
    return fromPoint.at >= fromListing.at ? fromPoint : fromListing;
  }
  return fromListing ?? fromPoint;
}

export function seatPresence(o: SeatEvidence): Presence {
  const proof = decide(o);
  if (proof) return proof.verdict;
  if (o.host?.kind === 'blind' || o.point?.kind === 'blind') return 'BLIND';
  return 'UNPROVEN';
}

/**
 * THE MOMENT THE FRESHNESS OF THIS SEAT'S PROOF IS MEASURED FROM, or null when
 * nothing proves anything.
 *
 * The attach path's freshness question, and it has to be asked about the winning
 * PROOF rather than about the host's latest answer. A seat can be PRESENT on a
 * point receipt from 10:04 while its host's listing went blind at 10:05: the
 * host record is a minute old, the proof is a minute older, and it is the proof
 * the spawn is about to act on. Asking the host record would have called that
 * seat fresh and spawned on a proof nobody re-checked.
 *
 * AND THE SAME SENTENCE BINDS THE FOURTH RECEIPT, which is what the second half
 * of this function is for. A pane re-file arrives every
 * {@link ACTIVITY_REFRESH_MS} and asked no host at all, so its `at` is the
 * moment the CLASSIFIER was read; answering that here made every asking path
 * call a seat fresh forever, whatever the age of the proof underneath. Measured
 * on a blind host with a drawing pane, one wall hour of re-files on: the record
 * `{by: 'pty activity', ms: 0, continues: T0 - 120}`, the ssh it stands on
 * 3,600,120 ms old, this function answering the re-file's own `at` and
 * `proofFresh` therefore TRUE, so the spawn gate
 * (`TerminalPane.proveBeforeSpawn`) let a spawn through and a FORCED
 * `useStore.recheckSeat` spent no second ssh and left the seat PRESENT where the
 * same construction on HEAD lands ABSENT.
 *
 * So a re-file answers `continues`, the ask moment of the proof it is
 * continuing, which is the same number {@link decide} and {@link pointDue} rank
 * it at. The seat stays PRESENT either way: this function decides whether the
 * proof is fresh, never whether there is one.
 *
 * BE EXACT ABOUT WHICH MOMENT, in the same words {@link pointDue} uses, because
 * this is the same mixture and not a second rule. A record that asked a host
 * itself answers its `at`, the moment it LANDED, so it is called fresh for one
 * TTL from its arrival and its own round trip is the slack in that. A pane
 * re-file answers `continues`, an ASK moment. The mixture is worth stating and
 * is not worth a second field: on a record that asked a host the two are one
 * round trip apart, and on a re-file they are as far apart as the pane has been
 * drawing, which is the whole defect this closes.
 *
 * THE CHANNEL IS ASKED, NOT THE CLOCK. `proof.from` says which record won, and
 * matching `at` would not: see {@link Proof}, where a listing that beats a
 * re-file on ask times and lands in the same millisecond is the construction
 * that separates the two.
 */
export function provenAt(o: SeatEvidence): number | null {
  const proof = decide(o);
  if (proof === null) return null;
  const point = o.point;
  return proof.from === 'point' && point?.kind === 'present' && point.by === 'pty activity'
    ? point.continues
    : proof.at;
}

/** The recorded facts behind an ABSENT verdict, or null when the seat's absence
 *  was proven by a listing rather than by a point probe. Only a point probe can
 *  say whether the lane is REGISTERED, which is what selects the repair a later
 *  stage offers; a listing proves the session is gone and nothing more. */
export function absentFactsOf(
  point?: PointFact,
): { registered: boolean | null; declared: boolean } | null {
  return point && point.kind === 'absent'
    ? { registered: point.registered, declared: point.declared }
    : null;
}

/* ---- WHEN THE APP ASKS ----
 *
 * Event driven first: at launch, on window focus, on seat selection when the
 * seat is not PRESENT-fresh, after every lifecycle call, on every pty exit and
 * every failed spawn, and on an explicit re-check.
 *
 * Plus a paint-only cadence, because the rail is a DISPLAY and an event-only
 * machine can show a filled dot on a lane that died an hour ago until the
 * operator touches something.
 *
 * THE CADENCE IS STRICTLY READ ONLY. A cadence answer may repaint. It may never
 * spawn, heal, register or delete. `hostsDue` returns host keys and nothing
 * else, and it is a pure function of the clock and the receipts on record, which
 * is what makes "drive it for hours of fake time and assert zero spawns"
 * something a test can actually do.
 *
 * THESE THREE NUMBERS ARE STARTING POINTS, NOT FINDINGS. The decision says so in
 * as many words: measure on the live estate and set them from what the estate
 * costs. `HostPresence.ms` is the measurement, recorded on every answer.
 */

/** How long a proof stays fresh enough to attach on without re-proving. */
export const PRESENCE_TTL_MS = 30_000;
/** How often a SIGHTED host is asked again, so the rail keeps telling the truth
 *  with nobody touching anything. */
export const SIGHTED_REFRESH_MS = 60_000;
/** Maximum retry interval for a BLIND host. Each attempt can cost the full
 *  connect timeout, so repeated failures settle onto this slower cadence. */
export const BLIND_REFRESH_MS = 300_000;
/** Retry a newly failed read promptly, then back off to the existing ceiling. */
export const BLIND_RETRY_DELAYS_MS = [
  SIGHTED_REFRESH_MS,
  SIGHTED_REFRESH_MS * 2,
  BLIND_REFRESH_MS,
] as const;

/** A host's FIRST failed read is asked once more after this long (task 623). A cold start can have its handshake
 *  dropped by a server that throttles new connections; the tick would not re-ask until about 120 s because the
 *  failed answer lands just under the 60 s mark. Only a real failure waits this; no read is ever cut short by it. */
export const FIRST_REASK_MIN_MS = 3_000;
/** The spread above the minimum, so every host that failed together does not return together. */
export const FIRST_REASK_SPAN_MS = 3_000;
/** 3 to 6 s, from `random` in [0, 1). */
export function firstReaskDelay(random: number = Math.random()): number {
  const r = Number.isFinite(random) ? Math.min(Math.max(random, 0), 0.999999) : 0;
  return FIRST_REASK_MIN_MS + Math.floor(r * FIRST_REASK_SPAN_MS);
}

/** Delay after this many consecutive failed host reads. */
export function blindRetryDelay(failures: number): number {
  const step = Math.max(1, Math.trunc(failures));
  return BLIND_RETRY_DELAYS_MS[Math.min(step, BLIND_RETRY_DELAYS_MS.length) - 1];
}
/**
 * How often a live attach re-files the receipt {@link readActivity} files.
 *
 * DERIVED, NOT A FOURTH KNOB, and what it is derived FROM is worth being exact
 * about, because the constant reads like a freshness knob and is not one. A
 * re-file renews nothing: {@link provenAt} answers the moment the proof
 * underneath LOOKED, so re-file after re-file hands the same freshness answer
 * back, and nothing in this file ages a record out on its own - `seatPresence`
 * and {@link decide} do no arithmetic against `now` at all.
 *
 * SO THE WRITE RATE IS BOUNDED FOR TWO REASONS, both of them measurable. The
 * first is CHURN: the classifier answers every 1.2 seconds and every surface
 * that draws presence subscribes to the point map, so this holds them to two
 * writes per TTL rather than twenty five. The second is ADOPTION LAG: a listing
 * that re-proves this seat reaches `continues` only on the next re-file, which
 * is at most one interval plus one classifier poll after it landed. That lag is
 * the whole of what the interval buys the clocks, and it is paid the moment the
 * host goes BLIND, because this channel is then the one holding the verdict and
 * both {@link pointDue} and {@link provenAt} read the moment it carried in.
 *
 * WHY THE TTL IS THE UNIT, AND WHY HALF OF IT. The TTL is the window every
 * acting path already judges a proof in ({@link proofFresh}), so measuring the
 * adoption lag in the same unit keeps one number rather than two. Half is a SAFE
 * fraction rather than the widest one: it lands the lag well inside that window
 * with the rest as margin, and the margin is what pays for every delay between
 * the classifier answering and this receipt reaching the store - a poll that ran
 * late, a core that took seconds to answer, a render that was busy - none of
 * which this file measures, which is exactly why it claims no maximum.
 *
 * (HISTORICAL, and kept because the wrong derivation is the one a reader is
 * likeliest to re-invent. This said the receipt's only job between writes was to
 * be FRESH, so the write rate was "set by the TTL and by nothing else", and that
 * a reading one interval after the last write renewed a proof still half a TTL
 * from ageing out, that half TTL being margin. Round 5's {@link provenAt} fix
 * deleted the premise: a re-file renews no proof and nothing ages out. The one
 * reader that still measured a re-file's own arrival against
 * {@link PRESENCE_TTL_MS} was `SeatPanel`'s selection gate, which the same round
 * ruled DEFECTIVE and queued; loop 3 landed it on 2026-08-17 and
 * {@link proofFresh} carries the account.)
 */
export const ACTIVITY_REFRESH_MS = PRESENCE_TTL_MS / 2;

/**
 * Is the receipt behind this seat's verdict still fresh enough to act on?
 *
 * THE ONLY FRESHNESS QUESTION ANY ACTING PATH MAY ASK, and the deletion of its
 * twin is the point. An `isFresh(hostRecord, now)` stood here and asked how old
 * a HOST ANSWER was, which is kind-agnostic: a host that failed to answer ten
 * seconds ago has a fresh RECORD and no proof at all, and the re-prove that
 * asked it that way round skipped its own listing on the strength of a recent
 * failure. The question an attach or a re-prove needs is about the PROOF - see
 * {@link provenAt} for which receipt that is and why the two can differ by an
 * hour - so that is the only one this file will answer them. Null is never
 * fresh: nothing proven is not a stale proof, it is no proof.
 *
 * ({@link hostsDue} does read a record's age, and lawfully: "when should this
 * host be asked again" is a question about the last ANSWER, whatever it said,
 * and it decides a repaint rather than an act.)
 *
 * (AND EVERY READER NOW ASKS IT THE SAME WAY. `SeatPanel`'s selection effect
 * gated its re-probe on `Date.now() - recorded.at` against
 * {@link PRESENCE_TTL_MS}, which is the point record's own ARRIVAL and is
 * kind-agnostic: a blindness that landed five seconds ago silenced the probe
 * exactly as a fresh proof would, and a pane re-file carrying an hour-old proof
 * silenced it while the listing that had proven the seat gone aged out. It asks
 * `proofFresh(provenAt(evidence), Date.now())` since loop 3, 2026-08-17, which
 * is the shape this paragraph named. It starts a probe and nothing else, so it
 * is the same read-only class as {@link hostsDue} rather than an acting path.)
 *
 * A STAMP AHEAD OF THIS CLOCK IS NOT FRESH, AND IT IS NOT A PROOF EITHER. A
 * receipt is stamped when it LANDS, so on a clock that only moves forwards it is
 * never later than now; a stamp that is says the wall clock stepped backwards
 * since it was written, and `now - at` is then NEGATIVE, which is comfortably
 * inside any TTL. Measured on HEAD: after a one minute step every acting path
 * called the frozen record fresh, a pressed RE-CHECK skipped both its own
 * probes, and the rail kept a filled dot on a dead lane for the length of the
 * step. An age nobody can compute may not authorise an act, which is the same
 * sentence as the one about null two paragraphs up. See {@link observedLater}
 * for the other half of that step and SEAT-LIFECYCLE 16 for the decision.
 */
export function proofFresh(at: number | null, now: number, ttl = PRESENCE_TTL_MS): boolean {
  if (at === null) return false;
  const age = now - at;
  return age >= 0 && age < ttl;
}

/**
 * Which hosts the cadence should ask again right now.
 *
 * A host with no answer at all is due immediately: that is the launch sweep, and
 * expressing it here rather than as a separate code path means the sweep and the
 * cadence cannot drift into asking different questions.
 *
 * AND SO IS A HOST WHOSE LAST ANSWER IS STAMPED AHEAD OF THIS CLOCK, which is
 * the read-only side of {@link proofFresh}'s rule and takes the opposite word
 * out of the same reading. A record later than now says the wall clock stepped
 * backwards since it was written, `now - at` is negative, and a negative age is
 * never past any interval: on HEAD the cadence simply stopped asking that host
 * for the length of the step, which is the one thing the cadence exists to
 * prevent. An age nobody can compute is not a recent answer. Here that means ASK
 * - this decides a repaint and one read-only ssh is the cheap side - where a
 * path that ACTS reads the same fact as NOT FRESH and re-proves first.
 */
export function hostsDue(
  hosts: readonly string[],
  answers: Record<string, HostPresence>,
  now: number,
): string[] {
  return hosts.filter((key) => {
    const answer = answers[key];
    if (!answer) return true;
    const age = now - answer.at;
    if (age < 0) return true;
    const every = answer.kind === 'blind'
      ? blindRetryDelay(answer.failures ?? 1)
      : SIGHTED_REFRESH_MS;
    return age >= every;
  });
}

/**
 * Does this seat need a POINT probe of its own to keep the cadence honest?
 *
 * THE CADENCE'S BLIND SPOT. The cadence re-asks HOSTS, and one listing re-proves
 * every seat on a host that can be listed at all. On a host whose listing can
 * never be read - a reachable box whose tmux server is down, the very edge the
 * point probe is the prover of record for - the listing proves nothing, so a
 * seat whose verdict rests on a POINT proof is asked again by nothing at all: it
 * reads PRESENT off a receipt that can be hours old while the rail draws it
 * live. That is exactly the filled dot on a lane that died an hour ago that the
 * cadence was grafted in to end, surviving on the one class of host the graft
 * cannot see.
 *
 * SO THE POINT PROBE JOINS THE CADENCE, on the blind clock, and only where the
 * listing cannot answer:
 *
 *   - the host's own latest answer must be BLIND. A sighted host re-proves this
 *     seat on its listing every sighted interval and that proof outranks any
 *     older point receipt, so there is nothing left going stale.
 *   - the point record must prove the seat PRESENT. A blind point fact is not a
 *     proof going stale, it is no proof at all, and re-asking a host that is not
 *     answering costs a connect timeout per seat for no verdict: the first probe
 *     that fails writes a blind fact and the seat asks nothing again until
 *     something proves it.
 *   - and the proof has to be older than the blind interval, because that is
 *     the clock this whole host is already on. MEASURED FROM THE PROOF THIS
 *     RECORD STANDS ON, never from the re-file that carried it forward. The two
 *     are the same RECORD on one that asked a host itself, and they are a whole
 *     blind interval apart on the fourth receipt: {@link readActivity} re-files
 *     a live attach's RECEIPT every {@link ACTIVITY_REFRESH_MS} while the proof
 *     underneath it stands still, so a clock read off `at` restarts twenty times
 *     per blind interval and never comes due on a seat with a live pane on a
 *     blind host, which is precisely the seat this
 *     function exists for. The moment that proof LOOKED rides on `continues` and
 *     this reads it.
 *
 *     BE EXACT ABOUT WHICH MOMENT, because this file has two and the difference
 *     between them is what the loop above it went wrong on. `continues` is an
 *     ASK moment (`at - ms` of the proof it stands on, see {@link askedAt}); a
 *     record carrying none is measured from its own `at`, the moment it LANDED.
 *     So a plain point probe is re-asked one round trip later than the ask it is
 *     being measured against. Against a five minute interval that decides only
 *     whether one read-only probe goes out a few seconds late, which is why the
 *     mixture is stated here rather than paid for in a second field.
 *
 * A PROVEN ABSENCE IS NOT RE-ASKED, and that is the whole difference between
 * repainting and acting. The stale claim this exists to end is a FILLED dot on a
 * lane that died: a PRESENT receipt going quietly out of date while the rail
 * draws a live seat over it. A stale ABSENT receipt fails the other way, and the
 * other way is the conservative one - the seat sits on the GONE panel with
 * RE-CHECK on it, which is a hand away.
 *
 * Re-asking it would build a new path nobody pressed: the cadence probes a GONE
 * seat, the lane happens to be back, the stage flips to LIVE with no hand on it,
 * and for the selected seat with no pty on record that mounts the pane and runs
 * its launch line - `online <lane>`, which heals and re-batons a registered
 * lane. That is never-must 4 (probes and the cadence repaint; hands act) reached
 * by a route that only exists on the very host class this function was written
 * for, where nothing re-asked before.
 *
 * AND A MOMENT AHEAD OF THIS CLOCK COMES DUE AT ONCE, for the reason
 * {@link hostsDue} states beside the same arithmetic: a stamp later than now is
 * a wall clock that stepped backwards, `now - at` is negative, and a negative
 * age never passes an interval. That leaves precisely this function's own seat -
 * a PRESENT point proof on a host that answers nothing - re-asked by nobody for
 * the length of the step, which is the filled dot on a dead lane arriving by a
 * second route. One read-only ssh is the cheap side of that reading.
 *
 * READ ONLY, like everything else on this side of the file: it returns whether
 * to ASK. Nothing here can spawn, heal, register or delete.
 */
export function pointDue(o: SeatEvidence, now: number, every = BLIND_REFRESH_MS): boolean {
  if (o.host?.kind !== 'blind') return false;
  const { point } = o;
  if (point?.kind !== 'present') return false;
  const age = now - (point.by === 'pty activity' ? point.continues : point.at);
  return age < 0 || age >= every;
}

/** Every distinct host in the estate, blank included. The sweep's unit of work:
 *  one ssh per host, never one per seat. */
export function distinctHosts(projects: readonly { host?: string }[]): HostKey[] {
  const seen = new Set<HostKey>();
  for (const project of projects) seen.add(hostKey(project));
  return [...seen];
}
