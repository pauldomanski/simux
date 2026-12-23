/* The chrome veil's state, and the scans behind it.
 *
 * Three things live here and nowhere else:
 *
 *   1. The operator's veil setting - "hide the remote TUI's bottom chrome".
 *      One boolean for the whole app, because the veil is a way of looking at
 *      every lane, not a property of one pane. Runtime-only: persisting it is
 *      a store/persist change this branch may not make, so a relaunch starts
 *      at the default (hidden, which is the surface the operator asked for).
 *
 *   2. The latest chrome scan per PTY. TerminalPane is the only writer (it
 *      owns the xterm buffers); the composer dock is the reader. The dock must
 *      never reach into a terminal's buffer itself - two readers of one grid
 *      with two copies of the rules is how the pane and the dock would come to
 *      disagree about what is on screen. The scan's STATUSLINE is published
 *      through a per-pane settle hold (see {@link holdStatusline}), so every
 *      reader sees the same held truth.
 *
 *   3. The latest VEIL STATE per PTY: is the pane clipping, and when it is
 *      not, which refusal is in force. Published by the pane rather than
 *      derived by the dock, because `capped` and `dockBound` have no
 *      expression in the scan - a surface that cannot see its own refusal
 *      cannot report it, and a hidden band that goes silent is banned
 *      (baton/ROW-VEIL-decision.md section 8, law 9).
 *
 * Everything the last two of those keep per PTY - the scan, the read count and
 * clock, the veil state, the statusline hold and the grace clocks the hold is
 * measured against - lives in ONE record per pty id (see {@link VeilRecord}),
 * so a disposed terminal is forgotten in a single delete and no clock can be
 * left behind for the next lane to inherit.
 *
 * Subscription is one channel and a version counter, the shape
 * `useSyncExternalStore` wants. Every mutation bumps the version; readers
 * re-read whatever slice they care about.
 */

import { resetKeptReadingsForTest } from './laneKeptReading';
import {
  chromeActionable, chromeAsksOperator, chromeCopyMode, type ChromeScan, type CliInputRows,
  isFooterHint, isPrompt, isRightAlignedHint, isRule, liveWallNote,
} from './chrome';
import { codexActionable } from './codexChrome';
import { scanAccountTrouble } from './accountTrouble';

let veil = true;
let version = 0;

/** The accepted crop and the frame geometry that proved it. */
export interface ProvenCrop {
  cols: number;
  gridRows: number;
  boxRows: number;
  chromeRows: number;
  tailRows: number;
  tailBandRows: number;
  blankTailRows: number;
}

/**
 * ONE PANE'S WHOLE LIFE IN THIS STORE, in one record per pty id.
 *
 * There were eight maps here, every one of them keyed by the same pty id: the
 * scan, the read count, the read clock, the veil state, the statusline hold,
 * the resize transition, the typing transition and the tail's grace mark.
 * They had to be created, advanced and DELETED in step with one another, and
 * the step was hand written at three seams - the scan publish, the veil
 * publish and `dropScan`. Nothing in the module reads one of those maps
 * against another, so nothing could notice when they fell out of step: a map
 * added to the set and forgotten in `dropScan` would leave a fresh lane
 * reusing a dead lane's pty id inheriting whichever clock was left behind,
 * and it would look exactly like a working store.
 *
 * So one record holds the lot, and forgetting a pane is one `records.delete`.
 * That is the whole of the cleanup contract now: a field added to this record
 * is dropped with the record on the day it is added, with nobody having to
 * remember to say so.
 *
 * The defaults live in {@link newRecord} instead of in a `??` at each read
 * site, and they are the same defaults the maps carried. Runtime only, as
 * before: none of this is persisted, and a relaunch starts every pane fresh.
 */
interface VeilRecord {
  cliHidden?: boolean;
  cliAvailable?: boolean;
  /** The published scan, or null before the first one lands. Null and
   *  `rows: 0` are different claims; see {@link paneScan}. */
  scan: ChromeScan | null;
  /** How many times this pty's grid has been READ, whatever the read said and
   *  whether or not the answer changed. See {@link paneScanSeq}. */
  reads: number;
  /** WHEN this pty's grid was last read, whatever the read said, or 0 before
   *  the first read. See {@link paneScanAt}. */
  readAt: number;
  /** This pane's statusline publish policy. See {@link holdStatusline}. */
  hold: StatuslineHold;
  /** The pane's own veil verdict, or null before the first publish. See
   *  {@link publishVeilState}. */
  veilState: VeilState | null;
  /** When this pane's grid last actually changed size, or 0 for never. See
   *  {@link noteStatuslineTransition}. */
  transitionAt: number;
  /** When this pane last wrote its own input bytes to its lane, or 0 for
   *  never. See {@link noteStatuslineTyping}. */
  typedAt: number;
  /** True after a pane input receipt while scans keep proving its composer. */
  inputPending: boolean;
  /** When this pty last had a PROVEN read of the tail, or 0 for never. It is
   *  the clock {@link RELAY_GRACE_MS} is measured from. */
  tailSeenAt: number;
  /** Last crop accepted by the pane paint, bounded to its proving geometry. */
  provenCrop: ProvenCrop | null;
  /** When the CURRENT published statusline reading landed, or 0 before the
   *  first one. The clock {@link statuslineSettled} reads: a reading that has
   *  stood this long with no candidate against it was re-read unchanged, or
   *  nothing on the grid moved, and either way it is the row the lane is
   *  showing and not a mid-repaint tear. */
  publishedAt: number;
  /** True once this pane's readers were woken for the current reading's
   *  settle, so a stable row wakes them once and not on every read. */
  settledAnnounced: boolean;
  

