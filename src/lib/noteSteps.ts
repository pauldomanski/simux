

import { answerHeader, unquoteScalar } from './answerHeader';

/** A list longer than this opens on the stage, full screen (law 7: "More than five open full screen"). */
export const STEPS_INLINE_MAX = 5;

/** The note's own `steps:` list, one string per step in the order filed, or an empty list when it carries none. */
export function noteSteps(text: string | null | undefined): string[] {
  if (typeof text !== 'string' || text === '') return [];
  const lines = answerHeader(text).split('\n');
  const at = lines.findIndex((line) => line.trimEnd() === 'steps:');
  if (at < 0) return [];
  const steps: string[] = [];
  for (const line of lines.slice(at + 1)) {
    const m = /^\s+-\s+(.+?)\s*$/.exec(line);
    if (m === null) break;
    const step = unquoteScalar(m[1]!).trim();
    if (step !== '') steps.push(step);
  }
  return steps;
}

/** Does this note's step list open on the stage rather than under its row? */
export function stepsOpenOnStage(text: string | null | undefined): boolean {
  return noteSteps(text).length > STEPS_INLINE_MAX;
}
