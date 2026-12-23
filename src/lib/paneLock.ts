


import { CHROME_SCAN_ROWS } from './chrome';
import type { Runtime } from '../types/estate';



export const OVERGROW_MAX = CHROME_SCAN_ROWS;



export const GRID_FLOOR_ROWS = 26;

/**
 * THE FLOOR THIS RUNTIME'S PANES ARE HELD TO. 0 means no floor, and 0 is the
 * answer for every runtime whose bottom has not been measured starving.
 *
 * CODEX IS MEASURED, NOT ASSUMED, AND THE MEASUREMENT SAYS LEAVE IT ALONE.
 * R13-P1-3 (`baton/codex-round13-findings.md`) resized Codex A's live lane to
 * 165 x 19 and it "immediately produced account `codex-epsilon`, model,
 * `CTX 100%`, `7D 83%`, reset receipt and `Ready`" - a complete, intact bottom,
 * at a height TWO ROWS BELOW the 21 that starved the Claude lane. Its chrome is
 * three rows of ink (prompt, blank, status; see `scanCodexChrome`) against the
 * fourteen the Claude bottom asked for, so it has nothing like the same demand
 * to starve. The one height-dependent failure the estate has ever recorded
 * against it ran the other way: at 165 x 30 the row was INTACT on screen and
 * the READER's window was in the wrong place, and that was fixed in the reader
 * (the unbounded blank slide) and never in the grid. A floor here would spend
 * rows section 10.9 has priced on a defect nobody has seen.
 *
 * A SHELL LANE IS NEVER GROWN AT ALL - `applyLock` returns before the damper on
 * an unscanned runtime - and a floor would be the same claim by another route:
 * nobody has measured what a shell draws at its bottom, so nothing may be
 * reserved for it.
 */
export function gridFloorRows(runtime: Runtime): number {
  switch (runtime) {
    case 'Claude Code': return GRID_FLOOR_ROWS;
    case 'Codex': return 0;
    case 'Shell': return 0;
    case 'Antigravity': return 0;
  }
}

/**
 * THE GRID HEIGHT AT WHICH THIS TUI WAS MEASURED DRAWING ITS WHOLE BOTTOM.
 *
 * The working half of the measured pair in ROW-VEIL 10.12: at 143x21 the Sales
 * lane drew no composer and no statusline
 * (`baton/.system-footer-captures/sales-143x21-chrome-starved.txt`), and at
 * 143x23 the System lane drew rule, prompt, closing rule, statusline, shells,
 * mode and the hint row under them
 * (`system-143x23-with-workflow-row.txt`). So the starvation line for that
 * lane, that font and that width sits between 21 and 23, and 23 is the lowest
 * height anything in this repo has SEEN work.
 *
 * IT IS A RAIL UNDER THE COMPOSER CAP BELOW AND NOTHING ELSE. `GRID_FLOOR_ROWS`
 * is still the floor; this is the height the cap may never pull a grid below,
 * so a rule written to protect the operator's composer can never starve the
 * pane it is protecting. Like every other threshold in this file it only has to
 * be BIG ENOUGH and it may never be computed from a reading.
 */
export const CHROME_DRAW_ROWS = 23;



export function floorGridRows(
  rows: number, boxRows: number, floor: number, tailRows = 0,
): number {
  if (!(boxRows > 0) || !(floor > 0)) return rows;
  const priced = Math.min(Math.floor(floor), boxRows + OVERGROW_MAX);
  const tail = Math.max(0, Math.floor(tailRows));
  const capped = tail > 0
    ? Math.min(priced, Math.max(boxRows + tail, CHROME_DRAW_ROWS))
    : priced;
  return Math.max(rows, capped);
}

/** How long a LARGER band must hold before the overgrow grows. The scan runs
 *  at 250ms, so this is two agreeing reads and a margin; it only has to outlast
 *  a repaint burst.
 *
 *  TWO READS IS ASSERTED, NOT ASSUMED, since round two: the grow also waits for
 *  `LockReading.scanSeq` to move past the value it held when the window opened.
 *  Without that the sentence above was false at the edge - a dock publish or a
 *  global veil change re-runs the whole pass with a LATER CLOCK over the SAME
 *  stored reading, so one read plus an unrelated event satisfied a settle that
 *  says it wants two. */
export const GROW_SETTLE_MS = 600;

/** NO CLOCK STANDS BETWEEN A SMALLER PROVEN BAND AND THE SHRINK. Zero, and
 *  named rather than left as an absent branch, so the rule is visible beside
 *  the one it mirrors.
 *
 *  Deliberately asymmetric, and the asymmetry is the opposite of the clip's for
 *  one principle: WHICHEVER DIRECTION EATS CONVERSATION IS NEVER HELD ON A
 *  CLOCK. Under the clip a held hide ate rows, so hiding was immediate and
 *  revealing waited. Under the lock a held OVERGROW is what eats them, because
 *  the rows below the box are clipped away, so shrinking waits on no clock at
 *  all while growing waits out `GROW_SETTLE_MS`.
 *
 *  WHAT DOES STAND THERE, SINCE 2026-08-20, IS ONE CONFIRMING READ. A single
 *  torn frame reads one to three rows short of the band that is really there,
 *  and acting on it cost 13 to 21 remote repaints every 30 seconds on a lane
 *  nobody was doing anything to. `LockState.shrinkBand` carries the rule, the
 *  measurement and the price: a real shrink lands one scan later than it used
 *  to, and a tear lands never. */
export const SHRINK_SETTLE_MS = 0;

