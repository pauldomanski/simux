/* THE ARCHIVE CONFIRM'S ONE QUESTION (the full look, 9 Oct 2026; tile 9 of the nine screens, passed 8 Oct 2026 at
 * 03:53Z, draws "Archive Scout?" with Keep Scout and Archive Scout).
 *
 * Which lane, if any, the app is asking about. It lives outside the store on purpose: it is one transient question,
 * never persisted, and the act it leads to is the store's own `archiveAgent`, unchanged. A press that wants the
 * confirm (the lane's menu row) calls `askArchive` with the lane's id; the confirm answers with `answerArchive`.
 * PURE of the DOM; `useArchiveAsk` is the one React reader.
 */
import { useSyncExternalStore } from 'react';

let asking: string | null = null;
const subs = new Set<() => void>();

function wake(): void {
  subs.forEach((cb) => cb());
}

/** Ask whether to archive this lane. A second ask replaces the first. */
export function askArchive(agentId: string): void {
  if (asking === agentId) return;
  asking = agentId;
  wake();
}

/** Put the question away, whatever the answer was. */
export function clearArchiveAsk(): void {
  if (asking === null) return;
  asking = null;
  wake();
}

/** The lane being asked about, or null. */
export function archiveAsked(): string | null {
  return asking;
}

/** Subscribe to the question changing. */
export function onArchiveAsk(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** The lane being asked about, as React reads it. */
export function useArchiveAsk(): string | null {
  return useSyncExternalStore(onArchiveAsk, archiveAsked, archiveAsked);
}



let archivedNote: string | null = null;
const noteSubs = new Set<() => void>();

function wakeNote(): void {
  noteSubs.forEach((cb) => cb());
}

/** Note that this lane was just archived. A second archive replaces the first, and ends up as a new note. */
export function noteArchived(agentId: string): void {
  archivedNote = agentId;
  wakeNote();
}

/** The lane archived a moment ago, or null. */
export function archivedJustNow(): string | null {
  return archivedNote;
}

/** Put the note away. */
export function clearArchivedNote(): void {
  if (archivedNote === null) return;
  archivedNote = null;
  wakeNote();
}

function onArchivedNote(cb: () => void): () => void {
  noteSubs.add(cb);
  return () => { noteSubs.delete(cb); };
}

/** The lane archived a moment ago, as React reads it. */
export function useArchivedNote(): string | null {
  return useSyncExternalStore(onArchivedNote, archivedJustNow, archivedJustNow);
}
