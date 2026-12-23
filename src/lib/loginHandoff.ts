import type { ComposerPreserve } from './composerPreserve';
import { plainFaultText } from './wireFault';

/** One plain sentence for a draft the app could not save before it cleared the box. */
export function saveDetail(answer: Exclude<ComposerPreserve, { kind: 'saved' }>): string {
  if (answer.kind === 'transportMissing') return 'This window has no way to reach the lane host.';
  if (answer.kind === 'unreadable') return `The box is not a shape this app can put back: ${answer.detail}`;
  return plainFaultText(answer.detail);
}
