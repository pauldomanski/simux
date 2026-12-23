


import type { DragEvent, ReactNode } from 'react';
import { cssImageUrl } from '../../lib/images';
import { DROP_KEY_ATTR } from '../../lib/nativeDrop';
import { isPreset } from '../avatar/glyphs';
import { liveChoice, projectMark, projectPicture } from '../avatar/glyphSet';
import Plate from '../avatar/Plate';
import { useStore } from '../../store/useStore';
import ov from './overlay.module.css';
import css from './GlyphTile.module.css';

/** Join class names, dropping the empty conditional branches. */
function cn(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/** The page's tile is 112px square. One number, so four dialogs cannot drift. */
export const TILE_SIZE = 112;

export interface GlyphTileProps {
  /** What this surface wears now, in the images map's own terms: '' for
   *  nothing, `preset:<token>`, a file path, or a data URL. */
  value: string;
  /** What an empty tile shows instead: two dots on a nameless draft, the first
   *  letters of whatever has been typed once there are any. */
  initials: string;
  /** The hint under the tile, one line per entry. The page's own words:
   *  CLICK TO PICK / OR DROP AN IMAGE, DROP THE LOGO / 1:1, CLICK TO CHANGE. */
  hint: string[];
  /** The tile's accessible name. The page titles all four differently. */
  label: string;
  /** Where a file dropped on this tile is staged. See `persist.saveImageBytes`. */
  stage: string;
  /** A native drag is over one of this dialog's intake surfaces. */
  over: boolean;
  /** Which fallback the plate draws for a project rather than a seat. */
  kind?: 'agent' | 'project';
  /** The project this tile edits, when it edits one that exists (Edit project). With nothing new chosen, the tile then
   *  draws the project's own mark, as the left side does. Absent: a new project, whose empty tile shows its initials. */
  projectId?: string;
  /** Open the picker. */
  onOpen: () => void;
  /** A browser-harness drop landed on the tile. */
  onDrop: (e: DragEvent<HTMLElement>) => void;
  /** Said under the tile instead of the hint when a file was refused. */
  notice?: ReactNode;
}

export function GlyphTile(props: GlyphTileProps) {
  const { initials, hint, label, stage, over, kind, projectId, onOpen, onDrop, notice } = props;
  /* AN OLD CHOSEN GLYPH IS NO CHOICE (14 Oct 2026, avatar/glyphSet.liveChoice): the tile draws what it draws for
   * nothing chosen, and never an old mark. */
  const value = liveChoice(props.value) ?? '';
  /* THE TILE DRAWS THE MARK THE LEFT SIDE DRAWS (the core's ruling 4 on the one glyph change, 14 Oct 2026: Edit
   * project's tile showed an initial while the left side showed the project's mark). With nothing new chosen, a project
   * that exists draws its own mark here (avatar/glyphSet.projectPicture, then projectMark: the rail head's ladder after his picture; the client's built in picture since 16 Oct 2026), on the
   * plate that draws every other surface's mark; with no mark of its own it keeps the letter. His picture, when he has
   * one, is the value and is drawn as before. */
  const projectName = useStore((s) => (projectId ? s.projects.find((p) => p.id === projectId)?.name : undefined));
  const ownMark = !value && kind === 'project' && projectId
    ? projectPicture(projectId, projectName) !== null || projectMark(projectId, projectName) !== null
    : false;
  /* A PRESET IS NOT AN IMAGE, so it is never handed to a background. It is
   * drawn by the plate, which is the same renderer the rail's rows use: one
   * drawing path, so the tile and the row it becomes cannot look like two
   * different alphabets. */
  const preset = isPreset(value);
  const picture = Boolean(value) && !preset;

  return (
    <div className={css.column}>
      <button
        type="button"
        className={cn(ov.tile, css.tile, (value || ownMark) && ov.tileSet, over && ov.tileOver)}
        // How a native Finder drop finds this tile. See lib/nativeDrop.ts.
        {...{ [DROP_KEY_ATTR]: stage }}
        // Longhand only. See the warning in GlyphTile.module.css. `cssImageUrl`
        // is what makes a stored FILE PATH loadable in the WebView.
        style={picture ? { backgroundImage: cssImageUrl(value) } : undefined}
        aria-label={label}
        onClick={onOpen}
        onDragOver={(e) => e.preventDefault()}
        onDrop={onDrop}
      >
        {preset ? (
          <Plate kind={kind ?? 'agent'} id="" size={TILE_SIZE} preset={value} />
        ) : picture ? null : ownMark && projectId ? (
          /* An empty preset, so the plate reads the draft (nothing chosen) and never the stored value behind it. */
          <Plate kind="project" id={projectId} size={TILE_SIZE} preset="" />
        ) : (
          <span className={css.initials}>{initials}</span>
        )}
      </button>
      {notice ?? hint.filter((line) => line === '1:1').map((line) => (
        <span key={line} className={`mono ${css.hint}`}>{line}</span>
      ))}
    </div>
  );
}
