

import { getCurrentWindow } from '@tauri-apps/api/window';

/** Five minutes with no focus event and no input. */
export const BACKGROUND_AFTER_MS = 5 * 60_000;

/** In background, a read faster than this that reads only this Mac reads at most once per this many ms. */
export const BACKGROUND_READ_MS = 10_000;

/** In background, a read faster than {@link BACKGROUND_READ_MS} that crosses to a host reads at most once per this
 *  many ms. Thirty seconds is what brings ten background minutes to a fifth of the host commands (acceptance 6): the
 *  minute floor alone left about 190 of the base's 712, and twenty seconds about 140, too close to the line. */
export const BACKGROUND_HOST_READ_MS = 30_000;

/** In background, a read from {@link BACKGROUND_READ_MS} up to this reads at most once per this many ms; a slower
 *  read keeps its own interval (the lead's ruling, 7 Oct). */
export const BACKGROUND_MINUTE_MS = 60_000;

/** Where a periodic read goes: across to a host (ssh or mosh, through a Tauri command), or only into this Mac. */
export type ReadReach = 'host' | 'local';

/** The input this page counts. Each is a person's own act on this window. */
const INPUT_EVENTS = ['keydown', 'pointerdown', 'wheel'] as const;

let background = false;
let lastActive = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let stopArmed: (() => void) | null = null;
/** Bumped by every arm and stop, so a Tauri listener that lands after a stop removes itself. */
let run = 0;
const listeners = new Set<(inBackground: boolean) => void>();
const deliveryWatches = new Set<() => Iterable<string>>();

/** True while nobody has focused or touched this window for five minutes. */
export function isBackground(): boolean {
  return background;
}

/**
 * The least time between two reads in background, for a periodic read whose own interval is `every`. A read slower
 * than a minute keeps its own; a read from ten seconds up to a minute reads once a minute; a faster read waits thirty
 * seconds if it crosses to a host and ten if it reads only this Mac. A read says which it is; the default is a host,
 * so a read that forgets to say is slowed the most rather than the least.
 */
export function backgroundGap(every: number, reach: ReadReach = 'host'): number {
  if (every >= BACKGROUND_MINUTE_MS) return every;
  if (every >= BACKGROUND_READ_MS) return BACKGROUND_MINUTE_MS;
  return reach === 'host' ? BACKGROUND_HOST_READ_MS : BACKGROUND_READ_MS;
}

/** The interval a periodic read runs at now: its own in the foreground, {@link backgroundGap} in background. */
export function cadenceFor(every: number, reach: ReadReach = 'host'): number {
  return background ? backgroundGap(every, reach) : every;
}

/**
 * May a periodic read whose own interval is `every`, and which last read at `lastReadAt`, read on this tick? Always in
 * the foreground and always for a read slower than a minute; in background any other read waits until
 * {@link backgroundGap} has passed since its last read. A gate rather than a new timer, so a foreground clock is
 * exactly the clock it was before this module.
 */
export function backgroundAllows(
  lastReadAt: number,
  every: number,
  now: number = Date.now(),
  reach: ReadReach = 'host',
): boolean {
  if (!background) return true;
  const gap = backgroundGap(every, reach);
  if (gap <= every) return true;
  return now - lastReadAt >= gap;
}

/** Hear every change: true when background begins, false when it ends. Returns the stop. */
export function onBackgroundChange(listener: (inBackground: boolean) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Hear the moment background ends, which is the moment every read for what is on screen goes out at once. */
export function onBackgroundEnd(listener: () => void): () => void {
  return onBackgroundChange((inBackground) => { if (!inBackground) listener(); });
}

function tell(): void {
  for (const listener of [...listeners]) {
    try {
      listener(background);
    } catch {
      /* One read that throws must not cost every other read its return. */
    }
  }
}

/** The timer from the last activity has run out: background, unless activity came since. */
function due(): void {
  timer = null;
  const idle = Date.now() - lastActive;
  if (idle < BACKGROUND_AFTER_MS) {
    timer = setTimeout(due, BACKGROUND_AFTER_MS - idle);
    return;
  }
  if (background) return;
  background = true;
  tell();
}

/** A focus event or an input: the whole of a listener, with no event read. */
function noteActive(): void {
  lastActive = Date.now();
  if (timer === null) timer = setTimeout(due, BACKGROUND_AFTER_MS);
  if (!background) return;
  background = false;
  tell();
}

/**
 * Arm the listeners for the life of the window. Idempotent; armed in every window role, every edition and every
 * instance. Returns the stop, which removes every listener and leaves the app in the foreground.
 */
export function armBackgroundCadence(): () => void {
  if (stopArmed) return stopArmed;
  if (typeof window === 'undefined') return () => undefined;
  const mine = ++run;
  lastActive = Date.now();
  background = false;
  timer = setTimeout(due, BACKGROUND_AFTER_MS);
  const stops: Array<() => void> = [];
  for (const type of INPUT_EVENTS) {
    window.addEventListener(type, noteActive, { capture: true, passive: true });
    stops.push(() => window.removeEventListener(type, noteActive, { capture: true }));
  }
  /* The page's own focus event. Not captured, so only the window's own focus is heard and never a field's. */
  window.addEventListener('focus', noteActive);
  stops.push(() => window.removeEventListener('focus', noteActive));
  /* Tauri's window focus, which holds while a browser tab inside the window has the keyboard. Only coming to the
   * front counts; losing it stamps nothing, as in lib/appPresence. */
  try {
    const current = getCurrentWindow();
    if (typeof current.onFocusChanged === 'function') {
      void current.onFocusChanged(({ payload: focused }) => {
        if (focused && mine === run) noteActive();
      }).then((unlisten) => {
        if (mine === run) stops.push(unlisten);
        else unlisten();
      }).catch(() => undefined);
    }
  } catch {
    /* No window to ask, as in a browser page: the page's own focus event still stands. */
  }
  const stop = (): void => {
    if (mine !== run) return;
    run += 1;
    stopArmed = null;
    stops.forEach((off) => {
      try {
        off();
      } catch {
        /* A listener that will not come off must not cost the others. */
      }
    });
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const was = background;
    background = false;
    if (was) tell();
  };
  stopArmed = stop;
  return stop;
}




/** Register a watch that names the PTY ids holding a delivery of his. Returns the stop. */
export function watchHisDelivery(watch: () => Iterable<string>): () => void {
  deliveryWatches.add(watch);
  return () => { deliveryWatches.delete(watch); };
}

/** Every PTY id a reply or message of his is waiting on right now. */
export function panesHoldingHisDelivery(): Set<string> {
  const out = new Set<string>();
  for (const watch of deliveryWatches) {
    try {
      for (const id of watch()) if (id) out.add(id);
    } catch {
      /* A watch that throws names nothing; the others still count. */
    }
  }
  return out;
}

/** Does this pane hold a reply or message of his on its way? */
export function paneHoldsHisDelivery(ptyId: string): boolean {
  if (!ptyId) return false;
  return panesHoldingHisDelivery().has(ptyId);
}

/** Tests only: back to an unarmed foreground. Listeners and delivery watches stay, because modules hold them. */
export function resetBackgroundCadenceForTest(): void {
  stopArmed?.();
  stopArmed = null;
  if (timer !== null) clearTimeout(timer);
  timer = null;
  background = false;
  lastActive = 0;
}