  heldMirror: string | null;
  heldMark: string | null;
}

const records = new Map<string, VeilRecord>();
const subs = new Set<() => void>();
/** A scan subscriber is told whether the change is URGENT: a pane started or stopped asking a question, or its record was
 *  cut. A reading that only repeated or moved something else is not, and a subscriber that can wait a frame may. */
const scanSubs = new Set<(urgent?: boolean) => void>();

/** A pane the store has never heard from.
 *
 *  Every default here is load bearing. The clocks start at 0 so an unset clock
 *  is always in the past and no pane owes a quiet it never earned; the scan
 *  and the veil state start null because "nothing has looked yet" is a
 *  different answer from any reading; the hold starts at HOLD_START so a fresh
 *  lane publishes its first bar at once rather than waiting out a policy built
 *  for repaints it has never had. */
function newRecord(): VeilRecord {
  return {
    scan: null,
    reads: 0,
    readAt: 0,
    hold: HOLD_START,
    veilState: null,
    transitionAt: 0,
    typedAt: 0,
    inputPending: false,
    tailSeenAt: 0,
    provenCrop: null,
    publishedAt: 0,
    settledAnnounced: false,
    heldMirror: null,
    heldMark: null,
  };
}

/** The record a WRITER works on, created on first use.
 *
 *  Readers must never come through here. A reader that created a record would
 *  hold a pane nothing has ever published for, and every such read would leave
 *  behind an entry `dropScan` is never called for, because the pane it names
 *  may not exist at all. Readers take `records.get` and fall back to the same
 *  defaults {@link newRecord} states. */
function writableRecord(ptyId: string): VeilRecord {
  let rec = records.get(ptyId);
  if (!rec) {
    rec = newRecord();
    records.set(ptyId, rec);
  }
  return rec;
}



const RELAY_GRACE_MS = 30_000;

/** A non-actionable statusline change must remain stable this long to repaint. */
export const STATUSLINE_SETTLE_MS = 500;



export const STATUSLINE_TRANSITION_MS = 1_200;

/** The quiet after pane input during which the veil follows the grid bottom. */
export const PANE_INPUT_SETTLE_MS = STATUSLINE_TRANSITION_MS;

/** The resize choke point's note: this pane's grid just changed size, so
 *  mid-rewrap statusline reads are expected for the transition window. */
export function noteStatuslineTransition(ptyId: string, now = Date.now()): void {
  if (ptyId) writableRecord(ptyId).transitionAt = now;
}



export function noteStatuslineTyping(
  ptyId: string,
  now = Date.now(),
  draftPending = true,
): void {
  if (!ptyId) return;
  const rec = writableRecord(ptyId);
  rec.typedAt = now;
  rec.inputPending = draftPending;
  bump(ptyId);
}

/** A scan that says the composer still owns the pane bottom. */
function activeComposer(scan: ChromeScan | null): boolean {
  if (!scan || chromeActionable(scan) || codexActionable(scan)) return false;
  return scan.composer === 'draft'
    || scan.composer === 'ambiguous'
    || scan.composerCovered === true;
}

/** True while input or its active composer still owns the pane bottom. */
export function paneInputYielding(ptyId: string, now = Date.now()): boolean {
  const rec = ptyId ? records.get(ptyId) : undefined;
  if (!rec) return false;
  return rec.inputPending
    || (rec.typedAt !== 0 && now - rec.typedAt < PANE_INPUT_SETTLE_MS);
}



export function paneTypingLive(ptyId: string, now = Date.now()): boolean {
  const rec = ptyId ? records.get(ptyId) : undefined;
  if (!rec) return false;
  return rec.typedAt !== 0 && now - rec.typedAt < PANE_INPUT_SETTLE_MS;
}

/* A change with a pty bumps that pty's own version as well, and a change with none (the veil switch, the test reset)
 * bumps the shared epoch every pty's version includes. A reader that watches one pane subscribes as before, but takes its
 * snapshot from {@link veilVersionFor}, so another pane's scan wakes the subscription and finds nothing new to draw. */
const ptyVersions = new Map<string, number>();
let epoch = 0;

function bump(ptyId?: string): void {
  version += 1;
  if (ptyId) ptyVersions.set(ptyId, (ptyVersions.get(ptyId) ?? 0) + 1);
  else epoch += 1;
  subs.forEach((cb) => cb());
}

/** Is the veil on - should proven chrome be hidden? */
export function chromeVeilOn(): boolean {
  return veil;
}

export function setChromeVeil(on: boolean): void {
  if (veil === on) return;
  veil = on;
  bump();
}

/** The latest scan for this PTY, or null before the first one lands. Null and
 *  `rows: 0` are different claims: null means "nothing has looked yet",
 *  `rows: 0` means "something looked and found no chrome it could prove". */
