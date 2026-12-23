/* THE PROJECT FOLDER'S MARKS (components/projectDrive).
 *
 * ONE LINE GLYPH PER KIND OF THING (lib/projectDrive `DRIVE_KINDS`), the folder's own keys beside them. Where the lane's
 * folder already drew a kind (components/laneFiles/KeptKindMark: a document, a PDF, a page, a prototype, a picture, a
 * film, a sound, a file, a web link), the drawing is that one, so a PDF reads the same in both. The rest are drawn to
 * the same rules in src/assets/glyphs/drive (a 24 grid, one 1.25 line with round ends and corners, currentColor): a logo
 * (the three shapes of a brand's kit), a sheet, a deck, the folder, the kept apart lock, the two looks (grid and list),
 * download, back, next, open and about. A folder of their own, so the set's count stays as it was.
 *
 * A KIND'S SQUARE is the lane folder's own (KeptKindMark's sheet): the line on a faint ground of its own colour, laid by
 * opacity alone, so every WebKit since macOS 13 draws it the same. Decoration only: the row's words say the kind. */
import { cleanSvg } from '../avatar/glyphSet';
import { KEPT_KIND_GLYPHS, keptLineSize } from '../laneFiles/KeptKindMark';
import kept from '../laneFiles/KeptKindMark.module.css';
import type { DriveKind } from '../../lib/projectDrive';
import css from './DriveGlyph.module.css';

const RAW = import.meta.glob('../../assets/glyphs/drive/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** The folder's own drawings, cleaned, by name. */
export const DRIVE_GLYPHS: Readonly<Record<string, string>> = (() => {
  const out: Record<string, string> = {};
  for (const [path, text] of Object.entries(RAW)) out[path.slice(path.lastIndexOf('/') + 1).replace(/\.svg$/i, '')] = cleanSvg(text);
  return out;
})();

export type DriveGlyphName =
  | 'about' | 'back' | 'deck' | 'download' | 'folder' | 'grid' | 'list' | 'lock' | 'logo' | 'next' | 'open' | 'sheet';

/** A kind's drawing: the lane folder's where it has one, else the folder's own. */
function kindSvg(kind: DriveKind): string {
  if (kind === 'logo' || kind === 'sheet' || kind === 'deck') return DRIVE_GLYPHS[kind] ?? '';
  return KEPT_KIND_GLYPHS[kind] ?? '';
}

/** One of the folder's line glyphs, inline, in the colour of the words around it. */
export function DriveGlyph({ name, size = 16, className }: { name: DriveGlyphName; size?: number; className?: string }): JSX.Element {
  return (
    <span
      className={className === undefined ? css.glyph : `${css.glyph} ${className}`}
      aria-hidden="true"
      data-drive-glyph={name}
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: DRIVE_GLYPHS[name] ?? '' }}
    />
  );
}

/** A kind's mark: its line on the lane folder's square, or bare (`plate={false}`) beside a name. */
export function DriveKindMark({ kind, size = 28, plate = true, className }: {
  kind: DriveKind | 'folder' | 'sealed';
  size?: number;
  plate?: boolean;
  className?: string;
}): JSX.Element {
  const svg = kind === 'folder' ? DRIVE_GLYPHS.folder ?? '' : kind === 'sealed' ? DRIVE_GLYPHS.lock ?? '' : kindSvg(kind);
  if (!plate) {
    return (
      <span
        className={className === undefined ? css.glyph : `${css.glyph} ${className}`}
        aria-hidden="true"
        data-drive-kind={kind}
        style={{ width: size, height: size }}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    );
  }
  const line = keptLineSize(size);
  return (
    <span
      className={className === undefined ? kept.mark : `${kept.mark} ${className}`}
      aria-hidden="true"
      data-drive-kind={kind}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.26) }}
    >
      <span className={kept.line} style={{ width: line, height: line }} dangerouslySetInnerHTML={{ __html: svg }} />
    </span>
  );
}
