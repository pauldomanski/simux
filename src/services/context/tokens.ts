/* The two token estimators, in one file so nothing has to choose between a
 * cycle and a copy.
 *
 * They used to live in ContextAssembler, which is where the take-while reads
 * them. ThreadHandover has to measure the same messages with the same rule,
 * and ContextAssembler has to read ThreadHandover to apply the boundary, so
 * leaving them there would have made the two modules import each other. A
 * copy is worse than a cycle: the take and the plan disagreeing about what a
 * message costs is exactly the drift the assembler's own header forbids.
 *
 * ContextAssembler still exports `estimateTokens`, so every existing caller
 * and every existing test reads it from the place it always did.
 */

import type { ChatMessage } from '../../types/chat';

/** Four characters to the token, ceil: an ESTIMATE and named as one, the
 *  same method TokenEstimate calls 'estimate'. One implementation, so the
 *  take and the record cannot disagree about a fragment's cost. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** What one settled message costs on the wire. Only user and assistant text
 *  travels, so only that is counted: a system row is DMUX's own narration and
 *  both adapters drop it before the request leaves. */
export function messageTokens(m: ChatMessage): number {
  if (m.role !== 'user' && m.role !== 'assistant') return 0;
  const text = m.content
    .filter((b): b is { kind: 'text'; text: string } => b.kind === 'text')
    .map((b) => b.text)
    .join('\n');
  return text ? estimateTokens(text) : 0;
}
