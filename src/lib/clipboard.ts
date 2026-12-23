/* What ⌘C means, and the only place that decides it.
 *
 * A terminal selection is not a web selection. xterm.js keeps its selection as a
 * range in its own buffer model and paints it on a canvas, so the WebView has
 * nothing selected: `window.getSelection()` is empty, and macOS's predefined
 * Edit ▸ Copy — which asks the first responder for its selection — copies
 * nothing at all. With text visibly highlighted in a pane, both ⌘C and the menu
 * item left the pasteboard exactly as they found it. That was R6-P0-1, and a
 * terminal that cannot copy is not a terminal anyone can work in.
 *
 * So Edit ▸ Copy is a DMUX menu item (`COPY_SELECTION`, `menu.rs`), it arrives
 * here, and this file answers one question with three possible outcomes:
 *
 *   1. the focused terminal has a selection  → that exact text to the pasteboard
 *   2. a field or the document has a selection → that text to the pasteboard
 *   3. nothing anywhere → nothing happens, and the pasteboard is left alone
 *
 * There is no fourth outcome. ⌘C is Copy on macOS and never an interrupt; ⌃C is
 * the interrupt and is untouched. Nothing in this file writes to a PTY — see
 * `planCopy` for the decision that was reversed and why it must not come back.
 *
 * Nothing in this file writes to the pasteboard through the DOM. `execCommand`
 * needs a live user gesture the menu event does not carry, and the async
 * Clipboard API is not available on Tauri's custom scheme, so the string goes to
 * the Rust side (`clipboard::clipboard_write` → NSPasteboard via `pbcopy`) and a
 * failure is announced rather than swallowed.
 */

import { invoke } from '@tauri-apps/api/core';
import { failureText, reportFailure } from './alert';
import { holdFrameKeys, rememberedSealedFrame, takeKeysBack } from './frameKeys';
import { writeClipboard } from './pasteboard';
import {
  selectAllInTerminal,
  terminalHasFocus,
  terminalSelection,
} from '../components/terminal/TerminalPane';

/** What one ⌘C did. Returned so a caller — and a test — can tell the branches
 *  apart without reading the pasteboard, and so nothing has to be inferred.
 *
 *  There is no `interrupt` member and there must never be one again: ⌘C on
 *  macOS copies or does nothing. See {@link planCopy}. */
export type CopyPlan =
  /** xterm's own selection, from the terminal named by `ptyId`. */
  | { kind: 'terminal'; ptyId: string; text: string }
  /** A field or document selection: the ordinary web copy. */
  | { kind: 'document'; text: string }
  /** No JavaScript selection was readable, so the focused native responder
   *  receives the ordinary copy action. */
  | { kind: 'native' }
  /** Nothing selected anywhere. The pasteboard is not touched, and neither is
   *  any PTY. */
  | { kind: 'none' };

/** Everything the decision depends on, gathered by the caller so the decision
 *  itself is pure and can be tested without a WebView or a PTY. */
export interface CopyContext {
  /** The PTY of the pane the operator is looking at, '' when there is none. */
  ptyId: string;
  /** Does the keyboard live inside that pane's terminal? */
  terminalFocused: boolean;
  /** xterm's selected text in that terminal, '' when it has none. */
  terminalSelection: string;
  /** A selection inside an `<input>`/`<textarea>` — WebKit keeps those out of
   *  `window.getSelection()`, so they are read separately. */
  fieldSelection: string;
  /** The ordinary document range selection. */
  rangeSelection: string;
  /** The sealed frame a native copy would reach (lib/frameKeys `rememberedSealedFrame`) is one this window can read, so
   *  its selection was already read into the two fields above and found empty. */
  nativeTargetRead?: boolean;
}

