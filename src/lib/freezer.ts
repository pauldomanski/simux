/* THE FREEZER: what the conversation region PROVES as it scrolls away.
 *
 * A pure state machine in the house style of `holdStatusline` and
 * `src/lib/paneLock.ts`: no DOM, no terminal, no store, no React, every rule
 * pinned by a test. It rides the existing scan tick (four reads a second,
 * `SCAN_INTERVAL_MS`), takes the previous and the current CONVERSATION REGION
 * row arrays, and answers with FreezeEvents: rows that departed the top of the
 * region and may be recorded, and markers where continuity could not be
 * proven.
 *
 * THE REGION is the viewport above the proven chrome: `viewportLines(term)`
 * read at the altitude the renderer paints from, cut at `scanChrome`'s own
 * `rows`. This module never computes that boundary and never looks at a
 * terminal; the caller hands it the rows, or hands it `null` to say the scan
 * proved nothing and the boundary is unknown.
 *
 * WHAT IT PARSES: nothing. Row equality and offset are its whole vocabulary.
 * No grammar, no block identity, no reflow, no meaning minted from the paint.
 * Rows carry styled runs and a width stamp for the surface to draw; this
 * module reads neither.
 *
 * THE RULES, each one pinned in tests/freezer.test.ts:
 *
 *   SHIFT PROOF. The current rows must equal the previous rows at an offset,
 *   with a matching run of at least {@link overlapFloor} INKED rows, to prove
 *   an upward shift of that offset. The floor scales with the region's own
 *   height, because a short region has fewer inked rows to offer as evidence;
 *   the formula and the ruling that licensed it are on that function. The rows
 *   the offset leaves behind, taken from
 *   the previous tick's snapshot, are the ones that departed. Departing rows
 *   leave at the viewport TOP, maximally far from the streaming tail, so no
 *   mutation frontier is needed: the match is judged position by position and
 *   a row still being written at the bottom simply fails to match.
 *
 *   INK IS WHAT PROVES POSITION. A blank row is equal to every other blank
 *   row, so a band of blanks can match at any offset and proves nothing. Only
 *   inked rows count toward the run. Without this rule a region with eight
 *   blank rows anywhere in it proves every offset at once and the machine
 *   would refuse forever (or, worse, guess).
 *
 *   NEVER A GUESS. If more than one offset proves a shift, the shift is
 *   ambiguous and the tick is refused. A guess here writes a row into the
 *   record at a position the grid never held.
 *
 *   TWO TICK CONFIRMATION. A row freezes CONFIRMED only if its content was
 *   proven present in two consecutive ticks, chained along the shift. This is
 *   the same temporal cure that closed the 1,598 phantom statusline readings
 *   (tests/statuslineTearSweep.test.ts): a torn frame can be byte lawful, no
 *   grammar can refuse it, only agreement across ticks can. A row seen once
 *   still freezes, carrying `confirmed: false`; it never freezes as clean
 *   truth.
 *
 *   THE REFUSAL HOLD. An isolated one tick discontinuity, a torn read or a
 *   single refused scan, pauses harvesting and seals NOTHING. The anchor is
 *   kept, and if the next tick re-proves against it the chain continues clean
 *   across the pause. A discontinuity that persists into a second tick seals
 *   its marker and drops the anchor. One tick lies get a temporal cure in both
 *   directions; a real discontinuity still lands its marker.
 *
 *   REFUSAL. A scan that proved nothing, a region whose height moved, an
 *   ambiguous offset: each seals a BREAK naming its own reason, never a guess.
 *
 *   FLOODS. When the region is the same height and the scan proved it, but no
 *   offset matches, rows passed between ticks faster than the tick could see
 *   them. That seals a GAP carrying the honest arithmetic: the region height
 *   and the tick count, which bound what may have been missed from below. The
 *   count itself is unknown and the marker says so. At four ticks a second and
 *   a region of about 34 to 51 rows, that needs sustained output above roughly
 *   150 to 200 rows a second.
 *
 * GAP AND BREAK ARE BOTH REFUSALS, and a measurement of marker density must
 * count both: the difference between them is what the machine can say about
 * the cause, not whether it recorded everything.
 *
 * THE FREEZER PREFERS UNDER RECORDING TO FABRICATION, always.
 */

