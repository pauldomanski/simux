

import { memo } from 'react';
import { DRIVE_WORDS } from '../../lib/projectDrive';
import { openProjectFolder } from '../../lib/projectFolder';
import { useStore } from '../../store/useStore';
import { useTip } from '../../lib/tips';
import { DriveGlyph } from './DriveGlyph';
import css from './DriveKey.module.css';

export const DriveKey = memo(function DriveKey({ projectId, projectName, shown }: {
  projectId: string;
  projectName: string;
  /** Standing at rest: the head of the project he is in. */
  shown: boolean;
}): JSX.Element | null {
  const tip = useTip();
  const has = useStore((s) => s.projects.some((p) => p.id === projectId && p.agents.length > 0));
  if (!has) return null;
  const said = DRIVE_WORDS.key(projectName);
  return (
    <button
      type="button"
      className={shown ? `${css.key} ${css.shown}` : css.key}
      data-project-drive-key={projectId}
      aria-label={said}
      data-tip={tip(said)}
      onClick={(e) => {
        e.stopPropagation();
        const project = useStore.getState().projects.find((p) => p.id === projectId);
        if (project !== undefined) openProjectFolder(project, { from: null });
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <DriveGlyph name="folder" size={15} />
    </button>
  );
});
