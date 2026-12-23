


import type { CSSProperties } from 'react';
import type { Project } from '../../types/estate';
import { useStore } from '../../store/useStore';
import { useRowReorder, type RowGrip } from './RowReorder';
import css from './ProjectReorder.module.css';

/** The rail's own flex gap, EstateRail.module.css `.list`. */
const LIST_GAP_PX = 9;

/** What the WRAPPER around one project module wears. */
export interface ProjectHold {
  /** Wrapper identity, for the DOM and the tests. */
  'data-project-hold': string;
  /** Present on the wrapper of the module in the air. */
  'data-lift'?: 'true';
  ref: (el: HTMLDivElement | null) => void;
  className?: string;
  style?: CSSProperties;
}

export interface ProjectReorder {
  /** Wrapper props for the module at `index`. */
  row: (project: Project, index: number) => ProjectHold;
  /** Press props for that module's HEADER, which is the only grip. */
  grip: (project: Project) => RowGrip;
  /** What the rail's project LIST wears: its ref, for the bounds the gap lives
   *  inside, and the gap's index as a data attribute while one is open. */
  list: {
    ref: (el: HTMLDivElement | null) => void;
    'data-drag-gap'?: number;
  };
}

/**
 * The gesture for the rail's project list.
 *
 * `projects` is the list as rendered. The search gate is what guarantees that
 * whenever a drag can arm this is the estate's full array, so an index into it
 * is an index into the estate.
 */
export function useProjectReorder(projects: Project[]): ProjectReorder {
  const query = useStore((s) => s.query);
  const moveProject = useStore((s) => s.moveProject);
  const reorder = useRowReorder({
    ids: projects.map((p) => p.id),
    gapPx: LIST_GAP_PX,
    enabled: query.trim() === '',
    /* Named one by one rather than handed the whole module, for the reason
       SeatReorder.tsx states: a CSS module is an index signature. */
    dress: { lift: css.lift, part: css.part, glide: css.glide },
    place: (id, to) => moveProject(id, to),
  });

  return {
    row: (project, index) => ({
      'data-project-hold': project.id,
      ...reorder.hold(project.id, index),
    }),
    grip: (project) => reorder.grip(project.id),
    list: reorder.list,
  };
}
