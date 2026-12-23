


/** One cell of the grid, in the coordinates `viewportLines` reads: row 0 is the
 *  top row of the viewport and column 0 is its left edge. */
export interface DraftCell {
  row: number;
  col: number;
}

/** The composer's draft region, as the scan's geometry knows it. */
export interface DraftGeometry {
  /** The prompt row: the first row under the composer's opening rule. */
  firstRow: number;
  /** The last draft row: the row directly above the closing rule. Equal to
   *  {@link firstRow} for a composer whose draft has not wrapped. */
  lastRow: number;
  /** The grid's width in cells. */
  cols: number;
  /** The column a row's draft text starts at when the TUI drew that row
   *  itself, measured off the prompt row's own glyph. */
  textLeft: number;
  /** The terminal's own wrap flag for each row from {@link firstRow} to
   *  {@link lastRow}, in order. `true` means the row continues the row above
   *  byte to byte and therefore starts at column 0. */
  wrapped: readonly boolean[];
}

/** The columns of one draft row that hold draft text: `left` inclusive,
 *  `right` exclusive. */
export interface DraftSpan {
  left: number;
  right: number;
}



export const CARET_WALK_MAX_KEYS = 4000;

/** Is this geometry one a distance may be taken in at all? Every field is
 *  checked, because the whole of the fail-closed law rests on the region being
 *  real: a geometry with no rows, no width or a text column outside its own
 *  width is a reading that failed, not a small region. */
function provenGeometry(g: DraftGeometry): boolean {
  return Number.isInteger(g.firstRow) && g.firstRow >= 0
    && Number.isInteger(g.lastRow) && g.lastRow >= g.firstRow
    && Number.isInteger(g.cols) && Number.isInteger(g.textLeft)
    && g.textLeft >= 0 && g.cols > g.textLeft
    && g.wrapped.length === g.lastRow - g.firstRow + 1;
}

/**
 * The columns of one draft row that hold draft text, or null when that row is
 * not in the draft region at all.
 *
 * THE PROMPT ROW IS NEVER A CONTINUATION, whatever flag it arrives with. It
 * sits directly under the composer's opening rule, so there is no row above it
 * for it to continue, and its own first two cells are the prompt glyph and its
 * separator. A grid that claimed otherwise would be claiming the rule wrapped
 * into the prompt.
 */
export function draftSpan(g: DraftGeometry, row: number): DraftSpan | null {
  if (!provenGeometry(g)) return null;
  if (!Number.isInteger(row) || row < g.firstRow || row > g.lastRow) return null;
  const i = row - g.firstRow;
  return { left: i > 0 && g.wrapped[i] === true ? 0 : g.textLeft, right: g.cols };
}

/**
 * How many cells into the draft one cell of the grid is, or null when the cell
 * is not in the draft region.
 *
 * THE COLUMN IS CLAMPED INTO ITS ROW'S SPAN, and the two ends mean different
 * things. A click to the LEFT of the text - on the `❯` glyph itself, or on the
 * indent a wrapped row carries - is a click at the start of that row's text,
 * which is where the eye says it is. A click to the RIGHT of what is drafted is
 * a click past the end of the string, and the arrows that carry the caret there
 * stop at the end of the input on their own; the region has no way to know
 * where the drafted text stops, so it does not pretend to.
 */
export function draftOffset(g: DraftGeometry, cell: DraftCell): number | null {
  const clamped = draftClamp(g, cell);
  if (!clamped) return null;
  const span = draftSpan(g, clamped.row);
  if (!span) return null;
  let n = 0;
  for (let r = g.firstRow; r < clamped.row; r += 1) {
    const above = draftSpan(g, r);
    if (!above) return null;
    n += above.right - above.left;
  }
  return n + (clamped.col - span.left);
}

/** The same clamping {@link draftOffset} applies, answered as a cell: the
 *  column pulled into its row's span. Exported so the TEXT the pane reads for
 *  the movement count spans exactly the cells the offset counted, never one
 *  more or fewer. Null for a cell outside the region. */
export function draftClamp(g: DraftGeometry, cell: DraftCell): DraftCell | null {
  const span = draftSpan(g, cell.row);
  if (!span || !Number.isFinite(cell.col)) return null;
  return {
    row: cell.row,
    col: Math.min(Math.max(Math.floor(cell.col), span.left), span.right - 1),
  };
}

/**
 * ARE TWO DRAFT ROWS THE SAME LOGICAL LINE of the draft: the same row, or
 * joined end to end by the terminal's own wrap flags, with no TUI-drawn line
 * break anywhere between them.
 *
 * THE WALK REFUSES A DRAWN BOUNDARY (caret round two, R2-P1). A hard-wrapped
 * row is FULL by definition, so every cell of it is draft text and a count
 * over it is provable. A TUI-drawn line ends where its typed text ends, and
 * the terminal cannot prove where that is: tmux repaints write blank cells
 * and typed spaces as the same byte, so a line ending in typed spaces reads
 * exactly like one that does not, and a walk counted either way can stop on
 * the WRONG LINE. Fail closed is the ruling's own rail: a click on another
 * drawn line types nothing, and the operator's caret never lands somewhere
 * unprovable.
 */
