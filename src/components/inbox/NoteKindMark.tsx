


import { cleanSvg } from '../avatar/glyphSet';
import { NOTE_KIND_WORDS, NOTE_KINDS, type NoteKind } from '../../lib/noteKind';
import styles from './NoteKindMark.module.css';

const RAW = import.meta.glob('../../assets/glyphs/notes/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** Every kind's drawing, cleaned, by kind. A kind with no file draws its square and no line. */
export const NOTE_KIND_GLYPHS: Readonly<Partial<Record<NoteKind, string>>> = (() => {
  const out: Partial<Record<NoteKind, string>> = {};
  for (const [path, text] of Object.entries(RAW)) {
    const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.svg$/i, '');
    if ((NOTE_KINDS as readonly string[]).includes(name)) out[name as NoteKind] = cleanSvg(text);
  }
  return out;
})();

/**
 * EACH KIND'S TONE, ONE TOKEN FROM styles/tokens.css, every one declared for Ink and for Paper so the mark reads in
 * both under the Studio look the app always wears. Quiet tones of the theme's own palette, never a status light: the
 * two that most often need him wear the theme's clay and gold, the other two asks the pane's own slate and rose, the
 * two that hand him a thing the pane's sea and sage, and an update the quiet word tone.
 */
export const NOTE_KIND_TONES: Readonly<Record<NoteKind, string>> = {
  eval: '--t-accent-2',
  decision: '--ask-dot',
  question: '--pane-ansi-blue',
  action: '--pane-ansi-magenta',
  delivery: '--pane-ansi-cyan',
  file: '--pane-ansi-green',
  update: '--t-mute-2',
};

/** The inbox row's glyph square, in CSS pixels. */
export const NOTE_KIND_MARK_SIZE = 22;

/** The line inside a square of this side: a plate's own ratio, half the side plus four pixels. */
export function markLineSize(size: number): number {
  return Math.round(size / 2 + 4);
}

export interface NoteKindMarkProps {
  kind: NoteKind;
  /** The square's side in CSS pixels; the row's is {@link NOTE_KIND_MARK_SIZE}. */
  size?: number;
  /** Lay the face's quiet ground under the line, as a plate does. False draws the line alone at the full size. */
  ground?: boolean;
  className?: string;
}

/** The kind's mark: its line in its colour, on the row's square. */
export default function NoteKindMark(props: NoteKindMarkProps): JSX.Element {
  const { kind, size = NOTE_KIND_MARK_SIZE, ground = true, className } = props;
  const line = ground ? markLineSize(size) : size;
  const classes = [styles.mark, ground ? styles.ground : '', className ?? ''].filter((name) => name !== '').join(' ');
  return (
    <span
      role="img"
      aria-label={NOTE_KIND_WORDS[kind]}
      className={classes}
      data-note-kind={kind}
      style={{
        width: size,
        height: size,
        color: `var(${NOTE_KIND_TONES[kind]})`,
        borderRadius: ground ? Math.round(size * 0.26) : undefined,
      }}
    >
      <span
        className={styles.line}
        style={{ width: line, height: line }}
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: NOTE_KIND_GLYPHS[kind] ?? '' }}
      />
    </span>
  );
}
