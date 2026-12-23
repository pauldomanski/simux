

import { useEffect, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react';

/** The note a place belongs to: its box, lane and file, as the stage and the inbox name it. */
export interface NoteOf {
  host: string;
  lane: string;
  file: string;
}

export interface NotePlace {
  /** What scrolled in the opened note, by its place in the sheet's own tree, and how far down. */
  scroll?: { place: string; top: number };
  /** A report on the stage: the reader of its page, or the page exactly as the lane made it. */
  face?: 'reader' | 'original';
  tile?: number;
  steps?: readonly number[];
  /** The film or sound in the opened note, by its place in the sheet's own tree, and the second it stood at. */
  second?: { place: string; at: number };
  address?: string;
  firstOpened?: number;
}

/** How many notes' places are held at once: well above what he opens in a day, small enough never to be what grows. */
export const NOTE_PLACE_CAP = 160;

const EMPTY: NotePlace = Object.freeze({});

let places = new Map<string, NotePlace>();
let stamp = 0;
const listeners = new Set<() => void>();

/** The one key of a note: its box, lane and file. Never the moment it opened. */
export function noteKey(of: NoteOf): string {
  return `${of.host}\u0000${of.lane}\u0000${of.file}`;
}

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

/** What a note keeps, or nothing for a note never opened here. */
export function notePlace(of: NoteOf): NotePlace {
  return places.get(noteKey(of)) ?? EMPTY;
}

/** Two kept values are the same: equal, or lists or records whose parts are equal. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => v === b[i]);
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length
      && ka.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
  }
  return false;
}

/** Keep part of a note's place. The same values again tell nobody; a change moves the note to the newest end, and the
 *  oldest go when the memory is full. `quiet` keeps it without telling anyone (a scroll, kept on every wheel turn). */
export function keepNotePlace(of: NoteOf, change: Partial<NotePlace>, quiet = false): void {
  const key = noteKey(of);
  const was = places.get(key) ?? EMPTY;
  const next: NotePlace = { ...was, ...change };
  const same = (Object.keys(change) as (keyof NotePlace)[]).every((name) => sameValue(was[name], next[name]));
  if (same && places.has(key)) return;
  places.delete(key);
  places.set(key, next);
  while (places.size > NOTE_PLACE_CAP) {
    const oldest = places.keys().next().value;
    if (oldest === undefined) break;
    places.delete(oldest);
  }
  if (quiet) return;
  stamp += 1;
  for (const listen of listeners) listen();
}

/** The first moment this note opened here, kept from its first opening on: `at` is this opening's moment. */
export function firstOpenedAt(of: NoteOf, at: number): number {
  const kept = notePlace(of).firstOpened;
  if (kept !== undefined && kept <= at) return kept;
  keepNotePlace(of, { firstOpened: at }, true);
  return at;
}

/** A note's place, kept current. */
export function useNotePlace(of: NoteOf | null): NotePlace {
  useSyncExternalStore(subscribe, () => stamp, () => stamp);
  return of === null ? EMPTY : notePlace(of);
}

/** THE TILE IN FRONT OF AN EVAL, KEPT BY THE NOTE: the tile he left it on when it opens again, else `first()`. `target`
 *  is the eval's reply target (its note is the file). */
export function useKeptTile(
  target: { host: string; lane: string; note: string },
  first: () => number,
  /** How many places the round has: a kept tile past them (a note refiled with fewer) opens at `first()` instead. */
  count: number,
): [number, Dispatch<SetStateAction<number>>] {
  const [at, setAt] = useState<number>(() => {
    const kept = notePlace({ host: target.host, lane: target.lane, file: target.note }).tile;
    return kept !== undefined && Number.isInteger(kept) && kept >= 0 && kept < count ? kept : first();
  });
  useEffect(() => {
    keepNotePlace({ host: target.host, lane: target.lane, file: target.note }, { tile: at }, true);
  }, [target.host, target.lane, target.note, at]);
  return [at, setAt];
}

/* ---- WHICH NOTE LAST SENT EACH LANE BROWSER SOMEWHERE (lib/noteFold) --------------------------------------------------
 * The lane's browser is one view per project, so the website a note opened is remembered by the view, and coming back to
 * that note sends the browser nowhere: the page he walked to stays. Kept here, beside each note's place. */
const browserNotes = new Map<string, string>();

/** The note (its {@link noteKey}) that last sent the browser named `view` somewhere, or undefined. */
export function browserNoteOf(view: string): string | undefined {
  return browserNotes.get(view);
}

/** That note now has the browser named `view`. */
export function keepBrowserNote(view: string, key: string): void {
  browserNotes.set(view, key);
}

/** Forget every place, and which note had each browser, for a test. */
export function resetNotePlacesForTest(): void {
  browserNotes.clear();
  places = new Map();
  stamp += 1;
  for (const listen of listeners) listen();
}
