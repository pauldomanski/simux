


import type { Project } from '../types/estate';

/** One folder, as the file holds it. */
export interface RailFolder {
  id: string;
  name: string;
  /** Folded is stored per folder like the collapsed map. */
  folded: boolean;
  /** Project ids in the order he set. May name an archived project (it keeps its place); never a folder. */
  projects: string[];
}

/** What the file holds beside `projects`. */
export interface RailState {
  folders: RailFolder[];
  railOrder: string[];
}

/** The rail with nothing in it but the projects' own order: today's rail. */
export const NO_FOLDERS: RailState = Object.freeze({ folders: [], railOrder: [] }) as RailState;

type ProjectRef = Pick<Project, 'id' | 'archived'>;

const FOLDER_NAME_MAX = 40;

/** A folder's name as it is kept: trimmed and at most 40 characters. */
export function folderNameOf(name: string): string {
  return name.trim().slice(0, FOLDER_NAME_MAX);
}

export const projectKey = (id: string): string => `p:${id}`;
export const folderKey = (id: string): string => `f:${id}`;

/** A fresh folder id that no folder holds yet. */
export function newFolderId(folders: readonly RailFolder[], seed = Date.now()): string {
  const used = new Set(folders.map((f) => f.id));
  let n = seed;
  let id = `fo${n.toString(36)}`;
  while (used.has(id)) {
    n += 1;
    id = `fo${n.toString(36)}`;
  }
  return id;
}

/**
 * Read the two keys out of a parsed estate file. A mangled value costs that folder or that entry and never the read:
 * a folder that is not an object with a usable id is skipped, a project id that is not a string is skipped, a second
 * folder with a taken id is skipped. The result is NOT reconciled against the projects; {@link reconcileRail} does that
 * once the projects are known.
 */
export function readRailKeys(rawFolders: unknown, rawOrder: unknown): RailState {
  const folders: RailFolder[] = [];
  const seen = new Set<string>();
  if (Array.isArray(rawFolders)) {
    for (const item of rawFolders) {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
      const f = item as Record<string, unknown>;
      if (typeof f.id !== 'string' || f.id === '' || seen.has(f.id)) continue;
      const name = typeof f.name === 'string' ? folderNameOf(f.name) : '';
      seen.add(f.id);
      folders.push({
        id: f.id,
        name: name === '' ? 'Folder' : name,
        folded: f.folded === true,
        projects: Array.isArray(f.projects) ? f.projects.filter((p): p is string => typeof p === 'string') : [],
      });
    }
  }
  const railOrder = Array.isArray(rawOrder) ? rawOrder.filter((k): k is string => typeof k === 'string') : [];
  return { folders, railOrder };
}

/**
 * THE RULE THAT KEEPS NOTHING LOST. Returns the keys cleaned against the projects as they are now.
 *
 * - A project named twice keeps its first place (the folders' lists first, in folder order, then the top level).
 * - An id that names no project is skipped; so is a key that is neither "p:" nor "f:", and a folder key naming no folder.
 * - A live project found nowhere goes to the end of the top level, after any folder the order forgot.
 * - An archived project stays in its folder's list (its place, for Unarchive) and leaves the top level.
 * - With no folder left, `railOrder` is empty and the `projects` array is the whole order, as today.
 *
 * The same object comes back when nothing needed cleaning, so a store write that changes nothing writes nothing.
 *
 * `complete` keeps the whole top level even with no folder, for a change that has just moved a project on a rail with no
 * folder: {@link projectsInRailOrder} lays it into the array, and the next plain reconcile then empties `railOrder`.
 */
