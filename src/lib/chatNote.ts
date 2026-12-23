

import { useSyncExternalStore } from 'react';

export interface ChatNote {
  /** The note's box, lane and file: the inbox row it was opened from. */
  host: string;
  lane: string;
  file: string;
  /** When it was opened, so a second press on the same note is a new reveal. */
  at: number;
}

const notes = new Map<string, ChatNote>();
const listeners = new Set<() => void>();

function told(): void {
  for (const listen of listeners) listen();
}

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

/** The note open in a seat's chat, or null. */
export function chatNoteOf(seat: string): ChatNote | null {
  return notes.get(seat) ?? null;
}

/** The note open in a seat's chat, kept current. */
export function useChatNote(seat: string): ChatNote | null {
  /* THE SNAPSHOT IS THIS SEAT'S NOTE, NOT THE STORE'S VERSION (speed wave 2, cards): every inbox card reads this, and a
   * version snapshot drew all 494 cards again whenever any seat's note changed. The held note keeps its identity until
   * it is put or taken, so a card draws again only for its own seat. */
  return useSyncExternalStore(subscribe, () => chatNoteOf(seat), () => chatNoteOf(seat));
}

/** Open a note in a seat's chat, in place of whatever note stood there. */
export function putNoteInChat(seat: string, note: Omit<ChatNote, 'at'>): void {
  notes.set(seat, { ...note, at: Date.now() });
  told();
}

/** Take the note out of a seat's chat: any note, or only the one named. True when one went. */
export function takeNoteOutOfChat(seat: string, only?: Pick<ChatNote, 'host' | 'lane' | 'file'>): boolean {
  const held = notes.get(seat);
  if (held === undefined) return false;
  if (only !== undefined && (held.host !== only.host || held.lane !== only.lane || held.file !== only.file)) return false;
  notes.delete(seat);
  told();
  return true;
}

/** Every seat's chat cleared, for a test. */
export function resetChatNotesForTest(): void {
  notes.clear();
  told();
}

/**
 * WHERE THE NOTE STANDS AMONG THE CHAT'S TURNS: the index of the turn it is drawn BEFORE, so `turns.length` is the foot
 * of the thread. A note stands after the last turn that began at or before it was filed, which is the turn the lane was
 * in when it filed it (a lane files a note as it ends its turn, so the note follows that turn's reply). A note older
 * than every turn drawn stands above them all; a note with no time, or a chat with no times, stands at the foot. A turn
 * with no stamp of its own takes no part in the reckoning and keeps its place.
 */
export function chatNoteSlot(turns: ReadonlyArray<{ startedAt: number | null }>, filedAt: number | null): number {
  if (filedAt === null || !Number.isFinite(filedAt)) return turns.length;
  let after = -1;
  let timed = false;
  turns.forEach((turn, i) => {
    if (turn.startedAt === null) return;
    timed = true;
    if (turn.startedAt <= filedAt) after = i;
  });
  if (!timed) return turns.length;
  return after + 1;
}