/** One row of the conversation region, as the surface will draw it.
 *
 *  `text` is the whole of what this module judges. `runs` and `cols` ride
 *  along for the ledger and the surface (styled spans, the width the row was
 *  stamped at) and are never read here: a machine that judged colour would be
 *  claiming something about meaning. */
export interface FreezeRow {
  text: string;
  runs?: readonly unknown[];
  cols?: number;
}

/** Why the machine refused. Each is a different claim about the cause, and
 *  none of them is a guess about the content. */
export type FreezeRefusal =
  /** The scan proved nothing, so the region boundary is unknown. */
  | 'scan-refused'
  /** The region's height moved under the machine: a resize, or chrome that
   *  grew or shrank. Nothing can be said about what left the top. */
  | 'geometry'
  /** More than one offset proved a shift. Never a guess. */
  | 'ambiguous'
  /** Same height, the scan proved the region, and no offset matched: rows
   *  passed unseen (a flood), or the screen was repainted whole. */
  | 'unproven';

/** What the freezer says about one tick. */
export type FreezeEvent =
  /** A row departed the top of the region and may be recorded. */
  | { kind: 'row'; row: FreezeRow; confirmed: boolean }
  /** Continuity broke and the machine can name the cause. */
  | { kind: 'break'; reason: Exclude<FreezeRefusal, 'unproven'>; ticks: number }
  /** Continuity could not be proven. Rows may have passed unseen; how many is
   *  unknown, and `regionRows` times `ticks` is the only honest bound the
   *  machine has. */
  | { kind: 'gap'; reason: 'unproven'; regionRows: number; ticks: number };

/** The freezer's whole state. Pure data: {@link freezeTick} maps a state and a
 *  region to the next state plus the events that tick proved. */
export interface FreezerState {
  /** The last region the machine PROVED, and the anchor the next shift proof
   *  is judged against. Null before the first region and after a sealed
   *  marker, both of which prime rather than harvest. */
  anchor: readonly FreezeRow[] | null;
  /** Parallel to {@link anchor}: true where that row's content was proven
   *  present in the tick before as well, chained along the shift. */
  seen: readonly boolean[];
  /** A discontinuity in flight: how many consecutive ticks have failed, and
   *  the reason the FIRST of them gave. The first tick holds, the second
   *  seals, and later ticks only count so the marker is never repeated. */
  pause: { ticks: number; reason: FreezeRefusal } | null;
}

/** One tick's answer: the next state, and what it proved. */
export interface FreezerStep {
  state: FreezerState;
  events: FreezeEvent[];
}

/** The design's premise, and the only two numbers {@link overlapFloor} is
 *  built out of: a conversation region of about 51 rows wants a run of about
 *  8 inked rows. Stated as constants so the formula can be read against the
 *  premise it came from rather than as two magic numbers. */
export const PREMISE_ROWS = 51;
export const PREMISE_K = 8;

/** The floor never goes below this, at any region height.
 *
 *  Four is where probe one's own `byFloor` diagnostic stopped recording: it
 *  measured how many offsets would have qualified at floors of 8, 7, 6, 5 and
 *  4, and nothing below 4 has any measured basis on this corpus. A formula
 *  that extrapolated past its evidence would be guessing, and this module does
 *  not guess. */
export const OVERLAP_FLOOR_MIN = 4;

