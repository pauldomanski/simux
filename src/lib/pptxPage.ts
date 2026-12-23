

import {
  base64Of, escapeHtml, Package, packageFault as fault, PICTURE_MIME, relOfType, relsOf, type Rel,
} from './ooxmlPackage';
import { coreTitleOf, readerPageDocument, type ReaderLook } from './readerPage';

/** The one line the reader shows for a slide deck it cannot read here. */
export const DECK_UNREADABLE = 'This slide deck could not be read here.';

/** The most slides the reader draws. */
export const DECK_SLIDES_MAX = 60;

/** The plain line under a deck that holds more slides than the reader draws. */
export const DECK_MORE_SLIDES = 'Showing the first 60 slides. Open it on your Mac for the rest.';

/** Every word the deck's page says that is not the deck's own. */
export const DECK_WORDS = {
  notes: 'Speaker notes',
  animations: 'This slide has animations, which are not played here.',
  chart: 'A chart is left out here.',
  smartArt: 'SmartArt is left out here.',
  table: 'A table is left out here.',
  video: 'A video is left out here.',
  object: 'An embedded object is left out here.',
  picture: 'A picture SIMUX cannot draw is left out here.',
  slide: (n: number): string => `Slide ${n}`,
} as const;

/** A box on the slide, in the slide's own units (EMU). */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Turned, in degrees. */
  rot: number;
}

export interface Run {
  text: string;
  bold: boolean;
  underline: boolean;
  /** In points. */
  size: number;
  /** As #rrggbb, or null for the deck's default. */
  color: string | null;
  /** A line break. */
  br: boolean;
}

export interface Para {
  runs: Run[];
  /** 0 for the first level. */
  level: number;
  /** The bullet drawn before it, or null. */
  bullet: string | null;
  align: 'left' | 'center' | 'right' | 'justify';
  /** In points: its own size, for an empty line and its bullet. */
  size: number;
  /** Indents, in EMU: the whole paragraph's, and the first line's (negative hangs the bullet). */
  marL: number;
  indent: number;
  /** Line spacing, as a share of single (1 is single). */
  line: number;
  /** Room before and after, in points. */
  before: number;
  after: number;
}

export type Shape =
  | { kind: 'text'; box: Box; paras: Para[]; anchor: 'top' | 'middle' | 'bottom'; inset: [number, number, number, number]; color: string }
  | { kind: 'fill'; box: Box; fill: string; round: 'none' | 'round' | 'ellipse'; line: { color: string; width: number } | null }
  | { kind: 'picture'; box: Box; src: string; alt: string; crop: { l: number; t: number; r: number; b: number } | null }
  | { kind: 'table'; box: Box; rows: { text: string; span: number; bold: boolean }[][]; color: string }
  | { kind: 'left'; box: Box; words: string };

export type Background =
  | { kind: 'color'; color: string }
  | { kind: 'gradient'; css: string; base: string }
  | { kind: 'picture'; src: string; base: string };

export interface Slide {
  n: number;
  background: Background;
  shapes: Shape[];
  notes: string[];
  animated: boolean;
}

export type DeckRead =
  | { kind: 'deck'; title: string | null; width: number; height: number; slides: Slide[]; more: boolean }
  | { kind: 'failed'; line: string; detail: string };

/* ---- READING THE XML -------------------------------------------------------------------------------------------- */

const R_NS = [
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://purl.oclc.org/ooxml/officeDocument/relationships',
];

const kids = (el: Element | null, name: string): Element[] => (
  el === null ? [] : Array.from(el.children).filter((child) => child.localName === name)
);
const kid = (el: Element | null, name: string): Element | null => kids(el, name)[0] ?? null;
const path = (el: Element | null, ...names: string[]): Element | null => names.reduce<Element | null>((at, name) => kid(at, name), el);

/** The first element under this one, at any depth, of this local name. */
function deep(el: Element | null, name: string): Element | null {
  if (el === null) return null;
  for (const child of Array.from(el.children)) {
    if (child.localName === name) return child;
    const found = deep(child, name);
    if (found !== null) return found;
  }
  return null;
}

/** A relationship attribute (`r:embed`, `r:id`, `r:link`), or null. */
function rAttr(el: Element | null, name: string): string | null {
  if (el === null) return null;
  for (const ns of R_NS) {
    const value = el.getAttributeNS(ns, name);
    if (value !== null && value !== '') return value;
  }
  const plain = el.getAttribute(`r:${name}`);
  return plain === null || plain === '' ? null : plain;
}

const num = (value: string | null | undefined, fallback: number): number => {
  const n = Number(value);
  return value === null || value === undefined || value === '' || !Number.isFinite(n) ? fallback : n;
};

const truthy = (value: string | null): boolean | null => (value === null ? null : /^(1|true|on)$/i.test(value));

/* ---- COLOURS ---------------------------------------------------------------------------------------------------- */

type Rgb = [number, number, number];

const hex = (rgb: Rgb): string => `#${rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('')}`;

