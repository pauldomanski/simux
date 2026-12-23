

import { useSyncExternalStore } from 'react';
import { frameIsSealed } from './frameKeys';

let windowBlurred = false;
const listeners = new Set<() => void>();
let armed = false;

function wake(): void {
  for (const listen of [...listeners]) listen();
}

function arm(): void {
  if (armed || typeof window === 'undefined') return;
  armed = true;
  /* Not in the capture phase, so only the window's own blur and focus arrive here: an element's never bubbles. */
  window.addEventListener('blur', () => {
    windowBlurred = true;
    wake();
  });
  window.addEventListener('focus', () => {
    windowBlurred = false;
    wake();
  });
  document.addEventListener('focusin', wake);
  document.addEventListener('focusout', wake);
}

/** True while the keyboard is inside a page rather than in SIMUX's own controls. */
export function keysInPage(): boolean {
  if (typeof document === 'undefined') return false;
  if (windowBlurred) return true;
  const active = document.activeElement;
  return active instanceof HTMLIFrameElement && !frameSealed(active);
}

/** A frame that runs no scripts hands the keyboard back to its sheet (lib/frameKeys), so Escape reaches the sheet. The
 *  same reading lib/frameKeys acts on. */
function frameSealed(frame: HTMLIFrameElement): boolean {
  return frameIsSealed(frame);
}

function subscribe(listen: () => void): () => void {
  arm();
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

/** {@link keysInPage}, kept current. */
export function useKeysInPage(): boolean {
  return useSyncExternalStore(subscribe, keysInPage, () => false);
}

/** For tests: forget a blur heard before. */
export function resetKeysInPageForTest(): void {
  windowBlurred = false;
}