export function paneScan(ptyId: string): ChromeScan | null {
  return (ptyId && records.get(ptyId)?.scan) || null;
}

/** Remember a crop only after the pane paint accepts its proof. */
export function rememberProvenCrop(ptyId: string, crop: ProvenCrop): void {
  if (!ptyId) return;
  writableRecord(ptyId).provenCrop = crop;
}

/** A rebind can invalidate frame geometry without ending the PTY's readings. */
export function invalidateScanCrop(ptyId: string): void {
  const rec = records.get(ptyId);
  if (!rec) return;
  rec.provenCrop = null;
  rec.tailSeenAt = 0;
  if (!rec.scan) return;
  rec.scan = { ...rec.scan, rows: 0, bandRows: 0, tailRows: 0, tailBandRows: 0,
    retainedTailRows: 0, retainedTailBandRows: 0, cliInput: undefined,
    composerCovered: false, ruleLabel: null, reason: 'no-closing' };
  scanSubs.forEach((cb) => cb());
  bump(ptyId);
}

/** The last accepted crop for this PTY, or null before one is proven. */
export function paneProvenCrop(ptyId: string): ProvenCrop | null {
  return (ptyId && records.get(ptyId)?.provenCrop) || null;
}

/**
 * HOW MANY TIMES THIS PTY'S GRID HAS BEEN LOOKED AT. Monotonic, one per
 * {@link publishScan}, including the ones whose answer was identical.
 *
 * A COUNT OF READS, NOT OF CHANGES, and the two consumers both need the first.
 *
 *   - The pane lock's grow settle claims "two agreeing reads and a margin"
 *     (`lib/paneLock`, GROW_SETTLE_MS). Without this, a dock publish or a global
 *     veil change re-runs `applyVeil` with a LATER CLOCK over the SAME stored
 *     reading, and the settle is satisfied by one read plus an unrelated event.
 *     Gating the grow on this number moving makes the sentence true.
 *   - The clip's lag term needs to know whether the grid has been re-read since
 *     the pane's own resize moved it (`applyVeil`).
 *
 * Both are about the ACT of reading, which is why a deduped scan still counts:
 * the grid was read, and the answer agreeing with the last one is the evidence,
 * not the absence of it.
 */
export function paneScanSeq(ptyId: string): number {
  return (ptyId && records.get(ptyId)?.reads) || 0;
}

/**
 * WHEN THIS PTY'S GRID WAS LAST LOOKED AT, or null before the first look.
 *
 * The sibling of {@link paneScanSeq} and stamped in the same place, BEFORE the
 * dedupe, for the same reason: an unchanged answer is still a fresh look at the
 * grid, and a reader that only learned about the changed ones would call a
 * stable screen unwatched.
 *
 * ITS ONE CONSUMER IS THE ATTENTION SUPPRESSION (`lib/attention.agentAsking`).
 * A seat whose own MOUNTED pane was scanned a moment ago and found NOT
 * actionable has better evidence about that screen than a marker written on
 * another machine, so the marker is suppressed for that seat. The whole rule
 * turns on "a moment ago", which is what this answers: a pane that has stopped
 * publishing (unmounted, or an xterm the viewport no longer intersects) ages
 * out of the window on its own and stops suppressing anything.
 */
export function paneScanAt(ptyId: string): number | null {
  return (ptyId && records.get(ptyId)?.readAt) || null;
}

/** TerminalPane publishes here after each (debounced) scan. Unchanged results
 *  are dropped without a bump, because the scanner runs on every render burst
 *  and the dock must not re-render at the terminal's frame rate. */
export function publishScan(ptyId: string, scan: ChromeScan, now = Date.now()): void {
  if (!ptyId) return;
  const rec = writableRecord(ptyId);
  /* COUNTED BEFORE THE DEDUPE, and that is the whole point of the counter: an
   * UNCHANGED answer is still a fresh look at the grid, and it is exactly the
   * evidence the pane lock's grow settle needs (see `paneScanSeq`). Counting
   * after the dedupe would make a stable band look like one read forever. */
  rec.reads += 1;
  rec.readAt = now;
  

  if (!activeComposer(scan) && scan.rows > 0) rec.inputPending = false;
  const prev = rec.scan;
  const next = withGrace(rec, prev, scan, now);
  

  if (!rec.settledAnnounced && statuslineSettled(ptyId, now)) {
    rec.settledAnnounced = true;
    bump(ptyId);
  }
  if (prev && sameScan(prev, next)) {
    scanSubs.forEach((cb) => cb(false));
    return;
  }
  rec.scan = next;
  /* Account trouble coming or going is urgent too (lib/accountTrouble): the limit chooser is no question for him now, and
   * its red dot, like a lapsed sign in's, must reach the rail as fast as a question's yellow does. */
  const urgent = chromeAsksOperator(prev) !== chromeAsksOperator(next)
    || scanAccountTrouble(prev) !== scanAccountTrouble(next);
  scanSubs.forEach((cb) => cb(urgent));
  bump(ptyId);
}

