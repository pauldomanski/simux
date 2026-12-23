

import { useStore } from '../store/useStore';
import { OPENED_WORDS } from './actWords';

/** True while Assistant's chat stands on the right side, over whatever the lane shows. */
export function coveredByAssistant(): boolean {
  return useStore.getState().assistantChatAgent != null;
}

/** Resolves once the screen has painted what the press changed: two frames, or a turn of the clock where there are no
 *  frames (a test, a window in the background). */
export function afterPaint(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function' && typeof document !== 'undefined' && !document.hidden) {
      let done = false;
      const finish = (): void => { if (!done) { done = true; resolve(); } };
      requestAnimationFrame(() => requestAnimationFrame(finish));
      /* A frame that never comes (a window in the background) never holds the line back. */
      setTimeout(finish, 120);
      return;
    }
    setTimeout(resolve, 0);
  });
}

/** The Opened words to say for a thing that has just opened in SIMUX: `words` once it is in front, else the covered
 *  line. With her chat closed nothing stands over it and the words come at once; with it open, the line waits for the
 *  paint, since a note put on the stage takes her chat away there. */
export async function openedSaid(words: string): Promise<string> {
  if (!coveredByAssistant()) return words;
  await afterPaint();
  return coveredByAssistant() ? OPENED_WORDS.covered : words;
}
