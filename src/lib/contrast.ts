/* Colour maths for the contrast gate.
 *
 * The gate exists because both of the traps in the handoff were invisible to a
 * naive check: `#6E6055` caption text looks fine next to `#1B1714` until you
 * measure it (2.94:1), and plain clay on sand is worse (2.33:1). What makes the
 * measurement hard in DMUX specifically is that almost nothing sits on the
 * colour it declares — a pane is `rgba(21,18,16,.72)` over a ruled grid over the
 * stage background, and a palette row is a tinted `--t-active` over an opaque
 * panel over a `rgba(10,8,7,.6)` scrim. Reading `background-color` off the
 * nearest ancestor and calling it the background gives a number that is simply
 * wrong, usually in the flattering direction.
 *
 * So: parse, composite the whole stack down to one opaque colour, and only then
 * measure. Every function here is pure — the DOM walking lives in
 * `scripts/contrast-audit.mjs`, which bundles this file into the page so the
 * audit and the unit tests share one implementation of the maths.
 *
 * Colour space: sRGB, WCAG 2.x relative luminance. No APCA — the handoff's
 * thresholds are WCAG ratios and the two documented traps are stated in them.
 */

export interface RGBA {
  /** 0–255. Fractional values survive percentage syntax; do not round early. */
  r: number;
  g: number;
  b: number;
  /** 0–1. */
  a: number;
}

/** Text below this size must clear `MIN_RATIO_SMALL`. */
export const SMALL_TEXT_PX = 14;
/** The build gate for small text. */
export const MIN_RATIO_SMALL = 4.5;
/** The floor for text of any size. Nothing in either register may go under it. */
export const MIN_RATIO_ANY = 4.5;

export const TRANSPARENT: RGBA = { r: 0, g: 0, b: 0, a: 0 };

/* Only the keywords a computed style can actually hand back, plus the two the
 * design files use in literal form. An unknown keyword returns null on purpose:
 * the audit reports a colour it cannot parse rather than guessing at it. */
const KEYWORDS: Record<string, RGBA> = {
  transparent: TRANSPARENT,
  white: { r: 255, g: 255, b: 255, a: 1 },
  black: { r: 0, g: 0, b: 0, a: 1 },
};

function clamp(n: number, lo: number, hi: number): number {
  return n < lo ? lo : n > hi ? hi : n;
}

function channel(token: string): number | null {
  const t = token.trim();
  if (!t) return null;
  const value = t.endsWith('%') ? Number(t.slice(0, -1)) * 2.55 : Number(t);
  return Number.isFinite(value) ? clamp(value, 0, 255) : null;
}

function alpha(token: string | undefined): number | null {
  if (token === undefined) return 1;
  const t = token.trim();
  if (!t) return 1;
  const value = t.endsWith('%') ? Number(t.slice(0, -1)) / 100 : Number(t);
  return Number.isFinite(value) ? clamp(value, 0, 1) : null;
}

/* OKLAB, BECAUSE THE FLOATING STATUS BAR'S GROUND IS ONE.
 *
 * The terminal status bar brief of 2026-08-25 grounds the card on
 * `color-mix(in oklab, var(--t-surface) 78%, transparent)`, and Chromium
 * serialises that in the computed style as `oklab(0.185042 0.0035 0.0052 /
 * 0.78)` rather than as an rgb. Without this the audit reads the card's own
 * ground as UNPARSEABLE and reports every string on the band as unmeasurable,
 * which fails the gate for the instrument's blind spot rather than for a
 * contrast defect.
 *
 * The conversion is CSS Color 4's, unchanged: oklab to linear sRGB through the
 * LMS cube roots, then the sRGB transfer function. It round-trips this app's
 * own tokens exactly: the two grounds above come back as #151210 and #fbf6eb,
 * which is what `color-mix` was handed.
 *
 * WHAT IS STILL UNREADABLE, named rather than left to be discovered: `oklch()`,
 * `lab()`, `lch()` and `color()` in any space. Nothing in DMUX ships one today;
 * the day one does, the gate says so instead of guessing. */
function oklabToRgb(L: number, A: number, B: number): { r: number; g: number; b: number } {
  const lRoot = L + 0.3963377774 * A + 0.2158037573 * B;
  const mRoot = L - 0.1055613458 * A - 0.0638541728 * B;
  const sRoot = L - 0.0894841775 * A - 1.2914855480 * B;
  const l = lRoot * lRoot * lRoot;
  const m = mRoot * mRoot * mRoot;
  const sCone = sRoot * sRoot * sRoot;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * sCone,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * sCone,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * sCone,
  ].map((c) => {
    const encoded = c <= 0.0031308 ? 12.92 * c : 1.055 * (c ** (1 / 2.4)) - 0.055;
    return clamp(encoded, 0, 1) * 255;
  });
  return { r: linear[0], g: linear[1], b: linear[2] };
}

/** Parse a hex, rgb()/rgba() or oklab() colour, in legacy or space-separated
 *  form. Returns null for anything it cannot read honestly: `currentcolor`,
 *  `color()` in another space, gradients, `url()`. */
