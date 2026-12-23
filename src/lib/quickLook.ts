

import { useSyncExternalStore } from 'react';
import { chatShows, type ChatTurn } from './laneChat';
import { zoneLabel, zoneOffsetMinutes } from './macClock';
import { recapWords, sentencesOf } from './quickLookWords';

/* ------------------------------------------------------------------------------------------------
 * THE KEY AND WHO OWNS IT
 * --------------------------------------------------------------------------------------------- */

/** Is this the space bar, on any keyboard layout? */
export function isSpaceKey(e: Pick<KeyboardEvent, 'key' | 'code'>): boolean {
  return e.code === 'Space' || e.key === ' ' || e.key === 'Spacebar';
}

/** Inputs a person cannot type words into: Space presses or ticks them instead. */
const PRESS_INPUTS = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file', 'color', 'image']);

/** Is the keyboard in a text field, where Space types a space as always: a text input, a text area (a terminal's own
 *  included), an editable or a text box by its role? */
export function isTextField(el: Element | null): boolean {
  if (el === null) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !PRESS_INPUTS.has(el.type);
  if (el instanceof HTMLSelectElement) return true;
  const role = el.getAttribute('role');
  if (role === 'textbox' || role === 'searchbox' || role === 'combobox' || role === 'spinbutton') return true;
  return el.closest('[contenteditable]:not([contenteditable="false"])') !== null;
}

/** A lane's row on the left side, by its machine field: a lane row, or Assistant's own row. */
export const PEEK_ROW = '[data-agent-row], [data-assistant-seat]';

/** The lane a row stands for, or null for an element that is no lane row. */
export function peekLaneOf(row: Element | null): string | null {
  if (row === null) return null;
  return row.getAttribute('data-agent-row') ?? row.getAttribute('data-assistant-seat');
}

/** Which row a Space would peek at: the row under the pointer, else the row holding the keyboard (a row inside `within`,
 *  the left side, when it is named); never while the keyboard is in a text field. Null: Space is not the peek's, and
 *  goes where it always went. */
export function peekTarget(pointed: Element | null, focused: Element | null, within: Element | null = null): Element | null {
  if (isTextField(focused)) return null;
  if (pointed !== null) return pointed;
  if (focused === null || (within !== null && !within.contains(focused))) return null;
  return focused.matches(PEEK_ROW) ? focused : null;
}

/* ------------------------------------------------------------------------------------------------
 * THE WORDS
 * --------------------------------------------------------------------------------------------- */

/** About this many characters of the reply are drawn: three or four lines of the card, whole sentences only. */
export const PEEK_REPLY_CHARS = 170;

/** As much of a chat turn as the peek reads. */
export type PeekTurn = Pick<ChatTurn, 'you' | 'update' | 'run' | 'machine' | 'endedAt' | 'rows'>;

/** The latest reply as the card draws it: its lead lines in plain words, and when it was said. */
export interface PeekReply {
  words: string;
  at: number | null;
}

/** A reply's lead lines: its first sentences in plain words, no marks and no dash standing as a pause, as many whole
 *  sentences as fit {@link PEEK_REPLY_CHARS}; the first always stands whole, however long. Empty when it said nothing. */
export function peekWords(text: string, chars: number = PEEK_REPLY_CHARS): string {
  const out: string[] = [];
  let used = 0;
  for (const sentence of sentencesOf(text)) {
    const plain = recapWords(sentence);
    if (plain === '') continue;
    const cost = (out.length === 0 ? 0 : 1) + plain.length;
    if (out.length > 0 && used + cost > chars) break;
    out.push(plain);
    used += cost;
  }
  return out.join(' ');
}

/**
 * THE LANE'S LATEST REPLY: the newest turn that has ended and that its chat draws (his message and its answer, its latest
 * update, or a finished run of its own: laneChat `chatShows`), read from the last thing it said in that turn. A turn
 * still at work is not a reply yet. Null when it has said nothing the chat draws.
 */