/** A scan REFUSAL never shrinks the overgrow, it HOLDS it. Past this the
 *  overgrow decays to 0 in one step, and that decay is itself a resize.
 *
 *  Shorter than `veil.ts`'s 4000ms relay grace on purpose: a stale relayed LINE
 *  costs nothing, a stale overgrow costs hidden rows. This is also the window a
 *  trust dialog or a permission prompt can be cut inside, which is the accepted
 *  cost of the lock; it is named as such in ROW-VEIL-decision.md section 8, law
 *  4's amendment, in 10.5's own row for this constant, and in 10.10 item 9,
 *  which is the Mac run that has to raise a real prompt on a grown lane and film
 *  the cut. CORRECTED 2026-08-17 (round three): this pointed at 10.10 item 7,
 *  which is the acceptance shot and not the dialog - 10.10 had no dialog item
 *  until round three added one - beside a parenthetical claiming 10.5's row
 *  states the rule and not the cost, which round two had already made false. The
 *  worst case is this plus at most one `RESIZE_MIN_MS`, because the
 *  decay is itself a resize and the floor sits under every rule. */
export const REFUSAL_HOLD_MS = 1000;

/** THE FIRST STAND-DOWN AFTER A GROW THIS PANE SENT WAS REFUSED, and it doubles
 *  on every repeat of the same band.
 *
 *  THE DAMPER'S MEMORY, and the missing brake round one measured. Every other
 *  constant here bounds a RATE; none of them remembers that a grow was already
 *  tried and answered with a refusal, so a remote that refuses whatever the
 *  reader does could flap grow, refuse, decay, prove, grow at a lawful rate for
 *  as long as the pane lived. A latch bounds the COUNT of that flap: the band
 *  that was refused is stood down, and it may not be re-applied until a proven
 *  reading has held at the un-grown height for this long. Each repeat doubles
 *  the wait, so a pathological remote costs a few resizes early and then one
 *  pair every `LATCH_MAX_MS` - which is a ceiling on a wait and not a
 *  termination, and `LATCH_MAX_MS`'s own row says so. HISTORICAL: this sentence
 *  read "A latch makes that terminate" until 2026-08-17 (round four), which its
 *  own last clause and that row both refuted.
 *
 *  IT IS ALSO THE SIZE OF THE DIALOG RULE'S DEMAND, added round four. A refusal
 *  stands a band down only while the grid's CURRENT height is unproven, and
 *  "proven" means a run of proven readings at that height at least this long.
 *  See `LockState.provenSince`, `LATCH_PROOF_MS` and rule 8. AMENDED round five:
 *  this said "at least as long as the wait the latch would impose, never shorter
 *  than this constant", which is what ratcheted a prompted lane into a
 *  stand-down it could never prove its way out of. The demand is flat now, and
 *  it carries its own name so raising one of these two numbers cannot silently
 *  raise the other.
 *
 *  A WAIT RATHER THAN A PERMANENT BAN, because the band is a fact about the
 *  remote and the remote can change: a draft that shrinks, a dialog that
 *  closes, a `/clear`. A band SMALLER than every OVERGROW this pane was ever
 *  standing at when a refusal decayed it is never held back at all; that height
 *  and above are.
 *
 *  SAID AS THE OVERGROW AND NOT AS THE BAND, corrected round six, because the
 *  code reads `s.overgrow` and 10.4 and 10.5 rule 8 have both said the overgrow
 *  since round four while this doc still said "band" in three places. The two
 *  come apart after a rule 4 shrink: a remote that proves 14, is grown to 14,
 *  proves 13, is shrunk to 13 and only then refuses is standing at an overgrow
 *  BELOW the memory, so it gets a fresh base wait. That path is bounded by the
 *  same descent argument and was measured at 57 resizes in half an hour.
 *
 *  SMALLEST AND NOT LAST, corrected 2026-08-17 (round three), and the one word
 *  carries the whole brake. HISTORICAL: this used to
 *  remember ONE band, the last one refused, and Codex defeated it in two moves.
 *  Refuse 9 and the latch stands 9 down; wait it out, refuse 10, and the memory
 *  is now 10; band 9 is then SMALLER than the remembered band, so it grows
 *  again at once, refuses again, and the pair alternates for as long as the
 *  pane lives with the backoff resetting on every swap. Remembering the LARGEST
 *  refused band instead does not close it either: with 10 remembered, band 9
 *  still bypasses, and it bypasses with no wait at all, which is worse than the
 *  defect it was meant to cure. So the memory is the SMALLEST overgrow ever
 *  standing when a refusal decayed it. Everything at or above it waits; only a
 *  band below every refusal this pane has ever seen is a genuinely new fact
 *  about the remote, and there
 *  are at most `OVERGROW_MAX` of those in a pane's whole life, because the
 *  memory only ever descends. */
export const LATCH_BASE_MS = 4000;



export const LATCH_MAX_MS = 300_000;

