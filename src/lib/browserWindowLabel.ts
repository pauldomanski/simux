


/** The prefix of every page's own window (crates/dmux-webtab `WINDOW_PREFIX`). */
export const BROWSER_WINDOW_PREFIX = 'webwin-';

/** A pane name the native half gives a label (crates/dmux-webtab `label_for`). */
const PANE = /^[A-Za-z0-9_-]{1,64}$/;

/** The label of the window that may hold `pane`'s page, or null for a pane the native half names no label for. */
export function browserWindowLabelFor(pane: string): string | null {
  return PANE.test(pane) ? `${BROWSER_WINDOW_PREFIX}${pane}` : null;
}

/** Is `label` a page's own window? Only the prefix followed by a pane name: a bare "webwin-" is not one. */
export function isBrowserWindowLabel(label: string): boolean {
  return label.startsWith(BROWSER_WINDOW_PREFIX) && PANE.test(label.slice(BROWSER_WINDOW_PREFIX.length));
}

/** The pane whose window `label` is, or null when it is not a page's own window. */
export function paneOfBrowserWindow(label: string): string | null {
  return isBrowserWindowLabel(label) ? label.slice(BROWSER_WINDOW_PREFIX.length) : null;
}
