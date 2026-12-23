/* Where the composer's block caret goes, as arithmetic.
 *
 * WHY THIS IS A MODULE AND NOT FOUR LINES IN THE COMPONENT. The caret is drawn
 * by DMUX now (see components/composer/BlockCaret.tsx) because the packaged
 * WKWebView provably ignores `caret-shape: block`: R13-P2-1 pixel-differenced
 * five 2x crops of the focused empty composer across its blink cycle and
 * isolated the caret to 4 x 32 device pixels: a 2 x 16 CSS bar, the platform
 * fallback the source comment had anticipated. A drawn caret has to be POSITIONED,
 * and a position that is off by a line or a scroll offset is worse than a bar:
 * it is a caret pointing at the wrong character.
 *
 * The measurement itself needs a browser, because it is a mirror element laid
 * out with the textarea's own metrics, and jsdom lays nothing out, so the
 * measuring half can only ever be proven on real pixels (owed on the Mac after
 * install). What
 * CAN be proven here is everything downstream of the measurement: the scroll
 * subtraction, the padding offset, the clip test, and the refusals. That is what
 * this file is: it takes numbers a browser measured and answers where the block
 * goes, so the component holds no arithmetic at all.
 *
 * COORDINATES. Everything in and out is CSS pixels relative to the FIELD BOX,
 * the positioned wrapper the textarea and the caret share, because that is the
 * box the overlay is absolutely positioned in. `padLeft`/`padTop` are the
 * textarea's own border + padding, i.e. the offset from that box to the first
 * character cell.
 */

/** What a browser measured, with the mirror already laid out. */
export interface CaretGeometry {
  /** `offsetLeft` of the mirror's caret marker, inside the mirror's content
   *  box. The mirror is the textarea's twin, so this is where the caret sits in
   *  UNSCROLLED text coordinates. */
  markerLeft: number;
  /** `offsetTop` of the same marker. */
  markerTop: number;
  /** The textarea's own scroll offsets. A caret in a box scrolled down by one
   *  line is a line higher on screen than the text coordinates say. */
  scrollLeft: number;
  scrollTop: number;
  /** The textarea's border + padding on each axis: the distance from the field
   *  box's edge to the first character cell. */
  padLeft: number;
  padTop: number;
  /** The visible content box, which is what the caret can be scrolled out of. */
  viewWidth: number;
  viewHeight: number;
  /** One line box, which is the block's height. */
  lineHeight: number;
  /**
   * The height of one INLINE box in the same face: the font's content area,
   * which is shorter than the line box by the leading.
   *
   * IT IS HERE BECAUSE THE CARET WAS TWO PIXELS LOW, measured. `markerTop` is an
   * inline element's `offsetTop`, and an inline box is CENTRED in its line box:
   * with `13px/1.5` the line box is 19.5px, the content area about 15.2px, and
   * the inline box therefore starts 2.15px down. Drawing a full line-box-tall
   * block from that top puts it 2px below the text and 2px into the line under
   * it. Half the leading is subtracted to get back to the line box's own top.
   * Chromium, via scripts (the caret check), read `dy: +2` on every case before
   * this field existed and 0 after.
   */
  inkHeight: number;
}

/** Where to draw, or nothing at all. Null is a real answer: a caret scrolled out
 *  of the visible band must not be drawn at the edge it left through. */
export type CaretBox = { left: number; top: number; width: number; height: number } | null;

/**
 * The thinnest thing that is still a caret.
 *
 * A measurement can fail, because a face that has not loaded yet answers 0 for
 * a digit's advance, and a zero-width block is an invisible caret, which is the
 * one outcome worse than a bar. So an unmeasurable cell falls back to the
 * platform's own shape rather than to nothing, and the operator sees a thin
 * caret in the right place instead of no caret at all.
 */
export const MIN_CELL = 2;

/** The shortest line box worth drawing. Same rule as MIN_CELL: a measurement
 *  that failed must degrade to something visible. 13px is the box's own face
 *  size, which is the floor a line box can honestly have. */
export const MIN_LINE = 13;

/** The terminal caret's measured box at the composer's fixed 13px face. */
export const TERMINAL_CARET_WIDTH = MIN_CELL;
export const TERMINAL_CARET_HEIGHT = 17.5;

function finite(n: number, fallback = 0): number {
  return Number.isFinite(n) ? n : fallback;
}

/**
 * The block's box in field coordinates, or null when it is out of view.
 *
 * THE CLIP TEST IS AN INTERSECTION AND NOT A CONTAINMENT. A caret half a line
 * below the fold is still the caret, and the wrapper clips what hangs over the
 * edge; only a caret entirely outside the visible band is dropped. Containment
 * would blink the caret out of existence one pixel before a scroll caught up
 * with it, which is exactly when the operator is looking at it.
 */
