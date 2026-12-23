

import {
  base64Of, escapeHtml, folderOf, joinPath, Package, packageFault as fault, PART_MAX, PICTURE_MIME, relOfType, relsOf, type Rel,
} from './ooxmlPackage';

export { escapeHtml };

/** The one line the reader shows for a Word file it cannot read here. */
export const WORD_UNREADABLE = 'This Word file could not be read here.';

/** A Word file read: its page (the article's inner HTML and the document's own title), or the reader's one line. */
export type WordRead =
  | { kind: 'page'; title: string | null; body: string }
  | { kind: 'failed'; line: string; detail: string };

/** The most one part may expand to. A Word file over the core's 4 MB read never reaches here; this bounds a part that
 *  claims more than any real document holds. */
export const WORD_PART_MAX = PART_MAX;

/* ---- READING THE XML -------------------------------------------------------------------------------------------- */

/** WordprocessingML, in its transitional and strict spellings. */
const W_NS = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
]);
const R_NS = [
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://purl.oclc.org/ooxml/officeDocument/relationships',
];

const elements = (el: Element): Element[] => Array.from(el.children);

/** Is this a WordprocessingML element of this name? */
function isW(el: Element, name: string): boolean {
  return el.localName === name && W_NS.has(el.namespaceURI ?? '');
}

function wChild(el: Element | null, name: string): Element | null {
  if (el === null) return null;
  for (const child of elements(el)) if (isW(child, name)) return child;
  return null;
}

function wChildren(el: Element, name: string): Element[] {
  return elements(el).filter((child) => isW(child, name));
}

/** A WordprocessingML attribute (`w:val` and its kind), or null. */
function wAttr(el: Element | null, name: string): string | null {
  if (el === null) return null;
  for (const ns of W_NS) {
    const value = el.getAttributeNS(ns, name);
    if (value !== null && value !== '') return value;
  }
  const plain = el.getAttribute(`w:${name}`);
  return plain === null || plain === '' ? null : plain;
}

/** A relationship attribute (`r:id`, `r:embed`), or null. */
function rAttr(el: Element, name: string): string | null {
  for (const ns of R_NS) {
    const value = el.getAttributeNS(ns, name);
    if (value !== null && value !== '') return value;
  }
  const plain = el.getAttribute(`r:${name}`);
  return plain === null || plain === '' ? null : plain;
}

/** The first element under this one, at any depth, of this local name. */
function deep(el: Element, localName: string): Element | null {
  for (const child of elements(el)) {
    if (child.localName === localName) return child;
    const found = deep(child, localName);
    if (found !== null) return found;
  }
  return null;
}

/** A toggle (`<w:b/>`, `<w:b w:val="0"/>`): on unless it says off. */
function toggled(el: Element | null): boolean {
  if (el === null) return false;
  const value = (wAttr(el, 'val') ?? '').toLowerCase();
  return !['0', 'false', 'off', 'none'].includes(value);
}

/* ---- STYLES AND NUMBERING --------------------------------------------------------------------------------------- */

interface Marks {
  b: boolean;
  i: boolean;
  u: boolean;
  s: boolean;
  v: '' | 'sup' | 'sub';
}

const NO_MARKS: Marks = { b: false, i: false, u: false, s: false, v: '' };

interface Style {
  name: string;
  basedOn: string | null;
  outline: number | null;
  num: { id: string; level: number } | null;
  marks: Partial<Marks>;
}

/** The run marks a `w:rPr` sets, each only where it says so. */
function marksOf(rPr: Element | null): Partial<Marks> {
  const out: Partial<Marks> = {};
  if (rPr === null) return out;
  const b = wChild(rPr, 'b');
  if (b !== null) out.b = toggled(b);
  const i = wChild(rPr, 'i');
  if (i !== null) out.i = toggled(i);
  const u = wChild(rPr, 'u');
  if (u !== null) out.u = (wAttr(u, 'val') ?? 'single').toLowerCase() !== 'none';
  const strike = wChild(rPr, 'strike') ?? wChild(rPr, 'dstrike');
  if (strike !== null) out.s = toggled(strike);
  const align = wAttr(wChild(rPr, 'vertAlign'), 'val');
  if (align !== null) out.v = align === 'superscript' ? 'sup' : align === 'subscript' ? 'sub' : '';
  return out;
}