/* ---------- hold and confirm: the statusline's publish policy ----------
 *
 * Built for dmux-round-logs/statusline-hold-brief.md off the measured finding
 * in dmux-round-logs/statusline-flicker-investigation.md: a scan tick that
 * lands while tmux is mid-repaint of the wrapped statusline band can read a
 * lawful-looking row NEITHER real frame printed. The parse rails cannot
 * refuse it, because the minimal phantom is byte identical to a row the
 * script can print, so the cure sits here, at the one seam where the scan
 * result is published, per pane: a changed reading is published only after it
 * remains byte-identical for `STATUSLINE_SETTLE_MS`. A value that flaps inside
 * that window never reaches the operator. */

/** One pane's hold state. Pure data: {@link holdStatusline} maps a state and
 *  a reading to the next state, and `published` is the whole of what readers
 *  see. */
export interface StatuslineHold {
  /** The last confirmed reading: what every consumer is shown. Null is "no
   *  bar on screen". */
  published: string | null;
  /** True once a non-null reading has ever been published for this pane. Only
   *  the FIRST ever non-null reading skips the confirm, so a fresh lane shows
   *  its bar on its first tick instead of waiting out a policy built for
   *  repaints it has never had. */
  primed: boolean;
  /** The changed reading being timed, when there is one. Boxed because null is
   *  a reading here and no candidate must remain a different fact. */
  candidate: { reading: string | null; since: number } | null;
}

/** The state a pane starts in: nothing published, nothing pending. */
export const HOLD_START: StatuslineHold = { published: null, primed: false, candidate: null };

/**
 * One scan tick against the hold. Pure and exported so the tear sweep can
 * drive every one of its mid-repaint frames through the same policy this
 * seam runs live (tests/statuslineTearSweep.test.ts).
 *
 * The policy, exactly:
 *   - the first ever non-null reading publishes at once;
 *   - a reading equal to the published one keeps it and drops any candidate;
 *   - a changed non-null reading is held as the candidate while the confirmed
 *     reading stays published, then lands after byte-equal reads span the
 *     settle window;
 *   - a null reading never replaces a good reading while the PTY is attached;
 *   - an actionable state bypasses the window and publishes in this tick.
 *
 * Equality is byte equality on the whole mirror string, so everything a
 * consumer derives from the mirror (the read, the seat, the segments) holds
 * with it.
 */
export function holdStatusline(
  prev: StatuslineHold,
  reading: string | null,
  now = Date.now(),
  actionable = false,
  /** No changed reading may LAND before this clock, however stable it has
   *  been: the pane's own resize transition (see STATUSLINE_TRANSITION_MS).
   *  0, the default, is the policy exactly as it always was. Candidates are
   *  still tracked through the quiet, so a real change lands the moment the
   *  quiet ends without waiting a fresh settle from zero. */
  quietUntil = 0,
): StatuslineHold {
  if (actionable) {
    return {
      published: reading,
      primed: prev.primed || reading !== null,
      candidate: null,
    };
  }
  if (reading === null && prev.primed && prev.published !== null) {
    /* A missing row on an attached pane is not evidence that the last good
     * reading stopped being true. Tab switches, repaint gaps and parked panes
     * all produce this frame. The transport exit drops the whole record, and
     * an actionable screen clears it through the branch above. */
    return prev.candidate === null ? prev : { ...prev, candidate: null };
  }
  if (!prev.primed) {
    // Nothing has ever been published. A null reading changes nothing: the
    // pane has never shown a bar, so there is nothing to hold or take away.
    if (reading === null) return prev;
    return { published: reading, primed: true, candidate: null };
  }
  if (reading === prev.published) {
    // The tick agrees with what is shown. Dropping the candidate here is what
    // makes an A B A tear end with B never published.
    return prev.candidate === null ? prev : { ...prev, candidate: null };
  }
  if (prev.candidate !== null && reading === prev.candidate.reading) {
    if (now - prev.candidate.since >= STATUSLINE_SETTLE_MS && now >= quietUntil) {
      return { published: reading, primed: true, candidate: null };
    }
    return prev;
  }
  return { ...prev, candidate: { reading, since: now } };
}

/**
 * The publish policy between the scanner and every reader: the statusline
 * goes through the elapsed settle hold, the tail rides a short wall-clock grace.
 *
 * Two policies, not one, because the two lines fail differently. The
 * statusline is rewritten in place, so a mid-repaint read can be a lawful
 * looking splice of two frames and must be CONFIRMED before it is shown. The
 * tail is only ever absent from a scan that could not prove the chrome, never
 * spliced (the tear sweep reads the shells and mode rows identically through
 * every torn frame), so carrying it briefly is enough.
 */
