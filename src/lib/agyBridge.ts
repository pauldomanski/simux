/**
 * AN ANTIGRAVITY LANE WHOSE BRIDGE IS NOT ANSWERING SAYS SO, AND TAKES NOTHING TYPED (security and the steward, 2 Dec
 * 2026 08:33Z).
 *
 * An Antigravity lane is run by the estate's lane bridge in a tmux pane, and the bridge prints one `›` caret line whenever
 * it is idle (crates/dmux-pty `prompt_patterns`). The core's classifier reads that caret as `waiting`
 * (lib/status, the one writer of a lane's word). THE SIGNAL IS THAT EXISTING READING, and nothing new is measured here:
 *   - the bridge has ANSWERED once its lane has read `waiting` (the caret was seen), and it stays answering while the
 *     lane goes on to `working` (output), `idle` (a quiet turn) or `waiting` again: a slow answer is never read as dead;
 *   - it is NOT answering before the first caret (a lane just started, a bridge that printed no caret), when the lane has
 *     no pty at all (`offline`: no session, session gone) and when its attach ended (`blocked`). Either of those two
 *     also forgets the caret, so a bridge that comes back must show its caret again;
 *   - a lane this module has never been told about is not answering (it fails closed).
 * When the bridge shows its caret again the lane reads `waiting` and everything returns, with no press.
 *
 * The estate's alone: the public build has no Antigravity kind (lib/chatRuntime `isAntigravity`), so every entry below
 * answers "answering" and the words fold away with ESTATE_BUILD.
 */
import { useSyncExternalStore } from 'react';
import type { AgentStatus } from '../types/estate';
import { ESTATE_BUILD } from './edition';
import { isAntigravity } from './chatRuntime';

/** The one line the lane's box and chat area show while the bridge is not answering. */
export const AGY_PAUSED_WORDS = ESTATE_BUILD
  ? 'Paused: this Antigravity lane is not connected yet, so nothing you type is sent.'
  : '';

/** Lanes (by agent id) whose bridge has shown its caret since it last had no session. */
const seen = new Set<string>();
/** Antigravity lanes by agent id: true while the bridge is answering. */
const answering = new Map<string, boolean>();
/** The ptys of Antigravity lanes that are paused now. */
const pausedPtys = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
  version += 1;
  listeners.forEach((fn) => fn());
}

/** Fold one poll's reading of an Antigravity lane into the answer. Called from lib/status for every lane it reads. */
export function readAgyBridge(agentId: string, runtime: string | null | undefined, ptyIds: readonly string[], status: AgentStatus): void {
  if (!isAntigravity(runtime)) return;
  if (status === 'waiting') seen.add(agentId);
  else if (status === 'offline' || status === 'blocked') seen.delete(agentId);
  const now = seen.has(agentId);
  let moved = answering.get(agentId) !== now;
  answering.set(agentId, now);
  for (const id of ptyIds) {
    if (now) {
      if (pausedPtys.delete(id)) moved = true;
    } else if (!pausedPtys.has(id)) {
      pausedPtys.add(id);
      moved = true;
    }
  }
  if (moved) changed();
}

/** Is this lane an Antigravity lane whose bridge is not answering right now? Always false in the public build. */
export function agyPausedNow(agentId: string | null | undefined, runtime: string | null | undefined): boolean {
  if (!isAntigravity(runtime) || !agentId) return false;
  return answering.get(agentId) !== true;
}

/** The same answer for a surface, drawn again when it changes. */
export function useAgyPaused(agentId: string | null | undefined, runtime: string | null | undefined): boolean {
  useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    () => version,
    () => version,
  );
  return agyPausedNow(agentId, runtime);
}

/** May a byte be written to this pty? False only for an Antigravity lane's pty while its bridge is not answering:
 *  the one wall under every road a typed byte takes (lib/pty `writePty`). */
export function agyPtyWritable(ptyId: string): boolean {
  return !pausedPtys.has(ptyId);
}

/** The refusal a write to a paused pty answers with. */
export const AGY_PAUSED_WRITE = ESTATE_BUILD ? 'The Antigravity lane is not connected yet, so nothing was sent.' : '';

export function resetAgyBridgeForTest(): void {
  seen.clear(); answering.clear(); pausedPtys.clear();
  changed();
}
