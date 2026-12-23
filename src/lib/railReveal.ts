


/** A number a browser measured, or zero when the browser had nothing to say.
 *  The same refusal `lib/caret.ts` makes: arithmetic about NaN is not a
 *  scroll position, it is a scroll position nobody can see. */
function finite(n: number, fallback = 0): number {
  return Number.isFinite(n) ? n : fallback;
}

/** What the reveal needs to know, all of it measured by the caller. */
export interface RowReveal {
  /** The row's own top and bottom edges, from `getBoundingClientRect`. */
  rowTop: number;
  rowBottom: number;
  /** The scrolling box's PADDING box, in the same frame: `rect.top` plus the
   *  box's `clientTop` for its border, and `clientHeight` below that. The
   *  border is outside the scrollport, so a box that grows one would otherwise
   *  hide a row by exactly its border width. */
  viewTop: number;
  viewBottom: number;
  /** Where the box is scrolled now, and the furthest it can be scrolled:
   *  `scrollHeight - clientHeight`. A move past that is a move the engine
   *  clamps anyway, and clamping here is what lets the caller compare the
   *  answer with the offset it already had. */
  scrollTop: number;
  scrollMax: number;
  /** Breathing room to leave at whichever edge the row came in through, so a
   *  revealed row reads as being in the list rather than as touching the line
   *  the ARCHIVED bar draws. Shrunk automatically when the window is too
   *  short to hold the row and both gutters at once. */
  gutter: number;
}

/** The gutter the rail asks for: its own list gap, so a revealed seat sits off
 *  the fold by exactly the distance that separates two cards. */
export const RAIL_REVEAL_GUTTER = 9;

/** Under half a pixel of correction is not a correction, and writing one on
 *  every resize tick would be a scroll event storm about nothing. */
const MIN_MOVE = 0.5;

/**
 * The scroll offset that puts the row's WHOLE BOX inside the window, or null
 * when it is already there and nothing should move.
 *
 * THE REFUSALS, and both are the harness's:
 *
 *   - a window with no measured height. jsdom answers zero for every rectangle
 *     it was never asked to lay out, and a box scrolled by arithmetic about
 *     nothing is worse than a box left alone.
 *   - a row with no measured height, which is the same fact about the row.
 *
 * A ROW TALLER THAN THE WINDOW SHOWS ITS TOP, where reading starts, exactly as
 * `revealScroll` decides it for a line taller than the composer. A seat card
 * is not taller than the rail today; a module head plus its seats can be, and
 * that is the case where the choice is visible.
 */
export function revealScrollTop(g: RowReveal): number | null {
  const viewTop = finite(g.viewTop);
  const view = finite(g.viewBottom) - viewTop;
  if (view <= 0) return null;
  const rowTop = finite(g.rowTop);
  const height = finite(g.rowBottom) - rowTop;
  if (height <= 0) return null;

  /* A gutter wider than the slack would put the two tests in disagreement: the
   * row would be too high and too low at once, and the box would be scrolled
   * on every tick without ever satisfying either. Half the slack is the widest
   * gutter that can ever be honoured, and a row taller than the window gets
   * none, which is the honest answer rather than a preference. */
  const gutter = Math.max(0, Math.min(finite(g.gutter), (view - height) / 2));
  const now = finite(g.scrollTop);
  const max = Math.max(0, finite(g.scrollMax));

  /* Both of these are the move that would put the row's own edge on the
   * gutter, positive meaning the box has to scroll DOWN. */
  const toTop = rowTop - (viewTop + gutter);
  const toBottom = finite(g.rowBottom) - (finite(g.viewBottom) - gutter);

  let move: number;
  if (toTop < 0) move = toTop;
  else if (toBottom > 0) move = Math.min(toBottom, toTop);
  else return null;

  const next = Math.max(0, Math.min(max, Math.round(now + move)));
  return Math.abs(next - now) < MIN_MOVE ? null : next;
}