function withGrace(
  rec: VeilRecord,
  prev: ChromeScan | null,
  scan: ChromeScan,
  now: number,
): ChromeScan {
  let out = scan;

  /* THE HOLD LANDS HERE, once per pane, upstream of the dedupe: every tick
   * advances the state, an unchanged answer included, because elapsed stability
   * needs a later read of the same bytes. The held value covers the WHOLE
   * statusline reading - the mirror string the parser consumes and everything
   * derived from it (the read, the seat, the segments) - because every
   * consumer derives those from `scan.statusline` and from nothing else.
   * New tail readings need no settle delay: the tear sweep proved they never
   * drift through a torn repaint. Missing Claude mode rows keep their last
   * reading below, independently of the crop's proof and grace period. */
  const actionable = chromeActionable(scan) || codexActionable(scan);
  /* WHAT BYPASSES THE HOLD, ENUMERATED (r16 finding P2-3). The hold exists
   * for routine readings, because a mid-repaint splice can fake any of them:
   * a model word, an account, a headroom figure, an absence. Three classes
   * may not wait it out, and each is listed with its reason:
   *
   *   1. THE FIRST EVER READING (`primed` in holdStatusline): a fresh lane
   *      has no repaint history to distrust, and making it wait shows the
   *      operator absence language about a lane that answered.
   *   2. AN ACTIONABLE DIALOG (`actionable` here): a question on screen is
   *      the operator's NOW, and the grammar that proved it is positive
   *      scanner proof, not a splice.
   *   3. A LIVE USAGE WALL (`wallEmergency` below): the wall banner rides
   *      `notes`, which are never held, but the dock judges it spent AGAINST
   *      THE PUBLISHED MIRROR (`spentWallNote`). During the resize quiet a
   *      genuine wall therefore arrived beside a held healthy reading and
   *      was filtered off the DOM as stale: an emergency suppressed for the
   *      length of the window. THE DOOR NEEDS POSITIVE EVIDENCE (r17 finding
   *      P2-1): "not refuted" let a STALE banner beside a null or torn
   *      statusline publish the uncertain mirror at once and stand itself up
   *      as a current emergency, so the bypass now demands the banner AND a
   *      same-scan statusline that CORROBORATES it - parsed, unrefused, and
   *      proving a window at the wall (`liveWallNote`). On null, torn or cut
   *      evidence the hold holds like any routine reading, the banner keeps
   *      riding the ordinary note path, and a real wall beside a readable
   *      walled statusline still publishes in its own tick - the note and
   *      the mirror describing the same moment, which is r16 P2-3 kept.
   *
   * Everything else holds: no other fault class is knowable from one scan
   * in a way a splice cannot fake, and none of them is an emergency. */
  const wallEmergency = !actionable && scan.notes.some(
    (row) => liveWallNote(row, scan.statusline),
  );
  /* A continued composer cut by this app's own pane bottom is not new lane
   * evidence. Feed the last published mirror back through the same hold, so
   * the hold state and every consumer keep one reading without a parallel
   * cache. A true bottom fault is not marked by the scanner and follows the
   * ordinary absence clock. */
  const statusline = scan.composerCovered
    ? prev?.statusline ?? null
    : scan.statusline;
  const held = holdStatusline(
    rec.hold,
    /* A dialog can be painted over a stale statusline region. The actionable
     * grammar proves the question, not that old mirror, so the dock clears the
     * mirror in the same tick instead of publishing a stale account. */
    actionable ? null : statusline,
    now,
    actionable || wallEmergency,
    

    Math.max(rec.transitionAt, rec.typedAt) + STATUSLINE_TRANSITION_MS,
  );
  if (held.published !== rec.hold.published) {
    rec.publishedAt = now;
    rec.settledAnnounced = false;
  }
  rec.hold = held;
  if (out.statusline !== held.published) {
    out = { ...out, statusline: held.published };
  }

  /* An unreadable frame has no newer composer fact. Keep the last positive
   * reading until a later frame proves a different state or the PTY is
   * dropped. This lets a parked lane's proven empty composer remain usable
   * by reply delivery without turning an unknown frame into a fresh claim. */
  if (!actionable && scan.composer === 'unknown'
    && prev?.composer && prev.composer !== 'unknown') {
    out = { ...out, composer: prev.composer };
  }

  /* Known Claude dialogs, Codex approval and copy history carry positive
   * scanner proof despite having no chrome tail. Their exact question, command,
   * or pager takes the dock in this tick. */
  const hasTail = scan.rows > 0;
  if (hasTail) {
    rec.tailSeenAt = now;
  } else if (!actionable && prev
    && (scan.composerCovered === true || now - rec.tailSeenAt < RELAY_GRACE_MS)) {
    /* `mark` travels with the TAIL and not with the statusline, because like
     * the tail it is only ever read from a PROVEN chrome (see scanChrome: the
     * label is lifted past every refusal, and NO_TAIL nulls it on all of them).
     * It was missing from this list once, and the ULTRACODE pill blinked out and
     * back inside the very 4s grace that exists because the operator called the
     * bars "very glitchy... popping in and out", while the rest of the row held
     * still. `notes` travels with the tail for the same reason: it is only ever
     * read from a proven chrome, and the dock now draws it. */
    out = {
      ...out,
      shells: prev.shells, mode: scan.mode ?? prev.mode, tasks: prev.tasks, notes: prev.notes,
      mark: prev.mark,
      ruleLabel: prev.ruleLabel,
      /* `bandRows` travels with the tail for the same stated reason as `mark`
       * and `notes`: it is only ever read from a PROVEN chrome, and every
       * refusal path nulls it through NO_TAIL. It is carried so an unchanged
       * band does not churn the dock through `sameScan`, and for nothing else.
       *
       * HISTORICAL, corrected 2026-08-17 in the pane lock's round two: this used
       * to say "it is also the one field on this list a RESIZE reads, so the
       * grace's own limit matters here: past four seconds the absence is real,
       * `bandRows` falls to 0 with the rest of the tail, and the pane lock's
       * refusal clock starts." Both halves were false, and the second one by
       * four seconds. THE RELAYED BAND IS DEAD TO THE LOCK: `applyLock` gates on
       * `proven`, which is `scan.rows > 0`, and `rows` is the one field this
       * grace never carries (see the header two screens up, and the RELAY_GRACE
       * comment's own last paragraph). So on every tick this branch runs the
       * reading is ALREADY unproven, `nextOvergrow` takes its refusal branch on
       * that very tick, and THE REFUSAL CLOCK STARTS AT THE FIRST REFUSED SCAN.
       * The overgrow decays about three seconds before this grace expires. The
       * "fix" the old sentence invited - gating `proven` on `bandRows` instead
       * of `rows` - would let a relayed band drive a resize across a refusal,
       * which is the one thing the lock may never do. */
      bandRows: prev.bandRows,
      /* `tailBandRows` travels with `bandRows` because it is the same kind of
       * fact measured over a shorter run of rows: a HEIGHT read only from a
       * proven chrome, nulled by NO_TAIL on every refusal, carried so an
       * unchanged tail does not churn the dock through `sameScan`. `tailRows`
       * is deliberately NOT carried, for the reason `rows` is not: it is a
       * DISTANCE to a grid's bottom that the clip acts on, and a distance
       * relayed across a scan that proved nothing would hide rows off a screen
       * nobody read. */
      tailBandRows: prev.tailBandRows,
    };
  }

  // Claude's footer can leave the grid while its input box still proves.
  // Absence is no new mode, even after the crop grace expires. A fresh mode
  // takes immediately, including one recovered from a refused tail. Dialogs,
  // copy history and PTY disposal keep their existing clearing behavior.
  if (!actionable && !scan.copyMode && scan.mode === null
    && prev?.mode && /^[⏵⏸]/u.test(prev.mode.trim())) {
    out = { ...out, mode: prev.mode };
  }
  return out;
}

