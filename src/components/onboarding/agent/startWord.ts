/* The word the agent's row and the dock say while setup watches a new agent
 * start (DESIGN.md S15): "Starting", then "Ready". The watch in `starting.ts`
 * writes it; the row and the dock read it here, so an estate component imports
 * one small store and nothing of the watch itself. Both draw it in the public
 * edition only (onboarding T2.6). */

import { create } from 'zustand';

interface StartWords {
  words: Record<string, string>;
}

export const useAgentStart = create<StartWords>(() => ({ words: {} }));

/** "Starting" or "Ready" for an agent setup started, or null for any other. */
export function agentStartWord(agentId: string): string | null {
  return useAgentStart.getState().words[agentId] ?? null;
}

export function useAgentStartWord(agentId: string): string | null {
  return useAgentStart((s) => s.words[agentId] ?? null);
}