/** THE PROVEN RUN AT THE GROWN HEIGHT THAT BUYS RULE 8'S DIALOG SPARE. A
 *  refusal that decays a grid which has been readable at its current height for
 *  this long is a permission prompt, a trust dialog or a scan miss, and stands
 *  nothing down.
 *
 *  FLAT, AND THAT IS THE WHOLE OF ROUND FIVE'S SECOND FIX. ADDED 2026-08-17
 *  (round five). HISTORICAL: round four measured this demand as the WAIT AT
 *  STAKE, `Math.max(LATCH_BASE_MS, latchMs)`, so it rode the doubling up to
 *  `LATCH_MAX_MS`. A lane prompted every 33s cannot produce a five minute
 *  unbroken proven run, so every prompt landed with the demand unmet, stood the
 *  band down AND DOUBLED the demand the next prompt had to clear: a ratchet, and
 *  the second half of the trap `LockState.latchServed` describes.
 *
 *  THE CAP SWEEP, and the rows are four different dampers rather than one.
 *  CORRECTED round six, because this paragraph gave round four's line the CAPPED
 *  demand's numbers and then quoted one of them a second time as the cap's own
 *  result, which said two different dampers produced the identical figure and
 *  made round four's defect look half the size the canon four hundred lines away
 *  says it was. The construction is one lane at a 3s prompt every 33s with
 *  nothing else wrong with it, half an hour, by the wait it starts from:
 *
 *    demand                          16000ms   64000ms   300000ms
 *    round four (the wait itself)     99.2%     100.0%     100.0%
 *    capped at four times the base    58.1%      74.3%      93.2%  [1]
 *    capped at twice the base         57.3%      12.1%      87.0%
 *    FLAT at the base (shipped)        9.3%      12.1%      25.4%
 *
 *    [1] with a single 336.25s stand-down.
 *
 *  A cap above the base does not close it, and the reason is PHASE: a lift that
 *  takes 16s or 32s of served time to reach puts the regrow at an arbitrary
 *  distance from the next prompt, so about half of them land inside the demand
 *  and double it again. Flat at the base is what closes it, and what is left in
 *  the last row is the one long wait the lane had already earned, served once.
 *
 *  IT IS THE DEMAND AND NEVER THE WAIT. `latchMs` still doubles to
 *  `LATCH_MAX_MS` and the latch still holds a stood-down band for the whole of
 *  it; that is the fifth brake and round five does not touch it. What is flat is
 *  only how much PROOF rule 8 asks for before it calls a refusal a dialog, and
 *  the pathological remote never reaches this term at all because it never
 *  proves at the grown height: 24 resizes in half an hour, unmoved. The blinking
 *  remote's cost is unmoved too, and round six does not move it either: 576
 *  resizes at a 3.5s run, 465 at 5s, 244 at 12s and 109 at 30s, identical on all
 *  three dampers, because that construction was never latched so its demand was
 *  already the base. THE CONSTRUCTION IS NAMED since round six, because the
 *  count depends on the blink's own length and a reader given only the run could
 *  not reproduce it: it is `lateRefusal` in `tests/paneLock.test.ts`, where the
 *  blink lasts exactly `REFUSAL_HOLD_MS` and the decay that ends it, and the
 *  lag is the run. The cut sits between a 2.5s run, which still latches at 24
 *  resizes, and a 3.5s one, which does not.
 *
 *  THE LEVER, if that traffic ever matters, is this constant: raising it parks
 *  every lane whose prompts are closer together than the new value. It is a
 *  separate name from `LATCH_BASE_MS` although it holds the same number, because
 *  the two are different jobs - one is how long a stand-down lasts, the other is
 *  how much card the operator must have been shown for a refusal to be forgiven
 *  - and moving one must not silently move the other. */
export const LATCH_PROOF_MS = LATCH_BASE_MS;

/** After a resize this pane sent, no reading may move the overgrow.
 *
 *  THE EXPLICIT CUT OF THE READ-RESIZE-REDRAW-UNREADABLE-READ EDGE. The remote
 *  repaints its whole frame on a SIGWINCH and a scan taken mid-repaint is a
 *  reading of a screen that is being rewritten. A time window rather than a
 *  heuristic, so a test can assert it. */
export const RESIZE_QUIET_MS = 600;

/** Floor between two OVERGROW driven resizes of one pane. Frame driven ones -
 *  the operator dragging the window, a split opening - are NOT floored: they
 *  are his own act and must feel immediate. This is the constant that makes the
 *  rate bound assertable without any model of the remote. */
export const RESIZE_MIN_MS = 750;

/** The damper's whole memory for one pane. */
export interface LockState {
  /** Rows currently APPLIED below the box. Always `0..OVERGROW_MAX`. */
  overgrow: number;
  /** The largest proven band seen inside the open grow window, so a draft
   *  growing line by line costs one resize per settle rather than one per
   *  line. 0 when no grow is pending. */
  highWater: number;
  /** When the pending grow was first seen. 0 when none is pending. */
  growSince: number;
  /** `LockReading.scanSeq` at the moment the pending grow window opened, so the
   *  settle can require a LATER READ and not merely a later clock. 0 when no
   *  grow is pending. */
  growSeq: number;
  /** When the current unbroken run of refusals began. 0 while the last reading
   *  was proven. */
  refusedSince: number;
  /** When this pane last sent a resize of any kind, frame driven included. 0
   *  before the first one. */
  lastResize: number;
  /** When this pane last GREW its overgrow. 0 before the first grow. Kept apart
   *  from `lastResize` because the latch's question is not "did anything move"
   *  but "was a refusal the answer to a grow of ours". */
  grewAt: number;
  

