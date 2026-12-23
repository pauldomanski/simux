

import pl from './PickerIdentity.module.css';

/** The four Claude models the menu offers. */
export type ModelFamily = 'opus' | 'fable' | 'sonnet' | 'haiku';

const FAMILIES: readonly ModelFamily[] = ['opus', 'fable', 'sonnet', 'haiku'];

/** The family a model word names by its first word ("Opus 5.5", "opus 5.5", "claude-opus-5-5" is not one), or null
 *  for a word that names none of the four, which keeps the glyph the caller draws for it. */
export function modelFamilyOf(word: string | null | undefined): ModelFamily | null {
  const first = (word ?? '').trim().split(/\s+/)[0].toLowerCase();
  return (FAMILIES as readonly string[]).includes(first) ? first as ModelFamily : null;
}

/** The version a model word carries at its end ("Opus 5.5" reads 5.5, "haiku 4.5" reads 4.5), or null when it carries
 *  none. Read off the caller's own words, never supplied. */
export function modelVersionOf(word: string | null | undefined): string | null {
  const m = /\s(\d+(?:\.\d+)*)\s*$/.exec(` ${(word ?? '').trim()}`);
  return m ? m[1] : null;
}

/** Each cut's two facets on the 24 point grid: the upper whole, the lower at the family's lower ink. */
const CUTS: Record<ModelFamily, { upper: string; lower: string }> = {
  /* The brilliant: a table 12 wide, a crown out to 20 at the girdle, a pavilion to its point. */
  opus: {
    upper: 'M7 4.5 H17 L21.5 9.5 H2.5 Z',
    lower: 'M2.5 9.5 H21.5 L12 21 Z',
  },
  /* The star: four points, the upper two arms and half of each side arm above the girdle. */
  fable: {
    upper: 'M2 12 L9.2 9.2 L12 2 L14.8 9.2 L22 12 Z',
    lower: 'M2 12 H22 L14.8 14.8 L12 22 L9.2 14.8 Z',
  },
  /* The step cut: a flat table, the girdle at the middle, a flat culet, an even hexagon on its side. */
  sonnet: {
    upper: 'M7.5 4 H16.5 L21.5 12 H2.5 Z',
    lower: 'M2.5 12 H21.5 L16.5 20 H7.5 Z',
  },
  /* The shard: slim, its girdle high, a short crown over a long point. */
  haiku: {
    upper: 'M7.5 9 L12 2 L16.5 9 Z',
    lower: 'M7.5 9 H16.5 L12 22 Z',
  },
};

/** One drawn mark, `size` points square: lit in the accent for the model in use, quiet where it is only offered. */
export function DrawnMark({ family, size, lit }: { family: ModelFamily; size: number; lit: boolean }): JSX.Element {
  const cut = CUTS[family];
  return (
    <span
      className={pl.drawn}
      data-model-mark={family}
      data-mark-lit={lit ? '' : undefined}
      aria-hidden="true"
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 24 24" width={size} height={size} focusable="false" aria-hidden="true">
        <path d={cut.upper} fill="currentColor" />
        <path d={cut.lower} fill="currentColor" className={pl.facetLower} />
      </svg>
    </span>
  );
}
