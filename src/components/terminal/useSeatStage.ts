/* The pane and dock use the same host verdict. A blind read during a link gap
 * keeps this lane's chat and box on screen while the outbox holds its sends. */
import { useMemo, useSyncExternalStore } from 'react';
import { useStore, presenceOf } from '../../store/useStore';
import { composerPaneFor } from '../../lib/composerDraftKey';
import { linkReconnecting, onLinkHealthChange } from '../../lib/linkHealth';
import { seatStage, type PressedAttach, type Stage } from '../../lib/seatStage';
import type { Presence } from '../../lib/presence';
import { paneHasComposer, type Agent, type Project } from '../../types/estate';

export interface SeatStageRead {
  /** The selected project, including a project with no seats. */
  project: Project | null;
  /** The selected seat and the project it belongs to, or null when the selected
   *  project is empty or the estate has no such seat. */
  seat: { project: Project; agent: Agent } | null;
  /** Undefined when there is no seat: there is nothing to have a presence, and
   *  UNPROVEN would be a claim about a seat that is not there. */
  presence: Presence | undefined;
  pressed: PressedAttach | undefined;
  recovering: boolean;
  stage: Stage;
}

export function useSeatStage(): SeatStageRead {
  const projects = useStore((s) => s.projects);
  const projectId = useStore((s) => s.proj);
  const agentId = useStore((s) => s.agent);
  /* THE SEAT'S OWN VERDICT, a short word, so another lane's proof clock writing a new fact map wakes nothing here. */
  const seatPresence = useStore((s) => {
    const owner = s.projects.find((candidate) => candidate.agents.some((a) => a.id === s.agent));
    const agent = owner?.agents.find((a) => a.id === s.agent);
    return owner && agent ? presenceOf(s, owner, agent) : undefined;
  });
  // Keep the chat and its box mounted while this pane waits for its host to answer again.
  const blindPane = useStore((s) => seatPresence === 'BLIND' ? composerPaneFor(s.agent) : undefined);
  const recovering = useSyncExternalStore(onLinkHealthChange, () =>
    !!blindPane && paneHasComposer(blindPane) && linkReconnecting(blindPane.id, blindPane.ptyId));
  const pressedAttach = useStore((s) => s.pressedAttach);

  return useMemo(() => {
    const project = projects.find((candidate) => candidate.id === projectId) ?? null;
    let seat: SeatStageRead['seat'] = null;
    if (!project || project.agents.length > 0) {
      for (const owner of projects) {
        const agent = owner.agents.find((candidate) => candidate.id === agentId);
        if (agent) { seat = { project: owner, agent }; break; }
      }
    }
    const presence = seat ? seatPresence : undefined;
    const pressed = seat ? pressedAttach[seat.agent.id] : undefined;
    const stage = seatStage({ presence, pressed: !!pressed, recovering });
    return { project, seat, presence, pressed, recovering, stage };
  }, [projects, projectId, agentId, seatPresence, pressedAttach, recovering]);
}