function numPrOf(pPr: Element | null): { id: string; level: number } | null {
  const numPr = wChild(pPr, 'numPr');
  if (numPr === null) return null;
  const id = wAttr(wChild(numPr, 'numId'), 'val');
  if (id === null) return null;
  return { id, level: Math.min(8, Math.max(0, Number(wAttr(wChild(numPr, 'ilvl'), 'val') ?? '0') || 0)) };
}

function outlineOf(pPr: Element | null): number | null {
  const value = wAttr(wChild(pPr, 'outlineLvl'), 'val');
  if (value === null) return null;
  const level = Number(value);
  return Number.isInteger(level) && level >= 0 && level < 9 ? level : null;
}

function stylesOf(doc: Document | null): Map<string, Style> {
  const styles = new Map<string, Style>();
  if (doc === null) return styles;
  for (const el of Array.from(doc.getElementsByTagName('*'))) {
    if (!isW(el, 'style')) continue;
    const id = wAttr(el, 'styleId');
    if (id === null) continue;
    const pPr = wChild(el, 'pPr');
    styles.set(id, {
      name: (wAttr(wChild(el, 'name'), 'val') ?? id).toLowerCase(),
      basedOn: wAttr(wChild(el, 'basedOn'), 'val'),
      outline: outlineOf(pPr),
      num: numPrOf(pPr),
      marks: marksOf(wChild(el, 'rPr')),
    });
  }
  return styles;
}

/** A style and the styles it is based on, nearest first, ten deep at most. */
function styleChain(styles: Map<string, Style>, id: string | null): Style[] {
  const chain: Style[] = [];
  let at = id;
  while (at !== null && chain.length < 10) {
    const style = styles.get(at);
    if (style === undefined) break;
    chain.push(style);
    at = style.basedOn;
  }
  return chain;
}

interface Level {
  format: string;
  start: number;
}

/** Each list's levels, by its `numId`: the abstract list's own levels, under any level its `num` overrides. */
function numberingOf(doc: Document | null): Map<string, Map<number, Level>> {
  const lists = new Map<string, Map<number, Level>>();
  if (doc === null) return lists;
  const root = doc.documentElement;
  const levelsOf = (owner: Element): Map<number, Level> => {
    const levels = new Map<number, Level>();
    for (const lvl of wChildren(owner, 'lvl')) {
      const at = Number(wAttr(lvl, 'ilvl') ?? '0') || 0;
      levels.set(at, {
        format: wAttr(wChild(lvl, 'numFmt'), 'val') ?? 'decimal',
        start: Number(wAttr(wChild(lvl, 'start'), 'val') ?? '1') || 1,
      });
    }
    return levels;
  };
  const abstract = new Map<string, Map<number, Level>>();
  for (const el of wChildren(root, 'abstractNum')) {
    const id = wAttr(el, 'abstractNumId');
    if (id !== null) abstract.set(id, levelsOf(el));
  }
  for (const el of wChildren(root, 'num')) {
    const id = wAttr(el, 'numId');
    if (id === null) continue;
    const levels = new Map(abstract.get(wAttr(wChild(el, 'abstractNumId'), 'val') ?? '') ?? []);
    for (const override of wChildren(el, 'lvlOverride')) {
      const at = Number(wAttr(override, 'ilvl') ?? '0') || 0;
      const own = wChild(override, 'lvl');
      const was = levels.get(at) ?? { format: 'decimal', start: 1 };
      const start = wAttr(wChild(override, 'startOverride'), 'val');
      levels.set(at, {
        format: own === null ? was.format : wAttr(wChild(own, 'numFmt'), 'val') ?? was.format,
        start: start !== null ? Number(start) || 1 : own === null ? was.start : Number(wAttr(wChild(own, 'start'), 'val') ?? was.start) || 1,
      });
    }
    lists.set(id, levels);
  }
  return lists;
}

/** The HTML list a Word number format draws: bullets, or numbers in the kind the format names. */
function listKind(format: string): { ordered: boolean; type: string | null } | null {
  switch (format) {
    case 'none': return null;
    case 'bullet': return { ordered: false, type: null };
    case 'lowerLetter': return { ordered: true, type: 'a' };
    case 'upperLetter': return { ordered: true, type: 'A' };
    case 'lowerRoman': return { ordered: true, type: 'i' };
    case 'upperRoman': return { ordered: true, type: 'I' };
    default: return { ordered: true, type: null };
  }
}

