


import css from './Glyph.module.css';

/** A drawn shape, in the symbol's own viewBox units.
 *
 *  `fill` and `stroke` are CSS colour VALUES and the only two forms allowed are
 *  a custom property reference and `currentColor` - see the header. `none` is a
 *  third and is not a colour: it is the design saying this shape is an outline. */
export type GlyphShape =
  | {
    kind: 'circle'; cx: number; cy: number; r: number;
    fill: string; stroke?: string; width?: number;
  }
  | {
    kind: 'rect'; x: number; y: number; w: number; h: number; rx?: number;
    fill: string; stroke?: string; width?: number;
  }
  | {
    kind: 'path'; d: string;
    fill: string; stroke?: string; width?: number; join?: 'round'; cap?: 'round';
    opacity?: number;
  };

export interface GlyphSymbol {
  /** The viewBox, both numbers, because ONE of these is not square. */
  view: { w: number; h: number };
  shapes: GlyphShape[];
}

/** The design's own ids, minus the `g`. `goal` is here because the transcription
 *  carries it and re-fetching it costs a round trip; it is drawn nowhere, and it
 *  will stay undrawn until a goal exists somewhere in this app to draw. Nothing
 *  in src/ carries one - the only `goal` is a seed description string - and a
 *  GOAL glyph beside no goal would be the surface asserting a fact it does not
 *  have. */
export type GlyphName =
  | 'acct' | 'model' | 'fable' | 'opus' | 'ctx' | 'shell' | 'monitor' | 'pause'
  | 'run' | 'idle' | 'goal' | 'clock' | 'hourglass' | 'codex' | 'rotate'
  | 'back' | 'forward' | 'stop' | 'hub' | 'claude';

const SQUARE = { w: 100, h: 100 };

