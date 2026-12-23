/* THE ONE RULE (lib/seatReading), SUBSCRIBED, for a surface outside the rail: the lane header,
 * the dock's identity dot and the status bar. The rail computes the same proven work in its own
 * map and hands it to each row, so a row never subscribes on its own. */

import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Agent, AgentStatus } from '../types/estate';
import { agentAsking } from './attention';
import { hostKey, type Presence } from './presence';
import { presentForReading, provenWorkOf, seatReading } from './seatReading';
import { onSubagentListChange, subagentListFor, subagentListVersion } from './subagentList';
import { useStore } from '../store/useStore';

/** How often a surface re-reads a fresh sweep, so proven work that stops being read goes dark on
 *  its own clock: the rail's own ring tick. */
export const SEAT_READING_TICK_MS = 10_000;

/**
 * The seat's status as it reads, subscribed to everything that can move it: the sweep, the dock's
 * published list, the attention reading and a slow tick while proven work is read. Null only when
 * there is no seat, so a surface with an optional seat can call it unconditionally.
 */
export function useSeatReading(
  agent: Pick<Agent, 'id' | 'status' | 'workspace'> | null | undefined,
  presence?: Presence,
): AgentStatus | null {
  const id = agent?.id ?? null;
  useStore((st) => st.attentionVersion);
  const host = useStore((st) => {
    if (id === null) return null;
    const project = st.projects.find((p) => p.agents.some((a) => a.id === id));
    return project === undefined ? null : hostKey(project);
  });
  const read = useStore((st) => (host === null ? undefined : st.subagentsFeed[host]));
  const listVersion = useSyncExternalStore(onSubagentListChange, subagentListVersion, subagentListVersion);
  const [tick, setTick] = useState(0);
  void listVersion;
  void tick;
  const work = agent === null || agent === undefined || host === null
    ? 0
    : provenWorkOf(read, agent.workspace, subagentListFor(host, agent.workspace), Date.now()).total;
  /* THE TICK RUNS ONLY WHILE PROVEN WORK IS READ, the rail's own rule for its rings: a reading
   * that stops being renewed goes dark on the tick where it crosses the age bound, and a seat with
   * nothing proven ticks nothing. */
  const lit = work > 0;
  useEffect(() => {
    if (!lit) return undefined;
    const timer = window.setInterval(() => setTick((n) => n + 1), SEAT_READING_TICK_MS);
    return () => window.clearInterval(timer);
  }, [lit]);
  if (agent === null || agent === undefined) return null;
  if (host === null) return agent.status;
  return seatReading(agent.status, {
    asking: agentAsking(agent.id),
    present: presentForReading(presence),
    provenWork: work,
  });
}
