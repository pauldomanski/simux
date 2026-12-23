/**
 * The personal assistant's agent, by every address it has had. Every check that means the assistant's own behaviour
 * (it is permanent, it has its own chat corner, its picture outranks a job glyph) asks {@link isAssistantLane}.
 *
 * ONLY THE ESTATE EDITION HAS AN ASSISTANT. In the public edition no name makes an agent the assistant: an agent that a
 * person names "assistant" is an ordinary agent, with no corner, no phone thread and no special place in the inbox.
 *
 * Its addresses come from the names table: lib/laneNames `sameAgent` (reached through lib/agentAddressSource, so this
 * file names no native module), built from the table's `formerly` lists, the one resolver for every renamed agent.
 *
 * THE FLOOR. Its permanence guards the archive sweep and the rename carry (store `holdRegisteredLanes`), which can run
 * before the names table is held. So the addresses it had when the guard was written stand as a floor here and nowhere
 * else, and any address the table says is the same agent as one of them is the assistant too.
 *
 * ALL MACS: names only, no platform or path assumption.
 */
import { isPublicEdition } from './edition';
import { sameAgentFromSource } from './agentAddressSource';

/** The assistant's agent as it is named now (estate edition only). */
export const ASSISTANT_LANE_NOW = 'assistant';

/** The floor: its earlier addresses, read only by {@link isAssistantLane}. */
const ASSISTANT_FLOOR: readonly string[] = [ASSISTANT_LANE_NOW, 'ops-queen'];

export function isAssistantLane(lane: string | null | undefined): boolean {
  if (isPublicEdition()) return false;
  if (typeof lane !== 'string') return false;
  const at = lane.trim();
  if (at === '') return false;
  if (ASSISTANT_FLOOR.includes(at)) return true;
  return ASSISTANT_FLOOR.some((hers) => sameAgentFromSource(at, hers, ''));
}
