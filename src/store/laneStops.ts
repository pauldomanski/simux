/* THE QUIET LINES HIS STOPS LEAVE IN A LANE'S CHAT (wave after polish, stop; pitch 85, ask 5a986a).
 *
 * Stop on a working lane's row (the rail's right click, lib/laneStop) interrupts the lane and leaves one quiet line in
 * that lane's chat: "You stopped it after 12 min". The press can land on a lane whose chat is not open, so the line is
 * kept here, by the seat's id, and the chat draws it whenever the lane is opened.
 *
 * A STORE OF ITS OWN rather than a slice of useStore, as store/laneAddField is: it is a moment of this window, never
 * persisted, and only the chat reads it. A reload forgets the lines, as it forgets every other passing line.
 */

import { create } from 'zustand';

/** One stop he pressed: when, and how long the lane had been working by then (null when no start was known). */
export interface LaneStopMark {
  at: number;
  workedMs: number | null;
}

interface LaneStopsState {
  /** His stops, by seat id, oldest first. */
  stops: Readonly<Record<string, readonly LaneStopMark[]>>;
  /** Keep one stop for this seat. */
  noteStop: (agentId: string, mark: LaneStopMark) => void;
}

export const useLaneStops = create<LaneStopsState>((set) => ({
  stops: {},
  noteStop: (agentId, mark) => set((s) => ({
    stops: { ...s.stops, [agentId]: [...(s.stops[agentId] ?? []), mark] },
  })),
}));

/** The same empty list every time, so a lane with no stops never redraws its chat for a new empty array. */
export const NO_STOPS: readonly LaneStopMark[] = Object.freeze([]);

/** Forget every stop (tests). */
export function resetLaneStopsForTest(): void {
  useLaneStops.setState({ stops: {} });
}