/* ---- WRITING HTML ----------------------------------------------------------------------------------------------- */

/** Only a web or mail address is ever a link; anything else (a script, a file, a custom scheme) is its words alone. */
function safeHref(href: string): string | null {
  const said = href.trim();
  return /^(https?:|mailto:)/i.test(said) ? said : null;
}

/** An id the page can carry: letters, digits and a few marks; anything else becomes an underscore. */
const safeId = (name: string): string => name.replace(/[^A-Za-z0-9_.:-]/g, '_');

/** One piece of a paragraph: its words (escaped), a picture, or a mark that puts nothing on the page by itself (a
 *  break, a tab, a bookmark's anchor); its run marks; and the link it is part of. */
interface Piece {
  html: string;
  kind: 'words' | 'picture' | 'mark';
  marks: Marks;
  href: string | null;
}

const sameMarks = (a: Marks, b: Marks): boolean => a.b === b.b && a.i === b.i && a.u === b.u && a.s === b.s && a.v === b.v;

/** The pieces as HTML: neighbours with one link share one `a`, neighbours with the same marks share their tags. */
function piecesHtml(pieces: readonly Piece[]): string {
  let out = '';
  let i = 0;
  while (i < pieces.length) {
    const href = pieces[i]!.href;
    let j = i;
    while (j < pieces.length && pieces[j]!.href === href) j += 1;
    let inner = '';
    let k = i;
    while (k < j) {
      const marks = pieces[k]!.marks;
      let words = '';
      while (k < j && sameMarks(pieces[k]!.marks, marks)) { words += pieces[k]!.html; k += 1; }
      if (marks.v !== '') words = `<${marks.v}>${words}</${marks.v}>`;
      if (marks.s) words = `<s>${words}</s>`;
      if (marks.u) words = `<u>${words}</u>`;
      if (marks.i) words = `<em>${words}</em>`;
      if (marks.b) words = `<strong>${words}</strong>`;
      inner += words;
    }
    out += href === null ? inner : `<a href="${escapeHtml(href)}">${inner}</a>`;
    i = j;
  }
  return out;
}

/** True when the pieces put something on the page: a word that is not space, or a picture. */
const showsSomething = (pieces: readonly Piece[]): boolean => pieces.some((p) => (
  p.kind === 'picture' || (p.kind === 'words' && p.html.trim() !== '')
));

/* ---- THE DOCUMENT ----------------------------------------------------------------------------------------------- */

/** One block in reading order: plain HTML, or one paragraph of a list, which is nested once the run of them ends. */
type Block =
  | { t: 'html'; html: string }
  | { t: 'item'; list: string; level: number; ordered: boolean; type: string | null; start: number; html: string };

class Reader {
  private readonly styles: Map<string, Style>;
  private readonly lists: Map<string, Map<number, Level>>;
  private readonly rels: Map<string, Rel>;
  /** How many items each list has counted at each level, so a numbered list that pauses for a paragraph goes on. */
  private readonly counted = new Map<string, number[]>();
  /** The fields open around the words being read: their instruction, and the address a HYPERLINK field names. */
  private readonly fields: { instr: string; href: string | null }[] = [];
  private readonly titled: boolean;
  firstHeading: string | null = null;

  constructor(private readonly pkg: Package, part: string, body: Element) {
    this.rels = relsOf(pkg, part);
    const styles = relOfType(this.rels, '/styles');
    const numbering = relOfType(this.rels, '/numbering');
    this.styles = stylesOf(pkg.xmlOf(styles?.target ?? joinPath(folderOf(part), 'styles.xml')));
    this.lists = numberingOf(pkg.xmlOf(numbering?.target ?? joinPath(folderOf(part), 'numbering.xml')));
    this.titled = Array.from(body.getElementsByTagName('*')).some((el) => (
      isW(el, 'pStyle') && styleChain(this.styles, wAttr(el, 'val')).some((s) => s.name === 'title')
    ));
  }

  /* ---- blocks ---- */

