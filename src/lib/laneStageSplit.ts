

import { useSyncExternalStore } from 'react';

/** The split's numbers, in points: the chat's least, the page's least, the gutter between them (the content row's own gap,
 *  LaneChat.module.css `.laneStageContent`), and one step of the divider's arrow keys. */
export const LANE_SPLIT = { chatLeast: 360, pageLeast: 400, gutter: 12, step: 24 } as const;

/**
 * THE STAGE A WEB PAGE MAY STAND BESIDE THE CHAT ON, AT THE LEAST: the chat's least, the divider's gutter and the page's
 * least, 360 + 12 + 400 = 772 points (the SIMUX lead's follow up of 15 Nov 2026: the split must be reachable in a normal
 * window). Until then a web page stood beside the chat only on the documents' line of 960 points
 * (components/lanestage/LaneStage `LANE_STAGE_SIDE_MIN`), so in a SIMUX tab on a 1440 or 1512 point Mac it never did.
 * Under this line a web page lies over the chat card, as on a narrow stage before; documents keep their 960 line.
 */
export const LANE_SPLIT_MIN = LANE_SPLIT.chatLeast + LANE_SPLIT.gutter + LANE_SPLIT.pageLeast;

/** The divider's words: its name for a screen reader, and its tip, which says what a drag and a double click do. */
export const LANE_SPLIT_WORDS = {
  edge: 'Page width',
  edgeTip: 'Drag to set the page width. Double click for half and half.',
} as const;

/** The most the page may take of `room`, in whole points: all of it but the chat's least, and never less than the page's
 *  own least. Rounded, not floored: a room laid out at a fraction of a point would otherwise leave the chat a point over
 *  its least at the far left, and the box's own most width (LaneSplit.module.css) holds the last fraction exactly. */
export function splitMost(room: number): number {
  return Math.max(LANE_SPLIT.pageLeast, Math.round(room - LANE_SPLIT.chatLeast));
}

/** `width` held inside the limits for `room`, in whole points. */
export function splitWithin(width: number, room: number): number {
  const least = LANE_SPLIT.pageLeast;
  return Math.round(Math.min(Math.max(width, least), splitMost(room)));
}

/** Half and half: the page's width when it and the chat share `room` equally, held inside the limits. */
export function splitHalf(room: number): number {
  return splitWithin(room / 2, room);
}

/** Is there room for the chat and the page at their least, side by side? */
export function splitFits(room: number): boolean {
  return room >= LANE_SPLIT.chatLeast + LANE_SPLIT.pageLeast;
}

const widths = new Map<string, number>();
let beside: ReadonlySet<string> = new Set();
const subs = new Set<() => void>();

function wake(): void {
  subs.forEach((cb) => cb());
}

function subscribe(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** The page width he left on this seat in this window, in points, or null: half and half. */
export function splitWidthKept(seat: string): number | null {
  return widths.get(seat) ?? null;
}

/** Keep the width he left on this seat, or forget it with null (the double click: half and half again). */
export function keepSplitWidth(seat: string, width: number | null): void {
  const was = widths.get(seat) ?? null;
  const next = width === null || !Number.isFinite(width) ? null : Math.round(width);
  if (was === next) return;
  if (next === null) widths.delete(seat); else widths.set(seat, next);
  wake();
}

/** React reader of `splitWidthKept`, for one seat. */
export function useSplitWidthKept(seat: string): number | null {
  return useSyncExternalStore(subscribe, () => splitWidthKept(seat), () => splitWidthKept(seat));
}

/** The chat says whether this seat's page stands beside its chat now. */
export function noteSplitDrawn(seat: string, drawn: boolean): void {
  if (beside.has(seat) === drawn) return;
  const next = new Set(beside);
  if (drawn) next.add(seat); else next.delete(seat);
  beside = next;
  wake();
}

/** Does this seat's page stand beside its chat now? */
export function splitDrawn(seat: string): boolean {
  return beside.has(seat);
}

/** React reader of `splitDrawn`, for one seat. */
export function useSplitDrawn(seat: string): boolean {
  return useSyncExternalStore(subscribe, () => beside.has(seat), () => beside.has(seat));
}

export function resetLaneSplitForTest(): void {
  widths.clear();
  beside = new Set();
  wake();
}
