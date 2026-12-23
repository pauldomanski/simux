


import { batteryCells, batteryState, type BatteryState } from '../../lib/headroom';
import css from './Battery.module.css';

/** The battery's own aspect, from the design's `viewBox 0 0 40 14`. Height is
 *  still DERIVED from width rather than passed, and still from these two
 *  numbers: they are published beside the width as the element's `aspect-ratio`
 *  and the browser divides, which is what lets the width be a CSS length this
 *  file cannot do arithmetic on. One source, so the two can never disagree. */
const VIEW_W = 40;
const VIEW_H = 14;

const STROKE = 1.4;
/** The design draws `x = 0.7`, which is half the stroke, which is what puts the
 *  outline's outer edge on the viewBox edge. Said as the division rather than as
 *  the result, so changing one cannot silently leave the other behind. */
const BODY = { x: STROKE / 2, y: 1.7, w: 33, h: 10.6, rx: 2 };
const NUB = { x: 35, y: 5, w: 3, h: 4, rx: 1 };

const CELL_X = [3, 9, 15, 21, 27];
const CELL_W = [5, 5, 5, 5, 4];
const CELL_Y = 4;
const CELL_H = 6;

/** The `red` state draws its ONE cell as a sliver rather than a full cell:
 *  nearly gone has to look nearly gone at every size this app renders, and one
 *  cell in five reads as a fifth of a tank at all of them. The range is 24.2px
 *  wide in the accounts panel at the smallest type setting to 49.6px on the dock
 *  row at the largest; a sliver stays a sliver across it because it is a
 *  fraction of the viewBox rather than a number of screen pixels. */
const SLIVER_W = 1.8;

/** The empty cell. One token, so "empty" cannot end up meaning two things. */
const EMPTY = 'var(--p-cell)';

export interface CellPaint {
  x: number;
  w: number;
  /** A CSS custom property reference. Never a literal colour. */
  fill: string;
}

export interface BatteryPaint {
  /** The body stroke and the nub fill, which are always the same colour: the
   *  outline is ONE signal and splitting it would let a battery half-claim. */
  outline: string;
  /** Always five, in the design's order. A state that fills fewer cells fills
   *  the rest with EMPTY rather than omitting them, so the tank's SIZE is the
   *  same in every state and only the charge moves. */
  cells: CellPaint[];
}

function cells(filled: number, fill: string, sliver = false): CellPaint[] {
  return CELL_X.map((x, i) => ({
    x,
    w: sliver && i === 0 ? SLIVER_W : CELL_W[i],
    fill: i < filled ? fill : EMPTY,
  }));
}

/** One state's COLOURS, and nothing about how full the tank is. */
interface BatteryTone {
  outline: string;
  /** The filled cells' colour. `EMPTY` on the states that fill none, so this
   *  table never has to say a colour it does not use. */
  fill: string;
  /** True on the one state that draws its single cell narrow. */
  sliver: boolean;
}

/**
 * The tone of every state, one row each.
 *
 * A `Record<BatteryState, ...>` on purpose. It is the structural half of the
 * promise in `headroom.BatteryState`: dropping a state, merging two, or adding
 * an eighth is a compile error here, so the three empty-cell states cannot be
 * quietly folded into one "empty" by a later edit that only looks like a colour
 * tweak. The contrast audit can never see any of this - SVG shape fills are not
 * text - so this table and its unit tests are the only gate there is.
 *
 * IT HOLDS NO CELL COUNT any more. The count is the READING and it comes from
 * `headroom.batteryCells`; a count in this table is what let 57% and 94% draw
 * the same tank. See the header.
 *
 * `dead` is null because it has no colour, because it has no FACT. Nothing in
 * this app means a seat is dead: `reserved` is a routing hold and those seats
 * stay choosable by design, and `available: false` is "the router would skip
 * it", which is also a hold. Neither is death. When a real dead fact arrives it
 * gets --p-dead-line and its own entry here - never a reuse of `spent`, which
 * would tell the operator a seat is finished when nobody has looked at it.
 */


const TONES: Record<BatteryState, BatteryTone | null> = {
  green: { outline: 'var(--t-text)', fill: 'var(--c-cell-green)', sliver: false },
  yellow: { outline: 'var(--t-text)', fill: 'var(--c-cell-yellow)', sliver: false },
  orange: { outline: 'var(--t-text)', fill: 'var(--t-tone-orange)', sliver: false },
  red: { outline: 'var(--t-tone-red)', fill: 'var(--c-cell-red)', sliver: true },
  spent: { outline: 'var(--t-tone-red)', fill: EMPTY, sliver: false },
  dead: null,
  unread: { outline: 'var(--t-tone-unknown)', fill: EMPTY, sliver: false },
};

