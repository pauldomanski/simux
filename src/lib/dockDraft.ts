


import type { PastedPill } from './pastedPill';

export type DockAttachmentState = 'uploading' | 'uploaded' | 'refused';

/** One dropped or picked file, through its whole life on this surface. */
export interface DockFile {
  id: number;
  /** The file's own name, for the chip. */
  name: string;
  localPath?: string;
  image?: boolean;
  size?: number;
  state: DockAttachmentState;
  /** The path ON THE LANE HOST, the only path a message may reference. */
  remotePath: string | null;
  /** The app owned refusal sentence, when there is one. */
  failure: string | null;
  /** Bytes taken so far and the file's size, while it uploads. */
  sent?: number;
  total?: number;
}

/** One pasted or dropped picture, drawn as a thumbnail pill. */
export interface DockPasted extends PastedPill {
  name: string;
  localPath?: string;
  size?: number;
  state: DockAttachmentState;
  failure?: string;
}

/** Everything the field holds for one draft besides its words. */
export interface DockAttachments {
  /** Which side the paths were made for. See the header. */
  route: string;
  pasted: DockPasted[];
  files: DockFile[];
}

export type DockListName = 'pasted' | 'files';

type ListOf<K extends DockListName> = DockAttachments[K];

export type DockListChange<K extends DockListName> =
  | ListOf<K>
  | ((held: ListOf<K>) => ListOf<K>);

/** The route a draft's attachments are made for: the lane's host and name,
 *  and whether its paths live on that host or on this Mac. The dock and a
 *  cancelled reply (lib/queuedReplyActions) both key by this one rule. */
export function dockAttachRoute(host: string, lane: string, remote: boolean): string {
  return `${host}\u0000${lane}\u0000${remote ? 'remote' : 'mac'}`;
}

/** The held attachments for this route, or null when there are none for it. */
export function liveDockAttachments(
  held: DockAttachments | undefined, route: string,
): DockAttachments | null {
  return held && held.route === route ? held : null;
}

/**
 * The next map after one list of one draft changes.
 *
 * A write made for another route than the one held treats the held lists as
 * empty: those paths belong to a side this pane no longer reaches. So a late
 * upload for the old route maps over nothing and lands nowhere, and a fresh
 * attachment starts a clean draft for the new one. `stale` receives the
 * pictures that were dropped that way, so the caller can give their
 * thumbnails back.
 *
 * A draft left with no attachments leaves the map, so an emptied lane holds
 * nothing and the map never grows with lanes he merely visited.
 */
export function changeDockList<K extends DockListName>(
  all: Readonly<Record<string, DockAttachments>>,
  key: string,
  route: string,
  list: K,
  change: DockListChange<K>,
  stale?: (dropped: DockPasted[]) => void,
): Record<string, DockAttachments> {
  const held = all[key];
  const live = liveDockAttachments(held, route);
  const base: DockAttachments = live ?? { route, pasted: [], files: [] };
  const before = base[list];
  const after = typeof change === 'function'
    ? (change as (held: ListOf<K>) => ListOf<K>)(before)
    : change;
  if (after === before && live) return all as Record<string, DockAttachments>;
  /* A write for another route that adds nothing is a late answer for a side
   * this draft has left, or a clear of lists that are already absent. Either
   * way it must not touch what the draft holds for the side it is on now. */
  if (held && !live && after.length === 0) return all as Record<string, DockAttachments>;
  if (held && !live) stale?.(held.pasted);
  const next: DockAttachments = { ...base, [list]: after };
  const out = { ...all };
  if (next.pasted.length === 0 && next.files.length === 0) delete out[key];
  else out[key] = next;
  return out;
}

/* WHERE THE CARET STOOD in each draft, by the same key. Session memory only,
 * bounded so a long day of lanes cannot grow it: the oldest draft's caret is
 * the one forgotten, and a forgotten caret lands at the end of the words,
 * which is where a controlled field puts it anyway. */
const CARET_CAP = 128;
const carets = new Map<string, number>();

/** Remember where the caret stands in this draft. */
export function rememberDockCaret(key: string, at: number): void {
  if (!Number.isInteger(at) || at < 0) return;
  carets.delete(key);
  carets.set(key, at);
  while (carets.size > CARET_CAP) {
    const oldest = carets.keys().next().value;
    if (oldest === undefined) break;
    carets.delete(oldest);
  }
}

/** Where to put the caret back in a draft of this length, or null for none
 *  remembered. Clamped, because the words may have changed since. */
export function recallDockCaret(key: string, length: number): number | null {
  const at = carets.get(key);
  return at === undefined ? null : Math.min(at, length);
}

/** Tests only. */
export function resetDockCaretsForTest(): void {
  carets.clear();
}
