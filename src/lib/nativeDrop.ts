/* Native Finder drops.
 *
 * The defect this module exists for: a Tauri window handles OS drag-and-drop
 * natively, and while it does the webview never turns a Finder drop into a DOM
 * `dragover`/`drop`. Every HTML drop handler in the app was therefore dead in
 * the packaged build and perfect in a browser — which is exactly why round
 * after round of harness testing passed while dropping a file on the real app
 * did nothing at all: no adoption, and no rejection for a text file or an
 * oversized one either.
 *
 * The choice made here is to KEEP the native handler and listen to it, rather
 * than to switch it off and revive the DOM handlers. Two reasons, in this
 * order:
 *
 *   1. It leaves ONE native intake path. Tauri hands over PATHS, which is what
 *      the native picker already hands over, so a dropped file goes through
 *      `adoptImagePath` — the picker's own validation — and is copied into
 *      `images/` by the same estate write, with the same PATH in estate.json.
 *      Disabling the native handler would have given drops their own File-and-
 *      bytes route again, and two routes with one of them wired is the shape
 *      the defect had in the first place.
 *   2. macOS keeps its drag affordances (the badge, the copy cursor) when the
 *      native handler is the one seeing the drag.
 *
 * The DOM handlers stay for the browser harness, which has no native anything
 * and must still be able to take a picture as a data URL.
 *
 * A surface says where it is with a `data-drop-key` attribute and what to do
 * with an image result or raw paths by registering under the same key. The hit test is
 * `elementFromPoint`, so a drop is delivered to whatever is actually under the
 * pointer, including a terminal, an inspector plate, or a dialog tile.
 */

import { getCurrentWebview } from '@tauri-apps/api/webview';
import { failureText, reportFailure } from './alert';
import { adoptDroppedPaths, type AdoptedImage } from './images';
import { isTauri } from './pty';

/** The attribute a droppable surface marks itself with. Its value is the
 * registration key, so the element and the handler cannot drift apart. */
export const DROP_KEY_ATTR = 'data-drop-key';

/** What the window reports. Structurally Tauri's `DragDropEvent`, spelled here
 *  so tests can drive the handler without a webview. */
export type NativeDropEvent =
  | { type: 'enter' | 'over'; position: { x: number; y: number } }
  | { type: 'drop'; paths: string[]; position: { x: number; y: number } }
  | { type: 'leave' };

/**
 * The fields every droppable surface shares, whatever it then does with a drop.
 *
 * A surface is one of exactly two kinds, split on `kind` below, and that split
 * is the whole point of this shape. The surface used to carry a required image
 * `onResult` and an optional `onPaths`, and dispatch preferred paths whenever
 * both were present. That forced a raw-path consumer to hand in a dummy
 * `onResult` it could never receive, and it left "an image surface that also
 * takes paths" expressible in the type while meaning nothing at delivery.
 * Splitting on `kind` makes each surface declare the one arm it serves and
 * makes the other arm a compile error rather than dead ceremony.
 */
interface DropSurfaceBase {
  /** This surface's registration key and its `data-drop-key`. */
  key: string;
  /** Hover feedback. Called with false on leave, on drop, and when the pointer
   *  moves off this surface onto another. */
  onOver: (over: boolean) => void;
}

/** A surface that STORES a picture. The drop is run through image adoption and
 *  the one verdict, a path to store or a reason to show, comes back on
 *  `onResult`. The avatar plates and the dialog logo tiles are these. */
export interface ImageDropSurface extends DropSurfaceBase {
  kind: 'image';
  /** The one answer a drop produces: a value to store, or a reason to show. */
  onResult: (result: AdoptedImage) => void;
}

/**
 * A surface that takes the drop's PATHS raw, bypassing image adoption entirely.
 *
 * The image kind above is for surfaces that STORE a picture. A composer
 * forwards files to a lane host, while a terminal types Mac paths into its
 * input. Both accept any type and several paths at once. Routing either
 * through `adoptDroppedPaths` would refuse a PDF as "not an image" and refuse
 * two files as "drop one image". Those rules are correct for an avatar tile
 * and wrong for raw-path consumers. A paths surface owns everything after the
 * paths; no image verdict is ever produced for its drops.
 */
export interface PathsDropSurface extends DropSurfaceBase {
  kind: 'paths';
  onPaths: (paths: string[]) => void;
}

/** A droppable surface is exactly one kind. Delivery switches on `kind` and is
 *  exhaustive, so a third kind added here cannot be forgotten at the dispatch. */
export type DropSurface = ImageDropSurface | PathsDropSurface;



export function droppedPathsInput(paths: string[]): string {
  const present = paths.filter((path) => path.length > 0);
  const words = present.map((path) => `'${path.replace(/'/g, "'\\''")}'`);
  return words.length > 0 ? `${words.join(' ')} ` : '';
}