export function reconcileRail(projects: readonly ProjectRef[], state: RailState, complete = false): RailState {
  const known = new Map(projects.map((p) => [p.id, p] as const));
  const placed = new Set<string>();

  const folders = state.folders.map((f) => {
    const kept: string[] = [];
    for (const id of f.projects) {
      if (!known.has(id) || placed.has(id)) continue;
      placed.add(id);
      kept.push(id);
    }
    const same = kept.length === f.projects.length && kept.every((id, i) => f.projects[i] === id);
    return same ? f : { ...f, projects: kept };
  });
  const folderIds = new Set(folders.map((f) => f.id));

  if (folders.length === 0 && !complete) {
    return state.folders.length === 0 && state.railOrder.length === 0 ? state : NO_FOLDERS;
  }

  const order: string[] = [];
  const keyed = new Set<string>();
  for (const key of state.railOrder) {
    if (keyed.has(key)) continue;
    if (key.startsWith('f:')) {
      if (!folderIds.has(key.slice(2))) continue;
    } else if (key.startsWith('p:')) {
      const id = key.slice(2);
      const p = known.get(id);
      // Placed already means it sits in a folder: named once only. Archived leaves the top level.
      if (!p || p.archived || placed.has(id)) continue;
      placed.add(id);
    } else {
      continue;
    }
    keyed.add(key);
    order.push(key);
  }
  for (const f of folders) {
    const key = folderKey(f.id);
    if (!keyed.has(key)) {
      keyed.add(key);
      order.push(key);
    }
  }
  for (const p of projects) {
    if (p.archived || placed.has(p.id)) continue;
    placed.add(p.id);
    order.push(projectKey(p.id));
  }

  const foldersSame = folders.every((f, i) => f === state.folders[i]) && folders.length === state.folders.length;
  const orderSame = order.length === state.railOrder.length && order.every((k, i) => state.railOrder[i] === k);
  return foldersSame && orderSame ? state : { folders, railOrder: order };
}

/** One entry of the top level as the rail draws it. */
export type RailEntry =
  | { kind: 'project'; key: string; projectId: string }
  | { kind: 'folder'; key: string; folder: RailFolder; projectIds: string[] };

/**
 * The top level in reading order, live projects only. With no folders it is the `projects` array's own order.
 * A folder's `projectIds` are its LIVE projects in his order.
 */
export function railEntries(projects: readonly ProjectRef[], state: RailState): RailEntry[] {
  return entriesOfClean(projects, reconcileRail(projects, state));
}

/** {@link railEntries} for a state that is already reconciled (complete or not). */
function entriesOfClean(projects: readonly ProjectRef[], clean: RailState): RailEntry[] {
  const live = new Set(projects.filter((p) => !p.archived).map((p) => p.id));
  if (clean.folders.length === 0 && clean.railOrder.length === 0) {
    return projects.filter((p) => !p.archived).map((p) => ({ kind: 'project', key: projectKey(p.id), projectId: p.id }));
  }
  const byId = new Map(clean.folders.map((f) => [f.id, f] as const));
  const out: RailEntry[] = [];
  for (const key of clean.railOrder) {
    if (key.startsWith('f:')) {
      const folder = byId.get(key.slice(2));
      if (folder) out.push({ kind: 'folder', key, folder, projectIds: folder.projects.filter((id) => live.has(id)) });
    } else {
      out.push({ kind: 'project', key, projectId: key.slice(2) });
    }
  }
  return out;
}

/** Every live project id in the rail's reading order: the top level, a folder's projects at the folder's place. */
export function flatOrder(projects: readonly ProjectRef[], state: RailState): string[] {
  return entriesOfClean(projects, state).flatMap((e) => (e.kind === 'project' ? [e.projectId] : e.projectIds));
}

/**
 * Lay the live projects of `projects` back into that array in the rail's reading order (`clean` is a state already run
 * through {@link reconcileRail}, `complete` when it has no folder), keeping every archived project at exactly the array
 * slot it holds (the rule `moveProject` has always kept). The same array comes back when it is already in that order.
 */
