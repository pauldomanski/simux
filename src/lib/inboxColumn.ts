

import { useSyncExternalStore } from 'react';

/** Where unread only is kept: present only while it is on. */
export const UNREAD_ONLY_KEY = 'dmux.inbox.unreadOnly';

/** Where the width he set is kept, in points: present only once he has dragged the edge. */
export const COLUMN_WIDTH_KEY = 'dmux.inbox.columnWidth';

/** THE COLUMN'S BOUNDS, in points. `least`: narrower, a row's title and its quiet line no longer read in full. `most`:
 *  wider, the column is no longer a column beside the right side. `stage`: the right side keeps at least this much, the
 *  chat, its message box and the bar (App.tsx `INBOX_COLUMN_FLOOR` is 296 + 340 + about 600). `own`: the column's own
 *  width on a narrow window, the floor of its token. `step`: one press of an arrow key on the edge. */
export const COLUMN_W = { least: 300, most: 560, stage: 600, own: 340, step: 16 } as const;

/** The edge's words: what it is, for a screen reader, and its tip. */
export const COLUMN_WORDS = {
  edge: 'Inbox width',
  edgeTip: 'Drag to set the inbox width. Double click for its own width.',
} as const;

const listeners = new Set<() => void>();

function told(): void {
  for (const listen of listeners) listen();
}

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  const onStorage = (event: StorageEvent): void => {
    if (event.key === null || event.key === UNREAD_ONLY_KEY || event.key === COLUMN_WIDTH_KEY) listen();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listen);
    window.removeEventListener('storage', onStorage);
  };
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* Storage refused: the choice still holds for this window until it closes. */
  }
  told();
}

/* ---- UNREAD ONLY ------------------------------------------------------------------------------------------------- */

/** Whether unread only is on. */
export function unreadOnlyKept(): boolean {
  return read(UNREAD_ONLY_KEY) === '1';
}

/** His press: on shows only the notes he has not read, off shows every note again. */
export function keepUnreadOnly(on: boolean): void {
  write(UNREAD_ONLY_KEY, on ? '1' : null);
}

/** Unread only, kept current. */
export function useUnreadOnly(): boolean {
  return useSyncExternalStore(subscribe, unreadOnlyKept, unreadOnlyKept);
}

/* ---- THE WIDTH --------------------------------------------------------------------------------------------------- */

/** The width he set, or null when he never set one (or storage holds something that is not a width in the bounds). */
export function columnWidthKept(): number | null {
  const raw = read(COLUMN_WIDTH_KEY);
  if (raw === null) return null;
  const width = Number(raw);
  return Number.isFinite(width) && width >= COLUMN_W.least && width <= COLUMN_W.most ? Math.round(width) : null;
}

/** His drag let go (or his arrow key): keep the width. Null forgets it, and the column takes its own width again. */
export function keepColumnWidth(width: number | null): void {
  write(COLUMN_WIDTH_KEY, width === null ? null : String(Math.round(width)));
}

/** The width he set, kept current. */
export function useColumnWidth(): number | null {
  return useSyncExternalStore(subscribe, columnWidthKept, columnWidthKept);
}

/** THE COLUMN'S OWN WIDTH on a window this wide, as the token draws it (src/styles/tokens.css `--inbox-panel-w`). */
export function columnOwnWidth(windowWidth: number): number {
  return Math.min(400, Math.max(COLUMN_W.own, windowWidth * 0.22));
}

/** THE MOST THE COLUMN MAY TAKE on this window: the right side keeps its room beside the left side, the column and the
 *  Inspector when it stands, never more than the most, and never less than the column's own width, so a window too
 *  small for more simply keeps the column as it always was. The same rule as App.module.css `.middleColumn`. */
export function columnWidthMost(room: { window: number; rail: number; inspector: number }): number {
  const fits = room.window - room.rail - room.inspector - COLUMN_W.stage;
  return Math.max(columnOwnWidth(room.window), Math.min(COLUMN_W.most, fits));
}

/** A width inside the bounds, in whole points. */
export function columnWidthWithin(width: number, most: number): number {
  return Math.round(Math.min(Math.max(width, COLUMN_W.least), Math.max(COLUMN_W.least, most)));
}

/** Back to nothing kept, for a test. */
export function resetInboxColumnForTest(): void {
  write(UNREAD_ONLY_KEY, null);
  write(COLUMN_WIDTH_KEY, null);
}