const surfaces = new Map<string, DropSurface>();

/** Register a droppable surface. Returns the unregister — call it on unmount,
 *  or a closed dialog goes on claiming drops. */
export function registerDropSurface(surface: DropSurface): () => void {
  surfaces.set(surface.key, surface);
  return () => {
    if (surfaces.get(surface.key) === surface) surfaces.delete(surface.key);
  };
}

/**
 * The element under the point the window reported.
 *
 * The units are the one thing here that had to be measured rather than read.
 * Tauri types the position as PHYSICAL, and on macOS the packaged app reports
 * the webview's own CSS-pixel space instead: a drop on the 96px inspector plate
 * of a 1440×900 window on a 2× display arrived as `1272,168` — the plate's CSS
 * position — with `devicePixelRatio` 2 and `innerWidth` 1440. Dividing that by
 * the ratio landed on the header, a quarter of the window away, which is why
 * the first cut of this fix still dropped nothing.
 *
 * So the point is used as reported. The scaled retry is the safety net for the
 * other reading: `elementFromPoint` answers null only for a point OUTSIDE the
 * viewport, which a real drop into this window can never be in CSS pixels but
 * very often is in physical ones. Nothing is guessed — each branch is the only
 * interpretation left standing.
 */
function elementAt(position: { x: number; y: number }): Element | null {
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  return (
    document.elementFromPoint(position.x, position.y)
    ?? document.elementFromPoint(position.x / ratio, position.y / ratio)
  );
}

/** The surface under a reported window position, or null. */
function surfaceAt(position: { x: number; y: number }): DropSurface | null {
  if (typeof document === 'undefined' || !document.elementFromPoint) return null;
  const el = elementAt(position);
  const host = el && 'closest' in el ? el.closest(`[${DROP_KEY_ATTR}]`) : null;
  const key = host?.getAttribute(DROP_KEY_ATTR);
  return key ? surfaces.get(key) ?? null : null;
}

/** The surface currently lit up, so exactly one is, and so it can be turned
 *  off from a `leave` that carries no position. */
let hot: DropSurface | null = null;

function light(next: DropSurface | null): void {
  if (hot === next) return;
  hot?.onOver(false);
  hot = next;
  hot?.onOver(true);
}

/** Every drop currently registered is released — used when the listener stops
 *  and by tests, so no highlight outlives its window. */
export function clearDropHighlight(): void {
  light(null);
}

/**
 * One native drag-drop event, delivered.
 *
 * Exported for tests and for `startNativeDrop` alike: this is the whole
 * behaviour, and the subscription below is only the wiring that feeds it.
 */
export async function handleNativeDrop(event: NativeDropEvent): Promise<void> {
  if (event.type === 'leave') {
    light(null);
    return;
  }
  const target = surfaceAt(event.position);
  if (event.type !== 'drop') {
    light(target);
    return;
  }
  light(null);
  // An unregistered patch of the terminal, rail or bar is not for us. Nothing
  // is stored and nothing is claimed for a gesture with no declared target.
  if (!target) return;
  // Exhaustive on the surface's kind, so a paths consumer never runs the image
  // pipeline and a picture tile never sees a raw path. The empty-entry filter
  // stays on the paths arm alone: the OS pads a drop with blank entries, and
  // only the raw consumer would see them, since image adoption refuses an empty
  // drop on its own. A kind added to the union without an arm here fails to
  // compile at the never assignment rather than silently doing nothing.
  switch (target.kind) {
    case 'image':
      target.onResult(await adoptDroppedPaths(event.paths));
      return;
    case 'paths':
      target.onPaths(event.paths.filter((path) => path.length > 0));
      return;
    default: {
      const unreached: never = target;
      return unreached;
    }
  }
}

/**
 * Subscribe the window's native drag-drop to the surfaces above.
 *
 * Started once, from the shell. Outside the Tauri shell there is no webview to
 * ask and the DOM handlers are the live ones, so this is a no-op there.
 */
export function startNativeDrop(): () => void {
  if (!isTauri()) return () => undefined;
  let live = true;
  let stop: (() => void) | null = null;
  void getCurrentWebview()
    .onDragDropEvent((event) => {
      void handleNativeDrop(event.payload as NativeDropEvent);
    })
    .then((unlisten) => {
      if (live) stop = unlisten;
      else unlisten();
    })
    .catch((err: unknown) => {
      // Said out loud. A drop that does nothing is indistinguishable from a
      // tile that is broken, and this app has already shipped that once: the
      // operator gets told that dropping is off for this run and that the tile
      // still takes a picked file.
      reportFailure(
        'SIMUX cannot receive dropped files this session. Click a tile to pick an image instead.',
        failureText(err),
        true,
      );
    });
  return () => {
    live = false;
    light(null);
    stop?.();
  };
}
