/**
 * ONE LINE PER PAGE DOWNLOAD (Evals' C2 round on next5, 25 Nov 2026, step 5): a browser download said "Saving <name> to
 * Downloads." as it began and "Saved the file to Downloads." as it ended, and both stood in the bar at once. Two faults:
 * the working line was never taken down, and WebKit's finished event often carries no path, so the saved line lost the
 * file's name.
 *
 * This keeps, per download address, the working line's card id and the path the download was given as it began. When the
 * same address ends, the caller retracts that card and says the saved line with the path from the end event, or else the
 * one kept from the start. Pure bookkeeping: it raises and retracts nothing itself, so it holds on every Mac the same way.
 */

export interface DownloadBegun { cardId: number | null; path: string | null }

/* Kept per address as a first in, first out list: the same address downloaded twice at once keeps two working lines, and
 * each end takes down the oldest (the review of 26 Nov 2026). */
const begun = new Map<string, DownloadBegun[]>();

/** Note a download that began: its address, the id of its working line's card and the path it will be written to. */
export function downloadBegan(url: string, cardId: number | null, path: string | null | undefined): void {
  const list = begun.get(url) ?? [];
  list.push({ cardId, path: typeof path === 'string' && path.trim() !== '' ? path : null });
  begun.set(url, list);
}

/** Take a download that ended off the list. Answers its working line's card id to retract (or null when none was noted)
 *  and the path to name: the end event's own, else the one noted as it began, else null. */
export function downloadEnded(url: string, path: string | null | undefined): { cardId: number | null; path: string | null } {
  const list = begun.get(url);
  const was = list?.shift();
  if (list !== undefined && list.length === 0) begun.delete(url);
  const own = typeof path === 'string' && path.trim() !== '' ? path : null;
  return { cardId: was ? was.cardId : null, path: own ?? was?.path ?? null };
}

/** For tests: forget every download noted. */
export function resetDownloadLines(): void {
  begun.clear();
}
