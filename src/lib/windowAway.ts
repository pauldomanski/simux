/* THE BLINKS REST WHILE NOBODY IS LOOKING (speed pass, 14 Oct 2026, FINDINGS fix 7, slice S5).
 *
 * Three CSS blinks run for the life of the window: the estate pip in the top bar, the top bar clock's colon and the
 * message box's block caret. Measured in the speed harness they cost 2.7 to 3.4 points of renderer and about ten style
 * recalcs a second, with nobody at the window as much as with him at it. This module says when nobody is looking, as
 * one attribute on the document's root, and each blink's own stylesheet pauses on it:
 *
 *   <html data-window-away>  while the window is hidden (minimised, another space, the screen off) or not focused.
 *
 * WHILE THE WINDOW IS FOCUSED NOTHING CHANGES. Every blink runs exactly as before, the clock's colon included; the
 * pause is only for a window he is not using. The attribute is absent at start and comes only on an explicit signal,
 * so a window that never hears one looks exactly as it always did.
 *
 * WHICH SIGNAL COUNTS. In the desktop app the window's own focus is Tauri's (`onFocusChanged`), which holds while a
 * browser tab inside the window has the keyboard; the page's own blur fires then too, so in the app a page blur is
 * not taken as the window losing focus (lib/backgroundCadence reads Tauri's focus for the same reason). A browser page
 * (the harness) has only the page's focus and blur. Visibility comes from `document.hidden` in both.
 *
 * Armed once in main.tsx, in every window role. It writes nothing anywhere but this one attribute.
 */
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

/** The attribute on `document.documentElement` that each blink's stylesheet pauses on. */
export const WINDOW_AWAY_ATTR = 'data-window-away';

let stopArmed: (() => void) | null = null;

/** Is the attribute standing now? For tests and the harness. */
export function windowAway(): boolean {
  return typeof document !== 'undefined' && document.documentElement.hasAttribute(WINDOW_AWAY_ATTR);
}

/**
 * Arm the listeners for the life of the window. Idempotent. Returns the stop, which removes every listener and the
 * attribute, so the blinks run again.
 */
export function armWindowAway(): () => void {
  if (stopArmed) return stopArmed;
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => undefined;
  const root = document.documentElement;
  const app = isTauri();
  let unfocused = false;
  let live = true;
  const paint = (): void => {
    if (!live) return;
    if (document.hidden || unfocused) root.setAttribute(WINDOW_AWAY_ATTR, '');
    else root.removeAttribute(WINDOW_AWAY_ATTR);
  };
  const onFocus = (): void => { unfocused = false; paint(); };
  const onBlur = (): void => {
    if (app) return;
    unfocused = true;
    paint();
  };
  window.addEventListener('focus', onFocus);
  window.addEventListener('blur', onBlur);
  document.addEventListener('visibilitychange', paint);
  const stops: Array<() => void> = [
    () => window.removeEventListener('focus', onFocus),
    () => window.removeEventListener('blur', onBlur),
    () => document.removeEventListener('visibilitychange', paint),
  ];
  if (app) {
    try {
      const current = getCurrentWindow();
      if (typeof current.onFocusChanged === 'function') {
        void current.onFocusChanged(({ payload: focused }) => {
          unfocused = !focused;
          paint();
        }).then((unlisten) => {
          if (live) stops.push(unlisten);
          else unlisten();
        }).catch(() => undefined);
      }
    } catch {
      /* No window to ask: visibility and the page's focus event still stand. */
    }
  }
  paint();
  const stop = (): void => {
    if (!live) return;
    live = false;
    stopArmed = null;
    for (const off of stops) {
      try {
        off();
      } catch {
        /* A listener that will not come off must not cost the others. */
      }
    }
    root.removeAttribute(WINDOW_AWAY_ATTR);
  };
  stopArmed = stop;
  return stop;
}
