/* THE PICTURE A BROWSER KEEPS OF ITS PAGE, FOR THE CARD'S FLIP (browser build 1, step A2, 14 Oct 2026).
 *
 * The browser's page is a native view, and a native view cannot ride the card's move, so the view is hidden for the
 * whole of a move and a stand in is drawn in its place. The best stand in is a still picture of the page as it was the
 * moment before the card began to leave (lib/webTab `webTabStill`, spike S1). This module keeps that picture.
 *
 * AT MOST ONE PICTURE FOR EACH BROWSER VIEW, IN MEMORY ONLY. It is an object URL with the address the page stood at when
 * the picture was taken. A new picture revokes the old URL; a record that is dropped revokes its URL (lib/webTab's
 * watcher calls `dropStill` as a view closes); a fold that brings no picture drops the old one, so a stale picture of a
 * page he has since scrolled is never drawn. NOTHING HERE WRITES THE BYTES OR THE URL TO DISK, TO THE ESTATE FILE, TO A
 * LOG OR TO ANY OTHER WINDOW (S1's rule: the picture goes to the main window's own view and nowhere else). A log line
 * may carry a time and a byte count, and this module writes none.
 *
 * THE FOLD ASKS FIRST. A hidden view cannot be pictured, so the picture is asked for BEFORE the move's first frame,
 * while the card still stands at rest with the live view shown. The stage holds the move until this settles
 * (components/lanestage/LaneStage `StageSide.beforeLeave`), and this settles at the picture's answer or after
 * `STAGE_WEB_STILL_WAIT_MS`, whichever is first. A picture that answers late is dropped unread: the move has started and
 * the stand in is the plain surface.
 *
 * A PICTURE OF THE WINDOW NEVER CARRIES THIS PICTURE (step A2, retry 2, 14 Oct 2026). The kept picture is his page as
 * surely as the live view is: StageWeb draws it under the live view at rest and in the view's place through every move.
 * SIMUX's own window picture (lib/pty `captureWindowShot`, written to the app's data folder and possibly read by an agent)
 * lifts the live views off the window first (lib/webTab `coverTabsForCapture`), and lifts these pictures with them:
 * `liftStills` is called before the cover's settle wait, and while any lift stands `useKeptStill` answers null, so every
 * body draws its plain surface instead, at rest and mid fold alike. The cover's restore puts them back. A picture kept
 * while a lift stands is kept, and not drawn until the lift ends.
 *
 * THIS FILE IMPORTS NOTHING OF THE APP: the ask is handed in, so lib/webTab can import this file (to drop a picture as
 * its view closes, and to lift the pictures for a window picture) without a ring.
 */
import { useSyncExternalStore } from 'react';

/** How long a fold waits for the picture before the card moves without one, in milliseconds. */
export const STAGE_WEB_STILL_WAIT_MS = 120;

interface Kept {
  /** The object URL of the picture. */
  url: string;
  /** The address the page stood at when the picture was taken. */
  address: string;
}

const kept = new Map<string, Kept>();
const subs = new Set<() => void>();
/** Window pictures in flight (lib/webTab `coverTabsForCapture`): while this is above nought no picture is drawn. A count,
 *  not a flag, because two window pictures can overlap, and the first one's restore must not draw the pictures under the
 *  second. */
let lifts = 0;

function wake(): void {
  subs.forEach((cb) => cb());
}

function subscribe(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** The picture kept for `view` when the page is still at `address`, else null: a page that has moved on since is not
 *  the page in the picture. */
export function keptStill(view: string, address: string): string | null {
  const got = kept.get(view);
  return got !== undefined && got.address === address ? got.url : null;
}

/** React reader of `keptStill`, and the only one that draws: null while a window picture has the pictures lifted. The
 *  snapshot is a string or null, so a reader repaints only when its picture changes. */
export function useKeptStill(view: string, address: string): string | null {
  return useSyncExternalStore(subscribe, () => (lifts > 0 ? null : keptStill(view, address)), () => null);
}

/** Whether any picture is kept now, so may be drawn: a window picture waits for the window to redraw without it. */
export function anyStillKept(): boolean {
  return kept.size > 0;
}

/**
 * Take every kept picture off the window for a picture of the window: from now until the returned restore is called,
 * `useKeptStill` answers null and each body draws its plain surface. The restore is safe to call twice; only the first
 * call counts.
 */
export function liftStills(): () => void {
  lifts += 1;
  if (lifts === 1) wake();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    lifts -= 1;
    if (lifts === 0) wake();
  };
}

/** Forget `view`'s picture and revoke its URL. Nothing to do when none is kept. */
export function dropStill(view: string): void {
  const got = kept.get(view);
  if (got === undefined) return;
  kept.delete(view);
  URL.revokeObjectURL(got.url);
  wake();
}

/** Keep `blob` as `view`'s picture, taken at `address`, revoking the picture it replaces. */
export function keepStill(view: string, blob: Blob, address: string): void {
  const old = kept.get(view);
  kept.set(view, { url: URL.createObjectURL(blob), address });
  if (old !== undefined) URL.revokeObjectURL(old.url);
  wake();
}

/**
 * Ask for the picture of `view`'s live page, at `address`, for a fold about to begin. Resolves, and never rejects, at
 * the answer or after `wait` milliseconds. A picture that came is kept; none that came drops the old one. No address
 * means no page and nothing is asked.
 */
export async function askStillForFold(
  view: string,
  address: string,
  ask: (view: string) => Promise<Blob | null>,
  wait: number = STAGE_WEB_STILL_WAIT_MS,
): Promise<void> {
  if (address === '') {
    dropStill(view);
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), wait); });
    const blob = await Promise.race([ask(view).catch(() => null), late]);
    if (blob !== null) keepStill(view, blob, address); else dropStill(view);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Forget every picture, and any lift a test left standing. */
export function resetBrowserStillForTest(): void {
  for (const view of [...kept.keys()]) dropStill(view);
  if (lifts !== 0) { lifts = 0; wake(); }
}