/**
 * HOW MANY INKED ROWS MUST MATCH CONSECUTIVELY for an offset to prove a shift,
 * given the height of the conversation region.
 *
 *     K(h) = max(4, round(8 * h / 51))
 *
 * THE FORMULA IS COMMITTED, NOT CHOSEN. It is written in
 * `baton/freezer-remeasure-formula.md`, committed as a2b65ec BEFORE the rerun
 * that measures it, under the wave round's freezer adjudication
 * (`dmux-round-logs/codex-wave-round-findings.md`, "Freezer adjudication").
 * That ruling licenses exactly one remeasure with a region scaled floor
 * "derived from the design's own premise (51 row region, K about 8)", applied
 * "to every geometry and every corpus, not just the failing sales stream",
 * with the original absolute floor of 8 preserved beside it. Picking a floor
 * after looking at the outcome would be threshold gaming, so the arithmetic
 * here has no free parameter: both constants are the design's own.
 *
 * WHY IT SCALES AT ALL. The floor is a floor on EVIDENCE, and evidence is
 * inked rows. A region only has as many inked rows as it has rows: probe one
 * measured a median of 9 inked rows in an 18 row region against 22 in a 34 row
 * one, on the estate's own captured lane text. An absolute eight is a wide
 * margin at 34 rows and no margin at all at 18, so it was never a statement
 * about proof, it was a statement about the 51 row region the design assumed
 * and the estate does not have.
 *
 * WHAT IT COSTS. A lower floor is weaker proof: a short run of common rows (a
 * rule, a bullet, a repeated tool line) can match at an offset the grid never
 * took. The module's answer to that is not the floor on its own. It is
 * NEVER A GUESS (a second qualifying offset refuses the tick outright,
 * whatever the floor is) and TWO TICK CONFIRMATION. The floor decides how
 * often the machine can speak; those two decide whether what it says is true.
 *
 * At the design's assumed h=51 this returns 8, the original premise exactly.
 * At probe one's measured geometries it returns 5 at h=34 and 4 at h=18.
 */
export function overlapFloor(regionRows: number): number {
  if (!Number.isFinite(regionRows) || regionRows <= 0) return OVERLAP_FLOOR_MIN;
  return Math.max(OVERLAP_FLOOR_MIN, Math.round((PREMISE_K * regionRows) / PREMISE_ROWS));
}

/** The state a pane starts in: nothing anchored, nothing paused. */
export const FREEZER_START: FreezerState = { anchor: null, seen: [], pause: null };

/** A row with no ink at all. The grid pads with spaces and a padded row is an
 *  empty one, the same rule `trailingBlankRows` runs on in src/lib/chrome.ts,
 *  so the two cannot come to disagree about what a blank row is. */
function inked(row: FreezeRow): boolean {
  return row.text.trim() !== '';
}

/**
 * Every offset that PROVES an upward shift from `anchor` to `region`.
 *
 * An offset d proves a shift when `region[i]` equals `anchor[i + d]` for a run
 * of consecutive positions carrying at least {@link overlapFloor} inked rows,
 * the floor taken from the anchor's own height. Blank matches neither break a
 * run nor count toward it: they are true, and they prove nothing.
 *
 * Returns every qualifying offset, because the CALLER must refuse when there
 * is more than one. Stops as soon as a second one is found: the answer past
 * that point is "ambiguous" however many more there are.
 *
 * Exported for the probe harness, which reports the offset distribution over
 * recorded streams; the machine below is its only other caller.
 *
 * `floor` is the probe's CONTROL SEAM and nothing else. The adjudication
 * requires the original absolute floor of 8 to stand beside the scaled result,
 * so the harness can replay a stream at a stated floor and both runs go
 * through this one function rather than through two copies of it. No
 * production caller passes it; the default is the committed formula.
 */
export function provenOffsets(
  anchor: readonly FreezeRow[],
  region: readonly FreezeRow[],
  floor: number = overlapFloor(anchor.length),
): number[] {
  const n = anchor.length;
  const found: number[] = [];
  for (let d = 0; d + floor <= n; d += 1) {
    let run = 0;
    let best = 0;
    for (let i = 0; i + d < n; i += 1) {
      if (region[i].text === anchor[i + d].text) {
        if (inked(region[i])) run += 1;
        if (run > best) best = run;
      } else {
        run = 0;
      }
    }
    if (best >= floor) {
      found.push(d);
      if (found.length > 1) return found;
    }
  }
  return found;
}