export function sameLogicalLine(g: DraftGeometry, rowA: number, rowB: number): boolean {
  if (!provenGeometry(g)) return false;
  const lo = Math.min(rowA, rowB);
  const hi = Math.max(rowA, rowB);
  if (lo < g.firstRow || hi > g.lastRow) return false;
  for (let r = lo + 1; r <= hi; r += 1) {
    if (g.wrapped[r - g.firstRow] !== true) return false;
  }
  return true;
}

/**
 * HOW MANY MOVEMENTS THE EDITOR MAKES ACROSS THIS TEXT, and it is not the cell
 * count. Caret round one's P1: Claude Code 2.1.234 advances Right with
 * `nextOffset()` off a grapheme boundary table, so an emoji standing two cells
 * wide is ONE movement, and a combining sequence is one movement however many
 * code points carry it. A walk counted in cells overshoots by one press per
 * wide glyph between the caret and the click and parks the caret past where
 * the operator aimed. The cells still prove the region and bound the walk;
 * this counts what the arrows actually traverse.
 */
export function caretWalkMoves(between: string): number {
  if (between.length === 0) return 0;
  try {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    let n = 0;
    for (const part of seg.segment(between)) {
      void part;
      n += 1;
    }
    return n;
  } catch {
    /* A runtime without Intl.Segmenter counts code points, which is nearer the
     * editor's own count than cells are: a wide emoji is one point and one
     * movement where it is two cells. */
    return Array.from(between).length;
  }
}

/**
 * The signed number of arrow presses that carries the caret to the click:
 * positive is Right, negative is Left, 0 is a click on the caret's own cell.
 *
 * Null is the refusal, and it covers every way this can fail to be a caret
 * click: a geometry that was not proven, a caret cell outside the draft region,
 * a clicked cell outside it, and a distance past {@link CARET_WALK_MAX_KEYS}.
 * The caller types nothing on null.
 */
export function caretWalkSteps(
  g: DraftGeometry, caret: DraftCell, target: DraftCell,
): number | null {
  const from = draftOffset(g, caret);
  const to = draftOffset(g, target);
  if (from === null || to === null) return null;
  const steps = to - from;
  return Math.abs(steps) > CARET_WALK_MAX_KEYS ? null : steps;
}

/**
 * THE BYTES AN ARROW KEY IS, and they are the vendor's rather than this app's.
 *
 * xterm encodes an unmodified cursor key in exactly two ways and picks between
 * them on DECCKM, the application cursor keys mode the remote program sets:
 * `ESC [ D` and `ESC [ C` in the normal mode, `ESC O D` and `ESC O C` in the
 * application one (@xterm/xterm/src/common/input/Keyboard.ts, the left-arrow and
 * right-arrow cases). Those four spellings are copied here and nowhere else, and
 * tests/caretClick.test.ts reads that file to prove the copy still matches, so
 * an xterm upgrade that changed them would fail loudly instead of typing a
 * sequence the lane reads as something else.
 *
 * The mode is read off `term.modes.applicationCursorKeysMode`, xterm's own
 * public answer, so a synthesised arrow is spelled exactly as the arrow the
 * operator's own keyboard would have produced in the same instant.
 *
 * '' FOR ANYTHING BUT A PROVEN WALK. A zero walk types nothing, because the
 * caret is already where the click was, and an empty write is still a write.
 */


export type NavKey = 'up' | 'down' | 'left' | 'right';

const NAV_SPELLINGS: Readonly<Record<NavKey, { normal: string; application: string }>> = {
  up: { normal: '\x1b[A', application: '\x1bOA' },
  down: { normal: '\x1b[B', application: '\x1bOB' },
  left: { normal: '\x1b[D', application: '\x1bOD' },
  right: { normal: '\x1b[C', application: '\x1bOC' },
};

/** One cursor key, in the spelling the lane's current DECCKM mode expects. */
export function navKeyBytes(key: NavKey, application: boolean): string {
  const pair = NAV_SPELLINGS[key];
  return application ? pair.application : pair.normal;
}

export function caretWalkKeys(steps: number | null, application: boolean): string {
  if (steps === null || !Number.isInteger(steps) || steps === 0) return '';
  if (Math.abs(steps) > CARET_WALK_MAX_KEYS) return '';
  const key = steps < 0
    ? (application ? '\x1bOD' : '\x1b[D')
    : (application ? '\x1bOC' : '\x1b[C');
  return key.repeat(Math.abs(steps));
}