/**
 * The paint for a state and its reading, or a refusal.
 *
 * TWO ARGUMENTS, AND WHERE THEY DISAGREE THE FIGURE WINS. The state is the
 * colour bucket and the reading is how full the tank is drawn, and both are
 * functions of one number: `batteryState` picks the bucket, `batteryCells` counts
 * the cells. The signature takes them apart, so nothing stopped a caller passing
 * `('green', 8)` - a bucket saying plenty over a figure saying almost none - and
 * getting one cell painted green. That pairing is now DECIDED here instead of
 * trusted: when `left` is a finite number the bucket is re-derived from it with
 * `batteryState`, so the colour and the count come out of the same input and
 * cannot contradict each other. `('green', 8)` paints the red sliver.
 *
 * THE STATE ARGUMENT STILL DECIDES WHERE THERE IS NO FIGURE. `spent` and
 * `unread` are named by hand at the two ACCOUNTS slots that know the window is
 * done or that the meter had no reading, and both pass `left: null`; with no
 * number there is nothing to re-derive from and the caller's word stands.
 *
 * `dead` KEEPS ITS OWN PATH, whatever `left` says. It is not a reading: no
 * figure may turn into it and none may turn it into something else, so it
 * reaches the refusal below unchanged.
 *
 * It THROWS on `dead` rather than falling back to a state that looks like it.
 * A silent fallback would let a future caller draw a dead battery in the spent
 * colour, and nobody would ever see it happen: the two draw the same five empty
 * cells and differ only in an outline the audit cannot measure.
 */
export function batteryPaint(state: BatteryState, left: number | null): BatteryPaint {
  const drawn: BatteryState = state === 'dead' || left === null || !Number.isFinite(left)
    ? state
    : batteryState(left);
  const tone = TONES[drawn];
  if (!tone) {
    throw new Error(
      "battery: 'dead' has no source in this app, so it has no colour here. "
      + 'Give it a real fact and its own entry in TONES before drawing one.',
    );
  }
  return {
    outline: tone.outline,
    cells: cells(batteryCells(drawn, left), tone.fill, tone.sliver),
  };
}

export interface BatteryProps {
  /** The claim this battery makes. Callers holding a READING pass
   *  `batteryState(left)`; the states named by hand are `spent` and `unread`, at
   *  the two ACCOUNTS slots that already know the window is done or that the
   *  meter had no reading for the seat, and both pass `left: null`. A hand-named
   *  state beside a real figure cannot win: see `batteryPaint`. */
  state: BatteryState;
  /** The figure the state was read from, percent REMAINING, and null at every
   *  slot that has no figure. It is what decides how many cells are filled, so
   *  a caller that has a number must pass it: a battery given `null` beside a
   *  colour bucket draws an empty tank, which is a different claim. */
  left: number | null;
  

  width: string;
  /** The accessible name, and it is required rather than optional. A battery
   *  with no name is a picture: the caller knows which window this is and what
   *  its statusline said, and nothing here does. */
  label: string;
}

/**
 * The battery.
 *
 * The shapes are `aria-hidden` and the NAME sits on the wrapper. A screen
 * reader gets "5H 34%" - the caller's own words, from the same relayed read the
 * digits beside it came from - and never a description of a drawing.
 */
export default function Battery({ state, left, width, label }: BatteryProps): JSX.Element {
  const paint = batteryPaint(state, left);

  return (
    <span className={css.wrap} role="img" aria-label={label}>
      <svg
        className={css.svg}
        /* The caller's length and the viewBox's own ratio, together, because
           only the browser can divide a `var()` by 40 and get 14 back. The
           sheet keeps `height: auto` so this ratio is what decides the height;
           see Battery.module.css, which says why that must not be overridden. */
        style={{ width, aspectRatio: `${VIEW_W} / ${VIEW_H}` }}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        aria-hidden="true"
        focusable="false"
      >
        <rect
          x={BODY.x}
          y={BODY.y}
          width={BODY.w}
          height={BODY.h}
          rx={BODY.rx}
          style={{ fill: 'var(--t-surface)', stroke: paint.outline, strokeWidth: STROKE }}
        />
        <rect
          x={NUB.x}
          y={NUB.y}
          width={NUB.w}
          height={NUB.h}
          rx={NUB.rx}
          style={{ fill: paint.outline }}
        />
        {paint.cells.map((cell, i) => (
          <rect
            key={i}
            x={cell.x}
            y={CELL_Y}
            width={cell.w}
            height={CELL_H}
            style={{ fill: cell.fill }}
          />
        ))}
      </svg>
    </span>
  );
}

export type { BatteryState };
