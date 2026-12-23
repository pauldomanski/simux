

import type { StageFit, StageState } from './laneStage';

/** THE 44 KB LINE, in bytes (STAGE-SPEC.md section 2.2: "a design line, not a measurement", rounding 43,806 up). A page
 *  over it flips up; a page at it or under it reads beside the chat. */
export const STAGE_SIDE_BYTES = 44_000;
/** "Full of pictures": this many img, video or canvas tags, or more. An inline drawing is not counted, since marks and
 *  icons are drawn that way. */
export const STAGE_MANY_PICTURES = 3;

/** What a page's own text says of its size. `width` is the widest width in points the page says it needs, or null when
 *  it states none. */
export interface PageMeasure { bytes: number; pictures: number; width: number | null }

/** How much of one start tag is read for its attributes. A tag longer than this (a picture carried inline in its own
 *  src) is not one the measure needs to read to its end. */
const TAG_READ = 4096;

/** The start of every tag the measure reads. The lookahead keeps a custom element whose name merely begins with one of
 *  these (img-compare) from counting. */
const TAG_START = /<(\/style|style|img|video|canvas|meta|html|body)(?=[\s/>])/gi;

const NAME_ATTRIBUTE = /[\s"']name\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const CONTENT_ATTRIBUTE = /[\s"']content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const STYLE_ATTRIBUTE = /[\s"']style\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const PLAIN_NUMBER = /^[0-9.]+$/;

/** The text's length in UTF-8 bytes, counted without building the bytes: a page can be 32 MB. An unpaired surrogate
 *  counts three, as the encoder writes its replacement. */