  /** Every block under a body, a cell or a content control, as HTML. */
  blocksHtml(container: Element): string {
    return this.joinBlocks(this.blocks(container));
  }

  private blocks(container: Element): Block[] {
    const out: Block[] = [];
    for (const el of elements(container)) {
      if (isW(el, 'p')) {
        const block = this.paragraph(el);
        if (block !== null) out.push(block);
      } else if (isW(el, 'tbl')) {
        out.push({ t: 'html', html: this.table(el) });
      } else if (isW(el, 'sdt')) {
        const content = wChild(el, 'sdtContent');
        if (content !== null) out.push(...this.blocks(content));
      } else if (isW(el, 'customXml') || isW(el, 'ins') || isW(el, 'moveTo')) {
        out.push(...this.blocks(el));
      }
    }
    return out;
  }

  private paragraph(p: Element): Block | null {
    const pPr = wChild(p, 'pPr');
    const chain = styleChain(this.styles, wAttr(wChild(pPr, 'pStyle'), 'val'));
    /* A paragraph style's own run marks (a heading style's bold, a quote style's italic) are Word's look for that kind
     * of block; SIMUX's look draws each kind of block its own way, so only a run's own marks and its character style
     * count. */
    const pieces = this.inline(p, NO_MARKS, null);
    if (!showsSomething(pieces)) return null;
    const html = piecesHtml(pieces);

    const heading = this.headingLevel(pPr, chain);
    if (heading !== null) {
      if (this.firstHeading === null) this.firstHeading = plainWords(pieces);
      return { t: 'html', html: `<h${heading}>${html}</h${heading}>` };
    }
    const num = numPrOf(pPr) ?? chain.find((style) => style.num !== null)?.num ?? null;
    if (num !== null && num.id !== '0') {
      const level = this.lists.get(num.id)?.get(num.level) ?? { format: 'bullet', start: 1 };
      const kind = listKind(level.format);
      if (kind !== null) {
        const counts = this.counted.get(num.id) ?? [];
        const before = counts[num.level] ?? 0;
        counts[num.level] = before + 1;
        counts.length = num.level + 1;
        this.counted.set(num.id, counts);
        return {
          t: 'item', list: num.id, level: num.level, ordered: kind.ordered, type: kind.type, start: level.start + before, html,
        };
      }
    }
    if (chain.some((style) => /quote/.test(style.name))) return { t: 'html', html: `<blockquote><p>${html}</p></blockquote>` };
    return { t: 'html', html: `<p>${html}</p>` };
  }

  /** A heading's level on the page: a Title is the page's one top heading; under a Title, Heading 1 is the second. */
  private headingLevel(pPr: Element | null, chain: Style[]): number | null {
    if (chain.some((style) => style.name === 'title')) return 1;
    let outline = outlineOf(pPr);
    if (outline === null) {
      for (const style of chain) {
        const named = /^heading\s*([1-9])$/.exec(style.name);
        if (named !== null) { outline = Number(named[1]) - 1; break; }
        if (style.outline !== null) { outline = style.outline; break; }
      }
    }
    if (outline === null) return null;
    return Math.min(6, outline + (this.titled ? 2 : 1));
  }

  /** A run of list paragraphs, nested by their levels: deeper items stand inside the item before them. */
  private joinBlocks(blocks: readonly Block[]): string {
    let out = '';
    let i = 0;
    while (i < blocks.length) {
      const block = blocks[i]!;
      if (block.t === 'html') { out += block.html; i += 1; continue; }
      let j = i;
      while (j < blocks.length && blocks[j]!.t === 'item') j += 1;
      out += listsHtml(blocks.slice(i, j) as Extract<Block, { t: 'item' }>[]);
      i = j;
    }
    return out;
  }

