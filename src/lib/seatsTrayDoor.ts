


import { useSyncExternalStore } from 'react';

/** The window event the account door sends: open the seats tray, or close it when it is the one out. */
export const SEATS_TRAY_EVENT = 'dmux-open-seats-tray';

/** The lane in front, as the door hands it to the tray: what the move needs and the word it is named by. */
export interface LaneInFront {
  /** The lane's host, as the move takes it ('' is the workspace server). */
  host: string;
  /** The lane's address, the workspace every act takes. */
  lane: string;
  /** The seat's id in the app, for the lane's own mark. */
  agentId: string;
  /** The lane's own name, the word the tray says ("SIMUX"). */
  name: string;
  /** The account family the lane's runtime belongs to. */
  family: string;
  /** The account the lane's own row names, or null when the row names none. */
  seat: string | null;
}

let front: LaneInFront | null = null;
let trayOut = false;
const listeners = new Set<() => void>();

function changed(): void {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The dock names the lane in front whenever it changes, so the tray offers the move however it was opened. */
export function noteLaneInFront(lane: LaneInFront | null): void {
  const same = lane === front || (lane !== null && front !== null && lane.host === front.host && lane.lane === front.lane
    && lane.agentId === front.agentId && lane.name === front.name && lane.family === front.family
    && lane.seat === front.seat);
  if (same) return;
  front = lane;
  changed();
}

/** The door's press: the tray comes down, or goes back up when it is already out. */
export function pressSeatsTrayDoor(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SEATS_TRAY_EVENT));
}

/** The top bar says whether the seats tray is out, so the door can draw itself open. */
export function noteSeatsTrayOut(out: boolean): void {
  if (out === trayOut) return;
  trayOut = out;
  changed();
}

/** Whether the seats tray is out now. */
export function useSeatsTrayOut(): boolean {
  return useSyncExternalStore(subscribe, () => trayOut, () => trayOut);
}

/** The lane the door last named, for the tray's quiet move. */
export function useLaneInFront(): LaneInFront | null {
  return useSyncExternalStore(subscribe, () => front, () => front);
}

/** Test only: forget the lane and the tray's state. */
export function resetSeatsTrayDoorForTest(): void {
  front = null;
  trayOut = false;
  changed();
}
