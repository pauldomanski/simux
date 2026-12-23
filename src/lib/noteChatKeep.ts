

import { stagePiece, type StagePiece } from './laneStage';
import { restoreNoteOnStage, stageNoteOf, type StageNote } from './stageNote';

interface Kept {
  note: StageNote;
  /** The page that stood on the lane's sheet under the note when he left, if any: it may still be there on return. */
  piece: StagePiece | null;
}

const kept = new Map<string, Kept>();

/** A PRESS THAT TAKES THE NOTE OFF THIS SEAT AND LEAVES: the seat remembers the note that stands on it. Called before
 *  the note is taken off. THE LAST LEAVE IS WHAT COMES BACK: with nothing standing, an older memory of this seat is
 *  forgotten, so a note he left once and later closed never comes back after a later leave. */
export function keepStageNote(seat: string): void {
  const up = stageNoteOf(seat);
  if (up === null) {
    kept.delete(seat);
    return;
  }
  kept.set(seat, { note: up, piece: stagePiece(seat) });
}

/** Does this seat remember a note? */
export function keptNoteChat(seat: string): StageNote | null {
  return kept.get(seat)?.note ?? null;
}

/** THIS LANE IS IN FRONT AGAIN: the note it remembers goes back up, the same note, unless another note stands on its
 *  stage, a page went up there after he left, or the note is no longer on his list (`onList`). The memory is spent
 *  either way. True when it went back up. */
export function bringBackNoteChat(seat: string, onList: (note: StageNote) => boolean): boolean {
  const was = kept.get(seat);
  if (was === undefined) return false;
  kept.delete(seat);
  const piece = stagePiece(seat);
  if (stageNoteOf(seat) !== null || (piece !== null && piece !== was.piece) || !onList(was.note)) return false;
  restoreNoteOnStage(seat, was.note);
  return true;
}

/** EVERY NOTE A SEAT REMEMBERS. */
export function keptNotes(): StageNote[] {
  return [...kept.values()].map((one) => one.note);
}

/** A REMEMBERED NOTE THAT IS REPLACED (lib/threadFollow): `to` answers the note that takes its place, or null to leave it. */
export function replaceKeptNotes(to: (note: StageNote) => StageNote | null): void {
  for (const [seat, one] of kept) {
    const next = to(one.note);
    if (next !== null) kept.set(seat, { ...one, note: next });
  }
}

/** Back to the window's first state, for a test. */
export function resetNoteChatKeepForTest(): void {
  kept.clear();
}
