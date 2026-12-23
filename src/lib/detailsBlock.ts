

import { parseMarkdown, type Block } from './markdown';

/** One line of a block: the label he reads ("Account number") and the value he pastes ("000000"). A line with no
 *  label is a value alone. */
export interface DetailRow {
  label: string | null;
  value: string;
}

/** A message cut at its details fences: words drawn as today, or the rows of one block. */
export type DetailsPiece =
  | { kind: 'text'; text: string }
  | { kind: 'details'; rows: DetailRow[] };

/** The line that opens a block: exactly ```details, any case, trailing spaces allowed, nothing before the fence. */
export const DETAILS_OPEN = /^```details\s*$/i;
/** The line that closes it: exactly ```, trailing spaces allowed as on the opener. A block never closed runs to the end. */
export const DETAILS_CLOSE = /^```\s*$/;

/** The spaces the phone trims round a label and a value (Swift's `.whitespaces`: tabs and every space separator). */
const EDGE_SPACES = /^[\t\p{Zs}]+|[\t\p{Zs}]+$/gu;

function trimSpaces(text: string): string {
  return text.replace(EDGE_SPACES, '');
}

function linesOf(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').split('\n');
}

/**
 * ONE LINE INSIDE A BLOCK, split at its FIRST ": " (so "Time: 10:30" keeps "10:30" and a link stays whole), the spaces
 * round the label and the value trimmed. A line with no ": " is a value with no label. Nothing before the ": " is no
 * label (": 12345" is the value 12345); nothing after it makes the line a value alone, as written ("Reference: " is the
 * value "Reference:"). A blank line is no row.
 */
export function detailRow(line: string): DetailRow | null {
  const whole = trimSpaces(line);
  if (whole === '') return null;
  const cut = line.indexOf(': ');
  if (cut === -1) return { label: null, value: whole };
  const label = trimSpaces(line.slice(0, cut));
  const value = trimSpaces(line.slice(cut + 2));
  if (value === '') return { label: null, value: whole };
  return { label: label === '' ? null : label, value };
}

type CutPiece = { kind: 'text'; lines: string[] } | { kind: 'details'; rows: DetailRow[] };

/** The lines cut at each details fence, as the phone cuts them. The opener and the closer are not kept; a fence with no
 *  rows leaves nothing. */
function cut(lines: readonly string[]): CutPiece[] {
  const pieces: CutPiece[] = [];
  let text: string[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!DETAILS_OPEN.test(lines[i])) {
      text.push(lines[i]);
      i += 1;
      continue;
    }
    if (text.length > 0) {
      pieces.push({ kind: 'text', lines: text });
      text = [];
    }
    i += 1;
    const rows: DetailRow[] = [];
    while (i < lines.length && !DETAILS_CLOSE.test(lines[i])) {
      const row = detailRow(lines[i]);
      if (row !== null) rows.push(row);
      i += 1;
    }
    /* Past the closer, or past the end when the fence is never closed. */
    i += 1;
    if (rows.length > 0) pieces.push({ kind: 'details', rows });
  }
  if (text.length > 0) pieces.push({ kind: 'text', lines: text });
  return pieces;
}

/** Does this message open a details block anywhere? */
export function hasDetails(text: string): boolean {
  return linesOf(text).some((line) => DETAILS_OPEN.test(line));
}

/**
 * A LANE'S MESSAGE CUT AT ITS DETAILS FENCES: the words round them, each run as its own text, and each block's rows. A
 * message with no opener is one text, exactly as given. When nothing is left to draw once the fences are taken out (a
 * message that is only an empty fence), the message is one text as written, as the phone draws it.
 */
export function detailsPieces(text: string): DetailsPiece[] {
  const lines = linesOf(text);
  if (!lines.some((line) => DETAILS_OPEN.test(line))) return [{ kind: 'text', text }];
  const pieces = cut(lines).map((piece): DetailsPiece => (piece.kind === 'details'
    ? piece
    : { kind: 'text', text: piece.lines.join('\n') }));
  const draws = pieces.some((piece) => piece.kind === 'details' || piece.text.trim() !== '');
  return draws ? pieces : [{ kind: 'text', text }];
}

/** A row as one plain line: "Label: value", or the value alone. */
export function copyLine(row: DetailRow): string {
  return row.label === null ? row.value : `${row.label}: ${row.value}`;
}

/**
 * THE WHOLE MESSAGE FOR THE CLIPBOARD (press and hold, or the message's Copy key): the words as the lane wrote them, each
 * block as plain "Label: value" lines, and no fence lines. A message with no details fence comes back exactly as it was,
 * and so does one with nothing left once its fences are taken out.
 */
export function plainCopy(text: string): string {
  const lines = linesOf(text);
  if (!lines.some((line) => DETAILS_OPEN.test(line))) return text;
  const out: string[] = [];
  for (const piece of cut(lines)) {
    if (piece.kind === 'text') out.push(...piece.lines);
    else out.push(...piece.rows.map(copyLine));
  }
  const copy = out.join('\n');
  return copy.trim() === '' ? text : copy;
}

/* ---- A NOTE'S BODY, AS THE INBOX'S BLOCKS -------------------------------------------------------------------------- */

/**
 * The language a block carries when it is a details block cut out by this file. lib/markdown's fence names a language
 * only from letters, digits, "_", "+" and "-", so a name with a colon can never come from a fence a lane wrote: a block
 * with this name is always one of ours, never a fence lib/markdown read on its own.
 */
export const DETAILS_LANG = 'details:rows';

/**
 * A NOTE'S BODY AS BLOCKS, its details blocks included: the words round each fence read by lib/markdown exactly as they
 * are today, each details block one code block named {@link DETAILS_LANG} whose text holds its rows. A body with no
 * details block is lib/markdown's own reading of it, unchanged.
 */
export function parseWithDetails(text: string): Block[] {
  const pieces = detailsPieces(text);
  if (pieces.length === 1 && pieces[0].kind === 'text') return parseMarkdown(pieces[0].text);
  return pieces.flatMap((piece): Block[] => (piece.kind === 'text'
    ? parseMarkdown(piece.text)
    : [{ t: 'code', lang: DETAILS_LANG, text: JSON.stringify(piece.rows) }]));
}

/** The rows of a block {@link parseWithDetails} made, or null for any other block. */
export function detailsRowsOf(block: Block): DetailRow[] | null {
  if (block.t !== 'code' || block.lang !== DETAILS_LANG) return null;
  try {
    const rows: unknown = JSON.parse(block.text);
    if (!Array.isArray(rows)) return null;
    const read = rows.filter((row): row is DetailRow => typeof row === 'object' && row !== null
      && typeof (row as DetailRow).value === 'string'
      && ((row as DetailRow).label === null || typeof (row as DetailRow).label === 'string'));
    return read.length === rows.length && read.length > 0 ? read : null;
  } catch {
    return null;
  }
}
