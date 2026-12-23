/* WHICH ADDRESS FIELD HEARS COMMAND L (browser build 1, step A4, 14 Oct 2026).
 *
 * The browser's page bar registers its field here while it is on screen, and View, Go to the Address (lib/menu) asks for
 * it. A native page holds the keyboard once he has clicked in it, and no key of the app arrives from there, which is why
 * the chord is a menu item (a key equivalent is answered whatever holds the keyboard). With no browser up nothing is
 * registered, and the item does nothing.
 */

let go: (() => void) | null = null;

/** The page bar on screen hands its "take the keyboard, select the address" act in; the returned function takes it back. */
export function registerAddressField(focusAndSelect: () => void): () => void {
  go = focusAndSelect;
  return () => { if (go === focusAndSelect) go = null; };
}

/** Command L: true when a browser's field took it. */
export function goToAddress(): boolean {
  if (go === null) return false;
  go();
  return true;
}
