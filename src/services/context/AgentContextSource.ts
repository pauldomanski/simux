/* The agent roster, DERIVED and never typed.
 *
 * CHAT_WIRING step E1, the plan's 8.3, CHAT_CONTEXT section 2. The roster
 * reads the estate's own config for what a seat IS (name, role, runtime,
 * workspace, host) and the presence receipts for what a seat is DOING, and
 * every status line carries its own provenance and its own age.
 *
 * THE HONESTY LAW THIS FILE OWNS, the same law the rail's marks obey:
 *
 *   Unknown presence says unknown. It NEVER prints idle because nothing
 *   answered.
 *
 * The derivation runs on lib/presence's receipts, the one place presence is
 * decided, and it prints an activity word ONLY inside a proven PRESENT:
 * activity on a seat whose session is unproven would be the app asserting a
 * fact it cannot prove (PresenceDot's own rule). `Agent.status` is the
 * classifier's fold and the watcher parks it at `offline` whenever the core
 * stops answering, so inside PRESENT a non-offline word is a live reading;
 * `offline` inside PRESENT means DMUX holds no PTY on the lane, which is
 * "present, activity unmeasured" and never "offline".
 */

import {
  hostKey, provenAt, seatPresence,
  type HostPresence, type PointFact,
} from '../../lib/presence';
import type { Agent, Project, Session } from '../../types/estate';
import { presenceAddress, seatAttachGuard } from '../../lib/laneNames';
import { projectHost } from '../../lib/lanes';
import { LAYER_PRIORITY, type ContextFragment } from '../../types/context';
import {
  readTaskContextSnapshot, type TaskContextSnapshot,
} from './TaskContextSource';

/** The receipts the roster reads, exactly the store's own two channels,
 *  taken as a value so the derivation is a pure function of evidence. */
export interface RosterFacts {
  hostPresence: Record<string, HostPresence>;
  absentFacts: Record<string, PointFact>;
  /** The panes, so a seat whose terminals are all not lane panes reads presence under its stored name. */
  sessions?: Record<string, Session>;
}

/** An evidence age in words. Seconds matter here: a status proven 8 seconds
 *  ago and one proven an hour ago are different claims. */
export function evidenceAge(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** One seat's status word and the provenance note beside it: the seat's
 *  evidence folded to a sentence. Exported bare so the never-idle law can
 *  be pinned against hand-written evidence. */
export function statusOf(
  agent: Pick<Agent, 'id' | 'status' | 'workspace' | 'launch'>,
  facts: RosterFacts,
  project: Pick<Project, 'host'>,
  now: number,
): { word: string; note: string } {
  const evidence = {
    host: facts.hostPresence[hostKey(project)],
    point: facts.absentFacts[agent.id],
    workspace: presenceAddress(agent.workspace, projectHost(project), seatAttachGuard(facts, agent)),
  };
  const presence = seatPresence(evidence);
  if (presence === 'UNPROVEN') {
    return { word: 'unknown', note: 'reported not yet measured: nothing has answered for this host yet' };
  }
  if (presence === 'BLIND') {
    return { word: 'unknown', note: 'reported not yet measured: the host did not answer' };
  }
  const at = provenAt(evidence);
  const age = at === null ? null : evidenceAge(now - at);
  if (presence === 'ABSENT') {
    return { word: 'offline', note: `observed: lane proven gone${age ? `, ${age}` : ''}` };
  }
  if (agent.status !== 'offline') {
    return { word: agent.status, note: `observed: runtime evidence${age ? `, ${age}` : ''}` };
  }
  return {
    word: 'present',
    note: `observed: lane proven${age ? `, ${age}` : ''}; no PTY reading, reported activity not yet measured`,
  };
}

const SETTLED = new Set(['completed', 'failed', 'cancelled']);

function currentTask(
  agentId: string,
  snapshot: TaskContextSnapshot,
): string {
  if (snapshot.kind === 'unreadable') {
    return `unknown [reported not yet measured: ${snapshot.detail}]`;
  }
  const active = snapshot.tasks.filter(
    (task) => task.assignedAgentId === agentId && !SETTLED.has(task.status),
  );
  const assigned = active.find((task) => task.status === 'running') ?? active[0];
  if (!assigned) {
    if (snapshot.unreadable.some((task) => task.assignedAgentId === agentId)) {
      return 'unknown [reported not yet measured: an assigned task history is unreadable]';
    }
    return 'none [reported by task state]';
  }
  if (assigned.status === 'running') {
    return `${assigned.title} [observed active in task state]`;
  }
  return `${assigned.title} [reported by task state: ${assigned.status}, not yet measured active]`;
}

/** The compact roster, one fragment. Archived seats stay out: they are in
 *  the drawer, not on the project's working roster, and their absence is
 *  config, not a runtime claim. */
export async function rosterFragment(
  project: Project,
  facts: RosterFacts,
  now: number,
  pendingSnapshot?: Promise<TaskContextSnapshot>,
): Promise<ContextFragment> {
  const snapshot = await (pendingSnapshot ?? readTaskContextSnapshot(
    project.id,
    () => new Date(now),
  ));
  const live = project.agents.filter((a) => !a.archived);
  const blocks = live.map((agent) => {
    const status = statusOf(agent, facts, project, now);
    return [
      agent.name,
      `role: ${agent.title || agent.name} [declared]`,
      `runtime: ${agent.runtime} [declared]`,
      /* THE LANE'S OWN HOST, said as the lane's. The project identity fragment
       * beside this one names where the CHAT runs, and since 2026-08-25 a
       * project can chat on the workspace server while its seats attach to a
       * client's box. Two unlabelled hosts for one project read as a
       * contradiction; each says which it is. */
      `the lane runs on: ${project.host?.trim() || 'estate server'} [declared]`,
      `workspace: ${agent.workspace} [declared]`,
      `status: ${status.word} [${status.note}]`,
      `current task: ${currentTask(agent.id, snapshot)}`,
    ].join('\n');
  });
  return {
    source: 'agent',
    title: 'Agent roster',
    content: blocks.length === 0 ? 'This project has no live seats.' : blocks.join('\n\n'),
    priority: LAYER_PRIORITY.roster,
    provenance: {
      kind: 'evidence',
      at: new Date(now).toISOString(),
      detail: 'estate.json + presence receipts + tasks/index.json',
    },
  };
}
