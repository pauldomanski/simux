

import { useSyncExternalStore } from 'react';

/** One note by its box, lane and file (the shape lib/stageNote's note and lib/noteThread's note both carry). */
export interface PinNote {
  host: string;
  lane: string;
  file: string;
}

/** A pinned note, when he pinned it, and the files of its earlier versions the pin followed it from, oldest first
 *  (lib/notePinFollow). */
export interface Pinned extends PinNote {
  at: number;
  was?: readonly string[];
  /** The question line its row was listed under, kept so a newer filing of the same answer is still found once the old
   *  file has gone from the listing. */
  question?: string;
}

const STORE_KEY = 'simux.notePin.v1';
/** More than he would ever keep pinned; the oldest go first past it. */
const PINS_KEPT = 50;

let pins: Pinned[] = [];
let keys = new Set<string>();
let loaded = false;
let stamp = 0;
const listeners = new Set<() => void>();

/** A note's key: its box, lane and file (the same key lib/noteThread and lib/pageChatFold keep a note by). */
export function pinKey(note: PinNote): string {
  return `${note.host}\u0000${note.lane}\u0000${note.file}`;
}

function told(): void {
  stamp += 1;
  for (const listen of listeners) listen();
}

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

function settle(next: Pinned[]): void {
  pins = next;
  keys = new Set(next.map(pinKey));
}

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    const text = window.localStorage.getItem(STORE_KEY);
    if (text === null) return;
    const kept = JSON.parse(text) as unknown;
    if (!Array.isArray(kept)) return;
    const seen = new Set<string>();
    const next: Pinned[] = [];
    for (const one of kept as Partial<Pinned>[]) {
      if (typeof one?.host !== 'string' || typeof one.lane !== 'string' || typeof one.file !== 'string') continue;
      const was = Array.isArray(one.was) ? one.was.filter((f): f is string => typeof f === 'string') : [];
      const note: Pinned = {
        host: one.host, lane: one.lane, file: one.file, at: typeof one.at === 'number' ? one.at : 0,
        ...(was.length > 0 ? { was } : {}), ...(typeof one.question === 'string' ? { question: one.question } : {}),
      };
      const key = pinKey(note);
      if (seen.has(key)) continue;
      seen.add(key);
      next.push(note);
    }
    settle(next);
  } catch {
    /* Nothing kept, or nothing readable: no pins. */
  }
}

function save(): void {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(pins.slice(Math.max(0, pins.length - PINS_KEPT))));
  } catch {
    /* No storage here: the pins still hold for this run. */
  }
}

/** IS THIS NOTE PINNED? The one predicate the Escape ladder reads (lib/chatHome): pass what lib/stageNote `stageNoteOf`
 *  answers, or any note by its box, lane and file; null is never pinned. */
export function isNotePinned(note: PinNote | null | undefined): boolean {
  if (note === null || note === undefined) return false;
  load();
  return keys.has(pinKey(note));
}

/** The pinned notes, in the order he pinned them. */
export function pinnedNotes(): readonly Pinned[] {
  load();
  return pins;
}

/** Pin a note: it goes last in the order. A note already pinned keeps its place. */
export function pinNote(note: PinNote, at = Date.now()): void {
  load();
  if (keys.has(pinKey(note))) return;
  settle([...pins, { host: note.host, lane: note.lane, file: note.file, at }]);
  save();
  told();
}

/** Unpin a note. True when it was pinned. */
export function unpinNote(note: PinNote): boolean {
  load();
  const key = pinKey(note);
  if (!keys.has(key)) return false;
  settle(pins.filter((one) => pinKey(one) !== key));
  save();
  told();
  return true;
}

/** How long the tick under his pointer files nothing after a press on the pin: as a note unpins its tick comes back in
 *  the very place the pin stood, so a double press must never put the note away (demos/note-pin.html, B). */
export const PIN_TICK_GUARD_MS = 600;
const pressedAt = new Map<string, number>();

