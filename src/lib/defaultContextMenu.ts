/* NO WEBKIT PAGE MENU WHERE DMUX DRAWS NO MENU OF ITS OWN.
 *
 * A right click on any part of DMUX's window that no component claims (empty
 * rail space, a pane's background, a bar between its buttons) showed WebKit's
 * own page menu, and its Reload item reloads DMUX's whole page: every pane,
 * every draft, every open menu, gone on one mistaken press. Measured on the
 * hub in round 1063 step 11 (2 Oct). The app had eleven element level
 * contextmenu handlers and no document level one, so nothing stood behind the
 * places they do not cover.
 *
 * The cure is one listener on the document, in the BUBBLE phase, so every
 * element handler hears the event first: React attaches its handlers at
 * #root, below the document, and a DMUX menu that draws itself has already
 * called preventDefault by the time this runs, so it is left alone. The
 * listener then cancels the default menu only where no rule below keeps it:
 *
 *   1. A text field keeps WebKit's menu (spelling, paste): input, textarea,
 *      select, or anything contenteditable, judged on the event's composed
 *      path, so a child of an editable surface counts as the surface.
 *   2. A terminal keeps it. xterm 5.5.0 listens for contextmenu on its own
 *      `.xterm` element (Terminal.ts, the non Firefox branch) and its
 *      rightClickHandler (Clipboard.ts) moves the hidden helper textarea under
 *      the pointer, focuses it, fills it with the selection and selects it,
 *      and never cancels the event: the native Copy and Paste menu IS xterm's
 *      menu. The event's target was fixed by the hit test before the textarea
 *      moved, so it is the screen or a row and never the textarea, which is
 *      why rule 1 alone would not keep it and the `.xterm` ancestor does.
 *   3. A right click while any text is selected keeps it, so Copy on a
 *      selected note line still works.
 *
 * Browser tabs are separate WebKit views (src-tauri/src/webtab.rs builds each
 * with its own WebviewBuilder and add_child) that never load this bundle, so
 * their pages keep their own menus. A component that stops the event's
 * propagation without cancelling it (DocMenu's layer) is never heard here and
 * keeps whatever it had before. */

/** The tags whose right click is a text menu. */
const TEXT_FIELD_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/** The contenteditable values that make an element editable. `false` and
 *  `inherit` do not, and an absent attribute says nothing. */
const EDITABLE_VALUES = new Set(['', 'true', 'plaintext-only']);

function isElement(node: unknown): node is Element {
  return typeof node === 'object' && node !== null && (node as Node).nodeType === 1;
}

/** The elements the event passed through, innermost first. composedPath is
 *  empty once dispatch is over, so a caller that asks late falls back to the
 *  target's own ancestors. */
function pathOf(event: Event): Element[] {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  if (path.length > 0) return path.filter(isElement);
  const out: Element[] = [];
  let node: unknown = event.target;
  while (isElement(node)) {
    out.push(node);
    node = node.parentElement;
  }
  return out;
}

function keepsTextMenu(el: Element): boolean {
  if (TEXT_FIELD_TAGS.has(el.tagName.toUpperCase())) return true;
  /* jsdom does not implement isContentEditable, so the attribute is read too;
   * WebKit answers both. */
  if ((el as HTMLElement).isContentEditable === true) return true;
  const editable = el.getAttribute('contenteditable');
  return editable !== null && EDITABLE_VALUES.has(editable.toLowerCase());
}

function hasSelectedText(doc: Document): boolean {
  const selection = doc.getSelection();
  return selection !== null && !selection.isCollapsed && selection.toString().length > 0;
}

/**
 * Whether DMUX should cancel WebKit's default menu for this contextmenu event.
 * False when a component already cancelled it (its own menu is drawn), when
 * the path holds a text field or a terminal, or when text is selected; true
 * everywhere else.
 */
export function shouldBlockDefaultContextMenu(event: Event, doc: Document = document): boolean {
  if (event.defaultPrevented) return false;
  for (const el of pathOf(event)) {
    if (keepsTextMenu(el)) return false;
    if (el.classList.contains('xterm')) return false;
  }
  return !hasSelectedText(doc);
}

/** Install the listener once, on every DMUX window's document. Returns the
 *  disarm, for tests. */
export function startDefaultContextMenuGuard(target: Document = document): () => void {
  const onContextMenu = (event: Event): void => {
    if (shouldBlockDefaultContextMenu(event, target)) event.preventDefault();
  };
  target.addEventListener('contextmenu', onContextMenu);
  return () => target.removeEventListener('contextmenu', onContextMenu);
}
