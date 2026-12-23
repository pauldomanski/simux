


import { isComposingKey } from './keyMap';

export type EscapeHandler = (e: KeyboardEvent) => void;



export const ESCAPE_BURST_MS = 700;

/* A LAYER THAT TAKES PRESS AFTER PRESS AND NEVER CLOSES IS LET GO (the same ask). A layer is armed while its menu or
 * sheet is open and must disarm when it closes. One whose close never disarms it, or whose handler does nothing, ate
 * every Escape after it, so nothing under it, and no way home, was ever reached. A layer may take a few presses of its
 * own (a preview, then a search, then the panel), so only the same layer on top for more than this many presses of one
 * burst is let go: that press goes on as if the layer were not there. */
export const LAYER_PRESSES_MOST = 3;

const stack: EscapeHandler[] = [];
let listening = false;
/* The layer on top at the last press, when that press came, and how many presses of this burst it has taken. */
let heldTop: EscapeHandler | null = null;
let heldAt = -Infinity;
let heldPresses = 0;
/* When a DMUX layer last spent an Escape (performance.now, or null). The
 * empty message box reads it so the second press of a double Escape, aimed at
 * a panel that is already gone, does not fall through to the lane behind it
 * (lib/boxKeys, ESCAPE_SETTLE_MS). */
let spentAt: number | null = null;

function onWindowKeyDown(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || isComposingKey(e)) return;
  let top = stack[stack.length - 1];
  if (!top) return;
  const now = performance.now();
  /* A held key's repeats are one press to a layer: only fresh presses count toward letting it go. */
  if (!e.repeat) heldPresses = top === heldTop && now - heldAt <= ESCAPE_BURST_MS ? heldPresses + 1 : 1;
  heldTop = top;
  heldAt = now;
  if (heldPresses > LAYER_PRESSES_MOST) {
    letGo(top);
    heldTop = null;
    heldPresses = 0;
    top = stack[stack.length - 1];
    if (!top) return;
  }
  /* The press is spent HERE: the default (nothing useful) and the descent
   * to the focused element are both stopped, so xterm never encodes it and
   * no second layer sees it. */
  e.preventDefault();
  e.stopImmediatePropagation();
  spentAt = performance.now();
  top(e);
}

/** Note that something outside the stack closed a layer on Escape (the global
 *  overlay close, seen by the box as a press already defaultPrevented). */
export function markEscapeSpent(at: number = performance.now()): void {
  spentAt = at;
}

/** When a DMUX layer last took an Escape, or null if none has. */
export function lastEscapeSpentAt(): number | null {
  return spentAt;
}

/** For tests only. */
export function resetEscapeSpentForTest(): void {
  spentAt = null;
  heldTop = null;
  heldAt = -Infinity;
  heldPresses = 0;
}

/** Take one entry off the stack, and stop listening when it is empty. */
function letGo(handler: EscapeHandler): void {
  const i = stack.lastIndexOf(handler);
  if (i >= 0) stack.splice(i, 1);
  if (stack.length === 0 && listening) {
    window.removeEventListener('keydown', onWindowKeyDown, true);
    listening = false;
  }
}

/**
 * Register one open layer. Returns the disarm, which the layer must call
 * when it closes for ANY reason, not only an Escape: a menu closed by its
 * own button that stays on the stack would eat the next press.
 */
export function armEscapeLayer(handler: EscapeHandler): () => void {
  stack.push(handler);
  if (!listening) {
    window.addEventListener('keydown', onWindowKeyDown, true);
    listening = true;
  }
  let live = true;
  return () => {
    if (!live) return;
    live = false;
    letGo(handler);
  };
}

/** How many layers are open. For tests, and for nothing else: production
 *  code asks no questions of the stack, it only arms and disarms. */
export function escapeLayerDepth(): number {
  return stack.length;
}
