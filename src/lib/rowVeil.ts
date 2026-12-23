


export interface VeilInput {
  /** `term.rows`. Never changed by this module. */
  gridRows: number;
  

  boxRows: number;
  /**
   * THE PROVEN HIDDEN BAND, counted from the bottom. 0 means hide nothing.
   *
   * WHICH ROWS THOSE ARE IS THE SCANNER'S ANSWER AND NOT THIS FILE'S, and since
   * the composer cutover of 2026-08-17 the two scanners answer differently. A
   * Claude pane hands `ChromeScan.tailRows`: the rows BELOW the composer's
   * closing rule, so the conversation, the opening rule, the prompt box and the
   * closing rule are the operator's own surface and only the statusline, the
   * shells row, the mode row and what the TUI stacks under them are hidden
   * (baton/COMPOSER-CUTOVER-decision.md). A Codex pane hands the same field,
   * which on that scanner is still its whole proven chrome, because a Codex
   * bottom draws no composer box for a boundary to sit inside.
   *
   * THE NAME IS OLDER THAN THE MEANING, kept because this module's arithmetic
   * does not care which rows a caller proved: it is handed a count off the
   * bottom and it hides that many. What it may never be handed is a count
   * nobody proved, which is the fail-closed law below.
   */
  chromeRows: number;
  /** `parseFloat(screen.style.height)`: the grid's own painted height. */
  gridPx: number;
  /** Distance from the top of the host to the top of the dock, or Infinity
   *  when the dock's position is not known. Infinity is the fail SAFE value:
   *  an unknown dock must not be allowed to hide anything.
   *
   *  A BELT SINCE THE LOCK, not the mechanism. The lock line is the box's own
   *  bottom, which the stage's closed-card rule already puts on the dock's top
   *  edge; this covers the moments that selector does not reach, and the moments
   *  a grown draft floats over a card with a LIVE PTY GRID behind it - the one
   *  card whose box is reserved against the dock's RESTING height, because its
   *  box is what the grid is fitted to. NOT by pane KIND, corrected 2026-08-17
   *  (round four) to match PaneStage.module.css and ComposerDock: a terminal
   *  card that is attaching or whose attach failed has no grid, no belt and no
   *  reservation. Unchanged in direction: it can only ever hide MORE. */
  dockLimitPx: number;
  /** The buffer is the alternate screen. Every premise in `chrome.ts` is an
   *  alt screen premise. */
  altScreen: boolean;
  /** The operator's veil setting. */
  veilOn: boolean;
  /** Does this pane's runtime draw a bottom DMUX has MEASURED - the same gate
   *  that arms the scan? Only such a pane can be wearing upstream furniture at
   *  the foot of its grid, so only such a pane may be refused a terminal for
   *  being too short to hide it. A shell lane's last rows are its own output
   *  and are never covered by anything here. */
  chromeScanned: boolean;
}

export interface RowVeil {
  /** Painted height in CSS px from the TOP of the HOST BOX, or null for NO
   *  CLIP. Null and a large number are different claims and the caller must not
   *  collapse them: null removes the property, a number writes it.
   *
   *  THE DOCK'S BELT AND NOTHING ELSE SINCE THE ANCHOR. The chrome no longer
   *  reaches this number at all: the tail is removed by hanging the grid off the
   *  line and letting the host box's own edge take what falls below it, so a
   *  pane whose only business is hiding a tail writes NO clip and hides it
   *  anyway. What is left here is the belt for the moments a grown draft floats
   *  over a card measured against the dock's RESTING height - the one case where
   *  something outside the card must cut INTO it. */
  visPx: number | null;
  

  shiftPx: number;
  /** Rows the chrome term removed. 0 when the clip is the dock's doing. */
  hiddenRows: number;
  /**
   * ROWS AT THE FOOT OF THE GRID WITH NO VISIBLE PIXEL, whichever edge took
   * them: the tail slid below the line, plus anything a low dock ate above it.
   *
   * The COPY CLAMP, the caret and the mouse transport read this, and they read
   * it rather than re-deriving it from `visPx` because since the anchor `visPx`
   * is usually null on a pane that is hiding a whole tail. A reader that
   * inferred "no clip, so nothing hidden" would hand the operator's ⌘C the
   * statusline it exists to remove.
   */
  cutRows: number;
  /** The reading was refused because it would have left too little visible. */
  capped: boolean;
  /** The dock decided the boundary, not the chrome. */
  dockBound: boolean;
  /**
   * THE FAIL IS CLOSED: this pane may not draw its grid at all, and this is
   * WHICH refusal did it. Null on every pane that keeps its grid.
   *
   * The clip could not be given, the pane is one that could be wearing upstream
   * furniture, and it is too short for the raw grid to be anything but that
   * furniture - so the honest picture is a NAMED ABSENCE. The caller paints
   * nothing of the composite and draws a plaque; `visPx` is null here because
   * null is the no-clip claim and a dressed pane is not clipping anything, it
   * is standing down.
   *
   * IT CARRIES ITS OWN FACT because the plaque prints one, and a number the
   * plaque recomputed from somewhere else is a number that can disagree with
   * the decision it is explaining.
   */
  dressed: Dress | null;
}