/** His press on the pin: pinned, it unpins; else it pins. Answers whether the note is pinned now. */
export function toggleNotePin(note: PinNote, at = Date.now()): boolean {
  pressedAt.set(pinKey(note), at);
  if (unpinNote(note)) return false;
  pinNote(note);
  return true;
}

/** Was the pin of this note pressed just now ({@link PIN_TICK_GUARD_MS})? Its tick files nothing until then. */
export function pinJustPressed(note: PinNote, now = Date.now()): boolean {
  const at = pressedAt.get(pinKey(note));
  return at !== undefined && now - at < PIN_TICK_GUARD_MS;
}

/**
 * A PIN FOLLOWS ITS NOTE'S NEWER VERSION (lib/notePinFollow): it moves to `to` in its own place in the order, keeps when he
 * pinned it, and adds the old file to the versions it came from. When `to` is pinned already the old pin just goes.
 * Answers whether anything moved.
 */
export function movePin(from: PinNote, to: PinNote): boolean {
  load();
  const fromKey = pinKey(from);
  const toKey = pinKey(to);
  if (fromKey === toKey || !keys.has(fromKey)) return false;
  if (keys.has(toKey)) {
    settle(pins.filter((one) => pinKey(one) !== fromKey));
  } else {
    settle(pins.map((one) => (pinKey(one) !== fromKey ? one : {
      host: to.host, lane: to.lane, file: to.file, at: one.at, was: [...(one.was ?? []), one.file].slice(-PINS_KEPT),
      ...(one.question === undefined ? {} : { question: one.question }),
    })));
  }
  save();
  told();
  return true;
}

/** THE QUESTION LINE EACH LISTED PINNED NOTE WEARS, kept on its pin (lib/notePinFollow reads it once its file is gone).
 *  `listed` maps a pin's key to its row's question line. Answers whether any pin changed. */
export function notePinQuestions(listed: ReadonlyMap<string, string>): boolean {
  load();
  let changed = false;
  const next = pins.map((one) => {
    const question = listed.get(pinKey(one));
    if (question === undefined || question === one.question) return one;
    changed = true;
    return { ...one, question };
  });
  if (!changed) return false;
  settle(next);
  save();
  told();
  return true;
}

/** The files of the earlier versions a pinned note's pin followed it from, oldest first; none for a note not pinned. */
export function pinnedEarlier(note: PinNote): readonly string[] {
  load();
  const key = pinKey(note);
  return pins.find((one) => pinKey(one) === key)?.was ?? NO_FILES;
}
const NO_FILES: readonly string[] = [];

/**
 * A PIN WHOSE NOTE'S FILE IS GONE IS DROPPED QUIETLY. `listed` is every note a read listed; `wholeHosts` the boxes whose
 * read was whole (read fresh, nothing refused, under the listing's cap), the only ones whose silence about a note says
 * its file is gone. Answers whether any pin was dropped.
 */
export function dropGonePins(listed: readonly PinNote[], wholeHosts: ReadonlySet<string>): boolean {
  load();
  if (pins.length === 0) return false;
  const here = new Set(listed.map(pinKey));
  const next = pins.filter((one) => !wholeHosts.has(one.host) || here.has(pinKey(one)));
  if (next.length === pins.length) return false;
  settle(next);
  save();
  told();
  return true;
}

/** The pinned notes, kept current. */
export function usePinnedNotes(): readonly Pinned[] {
  useSyncExternalStore(subscribe, () => stamp, () => stamp);
  return pinnedNotes();
}

/** Whether one note is pinned, kept current; the snapshot is this note's own yes or no, so a pin that moves draws again
 *  only its own row. */
export function useNotePinned(note: PinNote | null): boolean {
  const key = note === null ? null : pinKey(note);
  const read = (): boolean => {
    if (key === null) return false;
    load();
    return keys.has(key);
  };
  return useSyncExternalStore(subscribe, read, read);
}

/** Back to the window's first state, for a test. Storage is the caller's to clear. */
export function resetNotePinsForTest(): void {
  settle([]);
  pressedAt.clear();
  loaded = false;
  told();
}
