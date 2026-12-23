


import type { CSSProperties } from 'react';
import { isSpent } from '../../lib/headroom';
import { batteryPaint, type BatteryState } from './Battery';
import hair from './HairlineBand.module.css';

/** The empty cell's paint, read from the battery's own table (an unread battery fills no cell), so "empty" here is the
 *  same token the table means by it. */
const EMPTY_FILL = batteryPaint('unread', null).cells[0].fill;

/** The two tones the look gives a hairline colour of its own, each over the cell colour it stands in for. */
const LOOK_FILL: Readonly<Record<string, string>> = {
  'var(--c-cell-green)': 'var(--meter-green, var(--c-cell-green))',
  'var(--c-cell-yellow)': 'var(--meter-yellow, var(--c-cell-yellow))',
};

/** What the line draws for a state and its reading: the colour of its filled part and the tone's word, or null for an
 *  empty line. Exported for the tests, which hold it against the battery's own table. */
export function hairPaint(state: BatteryState, left: number | null): { fill: string; tone: string } | null {
  const paint = batteryPaint(state, left);
  const filled = paint.cells.find((cell) => cell.fill !== EMPTY_FILL);
  if (!filled || left === null || !Number.isFinite(left)) return null;
  const tone = /^var\(--(?:c-cell|t-tone)-([a-z]+)\)$/.exec(filled.fill)?.[1] ?? 'filled';
  return { fill: LOOK_FILL[filled.fill] ?? filled.fill, tone };
}

/** How much of the line is filled, in percent of its length: the percent left, held between 0 and 100. */
export function hairWidth(left: number): number {
  return Math.max(0, Math.min(100, left));
}

export interface HairMeterProps {
  /** The state the battery took: the caller's bucket, which a real figure overrides in the battery's own table. */
  state: BatteryState;
  /** The percent left the battery took, or null where there is no figure. */
  left: number | null;
  /** The caller's sentence for the reading, or null for a meter that sits beside its own figure and says nothing. */
  label: string | null;
  

  weight?: 'band' | 'line';
  /** Line weight only: the panel's own tone rule (`windowTone`: green from 40, yellow from 15, red under), or unknown
   *  for an older reading, which draws in the quiet grey. The band's own paint table stays the band's. */
  tone?: 'green' | 'yellow' | 'red' | 'unknown';
}

/** The line's fill for a tone: the look's hairline colours, the cell red, and the quiet grey for an older reading. */
const LINE_FILL: Readonly<Record<'green' | 'yellow' | 'red' | 'unknown', string>> = {
  green: 'var(--meter-green, var(--c-cell-green))',
  yellow: 'var(--meter-yellow, var(--c-cell-yellow))',
  red: 'var(--c-cell-red)',
  unknown: 'var(--t-mute-2)',
};

export default function HairMeter({ state, left, label, weight = 'band', tone }: HairMeterProps): JSX.Element {
  const line = weight === 'line';
  const paint = line
    ? (left !== null && Number.isFinite(left) && !isSpent(left) && tone !== undefined
      ? { fill: LINE_FILL[tone], tone: tone === 'unknown' ? 'grey' : tone } : null)
    : hairPaint(state, left);
  return (
    <span
      className={line ? hair.lineMeter : hair.meter}
      data-hair-meter={paint ? paint.tone : 'empty'}
      style={paint ? ({ '--hair-fill': paint.fill } as CSSProperties) : undefined}
      role={label !== null ? 'img' : undefined}
      aria-label={label ?? undefined}
      aria-hidden={label === null ? true : undefined}
    >
      {paint && left !== null ? (
        <span className={line ? hair.lineFill : hair.fill} data-hair-fill="" style={{ width: `${hairWidth(left)}%` }} />
      ) : null}
    </span>
  );
}