/** The marker a persisting discontinuity seals, named by the reason its FIRST
 *  failing tick gave. */
function marker(reason: FreezeRefusal, regionRows: number, ticks: number): FreezeEvent {
  return reason === 'unproven'
    ? { kind: 'gap', reason, regionRows, ticks }
    : { kind: 'break', reason, ticks };
}

/**
 * A tick the machine could not judge: hold, then seal, then stay quiet.
 *
 * Tick one keeps the anchor and says nothing, which is the refusal hold: a
 * torn read or a single refused scan is exactly the shape a temporal cure
 * exists for. Tick two seals the marker the first tick named and drops the
 * anchor, so the next judgeable region primes from scratch instead of being
 * measured against a region that is no longer the same screen. Ticks after
 * that only count.
 */
function pauseOrSeal(state: FreezerState, reason: FreezeRefusal): FreezerStep {
  const ticks = (state.pause?.ticks ?? 0) + 1;
  const first = state.pause?.reason ?? reason;
  if (ticks === 1) {
    return { state: { ...state, pause: { ticks, reason: first } }, events: [] };
  }
  if (ticks === 2) {
    return {
      state: { anchor: null, seen: [], pause: { ticks, reason: first } },
      events: [marker(first, state.anchor?.length ?? 0, ticks)],
    };
  }
  return { state: { ...state, pause: { ticks, reason: first } }, events: [] };
}

/**
 * ONE SCAN TICK against the freezer.
 *
 * `region` is the conversation region as this tick read it, top row first, or
 * `null` when the scan proved nothing and the boundary is unknown. The answer
 * is the next state and the events this tick proved, in screen order: departed
 * rows first (top of the region first), a marker when one sealed.
 *
 * Pure: the same state and the same region always give the same answer, and
 * nothing here reads a clock, a terminal or a store. That is what lets the
 * probe replay recorded streams through the production cadence and lets the
 * tear sweep drive thousands of synthesised mid-repaint frames through the
 * identical policy the live seam would run.
 *
 * `floor` is the probe's control seam, documented on {@link provenOffsets}. A
 * production caller passes two arguments and gets the committed formula.
 */
export function freezeTick(
  state: FreezerState,
  region: readonly FreezeRow[] | null,
  floor?: number,
): FreezerStep {
  if (region === null) return pauseOrSeal(state, 'scan-refused');

  if (state.anchor === null) {
    /* PRIMING. Nothing has been proven yet, so nothing departed and nothing is
     * confirmed: a first region is one sighting, and one sighting never
     * freezes as clean truth. */
    return {
      state: { anchor: region, seen: region.map(() => false), pause: null },
      events: [],
    };
  }

  if (region.length !== state.anchor.length) return pauseOrSeal(state, 'geometry');

  const offsets = provenOffsets(state.anchor, region, floor ?? overlapFloor(state.anchor.length));
  if (offsets.length === 0) return pauseOrSeal(state, 'unproven');
  if (offsets.length > 1) return pauseOrSeal(state, 'ambiguous');

  const shift = offsets[0];
  const anchor = state.anchor;
  const events: FreezeEvent[] = [];
  for (let i = 0; i < shift; i += 1) {
    events.push({ kind: 'row', row: anchor[i], confirmed: state.seen[i] === true });
  }
  /* CONFIRMATION IS PER POSITION, chained by the proven offset: this row's
   * content was on the grid at the chained position in the previous tick as
   * well. The run of at least the region's overlap floor of inked rows is
   * what proves the OFFSET;
   * once the offset is proven, every position that matches under it has been
   * seen twice, and every position that does not has not. */
  const seen = region.map((row, i) => {
    const j = i + shift;
    return j < anchor.length && row.text === anchor[j].text;
  });
  return { state: { anchor: region, seen, pause: null }, events };
}