function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/** A positive plain number, or null: `1200` is one, `device-width` and `100%` are not. */
function plainNumber(value: string): number | null {
  const text = value.trim();
  if (!PLAIN_NUMBER.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** One attribute's value off a start tag, or null when the tag does not carry it. */
function attribute(tag: string, pattern: RegExp): string | null {
  const found = pattern.exec(tag);
  return found === null ? null : found[1] ?? found[2] ?? found[3] ?? '';
}

/** The start tag that begins at `at`, to its closing bracket, or null when it does not close inside the bound. */
function startTag(text: string, at: number): string | null {
  const head = text.slice(at, at + TAG_READ);
  const end = head.indexOf('>');
  return end === -1 ? null : head.slice(0, end + 1);
}

/** The width a viewport meta states as a number, or null: `width=1200` is one, `width=device-width` is not. */
function viewportWidth(tag: string): number | null {
  const name = attribute(tag, NAME_ATTRIBUTE);
  if (name === null || name.trim().toLowerCase() !== 'viewport') return null;
  const content = attribute(tag, CONTENT_ATTRIBUTE);
  if (content === null) return null;
  for (const part of content.split(/[,;]/)) {
    const equals = part.indexOf('=');
    if (equals === -1 || part.slice(0, equals).trim().toLowerCase() !== 'width') continue;
    return plainNumber(part.slice(equals + 1));
  }
  return null;
}

/** A length in px as a number, or null for any other unit or word. */
function pxValue(value: string): number | null {
  let text = value.trim().toLowerCase();
  const bang = text.indexOf('!');
  if (bang !== -1) text = text.slice(0, bang).trim();
  return text.endsWith('px') ? plainNumber(text.slice(0, -2)) : null;
}

/** The widest `width` or `min-width` in px among one block's declarations, or null. `max-width` is not one: it says how
 *  wide the page may grow, not how wide it needs to be. */
function declaredWidth(block: string): number | null {
  let widest: number | null = null;
  for (const declaration of block.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon === -1) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    if (property !== 'width' && property !== 'min-width') continue;
    const px = pxValue(declaration.slice(colon + 1));
    if (px !== null && (widest === null || px > widest)) widest = px;
  }
  return widest;
}

/** Is this the selector of a rule about the whole page: html, body or :root, and nothing else? A list counts when
 *  every part of it is one of the three (`html, body`). */
function wholePage(selector: string): boolean {
  return selector.split(',').every((part) => {
    const one = part.trim().toLowerCase();
    return one === 'html' || one === 'body' || one === ':root';
  });
}

/** A sheet with its comments taken out, in one walk. */
function withoutComments(sheet: string): string {
  let out = '';
  let at = 0;
  for (;;) {
    const open = sheet.indexOf('/*', at);
    if (open === -1) return out + sheet.slice(at);
    out += sheet.slice(at, open);
    const close = sheet.indexOf('*/', open + 2);
    if (close === -1) return out;
    at = close + 2;
  }
}

/**
 * The widest width one style sheet states for the whole page, or null. Only a rule at the sheet's top level counts,
 * and only when its whole selector is html, body or :root. A WIDTH INSIDE A MEDIA QUERY IS NOT ONE: it says what the
 * page does at some other width, not what it needs, so nothing inside any at rule's block is read.
 */
function sheetWidth(sheet: string): number | null {
  const css = withoutComments(sheet);
  let widest: number | null = null;
  let depth = 0;
  let from = 0;
  let blockFrom = 0;
  let takes = false;
  for (let i = 0; i < css.length; i += 1) {
    const ch = css.charCodeAt(i);
    if (ch === 34 || ch === 39) {
      /* A quoted string may hold a brace; step over it whole. */
      const close = css.indexOf(css[i], i + 1);
      if (close === -1) break;
      i = close;
    } else if (ch === 123) {
      if (depth === 0) {
        takes = wholePage(css.slice(from, i));
        blockFrom = i + 1;
      }
      depth += 1;
    } else if (ch === 125) {
      if (depth > 0) depth -= 1;
      if (depth === 0) {
        if (takes) {
          const width = declaredWidth(css.slice(blockFrom, i));
          if (width !== null && (widest === null || width > widest)) widest = width;
        }
        takes = false;
        from = i + 1;
      }
    } else if (ch === 59 && depth === 0) {
      /* An at rule with no block of its own (an import, a charset) ends here. */
      from = i + 1;
    }
  }
  return widest;
}

/**
 * MEASURE ONE PAGE FROM ITS OWN TEXT.
 *
 *   - `bytes`: the text's length in UTF-8 bytes;
 *   - `pictures`: how many img, video and canvas start tags it holds;
 *   - `width`: the widest width in points the page says it needs. It is read from a viewport meta whose width is a
 *     number, and from a `min-width` or `width` in px on html or body: their own style attribute, or a style rule whose
 *     whole selector is html, body or :root. Null when the page states none.
 *
 * Whatever stands inside a style block is the sheet's, never a tag, as a browser reads it. Never throws: text that is
 * no text at all measures as an empty page.
 */
export function measurePage(text: string): PageMeasure {
  if (typeof text !== 'string') return { bytes: 0, pictures: 0, width: null };
  let pictures = 0;
  let width: number | null = null;
  const widen = (found: number | null): void => {
    if (found !== null && (width === null || found > width)) width = found;
  };
  try {
    /* Where an open style block's text begins, or -1 outside one. */
    let sheetFrom = -1;
    for (const match of text.matchAll(TAG_START)) {
      const name = match[1].toLowerCase();
      const at = match.index ?? 0;
      if (sheetFrom !== -1) {
        if (name === '/style') {
          widen(sheetWidth(text.slice(sheetFrom, at)));
          sheetFrom = -1;
        }
        continue;
      }
      if (name === 'img' || name === 'video' || name === 'canvas') {
        pictures += 1;
        continue;
      }
      if (name === '/style') continue;
      const tag = startTag(text, at);
      if (name === 'style') {
        sheetFrom = at + (tag === null ? match[0].length : tag.length);
        continue;
      }
      if (tag === null) continue;
      if (name === 'meta') widen(viewportWidth(tag));
      else widen(declaredWidth(attribute(tag, STYLE_ATTRIBUTE) ?? ''));
    }
    /* A style block the page never closes runs to the end, as a browser reads it. */
    if (sheetFrom !== -1) widen(sheetWidth(text.slice(sheetFrom)));
  } catch {
    /* What was read before the fault stands. */
  }
  return { bytes: utf8Bytes(text), pictures, width };
}

/** WIDE OR SHORT. Wide when the page is over the 44 KB line, or holds `STAGE_MANY_PICTURES` pictures or more, or says
 *  it needs more width than the side card has at this stage. Anything else is short. */
export function fitOf(measure: PageMeasure, sideWidth: number): StageFit {
  if (measure.bytes > STAGE_SIDE_BYTES) return 'wide';
  if (measure.pictures >= STAGE_MANY_PICTURES) return 'wide';
  if (measure.width !== null && measure.width > sideWidth) return 'wide';
  return 'short';
}

/** THE STATE A PAGE OPENS IN: his own last choice for that sort of page when he has made one, else the whole stage for
 *  a wide page and the side card for a short one. */
export function openingState(fit: StageFit, choice: StageState | null): StageState {
  return choice ?? (fit === 'wide' ? 'flip' : 'side');
}