/**
 * Why a pane may not draw its grid, with the measurement that says so.
 *
 * THREE STATES BECAUSE THERE ARE THREE REFUSALS, and one word for all of them
 * would put a false fact on the card: a pane whose proven chrome will not fit
 * is not a pane with nothing proven, and telling its operator `ROWS n · NEEDS
 * 8` about a grid that has the rows would be arithmetic that contradicts
 * itself.
 */
export type Dress =
  /** Nothing was proven and the BOX is under `MIN_PROVABLE_ROWS`, so the
   *  fallback would be the TUI's own furniture. `rows` is the box's height,
   *  which is the pane the operator can see. */
  | { state: 'unproven'; rows: number }
  /** Something WAS proven, or the dock set an edge, and what is left is under
   *  `MIN_VISIBLE_ROWS`. `visRows` is the rows that survived, which is the fact
   *  that holds whichever of the two crowded this pane. */
  | { state: 'crowded'; visRows: number }
  

  | { state: 'reading' };

/**
 * THE BIRTH WINDOW'S HARD CEILING, in milliseconds from the moment a pane's
 * scan is armed. Past it a pane that never proved its chrome shows the raw
 * grid, which is the honest state: a veil that cannot end is a pane that can
 * never be seen. Two seconds is eight scan ticks at `SCAN_INTERVAL_MS`, and
 * a healthy attach proves within the first one or two; a pane that has not
 * proven by then is one the operator needs to SEE to diagnose. The constant
 * lives beside the `reading` dress it bounds so the plaque's words and the
 * clock they describe cannot drift apart.
 */
export const BIRTH_VEIL_MAX_MS = 2000;

/** Fewer visible rows than this is not a pane. Better to show chrome than to
 *  hide the conversation, so this refuses rather than clips. */
export const MIN_VISIBLE_ROWS = 3;



export const MIN_PROVABLE_ROWS = 8;

const NO_CLIP: RowVeil = {
  visPx: null, shiftPx: 0, hiddenRows: 0, cutRows: 0, capped: false, dockBound: false,
  dressed: null,
};

/**
 * The two lines a dressed pane's plaque draws.
 *
 * HERE RATHER THAN IN THE JSX so a test can pin the words against the geometry
 * that produced them without an xterm, which is the same reason `caretReturns`
 * lives in `lib/composer`. The plaque printed `ROWS 30 · NEEDS 8` on a thirty
 * row pane for one round: the fact line was written for one refusal and drawn
 * for both, and nothing between the decision and the card could see it.
 *
 * A state word and one fact line, per the purge law. The fact is a measurement
 * against the floor that refused THIS pane, so both numbers on it are true of
 * the pane the operator is looking at.
 */
export function dressPlaque(dress: Dress): { state: string; fact: string } {
  if (dress.state === 'unproven') {
    return { state: 'NOT PROVEN', fact: `ROWS ${dress.rows} · NEEDS ${MIN_PROVABLE_ROWS}` };
  }
  if (dress.state === 'crowded') {
    return { state: 'NO ROOM', fact: `VISIBLE ${dress.visRows} · NEEDS ${MIN_VISIBLE_ROWS}` };
  }
  /* The birth window: the fact is the window's own bound, which is the one
   * measurement true of every pane in this state. */
  return { state: 'READING', fact: `FIRST PAINT · UNDER ${BIRTH_VEIL_MAX_MS / 1000}s` };
}



export interface CardEdge {
  /** The card's own bottom, from its rect: where it paints to if nothing
   *  raises it. Under the lock this IS the lock line on every pane the stage's
   *  closed-card rule reaches. */
  cardBottom: number;
  /** The dock's published top, or null when the dock has not been measured or
   *  is not mounted. Null hides nothing, the same fail-safe direction the clip
   *  takes. */
  dockTopY: number | null;
}



export function cardInset(i: CardEdge): number {
  let bottom = i.cardBottom;
  /* FLUSH WITH THE BAND'S TOP EDGE, not a gap above it: `PaneStage`'s
   * closed-card rule ends every card exactly there, terminal panes included
   * since the lock, so every card in a stage closes on ONE line. */
  if (i.dockTopY !== null) bottom = Math.min(bottom, i.dockTopY);
  return Math.max(0, Math.round(i.cardBottom - bottom));
}

