


/** The compact mark the estate statusline prints after the seat name. */
export const COMPACT_MARK = '⌁';

/** The seat glyph every Claude statusline row opens with. */
const SEAT_GLYPH = '\u{1F464}';

/** How far up from the grid's bottom the mark is looked for. The compact
 *  footer is the marked row and the mode row, plus whatever Claude Code
 *  stacks under the mode row: a blank, the agents list, the workflow rows.
 *  The dmux lane has stood at one blank, a main row and six sub-agent rows.
 *  Twenty rows leaves room above that without reaching into a conversation
 *  that could be scrolled anywhere. */
export const COMPACT_SCAN_ROWS = 20;

/** Is this trimmed row the compact statusline row? The seat glyph opens it
 *  and the mark rides after the seat, before the first separator, so a
 *  wrapped continuation row can never carry both. */
export function isCompactStatuslineRow(trimmed: string): boolean {
  if (!trimmed.startsWith(SEAT_GLYPH)) return false;
  const head = trimmed.split('│')[0];
  return head.includes(COMPACT_MARK);
}

/**
 * THE ROWS FROM THE MARKED ROW TO THE BOTTOM OF THE GRID, or null when no
 * row inside the window carries the mark.
 *
 * `rows` is the viewport, top to bottom, trimmed. The lowest marked row
 * wins, for the reason the header gives. Zero is impossible: a marked row
 * on the grid's last row still counts itself, so the answer is at least 1.
 */
export function compactTailRows(rows: readonly string[]): number | null {
  const from = Math.max(0, rows.length - COMPACT_SCAN_ROWS);
  for (let i = rows.length - 1; i >= from; i -= 1) {
    if (isCompactStatuslineRow(rows[i].trim())) return rows.length - i;
  }
  return null;
}
