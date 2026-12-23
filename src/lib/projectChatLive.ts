

import { useEffect } from 'react';
import { useStore } from '../store/useStore';
import type { Project } from '../types/estate';
import { isAssistantSeat } from './assistantSeat';
import type { LaneMapFeed } from './laneMap';
import { laneNameTable, leadLanesOf, useLaneNamesChange, type LaneNameTable } from './laneNames';
import { projectLead } from './projectList';
import { projectPrefixes } from './projectPrefix';
import { projectChatOf, registerProjectChat, unregisterProjectChat } from './projectChatPlace';

/** The agent id that leads this project's chat, or null when the project has none (archived, or no live agent).
 *  A project with a live agent always has one, chosen in this order:
 *   1. the estate's NAMED Lead (16 Nov 2026, ask cebe9d, "the Dovetail Co project chat opened Finance"): the live, non
 *      archived, non Assistant agent whose lane is one lane-names.json `leads` maps to this project's id (or a former address
 *      of it). A lane that sits inside another project (sales inside dovetail) leads only its own, so never answers here;
 *   2. what lib/projectList `projectLead` finds (`<prefix>-lead`, a lane ending -lead, an agent shown as "Lead");
 *   3. the first live agent whose shown name begins with the word Lead, case blind ("Lead Dev", "Lead");
 *   4. the project's first live agent, in the order the left side lists them. */
export function projectChatLeadId(project: Project, prefix: string, map?: LaneMapFeed, table: LaneNameTable = laneNameTable()): string | null {
  if (project.archived === true) return null;
  const live = project.agents.filter((a) => a.archived !== true && !isAssistantSeat(project, a, map));
  if (live.length === 0) return null;
  const estate = leadLanesOf(table, project.id);
  const fromTable = estate.length === 0 ? undefined : live.find((a) => estate.includes(a.workspace));
  const lane = projectLead(project, prefix);
  const named = fromTable ?? (lane === '' ? undefined : live.find((a) => a.workspace === lane));
  const begins = live.find((a) => /^lead(?![\p{L}\p{N}])/iu.test(a.name.trim()));
  return (named ?? begins ?? live[0])!.id;
}

/** The project ids this module put in the registry, so it never takes away a chat that something else named. */
const mine = new Set<string>();

/** Bring the registry in line with these projects: register a new chat, register a changed Lead again, take away the chat
 *  of a project that lost its Lead or went away. Idempotent: the same projects move nothing. */
export function syncProjectChats(projects: readonly Project[]): void {
  const prefixes = projectPrefixes(projects);
  const table = laneNameTable();
  const live = new Set<string>();
  for (const project of projects) {
    const map = useStore.getState().laneMap;
    const lead = projectChatLeadId(project, prefixes.get(project.id) ?? '', map, table);
    if (lead === null) continue;
    live.add(project.id);
    /* ONE LEAD AND NO OTHER AGENT (lib/projectChatPlace `solo`): its chat stands whenever the Lead is in front. */
    const solo = project.agents.filter((a) => a.archived !== true && !isAssistantSeat(project, a, map)).length === 1;
    const was = projectChatOf(project.id);
    if (was?.lead !== lead || (was?.solo === true) !== solo) {
      registerProjectChat({ projectId: project.id, lead, ...(solo ? { solo: true } : null) });
    }
    mine.add(project.id);
  }
  for (const id of [...mine]) {
    if (live.has(id)) continue;
    mine.delete(id);
    unregisterProjectChat(id);
  }
}

/** Mounted once at the app level (App.tsx): syncs now and whenever the store's projects change. */
export function useProjectChatLive(): void {
  const names = useLaneNamesChange();
  useEffect(() => {
    syncProjectChats(useStore.getState().projects);
    let last = useStore.getState().projects;
    let map = useStore.getState().laneMap;
    const stop = useStore.subscribe((s) => {
      if (s.projects === last && s.laneMap === map) return;
      last = s.projects;
      map = s.laneMap;
      syncProjectChats(s.projects);
    });
    return () => {
      stop();
      syncProjectChats([]);
    };
  }, [names]);
}

/** Forget what this module registered, for a test. */
export function resetProjectChatLiveForTest(): void {
  mine.clear();
}
