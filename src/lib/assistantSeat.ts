// Assistant has one corner, regardless of the address or seat an older Mac saved.
import type { Agent, Project } from '../types/estate';
import { laneForSeat, type LaneMapFeed } from './laneMap';
import { isAssistantLane, ASSISTANT_LANE_NOW } from './assistantLane';
import { hostKey } from './presence';

export function isAssistantSeat(project: Project, agent: Agent, map?: LaneMapFeed): boolean {
  return isAssistantLane(agent.workspace) || (map !== undefined && isAssistantLane(laneForSeat(map, project, agent)));
}

type Estate = { projects: readonly Project[]; laneMap?: LaneMapFeed };
export interface AssistantSeat { project: Project; seat: Agent }

/** Prefer her live current seat. Every old door reaches that same chat on its own host. */
export function assistantSeatFor(estate: Estate, requestedId?: string): AssistantSeat | null {
  const seats = estate.projects.flatMap((project) => project.agents
    .filter((seat) => isAssistantSeat(project, seat, estate.laneMap)).map((seat) => ({ project, seat })));
  const requested = requestedId === undefined ? null : seats.find(({ seat }) => seat.id === requestedId) ?? null;
  if (requestedId !== undefined && requested === null) return null;
  const onHost = requested === null ? seats : seats.filter(({ project }) => hostKey(project) === hostKey(requested.project));
  const live = onHost.filter(({ project, seat }) => !project.archived && !seat.archived);
  const candidates = live.length > 0 ? live : onHost;
  return candidates.find(({ seat }) => seat.workspace === ASSISTANT_LANE_NOW) ?? candidates[0] ?? null;
}
