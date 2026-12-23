

import { cleanSvg } from '../avatar/glyphSet';
import { KEPT_KINDS, type KeptKind } from '../../lib/laneSaved';
import css from './KeptKindMark.module.css';

const RAW = import.meta.glob('../../assets/glyphs/kept/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** Every kind's drawing, cleaned, by kind. A kind with no file draws its square and no line. */
export const KEPT_KIND_GLYPHS: Readonly<Partial<Record<KeptKind, string>>> = (() => {
  const out: Partial<Record<KeptKind, string>> = {};
  for (const [path, text] of Object.entries(RAW)) {
    const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.svg$/i, '');
    if ((KEPT_KINDS as readonly string[]).includes(name)) out[name as KeptKind] = cleanSvg(text);
  }
  return out;
})();

/** The folder row's square, in CSS pixels. */
export const KEPT_MARK_SIZE = 32;

/** The line inside a square of this side: a plate's own ratio, half the side plus four pixels. */
export function keptLineSize(size: number): number {
  return Math.round(size / 2 + 4);
}

/** The kind's mark: its line on the row's square. */
export default function KeptKindMark({ kind, size = KEPT_MARK_SIZE, className }: {
  kind: KeptKind;
  size?: number;
  className?: string;
}): JSX.Element {
  const line = keptLineSize(size);
  return (
    <span
      className={className === undefined ? css.mark : `${css.mark} ${className}`}
      aria-hidden="true"
      data-kept-mark={kind}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.26) }}
    >
      <span
        className={css.line}
        style={{ width: line, height: line }}
        dangerouslySetInnerHTML={{ __html: KEPT_KIND_GLYPHS[kind] ?? '' }}
      />
    </span>
  );
}
