

import { inCommas } from '../../lib/assistantLineFeed';

export type AssistantMode = 'rest' | 'something' | 'working' | 'talking' | 'fault';

/** Her words stay in curly inverted commas, with her daily line used at rest. */
export const ASSISTANT_WORDS = {
  something: inCommas('I have something for you.'),
  working: inCommas('Working on it.'),
  talking: inCommas('Listening.'),
  fault: inCommas('I hit a fault.'),
} as const;

/** Fault, something for him, work, her open chat, then rest: her existing ladder. */
export function assistantMode(r: { fault: boolean; forHim: boolean; working: boolean; open: boolean }): AssistantMode {
  if (r.fault) return 'fault';
  if (r.forHim) return 'something';
  if (r.working) return 'working';
  if (r.open) return 'talking';
  return 'rest';
}
