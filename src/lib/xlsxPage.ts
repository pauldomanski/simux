

import {
  escapeHtml, Package, packageFault as fault, relOfType, relsOf, type Rel,
} from './ooxmlPackage';
import { coreTitleOf, readerPageDocument, type ReaderLook } from './readerPage';

/** The one line the reader shows for a spreadsheet it cannot read here. */
export const SHEET_UNREADABLE = 'This spreadsheet could not be read here.';

/** The most rows of one sheet the reader draws. */
export const SHEET_ROWS_MAX = 2_000;

/** The plain line under a sheet that holds more rows than the reader draws. */
export const SHEET_MORE_ROWS = 'Showing the first 2,000 rows. Open it on your Mac for the rest.';

/** The plain lines for what a sheet holds that the reader does not draw. */
export const SHEET_WORDS = {
  chartSheet: 'This sheet is a chart, which SIMUX does not draw here. Open it on your Mac to see it.',
  empty: 'This sheet is empty.',
  sheets: 'Sheets',
} as const;

/** The most rows held at the top of a sheet while it scrolls. */
export const SHEET_HELD_MAX = 3;

export type CellKind = 'text' | 'number' | 'date' | 'bool' | 'error';

export interface SheetCell {
  /** Its column, 1 for A. */
  col: number;
  text: string;
  kind: CellKind;
  bold: boolean;
  /** Set larger than the sheet's own words: a title. */
  big: boolean;
}

export interface SheetRow {
  /** Its row number on the sheet, 1 for the first. */
  row: number;
  /** Its cells with words, by column; a column it has no words in is an empty cell. */
  cells: SheetCell[];
}

export interface SheetMerge {
  row: number;
  col: number;
  toRow: number;
  toCol: number;
}

export interface SheetGrid {
  name: string;
  /** The columns drawn, by number, in order. */
  cols: number[];
  /** Each drawn column's measure, in points: its words wrap inside it, and its numbers never do. */
  widths: number[];
  /** The rows drawn, in order, empty rows inside the sheet's words included. */
  rows: SheetRow[];
  merges: SheetMerge[];
  /** How many rows, from the top, are held while the sheet scrolls. */
  held: number;
  /** It holds more rows than the reader draws. */
  more: boolean;
  /** A sheet that is a chart, drawn as its plain line. */
  chart: boolean;
  /** What it holds that the reader does not draw, said plainly, or null. */
  leftOut: string | null;
}

export type SheetRead =
  | { kind: 'sheets'; title: string | null; sheets: SheetGrid[] }
  | { kind: 'failed'; line: string; detail: string };

/* ---- READING THE XML -------------------------------------------------------------------------------------------- */

const R_NS = [
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://purl.oclc.org/ooxml/officeDocument/relationships',
];

/** The children of this local name (SpreadsheetML in either spelling: its parts carry one namespace each). */
const kids = (el: Element | null, name: string): Element[] => (
  el === null ? [] : Array.from(el.children).filter((child) => child.localName === name)
);
const kid = (el: Element | null, name: string): Element | null => kids(el, name)[0] ?? null;

/** A relationship attribute (`r:id`), or null. */
function rId(el: Element): string | null {
  for (const ns of R_NS) {
    const value = el.getAttributeNS(ns, 'id');
    if (value !== null && value !== '') return value;
  }
  const plain = el.getAttribute('r:id');
  return plain === null || plain === '' ? null : plain;
}

/** An on or off attribute: on for 1 and true. */
const on = (value: string | null): boolean => value !== null && /^(1|true)$/i.test(value.trim());

/** Excel keeps a few characters as `_xHHHH_`; a line break is a line break. */
function cleanWords(text: string): string {
  return text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\r\n?/g, '\n');
}

/** A rich or plain string's words: its own text, and each run's, never the phonetic guide over it. */
function stringOf(si: Element | null): string {
  if (si === null) return '';
  let out = '';
  for (const child of Array.from(si.children)) {
    if (child.localName === 't') out += child.textContent ?? '';
    else if (child.localName === 'r') for (const t of kids(child, 't')) out += t.textContent ?? '';
  }
  return cleanWords(out);
}

/** A cell reference's column and row: B12 is column 2, row 12. */
export function cellAt(ref: string): { col: number; row: number } | null {
  const said = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(ref.trim());
  if (said === null) return null;
  let col = 0;
  for (const ch of said[1]!.toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col, row: Number(said[2]) };
}

/** A column's letters: 1 is A, 27 is AA. */
export function columnLetters(col: number): string {
  let out = '';
  let n = col;
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/* ---- NUMBERS AND DATES ------------------------------------------------------------------------------------------ */

type DateKind = 'date' | 'time' | 'datetime' | 'duration';

/** The built in formats that are dates and times (ECMA-376 18.8.30), and those with seconds. */
const BUILT_IN: ReadonlyMap<number, DateKind> = new Map<number, DateKind>([
  [14, 'date'], [15, 'date'], [16, 'date'], [17, 'date'], [18, 'time'], [19, 'time'], [20, 'time'], [21, 'time'],
  [22, 'datetime'], [45, 'time'], [46, 'duration'], [47, 'time'],
  ...[27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 57, 58].map((id): [number, DateKind] => [id, 'date']),
  ...[32, 33, 55, 56].map((id): [number, DateKind] => [id, 'time']),
]);
const BUILT_IN_SECONDS = new Set([19, 21, 45, 46, 47]);

/** What a format code draws, by its first section: a date, a time, both, a span of hours, or none of them. */
export function dateKindOf(code: string): { kind: DateKind; seconds: boolean } | null {
  const first = code.replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/[_*]./g, '').split(';')[0] ?? '';
  const elapsed = /\[(h+|m+|s+)\]/i.test(first);
  const bare = first.replace(/\[[^\]]*\]/g, '').replace(/general/gi, '').replace(/am\/pm|a\/p/gi, 'h');
  const seconds = /s/i.test(bare) || /\[s+\]/i.test(first);
  if (elapsed) return { kind: 'duration', seconds };
  const time = /[hs]/i.test(bare);
  const date = /[yd]/i.test(bare) || (/m/i.test(bare) && !time);
  if (date && time) return { kind: 'datetime', seconds };
  if (date) return { kind: 'date', seconds: false };
  if (time) return { kind: 'time', seconds };
  return null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86_400_000;
