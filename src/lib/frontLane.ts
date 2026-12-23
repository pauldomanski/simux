/* The lane in front, told to the core. Kept in its own module so a test that mocks the PTY bridge whole never has to
 * know about it. */

import { invoke, isTauri as runningUnderTauri } from '@tauri-apps/api/core';

/** The core's own name for the lane in front. Mirrors `pty::wire_front_lane`. */
export const FRONT_LANE_COMMAND = 'wire_front_lane';

let reportedFrontLane: string | null = null;
let pendingFrontLane: string | null = null;



export function reportFrontLane(host: string, lane: string): void {
  if (!runningUnderTauri()) return;
  const key = `${host}\u0000${lane}`;
  if (key === reportedFrontLane || key === pendingFrontLane) return;
  pendingFrontLane = key;
  void invoke(FRONT_LANE_COMMAND, { host, lane: lane === '' ? null : lane }).then(
    () => {
      if (pendingFrontLane === key) pendingFrontLane = null;
      reportedFrontLane = key;
    },
    () => {
      if (pendingFrontLane === key) pendingFrontLane = null;
    },
  );
}

/** Test seam: forget the lane last reported. */
export function resetFrontLaneForTest(): void {
  reportedFrontLane = null;
  pendingFrontLane = null;
}
