


import { useStore } from '../store/useStore';

/** Where he stood in a document: scroll across and down in points, and a PDF's zoom (absent for a document with none). */
export interface DocPlace {
  x: number;
  y: number;
  zoom?: number;
}

/** One kept place: the document's key and where he stood. */
export interface DocPlaceRow {
  key: string;
  place: DocPlace;
}

/** The places kept, oldest first. Never mutated: a change is a new list, or the same list when nothing moved. */
export type DocPlaces = readonly DocPlaceRow[];

/** The row estate.json carries: key, across, down and, for a zoomed PDF, its zoom. */
export interface SavedDocPlace {
  k: string;
  x: number;
  y: number;
  z?: number;
}

/** The most documents whose place is kept. */
export const DOC_PLACE_CAP = 200;

/** How often a place is saved while he scrolls, in ms (at most). */
export const DOC_PLACE_SAVE_MS = 250;



export const DOC_PLACE_RESTORE_MS = 50;

/** The largest scroll offset taken as a number: nothing a real document reaches, and a bound for a mangled message. */
const MAX_OFFSET = 10_000_000;

export const NO_DOC_PLACES: DocPlaces = [];

export type DocKind = 'page' | 'file' | 'pdf';

/** The key a place is kept by: the lane's scope (its box and lane, or none outside a lane), the kind of document and its
 *  path. A page is named by its path and never its sha. */
export function docPlaceKey(scope: string, kind: DocKind, path: string): string {
  return `${scope}\u0000${kind}\u0000${path}`;
}

function whole(n: number): number {
  return Number.isFinite(n) ? Math.min(MAX_OFFSET, Math.max(0, Math.round(n))) : 0;
}

/** A place with whole, bounded numbers and a zoom to three places, or null for the very top of a document. */
export function cleanPlace(place: DocPlace): DocPlace | null {
  const x = whole(place.x);
  const y = whole(place.y);
  const zoom = place.zoom !== undefined && Number.isFinite(place.zoom) && place.zoom > 0 && Math.abs(place.zoom - 1) > 0.0005
    ? Math.round(place.zoom * 1000) / 1000
    : undefined;
  if (x === 0 && y === 0 && zoom === undefined) return null;
  return zoom === undefined ? { x, y } : { x, y, zoom };
}

function samePlace(a: DocPlace, b: DocPlace): boolean {
  return a.x === b.x && a.y === b.y && a.zoom === b.zoom;
}

/** Where he left this document, or null. */
export function placeIn(places: DocPlaces, key: string): DocPlace | null {
  for (let i = places.length - 1; i >= 0; i -= 1) {
    if (places[i]!.key === key) return places[i]!.place;
  }
  return null;
}

/**
 * KEEP A PLACE. The document moves to the newest end; the list is capped at {@link DOC_PLACE_CAP} by dropping the oldest;
 * a place at the very top forgets the document. The same list comes back when nothing changed.
 */
export function keepPlace(places: DocPlaces, key: string, place: DocPlace): DocPlaces {
  const next = cleanPlace(place);
  const at = places.findIndex((row) => row.key === key);
  if (next === null) return at < 0 ? places : places.filter((row) => row.key !== key);
  if (at >= 0 && at === places.length - 1 && samePlace(places[at]!.place, next)) return places;
  const rest = at < 0 ? places : places.filter((row) => row.key !== key);
  const grown = [...rest, { key, place: next }];
  return grown.length > DOC_PLACE_CAP ? grown.slice(grown.length - DOC_PLACE_CAP) : grown;
}

/** estate.json's rows for the places kept, or undefined while there are none (the key is then not written at all). */
export function savedDocPlaces(places: DocPlaces): SavedDocPlace[] | undefined {
  if (places.length === 0) return undefined;
  return places.map((row) => ({
    k: row.key, x: row.place.x, y: row.place.y, ...(row.place.zoom === undefined ? {} : { z: row.place.zoom }),
  }));
}

/** The places an estate file holds, oldest first, read defensively: a mangled row costs that row, a mangled list the
 *  list, and never the read. Capped as a save is. */
export function readDocPlaces(value: unknown): DocPlaces {
  if (!Array.isArray(value)) return NO_DOC_PLACES;
  let out: DocPlaces = NO_DOC_PLACES;
  for (const row of value) {
    if (typeof row !== 'object' || row === null) continue;
    const r = row as Record<string, unknown>;
    if (typeof r.k !== 'string' || r.k === '' || typeof r.x !== 'number' || typeof r.y !== 'number') continue;
    const zoom = typeof r.z === 'number' ? r.z : undefined;
    out = keepPlace(out, r.k, { x: r.x, y: r.y, ...(zoom === undefined ? {} : { zoom }) });
  }
  return out;
}

/* ---- the frame's side of the talk ------------------------------------------------------------------------------------ */

/** What a page's forwarder posts to its parent as he scrolls: `simux:place:<x>,<y>`. Numbers only. */
export const PLACE_TAG = 'simux:place:';
/** What the app posts to a frame to scroll it once: `simux:placeto:<x>,<y>`. */
export const PLACETO_TAG = 'simux:placeto:';
/** What the frame posts when it has scrolled there. */
export const PLACED_TAG = 'simux:placed';

const NUMBERS = /^(\d{1,8}),(\d{1,8})$/;

/** The two numbers of `simux:place:<x>,<y>`, or null for anything else (a message with anything but two whole numbers is
 *  ignored). */
export function parsePlace(data: unknown): { x: number; y: number } | null {
  if (typeof data !== 'string' || !data.startsWith(PLACE_TAG)) return null;
  const m = NUMBERS.exec(data.slice(PLACE_TAG.length));
  if (m === null) return null;
  return { x: whole(Number(m[1])), y: whole(Number(m[2])) };
}

/** The message that scrolls a frame to a place. */
export function placetoMessage(place: DocPlace): string {
  return `${PLACETO_TAG}${whole(place.x)},${whole(place.y)}`;
}

/* ---- the two hands on the store -------------------------------------------------------------------------------------- */

/** Where he left this document, read from the store. */
export function readDocPlace(key: string): DocPlace | null {
  return placeIn(useStore.getState().docPlaces, key);
}

/** Keep where he stands in this document, in the store (and so, behind its save, in estate.json). */
export function writeDocPlace(key: string, place: DocPlace): void {
  const was = useStore.getState().docPlaces;
  const next = keepPlace(was, key, place);
  if (next !== was) useStore.getState().setDocPlaces(next);
}

/**
 * A SAVER FOR ONE DOCUMENT: `push` holds the newest place and writes it at most every {@link DOC_PLACE_SAVE_MS}, the
 * last one included; `flush` writes what is held at once (the piece unmounting); `stop` drops it unwritten.
 */
export function docPlaceSaver(
  key: string,
  write: (key: string, place: DocPlace) => void = writeDocPlace,
  every = DOC_PLACE_SAVE_MS,
): { push: (place: DocPlace) => void; flush: () => void; stop: () => void } {
  let held: DocPlace | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastWrite = Number.NEGATIVE_INFINITY;
  const out = (): void => {
    if (timer !== null) { clearTimeout(timer); timer = null; }
    if (held === null) return;
    const place = held;
    held = null;
    lastWrite = Date.now();
    write(key, place);
  };
  return {
    push(place) {
      held = place;
      if (timer !== null) return;
      const wait = Math.max(0, lastWrite + every - Date.now());
      if (wait === 0) out();
      else timer = setTimeout(out, wait);
    },
    flush: out,
    stop() {
      if (timer !== null) { clearTimeout(timer); timer = null; }
      held = null;
    },
  };
}