const two = (n: number): string => String(n).padStart(2, '0');

/** A date serial as SIMUX writes it: "24 Oct 2026", "14:05", or both. Read in UTC only, so every Mac in every zone
 *  writes the same words. Null for a serial no date can be. */
export function serialWords(serial: number, kind: DateKind, seconds: boolean, date1904: boolean): string | null {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2_958_466) return null;
  const whole = Math.floor(serial);
  const secs = Math.round((serial - whole) * 86_400);
  const time = (total: number): string => {
    const h = Math.floor(total / 3600) % 24;
    const m = Math.floor(total / 60) % 60;
    return `${two(h)}:${two(m)}${seconds ? `:${two(total % 60)}` : ''}`;
  };
  if (kind === 'duration') {
    const total = Math.round(serial * 86_400);
    const h = Math.floor(total / 3600);
    const m = Math.floor(total / 60) % 60;
    return `${h}:${two(m)}${seconds ? `:${two(total % 60)}` : ''}`;
  }
  if (kind === 'time') return time(secs >= 86_400 ? 0 : secs);
  /* Excel's 1900 system counts a 29 February 1900 that never was: serial 60 is that day, and every serial after it is
   * one day on from the calendar. */
  let day: string;
  if (!date1904 && whole === 60) day = '29 Feb 1900';
  else if (!date1904 && whole === 0) day = '0 Jan 1900';
  else {
    const base = date1904 ? Date.UTC(1904, 0, 1) : whole > 60 ? Date.UTC(1899, 11, 30) : Date.UTC(1899, 11, 31);
    const at = new Date(base + whole * DAY_MS + (secs >= 86_400 ? DAY_MS : 0));
    day = `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`;
  }
  return kind === 'datetime' ? `${day} ${time(secs >= 86_400 ? 0 : secs)}` : day;
}

/** A stored number, as stored: Excel keeps fifteen significant digits, so a formula's float noise past them is shown as
 *  Excel shows it, and an exponent Excel wrote for a plain number is written out. Nothing else changes. */
export function storedNumber(stored: string): string {
  const said = stored.trim();
  const n = Number(said);
  if (said === '' || !Number.isFinite(n)) return said;
  const digits = said.replace(/^[-+]/, '').replace(/[eE].*$/, '').replace('.', '').replace(/^0+/, '');
  if (digits.length > 15) return String(Number(n.toPrecision(15)));
  if (/[eE]/.test(said) && Math.abs(n) >= 1e-6 && Math.abs(n) < 1e21) return String(n);
  return said;
}

/* ---- NUMBER FORMATS --------------------------------------------------------------------------------------------- */

/** The built in number formats a cell shows by (ECMA-376 18.8.30) that are not dates. Id 0 (General), 11 and 48
 *  (scientific) are left out on purpose: they show the stored number as it is written out. */
const BUILT_IN_NUMBER: ReadonlyMap<number, string> = new Map<number, string>([
  [1, '0'], [2, '0.00'], [3, '#,##0'], [4, '#,##0.00'], [9, '0%'], [10, '0.00%'],
  [37, '#,##0_);(#,##0)'], [38, '#,##0_);[Red](#,##0)'], [39, '#,##0.00_);(#,##0.00)'], [40, '#,##0.00_);[Red](#,##0.00)'],
]);

type FormatToken =
  | { t: 'lit'; s: string }
  | { t: 'digit'; c: string }
  | { t: 'dot' }
  | { t: 'comma' }
  | { t: 'pct' };

/** A format code's sections, split on the semicolons outside quotes, brackets and backslashes. */
function sectionsOf(code: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  let bracket = false;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i]!;
    if (quoted) { cur += ch; if (ch === '"') quoted = false; continue; }
    if (bracket) { cur += ch; if (ch === ']') bracket = false; continue; }
    if (ch === '"') { quoted = true; cur += ch; } else if (ch === '[') { bracket = true; cur += ch; } else if (ch === '\\' || ch === '_' || ch === '*') {
      cur += ch + (code[i + 1] ?? '');
      i += 1;
    } else if (ch === ';') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** One section as tokens, or null when it holds anything this reader does not know (a condition, a scientific form, a
 *  date, text, General): the cell then shows the stored number, never wrong digits. */
