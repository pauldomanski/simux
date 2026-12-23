

import { answerId } from './answers';
import { chatNoteOf } from './chatNote';
import { stageNoteOf } from './stageNote';

/** How many frames the press waits for the note to stand in the chat: about a second and a half at 60 frames. */
const WAIT_FRAMES = 90;

/** The note open in this seat's chat, or standing on its stage, is the inbox row with this id (lib/answers `rowId`). */
export function chatHoldsRow(seat: string, id: string): boolean {
  const open = chatNoteOf(seat);
  if (open !== null && answerId(open.lane, open.file, open.host) === id) return true;
  const staged = stageNoteOf(seat);
  return staged !== null && answerId(staged.lane, staged.file, staged.host) === id;
}

/** An id as a quoted attribute value in a selector. */
function quoted(id: string): string {
  return `"${id.replace(/["\\]/g, '\\$&')}"`;
}

/** The control `selector` names inside the note with this row id, in the chat or on the stage, or null while it does not stand. */
export function chatNoteControl(id: string, selector: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-chat-note-row=${quoted(id)}] ${selector}`)
    ?? document.querySelector<HTMLElement>(`[data-stage-note-card=${quoted(id)}] ${selector}`);
}

/**
 * HAND THE PRESS TO THE NOTE IN THE CHAT: once the control stands there, it takes the keyboard, and `act` (the pick
 * itself, for a number key) runs on it. Gives up when the note leaves this seat's chat or the wait runs out. Returns a
 * stop, for a caller that moves on first.
 */
export function replayInChat(seat: string, id: string, selector: string, act?: (control: HTMLElement) => void): () => void {
  let frames = 0;
  let handle: number | null = null;
  const later = (run: () => void): number => (typeof window.requestAnimationFrame === 'function'
    ? window.requestAnimationFrame(run)
    : window.setTimeout(run, 16));
  const step = (): void => {
    handle = null;
    if (!chatHoldsRow(seat, id)) return;
    const control = chatNoteControl(id, selector);
    if (control !== null) {
      control.focus({ preventScroll: true });
      act?.(control);
      return;
    }
    frames += 1;
    if (frames < WAIT_FRAMES) handle = later(step);
  };
  handle = later(step);
  return () => {
    if (handle === null) return;
    if (typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(handle);
    window.clearTimeout(handle);
    handle = null;
  };
}
