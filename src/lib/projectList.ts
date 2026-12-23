/* A project's lead lane, read from its seats. PURE: the same project, the same answer. */
import { laneNameFor } from './projectPrefix';
import type { Project } from '../types/estate';

/**
 * THE PROJECT'S LEAD, as a lane name, or '' when it has none.
 *
 * The app keeps no "lead" flag, so this is read off the lanes the project holds, live ones only: first a lane the estate
 * names as this project's Lead (`namedLanes`, from lane-names.json `leads`, 16 Nov 2026), then three steps:
 * the lane the app itself names for a project's lead (`<prefix>-lead`, lib/addAgentStart `projectLaneRequest`);
 * else the first lane whose name ends in `-lead`, which is how the estate names one (`bluegum-lead`); else the
 * first lane he sees as "Lead". A project whose lanes match none of these has no lead here.
 */
export function projectLead(project: Project, prefix: string, namedLanes: readonly string[] = []): string {
  const live = project.agents.filter((agent) => agent.archived !== true);
  const estate = namedLanes.length === 0 ? undefined : live.find((agent) => namedLanes.includes(agent.workspace));
  if (estate) return estate.workspace;
  const own = prefix ? laneNameFor(prefix, 'Lead', []) : '';
  const named = (own ? live.find((agent) => agent.workspace === own) : undefined)
    ?? live.find((agent) => /(^|-)lead$/i.test(agent.workspace))
    ?? live.find((agent) => agent.name.trim().toLowerCase() === 'lead');
  return named?.workspace ?? '';
}