export const GLYPHS: Record<GlyphName, GlyphSymbol> = {
  acct: {
    view: SQUARE,
    shapes: [
      { kind: 'circle', cx: 50, cy: 50, r: 33, fill: 'none', stroke: 'var(--t-text-2)', width: 9 },
      { kind: 'circle', cx: 50, cy: 50, r: 13, fill: 'var(--clay)' },
    ],
  },
  

  model: {
    view: SQUARE,
    shapes: [
      { kind: 'rect', x: 18, y: 26, w: 64, h: 13, rx: 2, fill: 'var(--clay)' },
      { kind: 'rect', x: 18, y: 45, w: 64, h: 13, rx: 2, fill: 'var(--t-text-2)' },
      { kind: 'rect', x: 18, y: 64, w: 64, h: 13, rx: 2, fill: 'var(--p-cell)' },
    ],
  },
  

  fable: {
    view: SQUARE,
    shapes: [
      { kind: 'path', d: 'M50 4 L61 39 L96 50 L61 61 L50 96 L39 61 L4 50 L39 39 Z', fill: 'var(--clay)' },
      {
        kind: 'path',
        d: 'M50 33 L54.8 45.2 L67 50 L54.8 54.8 L50 67 L45.2 54.8 L33 50 L45.2 45.2 Z',
        fill: 'var(--p-cell)',
      },
    ],
  },
  

  opus: {
    view: SQUARE,
    shapes: [
      { kind: 'path', d: 'M8 74 L14 22 L33 46 L50 8 L67 46 L86 22 L92 74 Z', fill: 'var(--clay)' },
      { kind: 'rect', x: 8, y: 81, w: 84, h: 13, rx: 3, fill: 'var(--t-text-2)' },
      { kind: 'path', d: 'M50 42 L59 56 L50 70 L41 56 Z', fill: 'var(--t-text-2)' },
    ],
  },
  ctx: {
    view: SQUARE,
    shapes: [
      {
        kind: 'rect', x: 20, y: 20, w: 60, h: 60, rx: 8,
        fill: 'none', stroke: 'var(--t-text-2)', width: 8,
      },
      { kind: 'rect', x: 37, y: 37, w: 26, h: 26, rx: 2, fill: 'var(--t-tone-orange)' },
    ],
  },
  shell: {
    view: SQUARE,
    shapes: [
      {
        kind: 'rect', x: 16, y: 24, w: 50, h: 40, rx: 5,
        fill: 'none', stroke: 'var(--t-mute-2)', width: 7,
      },
      /* The near pane is FILLED with the surface it sits on, which is what makes
       * two overlapping outlines read as two windows rather than as a lattice.
       * It is the design's own value and it is the reason this glyph may not be
       * dropped onto a differently coloured ground without a look. */
      {
        kind: 'rect', x: 36, y: 44, w: 50, h: 40, rx: 5,
        fill: 'var(--t-surface)', stroke: 'var(--t-text-2)', width: 7,
      },
    ],
  },
  monitor: {
    view: SQUARE,
    shapes: [
      {
        kind: 'rect', x: 14, y: 20, w: 72, h: 48, rx: 5,
        fill: 'var(--t-surface)', stroke: 'var(--t-text-2)', width: 7,
      },
      { kind: 'rect', x: 44, y: 68, w: 12, h: 10, fill: 'var(--t-text-2)' },
      { kind: 'rect', x: 32, y: 78, w: 36, h: 7, rx: 2, fill: 'var(--t-text-2)' },
      { kind: 'rect', x: 26, y: 32, w: 28, h: 5, fill: 'var(--clay)' },
      { kind: 'rect', x: 26, y: 44, w: 18, h: 5, fill: 'var(--p-cell)' },
    ],
  },
  run: {
    view: SQUARE,
    shapes: [
      { kind: 'circle', cx: 50, cy: 50, r: 34, fill: 'none', stroke: 'var(--t-text-2)', width: 10 },
      { kind: 'circle', cx: 50, cy: 50, r: 13, fill: 'var(--clay)' },
    ],
  },
  idle: {
    view: SQUARE,
    shapes: [
      { kind: 'circle', cx: 50, cy: 50, r: 34, fill: 'none', stroke: 'var(--t-mute-2)', width: 10 },
    ],
  },
  

  pause: {
    view: SQUARE,
    shapes: [
      { kind: 'rect', x: 24, y: 20, w: 20, h: 60, rx: 5, fill: 'currentColor' },
      { kind: 'rect', x: 56, y: 20, w: 20, h: 60, rx: 5, fill: 'currentColor' },
    ],
  },
  

  rotate: {
    view: SQUARE,
    shapes: [
      {
        kind: 'path', d: 'M 70 26 A 31 31 0 1 0 81 50',
        fill: 'none', stroke: 'var(--t-tone-yellow)', width: 10, cap: 'round',
      },
      { kind: 'path', d: 'M 62 8 L 88 22 L 64 40 Z', fill: 'var(--t-tone-yellow)' },
    ],
  },
  goal: {
    view: SQUARE,
    shapes: [
      {
        kind: 'circle', cx: 50, cy: 50, r: 34,
        fill: 'none', stroke: 'var(--t-accent-2)', width: 10,
      },
      { kind: 'circle', cx: 50, cy: 50, r: 12, fill: 'var(--t-accent-2)' },
    ],
  },
  

  codex: {
    view: SQUARE,
    shapes: [
      {
        kind: 'path', d: 'M38 26 L16 50 L38 74',
        fill: 'none', stroke: 'var(--t-text-2)', width: 10, join: 'round', cap: 'round',
      },
      {
        kind: 'path', d: 'M62 26 L84 50 L62 74',
        fill: 'none', stroke: 'var(--t-text-2)', width: 10, join: 'round', cap: 'round',
      },
      {
        kind: 'path', d: 'M57 22 L43 78',
        fill: 'none', stroke: 'var(--clay)', width: 10, cap: 'round',
      },
    ],
  },
  

  claude: {
    view: SQUARE,
    shapes: [
      {
        kind: 'path',
        d:
          'M22.07 65.16L40.16 55.02L40.46 54.13L40.16 53.64L39.27 53.64L36.25 53.46L25.91 53.18'
          + 'L16.95 52.8L8.27 52.34L6.08 51.87L4.03 49.17L4.24 47.82L6.08 46.59L8.71 46.82L14.53 47.22'
          + 'L23.26 47.82L29.59 48.2L38.97 49.17L40.46 49.17L40.67 48.57L40.16 48.2L39.76 47.82'
          + 'L30.73 41.7L20.95 35.23L15.84 31.51L13.07 29.62L11.67 27.86L11.06 23.99L13.58 21.22'
          + 'L16.95 21.46L17.81 21.69L21.23 24.32L28.54 29.97L38.08 37L39.48 38.17L40.04 37.77'
          + 'L40.11 37.49L39.48 36.44L34.29 27.06L28.75 17.52L26.28 13.57L25.63 11.19'
          + 'C25.4 10.21 25.24 9.4 25.24 8.4L28.1 4.51L29.68 4L33.5 4.51L35.11 5.91L37.48 11.33'
          + 'L41.32 19.87L47.28 31.49L49.02 34.93L49.95 38.12L50.3 39.1L50.91 39.1L50.91 38.54L51.4 32'
          + 'L52.3 23.97L53.19 13.64L53.49 10.73L54.93 7.23L57.8 5.35L60.03 6.42L61.87 9.05L61.61 10.75'
          + 'L60.52 17.85L58.38 28.97L56.98 36.42L57.8 36.42L58.73 35.49L62.5 30.49L68.83 22.57'
          + 'L71.62 19.43L74.88 15.96L76.97 14.31L80.93 14.31L83.84 18.64L82.54 23.11L78.46 28.27'
          + 'L75.09 32.65L70.25 39.17L67.22 44.38L67.5 44.8L68.22 44.73L79.16 42.4L85.07 41.33'
          + 'L92.12 40.12L95.31 41.61L95.66 43.12L94.41 46.22L86.87 48.08L78.02 49.85L64.85 52.97'
          + 'L64.69 53.08L64.87 53.32L70.81 53.88L73.34 54.01L79.56 54.01L91.12 54.88L94.15 56.88'
          + 'L95.97 59.32L95.66 61.18L91.01 63.56L84.72 62.07L70.06 58.58L65.03 57.32L64.34 57.32'
          + 'L64.34 57.74L68.53 61.83L76.21 68.77L85.82 77.71L86.31 79.92L85.07 81.66L83.77 81.48'
          + 'L75.32 75.12L72.06 72.26L64.69 66.05L64.2 66.05L64.2 66.7L65.9 69.19L74.88 82.69L75.34 86.83'
          + 'L74.69 88.18L72.37 88.99L69.81 88.53L64.55 81.15L59.12 72.84L54.75 65.4L54.21 65.7'
          + 'L51.63 93.51L50.42 94.93L47.63 96L45.3 94.23L44.07 91.37L45.3 85.71L46.79 78.34L48 72.47'
          + 'L49.09 65.19L49.74 62.77L49.7 62.6L49.16 62.67L43.67 70.21L35.31 81.5L28.7 88.58L27.12 89.2'
          + 'L24.38 87.78L24.63 85.25L26.17 82.99L35.31 71.35L40.83 64.14L44.39 59.97L44.37 59.37'
          + 'L44.16 59.37L19.86 75.15L15.53 75.71L13.67 73.96L13.9 71.1L14.79 70.17L22.1 65.14Z',
        fill: 'var(--claude-orange)',
      },
    ],
  },
  clock: {
    view: SQUARE,
    shapes: [
      { kind: 'circle', cx: 50, cy: 50, r: 36, fill: 'none', stroke: 'currentColor', width: 8 },
      { kind: 'rect', x: 47, y: 26, w: 6, h: 28, fill: 'currentColor' },
      { kind: 'rect', x: 50, y: 48, w: 22, h: 6, fill: 'currentColor' },
    ],
  },
  

  /* THE BROWSER TOOLBAR'S THREE MARKS, and `BROWSER_SPEC.md` section 7 names
   * the parent of each rather than proposing a drawing. Its own opening
   * sentence is why they are here at all: a mark is a TRANSCRIBED drawing and
   * never a typed character, and the file it cites for the reason is this
   * app's own `ComposerDock.module.css`, which measures a typed `|` at 1.47:1
   * and calls it an unconditional `audit:contrast` exit 1. A typed `<` in a
   * toolbar is the same defect at the same size.
   *
   * `back` and `forward` are THE OPUS 5 MARK'S OWN CHEVRON, rotated a quarter
   * turn and drawn once. Stroke 11 was that mark's weight, and the round cap
   * and join were its too. The numbers are the spec's own and were derived
   * from that mark rather than eyeballed. The mark itself became the Opus 5.5
   * crown on 2026-09-26; these two keep the chevron's geometry as their own,
   * because a toolbar arrow is still a chevron.
   *
   * `stop` is the smallest shape that can mean stop, and the spec says so:
   * a filled square. It REPLACES `reload` in the same control rather than
   * standing beside it, which is section 2.1's rule that two controls for one
   * job is the defect.
   *
   * RELOAD IS NOT HERE, and that is the spec's instruction too: `rotate` above
   * is the existing drawing and it is reused verbatim, with `ink="mark"`
   * swapping its battery yellow for the button's own `currentColor`. No new
   * geometry, and no second copy of an arc to drift. */
  back: {
    view: SQUARE,
    shapes: [
      {
        kind: 'path', d: 'M62 24 L34 50 L62 76',
        fill: 'none', stroke: 'currentColor', width: 11, join: 'round', cap: 'round',
      },
    ],
  },
  forward: {
    view: SQUARE,
    shapes: [
      {
        kind: 'path', d: 'M38 24 L66 50 L38 76',
        fill: 'none', stroke: 'currentColor', width: 11, join: 'round', cap: 'round',
      },
    ],
  },
  stop: {
    view: SQUARE,
    shapes: [
      { kind: 'rect', x: 30, y: 30, w: 40, h: 40, rx: 4, fill: 'currentColor' },
    ],
  },
  

  hub: {
    view: { w: 16, h: 16 },
    shapes: [
      {
        kind: 'rect', x: 1.8, y: 2.8, w: 12.4, h: 8.6, rx: 1.5,
        fill: 'none', stroke: 'currentColor', width: 1.3,
      },
      {
        kind: 'path', d: 'M5.6 13.8h4.8M8 11.4v2.4',
        fill: 'none', stroke: 'currentColor', width: 1.3, join: 'round', cap: 'round',
      },
    ],
  },
  hourglass: {
    view: { w: 68, h: 96 },
    shapes: [
      { kind: 'rect', x: 1, y: 1, w: 66, h: 10, rx: 4, fill: 'currentColor' },
      { kind: 'rect', x: 1, y: 85, w: 66, h: 10, rx: 4, fill: 'currentColor' },
      {
        kind: 'path', d: 'M7 11 H61 L38 44 V52 L61 85 H7 L30 52 V44 Z',
        fill: 'none', stroke: 'currentColor', width: 9, join: 'round',
      },
      { kind: 'path', d: 'M16 18 H52 L37 40 H31 Z', fill: 'var(--clay)', opacity: 0.45 },
      { kind: 'path', d: 'M17 78 H51 L38 60 H30 Z', fill: 'var(--clay)' },
    ],
  },
};

