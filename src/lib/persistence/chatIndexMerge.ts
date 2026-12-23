/* The chat index's merge rule, and nothing else.
 *
 * WHY IT IS ITS OWN FILE. Two things need this rule and only one of them
 * touches a disk: `chatFiles` applies it inside the index write, and
 * `ChatService` applies it when it takes the file into a webview's cache
 * before changing a row. Keeping it here means both read the SAME rule rather
 * than one of them keeping a copy, and it means a harness that mocks the file
 * layer whole still gets the real comparison.
 *
 * THE RULE, in one sentence: an index write is the union of what the file says
 * and what this webview holds, settled per row by a revision every mutation
 * moves, and a row that is gone is written down as gone rather than left out.
 */

import type { ChatIndexSnapshot, SavedThread } from './chatFiles';

/** A row that has been deleted is still a row: the deletion is written down as
 *  `deletedAt` and kept, so the other window learns of it. A row that is simply
 *  ABSENT from a webview's list is a row that webview has not heard of, never a
 *  row it wants gone, and the merge takes those two facts as the opposites they
 *  are. */
export function isThreadTombstone(row: { deletedAt?: unknown }): boolean {
  return typeof row.deletedAt === 'string' && row.deletedAt !== '';
}

/**
 * IS THIS RECORD OF THE THREAD THE LATER ONE?
 *
 * `rev` is a per row revision that EVERY mutation moves. `updatedAt` cannot do
 * this job alone: an archive, a restore, a rename and a binding change all
 * leave it exactly where it was, so a merge that compared it could not see any
 * of them and the write that followed put every one of them back. It is still
 * the fallback, for a row written by a build that does not mint revisions, and
 * an exact tie leaves the held row standing.
 */
export function isNewerThreadRow(candidate: SavedThread, held: SavedThread): boolean {
  const mine = typeof candidate.rev === 'string' ? candidate.rev : '';
  const theirs = typeof held.rev === 'string' ? held.rev : '';
  if (mine !== theirs) return mine > theirs;
  return candidate.updatedAt > held.updatedAt;
}

/**
 * THE UNION OF WHAT THE FILE SAYS AND WHAT THIS WEBVIEW HOLDS.
 *
 * A row only one side has is taken whole, in both directions: this is the rule
 * that stops one window's write from deleting the thread the other window just
 * made, and it is why a deletion has to be written down rather than left as an
 * absence. A row both sides have is settled by `isNewerThreadRow`. Order is the
 * index's own law, most recently updated first, so the file's order is a fact
 * about the rows rather than a fact about who wrote last.
 */
export function mergeChatIndex(file: ChatIndexSnapshot, mine: ChatIndexSnapshot): ChatIndexSnapshot {
  const rows: SavedThread[] = [];
  const at = new Map<string, number>();
  for (const row of file.threads) {
    at.set(row.id, rows.length);
    rows.push(row);
  }
  for (const row of mine.threads) {
    const seen = at.get(row.id);
    if (seen === undefined) {
      at.set(row.id, rows.length);
      rows.push(row);
      continue;
    }
    if (!isNewerThreadRow(rows[seen], row)) rows[seen] = row;
  }
  rows.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return { threads: rows, carried: { ...file.carried, ...mine.carried } };
}

/** Does the file already carry everything this webview was trying to write?
 *  The question a write asks itself afterwards: if another window's write
 *  landed between this one's read and its rename, the answer is no and the
 *  merge is done again over what is there now. */
export function indexHolds(file: ChatIndexSnapshot, mine: ChatIndexSnapshot): boolean {
  const at = new Map(file.threads.map((row) => [row.id, row] as const));
  for (const row of mine.threads) {
    const there = at.get(row.id);
    if (!there) return false;
    if (isNewerThreadRow(row, there)) return false;
  }
  return true;
}
