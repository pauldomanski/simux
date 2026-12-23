/* WHERE THE KEYBOARD WAS (silk build S11, 19 Oct 2026; the key table's focus return rule, src/lib/keyMap.ts: Settings'
 * Escape and Done send the keyboard "back where it was").
 *
 * MEASURED, NOT GUESSED (tests/keys/steps.keys.test.ts, Chromium, e979cda8's app): with the keyboard in the message box,
 * Command comma opened Settings, and every way of closing it (Escape, its Close, its Done) left the keyboard on the page
 * itself. The trace, in order: the store says Settings is open; the message box loses the keyboard to nothing, because
 * App.tsx makes the bands behind an overlay inert in a layout effect; only then does the dialog mount (every overlay is a
 * lazy view, App.tsx lazyView), and lib/modalFocus reads its opener as `document.activeElement`, which by then is the page
 * itself, so it remembered no opener; on close it took the opener-lost route, which hands the keyboard to the lane's
 * hidden terminal input, inert under the chat in Chat view, and the focus went nowhere.
 *
 * THE RULE: the element that last held the keyboard is remembered here, from the window's first focus on, so a surface
 * that opens after the keyboard was taken from it by the inert bands still knows where it came from. The memory moves on
 * every focus that lands on an element; a focus that leaves for nothing (the band going inert, the window losing focus)
 * leaves it where it was. Nothing here moves the keyboard: lib/modalFocus asks, and decides.
 *
 * Armed once, at the app root, by lib/shortcuts `useGlobalShortcuts`, which mounts at boot, before any overlay can open. */

let held: HTMLElement | null = null;
let armed = false;

/** Remember every element that takes the keyboard, from now on, for the life of the window. Idempotent. */
export function armFocusMemory(doc: Document = document): void {
  if (armed || typeof doc === 'undefined') return;
  armed = true;
  const note = (e: FocusEvent): void => {
    const target = e.target;
    if (target instanceof HTMLElement && target !== doc.body) held = target;
  };
  doc.addEventListener('focusin', note, true);
  /* The element that holds the keyboard when the memory is armed counts too. */
  const now = doc.activeElement;
  if (now instanceof HTMLElement && now !== doc.body) held = now;
}

/** The element that last held the keyboard, while it is still in the document; null when none did, or it is gone. */
export function lastKeyboardHolder(): HTMLElement | null {
  return held !== null && held.isConnected ? held : null;
}

/** For tests only. */
export function resetFocusMemoryForTest(): void {
  held = null;
}