function tokensOf(section: string): FormatToken[] | null {
  const out: FormatToken[] = [];
  const lit = (s: string): void => { out.push({ t: 'lit', s }); };
  for (let i = 0; i < section.length; i += 1) {
    const ch = section[i]!;
    if (ch === '"') {
      const end = section.indexOf('"', i + 1);
      if (end < 0) return null;
      lit(section.slice(i + 1, end));
      i = end;
    } else if (ch === '\\') { lit(section[i + 1] ?? ''); i += 1; } else if (ch === '_' || ch === '*') { i += 1; } else if (ch === '[') {
      const end = section.indexOf(']', i + 1);
      if (end < 0) return null;
      const inside = section.slice(i + 1, end);
      if (inside.startsWith('$')) lit(inside.slice(1).split('-')[0] ?? '');
      else if (!/^(red|black|blue|green|white|cyan|magenta|yellow|color\s*\d+)$/i.test(inside)) return null;
      i = end;
    } else if (ch === '0' || ch === '#' || ch === '?') out.push({ t: 'digit', c: ch });
    else if (ch === '.') out.push({ t: 'dot' });
    else if (ch === ',') out.push({ t: 'comma' });
    else if (ch === '%') out.push({ t: 'pct' });
    else if (/[ $+\-/():!&~{}<>=^']/.test(ch) || ch.charCodeAt(0) > 127) lit(ch);
    else if (/[A-Za-z]/.test(ch) && !/[eEgGdDmMyYhHsSbBaApP]/.test(ch)) lit(ch);
    else return null;
  }
  return out;
}

/** A stored number as a plain decimal: its sign, and its digits split at the point after the given power of ten shift. */
function decimalOf(stored: string, shift: number): { neg: boolean; int: string; frac: string } | null {
  const said = /^([-+]?)(\d*)\.?(\d*)(?:[eE]([-+]?\d+))?$/.exec(stored.trim());
  if (said === null || (said[2] === '' && said[3] === '')) return null;
  const digits = `${said[2]}${said[3]}`;
  const point = said[2]!.length + Number(said[4] ?? '0') + shift;
  if (!Number.isFinite(point) || Math.abs(point) > 400) return null;
  const padded = point <= 0 ? `${'0'.repeat(1 - point)}${digits}` : point > digits.length ? `${digits}${'0'.repeat(point - digits.length)}` : digits;
  const at = point <= 0 ? 1 : point;
  return { neg: said[1] === '-', int: padded.slice(0, at), frac: padded.slice(at) };
}

/** Round half away from zero to a number of places, on the digits themselves. */
function roundDigits(int: string, frac: string, places: number): { int: string; frac: string } {
  let kept = `${int}${frac.slice(0, places).padEnd(places, '0')}`;
  if ((frac[places] ?? '0') >= '5') {
    const arr = kept.split('');
    let i = arr.length - 1;
    for (; i >= 0; i -= 1) {
      if (arr[i] === '9') arr[i] = '0'; else { arr[i] = String(Number(arr[i]) + 1); break; }
    }
    kept = (i < 0 ? '1' : '') + arr.join('');
  }
  return { int: kept.slice(0, kept.length - places), frac: kept.slice(kept.length - places) };
}

/** A number written by one section's tokens: the format code itself decides every character, never Intl or the Mac's
 *  locale. ALL MACS: plain string work, the same characters everywhere. */
function writeWithTokens(stored: string, tokens: FormatToken[], sign: boolean): string | null {
  const pcts = tokens.filter((t) => t.t === 'pct').length;
  const first = tokens.findIndex((t) => t.t === 'digit' || t.t === 'dot');
  let last = -1;
  tokens.forEach((t, i) => { if (t.t === 'digit' || t.t === 'dot') last = i; });
  /* Commas straight after the last placeholder each divide by a thousand. */
  let scale = 0;
  let after = last + 1;
  while (last >= 0 && tokens[after]?.t === 'comma') { scale += 1; after += 1; }
  const region = first < 0 ? [] : tokens.slice(first, last + 1);
  const dotAt = region.findIndex((t) => t.t === 'dot');
  const intPart = dotAt < 0 ? region : region.slice(0, dotAt);
  const fracPart = dotAt < 0 ? [] : region.slice(dotAt + 1);
  const intHoles = intPart.filter((t): t is Extract<FormatToken, { t: 'digit' }> => t.t === 'digit');
  const fracHoles = fracPart.filter((t): t is Extract<FormatToken, { t: 'digit' }> => t.t === 'digit');
  const grouped = intPart.some((t, i) => t.t === 'comma' && intPart.slice(0, i).some((u) => u.t === 'digit') && intPart.slice(i + 1).some((u) => u.t === 'digit'));
  let numberWords = '';
  let negative = false;
  if (first >= 0) {
    const dec = decimalOf(storedNumber(stored), 2 * pcts - 3 * scale);
    if (dec === null) return null;
    const rounded = roundDigits(dec.int, dec.frac, fracHoles.length);
    let int = rounded.int.replace(/^0+/, '');
    const needed = intHoles.filter((t) => t.c === '0').length;
    int = int.padStart(needed, '0');
    if (grouped) int = int.replace(/\B(?=(\d{3})+$)/g, ',');
    const frac = rounded.frac.split('');
    for (let i = frac.length - 1; i >= 0 && frac[i] === '0' && fracHoles[i]!.c !== '0'; i -= 1) frac.pop();
    numberWords = frac.length > 0 ? `${int}.${frac.join('')}` : int;
    negative = dec.neg && /[1-9]/.test(`${rounded.int}${rounded.frac}`);
  } else {
    negative = stored.trim().startsWith('-');
  }
  let out = '';
  let placed = false;
  tokens.forEach((t, i) => {
    if (t.t === 'lit') out += t.s;
    else if (t.t === 'pct') out += '%';
    else if (i >= first && i <= last + scale) { if (!placed) { out += numberWords; placed = true; } }
  });
  return `${sign && negative ? '-' : ''}${out}`;
}

/** A stored number as its format code shows it, or null when the code is not one this reader knows (the cell then
 *  shows the stored number as today). Sections: one for all; two for positive and zero, then negative with no sign of
 *  its own; three for positive, negative, zero. */
export function formatNumber(stored: string, code: string): string | null {
  const said = stored.trim();
  const n = Number(said);
  if (said === '' || !Number.isFinite(n)) return null;
  const sections = sectionsOf(code);
  if (sections.length > 4) return null;
  const negative = n < 0;
  const zero = n === 0;
  let pick = 0;
  if (sections.length >= 2 && negative) pick = 1;
  else if (sections.length >= 3 && zero) pick = 2;
  const tokens = tokensOf(sections[pick]!);
  if (tokens === null) return null;
  /* A section nobody can read in the others must not matter to the one used, but a bad first section spoils the code. */
  if (pick !== 0 && tokensOf(sections[0]!) === null) return null;
  return writeWithTokens(said, tokens, sections.length === 1 || pick === 0);
}

/** An ISO date a cell of type d holds, as SIMUX writes it. */
function isoWords(iso: string): string | null {
  const said = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(iso.trim());
  if (said === null) return null;
  const day = `${Number(said[3])} ${MONTHS[Number(said[2]) - 1] ?? said[2]} ${said[1]}`;
  if (said[4] === undefined || (said[4] === '00' && said[5] === '00' && (said[6] ?? '00') === '00')) return day;
  return `${day} ${said[4]}:${said[5]}`;
}

/* ---- THE WORKBOOK ----------------------------------------------------------------------------------------------- */

interface Styles {
  formats: Map<number, string>;
  xfs: { fmt: number; font: number }[];
  fonts: { bold: boolean; size: number | null }[];
}

function stylesOf(doc: Document | null): Styles {
  const styles: Styles = { formats: new Map(), xfs: [], fonts: [] };
  if (doc === null) return styles;
  const root = doc.documentElement;
  for (const fmt of kids(kid(root, 'numFmts'), 'numFmt')) {
    const id = Number(fmt.getAttribute('numFmtId'));
    if (Number.isInteger(id)) styles.formats.set(id, fmt.getAttribute('formatCode') ?? '');
  }
  for (const font of kids(kid(root, 'fonts'), 'font')) {
    const b = kid(font, 'b');
    const size = Number(kid(font, 'sz')?.getAttribute('val'));
    styles.fonts.push({ bold: b !== null && !/^(0|false)$/i.test(b.getAttribute('val') ?? ''), size: Number.isFinite(size) && size > 0 ? size : null });
  }
  for (const xf of kids(kid(root, 'cellXfs'), 'xf')) {
    styles.xfs.push({ fmt: Number(xf.getAttribute('numFmtId') ?? '0') || 0, font: Number(xf.getAttribute('fontId') ?? '0') || 0 });
  }
  return styles;
}

interface Book {
  strings: string[];
  styles: Styles;
  date1904: boolean;
  /** The words of the sheet's own body size, by its first font. */
  bodySize: number;
}

/** A style's date kind, if its number format is a date or a time. */
function styleDate(book: Book, style: number): { kind: DateKind; seconds: boolean } | null {
  const fmt = book.styles.xfs[style]?.fmt ?? 0;
  const built = BUILT_IN.get(fmt);
  if (built !== undefined) return { kind: built, seconds: BUILT_IN_SECONDS.has(fmt) };
  const code = book.styles.formats.get(fmt);
  return code === undefined ? null : dateKindOf(code);
}

/** One cell's words and kind, or null when it shows nothing. */
function cellValue(c: Element, book: Book): Omit<SheetCell, 'col'> | null {
  const type = c.getAttribute('t') ?? 'n';
  const stored = kid(c, 'v')?.textContent ?? null;
  const style = Number(c.getAttribute('s') ?? '0') || 0;
  const font = book.styles.fonts[book.styles.xfs[style]?.font ?? 0];
  const bold = font?.bold ?? false;
  const big = (font?.size ?? book.bodySize) >= book.bodySize + 3;
  let text: string;
  let kind: CellKind = 'text';
  switch (type) {
    case 's': text = book.strings[Number(stored)] ?? ''; break;
    case 'inlineStr': text = stringOf(kid(c, 'is')); break;
    case 'str': text = cleanWords(stored ?? ''); break;
    case 'b': if (stored === null) return null; text = on(stored) ? 'TRUE' : 'FALSE'; kind = 'bool'; break;
    case 'e': text = stored ?? ''; kind = 'error'; break;
    case 'd': {
      if (stored === null) return null;
      const words = isoWords(stored);
      text = words ?? stored;
      kind = words === null ? 'text' : 'date';
      break;
    }
    default: {
      if (stored === null || stored.trim() === '') return null;
      const date = styleDate(book, style);
      const words = date === null ? null : serialWords(Number(stored), date.kind, date.seconds, book.date1904);
      if (words !== null) { text = words; kind = 'date'; } else {
        const fmt = book.styles.xfs[style]?.fmt ?? 0;
        const code = book.styles.formats.get(fmt) ?? BUILT_IN_NUMBER.get(fmt);
        text = (code === undefined ? null : formatNumber(stored, code)) ?? storedNumber(stored);
        kind = 'number';
      }
    }
  }
  if (text === '') return null;
  return { text, kind, bold, big };
}

/* ---- ONE SHEET -------------------------------------------------------------------------------------------------- */

/** Excel's width in characters as points on screen, by its own rule for the 7 point digit, made a little wider for the
 *  reader's own face. */
const excelPoints = (chars: number): number => Math.trunc(((256 * chars + Math.trunc(128 / 7)) / 256) * 7) * 1.08;

/** The measure words wrap at in a column the sheet gives no width: a sensible column, never a whole page wide. */
export const SHEET_MEASURE = 280;
const MEASURE_MIN = 120;
const MEASURE_MAX = 420;

/** EACH COLUMN'S MEASURE: the sheet's own width where it gives one, held to a sensible range, else the reader's. The
 *  grid lays itself out to the reader's width inside these: words wrap whole, a number never wraps, and a sheet wider
 *  than the reader scrolls across rather than cutting a column. */
function widthsOf(cols: number[], own: Map<number, number>): number[] {
  return cols.map((col) => {
    const given = own.get(col);
    return Math.round(given === undefined ? SHEET_MEASURE : Math.min(MEASURE_MAX, Math.max(MEASURE_MIN, given)));
  });
}

/** The longest words a held row may carry: a held row stands on one line. */
const HELD_WORDS = 80;

/** Is this row a header: words only, at least one cell, and no number among them? */
const wordsOnly = (row: SheetRow | undefined): boolean => (
  row !== undefined && row.cells.length > 0 && row.cells.every((cell) => cell.kind === 'text')
);

/** HOW MANY ROWS ARE HELD while the sheet scrolls: the rows the sheet itself freezes; else its header, the first row if
 *  it is all words, with the title over it when its first row is one merged title. Three at most. */
function heldOf(rows: SheetRow[], frozen: number, merges: SheetMerge[]): number {
  if (rows.length < 2) return 0;
  /* A held row stands on one line, so a row of long words is never held, nor any row under it. */
  const short = rows.findIndex((row) => row.cells.some((cell) => cell.text.length > HELD_WORDS || cell.text.includes('\n')));
  const most = Math.min(SHEET_HELD_MAX, rows.length - 1, short < 0 ? Infinity : short);
  if (frozen > 0) return Math.min(most, rows.filter((row) => row.row <= frozen).length);
  return Math.min(most, heldGuess(rows, merges));
}

/** The header a sheet that freezes nothing has: its first row if it is all words, with a merged title over it. */
function heldGuess(rows: SheetRow[], merges: SheetMerge[]): number {
  const first = rows[0]!;
  const title = first.cells.length === 1 && merges.some((m) => m.row === first.row && m.col === first.cells[0]!.col && m.toCol > m.col);
  if (title) {
    const next = rows.findIndex((row, i) => i > 0 && row.cells.length > 0);
    if (next > 0 && next <= 2 && rows[next]!.cells.length >= 2 && wordsOnly(rows[next]) && next < rows.length - 1) return next + 1;
    return 0;
  }
  return wordsOnly(first) && first.cells.length >= 2 ? 1 : 0;
}

/** What a sheet's drawing holds that the reader does not draw: its charts and pictures, said plainly. */
function leftOutOf(pkg: Package, part: string, rels: Map<string, Rel>): string | null {
  let charts = 0;
  let pictures = 0;
  for (const rel of rels.values()) {
    if (rel.external || !rel.type.endsWith('/drawing')) continue;
    const doc = pkg.xmlOf(rel.target);
    if (doc === null) continue;
    for (const el of Array.from(doc.getElementsByTagName('*'))) {
      if (el.localName === 'pic') pictures += 1;
      else if (el.localName === 'graphicData' && /chart/i.test(el.getAttribute('uri') ?? '')) charts += 1;
    }
  }
  void part;
  const said: string[] = [];
  if (charts > 0) said.push(charts === 1 ? 'chart' : `${charts} charts`);
  if (pictures > 0) said.push(pictures === 1 ? 'picture' : `${pictures} pictures`);
  if (said.length === 0) return null;
  const many = charts + pictures > 1;
  const things = said.length === 2 ? `${said[0]} and ${said[1]}` : said[0]!;
  return `This sheet's ${things} ${many ? 'are' : 'is'} not drawn here. Open it on your Mac to see ${many ? 'them' : 'it'}.`;
}

/** READ ONE WORKSHEET into the rows the reader draws. */
function readWorksheet(pkg: Package, part: string, name: string, book: Book): SheetGrid {
  const doc = pkg.xmlOf(part);
  if (doc === null) return fault(`${part} is missing`);
  const root = doc.documentElement;
  if (root.localName !== 'worksheet') return fault(`${part} is not a worksheet`);

  /* Its columns: the widths it gives, and those it hides. */
  const own = new Map<number, number>();
  const hiddenCols = new Set<number>();
  for (const col of kids(kid(root, 'cols'), 'col')) {
    const from = Number(col.getAttribute('min'));
    const to = Math.min(Number(col.getAttribute('max')), from + 16_384);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) continue;
    const width = Number(col.getAttribute('width'));
    for (let c = from; c <= Math.min(to, 16_384); c += 1) {
      if (on(col.getAttribute('hidden')) || width === 0) hiddenCols.add(c);
      else if (Number.isFinite(width) && width > 0) own.set(c, excelPoints(width));
    }
  }
  const pane = kid(kid(kid(root, 'sheetViews'), 'sheetView'), 'pane');
  const frozen = pane !== null && /frozen/i.test(pane.getAttribute('state') ?? '') ? Math.max(0, Math.floor(Number(pane.getAttribute('ySplit')) || 0)) : 0;

  /* Its cells, row by row, until the reader has its rows. */
  const cells = new Map<number, SheetCell[]>();
  const hiddenRows = new Set<number>();
  let first = 0;
  let last = 0;
  let hiddenSince = 0;
  let more = false;
  let rowAt = 0;
  for (const row of kids(kid(root, 'sheetData'), 'row')) {
    const r = Number(row.getAttribute('r')) || rowAt + 1;
    rowAt = r;
    if (on(row.getAttribute('hidden'))) {
      hiddenRows.add(r);
      if (first > 0) hiddenSince += 1;
      continue;
    }
    const here: SheetCell[] = [];
    let colAt = 0;
    for (const c of kids(row, 'c')) {
      const col = cellAt(c.getAttribute('r') ?? '')?.col ?? colAt + 1;
      colAt = col;
      if (hiddenCols.has(col)) continue;
      const value = cellValue(c, book);
      if (value !== null) here.push({ col, ...value });
    }
    if (here.length === 0) continue;
    if (first === 0) first = r;
    if (r - first + 1 - hiddenSince > SHEET_ROWS_MAX) { more = true; break; }
    cells.set(r, here.sort((a, b) => a.col - b.col));
    last = r;
  }

  /* Its merges, those whose first cell has words and is drawn. */
  const merges: SheetMerge[] = [];
  for (const el of kids(kid(root, 'mergeCells'), 'mergeCell')) {
    const [from, to] = (el.getAttribute('ref') ?? '').split(':');
    const a = cellAt(from ?? '');
    const b = cellAt(to ?? from ?? '');
    if (a === null || b === null) continue;
    const merge = { row: Math.min(a.row, b.row), col: Math.min(a.col, b.col), toRow: Math.max(a.row, b.row), toCol: Math.max(a.col, b.col) };
    if ((cells.get(merge.row) ?? []).some((cell) => cell.col === merge.col)) merges.push(merge);
  }

  /* The rows and columns drawn: from its first words to its last, less what it hides. */
  let firstCol = Infinity;
  let lastCol = 0;
  for (const row of cells.values()) {
    for (const cell of row) { firstCol = Math.min(firstCol, cell.col); lastCol = Math.max(lastCol, cell.col); }
  }
  for (const m of merges) lastCol = Math.max(lastCol, Math.min(m.toCol, 16_384));
  const leftOut = leftOutOf(pkg, part, relsOf(pkg, part));
  if (first === 0) {
    return { name, cols: [], widths: [], rows: [], merges: [], held: 0, more: false, chart: false, leftOut };
  }
  const cols: number[] = [];
  for (let c = firstCol; c <= lastCol; c += 1) if (!hiddenCols.has(c)) cols.push(c);
  const rows: SheetRow[] = [];
  for (let r = first; r <= last; r += 1) if (!hiddenRows.has(r)) rows.push({ row: r, cells: cells.get(r) ?? [] });
  return {
    name, cols, widths: widthsOf(cols, own), rows, merges, held: heldOf(rows, frozen, merges), more, chart: false, leftOut,
  };
}

/** READ AN .XLSX into its sheets, in the workbook's own order, or the reader's one line. Never throws. */
export function readXlsxFile(bytes: Uint8Array): SheetRead {
  try {
    const pkg = new Package(bytes);
    const packageRels = relsOf(pkg, '');
    const main = relOfType(packageRels, '/officeDocument')?.target ?? 'xl/workbook.xml';
    const workbook = pkg.xmlOf(main);
    if (workbook === null) return fault(`${main} is missing, so this is not a spreadsheet`);
    const root = workbook.documentElement;
    if (root.localName !== 'workbook') return fault(`${main} is not a workbook`);
    const rels = relsOf(pkg, main);
    const strings = (() => {
      const part = relOfType(rels, '/sharedStrings')?.target;
      const doc = part === undefined ? null : pkg.xmlOf(part);
      return doc === null ? [] : kids(doc.documentElement, 'si').map(stringOf);
    })();
    const styles = stylesOf((() => {
      const part = relOfType(rels, '/styles')?.target;
      return part === undefined ? null : pkg.xmlOf(part);
    })());
    const book: Book = {
      strings, styles, date1904: on(kid(root, 'workbookPr')?.getAttribute('date1904') ?? null), bodySize: styles.fonts[0]?.size ?? 11,
    };
    const sheets: SheetGrid[] = [];
    for (const sheet of kids(kid(root, 'sheets'), 'sheet')) {
      if (/hidden/i.test(sheet.getAttribute('state') ?? '')) continue;
      const name = (sheet.getAttribute('name') ?? '').trim() || `Sheet ${sheets.length + 1}`;
      const id = rId(sheet);
      const rel = id === null ? undefined : rels.get(id);
      if (rel === undefined || rel.external) continue;
      if (rel.type.endsWith('/chartsheet')) {
        sheets.push({ name, cols: [], widths: [], rows: [], merges: [], held: 0, more: false, chart: true, leftOut: null });
      } else if (rel.type.endsWith('/worksheet')) {
        sheets.push(readWorksheet(pkg, rel.target, name, book));
      }
    }
    if (sheets.length === 0) return fault('the workbook names no sheet SIMUX can draw');
    const core = relOfType(packageRels, '/core-properties')?.target ?? 'docProps/core.xml';
    return { kind: 'sheets', title: coreTitleOf(pkg.has(core) ? pkg.xmlOf(core) : null), sheets };
  } catch (error) {
    return { kind: 'failed', line: SHEET_UNREADABLE, detail: error instanceof Error ? error.message : String(error) };
  }
}

/* ---- CSV AND TSV ------------------------------------------------------------------------------------------------ */

/** A text file's words: UTF-8 (its mark taken off), UTF-16 by its mark, or the Windows set an older export writes. */
function delimitedText(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const body = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return new TextDecoder('windows-1252').decode(body);
  }
}

