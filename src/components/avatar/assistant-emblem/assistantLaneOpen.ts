

import { laneForSeat } from '../../../lib/laneMap';
import { useStore } from '../../../store/useStore';
import { isAssistantLane } from '../../../lib/assistantLane';

type State = ReturnType<typeof useStore.getState>;

let kept: { agent: State['agent']; projects: State['projects']; laneMap: State['laneMap']; open: boolean } | null = null;

/** Whether her own lane is the one open: the selected seat is hers, by its workspace or by the lane map. */
export function assistantLaneOpenIn(s: State): boolean {
  if (kept !== null && kept.agent === s.agent && kept.projects === s.projects && kept.laneMap === s.laneMap) return kept.open;
  let open = false;
  for (const project of s.projects) {
    const seat = project.agents.find((a) => a.id === s.agent);
    if (seat) {
      open = isAssistantLane(seat.workspace) || isAssistantLane(laneForSeat(s.laneMap, project, seat));
      break;
    }
  }
  kept = { agent: s.agent, projects: s.projects, laneMap: s.laneMap, open };
  return open;
}

/** True when a plate that asks (her face, under 56 points) stands in her open lane; false for every plate that does
 *  not ask, without reading the store's projects. */
export function useAssistantLaneOpen(asks: boolean): boolean {
  return useStore((s) => asks && assistantLaneOpenIn(s));
}