  provenSince: number;
  /** The SMALLEST band this pane has ever had refused under it. That band and
   *  every band above it are stood down while the latch binds; a band below it
   *  is a fact about the remote nothing has contradicted yet and grows. 0 before
   *  the first latch. KEPT after the latch lifts, so a refusal at or above it
   *  doubles the wait instead of restarting it, and it only ever DESCENDS.
   *
   *  MONOTONE BY DESIGN, and that is what bounds the whole loop: a refusal that
   *  does not double the wait must be at a band below every refusal before it,
   *  and there are at most `OVERGROW_MAX` such steps down in a pane's life. See
   *  `LATCH_BASE_MS` for the two constructions that killed the one-band
   *  memory. */
  latchBand: number;
  /** The backoff the current latch serves, doubling on every refusal at or
   *  above `latchBand` up to `LATCH_MAX_MS`, and RESET to `LATCH_BASE_MS` by a
   *  `LATCH_PROOF_MS` run of proven readings at the grown height. 0 before the
   *  first refusal of a grow.
   *
   *  THE WAY DOWN IS ROUND FOUR'S AND THE RESET IS ROUND SIX'S. Without any way
   *  down, a lane that took one real refusal carried the doubled wait for the
   *  rest of its life and every prompt after it doubled again. HISTORICAL: round
   *  four HALVED the wait per run and made that run the whole wait, round five
   *  made the run `LATCH_PROOF_MS`, and round six replaced the ladder with one
   *  step, because every rung was another chance for a prompt to land inside the
   *  demand and double the wait again. Measured on a steady proven remote, on
   *  the same clock as round five's own ladder: the pane lifts and regrows one
   *  second after the wait is served, and the wait is at its base 4.75s after
   *  that, from every height it can reach. 13.75s from 8000ms, 21.75s from
   *  16000ms, 37.75s from 32000ms, 69.75s from 64000ms, 133.75s from 128000ms,
   *  305.75s from 300000ms. Round five's ladder needed four rungs and 81.75s
   *  from 64000ms, and seven and 329.75s from 300000ms; round four's needed
   *  185.75s from 64000ms and never reached the base at all from 300000ms in the
   *  500s the harness ran. */
  latchMs: number;
  /** The LAST proven reading counted toward the lift, at the un-grown height. 0
   *  when nothing is being served - no latch, or the last reading was a refusal
   *  or the pane is not at its box. Paired with `latchServed`, which is where
   *  the time itself is kept.
   *
   *  A MARK AND NO LONGER A RUN'S START, changed 2026-08-17 (round five). See
   *  `latchServed` for what that repaired. */
  latchSince: number;
  /** PROVEN TIME ADDED UP toward the lift of the latch that binds now: every
   *  gap between two consecutive proven readings at the un-grown height, summed.
   *  0 before the first one, and 0 again from the moment the latch lifts, from
   *  every resize this pane sends, and from every refusal that stands a band
   *  down.
   *
   *  ADDED 2026-08-17 (round five), AND THE LIFT WAS AN ABSORBING STATE WITHOUT
   *  IT. The lift used to want an UNBROKEN run of `latchMs`, and any refused
   *  tick zeroed it - a permission prompt included, which this file's own
   *  `REFUSAL_HOLD_MS` says is exactly such a refusal. So anything refusing more
   *  often than the wait held the pane at its box for ever, with nothing in the
   *  state machine able to clear it: the wait only ever comes down while the
   *  pane is GROWN (round four halved it there, round six resets it there), and
   *  it can only grow by lifting. Measured on this damper: a pane
   *  latched at 64000ms taking ONE 250ms scan miss a minute did 0 grows in an
   *  hour and was un-grown 100% of it; a healthy lane after a 120s bad episode
   *  did 0 grows in the next half hour at prompt periods of 10s, 33s and 60s.
   *  One miss every two minutes, and it recovered. That cut is the wait.
   *
   *  A SUM AND NOT A TOLERANCE, because the two differ where it matters. It is
   *  IDENTICAL to the old unbroken run for any remote that is readable at its
   *  box - the pathological one included, which proves there every tick, so
   *  round three's counts do not move by a resize - and it differs only for a
   *  pane whose serving run is interrupted, where the time already served is
   *  kept instead of thrown away. Silence still cannot lift a latch: nothing
   *  accumulates except between two PROVEN readings, so a pane whose last
   *  reading was a refusal serves nothing at all. */
  latchServed: number;
  /** Is the latch binding right now? */
  latched: boolean;
  /** THE SMALLER BAND THE LAST READ ASKED FOR, and the read it was asked on.
   *
   *  A SHRINK NEEDS TWO CONSECUTIVE READS THAT BOTH SEE A SMALLER BAND, and it
   *  lands at the SAFER of the two. A grow already needed a second reading and a
   *  margin; rule 4 used to land a shrink in the tick it was read, on the ground
   *  that giving rows back can only reveal. What that ground leaves out is the
   *  SIGWINCH, which repaints the whole remote screen whichever way the rows go.
   *
   *  MEASURED, on this damper, before and after (tests/resizeTruth.test.tsx):
   *  a lane whose scanner lands on ONE torn frame every 1.25 to 5 seconds sent
   *  13 to 21 resizes in 30 seconds, the grid stepping 36, 33, 36, 33 for ever,
   *  while the operator did nothing but type. With the pair rule the same lane
   *  sends none and the grid holds at 36. Two tear families were measured and
   *  both flapped at the same rate: a frame with no chrome at all, which the
   *  scanner refuses, and a frame whose last band row is mid-erase, which the
   *  scanner PROVES one row short.
   *
   *  WHY A SECOND READ AND NOT A CLOCK. A tear is a one-frame event: it cannot
   *  repeat itself on the next read, which is the argument `holdStatusline` in
   *  lib/veil already makes for the statusline's TEXT and which
   *  tests/statuslineTearSweep.ts proved at scale over 11580 recorded torn
   *  frames. A clock would have to guess how long a repaint takes; a read knows.
   *
   *  SELF-INVALIDATING, WHICH IS WHY NOTHING HAS TO CLEAR THEM. The pair is
   *  taken only when this read is the very NEXT read after the recorded one
   *  (`scanSeq === shrinkSeq + 1`), so a memory from twenty reads ago can never
   *  satisfy it. 0 before the first smaller band is read. */
  shrinkBand: number;
  shrinkSeq: number;
}

/** A pane before anything has read or measured it. */
export const NO_LOCK: LockState = {
  overgrow: 0, highWater: 0, growSince: 0, growSeq: 0, refusedSince: 0, lastResize: 0,
  grewAt: 0, provenSince: 0, latchBand: 0, latchMs: 0, latchSince: 0, latchServed: 0,
  latched: false, shrinkBand: 0, shrinkSeq: 0,
};