/** A plain number a text cell holds: digits, a sign, a point, thousands commas. */
const PLAIN_NUMBER = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;

/** The rows of a delimited text, by the standard (RFC 4180): quoted fields, doubled quotes, breaks inside quotes, and
 *  any line ending. Stops one row past what the reader draws. */
export function delimitedRows(text: string, sep: string, most = SHEET_ROWS_MAX + 1): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  const end = (): void => { row.push(field); field = ''; };
  while (i < text.length && rows.length < most) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i += 1; continue;
      }
      field += ch; i += 1; continue;
    }
    if (ch === '"' && field === '') { quoted = true; i += 1; continue; }
    if (ch === sep) { end(); i += 1; continue; }
    if (ch === '\r' || ch === '\n') {
      end();
      rows.push(row);
      row = [];
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    field += ch; i += 1;
  }
  if (rows.length < most && (field !== '' || row.length > 0)) { end(); rows.push(row); }
  return rows;
}

/** READ A .CSV OR .TSV as text into one sheet, or the reader's one line. Never throws. */
export function readDelimitedFile(bytes: Uint8Array, sep: ',' | '\t', name: string): SheetRead {
  try {
    const text = delimitedText(bytes);
    if (text.includes('\u0000')) return fault('it holds bytes no text file does');
    const parsed = delimitedRows(text, sep);
    const more = parsed.length > SHEET_ROWS_MAX;
    const kept = parsed.slice(0, SHEET_ROWS_MAX);
    let lastCol = 0;
    const rows: SheetRow[] = kept.map((fields, i) => {
      const cells: SheetCell[] = [];
      fields.forEach((field, at) => {
        const words = field.replace(/\r\n?/g, '\n');
        if (words.trim() === '') return;
        cells.push({ col: at + 1, text: words, kind: PLAIN_NUMBER.test(words.trim()) ? 'number' : 'text', bold: false, big: false });
        lastCol = Math.max(lastCol, at + 1);
      });
      return { row: i + 1, cells };
    });
    while (rows.length > 0 && rows[rows.length - 1]!.cells.length === 0) rows.pop();
    const cols = Array.from({ length: lastCol }, (_, i) => i + 1);
    const sheet: SheetGrid = {
      name, cols, widths: widthsOf(cols, new Map()), rows, merges: [], held: heldOf(rows, 0, []), more,
      chart: false, leftOut: null,
    };
    return { kind: 'sheets', title: null, sheets: [rows.length === 0 ? { ...sheet, cols: [], widths: [], rows: [] } : sheet] };
  } catch (error) {
    return { kind: 'failed', line: SHEET_UNREADABLE, detail: error instanceof Error ? error.message : String(error) };
  }
}

