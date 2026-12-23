

import { laneHasChat, overChat, returnToChat, type ChatHomeTarget, type OverChat } from './chatHome';
import { focusComposer, isComposerArea } from './composer';
import { ESCAPE_BURST_MS, escapeLayerDepth, markEscapeSpent } from './escapeLayer';
import { hqUpNow } from './hqTrail';
import { inboxFold, pressInboxFold } from './inboxFold';
import { plainEscape } from './keyMap';

/** What the reading needs: the store's own state, and whether an overlay is open (lib/shortcuts `overlayIsOpen`). */
export interface HomeState extends ChatHomeTarget {
  overlayOpen: boolean;
}

/** One thing that keeps him from home. */
export type AwayFromHome = Exclude<OverChat, 'level'> | 'layer' | 'overlay' | 'inline' | 'column' | 'keys';



export function inboxNotesOpen(doc: Document = document): HTMLElement[] {
  return Array.from(doc.querySelectorAll<HTMLElement>('[data-inbox-panel] [data-kind-dropdown]'))
    .filter((note) => note.closest('[data-note-pinned]') === null);
}

/** The inbox stands as the second column, wide enough to stay, and is folded to its rail. */
export function columnFoldedAway(): boolean {
  const fold = inboxFold();
  return fold.column === 'stays' && fold.state.folded;
}

/** EVERYTHING THAT KEEPS HIM FROM HOME, nearest first, or nothing when he is home. Empty too for a seat with no home. */
export function awayFromHome(s: HomeState, doc: Document = document): AwayFromHome[] {
  if (!laneHasChat(s)) return [];
  const out: AwayFromHome[] = [];
  if (escapeLayerDepth() > 0) out.push('layer');
  if (s.overlayOpen) out.push('overlay');
  for (const over of overChat(s)) if (over !== 'level') out.push(over);
  if (inboxNotesOpen(doc).length > 0) out.push('inline');
  if (columnFoldedAway()) out.push('column');
  if (!isComposerArea(doc.activeElement)) out.push('keys');
  return out;
}

/** HOME: a seat with a chat, and nothing in {@link awayFromHome}. */
export function atHome(s: HomeState, doc: Document = document): boolean {
  return laneHasChat(s) && awayFromHome(s, doc).length === 0;
}

/** Where a burst of Escape stops: home, or HQ, which is the top (lib/hqTrail; his 14 Nov word, "Esc does nothing here"). */
export function escapeSettled(s: HomeState, doc: Document = document): boolean {
  return hqUpNow() || atHome(s, doc);
}

/** FOLD THE INBOX BACK TO ITS LIST: every note open under its row folds by its own row's press (AnswersPane, the press
 *  that opened it), and a column folded to its rail in a window wide enough for it opens. True when anything moved. */
export function foldInboxHome(doc: Document = document): boolean {
  let moved = false;
  for (const note of inboxNotesOpen(doc)) {
    const id = note.id;
    const press = id === '' ? null : Array.from(doc.querySelectorAll<HTMLElement>('[data-inbox-panel] [aria-controls]'))
      .find((el) => el.getAttribute('aria-controls') === id) ?? null;
    press?.click();
    if (!note.isConnected) moved = true;
  }
  if (columnFoldedAway()) {
    pressInboxFold(false);
    moved = true;
  }
  return moved;
}

/**
 * THE WAY BACK TO THE CHAT, AND THE KEYBOARD AFTER IT. While a note stands on the right the message box is away
 * (lib/oneBox), so the way back's own focus finds no box; the box takes the keyboard again as it comes back only when the
 * keyboard is on nothing (components/composer/ComposerDock, THE BOX GOES AND COMES BACK WITH THE KEYBOARD). A press made
 * on a row of the inbox left it on that row, so a third press was needed for the box. The keyboard is let go here, so
 * the box takes it as it comes back.
 */
function backHome(s: HomeState, doc: Document): boolean {
  if (!returnToChat(s)) return false;
  const held = doc.activeElement;
  if (!isComposerArea(held) && held instanceof HTMLElement && held !== doc.body) held.blur();
  return true;
}

/**
 * ONE STEP HOME, for a plain Escape nothing nearer answered. True when the press was spent (something moved, or HQ, the
 * top, took it); false when he is home already, or the seat has no home, and the press is the lane's.
 */
export function stepHome(s: HomeState, doc: Document = document): boolean {
  if (hqUpNow()) return returnToChat(s);
  if (!laneHasChat(s)) return false;
  const over = overChat(s);
  if (over.some((one) => one !== 'level')) return backHome(s, doc);
  if (foldInboxHome(doc)) {
    focusComposer();
    return true;
  }
  if (over.includes('level')) return backHome(s, doc);
  if (!isComposerArea(doc.activeElement)) return focusComposer();
  return false;
}

/** Is there anything for {@link stepHome} to do but the keyboard: the message box asks this to decide whether its plain
 *  Escape goes home or to the lane. */
export function awayBeyondKeys(s: HomeState, doc: Document = document): boolean {
  if (hqUpNow()) return true;
  if (!laneHasChat(s)) return false;
  return overChat(s).length > 0 || inboxNotesOpen(doc).length > 0 || columnFoldedAway();
}

/**
 * THE BURST GUARD: one window listener in the capture phase, armed before any other (main.tsx), so it reads each press
 * before anything acts on it. A press that finds him away from home marks its burst; a press of that same burst that
 * finds him home (or on HQ, the top) is spent here, so it reaches no layer, no message box and no terminal: the lane is
 * sent nothing, and the keyboard stays where home put it. Returns the stop.
 */
export function armEscapeBurst(
  read: () => HomeState,
  doc: Document = document,
  clock: () => number = () => performance.now(),
): () => void {
  const view = doc.defaultView;
  if (view === null) return () => undefined;
  let lastAt = -Infinity;
  let cameFromAway = false;
  const onKeyDown = (e: KeyboardEvent): void => {
    if (!plainEscape(e)) return;
    const at = clock();
    if (at - lastAt > ESCAPE_BURST_MS) cameFromAway = false;
    lastAt = at;
    if (!escapeSettled(read(), doc)) {
      cameFromAway = true;
      return;
    }
    if (!cameFromAway) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    markEscapeSpent(at);
  };
  view.addEventListener('keydown', onKeyDown, true);
  return () => { view.removeEventListener('keydown', onKeyDown, true); };
}

/* A TEXT FIELD KEEPS ITS FIRST ESCAPE (lib/shortcuts `keepsOwnEscape`): it clears, cancels or leaves the field. A field
 * whose own handler does nothing with it would keep every press, so a second press of the same burst on the same field,
 * still unclaimed, goes home. */
let fieldPress: { el: EventTarget; at: number } | null = null;

/** True when this unclaimed press on a field is the second of its burst on that same field: the field has had its turn. */
export function fieldHadItsPress(el: EventTarget | null, at: number = performance.now()): boolean {
  if (el === null) return false;
  const again = fieldPress !== null && fieldPress.el === el && at - fieldPress.at <= ESCAPE_BURST_MS;
  fieldPress = { el, at };
  return again;
}

/** For tests only. */
export function resetFieldPressForTest(): void {
  fieldPress = null;
}
