

import { useLayoutEffect, useRef } from 'react';
import type { LaneChatModel } from './laneChat';
import type { LaneChatRead } from './laneChatFollow';
import { threadPlan } from './laneRuns';

type Ready = Extract<LaneChatRead, { kind: 'ready' }>;

/** The most lanes whose last good chat is kept. */
export const CHAT_LAST_GOOD_LANES = 6;

const kept = new Map<string, Ready>();

function laneKey(host: string, lane: string): string {
  return `${host}\u0000${lane}`;
}

/** Does the thread draw nothing of this model: no turn of his, no question of the lane's waiting on him, no quiet line
 *  of the system's? The same plan the chat draws by (components/simple/LaneChat, lib/laneRuns `threadPlan`), so a model
 *  of the lane's own turns only, or one with "Show earlier" above nothing, reads as drawing nothing. */
export function chatModelDrawsNothing(model: LaneChatModel): boolean {
  const askingKey = model.ask !== null ? model.turns[model.turns.length - 1]?.key ?? null : null;
  return threadPlan(model.turns, { askingKey }).length === 0;
}

/** What the chat draws: the read as it is, or the lane's last good read in its place, and whether that read failed. */
export interface ChatShown {
  read: LaneChatRead | null;
  failed: boolean;
  /** True when the last good read stands in for the read now. */
  held: boolean;
}

/** The read to draw for this lane now (pure but for the kept reads it looks up). */
export function chatShownFor(
  host: string,
  lane: string,
  read: LaneChatRead | null,
  failed: boolean,
  drawnHere: boolean = true,
): ChatShown {
  const last = kept.get(laneKey(host, lane)) ?? null;
  if (read !== null && read.kind === 'ready') {
    /* A read that draws nothing (whole, or partial with its history still being read) gives way only in the chat that
     * drew the history itself (the lane moved to a new session while it was on screen, or a row drawn as his was judged
     * a machine's when the read reached it); a chat opened afresh draws that read as it is. */
    if (!chatModelDrawsNothing(read.model) || !drawnHere) return { read, failed, held: false };
  }
  if (last === null || last === read) return { read, failed, held: false };
  return { read: last, failed, held: true };
}

/** Keep a read the thread draws something of as this lane's last good one: never one that draws nothing, though its
 *  line above says more can be read. */
export function keepChatLastGood(host: string, lane: string, read: LaneChatRead | null): void {
  if (read === null || read.kind !== 'ready' || chatModelDrawsNothing(read.model)) return;
  const key = laneKey(host, lane);
  if (kept.get(key) === read) return;
  kept.delete(key);
  kept.set(key, read);
  while (kept.size > CHAT_LAST_GOOD_LANES) {
    const oldest = kept.keys().next().value;
    if (oldest === undefined) break;
    kept.delete(oldest);
  }
}

/** The read this lane's chat draws, its last good history standing in while the read draws none of his messages; kept
 *  after each commit, never during a render React may set aside. */
export function useChatLastGood(host: string, lane: string, read: LaneChatRead | null, failed: boolean): ChatShown {
  const drawn = useRef<string | null>(null);
  const key = laneKey(host, lane);
  useLayoutEffect(() => {
    keepChatLastGood(host, lane, read);
    if (read !== null && read.kind === 'ready' && !chatModelDrawsNothing(read.model)) drawn.current = key;
  }, [host, lane, read, key]);
  return chatShownFor(host, lane, read, failed, drawn.current === key);
}

/** Every lane's kept chat forgotten, for a test. */
export function resetChatLastGoodForTest(): void {
  kept.clear();
}
