

import { failureText, reportFailure, reportNotice } from './alert';
import { FINDER_WORDS, finderCouldNotShow, savedSentence, saveFailedSentence } from './actWords';

/** The last part of a path, whichever way the Mac wrote the slashes. */
export function savedNameOf(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? 'the file';
}

/** Show the saved file in Finder, selected in its folder. A refusal is said in one line, never swallowed. */
export async function showSavedInFinder(path: string): Promise<void> {
  try {
    const [{ revealMediaFile }, { expandHome }] = await Promise.all([import('./mediaReveal'), import('./reveal')]);
    await revealMediaFile(await expandHome(path));
  } catch (err) {
    reportFailure(finderCouldNotShow(savedNameOf(path)), failureText(err));
  }
}

/** SAY A SAVE: the one sentence, and the Show in Finder door when the place it landed is known. */
export function sayFileSaved(path: string | null | undefined): void {
  if (typeof path !== 'string' || path.trim() === '') {
    reportNotice(savedSentence('the file'));
    return;
  }
  reportNotice(savedSentence(savedNameOf(path)), undefined, {
    words: FINDER_WORDS.door,
    run: () => { void showSavedInFinder(path); },
  });
}

/** One plain sentence's worth of a reason, with its full stop taken off. */
function plainReason(reason: unknown): string {
  const text = typeof reason === 'string' ? reason : failureText(reason);
  return text.trim().replace(/[.\s]+$/, '') || 'SIMUX could not write it';
}

/** SAY A SAVE THAT FAILED: one line, what stopped it, never a code. */
export function sayFileNotSaved(reason: unknown): void {
  reportFailure(saveFailedSentence(plainReason(reason)));
}