export function peekReply(turns: readonly PeekTurn[]): PeekReply | null {
  for (let t = turns.length - 1; t >= 0; t -= 1) {
    const turn = turns[t];
    if (turn.endedAt === null) continue;
    const shown = chatShows(turn);
    if (shown !== 'turn' && shown !== 'run') continue;
    for (let i = turn.rows.length - 1; i >= 0; i -= 1) {
      const row = turn.rows[i];
      if (row.kind !== 'say') continue;
      const text = [row.lead ?? '', ...row.parts.filter((p) => p.kind === 'words').map((p) => p.text)].join('\n').trim();
      const words = peekWords(text);
      if (words !== '') return { words, at: row.at ?? turn.endedAt };
    }
  }
  return null;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const DAY_MS = 86_400_000;

/** When the reply was said, on the wall clock of `zone` with the zone in brackets: "18:42 (SAST)" today, "Yesterday
 *  18:42 (SAST)", or "Tue 27 Oct 18:42 (SAST)", the day judged against `now` in the same zone. */
export function peekWhen(at: number, now: number, zone: string): string {
  const offset = zoneOffsetMinutes(zone, at) ?? 0;
  const wall = new Date(at + offset * 60_000);
  const nowWall = new Date(now + (zoneOffsetMinutes(zone, now) ?? 0) * 60_000);
  const two = (n: number): string => String(n).padStart(2, '0');
  const time = `${two(wall.getUTCHours())}:${two(wall.getUTCMinutes())} (${zoneLabel(zone, at)})`;
  const dayOf = (d: Date): number => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const days = Math.round((dayOf(nowWall) - dayOf(wall)) / DAY_MS);
  if (days <= 0) return time;
  if (days === 1) return `Yesterday ${time}`;
  return `${WEEKDAYS[wall.getUTCDay()]} ${wall.getUTCDate()} ${MONTHS[wall.getUTCMonth()]} ${time}`;
}

/** What the lane is doing now, in the card's last line: "Working: <its step>" while it works, "Waiting on you" while it
 *  asks him something, else "Idle". The step words are the working line's own (lib/liveLine), one line, plain. */
export function peekNow(state: { working: boolean; asking: boolean; step: string | null }): string {
  if (state.asking) return 'Waiting on you';
  if (!state.working) return 'Idle';
  const step = state.step === null ? '' : recapWords(state.step);
  return step === '' ? 'Working' : `Working: ${step}`;
}

/** How often an open card reads its lane again, so what it is doing stays true while he looks. */
export const PEEK_TICK_MS = 1000;

/** The card's words while the lane's chat is still being read, and when it holds no reply. */
export const PEEK_READING = 'Reading its latest reply';
export const PEEK_NO_REPLY = 'No reply yet';

/* ------------------------------------------------------------------------------------------------
 * WHERE THE CARD STANDS
 * --------------------------------------------------------------------------------------------- */

export interface PeekBox { left: number; top: number; width: number; height: number }

/** The gap between the row and the card, and the card's least distance from the window's edge. */
export const PEEK_GAP = 10;
export const PEEK_MARGIN = 8;

/**
 * WHERE THE CARD STANDS: beside the row, never over it, and inside the window. To the right of the row, its top level
 * with the row's; else to its left; else under it, else over it; then held inside the window. Its top moves up when it
 * would run past the window's foot.
 */
export function peekPlace(row: PeekBox, card: { width: number; height: number }, win: { width: number; height: number }): { left: number; top: number } {
  const clampTop = (top: number): number => Math.max(PEEK_MARGIN, Math.min(top, win.height - PEEK_MARGIN - card.height));
  const clampLeft = (left: number): number => Math.max(PEEK_MARGIN, Math.min(left, win.width - PEEK_MARGIN - card.width));
  const right = row.left + row.width + PEEK_GAP;
  if (right + card.width <= win.width - PEEK_MARGIN) return { left: right, top: clampTop(row.top) };
  const left = row.left - PEEK_GAP - card.width;
  if (left >= PEEK_MARGIN) return { left, top: clampTop(row.top) };
  const below = row.top + row.height + PEEK_GAP;
  if (below + card.height <= win.height - PEEK_MARGIN) return { left: clampLeft(row.left), top: below };
  return { left: clampLeft(row.left), top: Math.max(PEEK_MARGIN, row.top - PEEK_GAP - card.height) };
}

/* ------------------------------------------------------------------------------------------------
 * THE ONE OPEN PEEK
 * --------------------------------------------------------------------------------------------- */

let open: string | null = null;
const subs = new Set<() => void>();

function changed(): void {
  subs.forEach((cb) => cb());
}

/** Open the peek on a lane, by its id. */
export function openPeek(lane: string): void {
  if (open === lane) return;
  open = lane;
  changed();
}

/** Close the peek. */
export function closePeek(): void {
  if (open === null) return;
  open = null;
  changed();
}

/** The lane the peek is open on, or null. */
export function peekOpen(): string | null {
  return open;
}

export function onPeekChange(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** The lane the peek is open on, for a component. */
export function usePeekOpen(): string | null {
  return useSyncExternalStore(onPeekChange, peekOpen, peekOpen);
}