export function rowVeil(i: VeilInput): RowVeil {
  if (!i.veilOn || !i.altScreen) return NO_CLIP;
  if (!(i.gridRows > 0) || !(i.gridPx > 0)) return NO_CLIP;

  const cellPx = i.gridPx / i.gridRows;
  const chromeRows = Math.max(0, Math.min(Math.floor(i.chromeRows), i.gridRows));
  // Unproven chrome is visible chrome. `chrome.ts`'s law, unchanged.
  const chromeTopRows = chromeRows > 0 ? i.gridRows - chromeRows : i.gridRows;
  /* THE BOX, WHICH IS NO LONGER A BOUNDARY TERM. It was the clip's first term
   * until 2026-08-18; the line is the box's own bottom EDGE now, held by layout,
   * and what is left here reads the box for two other questions: whether a dock
   * is cutting INTO the card, and which pane the two refusal thresholds are
   * about. An unmeasured box (0 or less) is not a box of no rows, it is a pane
   * no fit has answered for, and it must hide nothing - so it falls back to the
   * grid, which is what the whole grid meant before the lock. Clamped to
   * `gridRows` because a box measured a frame before a shrink could momentarily
   * claim more rows than the grid holds, and a belt past `gridPx` would read as
   * "clipping" on a pane that is not. */
  const boxRows = i.boxRows > 0 ? Math.min(Math.floor(i.boxRows), i.gridRows) : i.gridRows;
  const visRows = Math.min(boxRows, chromeTopRows);
  /* THE BOX'S OWN HEIGHT, and the only thing it is still spent on is the dock:
   * "is the band cutting INTO this card, or is it where the card already ends?"
   * The chrome's own boundary left this expression on 2026-08-18 - it is the
   * host box's bottom edge now, which is a CSS line and not a number. */
  const boxVis = boxRows >= i.gridRows ? i.gridPx : Math.floor((i.gridPx * boxRows) / i.gridRows);
  const dockVis = Number.isFinite(i.dockLimitPx) ? Math.floor(i.dockLimitPx) : Infinity;

  const dockBound = dockVis < boxVis;
  /* THE ANCHOR, and it is the whole of the tail's removal. The grid hangs from
   * the line by layout, so its LAST row is the row on the line; sliding it down
   * by the tail's height puts the row above the tail there instead, which is the
   * composer's closing rule. This slide is the one quantity here that rounds UP,
   * not down; the block below carries the reason and the evidence. */
  

  const shiftPx = chromeRows > 0 ? Math.ceil((i.gridPx * chromeRows) / i.gridRows) : 0;
  /* A pane too short for the fallback to be safe. On a full-height pane an
   * unproven scan REVEALS, and it must: that refusal is how a trust dialog and
   * a permission prompt reach the operator. Under MIN_PROVABLE_ROWS the same
   * reveal is a screenful of statusline, prompt and shells row, because there is
   * no room for the TUI to draw anything else.
   *
   * WHEN IT REVEALS IS NOT THIS FUNCTION'S QUESTION, and this comment used to
   * answer it anyway with "in the same tick". THIS function reveals in the tick
   * it is handed `chromeRows: 0`, and always has; what decides WHICH tick that
   * is, is `paintVeil` in TerminalPane.tsx, which since 2026-08-18 holds the
   * last proven tail through an isolated refusal and releases it on a sustained
   * one. Timing lives there, geometry lives here, and a reader who took this
   * sentence for a product claim would have read a false one. */
  const tooShort = i.chromeScanned && boxRows < MIN_PROVABLE_ROWS;
  if (chromeRows === 0 && !dockBound) {
    /* Nothing to hide, and under the anchor that is exactly "no tail was proven
     * and no dock is cutting in". The grid still hangs from the line - that is
     * layout and this file cannot decline it - so what this returns is the
     * absence of any correction: the grid's own last row stays on the line and
     * every row above it is the operator's. `rows` is the BOX since 2026-08-17:
     * the question the floor asks is about the pane the operator can see, and
     * under the lock that is no longer the whole grid. */
    return tooShort ? { ...NO_CLIP, dressed: { state: 'unproven', rows: boxRows } } : NO_CLIP;
  }
  /* THE CAP REFUSES, AND IT REVEALS UNLESS THE PANE IS ALSO TOO SHORT TO PROVE
   * ITS CHROME. Whatever was proven does not fit above three rows of
   * conversation, so the clip cannot be given: `capped` says so on every
   * surface, and the dock's strip is where the operator reads it whenever the
   * grid is still drawn - `PANE RAW · TOO LITTLE VISIBLE`, or `CAN'T READ
   * PROVEN` when it was a dock this low over a pane with nothing proven.
   *
   * WHAT DRESSING THE CAP AT ANY HEIGHT COST, measured: `scanCodexChrome`
   * counts from the grid's bottom, so a Codex lane whose chrome sits near the
   * TOP - fresh, or after `/clear`, the very layout R13-P1-3 recorded with 17
   * blank rows under an intact status row - returns almost the whole grid as
   * chrome. A 165x30 pane of that shape reads `rows: 28`, leaves 2 visible
   * rows, caps, and dressing it painted away a live healthy prompt behind a
   * plaque. The cap is a statement about a CROP that does not fit, never about
   * a pane that cannot be shown, so above `MIN_PROVABLE_ROWS` the raw grid is
   * the honest answer and the operator keeps his conversation.
   *
   * An unscanned runtime keeps the raw grid it always kept at every height:
   * nothing about a shell's own last rows is upstream furniture. */
  /* THE CAP IS COUNTED IN ROWS, WHICH IS THE UNIT THE QUESTION IS ASKED IN.
   * `rowVis` above is FLOORED to whole pixels, so on a fractional cell it lands
   * just under the same row count expressed as `MIN_VISIBLE_ROWS * cellPx` and
   * the comparison refused a clip that leaves exactly the floor. Measured:
   * `gridRows` 10, `gridPx` 203, `chromeRows` 7 leaves exactly three logical
   * rows, and `rowVis` 60 against a threshold of 60.9 capped and showed all
   * seven proven chrome rows. Converting the PIXEL boundary back to rows makes
   * both sides of the comparison the same kind of quantity, and it changes no
   * other answer: the dock-bound term is floored the same way it always was. */
  const dockRows = Number.isFinite(dockVis) ? Math.max(0, Math.floor(dockVis / cellPx)) : visRows;
  const shownRows = Math.min(visRows, dockRows);
  if (shownRows < MIN_VISIBLE_ROWS) {
    /* THE CAP DECLINES THE TAIL, AND KEEPS THE DOCK, since 2026-08-18 (anchor
     * round one, R1-P2-1). It used to return `NO_CLIP` whole, which threw the
     * dock's boundary away with the tail's dressing: Codex measured a 30px dock
     * limit over a 40 row grid returning `visPx: null`, and in headless Chromium
     * the xterm grid was the hit target inside the band the dock owns. The same
     * probe at the ordinary 100px limit clipped correctly, so section 10.7's
     * blanket claim that `dockLimitPx` pulls the grid back to the live dock top
     * was true everywhere except here.
     *
     * THE TWO ANSWERS ARE ABOUT DIFFERENT THINGS, which is why one may be
     * refused while the other stands. The tail's slide is a CROP of the remote's
     * own furniture and the cap's whole point is that a crop leaving under
     * `MIN_VISIBLE_ROWS` costs the operator more conversation than the furniture
     * is worth. The dock's boundary is not a crop at all: it is another surface
     * of this app standing over this one, opaque, and no refusal about the
     * remote's furniture can give the grid permission to paint into it.
     *
     * A DRESSED PANE STILL CARRIES NULL, and that is not an exception either: it
     * paints no grid at all, so there is nothing to clip and `visPx` keeps its
     * documented meaning of "this pane is not clipping anything".
     *
     * `cutRows` COUNTS WHAT THE DOCK TOOK, and it is counted off the BOX rather
     * than off `visRows` because nothing was slid: with `shiftPx` at 0 the grid's
     * own last row is on the line, so the rows with no pixel are the ones the
     * dock's edge cut off the bottom of the box. */
    const dressed = tooShort ? { state: 'crowded' as const, visRows: shownRows } : null;
    const clipped = dockBound && dressed === null;
    return {
      ...NO_CLIP,
      visPx: clipped ? dockVis : null,
      dockBound: clipped,
      cutRows: clipped ? Math.min(Math.max(0, boxRows - dockRows), i.gridRows) : 0,
      capped: true,
      dressed,
    };
  }
  /* THE ROWS WITH NO PIXEL, from both edges that can take one. The tail is
   * `chromeRows` by construction - it hangs below the line - and a dock low
   * enough to cut into the card takes whole rows off the bottom of what is left,
   * counted the same way the cap counts them. Rows with ANY visible pixel are
   * VISIBLE, so the copy clamp and the caret refuse only what the eye truly
   * cannot reach. */
  const cut = chromeRows + Math.max(0, visRows - shownRows);
  return {
    visPx: dockBound ? dockVis : null,
    shiftPx,
    hiddenRows: dockBound ? 0 : chromeRows,
    cutRows: Math.min(cut, i.gridRows),
    capped: false,
    dockBound,
    dressed: null,
  };
}



