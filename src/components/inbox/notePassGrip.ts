/**
 * THE DRAG THAT PASSES A NOTE ON (pass build, 21 Oct 2026; lib/notePass holds the facts).
 *
 * A press on an inbox note's row arms nothing visible. Past LIFT_PX with the button held, the note lifts and follows
 * the pointer (rail/PassBox's `PassGhost` draws it), and the lane row under the pointer lights. Let go over a lane row
 * and a box opens under that row; let go anywhere else, press Escape, or lose the button, and nothing happens. A press
 * that never travelled is a click, and the row opens the note as it always has; the click after a lift is eaten, so a
 * drag never also opens the note.
 *
 * ONLY A LANE ROW IS A TARGET: the rail's seat rows (`data-agent-row`), never a project head, a folder, the archived
 * drawer or a lane proven gone. That is {@link passTargetAt}, and it is the one place that says so.
 *
 * HOOKLESS ON PURPOSE. A row hands {@link passGrip} its note and spreads the two handlers it returns; the gesture lives
 * in this module for the one pointer that is down, so it works the same inside a list's render function as in a
 * component, and nothing re-renders as the pointer moves except the ghost and the two rows whose light changes.
 */

import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { LIFT_PX } from '../rail/RowReorder';
import { setPassBox, setPassDrag, type PassNote } from '../../lib/notePass';
import { rowAnswerHeadline, rowHost, type AnswerRowRead } from '../../lib/answers';

/** A note as the pass carries it: where it lives, and the headline its row shows. */
export function passNoteOf(row: AnswerRowRead): PassNote {
  return { host: rowHost(row), lane: row.lane, file: row.file, headline: rowAnswerHeadline(row) };
}

/** The seat id of the lane row at this point of the window, or null when no lane row that may take a note is there. */
export function passTargetAt(x: number, y: number, doc: Document = document): string | null {
  const hit = doc.elementFromPoint(x, y);
  const row = hit?.closest<HTMLElement>('[data-agent-row]') ?? null;
  if (row === null) return null;
  /* An archived lane sleeps in the drawer and a gone lane has no session: neither takes a note. */
  if (row.closest('[data-archived-seat]') !== null) return null;
  if (row.getAttribute('data-presence') === 'ABSENT') return null;
  return row.getAttribute('data-agent-row') || null;
}

interface Held {
  note: PassNote;
  pointerId: number;
  x: number;
  y: number;
  source: HTMLElement;
  lifted: boolean;
}

let held: Held | null = null;
/** The click that follows a lift lands on the row; it is eaten once. */
let eatClick = false;
let stop: (() => void) | null = null;
let selectWas: string | null = null;

function end(): void {
  stop?.();
  stop = null;
  const was = held;
  held = null;
  if (was?.lifted) {
    try { was.source.releasePointerCapture?.(was.pointerId); } catch { /* already let go */ }
    if (selectWas !== null) document.body.style.userSelect = selectWas;
    selectWas = null;
  }
  setPassDrag(null);
}

function lift(h: Held, x: number, y: number): void {
  h.lifted = true;
  eatClick = true;
  try { h.source.setPointerCapture?.(h.pointerId); } catch { /* the window listeners still carry the gesture */ }
  /* A drag across text must not select it. */
  selectWas = document.body.style.userSelect;
  document.body.style.userSelect = 'none';
  window.getSelection?.()?.removeAllRanges();
  setPassDrag({ note: h.note, x, y, lit: passTargetAt(x, y) });
}

function arm(h: Held): void {
  end();
  held = h;
  const onMove = (e: PointerEvent): void => {
    const now = held;
    if (now === null || e.pointerId !== now.pointerId) return;
    /* The button must still be held: a press released outside the window is a click, never a lift. */
    if ((e.buttons & 1) === 0) {
      end();
      return;
    }
    if (!now.lifted) {
      if (Math.hypot(e.clientX - now.x, e.clientY - now.y) <= LIFT_PX) return;
      lift(now, e.clientX, e.clientY);
      return;
    }
    setPassDrag({ note: now.note, x: e.clientX, y: e.clientY, lit: passTargetAt(e.clientX, e.clientY) });
  };
  const onUp = (e: PointerEvent): void => {
    const now = held;
    if (now === null || e.pointerId !== now.pointerId) return;
    /* THE RELEASE POINT DECIDES, never the last light. */
    const seat = now.lifted ? passTargetAt(e.clientX, e.clientY) : null;
    end();
    if (seat !== null) setPassBox({ seat, note: now.note });
  };
  const onCancel = (e: PointerEvent): void => {
    if (held !== null && e.pointerId === held.pointerId) end();
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || held === null) return;
    if (held.lifted) {
      e.preventDefault();
      e.stopPropagation();
    }
    end();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('keydown', onKey, true);
  stop = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('keydown', onKey, true);
  };
}

/** Is a note in the air now? */
export function passHeld(): boolean {
  return held !== null && held.lifted;
}

/** What a row spreads on the element he presses to drag its note. */
export interface PassGrip {
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  onClickCapture: (e: ReactMouseEvent<HTMLElement>) => void;
}

/** The two handlers that make a row's note draggable onto a lane. `note` is read at the press, so a row may hand a
 *  function and build the note only when it is pressed. */
export function passGrip(note: PassNote | (() => PassNote)): PassGrip {
  return {
    onPointerDown: (e) => {
      eatClick = false;
      if (e.button !== 0) return;
      /* A press in a field he writes in places a caret; it never lifts a note. */
      const target = e.target as Element | null;
      if (target?.closest?.('input, textarea, [contenteditable]:not([contenteditable="false"])')) return;
      arm({
        note: typeof note === 'function' ? note() : note,
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        source: e.currentTarget,
        lifted: false,
      });
    },
    onClickCapture: (e) => {
      if (!eatClick) return;
      eatClick = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}

/** Lets go of anything held. For tests. */
export function resetPassGripForTest(): void {
  end();
  eatClick = false;
}