/** READ A SPREADSHEET FILE by its kind: an .xlsx as a workbook, a .csv or .tsv as text. Never throws. */
export function readSheetFile(bytes: Uint8Array, ext: string, name: string): SheetRead {
  const kind = ext.toLowerCase();
  if (kind === 'csv') return readDelimitedFile(bytes, ',', name);
  if (kind === 'tsv') return readDelimitedFile(bytes, '\t', name);
  return readXlsxFile(bytes);
}

/* ---- THE PAGE ---------------------------------------------------------------------------------------------------- */

/* SIMUX'S READING LOOK FOR A SHEET: the sheet's own ground; the names of its sheets in a quiet row, the open one in the
 * text tone over the register's accent; each sheet a scroll box ruled by hairlines, its column letters and row numbers
 * in the mono face and quiet, its held rows on the raised ground with their words in the text tone, numbers right
 * aligned in tabular figures, words left aligned and wrapping whole. Every colour is a register token handed in.
 *
 * THE GRID'S BOX HOLDS ITS TABLE: as wide and as tall as the sheet's own cells, and no more than the reader's room, where
 * it scrolls.
 *
 * ONE TABLE PER SHEET, laid out by the browser to the reader's width: a column's words wrap at its measure (the `.w`
 * inside each cell of words) and further when the sheet is wider than the reader, a number never wraps, and a sheet that
 * still cannot fit scrolls across. The letters and the held rows are sticky cells (never a sticky row or head: Safari 14
 * reads sticky on cells), each held row one line of a fixed height, so each knows where it holds: the letters' row is 28
 * points, a held row 37. */