function rgbOf(value: string): Rgb | null {
  const said = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  if (said === null) return null;
  const n = parseInt(said[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHsl([r, g, b]: Rgb): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h / 6, s, l];
}

function fromHsl([h, s, l]: [number, number, number]): Rgb {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t0: number): number => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

/** How light a colour reads, by the standard's own relative luminance. */
function luminance(color: string): number {
  const rgb = rgbOf(color) ?? [255, 255, 255];
  const lin = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
}

const contrast = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

/** Black or white, whichever reads on this ground. */
const inkOn = (ground: string): string => (contrast('#000000', ground) >= contrast('#ffffff', ground) ? '#000000' : '#ffffff');

const PRESET: Record<string, string> = {
  black: '000000', white: 'ffffff', red: 'ff0000', green: '008000', blue: '0000ff', yellow: 'ffff00', gray: '808080',
  grey: '808080', darkgray: 'a9a9a9', lightgray: 'd3d3d3', orange: 'ffa500', navy: '000080',
};

/** The colours a slide's words resolve through: the theme's scheme, the master's map onto it, and a placeholder's own. */
interface Palette {
  scheme: Map<string, string>;
  map: Map<string, string>;
}

/** The colour an element names in its first colour child, with its tints and shades, or null. */
function colorIn(el: Element | null, palette: Palette, placeholder: string | null = null): string | null {
  if (el === null) return null;
  for (const child of Array.from(el.children)) {
    let base: string | null = null;
    switch (child.localName) {
      case 'srgbClr': base = child.getAttribute('val'); break;
      case 'sysClr': base = child.getAttribute('lastClr') ?? (child.getAttribute('val') === 'window' ? 'ffffff' : '000000'); break;
      case 'prstClr': base = PRESET[(child.getAttribute('val') ?? '').toLowerCase()] ?? null; break;
      case 'scrgbClr': {
        const pct = (name: string): number => Math.round(num(child.getAttribute(name), 0) / 100_000 * 255);
        base = hex([pct('r'), pct('g'), pct('b')]).slice(1);
        break;
      }
      case 'schemeClr': {
        const said = child.getAttribute('val') ?? '';
        if (said === 'phClr') { base = placeholder; break; }
        const name = palette.map.get(said) ?? said;
        base = palette.scheme.get(name) ?? null;
        break;
      }
      default: continue;
    }
    if (base === null) return null;
    let rgb = rgbOf(base);
    if (rgb === null) return null;
    for (const mod of Array.from(child.children)) {
      const v = num(mod.getAttribute('val'), 100_000) / 100_000;
      if (mod.localName === 'lumMod' || mod.localName === 'lumOff') {
        const [h, s, l] = toHsl(rgb);
        rgb = fromHsl([h, s, Math.max(0, Math.min(1, mod.localName === 'lumMod' ? l * v : l + v))]);
      } else if (mod.localName === 'tint') {
        rgb = rgb.map((c) => c * v + 255 * (1 - v)) as Rgb;
      } else if (mod.localName === 'shade') {
        rgb = rgb.map((c) => c * v) as Rgb;
      }
    }
    return hex(rgb);
  }
  return null;
}

function paletteOf(theme: Document | null, master: Document | null, overrides: (Document | null)[]): Palette {
  const scheme = new Map<string, string>();
  const clr = deep(theme?.documentElement ?? null, 'clrScheme');
  for (const slot of Array.from(clr?.children ?? [])) {
    const value = colorIn(slot, { scheme: new Map(), map: new Map() });
    if (value !== null) scheme.set(slot.localName, value.slice(1));
  }
  const map = new Map<string, string>([['bg1', 'lt1'], ['tx1', 'dk1'], ['bg2', 'lt2'], ['tx2', 'dk2']]);
  const read = (el: Element | null): void => {
    if (el === null) return;
    for (const attr of Array.from(el.attributes)) map.set(attr.localName, attr.value);
  };
  read(kid(master?.documentElement ?? null, 'clrMap'));
  for (const doc of overrides) read(path(doc?.documentElement ?? null, 'clrMapOvr', 'overrideClrMapping'));
  return { scheme, map };
}

/* ---- THE PARTS A SLIDE LEANS ON --------------------------------------------------------------------------------- */

interface Part {
  path: string;
  doc: Document;
  rels: Map<string, Rel>;
}

function partOf(pkg: Package, at: string | undefined): Part | null {
  if (at === undefined) return null;
  const doc = pkg.xmlOf(at);
  return doc === null ? null : { path: at, doc, rels: relsOf(pkg, at) };
}

const relTarget = (part: Part | null, ending: string): string | undefined => (part === null ? undefined : relOfType(part.rels, ending)?.target);

/** A placeholder: its type (a centred title is a title, a subtitle and an object are body text) and its index. */
interface Ph {
  type: string;
  idx: string | null;
}

function phOf(sp: Element): Ph | null {
  const nv = Array.from(sp.children).find((child) => /^nv/.test(child.localName)) ?? null;
  const ph = path(nv, 'nvPr', 'ph');
  if (ph === null) return null;
  return { type: ph.getAttribute('type') ?? 'obj', idx: ph.getAttribute('idx') };
}

const phFamily = (type: string): string => (
  type === 'ctrTitle' || type === 'title' ? 'title' : type === 'subTitle' || type === 'obj' || type === 'body' ? 'body' : type
);

/** The shape in a layout or master standing for this placeholder: by index first, then by its family. */
function phMatch(part: Part | null, ph: Ph, byIndex: boolean): Element | null {
  if (part === null) return null;
  const tree = path(part.doc.documentElement, 'cSld', 'spTree');
  const shapes = kids(tree, 'sp');
  if (byIndex && ph.idx !== null) {
    const found = shapes.find((sp) => phOf(sp)?.idx === ph.idx);
    if (found !== undefined) return found;
  }
  const family = phFamily(ph.type);
  return shapes.find((sp) => { const own = phOf(sp); return own !== null && phFamily(own.type) === family; }) ?? null;
}

/* ---- READING A SLIDE -------------------------------------------------------------------------------------------- */

interface DeckCtx {
  pkg: Package;
  width: number;
  height: number;
  palette: Palette;
  layout: Part | null;
  master: Part | null;
  /** presentation.xml's default text style, for a shape that is no placeholder. */
  defaultStyle: Element | null;
}

/** A transform from a shape's own space to the slide's: a group's children stand in the group's own space. */
type Place = (box: Box) => Box;
const SAME: Place = (box) => box;

function boxOf(xfrm: Element | null, place: Place): Box | null {
  const off = kid(xfrm, 'off');
  const ext = kid(xfrm, 'ext');
  if (xfrm === null || off === null || ext === null) return null;
  return place({
    x: num(off.getAttribute('x'), 0), y: num(off.getAttribute('y'), 0),
    w: num(ext.getAttribute('cx'), 0), h: num(ext.getAttribute('cy'), 0),
    rot: num(xfrm.getAttribute('rot'), 0) / 60_000,
  });
}

/** The style levels a paragraph's look comes from, nearest first. */
function levelOf(styles: (Element | null)[], level: number): Element[] {
  const name = `lvl${level + 1}pPr`;
  return styles.flatMap((style) => { const lvl = kid(style, name); return lvl === null ? [] : [lvl]; });
}

const BULLET_AUTO: Record<string, (n: number) => string> = {
  arabic: (n) => String(n),
  alphaLc: (n) => String.fromCharCode(96 + (((n - 1) % 26) + 1)),
  alphaUc: (n) => String.fromCharCode(64 + (((n - 1) % 26) + 1)),
  romanLc: (n) => roman(n).toLowerCase(),
  romanUc: (n) => roman(n),
};

function roman(n: number): string {
  const table: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let out = '';
  let left = Math.max(1, Math.min(3999, n));
  for (const [v, s] of table) while (left >= v) { out += s; left -= v; }
  return out;
}

/** An automatic number's words: "1.", "a)", "(iv)", by the scheme PowerPoint names. */
function autoNumber(scheme: string, n: number): string {
  const said = /^(arabic|alphaLc|alphaUc|romanLc|romanUc)(.*)$/.exec(scheme);
  const make = BULLET_AUTO[said?.[1] ?? 'arabic'] ?? BULLET_AUTO.arabic!;
  const tail = said?.[2] ?? 'Period';
  const v = make(n);
  if (/ParenBoth/.test(tail)) return `(${v})`;
  if (/ParenR/.test(tail)) return `${v})`;
  if (/Plain/.test(tail)) return v;
  return `${v}.`;
}

interface TextLook {
  /** Its family's default: a title, body text, or other words. */
  family: string;
  /** The look levels of its own list style, its layout's and master's placeholder, and its master's text style. */
  styles: (Element | null)[];
  /** Its words' scale from autofit, 1 when none. */
  scale: number;
  /** The colour its words take when nothing names one: the deck's, else whatever reads on its ground. */
  ground: string;
}

/** The size a family's words take when the deck says none, in points. */
const DEFAULT_SIZE = (family: string, level: number): number => (
  family === 'title' ? 44 : family === 'body' ? [28, 24, 20, 18, 18][Math.min(4, level)]! : 18
);

function parasOf(txBody: Element | null, look: TextLook, ctx: DeckCtx): Para[] {
  const paras: Para[] = [];
  const counters: number[] = [];
  for (const p of kids(txBody, 'p')) {
    const pPr = kid(p, 'pPr');
    const level = Math.max(0, Math.min(8, Math.floor(num(pPr?.getAttribute('lvl'), 0))));
    const chain = [...(pPr === null ? [] : [pPr]), ...levelOf(look.styles, level)];
    const first = <T>(read: (el: Element) => T | null): T | null => {
      for (const el of chain) { const got = read(el); if (got !== null) return got; }
      return null;
    };
    const defRPr = (read: (el: Element) => string | null): string | null => first((el) => { const d = kid(el, 'defRPr'); return d === null ? null : read(d); });
    const baseSize = num(defRPr((d) => d.getAttribute('sz')), DEFAULT_SIZE(look.family, level) * 100) / 100 * look.scale;
    const baseBold = truthy(defRPr((d) => d.getAttribute('b'))) ?? false;
    const baseColor = first((el) => colorIn(kid(kid(el, 'defRPr'), 'solidFill'), ctx.palette));
    const algn = first((el) => el.getAttribute('algn'));
    const align: Para['align'] = algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : algn === 'just' || algn === 'dist' ? 'justify' : 'left';
    /* Its bullet: none, a character, or a number, the nearest style that says so deciding. */
    const bulletKind = first((el) => {
      if (kid(el, 'buNone') !== null) return { kind: 'none' as const, value: '' };
      const ch = kid(el, 'buChar');
      if (ch !== null) return { kind: 'char' as const, value: ch.getAttribute('char') ?? '•' };
      const auto = kid(el, 'buAutoNum');
      if (auto !== null) return { kind: 'auto' as const, value: `${auto.getAttribute('type') ?? 'arabicPeriod'}@${auto.getAttribute('startAt') ?? '1'}` };
      return null;
    }) ?? (look.family === 'body' ? { kind: 'char' as const, value: '•' } : { kind: 'none' as const, value: '' });
    const marL = num(first((el) => el.getAttribute('marL')), bulletKind.kind === 'none' ? level * 457_200 : 342_900 + level * 457_200);
    const indent = num(first((el) => el.getAttribute('indent')), bulletKind.kind === 'none' ? 0 : -342_900);
    const spacing = (name: string): { pct: number | null; pts: number | null } => {
      const got = first((el) => kid(el, name));
      return { pct: got === null ? null : num(kid(got, 'spcPct')?.getAttribute('val'), NaN), pts: got === null ? null : num(kid(got, 'spcPts')?.getAttribute('val'), NaN) };
    };
    const lnSpc = spacing('lnSpc');
    const line = lnSpc.pct !== null && Number.isFinite(lnSpc.pct) ? lnSpc.pct / 100_000 : 1;
    const room = (name: string): number => {
      const got = spacing(name);
      if (got.pts !== null && Number.isFinite(got.pts)) return got.pts / 100;
      if (got.pct !== null && Number.isFinite(got.pct)) return (got.pct / 100_000) * baseSize * 1.2;
      return 0;
    };
    const runs: Run[] = [];
    for (const child of Array.from(p.children)) {
      if (child.localName === 'br') { runs.push({ text: '', bold: false, underline: false, size: baseSize, color: null, br: true }); continue; }
      if (child.localName !== 'r' && child.localName !== 'fld') continue;
      const rPr = kid(child, 'rPr');
      const text = (kid(child, 't')?.textContent ?? '').replace(/[\u000b]/g, '\n');
      if (text === '') continue;
      const u = rPr?.getAttribute('u') ?? null;
      runs.push({
        text,
        bold: truthy(rPr?.getAttribute('b') ?? null) ?? baseBold,
        underline: u !== null && u !== 'none',
        size: rPr?.getAttribute('sz') ? num(rPr.getAttribute('sz'), baseSize * 100) / 100 * look.scale : baseSize,
        color: colorIn(kid(rPr, 'solidFill'), ctx.palette) ?? baseColor,
        br: false,
      });
    }
    const shows = runs.some((run) => !run.br && run.text.trim() !== '');
    let bullet: string | null = null;
    if (shows && bulletKind.kind === 'char') bullet = bulletKind.value;
    if (shows && bulletKind.kind === 'auto') {
      const [scheme, start] = bulletKind.value.split('@');
      counters.length = level + 1;
      counters[level] = (counters[level] ?? num(start, 1) - 1) + 1;
      bullet = autoNumber(scheme ?? 'arabicPeriod', counters[level]!);
    }
    if (bulletKind.kind !== 'auto' && shows) counters.length = level;
    paras.push({
      runs, level, bullet, align, size: runs.find((run) => !run.br)?.size ?? baseSize, marL, indent, line,
      before: room('spcBef'), after: room('spcAft'),
    });
  }
  /* Trailing empty paragraphs put nothing on the slide. */
  while (paras.length > 0 && !paras[paras.length - 1]!.runs.some((run) => !run.br && run.text.trim() !== '')) paras.pop();
  return paras.some((para) => para.runs.some((run) => run.text.trim() !== '')) ? paras : [];
}

/** A shape's fill as one colour: its own solid fill, its gradient's first stop, or its theme style's; null for none. */
function fillOf(spPr: Element | null, style: Element | null, ctx: DeckCtx): string | null {
  if (kid(spPr, 'noFill') !== null) return null;
  const solid = kid(spPr, 'solidFill');
  if (solid !== null) return colorIn(solid, ctx.palette);
  const grad = kid(spPr, 'gradFill');
  if (grad !== null) return colorIn(kid(kid(grad, 'gsLst'), 'gs'), ctx.palette);
  const ref = kid(style, 'fillRef');
  if (ref !== null && num(ref.getAttribute('idx'), 0) > 0) return colorIn(ref, ctx.palette);
  return null;
}

function lineOf(spPr: Element | null, style: Element | null, ctx: DeckCtx): { color: string; width: number } | null {
  const ln = kid(spPr, 'ln');
  if (kid(ln, 'noFill') !== null) return null;
  let color = colorIn(kid(ln, 'solidFill'), ctx.palette);
  const ref = kid(style, 'lnRef');
  if (color === null && kid(ln, 'solidFill') === null && ref !== null && num(ref.getAttribute('idx'), 0) > 0) color = colorIn(ref, ctx.palette);
  if (color === null) return null;
  return { color, width: num(ln?.getAttribute('w'), 12_700) };
}

function roundOf(spPr: Element | null): 'none' | 'round' | 'ellipse' {
  const prst = kid(spPr, 'prstGeom')?.getAttribute('prst') ?? 'rect';
  return prst === 'ellipse' ? 'ellipse' : /^round/.test(prst) ? 'round' : 'none';
}

/** A picture part as a data address, or null when the WebView cannot draw it. */
function pictureSrc(part: Part, id: string | null, ctx: DeckCtx): string | null {
  if (id === null) return null;
  const rel = part.rels.get(id);
  if (rel === undefined || rel.external) return null;
  const ext = (rel.target.split('.').pop() ?? '').toLowerCase();
  const mime = PICTURE_MIME[ext];
  const bytes = mime === undefined ? null : ctx.pkg.bytesOf(rel.target);
  return mime === undefined || bytes === null || bytes.length === 0 ? null : `data:${mime};base64,${base64Of(bytes)}`;
}

/** The shapes of one shape tree, in drawing order. A layout's or master's own placeholders are only the slide's
 *  guides, never drawn by themselves. */
function shapesOf(tree: Element | null, part: Part, ctx: DeckCtx, own: 'slide' | 'layout', place: Place, out: Shape[]): void {
  for (const el of Array.from(tree?.children ?? [])) {
    switch (el.localName) {
      case 'sp': spShape(el, ctx, own, place, out); break;
      case 'pic': picShape(el, part, ctx, place, out); break;
      case 'grpSp': {
        const xfrm = path(el, 'grpSpPr', 'xfrm');
        const off = kid(xfrm, 'off');
        const ext = kid(xfrm, 'ext');
        const chOff = kid(xfrm, 'chOff');
        const chExt = kid(xfrm, 'chExt');
        if (off === null || ext === null || chOff === null || chExt === null) { shapesOf(el, part, ctx, own, place, out); break; }
        const sx = num(ext.getAttribute('cx'), 1) / Math.max(1, num(chExt.getAttribute('cx'), 1));
        const sy = num(ext.getAttribute('cy'), 1) / Math.max(1, num(chExt.getAttribute('cy'), 1));
        const inner: Place = (box) => place({
          x: num(off.getAttribute('x'), 0) + (box.x - num(chOff.getAttribute('x'), 0)) * sx,
          y: num(off.getAttribute('y'), 0) + (box.y - num(chOff.getAttribute('y'), 0)) * sy,
          w: box.w * sx, h: box.h * sy, rot: box.rot,
        });
        shapesOf(el, part, ctx, own, inner, out);
        break;
      }
      case 'graphicFrame': frameShape(el, ctx, place, out); break;
      case 'AlternateContent': {
        const pick = kid(el, 'Fallback') ?? kid(el, 'Choice');
        if (pick !== null) shapesOf(pick, part, ctx, own, place, out);
        break;
      }
      default: break;
    }
  }
}

function spShape(sp: Element, ctx: DeckCtx, own: 'slide' | 'layout', place: Place, out: Shape[]): void {
  const ph = phOf(sp);
  if (ph !== null && (own === 'layout' || ['sldNum', 'dt', 'ftr', 'sldImg', 'hdr'].includes(ph.type))) return;
  const spPr = kid(sp, 'spPr');
  const style = kid(sp, 'style');
  const fromLayout = ph === null ? null : phMatch(ctx.layout, ph, true);
  const fromMaster = ph === null ? null : phMatch(ctx.master, ph, false);
  const box = boxOf(kid(spPr, 'xfrm'), place) ?? (fromLayout === null ? null : boxOf(path(fromLayout, 'spPr', 'xfrm'), SAME))
    ?? (fromMaster === null ? null : boxOf(path(fromMaster, 'spPr', 'xfrm'), SAME))
    ?? (ph === null ? null : defaultBox(ph, ctx));
  if (box === null) return;
  const fill = fillOf(spPr, style, ctx);
  const line = lineOf(spPr, style, ctx);
  if (fill !== null || line !== null) out.push({ kind: 'fill', box, fill: fill ?? 'transparent', round: roundOf(spPr), line });
  const txBody = kid(sp, 'txBody');
  if (txBody === null) return;
  const family = ph === null ? 'other' : phFamily(ph.type);
  const txStyles = path(ctx.master?.doc.documentElement ?? null, 'txStyles');
  const masterStyle = family === 'title' ? kid(txStyles, 'titleStyle') : family === 'body' ? kid(txStyles, 'bodyStyle') : ph === null ? ctx.defaultStyle : kid(txStyles, 'otherStyle');
  const bodyPr = [kid(txBody, 'bodyPr'), path(fromLayout, 'txBody', 'bodyPr'), path(fromMaster, 'txBody', 'bodyPr')];
  const attr = (name: string): string | null => bodyPr.reduce<string | null>((got, el) => got ?? el?.getAttribute(name) ?? null, null);
  const autofit = kid(bodyPr[0] ?? null, 'normAutofit');
  const scale = num(autofit?.getAttribute('fontScale'), 100_000) / 100_000;
  const ground = fill !== null && fill !== 'transparent' ? fill : '';
  const paras = parasOf(txBody, {
    family, scale, ground,
    styles: [kid(txBody, 'lstStyle'), path(fromLayout, 'txBody', 'lstStyle'), path(fromMaster, 'txBody', 'lstStyle'), masterStyle],
  }, ctx);
  if (paras.length === 0) return;
  const anchorSaid = attr('anchor');
  const inset = (name: string, fallback: number): number => num(attr(name), fallback);
  out.push({
    kind: 'text', box, paras,
    anchor: anchorSaid === 'ctr' ? 'middle' : anchorSaid === 'b' ? 'bottom' : 'top',
    inset: [inset('lIns', 91_440), inset('tIns', 45_720), inset('rIns', 91_440), inset('bIns', 45_720)],
    color: ground,
  });
}

/** Where a placeholder with no box anywhere stands: a title's band, else the body's. */
function defaultBox(ph: Ph, ctx: DeckCtx): Box {
  const { width: w, height: h } = ctx;
  return phFamily(ph.type) === 'title'
    ? { x: w * 0.05, y: h * 0.04, w: w * 0.9, h: h * 0.18, rot: 0 }
    : { x: w * 0.05, y: h * 0.25, w: w * 0.9, h: h * 0.68, rot: 0 };
}

function picShape(pic: Element, part: Part, ctx: DeckCtx, place: Place, out: Shape[]): void {
  const box = boxOf(path(pic, 'spPr', 'xfrm'), place);
  if (box === null) return;
  const nvPr = path(pic, 'nvPicPr', 'nvPr');
  if (kid(nvPr, 'videoFile') !== null || kid(nvPr, 'audioFile') !== null || deep(nvPr, 'media') !== null) {
    out.push({ kind: 'left', box, words: DECK_WORDS.video });
    return;
  }
  const blip = deep(kid(pic, 'blipFill'), 'blip');
  const svg = deep(blip, 'svgBlip');
  const src = pictureSrc(part, rAttr(svg, 'embed'), ctx) ?? pictureSrc(part, rAttr(blip, 'embed'), ctx);
  if (src === null) {
    out.push({ kind: 'left', box, words: DECK_WORDS.picture });
    return;
  }
  const rect = kid(kid(pic, 'blipFill'), 'srcRect');
  const cut = (name: string): number => num(rect?.getAttribute(name), 0) / 100_000;
  const crop = rect === null ? null : { l: cut('l'), t: cut('t'), r: cut('r'), b: cut('b') };
  const alt = (path(pic, 'nvPicPr', 'cNvPr')?.getAttribute('descr') ?? '').trim();
  out.push({ kind: 'picture', box, src, alt, crop: crop !== null && crop.l + crop.r < 0.99 && crop.t + crop.b < 0.99 ? crop : null });
}

/** A graphic frame: a simple table's words in rows; anything else (a chart, SmartArt, an object) said plainly. */
function frameShape(frame: Element, ctx: DeckCtx, place: Place, out: Shape[]): void {
  const box = boxOf(kid(frame, 'xfrm'), place);
  if (box === null) return;
  const data = path(frame, 'graphic', 'graphicData');
  const uri = data?.getAttribute('uri') ?? '';
  if (/\/table$/.test(uri)) {
    const tbl = kid(data, 'tbl');
    const rows = kids(tbl, 'tr');
    const merged = rows.some((tr) => kids(tr, 'tc').some((tc) => num(tc.getAttribute('rowSpan'), 1) > 1 || truthy(tc.getAttribute('vMerge')) === true));
    if (tbl === null || merged) { out.push({ kind: 'left', box, words: DECK_WORDS.table }); return; }
    const first = truthy(kid(tbl, 'tblPr')?.getAttribute('firstRow') ?? null) === true;
    const cellText = (tc: Element): string => kids(kid(tc, 'txBody'), 'p')
      .map((p) => Array.from(p.children).filter((c) => c.localName === 'r' || c.localName === 'fld').map((r) => kid(r, 't')?.textContent ?? '').join(''))
      .join('\n').trim();
    out.push({
      kind: 'table', box, color: '',
      rows: rows.map((tr, i) => kids(tr, 'tc')
        .filter((tc) => truthy(tc.getAttribute('hMerge')) !== true)
        .map((tc) => ({ text: cellText(tc), span: Math.max(1, num(tc.getAttribute('gridSpan'), 1)), bold: first && i === 0 }))),
    });
    return;
  }
  void ctx;
  out.push({ kind: 'left', box, words: /chart/i.test(uri) ? DECK_WORDS.chart : /diagram/i.test(uri) ? DECK_WORDS.smartArt : DECK_WORDS.object });
}

/** A slide's background: its own, its layout's, or its master's; a plain fill, a gradient's stops, or a picture.
 *  PowerPoint's white where none of them names one. */
function backgroundOf(parts: (Part | null)[], ctx: DeckCtx): Background {
  for (const part of parts) {
    const bg = path(part?.doc.documentElement ?? null, 'cSld', 'bg');
    if (part === null || bg === null) continue;
    const bgPr = kid(bg, 'bgPr');
    const ref = kid(bg, 'bgRef');
    if (bgPr !== null) {
      const solid = colorIn(kid(bgPr, 'solidFill'), ctx.palette);
      if (solid !== null) return { kind: 'color', color: solid };
      const grad = kid(bgPr, 'gradFill');
      if (grad !== null) {
        const stops = kids(kid(grad, 'gsLst'), 'gs')
          .map((gs) => ({ at: num(gs.getAttribute('pos'), 0) / 1000, color: colorIn(gs, ctx.palette) }))
          .filter((s): s is { at: number; color: string } => s.color !== null)
          .sort((a, b) => a.at - b.at);
        if (stops.length > 0) {
          const angle = num(kid(grad, 'lin')?.getAttribute('ang'), 5_400_000) / 60_000 + 90;
          const css = `linear-gradient(${Math.round(angle)}deg,${stops.map((s) => `${s.color} ${Math.round(s.at)}%`).join(',')})`;
          return { kind: 'gradient', css, base: stops[Math.floor(stops.length / 2)]!.color };
        }
      }
      const blip = deep(kid(bgPr, 'blipFill'), 'blip');
      const src = blip === null ? null : pictureSrc(part, rAttr(blip, 'embed'), ctx);
      if (src !== null) return { kind: 'picture', src, base: '#808080' };
    }
    if (ref !== null) {
      const color = colorIn(ref, ctx.palette);
      if (color !== null) return { kind: 'color', color };
    }
  }
  return { kind: 'color', color: '#ffffff' };
}

const groundOf = (bg: Background): string => (bg.kind === 'color' ? bg.color : bg.base);

/** A slide's speaker notes: the words of its notes page's body, a paragraph each. */
function notesOf(pkg: Package, slide: Part): string[] {
  const notes = partOf(pkg, relTarget(slide, '/notesSlide'));
  if (notes === null) return [];
  const tree = path(notes.doc.documentElement, 'cSld', 'spTree');
  const out: string[] = [];
  for (const sp of kids(tree, 'sp')) {
    if (phOf(sp)?.type !== 'body') continue;
    for (const p of kids(kid(sp, 'txBody'), 'p')) {
      const words = Array.from(p.children)
        .map((c) => (c.localName === 'br' ? '\n' : c.localName === 'r' || c.localName === 'fld' ? kid(c, 't')?.textContent ?? '' : ''))
        .join('').trim();
      if (words !== '') out.push(words);
    }
  }
  return out;
}

/** True when a slide's timing names an animation. */
function animatedOf(slide: Part): boolean {
  const timing = kid(slide.doc.documentElement, 'timing');
  if (timing === null) return false;
  return Array.from(timing.getElementsByTagName('*')).some((el) => /^(anim|animEffect|animMotion|animScale|animRot|animClr|set)$/.test(el.localName));
}

/** The text colour the deck leaves to its ground: a colour that does not read on it is made one that does. */
function settle(shapes: Shape[], ground: string): Shape[] {
  return shapes.map((shape) => {
    if (shape.kind === 'table') return { ...shape, color: inkOn(ground) };
    if (shape.kind !== 'text') return shape;
    const under = shape.color !== '' ? shape.color : ground;
    return {
      ...shape,
      color: under,
      paras: shape.paras.map((para) => ({
        ...para,
        runs: para.runs.map((run) => (run.color === null || contrast(run.color, under) < 1.6 ? { ...run, color: inkOn(under) } : run)),
      })),
    };
  });
}

function readSlide(pkg: Package, at: string, n: number, base: Omit<DeckCtx, 'layout' | 'master' | 'palette'>, theme: Document | null): Slide {
  const slide = partOf(pkg, at);
  if (slide === null) return fault(`${at} is missing`);
  const layout = partOf(pkg, relTarget(slide, '/slideLayout'));
  const master = partOf(pkg, relTarget(layout, '/slideMaster'));
  const themeDoc = (master === null ? null : pkg.xmlOf(relTarget(master, '/theme') ?? '')) ?? theme;
  const ctx: DeckCtx = {
    ...base, layout, master, palette: paletteOf(themeDoc, master?.doc ?? null, [layout?.doc ?? null, slide.doc]),
  };
  const background = backgroundOf([slide, layout, master], ctx);
  const shapes: Shape[] = [];
  const showMaster = (part: Part | null): boolean => part === null || truthy(part.doc.documentElement.getAttribute('showMasterSp')) !== false;
  if (showMaster(slide) && showMaster(layout) && master !== null) shapesOf(path(master.doc.documentElement, 'cSld', 'spTree'), master, ctx, 'layout', SAME, shapes);
  if (showMaster(slide) && layout !== null) shapesOf(path(layout.doc.documentElement, 'cSld', 'spTree'), layout, ctx, 'layout', SAME, shapes);
  shapesOf(path(slide.doc.documentElement, 'cSld', 'spTree'), slide, ctx, 'slide', SAME, shapes);
  return { n, background, shapes: settle(shapes, groundOf(background)), notes: notesOf(pkg, slide), animated: animatedOf(slide) };
}

/** READ A .PPTX into its slides, in the deck's own order, or the reader's one line. Never throws. */
export function readPptxFile(bytes: Uint8Array): DeckRead {
  try {
    const pkg = new Package(bytes);
    const packageRels = relsOf(pkg, '');
    const main = relOfType(packageRels, '/officeDocument')?.target ?? 'ppt/presentation.xml';
    const presentation = partOf(pkg, main);
    if (presentation === null) return fault(`${main} is missing, so this is not a slide deck`);
    const root = presentation.doc.documentElement;
    if (root.localName !== 'presentation') return fault(`${main} is not a presentation`);
    const size = kid(root, 'sldSz');
    const width = Math.max(1, num(size?.getAttribute('cx'), 9_144_000));
    const height = Math.max(1, num(size?.getAttribute('cy'), 6_858_000));
    const ids = kids(kid(root, 'sldIdLst'), 'sldId').map((el) => rAttr(el, 'id'));
    const targets = ids.flatMap((id) => {
      const rel = id === null ? undefined : presentation.rels.get(id);
      return rel === undefined || rel.external ? [] : [rel.target];
    });
    if (targets.length === 0) return fault('the presentation names no slide');
    const theme = pkg.xmlOf(relTarget(presentation, '/theme') ?? '');
    const base = { pkg, width, height, defaultStyle: kid(root, 'defaultTextStyle') };
    const slides = targets.slice(0, DECK_SLIDES_MAX).map((at, i) => readSlide(pkg, at, i + 1, base, theme));
    const core = relOfType(packageRels, '/core-properties')?.target ?? 'docProps/core.xml';
    return {
      kind: 'deck', title: coreTitleOf(pkg.has(core) ? pkg.xmlOf(core) : null), width, height, slides,
      more: targets.length > DECK_SLIDES_MAX,
    };
  } catch (error) {
    return { kind: 'failed', line: DECK_UNREADABLE, detail: error instanceof Error ? error.message : String(error) };
  }
}

/* ---- THE PAGE ---------------------------------------------------------------------------------------------------- */

/* SIMUX'S READING LOOK FOR A DECK: the sheet's own ground; each slide the reader's width less its gutters, its number
 * beside it in the mono face, quiet; the slide's box ruled by one hairline and keeping the deck's own colours inside;
 * its words in the reader's face at the deck's own sizes, scaled with the slide; its notes under it, quiet and small.
 * Text never clips: a word set wider than the deck's own face runs on rather than being cut. */
const SHEET = `
*,*::before,*::after{box-sizing:border-box}
html{background:var(--timeline-sheet)}
body{margin:0;font-family:'Inter Variable',Inter,system-ui,sans-serif;color:var(--t-text-2);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
.deck{--sw:min(calc(100vw - 100px),1180px);padding:28px 36px 80px 16px}
.row{display:flex;align-items:flex-start;margin:0 0 40px}
.num{flex:none;width:36px;margin:1px 12px 0 0;font-family:var(--font-mono,monospace);font-size:var(--type-small,11px);font-weight:500;line-height:1.4;color:var(--t-mute-2);text-align:right;font-variant-numeric:tabular-nums}
.col{flex:none;width:var(--sw);min-width:0}
.slide{position:relative;width:var(--sw);border-radius:var(--radius-control,6px);box-shadow:0 0 0 1px var(--t-line-2);color:#000;font-family:'Inter Variable',Inter,system-ui,sans-serif;line-height:1.2}
.art{position:absolute;top:0;right:0;bottom:0;left:0;overflow:hidden;border-radius:var(--radius-control,6px)}
.ground{position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover}
.fill,.pic,.left,.tx,.tbl{position:absolute}
.pic{overflow:hidden}
.pic img{position:absolute;display:block;max-width:none}
.left{display:flex;align-items:center;justify-content:center;padding:1%;border:1px dashed;border-radius:4px;text-align:center;font-size:calc(var(--sw) * 0.016);line-height:1.35;opacity:.8}
.tx{display:flex;flex-direction:column;overflow:visible}
.tx p{margin:0;overflow-wrap:break-word;word-break:break-word;white-space:pre-wrap}
.tx .bu{display:inline-block;text-indent:0}
.tx b{font-weight:700}
.tx u{text-decoration-thickness:.06em;text-underline-offset:.12em}
.tbl table{width:100%;height:100%;border-collapse:collapse;table-layout:fixed;font-size:calc(var(--sw) * 0.0125)}
.tbl td{padding:.5em .7em;border:1px solid currentColor;vertical-align:top;overflow-wrap:break-word;word-break:break-word;white-space:pre-wrap}
.tbl td.k{font-weight:700}
.notes{max-width:680px;margin:14px 0 0;font-size:var(--type-body-lg,12.5px);line-height:1.6;color:var(--t-mute)}
.notes p{margin:0 0 6px;overflow-wrap:break-word;word-break:break-word;white-space:pre-wrap}
.notes .head{font-weight:600;color:var(--t-mute-2)}
.more{margin:0 0 0 48px;font-size:var(--type-prose,13.5px);line-height:1.5;color:var(--t-mute);overflow-wrap:break-word;word-break:break-word}
@media (max-width:640px){.deck{--sw:calc(100vw - 32px);padding:20px 16px 64px}.row{display:block}.num{width:auto;margin:0 0 6px;text-align:left}}
`;

/** A length on the slide, as a share of the reader's slide width (EMU over the slide's own width). */
const across = (emu: number, width: number): string => `calc(var(--sw) * ${(emu / width).toFixed(5)})`;
/** A size in points, the same way: a point is 12,700 EMU. The reader's face runs a little wider than the deck's
 *  usual one, so its words are set a touch smaller to keep the deck's own lines. */
const FACE_FIT = 0.93;
const points = (pt: number, width: number): string => across(pt * 12_700 * FACE_FIT, width);

const pct = (n: number): string => `${(n * 100).toFixed(3)}%`;

function boxStyle(box: Box, deck: { width: number; height: number }): string {
  const turn = box.rot !== 0 ? `;transform:rotate(${box.rot.toFixed(2)}deg)` : '';
  return `left:${pct(box.x / deck.width)};top:${pct(box.y / deck.height)};width:${pct(box.w / deck.width)};height:${pct(box.h / deck.height)}${turn}`;
}

function textHtml(shape: Extract<Shape, { kind: 'text' }>, deck: { width: number; height: number }): string {
  const [l, t, r, b] = shape.inset;
  const justify = shape.anchor === 'middle' ? 'center' : shape.anchor === 'bottom' ? 'flex-end' : 'flex-start';
  const paras = shape.paras.map((para) => {
    const runs = para.runs.map((run) => {
      if (run.br) return '<br>';
      let words = escapeHtml(run.text);
      if (run.underline) words = `<u>${words}</u>`;
      if (run.bold) words = `<b>${words}</b>`;
      const own = [run.size !== para.size ? `font-size:${points(run.size, deck.width)}` : '', run.color !== null ? `color:${run.color}` : '']
        .filter(Boolean).join(';');
      return own === '' ? words : `<span style="${own}">${words}</span>`;
    }).join('');
    const bullet = para.bullet === null ? '' : `<span class="bu" style="width:${across(-para.indent > 0 ? -para.indent : 228_600, deck.width)}">${escapeHtml(para.bullet)}</span>`;
    const color = para.runs.find((run) => !run.br)?.color ?? null;
    const style = [
      `font-size:${points(para.size, deck.width)}`,
      `line-height:${(1.2 * para.line).toFixed(3)}`,
      `text-align:${para.align}`,
      para.marL !== 0 ? `padding-left:${across(para.marL, deck.width)}` : '',
      para.indent !== 0 ? `text-indent:${across(para.indent, deck.width)}` : '',
      para.before > 0 ? `margin-top:${points(para.before, deck.width)}` : '',
      para.after > 0 ? `margin-bottom:${points(para.after, deck.width)}` : '',
      color !== null ? `color:${color}` : '',
    ].filter(Boolean).join(';');
    return `<p style="${style}">${bullet}${runs === '' ? '<br>' : runs}</p>`;
  }).join('');
  const inset = `padding:${across(t, deck.width)} ${across(r, deck.width)} ${across(b, deck.width)} ${across(l, deck.width)}`;
  return `<div class="tx" style="${boxStyle(shape.box, deck)};justify-content:${justify};${inset}">${paras}</div>`;
}

function artHtml(shape: Shape, deck: { width: number; height: number }, ground: string): string {
  switch (shape.kind) {
    case 'fill': {
      const radius = shape.round === 'ellipse' ? ';border-radius:50%' : shape.round === 'round' ? ';border-radius:8%' : '';
      const line = shape.line === null ? '' : `;border:${across(shape.line.width, deck.width)} solid ${shape.line.color}`;
      return `<div class="fill" style="${boxStyle(shape.box, deck)};background:${shape.fill}${radius}${line}"></div>`;
    }
    case 'picture': {
      const c = shape.crop;
      const img = c === null
        ? 'left:0;top:0;width:100%;height:100%'
        : `left:${pct(-c.l / (1 - c.l - c.r))};top:${pct(-c.t / (1 - c.t - c.b))};width:${pct(1 / (1 - c.l - c.r))};height:${pct(1 / (1 - c.t - c.b))}`;
      return `<div class="pic" style="${boxStyle(shape.box, deck)}"><img src="${shape.src}" alt="${escapeHtml(shape.alt)}" style="${img}"></div>`;
    }
    case 'left':
      return `<div class="left" style="${boxStyle(shape.box, deck)};color:${inkOn(ground)}" data-left-out="">${escapeHtml(shape.words)}</div>`;
    default:
      return '';
  }
}

function tableHtml(shape: Extract<Shape, { kind: 'table' }>, deck: { width: number; height: number }): string {
  const rows = shape.rows.map((row) => `<tr>${row.map((cell) => (
    `<td${cell.span > 1 ? ` colspan="${cell.span}"` : ''}${cell.bold ? ' class="k"' : ''}>${escapeHtml(cell.text)}</td>`
  )).join('')}</tr>`).join('');
  return `<div class="tbl" style="${boxStyle(shape.box, deck)};color:${shape.color}"><table><tbody>${rows}</tbody></table></div>`;
}

function slideHtml(slide: Slide, deck: { width: number; height: number }): string {
  const ground = groundOf(slide.background);
  const fill = slide.background.kind === 'color' ? slide.background.color : slide.background.kind === 'gradient' ? slide.background.css : slide.background.base;
  const groundPicture = slide.background.kind === 'picture' ? `<img class="ground" src="${slide.background.src}" alt="">` : '';
  const art = slide.shapes.map((shape) => artHtml(shape, deck, ground)).join('');
  const words = slide.shapes.map((shape) => (shape.kind === 'text' ? textHtml(shape, deck) : shape.kind === 'table' ? tableHtml(shape, deck) : '')).join('');
  const height = `height:calc(var(--sw) * ${(deck.height / deck.width).toFixed(5)})`;
  const notes = slide.notes.length === 0 && !slide.animated ? '' : `<div class="notes" data-slide-notes="">${
    slide.notes.length > 0 ? `<p class="head">${DECK_WORDS.notes}</p>${slide.notes.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}` : ''
  }${slide.animated ? `<p data-slide-animated="">${escapeHtml(DECK_WORDS.animations)}</p>` : ''}</div>`;
  return `<section class="row" data-slide="${slide.n}" aria-label="${DECK_WORDS.slide(slide.n)}"><p class="num" aria-hidden="true">${slide.n}</p>`
    + `<div class="col"><div class="slide" style="${height};background:${fill};color:${inkOn(ground)}"><div class="art">${groundPicture}${art}</div>${words}</div>${notes}</div></section>`;
}

/** THE DECK AS THE READER'S FRAME DRAWS IT: its slides down the page, each with its number and its notes. */
export function deckPageDocument(read: Extract<DeckRead, { kind: 'deck' }>, look: ReaderLook): string {
  const deck = { width: read.width, height: read.height };
  const more = read.more ? `<p class="more" data-deck-more="">${escapeHtml(DECK_MORE_SLIDES)}</p>` : '';
  return readerPageDocument(read.title, look, SHEET, `<main class="deck">${read.slides.map((slide) => slideHtml(slide, deck)).join('')}${more}</main>`);
}