export function projectsInRailOrder<T extends ProjectRef>(projects: readonly T[], clean: RailState): readonly T[] {
  const byId = new Map(projects.map((p) => [p.id, p] as const));
  const wanted = flatOrder(projects, clean).map((id) => byId.get(id)!).filter(Boolean);
  const out = [...projects];
  let next = 0;
  for (let i = 0; i < out.length; i += 1) {
    if (!out[i].archived) {
      out[i] = wanted[next];
      next += 1;
    }
  }
  return out.every((p, i) => p === projects[i]) ? projects : out;
}

/** Do two states hold the same folders and the same order? (By content, so a step that changed nothing writes nothing.) */
export function sameRail(a: RailState, b: RailState): boolean {
  return a.railOrder.length === b.railOrder.length && a.railOrder.every((k, i) => b.railOrder[i] === k)
    && a.folders.length === b.folders.length
    && a.folders.every((f, i) => {
      const g = b.folders[i];
      return f === g || (f.id === g.id && f.name === g.name && f.folded === g.folded
        && f.projects.length === g.projects.length && f.projects.every((id, j) => g.projects[j] === id));
    });
}

/* ---------- every change, as a function from the clean state to the next ---------- */

/** The complete top level of a clean state, folders or none (railOrder is empty with no folders, so it is rebuilt). */
function topKeys(projects: readonly ProjectRef[], state: RailState): string[] {
  return state.folders.length > 0
    ? [...state.railOrder]
    : projects.filter((p) => !p.archived).map((p) => projectKey(p.id));
}

/** Where a project sits now: a folder id, or null for the top level. */
export function folderOf(state: RailState, projectId: string): string | null {
  for (const f of state.folders) if (f.projects.includes(projectId)) return f.id;
  return null;
}

/** Take a project out of wherever it stands (the top level or a folder's list), changing nothing else. */
function lift(state: RailState, order: string[], projectId: string): { folders: RailFolder[]; order: string[] } {
  return {
    folders: state.folders.map((f) => (f.projects.includes(projectId)
      ? { ...f, projects: f.projects.filter((id) => id !== projectId) } : f)),
    order: order.filter((k) => k !== projectKey(projectId)),
  };
}

function insertBefore(list: string[], item: string, before: string | null): string[] {
  const at = before === null ? -1 : list.indexOf(before);
  return at < 0 ? [...list, item] : [...list.slice(0, at), item, ...list.slice(at)];
}

/** Where a drop puts a thing. `before` is the key of the entry it lands in front of (a project id inside a folder, a
 *  "p:" or "f:" key at the top level); null is the end of that container. */
export type RailDest = { into: string; before: string | null } | { top: true; before: string | null };

/**
 * Move one project to a place: the end of a folder, a place inside a folder, or a place on the top level. A project
 * never lands on itself; a destination that names a folder that does not exist falls back to the top level's end.
 */
export function placeProject(projects: readonly ProjectRef[], state: RailState, projectId: string, dest: RailDest): RailState {
  const p = projects.find((x) => x.id === projectId);
  if (!p || p.archived) return state;
  // In front of itself is where it already stands.
  if ('into' in dest ? dest.before === projectId : dest.before === projectKey(projectId)) return state;
  const order = topKeys(projects, state);
  const rest = lift(state, order, projectId);
  if ('into' in dest) {
    if (!rest.folders.some((f) => f.id === dest.into)) {
      return reconcileRail(projects, { folders: rest.folders, railOrder: insertBefore(rest.order, projectKey(projectId), null) }, true);
    }
    const folders = rest.folders.map((f) => (f.id === dest.into
      ? { ...f, projects: insertBefore(f.projects, projectId, dest.before) } : f));
    return reconcileRail(projects, { folders, railOrder: rest.order }, true);
  }
  return reconcileRail(projects, {
    folders: rest.folders,
    railOrder: insertBefore(rest.order, projectKey(projectId), dest.before),
  }, true);
}

/** Move a folder among the top level entries only. */
export function placeFolder(projects: readonly ProjectRef[], state: RailState, folderId: string, before: string | null): RailState {
  if (!state.folders.some((f) => f.id === folderId)) return state;
  const key = folderKey(folderId);
  if (before === key) return state;
  const order = topKeys(projects, state).filter((k) => k !== key);
  return reconcileRail(projects, { folders: state.folders, railOrder: insertBefore(order, key, before) }, true);
}

