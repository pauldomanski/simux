

import { useSyncExternalStore } from 'react';
import type { AskItem } from './ask';

export interface StageNote {
  /** The note's box, lane and file: the inbox row it was opened from. */
  host: string;
  lane: string;
  file: string;
  /** How it is drawn: the note's own card, the eval screen for a gallery or review, or the note's page running. */
  kind: 'card' | 'eval' | 'page';
  /** The page a `page` note draws, by its path and the sha the door serves for it (lib/livePage keeps it current). */
  page?: AskItem;
  /** When it was opened, for the one that is newer than a page on the same stage. */
  at: number;
  /** The files this note replaced while it stood open (lib/threadFollow), oldest first: the chat under its row keeps the
   *  talk about every one of them, as a pin's `was` does. */
  was?: readonly string[];
}

const notes = new Map<string, StageNote>();
const listeners = new Set<() => void>();

function told(): void {
  for (const listen of listeners) listen();
}

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

/** The note on a seat's stage, or null. */
export function stageNoteOf(seat: string): StageNote | null {
  return notes.get(seat) ?? null;
}

/** The note on a seat's stage, kept current. */
export function useStageNote(seat: string): StageNote | null {
  /* THE SNAPSHOT IS THIS SEAT'S NOTE, NOT THE STORE'S VERSION (speed wave 2, cards): every inbox card reads this, and a
   * version snapshot drew all 494 cards again whenever any seat's note changed. The held note keeps its identity until
   * it is put or taken, so a card draws again only for its own seat. */
  return useSyncExternalStore(subscribe, () => stageNoteOf(seat), () => stageNoteOf(seat));
}

/** Put a note on a seat's stage, in place of whatever note stood there. */
export function putNoteOnStage(seat: string, note: Omit<StageNote, 'at'>): void {
  notes.set(seat, { ...note, at: Date.now() });
  told();
}

/** PUT BACK THE VERY NOTE HE LEFT (lib/noteChatKeep, ask aed790): the same object, its opening time included, so every
 *  memory keyed by that opening (the design stage's hold, the read only page, the chat's fold under its row) still knows
 *  it. A note opened afresh goes through `putNoteOnStage`. */
export function restoreNoteOnStage(seat: string, note: StageNote): void {
  notes.set(seat, note);
  told();
}

/** WHETHER THIS NOTE STANDS ON ANY SEAT'S STAGE NOW, as a card, an eval or its running page: a press on its row then only
 *  folds or opens its chat under the row, which is a return, not a press (components/kinds/page/pageDoc, the one
 *  freshness rule). */
export function noteStands(of: Pick<StageNote, 'host' | 'lane' | 'file'>): boolean {
  for (const note of notes.values()) {
    if (note.host === of.host && note.lane === of.lane && note.file === of.file) return true;
  }
  return false;
}

/** EVERY NOTE STANDING ON ANY SEAT'S STAGE NOW. */
export function notesOnStages(): StageNote[] {
  return [...notes.values()];
}

/** A NOTE THAT IS REPLACED WHERE IT STANDS (lib/threadFollow): `to` answers the note that takes its place, or null to
 *  leave it. Its opening time is kept, since it is not opened afresh. */
export function replaceNotesOnStages(to: (note: StageNote) => StageNote | null): void {
  let moved = false;
  for (const [seat, up] of notes) {
    const next = to(up);
    if (next === null) continue;
    notes.set(seat, next);
    moved = true;
  }
  if (moved) told();
}

/** Take the note off a seat's stage. True when there was one. */
export function takeNoteOffStage(seat: string): boolean {
  if (!notes.delete(seat)) return false;
  told();
  return true;
}

/** Take this note off whichever seat's stage it stands on: its own lane's, or the project chat's when it was opened over
 *  that chat (the store's `standsOverProjectChat`). True when it stood somewhere. */
export function takeNoteOffWhereItStands(note: Pick<StageNote, 'host' | 'lane' | 'file'>): boolean {
  let took = false;
  for (const [seat, up] of notes) {
    if (up.host !== note.host || up.lane !== note.lane || up.file !== note.file) continue;
    notes.delete(seat);
    took = true;
  }
  if (took) told();
  return took;
}

/** Every seat's stage cleared, for a test. */
export function resetStageNotesForTest(): void {
  notes.clear();
  told();
}