/**
 * The decision, in precedence order.
 *
 * A selection the operator can SEE always wins, and the focused terminal's is
 * the one they are looking at. A terminal's selection survives losing focus, so
 * it is still copyable from elsewhere — but only after a live field or document
 * selection, which is the thing under the cursor right now. When there is
 * nothing to copy, ⌘C does nothing at all.
 *
 * ⌘C IS COPY AND NEVER AN INTERRUPT. This was reversed deliberately; do not
 * restore the clause, whatever a comment somewhere else still says.
 *
 * An earlier build sent `0x03` to the focused pane when nothing was selected,
 * and then narrowed that to "unless the program in the pane owns the mouse".
 * Three things were wrong with it.
 *
 *  - It is not the platform. Terminal.app and iTerm2 both treat ⌘C as Copy and
 *    never as an interrupt, and ⌃C is the interrupt in all three. Nothing was
 *    taken from the operator by removing this: ⌃C still reaches the PTY through
 *    xterm's own key handling, untouched by DMUX.
 *  - It was not observable. `programOwnsMouse` is mouse tracking inside the
 *    remote program; nothing on screen shows it. Two identical keystrokes in
 *    two identical-looking panes did different things, and the operator had no
 *    way to know which they would get.
 *  - Its failure mode was the expensive direction. A wrong interrupt kills a
 *    running agent mid-turn. A wrong copy costs the pasteboard.
 *
 * So no branch below returns a PTY write, `runCopy` has none left to make, and
 * `tests/clipboard.test.ts` pins that no `0x03` ever leaves this module.
 */
export function planCopy(ctx: CopyContext): CopyPlan {
  if (ctx.terminalFocused && ctx.terminalSelection) {
    return { kind: 'terminal', ptyId: ctx.ptyId, text: ctx.terminalSelection };
  }
  if (!ctx.terminalFocused && ctx.fieldSelection) {
    return { kind: 'document', text: ctx.fieldSelection };
  }
  if (ctx.rangeSelection) return { kind: 'document', text: ctx.rangeSelection };
  if (ctx.terminalSelection) {
    return { kind: 'terminal', ptyId: ctx.ptyId, text: ctx.terminalSelection };
  }
  /* NOTHING SELECTED IN A PAGE WE CAN READ IS NOTHING TO COPY (task 63, 24 Oct 2026: in a page in the reading view, one
   * click, then Command C, left the pasteboard at 0 bytes). The reading view's frame grants same origin, so its
   * selection is read above; the native copy sent to it with only a caret replaced the pasteboard with nothing. A frame
   * this window cannot read still gets the native copy, which is the only way to its selection. */
  if (ctx.terminalFocused || ctx.nativeTargetRead === true) return { kind: 'none' };
  return { kind: 'native' };
}

/** The document of a frame, when this window may read it; null for a frame of another origin. */
function readableDocument(frame: HTMLIFrameElement): Document | null {
  try {
    return frame.contentDocument;
  } catch {
    return null;
  }
}

function embeddedDocuments(doc: Document): Document[] {
  const rows: Document[] = [];
  const seen = new Set<Document>();
  const elements = Array.from(doc.querySelectorAll('iframe, object'));
  const active = doc.activeElement;
  if (active && elements.includes(active)) elements.unshift(active);
  for (const element of elements) {
    try {
      const child = element.tagName === 'IFRAME'
        ? (element as HTMLIFrameElement).contentDocument
        : element.tagName === 'OBJECT'
          ? (element as HTMLObjectElement).contentDocument
          : null;
      if (child && !seen.has(child)) {
        seen.add(child);
        rows.push(child);
      }
    } catch {
      /* A cross-origin document stays with native copy below. */
    }
  }
  return rows;
}

/** The text selected inside the focused form field, '' when the focus is not in
 *  one. Read from the element rather than from the selection object because
 *  WebKit does not put a field's internal selection in `window.getSelection()`.
 *
 *  `skip` is xterm's helper textarea: it IS an `<input>`-like element, it holds
 *  the focus whenever a terminal does, and whatever xterm has staged in it is
 *  not something an operator ever asked to copy. */