/** Field by field, and EVERY field.
 *
 *  This comparison is the drop rule for a scanner that runs at the terminal's
 *  frame rate, so a field it does not look at is a field whose changes never
 *  reach the dock. When the shells row and the monitor list joined the scan,
 *  a comparison that still checked three fields would have relayed the first
 *  shells row the pane ever drew and then frozen it there.
 *
 *  `mark` is the field that proved the rule, and it is compared below. It was
 *  missing here once, so a lane LEAVING ultracode published a scan identical to
 *  the last one except in that field, this function said "same", and the pill
 *  stayed lit over a lane that had dropped the mode. Add a field to ChromeScan,
 *  add it here.
 *
 *  `notes` WAS the one exception, while nothing drew it. The composer dock now
 *  relays it on the strip's lower line, so the day this comment warned about
 *  has come and the field is compared here and carried through `withGrace`
 *  with the rest of the tail - both at once, exactly as that warning
 *  required. */
function sameScan(a: ChromeScan, b: ChromeScan): boolean {
  return (
    JSON.stringify(a.cliInput) === JSON.stringify(b.cliInput) &&
    a.rows === b.rows &&
    a.bandRows === b.bandRows &&
    a.tailRows === b.tailRows &&
    a.tailBandRows === b.tailBandRows &&
    a.retainedTailRows === b.retainedTailRows &&
    a.retainedTailBandRows === b.retainedTailBandRows &&
    a.statusline === b.statusline &&
    a.shells === b.shells &&
    a.mode === b.mode &&
    a.mark === b.mark &&
    a.ruleLabel === b.ruleLabel &&
    a.reason === b.reason &&
    

    a.composer === b.composer &&
    a.family === b.family &&
    a.queued === b.queued &&
    a.usageLimit?.period === b.usageLimit?.period &&
    a.usageLimit?.reset === b.usageLimit?.reset &&
    a.composerCovered === b.composerCovered &&
    chromeActionable(a) === chromeActionable(b) &&
    /* THE LANE'S OWN EXIT CHOOSER (14 Oct 2026) can replace a question of his
     * while `actionable` stays true, and the attention readers ask this field
     * (ChromeScan.laneExit), so a comparison blind to it could keep the flash. */
    (a.laneExit === true) === (b.laneExit === true) &&
    /* The rule this comment block states, kept: entering tmux copy mode at
     * offset zero changes ONLY this field, so a comparison blind to it would
     * dedupe the flip away and ⌃C's cancel would gate on a stale scan. */
    chromeCopyMode(a) === chromeCopyMode(b) &&
    a.tasks.length === b.tasks.length &&
    a.tasks.every((t, i) => t === b.tasks[i]) &&
    a.notes.length === b.notes.length &&
    a.notes.every((n, i) => n === b.notes[i]) &&
    

    sameChoices(a, b) &&
    /* THE DIALOG'S OWN WORDS ARE PART OF IT TOO (the CLI never shows by itself,
     * 13 Oct 2026): a second request with the same Yes and No under new words
     * changes only this field, and the chat's request card would quote the
     * first request's words over the second one's choices. */
    sameDialogLines(a, b)
  );
}

