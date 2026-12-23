

import { useCallback } from 'react';
import { useStore } from '../store/useStore';
import { hostKey } from './presence';
import { useLaneNames, type LaneNamer } from './laneNames';
import type { Agent, Project } from '../types/estate';

/** One space, any case, for comparing two names. */
function fold(name: string): string {
  return name.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** An address as plain words, for a lane nobody has named: dashes and underscores read as spaces, a capital first. */
export function plainLaneWords(address: string): string {
  const words = address.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return words === '' ? address : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** The seat at this address and its project, when exactly one seat stands there (lib/laneMap `seatForAddress`'s rule). */
function seatAt(projects: readonly Project[], lane: string, host: string): { seat: Agent; project: Project } | null {
  let found: { seat: Agent; project: Project } | null = null;
  for (const project of projects) {
    if (hostKey(project) !== host) continue;
    for (const seat of project.agents) {
      if (seat.workspace !== lane) continue;
      if (found !== null) return null;
      found = { seat, project };
    }
  }
  return found;
}

/** Does another seat anywhere carry this name? */
function nameShared(projects: readonly Project[], name: string, own: Agent): boolean {
  const key = fold(name);
  return projects.some((project) => project.agents.some((seat) => seat !== own && fold(seat.name) === key));
}

/** The lane's name, alone: the table's, else the rail's, else the address as plain words. */
export function laneNameFor(namer: LaneNamer, projects: readonly Project[], lane: string, host: string): string {
  const locked = namer.locked(lane, host);
  if (locked !== null) return locked.name;
  const at = seatAt(projects, lane, host);
  const name = at?.seat.name.trim() ?? '';
  return name !== '' ? name : plainLaneWords(lane);
}

/** The lane's name with its project beside it when the name alone would not say which lane: "Lead, SIMUX". */
export function laneWordsFor(namer: LaneNamer, projects: readonly Project[], lane: string, host: string): string {
  if (namer.locked(lane, host) !== null) return namer.words(lane, lane, host);
  const at = seatAt(projects, lane, host);
  const name = at?.seat.name.trim() ?? '';
  if (at === null || name === '') return plainLaneWords(lane);
  const project = at.project.name.trim();
  return project !== '' && fold(project) !== fold(name) && nameShared(projects, name, at.seat) ? `${name}, ${project}` : name;
}



export function laneWithProjectFor(namer: LaneNamer, projects: readonly Project[], lane: string, host: string): string {
  const name = laneNameFor(namer, projects, lane, host);
  const project = seatAt(projects, lane, host)?.project.name.trim() ?? '';
  if (project === '' || fold(name) === fold(project) || fold(name).startsWith(`${fold(project)} `)) return name;
  return `${project} ${name}`;
}

/** Both, for a component, kept current with the table and the estate. */
export function useLaneWords(): {
  words: (lane: string, host: string) => string;
  name: (lane: string, host: string) => string;
  withProject: (lane: string, host: string) => string;
} {
  const namer = useLaneNames();
  const projects = useStore((s) => s.projects);
  const words = useCallback((lane: string, host: string) => laneWordsFor(namer, projects, lane, host), [namer, projects]);
  const name = useCallback((lane: string, host: string) => laneNameFor(namer, projects, lane, host), [namer, projects]);
  const withProject = useCallback((lane: string, host: string) => laneWithProjectFor(namer, projects, lane, host), [namer, projects]);
  return { words, name, withProject };
}