export function fieldSelectionText(doc: Document, skip: boolean): string {
  if (skip) return '';
  const el = doc.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
  if (!el) return '';
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') {
    const { selectionStart: from, selectionEnd: to } = el;
    if (typeof from === 'number' && typeof to === 'number' && to > from) {
      return (el.value ?? '').slice(from, to);
    }
  }
  for (const child of embeddedDocuments(doc)) {
    const text = fieldSelectionText(child, false);
    if (text) return text;
  }
  return '';
}

/** The ordinary document selection, '' when there is none. */
export function rangeSelectionText(doc: Document): string {
  const sel = typeof doc.getSelection === 'function' ? doc.getSelection() : null;
  const own = sel ? sel.toString() : '';
  if (own) return own;
  for (const child of embeddedDocuments(doc)) {
    const text = rangeSelectionText(child);
    if (text) return text;
  }
  return '';
}

/** The visible web selection in this window, including readable viewer docs. */
export function visibleSelectionText(doc: Document): string {
  return fieldSelectionText(doc, false) || rangeSelectionText(doc);
}

function focusedEmbeddedDocument(doc: Document): boolean {
  const active = doc.activeElement;
  return active?.tagName === 'IFRAME' || active?.tagName === 'OBJECT';
}

/** Ask the platform responder to copy a selection JavaScript cannot read. */
export async function runNativeCopy(): Promise<void> {
  /* A sealed page frame loses the keyboard one tick after his click (lib/frameKeys), so the native copy would reach the
   * empty main frame. Hand the keyboard back to that frame for this one copy, then take it back as before. */
  const frame = rememberedSealedFrame();
  if (frame === null) return invoke<void>('clipboard_native_copy');
  const release = holdFrameKeys();
  try {
    frame.focus({ preventScroll: true });
    await invoke<void>('clipboard_native_copy');
  } finally {
    release();
    takeKeysBack(frame.ownerDocument);
  }
}

/** Copy a visible selection, or the supplied document when none is selected. */
export function copyVisibleSelectionOrText(text: string, doc: Document): Promise<void> {
  const selected = visibleSelectionText(doc);
  if (selected) return writeClipboard(selected);
  if (focusedEmbeddedDocument(doc)) return runNativeCopy();
  return writeClipboard(text);
}

/** THE PASTEBOARD WRITE LIVES IN lib/pasteboard NOW and is re-exported here
 *  under the name every caller and test already uses. It moved so the sign in
 *  handoff (lib/loginHandoff) can copy a URL without importing this module,
 *  which imports the terminal pane for the selection it reads. Same call, same
 *  refusal outside the native shell. */
export { writeClipboard };



export function runSelectAll(ptyId: string): boolean {
  if (!terminalHasFocus(ptyId)) return false;
  return selectAllInTerminal(ptyId);
}

/**
 * Run one ⌘C for the pane whose PTY is `ptyId`. Returns what it decided, and
 * announces a copy it could not make — an operator who pressed ⌘C and silently
 * got nothing is the whole of R6-P0-1.
 *
 * There is no `writePty` import in this file, and that is the point: ⌘C cannot
 * reach a PTY even by accident.
 */
export async function runCopy(ptyId: string, doc: Document = document): Promise<CopyPlan> {
  const focused = terminalHasFocus(ptyId);
  const plan = planCopy({
    ptyId,
    terminalFocused: focused,
    terminalSelection: terminalSelection(ptyId),
    fieldSelection: fieldSelectionText(doc, focused),
    rangeSelection: rangeSelectionText(doc),
    nativeTargetRead: ((frame) => frame !== null && frame.ownerDocument === doc && readableDocument(frame) !== null)(
      rememberedSealedFrame(),
    ),
  });

  if (plan.kind === 'none') return plan;
  try {
    if (plan.kind === 'native') await runNativeCopy();
    else await writeClipboard(plan.text);
  } catch (err) {
    reportFailure('Could not copy to the clipboard.', failureText(err));
  }
  return plan;
}