/** What the damper is told about one pass. */
export interface LockReading {
  /** A scan exists and it proved a crop (`rows > 0`). A refusal and a retained
   * fallback are both false; a false reading starts the refusal clock only when
   * `retained` is not set. */
  proven: boolean;
  /** The caller is retaining the current grid from an earlier proof while the
   * current scan supplies no replacement. It neither decays the grid nor counts
   * as the fresh proof that can complete a pending grow. */
  retained?: boolean;
  /** The scan proved an ACTIONABLE state: a permission prompt, a trust dialog,
   *  a picker. Its band is 0 because there is no tail on the screen at all, and
   *  that is a POSITIVE statement rather than a measurement of a band, so it is
   *  the one shrink that still lands in the tick it was read. A dialog held one
   *  scan longer would be a question drawn under the card's bottom edge. */
  actionable?: boolean;
  /**
   * THE HIDDEN BAND'S OWN INK HEIGHT. 0 when not proven, and the caller may not
   * substitute a DISTANCE for it: `rows` and `tailRows` are the numbers that
   * run away, and the whole zero-gain argument in this file's header is about
   * feeding a height instead of one of them.
   *
   * `ChromeScan.tailBandRows` SINCE THE COMPOSER CUTOVER of 2026-08-17, and it
   * was `ChromeScan.bandRows` before it. The two are the same number on a Codex
   * pane, whose whole proven chrome is still its hidden band. They part company
   * on a Claude pane, where the hidden band is now the tail below the composer's
   * closing rule: growing by the whole band there would stand the grid so far
   * above the locked box that the composer itself falls under the card's bottom
   * edge, which is the picture stage A exists to end.
   */
  bandRows: number;
  /** The rows the LOCKED box holds, from `FitAddon.proposeDimensions()`. The
   *  base of every row count this function returns. */
  boxRows: number;
  /** How many times this pane's grid has been READ, unchanged answers included
   *  (`veil.paneScanSeq`). The grow settle needs a second READING and not merely
   *  a second clock, and this is the only thing that tells them apart: a dock
   *  publish or a global veil change replays the stored scan with a later
   *  `now`. */
  scanSeq: number;
  

  windowLagging?: boolean;
  /** The pane's grid is not being drawn at all - the veil dressed it, and the
   *  operator is looking at a plaque. Such a pane is never GROWN: there is no
   *  conversation on screen to make room for, and telling the lane about a
   *  window up to `OVERGROW_MAX` rows taller than the frame would be a claim
   *  about a picture nobody is showing. It still SHRINKS, so a pane that dresses
   *  while grown comes back to its box rather than sticking there. */
  dressed: boolean;
}

/** What one pass decided: the state to keep, and the row count to send, or
 *  null for "send nothing". A number here means resize to EXACTLY that. */
export interface LockStep {
  state: LockState;
  targetRows: number | null;
}

function clampRows(n: number): number {
  return Math.max(0, Math.min(OVERGROW_MAX, Math.floor(n)));
}

/** Record a resize this pane sent for a reason of its own - a fit, a frame
 *  change, a split opening - so the quiet window covers the repaint it causes.
 *
 *  It does NOT set the overgrow: a frame change moves `boxRows`, and the
 *  overgrow is a fact about the remote's furniture rather than about the
 *  frame.
 *
 *  IT DOES CLEAR THE PROVEN RUN, since 2026-08-17 (round five), and three
 *  sentences in this file and in the canon were false until it did. `fitPane`
 *  resizes the grid to `boxRows + overgrow`, so an operator dragging the window
 *  really does move the height the grid stands at, and rule 1's zero-delta test
 *  then keeps the damper's own commit from ever running. Measured before the
 *  fix: a settled pane whose frame changed and then refused at the NEW height,
 *  where nothing had ever been read, was spared as a dialog on the strength of a
 *  run taken at the OLD one. One spared cycle per frame change and not a loop -
 *  the decay clears the run, so the next cycle latches as designed - but the
 *  sentence "cleared by every resize of this pane's own" is either true or it is
 *  not. The latch's own serving run is deliberately NOT cleared here: it is
 *  about the remote being readable while the pane sits at its box, which a frame
 *  change does not contradict, and clearing it would let a window drag hold a
 *  latched pane down. */
export function noteResize(s: LockState, now: number): LockState {
  return { ...s, lastResize: now, provenSince: 0 };
}

/**
 * One pass of the damper. The rules of ROW-VEIL-decision.md section 10.5, and no
 * others.
 *
 * THEIR NUMBERS ARE NAMES AND NOT AN ORDER, corrected 2026-08-17 (round three):
 * this line said "in that document's own evaluation order" and the document's
 * own line said the rules were listed in the order they run. Neither was true.
 * Rules are appended to 10.5 and numbered by when they were added, and the order
 * below is the real one: the box guard, the refusal clock and the latch's
 * served time, rule 2's quiet window; then either the refusal branch (rule 3's
 * hold and decay with rule 8's stand-down inside it) or the proven branch (rule
 * 4, then rule 8's hold on the way up, then rule 9, then rule 5); then rule 1,
 * rule 6 and rule 7.
 *
 * WHOLE ROWS ONLY, everywhere: no pixel quantity of any kind is an input here
 * and none can be an output, which is the property `tests/rowVeil.pane.test.tsx`
 * asserts as LOCK-3 at the boundary.
 */