const LETTERS_H = 28;
const HELD_H = 37;
const SHEET = `
*,*::before,*::after{box-sizing:border-box}
html,body{height:100%;margin:0}
html{background:var(--timeline-sheet)}
body{overflow:hidden;font-family:'Inter Variable',Inter,system-ui,sans-serif;color:var(--t-text-2);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
.book{display:flex;flex-direction:column;height:100%}
.pick{position:absolute;top:0;left:0;width:1px;height:1px;margin:0;opacity:0;pointer-events:none}
.names{display:flex;flex:none;flex-wrap:wrap;align-items:flex-end;margin:0 24px;padding-top:10px;border-bottom:1px solid var(--t-line-2)}
.name{display:block;max-width:100%;margin:0 6px -1px 0;padding:8px 12px 9px;border-bottom:2px solid transparent;font-size:var(--type-title,13px);font-weight:500;line-height:1.35;color:var(--t-mute);cursor:pointer;overflow-wrap:break-word;word-break:break-word;user-select:none;-webkit-user-select:none}
.name:hover{color:var(--t-text)}
.sheets{position:relative;flex:1 1 auto;min-height:0;margin:16px 24px 24px}
.sheet{position:absolute;top:0;right:0;bottom:0;left:0;display:flex;flex-direction:column;visibility:hidden}
.plain{flex:none;margin:0 0 12px;font-size:var(--type-prose,13.5px);line-height:1.5;color:var(--t-mute);overflow-wrap:break-word;word-break:break-word}
.grid{flex:0 1 auto;align-self:flex-start;max-width:100%;min-height:0;overflow:auto;border:1px solid var(--t-line-2);border-radius:var(--radius-card,10px);background:var(--timeline-sheet)}
.grid:focus{outline:var(--ring,2px solid var(--t-accent-2));outline-offset:var(--ring-offset,1px)}
.grid:focus:not(:focus-visible){outline:none}
table{border-collapse:separate;border-spacing:0}
th,td{box-sizing:content-box;border-right:1px solid var(--t-line);border-bottom:1px solid var(--t-line);text-align:left;vertical-align:baseline}
td{padding:7px 10px;font-size:var(--type-title,13px);line-height:1.45;color:var(--t-text-2);background:var(--timeline-sheet);white-space:pre-wrap;overflow-wrap:break-word;word-break:break-word}
.w{max-width:${SHEET_MEASURE}px}
td.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
td.b{text-align:center;white-space:nowrap;font-family:var(--font-mono,monospace);font-size:var(--type-body,12px)}
td.k{font-weight:600;color:var(--t-text)}
td.big{font-size:var(--type-heading,15.5px);font-weight:650;letter-spacing:var(--track-title,-0.01em);color:var(--t-text)}
th{font-family:var(--font-mono,monospace);font-size:var(--type-label,10px);font-weight:500;color:var(--t-mute-2);background:var(--timeline-sheet)}
.letters th{position:sticky;top:0;z-index:3;height:${LETTERS_H - 1}px;padding:0 8px;line-height:${LETTERS_H - 1}px;text-align:center;vertical-align:middle;white-space:nowrap;border-bottom-color:var(--t-line-2)}
th.rn{position:sticky;left:0;z-index:1;padding:7px 8px 0 6px;line-height:1.45;text-align:right;white-space:nowrap;border-right-color:var(--t-line-2)}
.letters th.rn{z-index:5;padding:0 8px}
tr.h>td,tr.h>th{position:sticky;height:20px;padding-top:8px;padding-bottom:8px;line-height:20px;white-space:nowrap;background:var(--t-active)}
tr.h>td{z-index:2;font-weight:600;color:var(--t-text)}
tr.h>th.rn{z-index:4}
tr.h>td.big{font-weight:650}
tr.h>td.hn{text-align:right}
tr.h>td.hb{text-align:center}
tr.hl>td,tr.hl>th{border-bottom-color:var(--t-line-2)}
${[0, 1, 2].map((i) => `tr.h${i}>td,tr.h${i}>th{top:${LETTERS_H + HELD_H * i}px}`).join('')}
tbody tr:last-child>td,tbody tr:last-child>th{border-bottom-color:transparent}
td:last-child,th:last-child{border-right-color:transparent}
.more{position:sticky;left:0;margin:0;padding:14px 16px 16px;font-size:var(--type-prose,13.5px);line-height:1.5;color:var(--t-mute);overflow-wrap:break-word;word-break:break-word}
@media (max-width:640px){.names{margin:0 16px}.sheets{margin:12px 16px 16px}}
`;

