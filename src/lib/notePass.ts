


import { useSyncExternalStore } from 'react';
import { answerPath } from './replyGrammar';

/** The note being passed on: where it lives and the headline he saw. */
export interface PassNote {
  /** The box the note is on; empty is the workspace server. */
  host: string;
  /** The lane that filed it. */
  lane: string;
  /** Its file name inside that lane's folder of notes. */
  file: string;
  /** The note's headline, as its row shows it. */
  headline: string;
}

/** WHERE THE NOTE LIVES, as the lane can open it. A note on the workspace server is its own path there; a note on a
 *  client box names the box first, because the path is that box's, not the server's. */
export function passNotePath(note: Pick<PassNote, 'host' | 'lane' | 'file'>): string {
  const path = answerPath(note.lane, note.file);
  return note.host.trim() === '' ? path : `${note.host.trim()}:${path}`;
}

/**
 * THE ONE MESSAGE THE LANE RECEIVES: his line, an empty line, then the note's headline and its path, each on its own
 * line. With no line from him it is the headline and the path alone, so a note can be handed on without a word.
 */
export function passNoteText(line: string, note: PassNote): string {
  const said = line.trim();
  const tail = `${note.headline.trim()}\n${passNotePath(note)}`;
  return said === '' ? tail : `${said}\n\n${tail}`;
}

/* ---- THE PASS'S STATE ------------------------------------------------------------------------------------------------ */

/** A note in the air, following the pointer. */
export interface PassDrag {
  note: PassNote;
  x: number;
  y: number;
  /** The lane row under the pointer, by its seat id, or null over anything else. */
  lit: string | null;
}

/** The box open under a lane's row, for one note. */
export interface PassBoxOpen {
  /** The seat id of the lane row the note was dropped on. */
  seat: string;
  note: PassNote;
}

export interface PassState {
  drag: PassDrag | null;
  box: PassBoxOpen | null;
}

let state: PassState = { drag: null, box: null };
const listeners = new Set<() => void>();

function emit(): void {
  for (const listen of [...listeners]) listen();
}

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

/** The pass as it stands now. */
export function passState(): PassState {
  return state;
}

/** A note lifted, moved, or let go (null). */
export function setPassDrag(drag: PassDrag | null): void {
  if (drag === state.drag) return;
  state = { ...state, drag };
  emit();
}

/** A box opened under a row (dropped there), or put away (null). */
export function setPassBox(box: PassBoxOpen | null): void {
  if (box === state.box) return;
  state = { ...state, box };
  emit();
}

/** Back to nothing in the air and no box open. For tests. */
export function resetPassForTest(): void {
  state = { drag: null, box: null };
  emit();
}

/** What one lane row needs to know: is a note held over it, and is its box open (and for which note). */
export interface PassRow {
  lit: boolean;
  box: PassNote | null;
}

const NOTHING: PassRow = { lit: false, box: null };
const rowCache = new Map<string, PassRow>();

function rowOf(seat: string): PassRow {
  const lit = state.drag !== null && state.drag.lit === seat;
  const box = state.box !== null && state.box.seat === seat ? state.box.note : null;
  if (!lit && box === null) {
    rowCache.delete(seat);
    return NOTHING;
  }
  const was = rowCache.get(seat);
  if (was && was.lit === lit && was.box === box) return was;
  const next = { lit, box };
  rowCache.set(seat, next);
  return next;
}

/** One lane row's part of the pass. The row repaints only when that part changes, never on a pointer move. */
export function usePassRow(seat: string): PassRow {
  return useSyncExternalStore(subscribe, () => rowOf(seat), () => NOTHING);
}

/** The note in the air, for the layer that draws it under the pointer. */
export function usePassDrag(): PassDrag | null {
  return useSyncExternalStore(subscribe, () => state.drag, () => null);
}