export function parseColor(input: string): RGBA | null {
  const raw = input.trim().toLowerCase();
  if (!raw) return null;
  if (raw in KEYWORDS) return { ...KEYWORDS[raw] };

  if (raw.startsWith('#')) {
    const hex = raw.slice(1);
    if (!/^[0-9a-f]+$/.test(hex)) return null;
    const expand = (h: string) => parseInt(h.length === 1 ? h + h : h, 16);
    if (hex.length === 3 || hex.length === 4) {
      return {
        r: expand(hex[0]), g: expand(hex[1]), b: expand(hex[2]),
        a: hex.length === 4 ? expand(hex[3]) / 255 : 1,
      };
    }
    if (hex.length === 6 || hex.length === 8) {
      return {
        r: expand(hex.slice(0, 2)), g: expand(hex.slice(2, 4)), b: expand(hex.slice(4, 6)),
        a: hex.length === 8 ? expand(hex.slice(6, 8)) / 255 : 1,
      };
    }
    return null;
  }

  const ok = /^oklab\(([^)]*)\)$/.exec(raw);
  if (ok) {
    const [head, tail] = ok[1].split('/');
    const parts = head.trim().split(/[,\s]+/).filter(Boolean);
    if (parts.length < 3) return null;
    /* L is a 0..1 number or a percentage of it; a and b are plain numbers, or
     * percentages of the ±0.4 reference range CSS Color 4 states. */
    const num = (token: string, pct: number): number | null => {
      const t = token.trim();
      const value = t.endsWith('%') ? Number(t.slice(0, -1)) / 100 * pct : Number(t);
      return Number.isFinite(value) ? value : null;
    };
    const L = num(parts[0], 1);
    const A = num(parts[1], 0.4);
    const B = num(parts[2], 0.4);
    if (L === null || A === null || B === null) return null;
    const a = alpha(tail !== undefined ? tail : parts[3]);
    if (a === null) return null;
    return { ...oklabToRgb(clamp(L, 0, 1), A, B), a };
  }

  const fn = /^rgba?\(([^)]*)\)$/.exec(raw);
  if (!fn) return null;
  // Both `r, g, b, a` and `r g b / a` reach the same three-plus-one shape.
  const [head, tail] = fn[1].split('/');
  const parts = head.trim().split(/[,\s]+/).filter(Boolean);
  const values = parts.slice(0, 3).map(channel);
  if (values.length < 3 || values.some((v) => v === null)) return null;
  const a = alpha(tail !== undefined ? tail : parts[3]);
  if (a === null) return null;
  return { r: values[0] as number, g: values[1] as number, b: values[2] as number, a };
}

/** Source-over compositing: `top` painted onto `bottom`. */
export function over(top: RGBA, bottom: RGBA): RGBA {
  const a = top.a + bottom.a * (1 - top.a);
  if (a === 0) return { ...TRANSPARENT };
  const mix = (t: number, b: number) => (t * top.a + b * bottom.a * (1 - top.a)) / a;
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a };
}

/** Flatten a background stack, **bottom-first** — index 0 is the furthest back.
 *  The result is only trustworthy when its alpha is 1; a caller that gets less
 *  never reached an opaque ground and must say so rather than assume white. */
export function compositeStack(layers: readonly RGBA[]): RGBA {
  let out: RGBA = { ...TRANSPARENT };
  for (const layer of layers) out = over(layer, out);
  return out;
}

/** WCAG 2.x relative luminance. Alpha is ignored: composite first. */
export function relativeLuminance(c: RGBA): number {
  const lin = (v: number) => {
    const s = clamp(v, 0, 255) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

/** WCAG contrast ratio, 1–21. Both colours must already be opaque. */
export function contrastRatio(a: RGBA, b: RGBA): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

export interface TextContrast {
  ratio: number;
  /** The composited, opaque background the text actually sits on. */
  background: RGBA;
  /** The text colour after its own alpha is composited onto that background. */
  text: RGBA;
}

/** Measure text against a background **stack** (bottom-first), honouring the
 *  text's own alpha. Null when the stack never reaches an opaque ground — an
 *  unmeasurable node, not a passing one. */
export function textContrast(text: RGBA, layers: readonly RGBA[]): TextContrast | null {
  const background = compositeStack(layers);
  if (background.a < 1) return null;
  const composited = over(text, background);
  return { ratio: contrastRatio(composited, background), background, text: composited };
}

/** The threshold this size must clear. */
export function requiredRatio(fontSizePx: number): number {
  return fontSizePx < SMALL_TEXT_PX ? MIN_RATIO_SMALL : MIN_RATIO_ANY;
}

export function passes(ratio: number, fontSizePx: number): boolean {
  return ratio >= requiredRatio(fontSizePx);
}

/** The worst-case colour a CSS background-image can put behind text.
 *
 *  DMUX's only background images are the two ruled grids — 1px lines of a
 *  low-alpha colour on transparent, tiled at 32px. A text pixel can land on a
 *  line, so the honest treatment for a static audit is to assume it does and
 *  take the strongest stop in the gradient. Returns null for `none` and for
 *  `url()` images, which this cannot reason about at all. */
export function worstCaseGradientColor(backgroundImage: string): RGBA | null {
  const raw = backgroundImage.trim();
  if (!raw || raw === 'none' || !raw.includes('gradient(')) return null;
  const tokens = raw.match(/rgba?\([^)]*\)|#[0-9a-fA-F]{3,8}\b/g);
  if (!tokens) return null;
  let worst: RGBA | null = null;
  for (const token of tokens) {
    const c = parseColor(token);
    if (!c || c.a === 0) continue;
    if (!worst || c.a > worst.a) worst = c;
  }
  return worst;
}

/** `rgba(r, g, b, a)` with channels rounded — for reports, never for maths. */
export function formatColor(c: RGBA): string {
  const ch = (v: number) => Math.round(v);
  return c.a >= 1
    ? `rgb(${ch(c.r)}, ${ch(c.g)}, ${ch(c.b)})`
    : `rgba(${ch(c.r)}, ${ch(c.g)}, ${ch(c.b)}, ${Number(c.a.toFixed(3))})`;
}
