


import {
  CARET_WALK_MAX_KEYS, caretWalkKeys, draftOffset, draftSpan,
  type DraftCell, type DraftGeometry,
} from './caretWalk';

/**
 * THE BYTE A BACKSPACE IS, and it is the vendor's rather than this app's.
 *
 * xterm sends C0.DEL for an unmodified Backspace and `\b` only when Control is
 * held (`node_modules/@xterm/xterm/src/common/input/Keyboard.ts`, the keyCode 8
 * case). This is that byte, copied here and nowhere else, and
 * `tests/selectAllReplace.test.ts` reads that file to prove the copy still
 * matches, so an xterm upgrade that moved it fails loudly instead of sending a
 * lane a byte its input layer reads as something else.
 */
export const DELETE_KEY = '\x7f';




/**
 * EVERY CELL THE DRAFT REGION HOLDS, and 0 for a region that was not proven.
 *
 * The count is the sum of each row's own text span, which is `draftSpan`'s
 * answer and therefore starts at the prompt's text column on a row the TUI drew
 * and at column 0 on a row the terminal wrapped. It is an UPPER BOUND on the
 * graphemes the draft can hold rather than a reading of it: a wide glyph stands
 * in two cells and is one delete, and blank cells at the end of a drawn row may
 * be typed spaces or may be nothing at all.
 */
export function draftCells(g: DraftGeometry): number {
  let cells = 0;
  for (let row = g.firstRow; row <= g.lastRow; row += 1) {
    const span = draftSpan(g, row);
    if (!span) return 0;
    cells += span.right - span.left;
  }
  return cells;
}

/**
 * THE KEYS THAT EMPTY THE DRAFT, or '' for arithmetic this module will not
 * stand behind.
 *
 * `ahead` rights carry the caret to the end of the draft and `cells + rows`
 * deletes then eat backwards past its start. The row count is added to the cell
 * count because a line break the TUI drew is a character the editor deletes and
 * no cell holds, and there can be at most one of them per row.
 *
 * '' IS THE REFUSAL and the caller types nothing on it: a non integer count, a
 * negative one, a region with no cells, and a plan past
 * {@link CARET_WALK_MAX_KEYS}. The cap is the caret walk's own, reused rather
 * than reinvented because it answers the same question for the same reason:
 * the most keys ONE gesture may ever type into a live lane. Past it this
 * refuses whole, which leaves the operator with the inert highlight that
 * shipped rather than half a cleared draft.
 */
export function clearDraftKeys(
  cells: number, rows: number, ahead: number, application: boolean,
): string {
  if (![cells, rows, ahead].every((n) => Number.isInteger(n))) return '';
  if (cells <= 0 || rows <= 0 || ahead < 0) return '';
  const deletes = cells + rows;
  if (ahead + deletes > CARET_WALK_MAX_KEYS) return '';
  const rights = ahead === 0 ? '' : caretWalkKeys(ahead, application);
  if (ahead > 0 && rights === '') return '';
  return rights + DELETE_KEY.repeat(deletes);
}

/**
 * THE WHOLE DECISION, given the region the scan proved and the caret's own
 * cell: the keys that empty this draft, or '' for every reading this app
 * cannot stand behind.
 *
 * NULL IS REFUSED THREE WAYS and each of them is a real state. A null region is
 * a pane whose composer was never proven, which is every Codex card, every
 * shell card and every Claude card whose scan refused. A null caret is a
 * terminal that cannot answer for its cursor or is drawing none, which is the
 * same refusal `planCaretWalk` already makes for the same reason: a caret the
 * operator cannot see is not one to count from. A caret outside the region is a
 * cursor that is not in the composer at all, and a clear aimed from there would
 * be aimed at nothing this app has proven.
 *
 * THE CARET ONLY EVER SHORTENS THE WALK. `draftOffset` counts the cells from
 * the region's start to the caret, so the rights are the region's remaining
 * cells; a caret already at the end of the draft costs no rights at all, and a
 * caret at the start costs the region's full width. The deletes do not depend
 * on it: they are counted from the region, so a caret read one cell wide of the
 * truth cannot leave any of the draft behind.
 */
export function planDraftClear(
  region: DraftGeometry | null, caret: DraftCell | null, application: boolean,
): string {
  if (!region || !caret) return '';
  const offset = draftOffset(region, caret);
  if (offset === null) return '';
  const cells = draftCells(region);
  const rows = region.lastRow - region.firstRow + 1;
  return clearDraftKeys(cells, rows, cells - offset, application);
}
