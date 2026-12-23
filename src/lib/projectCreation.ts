/* The one project creation seam.
 *
 * The project record is the last act. Folder ownership is checked before the
 * native preparation and again against the live estate after it. The commit
 * callback runs only after the native side returns its closed ready receipt.
 */

import { invoke, isTauri } from '@tauri-apps/api/core';
import { homeDir } from '@tauri-apps/api/path';
import type { Project } from '../types/estate';
import { normalizedProjectName, projectConflict, projectIdFor } from './mapping';
import { ESTATE_BUILD } from './edition';



export const PROJECT_FOLDERS_ROOT = ESTATE_BUILD ? '~/Documents/DovetailAI/clients' : '~/Documents/Projects';

export interface ProjectRepoReceipt {
  kind: 'ready';
  path: string;
  folder: 'created' | 'existing';
  /** `untouched`: an existing folder with contents, left as it was (2026-09-07). */
  repository: 'initialized' | 'existing' | 'untouched';
}

interface ProjectFolderOwner {
  name: string;
  path: string;
}

type NativeProjectRepoOutcome =
  | ProjectRepoReceipt
  | { kind: 'folderTaken'; owner: string }
  | { kind: 'folderRefused' }
  | { kind: 'repositoryRefused' };

export type ProjectCreateOutcome =
  | { kind: 'created'; receipt: ProjectRepoReceipt | { kind: 'preview' } }
  | { kind: 'abandoned' }
  | { kind: 'nameRefused'; reason: string }
  | { kind: 'folderTaken'; owner: string }
  | { kind: 'folderRefused' }
  | { kind: 'repositoryRefused' };

export interface ProjectCreateDeps {
  currentProjects: () => Project[];
  commit: (project: Project) => boolean;
}

function normalizedFolder(path: string, home = ''): string | null {
  let value = path.trim();
  if (!value) return null;
  if (value === '~' || value.startsWith('~/')) {
    if (home) value = home.replace(/\/+$/, '') + value.slice(1);
  }
  const rooted = value.startsWith('/') || value === '~' || value.startsWith('~/');
  if (!rooted) return null;
  const prefix = value.startsWith('/') ? '/' : '~/';
  const body = value.startsWith('/') ? value.slice(1) : value.replace(/^~\/?/, '');
  const parts: string[] = [];
  for (const part of body.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) return null;
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  if (prefix === '/') return `/${parts.join('/')}`;
  return parts.length ? `~/${parts.join('/')}` : '~';
}

/** The project that already owns this folder under app-visible spelling. */
export function projectFolderOwner(
  projects: readonly Project[],
  path: string,
  home = '',
): Project | null {
  const target = normalizedFolder(path, home);
  if (!target) return null;
  return projects.find((project) => normalizedFolder(project.path, home) === target) ?? null;
}

/** The only sentences a project preparation refusal may put on screen. */
export function projectCreateWords(outcome: ProjectCreateOutcome): string | null {
  switch (outcome.kind) {
    case 'folderTaken': return `This folder already belongs to ${outcome.owner}.`;
    case 'folderRefused': return 'SIMUX could not create this project folder.';
    case 'repositoryRefused': return 'SIMUX could not initialize this project repository.';
    case 'nameRefused': return outcome.reason;
    case 'abandoned': return null;
    case 'created': return null;
  }
}

function ownerInput(projects: readonly Project[], home: string): ProjectFolderOwner[] {
  return projects.flatMap((project) => {
    const path = normalizedFolder(project.path, home);
    return path ? [{ name: project.name, path }] : [];
  });
}