export function nextOvergrow(s: LockState, r: LockReading, now: number): LockStep {
  const hold = (state: LockState): LockStep => ({ state, targetRows: null });

  /* NOTHING MAY GROW BEFORE THE BOX IS MEASURED. `boxRows` 0 is not a short
   * pane, it is a pane no fit has answered for yet, and `0 + overgrow` would be
   * a row count about no layout at all. */
  if (!(r.boxRows > 0)) return hold(s);

  /* A LAST-PROOF FALLBACK IS NEITHER A PROOF NOR A REFUSAL. Keep the height
   * already applied, cancel any uncommitted grow, and stop a retained scan from
   * serving the second-reading gate. A later real proof starts that grow again. */
  if (r.retained) {
    return hold({
      ...s,
      growSince: 0,
      growSeq: 0,
      highWater: 0,
      refusedSince: 0,
      latchSince: 0,
    });
  }

  /* WHEN THE REFUSALS STARTED IS RECORDED BEFORE ANY RULE REFUSES TO ACT, and
   * the quiet window below is why. Noting a clock is not acting on it, and a
   * refusal clock that only ran outside the quiet window would let a permission
   * prompt sit cut for `REFUSAL_HOLD_MS + RESIZE_QUIET_MS` instead of the one
   * second this file promises. */
  const refusedSince = r.proven ? 0 : (s.refusedSince === 0 ? now : s.refusedSince);

  /* THE LATCH'S RUN AT THE UN-GROWN HEIGHT, counted before any rule refuses to
   * act, for the same reason the refusal clock is: noting a clock is not acting
   * on it. The run is only real while the reading is PROVEN and the grid is back
   * on its box, so a refusal breaks it and so does a grow to some smaller band.
   *
   * IT IS SERVED ON THE CLOCK, and the run's own comment used to claim more than
   * that. There is no `scanSeq` test here, unlike rule 5's settle: any pass that
   * re-runs this function with a later clock over a STORED reading that still
   * stands proven - a dock publish, a global veil change, the pane's own wake-up
   * timer - serves the backoff, so a remote that went quiet while proven does
   * lift the latch without a fresh look at the grid. That is bounded rather than
   * open: the lift costs one grow, the refusal that follows re-latches, and the
   * wait doubles toward `LATCH_MAX_MS`. What silence cannot do is lift a latch
   * whose last reading was a REFUSAL, because time is only ever added up BETWEEN
   * TWO PROVEN READINGS. Stated 2026-08-17 (round three); ROW-VEIL 10.5 rule 8
   * used to say "silence never lifts it", flat.
   *
   * IT IS PROVEN TIME ADDED UP, AND NO LONGER AN UNBROKEN RUN, 2026-08-17 (round
   * five). HISTORICAL: this read `latchSince = serving ? (s.latchSince === 0 ?
   * now : s.latchSince) : 0` with the lift testing `now - latchSince >=
   * s.latchMs`, so ONE refused tick threw the whole served run away and the lift
   * became an ABSORBING state: anything refusing more often than `latchMs` held
   * the pane at its box for ever, a permission prompt included, and nothing else
   * in this machine could clear it, because the wait only ever comes down while
   * the pane is GROWN (round four halved it there, round six resets it there)
   * and it can only grow by lifting. Measured on this damper: a pane
   * latched at 64000ms taking ONE 250ms scan miss a minute did 0 grows in an
   * hour. The sum is IDENTICAL to the old run for any remote readable at its box,
   * which is why the pathological constructions do not move by a resize. See
   * `LockState.latchServed`.
   *
   * THE WAIT ITSELF IS NOT CAPPED HERE, and that is deliberate: `LATCH_PROOF_MS`
   * caps what rule 8 DEMANDS of a lane, not what a stood-down band waits out.
   * Capping this measure is the same edit as deleting the fifth brake, because
   * the pathological remote proves at its box every tick and so reaches its lift
   * every time. Measured with the lift capped at 16000ms: the pathological
   * constructions go from 8, 10 and 24 resizes at 60s, 120s and half an hour to
   * 10, 16 and 200, and `LATCH_MAX_MS` stops meaning anything. */
  const serving = s.latched && r.proven && s.overgrow === 0;
  const served = serving && s.latchSince !== 0
    ? s.latchServed + (now - s.latchSince)
    : s.latchServed;
  const lifts = serving && served >= s.latchMs;
  const latched = lifts ? false : s.latched;
  let latchSince = serving && !lifts ? now : 0;
  let latchServed = lifts ? 0 : served;

  // Rule 2. The pane's own last repaint is still landing; read nothing off it.
  if (s.lastResize !== 0 && now - s.lastResize < RESIZE_QUIET_MS) {
    return hold({ ...s, refusedSince, latchSince, latchServed, latched });
  }

  /* HOW LONG THE REMOTE HAS BEEN READABLE AT THE HEIGHT THE GRID STANDS AT NOW.
   * Below the quiet window on purpose: a reading taken while this pane's own
   * repaint is still landing is a reading of a screen being rewritten, and it
   * may not buy the dialog rule's disarm. Refusals do not clear the run either -
   * the resize that ends the height clears it, in rule 7's commit - so the
   * refusal that reaches the decay can still ask how long the height it is about
   * had stood proven. */
  const provenSince = r.proven && s.overgrow > 0 && s.provenSince === 0
    ? now
    : s.provenSince;

  /* HAS THE OPERATOR BEEN SHOWN ENOUGH OF THE LOCKED, FILLED CARD AT THIS HEIGHT
   * FOR A REFUSAL TO BE FORGIVEN. A latch always costs at least
   * `LATCH_BASE_MS` of blank ground, so a run shorter than that has not.
   *
   * THE DEMAND IS FLAT, 2026-08-17 (round five), because a demand that rides the
   * doubling feeds itself. HISTORICAL: this read `now - provenSince >=
   * Math.max(LATCH_BASE_MS, s.latchMs)`, so a lane at a doubled wait had to hold
   * an unbroken proven run of that whole wait to earn the dialog spare - a run a
   * lane prompted every 33s can never produce past 32000ms - and every prompt
   * that landed with the demand unmet stood the band down AND DOUBLED the demand
   * the next prompt had to clear. Measured: a lane whose only fault is a 3s
   * prompt every 33s, starting from a wait of 64000ms, was un-grown 74.3% of
   * half an hour and never came down; flat at the base it recovers to the base
   * wait and is un-grown 12.1%, of which the first 74s is the wait it had
   * already earned. `LATCH_PROOF_MS` is the demand and nothing else: the wait
   * itself still doubles to `LATCH_MAX_MS` and the latch still holds the band
   * down for all of it. */
  const held = provenSince !== 0 && now - provenSince >= LATCH_PROOF_MS;

  let want: number;
  let growSince = 0;
  let growSeq = 0;
  let highWater = 0;
  let latchBand = s.latchBand;
  let latchMs = s.latchMs;
  let nowLatched = latched;

  /* THE WAIT GOES BACK TO ITS BASE, round six. `held` says the remote has been
   * readable AT THE GROWN HEIGHT for `LATCH_PROOF_MS`, and that is the one
   * reading the pathological remote can never produce: it refuses whenever it is
   * grown, by construction. So a remote that ever proves up there is a LANE and
   * not a pathology, whatever it did earlier, and the next refusal it takes
   * should cost one base wait rather than a share of some older episode.
   *
   * HISTORICAL, and both halves are overturned by the line above. Round four
   * HALVED the wait here (`Math.max(LATCH_BASE_MS, Math.floor(latchMs / 2))`),
   * and round five made the run each step costs `LATCH_PROOF_MS` rather than the
   * whole wait. What the halving left was a lane that had to climb a ladder back
   * from a wait it no longer deserved, with each rung another chance for a
   * prompt to land inside the demand and double it again. That is PHASE, and it
   * is why round five's flat demand stopped the demand ratcheting and left the
   * WAIT still ratcheting: measured over two hours from a seeded 64000ms latch
   * with nothing wrong but a 3s prompt, the halving left the lane un-grown 96.4%
   * at a 10s prompt period, 93.2% at 12s, 78.8% at 14s, 96.0% at 20s, 86.4% at
   * 22s and 76.5% at 25s. The reset leaves the same lanes at 30.4%, 23.9%,
   * 20.6%, 16.5%, 13.5% and 17.4%.
   *
   * THE RUN IS NO LONGER SPENT, which the halving had to do so each rung cost a
   * fresh one. `provenSince = now` stood here and there is no ladder to pace any
   * more, so spending it only disarmed the dialog rule for another
   * `LATCH_PROOF_MS` and let the next prompt stand the band down. Measured both
   * ways on the forty busy-seat streams: spending the run leaves the worst
   * stream un-grown 63.0% and 19 of 40 with a stand-down over 20s, keeping it
   * leaves 56.8% and 13 of 40.
   *
   * ROUND THREE'S TERMINATIONS ARE UNTOUCHED, and that is what makes this safe:
   * the pathological family never reaches this line at all. Measured, unmoved to
   * the resize at 60s, 120s and half an hour: constant 9 and alternating 9/10 at
   * 8, 10 and 24; cycling 10/9/8 at 12, 14 and 28; descending 14..6 at 24, 26
   * and 40, all ending at `LATCH_MAX_MS`.
   *
   * The band memory is deliberately NOT given back with the wait: `latchBand`
   * only ever descends, which is what bounds the loop, so what comes back is the
   * WAIT and never the pane's memory of what was refused. */
  if (r.proven && held && latchMs > LATCH_BASE_MS) {
    latchMs = LATCH_BASE_MS;
  }

  if (!r.proven) {
    /* Rule 3. A refusal HOLDS, then decays to zero in one step.
     *
     * AND IT HOLDS FOR AS LONG AS THE WINDOW IS STILL COMING, whatever the
     * clock says (WINDOWOWNED, 2026-08-25). The decay below is the damper's
     * answer to "the band we grew for is not readable at the height we grew
     * to", and that sentence is only ever true of a pane whose grid IS the size
     * the remote is drawing at. While the window has not followed, the grid is
     * not that size, the refusal is about a viewport rather than about a band,
     * and giving rows back is the one move that guarantees the pane never gets
     * to read its own chrome again. See `LockReading.windowLagging` for the two
     * measured collapses this closes, and lib/paneGeometry for the bound: the
     * flag is false again within twelve seconds whatever the window does, so
     * the decay is delayed and never cancelled. */
    if (r.windowLagging === true || now - refusedSince < REFUSAL_HOLD_MS) {
      return hold({
        ...s, refusedSince, growSince: 0, growSeq: 0, highWater: 0, latchSince, latchServed,
        latched,
      });
    }
    

    if (s.overgrow > 0 && s.grewAt !== 0 && !held) {
      /* THE WAIT DOUBLES UNLESS THIS IS A BAND NOTHING HAS REFUSED BEFORE.
       * `latchBand` is the SMALLEST OVERGROW this pane was ever STANDING AT when
       * a refusal decayed it, so "at or above it" is "at or above some height
       * this pane has already been refused at", which is a repeat of a known bad
       * answer however the band alternates. A band below it is new evidence and
       * gets a fresh short wait, and it lowers the memory so it is never new
       * twice. Rule 4's shrink is not held by the latch, so a remote that proves
       * a smaller band, is shrunk to it and only then refuses is at an overgrow
       * below the memory and does get that fresh wait; it costs one strict step
       * down each time, which is the same descent bound, and it was measured at
       * 57 resizes in half an hour against 24 for the alternation. */
      const repeat = latchMs > 0 && s.overgrow >= s.latchBand;
      latchMs = repeat ? Math.min(latchMs * 2, LATCH_MAX_MS) : LATCH_BASE_MS;
      latchBand = s.latchBand === 0 ? s.overgrow : Math.min(s.latchBand, s.overgrow);
      nowLatched = true;
      /* THE NEW WAIT IS SERVED FROM ZERO. Proven time added up toward some
       * earlier latch is not evidence about this one, and rule 7's commit below
       * clears both anyway on the decay this refusal is about; they are cleared
       * here as well so rule 6's floor cannot carry a stale sum into a pass that
       * reads it. */
      latchSince = 0;
      latchServed = 0;
    }
    want = 0;
  } else {
    const band = clampRows(r.bandRows);
    if (band <= s.overgrow) {
      /* Rule 4. The direction that gives rows back, and since 2026-08-20 it
       * needs TWO CONSECUTIVE READS THAT BOTH SEE A SMALLER BAND. See
       * `LockState.shrinkBand` for the measurement that put the pair rule here.
       *
       * THE SAFER OF THE TWO READINGS IS WHAT LANDS, so the pair can only ever
       * shrink by as much as BOTH reads agreed on. A tear that reads one row
       * short is cancelled by the next read, which sees the whole band again.
       *
       * AN ACTIONABLE STATE IS EXEMPT and lands in its own tick, because it is
       * a positive statement that there is no tail on the screen rather than a
       * measurement of one. A dialog held one read longer would be a question
       * drawn under the card's bottom edge. */
      const paired = r.scanSeq === s.shrinkSeq + 1 && s.shrinkSeq !== 0;
      if (r.actionable !== true && !paired) {
        return hold({
          ...s,
          refusedSince,
          growSince: 0,
          growSeq: 0,
          highWater: 0,
          provenSince,
          latchMs,
          latchSince,
          latchServed,
          latched: nowLatched,
          /* Re-recorded on every unpaired pass, so a dock publish or a veil
           * change replaying this same reading leaves the pair waiting on the
           * next real READ rather than satisfying it with a second visit. */
          shrinkBand: band,
          shrinkSeq: r.scanSeq,
        });
      }
      want = r.actionable === true ? band : Math.max(band, s.shrinkBand);
    } else if (nowLatched && band >= latchBand) {
      /* Rule 8 again, on the way up: the SMALLEST OVERGROW ever refused under
       * this pane and everything above it may not be re-applied while the
       * backoff is being served. A band below every refusal this pane has seen
       * is a different
       * fact about the remote and grows normally - and if it too is refused, the
       * memory descends to it, so the same band is never new twice. */
      return hold({
        ...s,
        refusedSince,
        growSince: 0,
        growSeq: 0,
        highWater: 0,
        provenSince,
        latchMs,
        latchSince,
        latchServed,
        latched: nowLatched,
      });
    } else if (r.dressed) {
      /* A DRESSED PANE IS NEVER GROWN. Nothing of its grid is painted, so there
       * is no conversation to make room for and the lane would be told about a
       * window the operator cannot see. It reaches rule 4 above on the way down,
       * so a pane that dresses while grown still comes home to its box. */
      return hold({
        ...s,
        refusedSince,
        growSince: 0,
        growSeq: 0,
        highWater: 0,
        provenSince,
        latchMs,
        latchSince,
        latchServed,
        latched: nowLatched,
      });
    } else {
      // Rule 5. A grow waits out the settle and lands at the window's high
      // water, so a draft growing line by line costs one SIGWINCH per settle.
      const since = s.growSince === 0 ? now : s.growSince;
      const seq = s.growSince === 0 ? r.scanSeq : s.growSeq;
      const high = Math.max(s.highWater, band);
      /* TIME AND A SECOND READING, both. `r.scanSeq` moves once per look at the
       * grid, unchanged answers included, so a dock publish or a global veil
       * change replaying this same stored reading with a later clock carries the
       * settle no further. That is what makes "two agreeing reads and a margin"
       * a true sentence rather than an intention. */
      if (now - since < GROW_SETTLE_MS || r.scanSeq <= seq) {
        return hold({
          ...s,
          refusedSince,
          growSince: since,
          growSeq: seq,
          highWater: high,
          provenSince,
          latchMs,
          latchSince,
          latchServed,
          latched: nowLatched,
        });
      }
      want = high;
      /* The pending window is CARRIED, not cleared, until the resize actually
       * goes out. If the rate floor below refuses this pass, clearing it here
       * would make the next reading serve a fresh settle and the decision would
       * never land. */
      growSince = since;
      growSeq = seq;
      highWater = high;
    }
  }

  // Rule 1. A zero row delta is not a resize, whatever produced it.
  if (want === s.overgrow) {
    return hold({
      ...s,
      refusedSince,
      growSince: 0,
      growSeq: 0,
      highWater: 0,
      provenSince,
      latchBand,
      latchMs,
      latchSince,
      latchServed,
      latched: nowLatched,
    });
  }

  /* Rule 6. The rate floor, and the latest decision applies when it expires -
   * which is why the pending window above is held rather than dropped. Rule 4's
   * direction is the safe one, so a shrink the floor delays still applies AT
   * the floor and never later. */
  if (s.lastResize !== 0 && now - s.lastResize < RESIZE_MIN_MS) {
    return hold({
      ...s,
      refusedSince,
      growSince,
      growSeq,
      highWater,
      provenSince,
      latchBand,
      latchMs,
      latchSince,
      latchServed,
      latched: nowLatched,
    });
  }

  // Rule 7. And the cap is absolute, whatever any scanner ever returns.
  const overgrow = clampRows(want);
  return {
    state: {
      overgrow,
      highWater: 0,
      growSince: 0,
      growSeq: 0,
      refusedSince,
      lastResize: now,
      /* WHEN THIS PANE LAST GREW, which is the only clock rule 8 reads. A decay
       * or a shrink leaves it where it was: a refusal that follows a SHRINK is
       * not evidence about any band we asked for. */
      grewAt: overgrow > s.overgrow ? now : s.grewAt,
      /* THE HEIGHT IS NEW, SO NOTHING HAS PROVEN AT IT YET. Every resize this
       * pane sends clears the run, in both directions and for a shrink too: the
       * question rule 8 asks is about the height the grid is standing at when
       * the refusal decays it, and a shrink is a different height from the one
       * the remote proved. That is what keeps the shrink-then-refuse
       * construction latching. */
      provenSince: 0,
      latchBand,
      latchMs,
      /* A resize ends the run at the un-grown height by definition, in both
       * directions: growing leaves that height, and decaying to it starts a
       * fresh run on the next proven reading. */
      latchSince: 0,
      /* AND THE PROVEN TIME ADDED UP GOES WITH IT, for the same reason: the sum
       * is about the pane sitting at its box while the latch that binds now is
       * served, and this resize either left that height or ended that latch. */
      latchServed: 0,
      latched: nowLatched,
      /* THE PAIR IS SPENT BY THE RESIZE IT AUTHORISED. Carrying it would let a
       * later tear at the same band ride a memory whose own shrink already
       * landed, which is one read of evidence for two resizes. */
      shrinkBand: 0,
      shrinkSeq: 0,
    },
    targetRows: r.boxRows + overgrow,
  };
}