export interface GlyphProps {
  name: GlyphName;
  /** The rendered HEIGHT in CSS px. The design's table names 12px for the
   *  account, model, shell, monitor and hourglass glyphs, 13px for CTX and 10px
   *  for a subagent chip.
   *
   *  HEIGHT rather than width, and it is the non-square hourglass that decides
   *  it: a caller who could set both could set them wrong, and a caller who sets
   *  the width would squash a 68x96 symbol at every call site that forgot. The
   *  width is derived, exactly as Battery derives its height from its width, so
   *  the two can never disagree. */
  size: number;
  /** `mark` redraws the symbol in currentColor, the v4 pill polish's model:
   *  the pill's mark wrapper carries the ink (--t-mute-2 at rest, clay while
   *  open) and the drawing follows it. Surface knockouts keep their fill, and
   *  the faint --p-cell line keeps its faintness as the page's own 0.45. */
  ink?: 'mark';
}

/**
 * One drawn glyph.
 *
 * DECORATIVE, ALWAYS, and that is a difference from Battery rather than an
 * oversight. A battery replaces a number and therefore has to carry a name; each
 * of these sits immediately beside the words it is about - `CTX`, `6 shells`,
 * the account name the lane printed - so a name here would make a screen reader
 * say everything twice. The text beside it is the accessible name, and it is the
 * lane's own text.
 */