/** A new folder at the end of the top level, empty or already holding one project. */
export function addFolder(projects: readonly ProjectRef[], state: RailState, folder: RailFolder, withProject?: string): RailState {
  const order = topKeys(projects, state);
  let base = { folders: [...state.folders], order };
  if (withProject !== undefined) {
    const lifted = lift(state, order, withProject);
    base = { folders: [...lifted.folders], order: lifted.order };
  }
  const made: RailFolder = { ...folder, projects: withProject === undefined ? [] : [withProject] };
  return reconcileRail(projects, {
    folders: [...base.folders, made],
    railOrder: [...base.order, folderKey(folder.id)],
  }, true);
}

/** Put a project back on the top level right after the folder it came out of. */
export function takeOut(projects: readonly ProjectRef[], state: RailState, projectId: string): RailState {
  const from = folderOf(state, projectId);
  if (from === null) return state;
  const order = topKeys(projects, state);
  const rest = lift(state, order, projectId);
  const at = rest.order.indexOf(folderKey(from));
  const next = at < 0
    ? [...rest.order, projectKey(projectId)]
    : [...rest.order.slice(0, at + 1), projectKey(projectId), ...rest.order.slice(at + 1)];
  return reconcileRail(projects, { folders: rest.folders, railOrder: next }, true);
}

export function renameFolder(state: RailState, folderId: string, name: string): RailState {
  const next = folderNameOf(name);
  const f = state.folders.find((x) => x.id === folderId);
  if (!f || next === '' || next === f.name) return state;
  return { ...state, folders: state.folders.map((x) => (x.id === folderId ? { ...x, name: next } : x)) };
}

export function setFolded(state: RailState, folderId: string, folded: boolean): RailState {
  const f = state.folders.find((x) => x.id === folderId);
  if (!f || f.folded === folded) return state;
  return { ...state, folders: state.folders.map((x) => (x.id === folderId ? { ...x, folded } : x)) };
}

/**
 * Delete a folder. Its live projects go back on the top level AT THE FOLDER'S PLACE, in their order. An archived project
 * the folder remembered has no top level place and rejoins the flow at the end when it is unarchived, as before.
 */
export function deleteFolder(projects: readonly ProjectRef[], state: RailState, folderId: string): RailState {
  const f = state.folders.find((x) => x.id === folderId);
  if (!f) return state;
  const live = new Set(projects.filter((p) => !p.archived).map((p) => p.id));
  const key = folderKey(folderId);
  const order = topKeys(projects, state);
  const at = order.indexOf(key);
  const back = f.projects.filter((id) => live.has(id)).map(projectKey);
  const next = at < 0 ? [...order, ...back] : [...order.slice(0, at), ...back, ...order.slice(at + 1)];
  return reconcileRail(projects, { folders: state.folders.filter((x) => x.id !== folderId), railOrder: next }, true);
}

/* ---------- the words ---------- */

/** "3 projects" / "1 project". */
export function projectsWord(n: number): string {
  return n === 1 ? '1 project' : `${n} projects`;
}

/** What a folded folder speaks: "PR clients, 3 projects, something inside has something for you". */
export function folderSaid(name: string, count: number, markSaid: string | null): string {
  return markSaid === null ? `${name}, ${projectsWord(count)}` : `${name}, ${projectsWord(count)}, something inside ${markSaid}`;
}

/** The one quiet line after a delete. */
export function folderGoneSaid(name: string, projectNames: readonly string[]): string {
  if (projectNames.length === 0) return `${name} is gone. It was empty.`;
  if (projectNames.length === 1) return `${name} is gone. ${projectNames[0]} is back on the list, untouched.`;
  return `${name} is gone. Its ${projectNames.length} projects are back on the list, untouched.`;
}
