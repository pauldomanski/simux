/* THE ROSTER KEY: one string for everything the rail's inbox readings take from the project list.
 *
 * `setStatus` and a handful of other writes make a new `projects` array although no roster fact moved. The inbox
 * derivations (railNotes, the Needs you list, the Answers pane's names) read only which projects and seats exist,
 * their ids, workspaces, names, host, archived flags and the seat's origin kind, never a seat's status. They select
 * this string instead of the array, so a status flip wakes none of them. The array itself is then read off the
 * store inside a memo that depends on the key, so a real roster change still rebuilds every result.
 */

import { useMemo } from 'react';
import { useStore } from '../store/useStore';
import type { Project } from '../types/estate';

const SEP = '\u0001';
const SEAT = '\u0002';
const KEYS = new WeakMap<readonly Project[], string>();

/** Every roster fact the inbox readings use, joined. Cached per array identity, so many subscribers cost one pass. */
export function rosterKey(projects: readonly Project[]): string {
  const held = KEYS.get(projects);
  if (held !== undefined) return held;
  const key = projects.map((p) => [
    p.id, p.host ?? '', p.name ?? '', p.archived === true ? 'a' : '',
    ...p.agents.map((a) => [a.id, a.workspace, a.name ?? '', a.archived === true ? 'a' : '', a.origin?.kind ?? ''].join(SEAT)),
  ].join(SEP)).join('\n');
  KEYS.set(projects, key);
  return key;
}

/** The project list, handed back with the same identity until a roster fact changes. */
export function useRosterProjects(): readonly Project[] {
  const key = useStore((s) => rosterKey(s.projects));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => useStore.getState().projects, [key]);
}

const NAMES = new WeakMap<readonly Project[], string>();

/** Every seat's workspace and display name, joined: all that the lane chat's name callback and its watch words read. */
export function laneNamesKey(projects: readonly Project[]): string {
  const held = NAMES.get(projects);
  if (held !== undefined) return held;
  const key = projects.map((p) => p.agents.map((a) => `${a.workspace}${SEAT}${a.name}`).join(SEP)).join('\n');
  NAMES.set(projects, key);
  return key;
}
