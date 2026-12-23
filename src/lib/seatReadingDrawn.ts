/* THE ONE RULE, SUBSCRIBED TO WHAT IT DRAWS (silk build S2, repair round, 20 Oct 2026).
 *
 * lib/useSeatReading's reading, figure for figure, for the lane header and the dock. What differs is only what wakes it.
 * useSeatReading subscribes to lib/subagentList's version, which moves whenever any dock publishes or withdraws any
 * lane's list; a lane press is exactly that (the dock withdraws the lane it leaves and publishes the one it now draws),
 * and both land inside the press's own task, so the header and the whole dock rendered a second time in every press for
 * a reading that had not moved. This hook subscribes instead to the one figure the published list adds to this seat's
 * reading: how many of its sub-agents are proven running, read by lib/seatReading `provenWorkOf` from the same sources,
 * the sweep's ledger when no dock publishes the lane. It wakes when that figure moves, and its reading is computed
 * exactly as useSeatReading computes it, every line below being that hook's own.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { Agent, AgentStatus } from '../types/estate';
import type { HostSubagentsRead } from './laneIntel';
import { agentAsking } from './attention';
import { hostKey, type Presence } from './presence';
import { presentForReading, provenWorkOf, seatReading } from './seatReading';
import { onSubagentListChange, subagentListFor } from './subagentList';
import { SEAT_READING_TICK_MS } from './useSeatReading';
import { useStore } from '../store/useStore';

/** The figure a published list adds to a seat's reading: its sub-agents proven running, from the dock's list when one is
 *  published for the lane, else from the sweep's ledger (lib/seatReading `provenWorkOf`). */
export function drawnSubagentsProven(read: HostSubagentsRead | undefined, host: string, lane: string, now: number): number {
  return provenWorkOf(read, lane, subagentListFor(host, lane), now).subagents;
}

/** lib/useSeatReading's `useSeatReading`, woken only when the published list moves this seat's own figure. */
export function useSeatReadingDrawn(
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
  const lane = agent?.workspace ?? null;
  const readDrawn = useCallback(
    () => (host === null || lane === null ? 0 : drawnSubagentsProven(read, host, lane, Date.now())),
    [read, host, lane],
  );
  const drawn = useSyncExternalStore(onSubagentListChange, readDrawn, readDrawn);
  const [tick, setTick] = useState(0);
  void drawn;
  void tick;
  const work = agent === null || agent === undefined || host === null
    ? 0
    : provenWorkOf(read, agent.workspace, subagentListFor(host, agent.workspace), Date.now()).total;
  /* THE TICK RUNS ONLY WHILE PROVEN WORK IS READ, the rail's own rule for its rings (lib/useSeatReading). */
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