function sameProjectList(a: readonly Project[], b: readonly Project[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((project, index) => (
    project.id === b[index]?.id && project.name === b[index]?.name && project.path === b[index]?.path
  ));
}

async function nativePrepare(
  project: Project,
  projects: readonly Project[],
  home: string,
): Promise<NativeProjectRepoOutcome> {
  const path = normalizedFolder(project.path, home);
  if (!path || !path.startsWith('/')) return { kind: 'folderRefused' };
  try {
    const outcome = await invoke<NativeProjectRepoOutcome>('prepare_project_repo', {
      path,
      branch: project.branch.trim() || 'main',
      owners: ownerInput(projects, home),
    });
    switch (outcome?.kind) {
      case 'ready':
      case 'folderTaken':
      case 'folderRefused':
      case 'repositoryRefused':
        return outcome;
      default:
        return { kind: 'folderRefused' };
    }
  } catch {
    return { kind: 'folderRefused' };
  }
}

/** Prepare the folder and repository, then perform the one project commit. */
export async function createProject(
  project: Project,
  deps: ProjectCreateDeps,
): Promise<ProjectCreateOutcome> {
  const firstProjects = deps.currentProjects();
  const firstNameRefusal = projectConflict(firstProjects, project.name);
  if (firstNameRefusal) return { kind: 'nameRefused', reason: firstNameRefusal };
  const firstOwner = projectFolderOwner(firstProjects, project.path);
  if (firstOwner) return { kind: 'folderTaken', owner: firstOwner.name };

  if (!isTauri()) {
    return deps.commit(project)
      ? { kind: 'created', receipt: { kind: 'preview' } }
      : { kind: 'abandoned' };
  }

  let home: string;
  try {
    home = (await homeDir()).replace(/\/+$/, '');
  } catch {
    return { kind: 'folderRefused' };
  }

  const nativeOwner = projectFolderOwner(firstProjects, project.path, home);
  if (nativeOwner) return { kind: 'folderTaken', owner: nativeOwner.name };
  let checkedProjects = firstProjects;
  let prepared = await nativePrepare(project, checkedProjects, home);
  if (prepared.kind !== 'ready') return prepared;

  for (;;) {
    const liveProjects = deps.currentProjects();
    const liveNameRefusal = projectConflict(liveProjects, project.name);
    if (liveNameRefusal) return { kind: 'nameRefused', reason: liveNameRefusal };
    const liveOwner = projectFolderOwner(liveProjects, project.path, home);
    if (liveOwner) return { kind: 'folderTaken', owner: liveOwner.name };
    if (sameProjectList(checkedProjects, liveProjects)) break;
    checkedProjects = liveProjects;
    prepared = await nativePrepare(project, checkedProjects, home);
    if (prepared.kind !== 'ready') return prepared;
  }

  return deps.commit(project)
    ? { kind: 'created', receipt: prepared }
    : { kind: 'abandoned' };
}




/** A folder the machine made ready: its absolute path and the branch the
 *  project records. */
export interface MachineFolderReady {
  kind: 'ready';
  path: string;
  branch: string;
}

export type MachineProjectOutcome<F> =
  | { kind: 'created'; project: Project }
  | { kind: 'abandoned' }
  | { kind: 'nameRefused'; project: Project }
  | { kind: 'folderTaken'; owner: string }
  | F;

export interface MachineProjectDeps<F> {
  currentProjects: () => readonly Project[];
  /** Make the folder ready on its machine, or say why not. */
  prepare: () => Promise<MachineFolderReady | F>;
  commit: (project: Project) => boolean;
}

/** The folder a project's agents work in on its machine. */
function machineFolder(project: Project): string {
  return project.hostPath?.trim() || project.path;
}

/** The project that already owns this folder ON THIS MACHINE. The same path on
 *  two machines is two folders; a blank host is the estate's own server. */
export function projectFolderOwnerOn(
  projects: readonly Project[],
  host: string,
  path: string,
): Project | null {
  const target = normalizedFolder(path);
  if (!target) return null;
  const machine = host.trim();
  return projects.find((project) => (
    (project.host ?? '').trim() === machine && normalizedFolder(machineFolder(project)) === target
  )) ?? null;
}

/** The project whose name or id this name repeats, the way `projectConflict`
 *  decides it. */
export function projectNamedLike(projects: readonly Project[], name: string): Project | null {
  const id = projectIdFor(name);
  const wanted = normalizedProjectName(name);
  if (!wanted) return null;
  return projects.find((project) => (
    (id && project.id === id) || normalizedProjectName(project.name) === wanted
  )) ?? null;
}

/** Check, prepare on the machine, check again, then commit. */
export async function createMachineProject<F extends { kind: string }>(
  draft: Project,
  deps: MachineProjectDeps<F>,
): Promise<MachineProjectOutcome<F>> {
  const host = draft.host ?? '';
  const refused = (projects: readonly Project[], project: Project): MachineProjectOutcome<F> | null => {
    const named = projectNamedLike(projects, project.name);
    if (named || !projectIdFor(project.name)) return { kind: 'nameRefused', project: named ?? project };
    const owner = projectFolderOwnerOn(projects, host, machineFolder(project));
    return owner ? { kind: 'folderTaken', owner: owner.name } : null;
  };
  const first = refused(deps.currentProjects(), draft);
  if (first) return first;
  const prepared = await deps.prepare();
  if (prepared.kind !== 'ready') return prepared as F;
  const ready = prepared as MachineFolderReady;
  const project: Project = { ...draft, path: ready.path, branch: ready.branch };
  const live = refused(deps.currentProjects(), project);
  if (live) return live;
  return deps.commit(project) ? { kind: 'created', project } : { kind: 'abandoned' };
}
