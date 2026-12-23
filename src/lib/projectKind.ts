


import { useLaneNames } from './laneNames';
import type { Project } from '../types/estate';

export type ProjectKind = 'own' | 'client';

export function projectKind(project: Project, seed: Readonly<Record<string, ProjectKind>>): ProjectKind {
  if (project.kind === 'own' || project.kind === 'client') return project.kind;
  const seeded = Object.prototype.hasOwnProperty.call(seed, project.id) ? seed[project.id] : undefined;
  return seeded === 'own' || seeded === 'client' ? seeded : 'client';
}

/** The same answer for a component, the seed read from the held table, so a table that arrives later redraws with no
 *  remount. */
export function useProjectKind(project: Project): ProjectKind {
  return projectKind(project, useLaneNames().projectKinds());
}

/** THE WORDS OF THE CHOICE in Add project and Edit project, the lane's (RULED.md item 5): the label and the two
 *  options, in the order they are drawn. */
export const PROJECT_KIND_LABEL = "Yours or a client's";
export const PROJECT_KIND_CHOICES: readonly { kind: ProjectKind; text: string }[] = Object.freeze([
  { kind: 'own' as const, text: 'Yours' },
  { kind: 'client' as const, text: "A client's" },
]);
