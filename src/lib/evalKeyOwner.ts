


import { useLayoutEffect, type RefObject } from 'react';
import { isComposerArea } from './composer';
import { escapeLayerDepth } from './escapeLayer';
import { isComposingKey } from './keyMap';
import '../components/eval/EvalKeyOwner.module.css';

/** Who has the keys while an eval screen stands: the screen, or the lane's message box because he went to it. */
export type EvalKeyHolder = 'eval' | 'box';

/** The root attribute that says who has the keys, read by the sheet that quiets the box. */
export const EVAL_KEYS_ATTRIBUTE = 'data-eval-keys';

/** The row the dock draws around its message box, with its attach key and its tray. */
const MESSAGE_ROW = '[data-message-box]';

const owners: RefObject<HTMLElement>[] = [];
let holder: EvalKeyHolder = 'eval';
/** His Tab moved the caret, in this task: a focus it brings to the box is his own. */
let tabbing = false;
let bounce: number | null = null;
/** Where the caret last stood inside the screen (its root, a button, its note): where a caret the app took goes back. */
let last: HTMLElement | null = null;

/** The screen that holds the keys: the newest one standing, while it is in the document. */
function screen(): HTMLElement | null {
  const root = owners[owners.length - 1]?.current ?? null;
  return root !== null && root.isConnected ? root : null;
}

function hold(to: EvalKeyHolder): void {
  holder = to;
  document.documentElement.setAttribute(EVAL_KEYS_ATTRIBUTE, to);
}

function giveBack(root: HTMLElement): void {
  hold('eval');
  root.focus({ preventScroll: true });
}

/** Where the caret last stood inside the screen; the screen's root when that place has gone. */
function homeOf(root: HTMLElement): HTMLElement {
  return last !== null && last.isConnected && root.contains(last) ? last : root;
}

/** The keys back to the screen with the caret where it last stood inside it, so a note he was writing keeps its caret;
 *  the screen's root when that place has gone. */
function giveBackHome(root: HTMLElement): void {
  hold('eval');
  homeOf(root).focus({ preventScroll: true });
}

function within(root: HTMLElement, target: EventTarget | null): boolean {
  return target instanceof Node && root.contains(target);
}

function inMessageRow(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(MESSAGE_ROW) !== null;
}

/** A text field, which keeps its own caret when he presses in it. */
function isField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.tagName === 'SELECT'
    || target.isContentEditable;
}

/** A key the screen is handed when it lands outside it: a plain key (Tab and Escape stay where they are), the send
 *  chord, or the note's own Cmd P and Cmd F while the caret is going back to a field. Every other chord is the app's
 *  or the box's and is left alone. */
function carried(event: KeyboardEvent, toField: boolean): boolean {
  if (event.altKey) return false;
  if (event.metaKey || event.ctrlKey) return event.key === 'Enter' || (toField && noteChord(event));
  return event.key !== 'Tab' && event.key !== 'Escape';
}

