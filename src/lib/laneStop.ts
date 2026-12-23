


import { workedWords } from '../components/simple/chatTime';
import { useLaneStops } from '../store/laneStops';
import { paneHasComposer, type Session } from '../types/estate';
import { interruptLane } from './laneInterrupt';
import { PRESS_COPY_NOT_SENT, pressCopyClosed } from './pressCopy';

/** Below this, the line says "in under a minute" rather than a number of minutes. */
export const STOP_UNDER_A_MINUTE_MS = 60_000;

/** The menu row's own word. */
export const STOP_LABEL = 'Stop';

/** The quiet line a stop leaves in the lane's chat. */
export function stoppedWords(workedMs: number | null): string {
  if (workedMs === null || !Number.isFinite(workedMs)) return 'You stopped it';
  if (workedMs < STOP_UNDER_A_MINUTE_MS) return 'You stopped it in under a minute';
  return `You stopped it after ${workedWords(workedMs)}`;
}

/**
 * The terminal this seat's lane is attached through, or null: the focused lane pane of its active tab, then any lane
 * pane in that tab, then any in its other tabs, in tab order. The order the message box's own band reads
 * (ComposerDock `bandPtyId`), asked of one seat rather than of the window's.
 */
export function lanePtyId(sessions: Readonly<Record<string, Session>>, agentId: string): string | null {
  const session = sessions[agentId];
  if (!session) return null;
  const tab = session.tabs[session.active];
  const focused = tab?.panes[tab.focus];
  if (focused && paneHasComposer(focused) && focused.ptyId) return focused.ptyId;
  const inTab = tab?.panes.find((pane) => paneHasComposer(pane) && !!pane.ptyId)?.ptyId;
  if (inTab) return inTab;
  for (const other of session.tabs) {
    const found = other.panes.find((pane) => paneHasComposer(pane) && !!pane.ptyId)?.ptyId;
    if (found) return found;
  }
  return null;
}

/** What one Stop did: sent, refused by a press copy, or no terminal to send it through. */
export type StopOutcome =
  | { kind: 'sent'; workedMs: number | null }
  | { kind: 'closed'; said: string }
  | { kind: 'unattached'; said: string };

/** The sentence when the lane has no terminal attached in this window. */
export const STOP_UNATTACHED = 'This lane is not attached here, so it was not stopped.';

/**
 * Stop the lane: refuse on a press copy's real lane, else interrupt it and keep the quiet line for its chat.
 * The line is kept only once the interrupt was written, so a failed write leaves no claim behind it.
 */
export async function stopLane(o: {
  agentId: string;
  lane: string;
  ptyId: string | null;
  /** When the lane's reading turned working (useStore `beltRunStarted`), or undefined. */
  startedAt: number | undefined;
  now?: number;
}): Promise<StopOutcome> {
  if (pressCopyClosed(o.lane)) return { kind: 'closed', said: PRESS_COPY_NOT_SENT };
  if (o.ptyId === null) return { kind: 'unattached', said: STOP_UNATTACHED };
  const at = o.now ?? Date.now();
  await interruptLane(o.ptyId);
  const workedMs = o.startedAt === undefined ? null : Math.max(0, at - o.startedAt);
  useLaneStops.getState().noteStop(o.agentId, { at, workedMs });
  return { kind: 'sent', workedMs };
}

/**
 * Put each line at its place among the drawn turns: `slot` is how many drawn items stand before it, as lib/chatNote
 * `chatNoteSlot` and lib/laneRuns `planSlot` answer it. Lines sharing a slot keep their own order (his stops, oldest
 * first), and a slot past the end stands at the end.
 */
export function insertAtSlots<T>(drawn: readonly T[], lines: ReadonlyArray<{ slot: number; item: T }>): T[] {
  if (lines.length === 0) return [...drawn];
  const out: T[] = [];
  const at = (i: number): void => {
    for (const line of lines) {
      const slot = Math.max(0, Math.min(drawn.length, line.slot));
      if (slot === i) out.push(line.item);
    }
  };
  drawn.forEach((item, i) => {
    at(i);
    out.push(item);
  });
  at(drawn.length);
  return out;
}
