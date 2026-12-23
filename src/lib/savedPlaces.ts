


/** One saved page: the address it opens and the title it was saved under. */
export interface SavedPlace { address: string; title: string }

/** Every browser's saved places, by view name. */
export type SavedPlaces = Record<string, SavedPlace[]>;

/** The most places one browser keeps. */
export const SAVED_PLACES_MAX = 200;

const NONE: readonly SavedPlace[] = [];
const VIEW_KEY = /^browser(-[a-z0-9_-]+)?$/;

/** The places of one browser, newest first (an empty list for a browser that saved none). */
export function savedOf(map: SavedPlaces, view: string): readonly SavedPlace[] {
  return Object.prototype.hasOwnProperty.call(map, view) ? map[view]! : NONE;
}

/** Whether the browser holds this exact address. */
export function isSaved(map: SavedPlaces, view: string, address: string): boolean {
  return savedOf(map, view).some((p) => p.address === address);
}

/** The map with this place at the top of the browser's list. An address already saved keeps one row, moved to the top
 *  with the new title. */
export function withSaved(map: SavedPlaces, view: string, place: SavedPlace): SavedPlaces {
  const rest = savedOf(map, view).filter((p) => p.address !== place.address);
  const list = [{ address: place.address, title: place.title }, ...rest].slice(0, SAVED_PLACES_MAX);
  return { ...map, [view]: list };
}

/** The map without this address in the browser's list; a list left empty is dropped. The same map comes back when the
 *  address was not saved. */
export function withoutSaved(map: SavedPlaces, view: string, address: string): SavedPlaces {
  if (!isSaved(map, view, address)) return map;
  const next: SavedPlaces = { ...map };
  const list = savedOf(map, view).filter((p) => p.address !== address);
  if (list.length === 0) delete next[view];
  else next[view] = list;
  return next;
}

function hostOf(address: string): string | null {
  try {
    const url = new URL(address);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.host : null;
  } catch {
    return null;
  }
}

/** The places an estate file holds, read defensively: a key that is not a browser's view name, a row that is not an http
 *  or https address with a text title, and a list left empty are dropped one by one, never the whole read. An empty
 *  title becomes the address's host. Each list is capped as a save is. */
export function readSavedPlaces(raw: unknown): SavedPlaces {
  const out: SavedPlaces = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [view, rows] of Object.entries(raw as Record<string, unknown>)) {
    if (!VIEW_KEY.test(view) || !Array.isArray(rows)) continue;
    const list: SavedPlace[] = [];
    for (const row of rows) {
      if (typeof row !== 'object' || row === null) continue;
      const r = row as Record<string, unknown>;
      if (typeof r.address !== 'string' || typeof r.title !== 'string') continue;
      const host = hostOf(r.address);
      if (host === null) continue;
      list.push({ address: r.address, title: r.title === '' ? host : r.title });
      if (list.length >= SAVED_PLACES_MAX) break;
    }
    if (list.length > 0) out[view] = list;
  }
  return out;
}

/** estate.json's savedPlaces, or null while no browser holds a row (the key is then not written at all, so an estate that
 *  never saved writes the file it always did). */
export function savedSavedPlaces(map: SavedPlaces): SavedPlaces | null {
  const out: SavedPlaces = {};
  for (const [view, list] of Object.entries(map)) {
    if (list.length > 0) out[view] = list.map((p) => ({ address: p.address, title: p.title }));
  }
  return Object.keys(out).length === 0 ? null : out;
}