/** The rules that show the open sheet and mark its name, one set per sheet: no script runs in the reader's frame. */
function pickRules(count: number): string {
  if (count <= 1) return '.sheet{visibility:visible}';
  const each = Array.from({ length: count }, (_, i) => i + 1);
  return `${each.map((n) => `#pick-${n}:checked~.sheets .s${n}`).join(',')}{visibility:visible}`
    + `${each.map((n) => `#pick-${n}:checked~.names .n${n}`).join(',')}{color:var(--t-text);border-bottom-color:var(--t-accent-2)}`
    /* THE APP'S OWN RING on the name the keyboard is on: on focus, which Safari 14 gives the keyboard alone, and taken
     * off again for a press where the engine knows a press from a key (:focus-visible; an engine without it drops that
     * one rule and keeps the ring). */
    + `${each.map((n) => `#pick-${n}:focus~.names .n${n}`).join(',')}{outline:var(--ring,2px solid var(--t-accent-2));outline-offset:var(--ring-offset,-2px)}`
    + `${each.map((n) => `#pick-${n}:focus:not(:focus-visible)~.names .n${n}`).join(',')}{outline:none}`;
}

/** What a column holds under its held rows: numbers, true and false, or words. Its held words align with it. */
function columnKinds(sheet: SheetGrid): Map<number, 'n' | 'b' | ''> {
  const tally = new Map<number, { n: number; b: number; t: number }>();
  for (const row of sheet.rows.slice(sheet.held, sheet.held + 400)) {
    for (const cell of row.cells) {
      const got = tally.get(cell.col) ?? { n: 0, b: 0, t: 0 };
      if (cell.kind === 'number' || cell.kind === 'date') got.n += 1;
      else if (cell.kind === 'bool' || cell.kind === 'error') got.b += 1;
      else got.t += 1;
      tally.set(cell.col, got);
    }
  }
  return new Map([...tally].map(([col, got]) => [col, got.n > got.t + got.b ? 'n' : got.b > got.t + got.n ? 'b' : '']));
}