/** Cmd or Ctrl with P or F, which marks from inside a note (lib/evalReview `evalKey`), and nowhere else. */
function noteChord(event: KeyboardEvent): boolean {
  return (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && /^[pf]$/i.test(event.key);
}

/* A PRESS. In the box's row it gives the box the keys. On the eval it gives them back, and the screen takes the caret
 * unless the press is in a field of its own or the caret is already inside: the eval's buttons keep focus where it was on
 * a press, so without this the caret would stay in the box under a press on Pass. A press anywhere else, with the box
 * holding the keys, is him leaving it. */
function onPress(event: MouseEvent): void {
  const root = screen();
  if (root === null) return;
  const target = event.target;
  if (inMessageRow(target)) {
    hold('box');
    /* A press in the row that kept the caret out of the box (one that keeps the caret where it was) leaves the keys
     * where the caret is. */
    window.setTimeout(() => { if (screen() !== null && holder === 'box' && !isComposerArea(document.activeElement)) hold('eval'); }, 0);
    return;
  }
  if (within(root, target)) {
    if (!isField(target) && !within(root, document.activeElement)) giveBack(root);
    else hold('eval');
    return;
  }
  /* Anywhere else, the press has moved the caret by the end of this task: the box keeps the keys only if it still has
   * it (a press that keeps the caret where it was). */
  if (holder === 'box') {
    window.setTimeout(() => { if (screen() !== null && holder === 'box' && !isComposerArea(document.activeElement)) hold('eval'); }, 0);
  }
}

/* A CARET ARRIVING. Inside the screen, the screen has the keys. On the box without him, it goes back to the screen once
 * this task is done: by then a way back that is closing the eval (Cmd Period folds first and changes tab after, and
 * focuses the box in between) has unmounted it, so the chat it leads to keeps its caret. A key typed before that is
 * carried by `onKey`. */
function onFocusIn(event: FocusEvent): void {
  const root = screen();
  if (root === null) return;
  const target = event.target;
  if (within(root, target)) {
    if (target instanceof HTMLElement) last = target;
    hold('eval');
    return;
  }
  if (!isComposerArea(target) || holder === 'box') return;
  if (tabbing) {
    hold('box');
    return;
  }
  if (bounce !== null) return;
  bounce = window.setTimeout(() => {
    bounce = null;
    const now = screen();
    if (now !== null && holder === 'eval' && isComposerArea(document.activeElement)) giveBackHome(now);
  }, 0);
}

/* A CARET LEAVING THE BOX for something outside its row gives the keys back. A caret leaving for nowhere is the window
 * losing focus (another app), or a press on bare page, which `onPress` has already answered: the box keeps the keys for
 * his return. */
function onFocusOut(event: FocusEvent): void {
  if (holder !== 'box' || screen() === null || !isComposerArea(event.target)) return;
  const next = event.relatedTarget;
  if (next === null || inMessageRow(next)) return;
  hold('eval');
}

/* A KEY, in the root's capture phase: after the window's and the document's own listeners (the shortcuts, every open
 * menu's Escape), before the box's handler. */
function onKey(event: KeyboardEvent): void {
  if (event.key === 'Tab') {
    tabbing = true;
    window.setTimeout(() => { tabbing = false; }, 0);
  }
  const root = screen();
  if (root === null || isComposingKey(event)) return;
  const target = event.target;
  if (within(root, target)) {
    if (holder === 'box') hold('eval');
    return;
  }
  const onBox = isComposerArea(target);
  if (onBox) {
    

    if (holder === 'box') return;
  } else if (target !== document.body && target !== document.documentElement) {
    return;
  }
  const home = homeOf(root);
  if (!carried(event, isField(home)) || escapeLayerDepth() > 0) return;
  /* THE KEY GOES TO THE SCREEN WHOLE: never typed into the box, and judged by the screen's own handler exactly as if
   * the caret had been there. A note's chord goes back with the caret to the note, the one place it marks from: a Cmd F
   * typed in the instant the app had the caret in the box marks as if the caret had never left. */
  event.preventDefault();
  event.stopImmediatePropagation();
  const to = noteChord(event) ? home : root;
  if (to === root) giveBack(root);
  else giveBackHome(root);
  to.dispatchEvent(new KeyboardEvent('keydown', {
    key: event.key,
    code: event.code,
    location: event.location,
    repeat: event.repeat,
    shiftKey: event.shiftKey,
    metaKey: event.metaKey,
    ctrlKey: event.ctrlKey,
    altKey: event.altKey,
    bubbles: true,
    cancelable: true,
  }));
}

function arm(): void {
  window.addEventListener('mousedown', onPress, true);
  window.addEventListener('focusin', onFocusIn, true);
  window.addEventListener('focusout', onFocusOut, true);
  document.documentElement.addEventListener('keydown', onKey, true);
}

function disarm(): void {
  window.removeEventListener('mousedown', onPress, true);
  window.removeEventListener('focusin', onFocusIn, true);
  window.removeEventListener('focusout', onFocusOut, true);
  document.documentElement.removeEventListener('keydown', onKey, true);
  if (bounce !== null) window.clearTimeout(bounce);
  bounce = null;
  tabbing = false;
  last = null;
  holder = 'eval';
  document.documentElement.removeAttribute(EVAL_KEYS_ATTRIBUTE);
}

/**
 * The eval screen whose root is `rootRef` holds the keys for as long as it is mounted. Registered in the layout phase,
 * so it stands before any effect of the same commit (the dock's caret effect among them) and is gone in the commit that
 * removes the screen.
 */
export function useEvalKeyOwner(rootRef: RefObject<HTMLElement>): void {
  useLayoutEffect(() => {
    if (owners.length === 0) arm();
    owners.push(rootRef);
    hold('eval');
    return () => {
      const at = owners.lastIndexOf(rootRef);
      if (at >= 0) owners.splice(at, 1);
      if (owners.length === 0) disarm();
    };
  }, [rootRef]);
}