  private table(tbl: Element): string {
    const rows: { head: boolean; cells: { html: string; span: number; rows: number }[] }[] = [];
    /* A cell merged down from the row above is that cell's, not one of its own: the open merges, by grid column. */
    const merging = new Map<number, { rows: number }>();
    const rowsOf = (el: Element): Element[] => elements(el).flatMap((child) => {
      if (isW(child, 'tr')) return [child];
      if (isW(child, 'sdt')) { const content = wChild(child, 'sdtContent'); return content === null ? [] : rowsOf(content); }
      if (isW(child, 'customXml')) return rowsOf(child);
      return [];
    });
    const cellsOf = (el: Element): Element[] => elements(el).flatMap((child) => {
      if (isW(child, 'tc')) return [child];
      if (isW(child, 'sdt')) { const content = wChild(child, 'sdtContent'); return content === null ? [] : cellsOf(content); }
      if (isW(child, 'customXml')) return cellsOf(child);
      return [];
    });
    for (const tr of rowsOf(tbl)) {
      const head = toggled(wChild(wChild(tr, 'trPr'), 'tblHeader'));
      const cells: { html: string; span: number; rows: number }[] = [];
      let column = 0;
      for (const tc of cellsOf(tr)) {
        const tcPr = wChild(tc, 'tcPr');
        const span = Math.max(1, Number(wAttr(wChild(tcPr, 'gridSpan'), 'val') ?? '1') || 1);
        const vMerge = wChild(tcPr, 'vMerge');
        const restart = vMerge !== null && (wAttr(vMerge, 'val') ?? '') === 'restart';
        const open = merging.get(column);
        if (vMerge !== null && !restart && open !== undefined) {
          open.rows += 1;
        } else {
          const cell = { html: this.blocksHtml(tc), span, rows: 1 };
          cells.push(cell);
          if (restart) merging.set(column, cell);
          else merging.delete(column);
        }
        column += span;
      }
      rows.push({ head, cells });
    }
    let headRows = 0;
    while (headRows < rows.length && rows[headRows]!.head) headRows += 1;
    const rowHtml = (row: (typeof rows)[number], tag: 'th' | 'td'): string => `<tr>${row.cells.map((cell) => (
      `<${tag}${cell.span > 1 ? ` colspan="${cell.span}"` : ''}${cell.rows > 1 ? ` rowspan="${cell.rows}"` : ''}>${cell.html}</${tag}>`
    )).join('')}</tr>`;
    const head = rows.slice(0, headRows).map((row) => rowHtml(row, 'th')).join('');
    const body = rows.slice(headRows).map((row) => rowHtml(row, 'td')).join('');
    return `<div class="table"><table>${head === '' ? '' : `<thead>${head}</thead>`}<tbody>${body}</tbody></table></div>`;
  }

  /* ---- words ---- */

  /** A paragraph's words, or a link's, or a content control's, as pieces under the marks its style gives them. */
  private inline(container: Element, base: Marks, href: string | null): Piece[] {
    const out: Piece[] = [];
    for (const el of elements(container)) {
      if (isW(el, 'r')) out.push(...this.run(el, base, href));
      else if (isW(el, 'hyperlink')) out.push(...this.inline(el, base, this.hyperlink(el) ?? href));
      else if (isW(el, 'fldSimple')) out.push(...this.inline(el, base, fieldHref(wAttr(el, 'instr') ?? '') ?? href));
      else if (isW(el, 'sdt')) {
        const content = wChild(el, 'sdtContent');
        if (content !== null) out.push(...this.inline(content, base, href));
      } else if (isW(el, 'ins') || isW(el, 'moveTo') || isW(el, 'smartTag') || isW(el, 'customXml') || isW(el, 'dir') || isW(el, 'bdo')) {
        out.push(...this.inline(el, base, href));
      } else if (isW(el, 'bookmarkStart')) {
        const name = wAttr(el, 'name');
        if (name !== null && name !== '_GoBack') out.push({ html: `<a id="${escapeHtml(safeId(name))}"></a>`, kind: 'mark', marks: NO_MARKS, href: null });
      }
    }
    return out;
  }

  /** The address a `w:hyperlink` names: a web or mail address through its relationship, or a place in this page. */
  private hyperlink(el: Element): string | null {
    const id = rAttr(el, 'id');
    if (id !== null) {
      const rel = this.rels.get(id);
      return rel !== undefined && rel.external ? safeHref(rel.target) : null;
    }
    const anchor = wAttr(el, 'anchor');
    return anchor === null ? null : `#${safeId(anchor)}`;
  }