/** The dialog's own words of two scans, compared row by row. Absent and empty
 *  are one state, as they are on the field itself. */
function sameDialogLines(a: ChromeScan, b: ChromeScan): boolean {
  const x = a.dialogLines ?? [];
  const y = b.dialogLines ?? [];
  return x.length === y.length && x.every((row, i) => row === y[i]);
}

/** The chooser rows of two scans, compared value by value. Absent and empty
 *  are one state here as they are on the field itself. */
function sameChoices(a: ChromeScan, b: ChromeScan): boolean {
  const x = a.choices ?? [];
  const y = b.choices ?? [];
  return x.length === y.length
    && x.every((c, i) => c.n === y[i].n && c.label === y[i].label && c.selected === y[i].selected);
}

/* ---------- the veil's own state, beside the scan it is drawn from ----------
 *
 * The pane knows things about the veil that the dock cannot derive from the
 * scan and must not invent: whether the clip is actually applied, whether it
 * was refused for leaving too little visible, and whether the dock's top edge
 * rather than the chrome decided the boundary. Published here so the strip can
 * say WHICH refusal is in force whenever the operator has the veil on and the
 * pane is showing the raw grid. */

export interface VeilState {
  /** The pane is clipping. False means the operator is seeing the raw grid. */
  clipped: boolean;
  /** Chrome rows removed, and only ever the CHROME's tally. 0 with `clipped`
   *  true is one of two things and `dockBound` tells them apart: the dock set
   *  the edge, or the pane is DRESSED - painted away whole, with nothing proven
   *  that counting the grid as chrome would not be inventing. */
  hiddenRows: number;
  /** The veil refused because clipping would have left under MIN_VISIBLE_ROWS. */
  capped: boolean;
  /** The dock's top, not the chrome, is where the flow ends. */
  dockBound: boolean;
  /** The buffer is not the alternate screen, so the scanner's premises do not
   *  hold and the veil declines to have an opinion. */
  offAltScreen: boolean;
}

function sameVeilState(a: VeilState, b: VeilState): boolean {
  return (
    a.clipped === b.clipped &&
    a.hiddenRows === b.hiddenRows &&
    a.capped === b.capped &&
    a.dockBound === b.dockBound &&
    a.offAltScreen === b.offAltScreen
  );
}

/** TerminalPane publishes here after each veil pass. Same dedupe and version
 *  discipline as {@link publishScan}: the veil is recomputed on every scan
 *  tick and the dock must not re-render at the terminal's frame rate. */
export function publishVeilState(ptyId: string, state: VeilState): void {
  if (!ptyId) return;
  const rec = writableRecord(ptyId);
  const prev = rec.veilState;
  if (prev && sameVeilState(prev, state)) return;
  rec.veilState = state;
  bump(ptyId);
}

/** The latest veil state for this PTY, or null before the first publish. */
export function paneVeilState(ptyId: string): VeilState | null {
  return (ptyId && records.get(ptyId)?.veilState) || null;
}

/** A disposed terminal's scan goes with it, so the dock cannot go on relaying
 *  a statusline from a lane that no longer exists. The veil state goes too:
 *  a raw-pane note about a dead pane would be a claim about a screen nobody
 *  is rendering. */
/** True while this pane's hold carries an unconfirmed candidate: the last
 *  scan nominated a CHANGED reading and no scan has confirmed or displaced it
 *  yet. TerminalPane uses this to arm one bounded confirming scan, because the
 *  scanner is render driven and a change exposed by the LAST render of a burst
 *  would otherwise wait, unbounded, for an unrelated render (Codex hold round
 *  1, P1: a stale held reading survived 10 seconds of quiet). */
export function holdPending(ptyId: string): boolean {
  return (records.get(ptyId)?.hold ?? HOLD_START).candidate !== null;
}

/** The dock's note that a figure parsed out of this pane's published mirror:
 *  the mirror and the rule mark it was read beside, stamped together so the
 *  two are only ever drawn together (see ComposerDock, THE HELD FRAME). */
export function rememberHeldFrame(ptyId: string, mirror: string, mark: string | null): void {
  if (!ptyId) return;
  const rec = writableRecord(ptyId);
  rec.heldMirror = mirror;
  rec.heldMark = mark;
}

/** The held frame for this pane, or nulls before the first parsed mirror. */
export function heldFrame(ptyId: string): { mirror: string | null; mark: string | null } {
  const rec = ptyId ? records.get(ptyId) : undefined;
  return { mirror: rec?.heldMirror ?? null, mark: rec?.heldMark ?? null };
}

/** When this pane's CURRENT published statusline reading landed, or 0 when
 *  nothing is published. The dock arms its own settle wake off this clock. */
export function statuslinePublishedAt(ptyId: string): number {
  const rec = ptyId ? records.get(ptyId) : undefined;
  if (!rec || rec.hold.published === null) return 0;
  return rec.publishedAt;
}



export function statuslineSettled(ptyId: string, now = Date.now()): boolean {
  const rec = ptyId ? records.get(ptyId) : undefined;
  if (!rec || rec.hold.published === null || rec.hold.candidate !== null) return false;
  return rec.publishedAt !== 0 && now - rec.publishedAt >= STATUSLINE_SETTLE_MS;
}