export function caretBox(g: CaretGeometry): CaretBox {
  const width = TERMINAL_CARET_WIDTH;
  const lineHeight = Math.max(MIN_LINE, finite(g.lineHeight));
  const height = Math.min(TERMINAL_CARET_HEIGHT, lineHeight);
  /* Half the leading, which is what stands between an inline box's top and its
   * line box's top. Never negative: a font whose content area is TALLER than the
   * line box (a tight line-height) overflows its line box symmetrically, and
   * pulling the caret up by that overflow would put it above the text. */
  const halfLeading = Math.max(0, (lineHeight - Math.max(0, finite(g.inkHeight))) / 2);
  // In the content box's own coordinates, which is where the clip lives.
  const x = finite(g.markerLeft) - finite(g.scrollLeft);
  const y = finite(g.markerTop) - halfLeading - finite(g.scrollTop)
    + (lineHeight - height) / 2;
  const viewWidth = finite(g.viewWidth);
  const viewHeight = finite(g.viewHeight);
  // A box with no measured viewport cannot be clipped against anything, so it
  // is drawn rather than refused: refusing would hide every caret in a harness
  // that lays nothing out.
  const inX = viewWidth <= 0 || (x + width > 0 && x < viewWidth);
  const inY = viewHeight <= 0 || (y + height > 0 && y < viewHeight);
  if (!inX || !inY) return null;
  return { left: finite(g.padLeft) + x, top: finite(g.padTop) + y, width, height };
}

/** What the typing reveal needs to know. `markerTop` is the mirror marker's
 *  `offsetTop`, in unscrolled text coordinates. `padTop` is the box's PADDING
 *  above the first character cell and nothing else: the window this describes
 *  is the element's own scrollable padding box (`scrollTop`, `clientHeight`),
 *  and the border is outside it - unlike `CaretGeometry.padTop`, which carries
 *  the border because it converts to the FIELD box the block is drawn in. */
export interface RevealGeometry {
  markerTop: number;
  lineHeight: number;
  inkHeight: number;
  padTop: number;
  scrollTop: number;
  clientHeight: number;
}



export function revealScroll(g: RevealGeometry): number | null {
  const view = finite(g.clientHeight);
  if (view <= 0) return null;
  const height = Math.max(MIN_LINE, finite(g.lineHeight));
  const halfLeading = Math.max(0, (height - Math.max(0, finite(g.inkHeight))) / 2);
  // The line box's edges in the padding box's own coordinates.
  const top = finite(g.padTop) + finite(g.markerTop) - halfLeading;
  const bottom = top + height;
  const scrollTop = finite(g.scrollTop);
  if (top < scrollTop) return Math.max(0, top);
  // `Math.min`: a line that fits scrolls just far enough for its bottom; a
  // line TALLER than the window shows its top, where reading starts.
  if (bottom > scrollTop + view) return Math.max(0, Math.min(top, bottom - view));
  return null;
}



export function caretShows(state: {
  focused: boolean;
  disabled: boolean;
  selectionStart: number | null;
  selectionEnd: number | null;
}): boolean {
  if (!state.focused || state.disabled) return false;
  if (state.selectionStart === null || state.selectionEnd === null) return false;
  return state.selectionStart === state.selectionEnd;
}

/** Reveal the native chat caret, or only check visibility before a resize. */
export function revealNativeCaret(area: HTMLTextAreaElement, reveal = true): boolean {
  if (document.activeElement !== area || area.disabled || !area.clientWidth || !area.clientHeight) return false;
  const cs = getComputedStyle(area);
  const mirror = document.createElement('div');
  for (const key of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'fontStretch',
    'letterSpacing', 'wordSpacing', 'lineHeight', 'textIndent', 'textTransform', 'tabSize',
    'whiteSpace', 'wordBreak', 'overflowWrap', 'direction'] as const) mirror.style[key] = cs[key];
  Object.assign(mirror.style, {
    position: 'absolute', visibility: 'hidden', pointerEvents: 'none', top: '0', left: '0',
    width: `${area.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)}px`,
  });
  mirror.textContent = area.value + '\u2060';
  document.body.append(mirror);
  try {
    const at = area.selectionDirection === 'backward' ? area.selectionStart : area.selectionEnd;
    const range = document.createRange();
    range.setStart(mirror.firstChild!, at);
    range.setEnd(mirror.firstChild!, at + 1);
    const rect = range.getClientRects()[0];
    if (!rect) return false;
    const next = revealScroll({
      markerTop: rect.top - mirror.getBoundingClientRect().top,
      lineHeight: parseFloat(cs.lineHeight), inkHeight: rect.height,
      padTop: parseFloat(cs.paddingTop), scrollTop: area.scrollTop, clientHeight: area.clientHeight,
    });
    if (reveal && next !== null) area.scrollTop = next;
    return next === null;
  } finally { mirror.remove(); }
}
