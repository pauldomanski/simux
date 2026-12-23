

import SetGlyph from '../../avatar/SetGlyph';
import Plate from '../../avatar/Plate';
import { BROWSER_GENERAL_NAME } from '../../../lib/browserWords';
import { useStore } from '../../../store/useStore';
import css from './ProjectMarker.module.css';

/** The tile's size in the sheet's head, in points: the size of the sheet's other marks. */
export const BROWSER_MARKER_TILE = 16;

/** The name of a project for a person to read: its own name, else its id (a project the store no longer holds), and
 *  "General" for none. */
export function useProjectName(project: string | null): string {
  return useStore((s) => (project === null ? BROWSER_GENERAL_NAME : s.projects.find((p) => p.id === project)?.name ?? project));
}

/** A project's tile, or General's, at a size in points. */
export function ProjectTile({ project, size = BROWSER_MARKER_TILE }: { project: string | null; size?: number }): JSX.Element {
  return project === null ? (
    <span className={css.general} style={{ width: size, height: size }} data-browser-tile="general">
      <SetGlyph name="ctl-browser" size={size - 4} />
    </span>
  ) : (
    <span className={css.tile} data-browser-tile="project">
      <Plate kind="project" id={project} size={size} />
    </span>
  );
}

export default function ProjectMarker({ project }: { project: string | null }): JSX.Element {
  const name = useProjectName(project);
  return (
    <span className={css.marker} data-browser-marker={project ?? 'general'}>
      <ProjectTile project={project} />
      <span className={css.name} data-browser-marker-name="">{name}</span>
    </span>
  );
}