function cellHtml(cell: SheetCell, attrs: string, held: boolean, align: 'n' | 'b' | '', measure: number): string {
  const classes: string[] = [];
  const spans = /colspan/.test(attrs);
  if (held) {
    if (align !== '' && cell.kind === 'text' && !spans) classes.push(align === 'n' ? 'hn' : 'hb');
  } else if (cell.kind === 'number' || cell.kind === 'date') classes.push('n');
  else if (cell.kind === 'bool' || cell.kind === 'error') classes.push('b');
  if (held && (cell.kind === 'number' || cell.kind === 'date')) classes.push('n');
  if (cell.big) classes.push('big');
  else if (cell.bold) classes.push('k');
  const cls = classes.length === 0 ? '' : ` class="${classes.join(' ')}"`;
  const words = escapeHtml(held ? cell.text.replace(/\s*\n\s*/g, ' ') : cell.text);
  /* Words wrap at their column's measure; a merged cell's words wrap at the width it spans. */
  const wraps = !held && cell.kind === 'text' && !spans;
  const inner = wraps ? `<div class="w"${measure !== SHEET_MEASURE ? ` style="max-width:${measure}px"` : ''}>${words}</div>` : words;
  return `<td${attrs}${cls}>${inner}</td>`;
}

/** The rows of one part of a sheet as table rows: a merge spans the rows it covers inside this part. */
function rowsHtml(sheet: SheetGrid, rows: SheetRow[], held: boolean): string {
  const rowIndex = new Map(rows.map((row, i) => [row.row, i]));
  const colIndex = new Map(sheet.cols.map((col, i) => [col, i]));
  const kinds = columnKinds(sheet);
  const spans = new Map<string, { cols: number; rows: number }>();
  const covered = new Set<string>();
  for (const m of sheet.merges) {
    const top = rowIndex.get(m.row);
    if (top === undefined || !colIndex.has(m.col)) continue;
    const cols = sheet.cols.filter((c) => c >= m.col && c <= m.toCol);
    const under = rows.filter((row) => row.row >= m.row && row.row <= m.toRow);
    spans.set(`${m.row}:${m.col}`, { cols: cols.length, rows: under.length });
    for (const row of under) for (const c of cols) if (row.row !== m.row || c !== m.col) covered.add(`${row.row}:${c}`);
  }
  return rows.map((row, i) => {
    const byCol = new Map(row.cells.map((cell) => [cell.col, cell]));
    const cls = held ? ` class="h h${i}${i === rows.length - 1 ? ' hl' : ''}"` : '';
    let out = `<tr${cls}><th class="rn" scope="row">${row.row}</th>`;
    sheet.cols.forEach((col, at) => {
      if (covered.has(`${row.row}:${col}`)) return;
      const cell = byCol.get(col);
      const span = spans.get(`${row.row}:${col}`);
      const attrs = `${span !== undefined && span.cols > 1 ? ` colspan="${span.cols}"` : ''}${span !== undefined && span.rows > 1 ? ` rowspan="${span.rows}"` : ''}`;
      out += cell === undefined ? `<td${attrs}></td>` : cellHtml(cell, attrs, held, kinds.get(col) ?? '', sheet.widths[at] ?? SHEET_MEASURE);
    });
    return `${out}</tr>`;
  }).join('');
}

/** ONE SHEET: its plain line when it has one, then its grid in its own scroll box, the letters and held rows at its top. */
function sheetHtml(sheet: SheetGrid, n: number, many: boolean): string {
  const label = many ? ` aria-labelledby="name-${n}"` : ` aria-label="${escapeHtml(sheet.name)}"`;
  const open = `<section class="sheet s${n}" data-sheet="${n}"${label}>`;
  if (sheet.chart) return `${open}<p class="plain" data-sheet-plain="">${escapeHtml(SHEET_WORDS.chartSheet)}</p></section>`;
  const plain = sheet.leftOut === null ? '' : `<p class="plain" data-sheet-plain="">${escapeHtml(sheet.leftOut)}</p>`;
  if (sheet.rows.length === 0) return `${open}${plain}<p class="plain" data-sheet-plain="">${escapeHtml(SHEET_WORDS.empty)}</p></section>`;
  const letters = `<thead><tr class="letters"><th class="rn" scope="col"></th>${sheet.cols.map((c) => `<th scope="col">${columnLetters(c)}</th>`).join('')}</tr></thead>`;
  const body = rowsHtml(sheet, sheet.rows.slice(0, sheet.held), true) + rowsHtml(sheet, sheet.rows.slice(sheet.held), false);
  const more = sheet.more ? `<p class="more" data-sheet-more="">${escapeHtml(SHEET_MORE_ROWS)}</p>` : '';
  return `${open}${plain}<div class="grid" tabindex="0" role="region" aria-label="${escapeHtml(sheet.name)}" data-sheet-grid="">`
    + `<table>${letters}<tbody>${body}</tbody></table>${more}</div></section>`;
}

/** THE SPREADSHEET AS THE READER'S FRAME DRAWS IT: its sheets' names when it has more than one, and each sheet. */
export function sheetPageDocument(read: Extract<SheetRead, { kind: 'sheets' }>, look: ReaderLook): string {
  const many = read.sheets.length > 1;
  const picks = many
    ? read.sheets.map((sheet, i) => `<input class="pick" type="radio" name="sheet" id="pick-${i + 1}" aria-label="${escapeHtml(sheet.name)}"${i === 0 ? ' checked' : ''}>`).join('')
    : '';
  const names = many
    ? `<nav class="names" aria-label="${SHEET_WORDS.sheets}">${read.sheets.map((sheet, i) => (
      `<label class="name n${i + 1}" id="name-${i + 1}" for="pick-${i + 1}" data-sheet-name="${i + 1}">${escapeHtml(sheet.name)}</label>`
    )).join('')}</nav>`
    : '';
  const sheets = read.sheets.map((sheet, i) => sheetHtml(sheet, i + 1, many)).join('');
  return readerPageDocument(read.title, look, SHEET + pickRules(read.sheets.length), `<main class="book">${picks}${names}<div class="sheets">${sheets}</div></main>`);
}