  private run(r: Element, base: Marks, href: string | null): Piece[] {
    const rPr = wChild(r, 'rPr');
    if (toggled(wChild(rPr, 'vanish'))) return [];
    const own = marksOf(rPr);
    const character = styleChain(this.styles, wAttr(wChild(rPr, 'rStyle'), 'val'))
      .reduceRight<Partial<Marks>>((marks, style) => ({ ...marks, ...style.marks }), {});
    const marks: Marks = { ...base, ...character, ...own };
    const out: Piece[] = [];
    const link = (): string | null => {
      for (let i = this.fields.length - 1; i >= 0; i -= 1) if (this.fields[i]!.href !== null) return this.fields[i]!.href;
      return href;
    };
    const words = (text: string): void => { out.push({ html: escapeHtml(text), kind: 'words', marks, href: link() }); };
    const mark = (html: string): void => { out.push({ html, kind: 'mark', marks, href: link() }); };
    for (const el of elements(r)) {
      if (isW(el, 't')) words(el.textContent ?? '');
      else if (isW(el, 'tab') || isW(el, 'ptab')) mark('<span class="tab"> </span>');
      else if (isW(el, 'br')) {
        const type = wAttr(el, 'type');
        if (type === null || type === 'textWrapping') mark('<br>');
      } else if (isW(el, 'cr')) mark('<br>');
      else if (isW(el, 'noBreakHyphen')) words('‑');
      else if (isW(el, 'softHyphen')) words('­');
      else if (isW(el, 'fldChar')) this.fieldChar(wAttr(el, 'fldCharType'));
      else if (isW(el, 'instrText')) { const open = this.fields[this.fields.length - 1]; if (open !== undefined) open.instr += el.textContent ?? ''; }
      else if (isW(el, 'drawing') || isW(el, 'pict') || isW(el, 'object') || el.localName === 'AlternateContent') {
        const picture = this.picture(el);
        if (picture !== null) out.push({ html: picture, kind: 'picture', marks: NO_MARKS, href: link() });
      }
    }
    return out;
  }

  /** A complex field's begin, separate and end: a HYPERLINK field's result is a link. */
  private fieldChar(type: string | null): void {
    if (type === 'begin') {
      if (this.fields.length >= 32) this.fields.length = 0;
      this.fields.push({ instr: '', href: null });
    } else if (type === 'separate') {
      const open = this.fields[this.fields.length - 1];
      if (open !== undefined) open.href = fieldHref(open.instr);
    } else if (type === 'end') {
      this.fields.pop();
    }
  }

  /** A picture the run carries, as an `img` with the picture inline as a data address, or null. */
  private picture(el: Element): string | null {
    /* WordprocessingML drawing: its blip names the picture; VML (an older file, or an object's still): its imagedata. */
    const blip = deep(el, 'blip');
    const vml = blip === null ? deep(el, 'imagedata') : null;
    const id = blip !== null ? rAttr(blip, 'embed') : vml !== null ? rAttr(vml, 'id') : null;
    if (id === null) return null;
    const rel = this.rels.get(id);
    if (rel === undefined || rel.external) return null;
    const ext = (rel.target.split('.').pop() ?? '').toLowerCase();
    const mime = PICTURE_MIME[ext];
    const bytes = mime === undefined ? null : this.pkg.bytesOf(rel.target);
    if (mime === undefined || bytes === null || bytes.length === 0) return null;
    const described = deep(el, 'docPr');
    const alt = (described?.getAttribute('descr') || described?.getAttribute('title') || vml?.getAttribute('o:title') || '').trim();
    const extent = deep(el, 'extent');
    const px = (emu: string | null): number | null => {
      const n = Number(emu);
      return Number.isFinite(n) && n > 0 ? Math.max(1, Math.round(n / 9525)) : null;
    };
    const width = px(extent?.getAttribute('cx') ?? null);
    const height = px(extent?.getAttribute('cy') ?? null);
    const size = width !== null && height !== null ? ` width="${width}" height="${height}"` : '';
    return `<img src="data:${mime};base64,${base64Of(bytes)}" alt="${escapeHtml(alt)}"${size}>`;
  }
}