/**
 * A disposed terminal is forgotten WHOLE, in one delete.
 *
 * Everything this pane ever accumulated hangs off its record, so there is no
 * list to keep in step here and no way to drop the scan while leaving a clock
 * behind. That used to be eight deletes and the risk that ran with them: the
 * hold must go, because a fresh lane reusing this pty id has to publish its
 * first bar at once rather than inherit a dead lane's confirm state, and the
 * two transition clocks must go with it, because a fresh lane owes no quiet
 * to a dead one's resize or typing.
 *
 * THE BUMP IS STILL CONDITIONAL, and on the same two fields as before. A
 * record carrying only clocks has never been rendered from - no reader has
 * ever been shown anything about this pane - so waking every subscriber for
 * its removal would be a re-render nobody's view can differ over.
 */
export function dropScan(ptyId: string): void {
  const rec = records.get(ptyId);
  if (!rec) return;
  const wasRendered = rec.scan !== null || rec.veilState !== null;
  records.delete(ptyId);
  scanSubs.forEach((cb) => cb());
  if (wasRendered) bump(ptyId);
}

/** Input visibility is runtime-only; each new pane starts hidden. */
export function cliInputHidden(ptyId: string): boolean {
  return records.get(ptyId)?.cliHidden !== false;
}

/** Clip the notice immediately above a proven Claude input box.
 * The journal places this row outside both input crop boundaries. Its short,
 * right aligned ink belongs to the footer; matching words elsewhere do not.
 * Recheck the current rows so a repaint cannot carry a clip over transcript.
 * A rule's panel divider bounds Claude's column and leaves the panel visible.
 */
export function claudeNoticeClip(
  cli: CliInputRows, row: (index: number) => string, inkCells?: number,
): string {
  if (cli.top < 1 || cli.cols <= 0 || cli.gridRows <= cli.bottom) return '';
  const rule = row(cli.top);
  if (!isRule(rule.trim()) || !isPrompt(row(cli.top + 1).trim())) return '';
  const divider = rule.indexOf('│');
  const cols = divider < 0 ? cli.cols : divider;
  const notice = row(cli.top - 1).split('│')[0];
  if (!isRightAlignedHint(notice, cols, 3, inkCells) || !isFooterHint(notice)) return '';
  const top = (cli.top - 1) * 100 / cli.gridRows;
  const bottom = cli.top * 100 / cli.gridRows;
  const right = cols * 100 / cli.cols;
  // Cut a notch from the left edge. The input and side panel keep their ink.
  return `polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% ${bottom}%, ${right}% ${bottom}%, ${right}% ${top}%, 0% ${top}%)`;
}

export function setCliInputHidden(ptyId: string, hidden: boolean): void {
  if (!ptyId) return;
  const rec = writableRecord(ptyId);
  if (rec.cliHidden === hidden) return;
  rec.cliHidden = hidden;
  bump(ptyId);
}

export function cliInputAvailable(ptyId: string): boolean {
  return records.get(ptyId)?.cliAvailable === true;
}

export function publishCliInputAvailable(ptyId: string, available: boolean): void {
  if (!ptyId) return;
  const rec = writableRecord(ptyId);
  if (rec.cliAvailable === available) return;
  rec.cliAvailable = available;
  bump(ptyId);
}

/** Subscribe to any veil or scan change. Returns the unsubscribe. */
export function onVeilChange(cb: () => void): () => void {
  subs.add(cb);
  return () => subs.delete(cb);
}

/** Subscribe to pane scan readings, including a fresh unchanged reading. */
export function onPaneScanChange(cb: (urgent?: boolean) => void): () => void {
  scanSubs.add(cb);
  return () => scanSubs.delete(cb);
}

/** Monotonic version for `useSyncExternalStore` snapshots. */
export function veilVersion(): number {
  return version;
}

/** The version of one pane's veil facts, for `useSyncExternalStore` snapshots: it moves when that pane's record moves or
 *  when something global does, and never for another pane's change. */
export function veilVersionFor(ptyId: string): number {
  return epoch + (ptyVersions.get(ptyId) ?? 0);
}

/** The same for a set of panes, as a sum of their versions (each only ever grows, so the sum moves when any does). */
export function veilVersionForAll(ptyIds: readonly string[]): number {
  let sum = epoch;
  for (const id of ptyIds) sum += ptyVersions.get(id) ?? 0;
  return sum;
}

/** Test seam: back to a fresh module without a re-import. */
export function resetVeilForTest(): void {
  veil = true;
  records.clear();
  /* The band's per lane kept readings go with the per pane records (lib/laneKeptReading, fix 599). */
  resetKeptReadingsForTest();
  scanSubs.forEach((cb) => cb());
  bump();
}

/** Test seam: which panes the store is still holding a record for.
 *
 *  The cleanup contract is now one sentence - a dropped pane leaves no record
 *  - and this is how a test says it. Reading a field back through the public
 *  accessors could only ever prove that the fields a reader HAS are gone, and
 *  the clocks have no accessor at all, which is exactly how a forgotten
 *  delete used to hide. */
export function veilRecordIdsForTest(): string[] {
  return [...records.keys()];
}