export default function Glyph({ name, size, ink }: GlyphProps): JSX.Element {
  const symbol = GLYPHS[name];
  const width = (size * symbol.view.w) / symbol.view.h;

  return (
    <span className={css.wrap} aria-hidden="true">
      <svg
        className={css.svg}
        width={width}
        height={size}
        viewBox={`0 0 ${symbol.view.w} ${symbol.view.h}`}
        aria-hidden="true"
        focusable="false"
      >
        {symbol.shapes.map((shape, i) => {
          /* One style object for all three shapes, because the paint rules are
           * the shape's and not the element's. Written as `style` rather than as
           * presentation attributes so a token reference resolves against the
           * cascade - `fill="var(--clay)"` on an attribute does not. */
          const style: Record<string, string | number | undefined> = {
            fill: shape.fill,
            ...(shape.stroke ? { stroke: shape.stroke, strokeWidth: shape.width } : {}),
            ...(shape.kind === 'path' && shape.join ? { strokeLinejoin: shape.join } : {}),
            ...(shape.kind === 'path' && shape.cap ? { strokeLinecap: shape.cap } : {}),
            ...(shape.kind === 'path' && shape.opacity !== undefined
              ? { opacity: shape.opacity }
              : {}),
          };
          /* THE MARK VARIANT, the dock-menus page's v4 pill polish
           * (2026-08-21): every drawn part of a pill's mark follows the
           * wrapper's currentColor - the clay accents included, which is
           * what lets one wrapper ink take the whole mark from quiet to
           * clay on a press. Surface knockouts keep their fill (they are
           * what make overlapping outlines read as windows), and the faint
           * --p-cell line keeps its faintness as the page's own 0.45.
           * A variant rather than new drawings: the page's geometry is
           * byte-identical to these shapes, only the inks move, and a
           * second copy of the coordinates would be a drift waiting to
           * happen. */
          if (ink === 'mark') {
            if (style.fill !== 'none' && style.fill !== 'var(--t-surface)') {
              if (style.fill === 'var(--p-cell)') style.opacity = 0.45;
              style.fill = 'currentColor';
            }
            if (style.stroke && style.stroke !== 'var(--t-surface)') {
              style.stroke = 'currentColor';
            }
          }
          if (shape.kind === 'circle') {
            return <circle key={i} cx={shape.cx} cy={shape.cy} r={shape.r} style={style} />;
          }
          if (shape.kind === 'rect') {
            return (
              <rect
                key={i}
                x={shape.x}
                y={shape.y}
                width={shape.w}
                height={shape.h}
                rx={shape.rx}
                style={style}
              />
            );
          }
          return <path key={i} d={shape.d} style={style} />;
        })}
      </svg>
    </span>
  );
}