/** The address a HYPERLINK field's instruction names, when it names a web or mail address. */
function fieldHref(instr: string): string | null {
  const said = /^\s*HYPERLINK\s+(.*)$/i.exec(instr);
  if (said === null) return null;
  const rest = said[1]!;
  const local = /\\l\s+"([^"]*)"/.exec(rest);
  if (local !== null) return `#${safeId(local[1]!)}`;
  const address = /"([^"]*)"/.exec(rest)?.[1] ?? rest.trim().split(/\s+/)[0] ?? '';
  return safeHref(address);
}

/** A run of list paragraphs as nested lists. A paragraph deeper than the one before it starts a list inside that item;
 *  a change of kind at one level starts a new list there. */
function listsHtml(items: readonly Extract<Block, { t: 'item' }>[]): string {
  let i = 0;
  const list = (level: number): string => {
    const first = items[i]!;
    const tag = first.ordered ? 'ol' : 'ul';
    const attrs = `${first.ordered && first.start !== 1 ? ` start="${first.start}"` : ''}${first.type !== null ? ` type="${first.type}"` : ''}`;
    let out = `<${tag}${attrs}>`;
    while (i < items.length && items[i]!.level >= level) {
      const item = items[i]!;
      if (item.level === level) {
        if (item !== first && (item.ordered !== first.ordered || item.list !== first.list)) break;
        out += `<li>${item.html}`;
        i += 1;
        while (i < items.length && items[i]!.level > level) out += list(items[i]!.level);
        out += '</li>';
      } else {
        out += `<li>${list(item.level)}</li>`;
      }
    }
    return `${out}</${tag}>`;
  };
  let out = '';
  while (i < items.length) out += list(items[i]!.level);
  return out;
}

