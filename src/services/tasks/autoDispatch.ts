


import { useStore } from '../../store/useStore';
import { armWatch } from './TaskWatch';
import { laneFor } from './lane';
import { projectContextLine } from './TaskDispatcher';
import {
  dispatchByAsk,
  dispatchByPolicy,
  type AskedDispatchAuthority,
} from './TaskService';

export type TaskTurnAuthority = AskedDispatchAuthority | { kind: 'loop' };

/* THE GOVERNOR IS ON THE LOOP DOOR ONLY. A failure wake can otherwise retry
 * forever, each round a real packet into a real lane. Twelve an hour per
 * project is above an honest loop's pace and below a runaway's. A person's
 * repeated asks are direct authority and do not spend this allowance. */
const AUTO_DISPATCH_WINDOW_MS = 60 * 60 * 1000;
const AUTO_DISPATCH_MAX_PER_WINDOW = 12;
const recent = new Map<string, number[]>();

function governed(projectId: string, now: number): boolean {
  const held = (recent.get(projectId) ?? []).filter((at) => now - at < AUTO_DISPATCH_WINDOW_MS);
  if (held.length >= AUTO_DISPATCH_MAX_PER_WINDOW) { recent.set(projectId, held); return true; }
  held.push(now);
  recent.set(projectId, held);
  return false;
}

export async function maybeAutoDispatch(
  projectId: string,
  taskId: string,
  assignedAgentId: string,
  authority: TaskTurnAuthority,
): Promise<void> {
  const project = useStore.getState().projects.find((p) => p.id === projectId);
  if (!project) return;
  const agent = project.agents.find((a) => a.id === assignedAgentId) ?? null;
  if (agent === null) return;
  if (authority.kind === 'loop' && governed(projectId, Date.now())) return;
  /* Walk r7 left a receipt naming pty-3 but no watch evidence. The packet lane
   * and the watch lane must be one fact, so a session-tree repaint after the
   * write cannot make the successful dispatch arm an empty second read. */
  const ptyId = laneFor(agent.id);
  const deps = {
    agent,
    projectContext: projectContextLine(project),
    laneFor: () => ptyId,
  };
  const outcome = authority.kind === 'asked'
    ? await dispatchByAsk(projectId, taskId, authority, deps)
    : await dispatchByPolicy(project, taskId, deps);
  if (outcome.kind === 'receipt') armWatch(projectId, taskId, ptyId, agent.id);
}
