


import { PRESS_COPY_NOT_SENT } from './pressCopy';
import { isComposingKey } from './keyMap';
import { ESCAPE_BURST_MS } from './escapeLayer';

/** A press this soon after a layer spent one is the same burst (lib/escapeLayer, the one number). */
export const ESCAPE_SETTLE_MS = ESCAPE_BURST_MS;

/** The terminal's own spellings. Shift+Tab is the same back-tab byte string
 *  the permission stepper presses (ComposerDock's PERM_PRESS). */
export const BOX_KEY_BYTES = { escape: '\x1b', tab: '\t', backTab: '\x1b[Z', interrupt: '\x03' } as const;

export type BoxKeyRoute =
  | { to: 'lane'; bytes: string; label: string }
  | { to: 'box' }
  | { to: 'swallow'; hint: string }
  /** Back to the chat: nothing reaches the lane (the note above, 12 Oct 2026). */
  | { to: 'chat'; hint: string };

export interface BoxKeyPress {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  repeat: boolean;
  isComposing: boolean;
  /** The legacy key code: 229 is a press the input method is handling (lib/keyMap `isComposingKey`). Absent reads as
   *  not the input method's, as before. */
  keyCode?: number;
  defaultPrevented: boolean;
}

export interface BoxKeyContext {
  /** No text, no pills, no upload, no review. */
  empty: boolean;
  /** A live lane is bound to the box. */
  lane: boolean;
  /** The seat's declared runtime: 'Claude Code', 'Codex', 'Shell'. */
  runtime?: string;
  /** The permission stepper is pressing Shift+Tab itself. */
  modeSwitching: boolean;
  now: number;
  /** When a DMUX layer last spent an Escape, or null. */
  escapeSpentAt: number | null;
  /** Something stands over or beside the lane's chat (lib/chatHome `overChat`). Always false with Chat view off and
   *  on a lane that has no chat. */
  overChat: boolean;
  /** This window is a PRESS COPY and the lane is one it may not write to (lib/pressCopy). Absent reads as false. */
  closed?: boolean;
}

const BOX: BoxKeyRoute = { to: 'box' };



export function routeBoxKey(e: BoxKeyPress, ctx: BoxKeyContext): BoxKeyRoute {
  const route = routeOpenBoxKey(e, ctx);
  return ctx.closed === true && route.to === 'lane' ? { to: 'swallow', hint: PRESS_COPY_NOT_SENT } : route;
}

function routeOpenBoxKey(e: BoxKeyPress, ctx: BoxKeyContext): BoxKeyRoute {
  if (isComposingKey(e) || !ctx.lane || !ctx.empty) return BOX;

  if (e.key === 'Escape') {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return BOX;
    if (e.defaultPrevented || e.repeat) return BOX;
    /* EVERY PRESS OF A BURST TAKES ONE MORE STEP HOME (changed on purpose, 17 Nov 2026, ask 2828c8: "If I press Escape
     * multiple times it should always resolve back to the inbox"): while anything is left between him and home the
     * press goes on toward it, however soon after the last; the settle below guards only the lane. */
    if (ctx.overChat) return { to: 'chat', hint: 'back to the chat' };
    if (ctx.escapeSpentAt !== null && ctx.now - ctx.escapeSpentAt < ESCAPE_SETTLE_MS) {
      return { to: 'swallow', hint: 'esc closed a panel' };
    }
    return { to: 'lane', bytes: BOX_KEY_BYTES.escape, label: 'esc' };
  }

  if (e.key === 'Tab') {
    if (e.metaKey || e.ctrlKey || e.altKey) return BOX;
    if (e.shiftKey) {
      if (ctx.modeSwitching) return { to: 'swallow', hint: 'mode switch in progress' };
      return { to: 'lane', bytes: BOX_KEY_BYTES.backTab, label: '⇧⇥' };
    }
    return { to: 'lane', bytes: BOX_KEY_BYTES.tab, label: '⇥' };
  }

  if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'c') {
    /* Claude Code and every other runtime keep today's clear. */
    if (ctx.runtime === 'Codex') return { to: 'lane', bytes: BOX_KEY_BYTES.interrupt, label: '⌃C' };
    return BOX;
  }

  return BOX;
}