/** The words of pieces, as one plain line. */
function plainWords(pieces: readonly Piece[]): string {
  const html = pieces.filter((p) => p.kind === 'words').map((p) => p.html).join(' ');
  return html.replace(/<[^>]*>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

/** The document's own title, from its core properties. */
function coreTitle(pkg: Package, rels: Map<string, Rel>): string | null {
  const core = relOfType(rels, '/core-properties')?.target ?? 'docProps/core.xml';
  const doc = pkg.has(core) ? pkg.xmlOf(core) : null;
  if (doc === null) return null;
  for (const el of Array.from(doc.getElementsByTagName('*'))) {
    if (el.localName === 'title') {
      const title = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
      return title === '' ? null : title;
    }
  }
  return null;
}

/** READ A WORD FILE into one page, or the reader's one line. Never throws. */
export function readWordFile(bytes: Uint8Array): WordRead {
  try {
    const pkg = new Package(bytes);
    const packageRels = relsOf(pkg, '');
    const main = relOfType(packageRels, '/officeDocument')?.target ?? 'word/document.xml';
    const doc = pkg.xmlOf(main);
    if (doc === null) return fault(`${main} is missing, so this is not a Word document`);
    const body = elements(doc.documentElement).find((el) => isW(el, 'body')) ?? null;
    if (!isW(doc.documentElement, 'document') || body === null) return fault(`${main} has no document body`);
    const reader = new Reader(pkg, main, body);
    const html = reader.blocksHtml(body);
    return { kind: 'page', title: coreTitle(pkg, packageRels) ?? reader.firstHeading, body: html };
  } catch (error) {
    return { kind: 'failed', line: WORD_UNREADABLE, detail: error instanceof Error ? error.message : String(error) };
  }
}

/* ---- THE PAGE ---------------------------------------------------------------------------------------------------- */

/** The register tokens the page's sheet uses, read off the app's root by the reader and handed in as values. */
export const WORD_PAGE_TOKENS = [
  '--timeline-sheet', '--t-text', '--t-text-2', '--t-mute', '--t-mute-2', '--t-line', '--t-line-2', '--t-accent-2',
  '--t-recess-bg', '--type-body', '--type-prose-lg', '--type-heading-sm', '--type-heading', '--type-display-sm',
  '--type-display-lg', '--track-display', '--track-title', '--radius-control', '--hair', '--font-mono',
] as const;

/** What the page wears: the register's light, its token values, and the app's own faces. */
export interface WordPageLook {
  scheme: 'dark' | 'light';
  tokens: Readonly<Partial<Record<(typeof WORD_PAGE_TOKENS)[number], string>>>;
  /** The app's own `@font-face` rules for Inter and JetBrains Mono, so the page sets in SIMUX's faces. */
  fonts: string;
}

/** A token value that stays a value: nothing that could close the rule or the sheet. */
const cleanValue = (value: string): string | null => (/[<>{};]/.test(value) || value.trim() === '' ? null : value.trim());

/* SIMUX'S READING LOOK, the reading view's own rules (components/kinds/page/Reading.module.css) set over the page's
 * plain elements: the sheet's ground, a 680 point column, Inter at the reading size, headings in the text tone, the
 * accent's clay dots and links, numbers in the mono face, tables ruled by hairlines. Every colour is a register token
 * handed in by the reader; a size names its step of the scale as its fallback. */
const SHEET = `
*,*::before,*::after{box-sizing:border-box}
html{background:var(--timeline-sheet)}
body{margin:0;font-family:'Inter Variable',Inter,system-ui,sans-serif;color:var(--t-text-2);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
.doc{max-width:680px;margin:0 auto;padding:56px 40px 96px;font-size:var(--type-heading-sm,15px);line-height:1.7;overflow-wrap:break-word;word-break:break-word}
.doc>:first-child{margin-top:0}
h1,h2,h3,h4,h5,h6{color:var(--t-text);font-weight:650;text-wrap:balance}
h1{margin:0 0 12px;font-size:var(--type-display-lg,24px);line-height:1.2;letter-spacing:var(--track-display,-0.02em)}
h2{margin:34px 0 8px;font-size:var(--type-display-sm,18px);line-height:1.3;letter-spacing:var(--track-title,-0.01em)}
h3{margin:26px 0 6px;font-size:var(--type-heading,15.5px);line-height:1.35}
h4,h5,h6{margin:22px 0 4px;font-size:var(--type-heading-sm,15px);line-height:1.5}
p{margin:10px 0}
ul,ol{margin:10px 0 14px;padding-left:20px}
li{margin:6px 0;padding-left:4px}
li>ul,li>ol{margin:6px 0}
ul>li::marker{color:var(--t-accent-2)}
ol>li::marker{font-family:var(--font-mono,monospace);font-size:var(--type-body,12px);color:var(--t-mute-2)}
strong{font-weight:650;color:var(--t-text)}
em{font-style:normal;color:var(--t-accent-2)}
u{text-decoration-thickness:1px;text-underline-offset:3px}
s{color:var(--t-mute)}
a{color:var(--t-accent-2);text-decoration:underline;text-decoration-color:var(--t-line-2);text-underline-offset:3px}
a:not([href]){text-decoration:none}
img{display:block;max-width:100%;height:auto;margin:14px 0;border-radius:var(--radius-control,6px)}
.tab{display:inline-block;width:2em}
.table{margin:14px 0;overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:var(--type-prose-lg,14px);color:var(--t-text-2)}
th,td{padding:8px 10px;border-bottom:var(--hair,.5px) solid var(--t-line-2);text-align:left;vertical-align:top}
th{font-weight:600;color:var(--t-text)}
th>p,td>p{margin:0}
th>p+p,td>p+p{margin-top:6px}
th img,td img{margin:6px 0}
blockquote{margin:14px 0;padding:10px 16px;border-left:2px solid var(--t-accent-2);border-radius:0 var(--radius-control,6px) var(--radius-control,6px) 0;background:var(--t-recess-bg)}
blockquote>p{margin:0}
@media (max-width:760px){.doc{padding:40px 24px 72px}}
`;

/** THE PAGE AS THE READER'S FRAME DRAWS IT: the article, under SIMUX's reading look in the register's own values. */
export function wordPageDocument(page: Extract<WordRead, { kind: 'page' }>, look: WordPageLook): string {
  const tokens = WORD_PAGE_TOKENS.flatMap((name) => {
    const value = cleanValue(look.tokens[name] ?? '');
    return value === null ? [] : [`${name}:${value}`];
  });
  const fonts = /</.test(look.fonts) ? '' : look.fonts;
  const title = page.title === null ? '' : `<title>${escapeHtml(page.title)}</title>`;
  return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + `${title}<style>${fonts}:root{color-scheme:${look.scheme === 'light' ? 'light' : 'dark'};${tokens.join(';')}}${SHEET}</style>`
    + `</head><body><article class="doc">${page.body}</article></body></html>`;
}
