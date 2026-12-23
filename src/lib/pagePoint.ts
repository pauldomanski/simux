

import { useSyncExternalStore } from 'react';

/** Every word pointing puts on screen. `lane` is the lane's display name. */
export const PAGE_POINT_WORDS = {
  key: 'Point',
  keyTip: 'Point at a spot on the page, then say what to change there (⌘P)',
  stopTip: 'Stop pointing at the page (Esc)',
  chip: (n: number): string => `Point ${n}`,
  chipTip: (n: number, across: number, down: number, lane: string): string => (
    `Point ${n}, ${across}% across and ${down}% down the page. Only the place goes to ${lane}: the page runs sealed, `
    + 'so SIMUX cannot see what is under it or take a picture of it.'
  ),
  remove: (n: number): string => `Remove Point ${n}`,
  marker: (n: number): string => `Point ${n}`,
  markerSent: (n: number): string => `Point ${n}, sent`,
  layer: 'Press a spot on the page to point at it',
} as const;

/** The page's width setting, as its window names it (components/kinds/page `PageWidth`). */
export type PointWidth = 'full' | 'phone';

/** One spot he pressed on the page. */
export interface PagePoint {
  id: number;
  /** Its number on the page: "Point 1". */
  n: number;
  /** Where he pressed, as a share of the page as shown, 0 to 1 across and down. */
  x: number;
  y: number;
  /** The page's own view when he pressed, in its own pixels (the frame lays the page out at this size). */
  w: number;
  h: number;
  /** The page's width setting then: a marker shows only at the width it was made at. */
  width: PointWidth;
  /** The version of the page he pressed on. */
  sha: string;
   
  sent: boolean;
}

/** What one page's pointing holds now. */
export interface PagePoints {
  /** Pointing is on: the next press on the page drops a point. */
  on: boolean;
  points: readonly PagePoint[];
  /** The version of the page on the stage, as its window last said, or null before it has. */
  sha: string | null;
}

const NONE: PagePoints = Object.freeze({ on: false, points: Object.freeze([]) as readonly PagePoint[], sha: null });

/** THE KEY: the page's box, exactly as the chat's box keys its pictures (components/media/LivePage `LiveWords`). */
export function pagePointKey(o: { host: string; lane: string; note: string; item: string }): string {
  return `${o.host}\u0000${o.lane}\u0000${o.note}\u0000${o.item}`;
}

/* ---- THE ONE MEMORY ------------------------------------------------------------------------------------------------- */

/** Pages kept at most: a bound on memory only. The oldest go first. */
const KEPT = 40;

let records = new Map<string, PagePoints>();
let serial = 0;
let stamp = 0;
const listeners = new Set<() => void>();

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

/** Hearers of one page's change by its key (lib/secondScreen), told whether the change came from another window. */
const keyed = new Set<(key: string, mirrored: boolean) => void>();
/** True while a change from another window is written, so it is not sent back. */
let mirroring = false;

function write(key: string, next: PagePoints): void {
  records.delete(key);
  if (next.on || next.points.length > 0 || next.sha !== null) records.set(key, next);
  while (records.size > KEPT) {
    const oldest = records.keys().next().value;
    if (oldest === undefined) break;
    records.delete(oldest);
  }
  stamp += 1;
  for (const listen of [...listeners]) listen();
  for (const hearKey of [...keyed]) hearKey(key, mirroring);
}

/** EACH CHANGE TO ONE PAGE'S POINTS, by its key, for the window on his other screen (lib/secondScreen). */
export function onPagePointsChange(hearKey: (key: string, mirrored: boolean) => void): () => void {
  keyed.add(hearKey);
  return () => { keyed.delete(hearKey); };
}

/** ANOTHER WINDOW'S MEMORY OF ONE PAGE (lib/secondScreen): the page on his other screen and the chat's box here hold one
 *  memory, so a point made over there is a chip here, and a chip cleared here is a marker gone there. Written whole, and
 *  never sent back. The serial moves past every point it holds, so a point made here later never shares a number. */
export function mirrorPagePoints(key: string, next: PagePoints): void {
  const was = pagePoints(key);
  if (JSON.stringify(was) === JSON.stringify(next)) return;
  for (const point of next.points) serial = Math.max(serial, point.id);
  mirroring = true;
  try {
    write(key, { on: next.on === true, points: next.points.map((point) => Object.freeze({ ...point })), sha: next.sha ?? null });
  } finally {
    mirroring = false;
  }
}

/** What one page holds now. */
export function pagePoints(key: string): PagePoints {
  return records.get(key) ?? NONE;
}

/** {@link pagePoints}, kept current. */
export function usePagePoints(key: string): PagePoints {
  useSyncExternalStore(subscribe, () => stamp, () => stamp);
  return pagePoints(key);
}

/** The points not sent yet, in the order he made them: the chips in the box. */
export function draftPoints(key: string): readonly PagePoint[] {
  return pagePoints(key).points.filter((point) => !point.sent);
}

/** Pointing on or off. */
export function setPointing(key: string, on: boolean): void {
  const was = pagePoints(key);
  if (was.on === on) return;
  write(key, { ...was, on });
}

/** Pointing on when it was off, off when it was on. */
export function togglePointing(key: string): void {
  setPointing(key, !pagePoints(key).on);
}

/** A share held to the page: 0 to 1, and 0 for a number that is not one. */
function share(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/** A PRESS ON THE PAGE: a new point, numbered one past the highest on the page now, so no two markers share a number. */
export function addPoint(key: string, spot: Pick<PagePoint, 'x' | 'y' | 'w' | 'h' | 'width' | 'sha'>): PagePoint {
  const was = pagePoints(key);
  const n = was.points.reduce((top, point) => Math.max(top, point.n), 0) + 1;
  const point: PagePoint = Object.freeze({
    id: ++serial, n, x: share(spot.x), y: share(spot.y), w: Math.round(spot.w), h: Math.round(spot.h), width: spot.width,
    sha: spot.sha, sent: false,
  });
  write(key, { ...was, points: [...was.points, point] });
  return point;
}

/** His x on a chip: the point and its marker go. */
export function removePoint(key: string, id: number): void {
  const was = pagePoints(key);
  if (!was.points.some((point) => point.id === id)) return;
  write(key, { ...was, points: was.points.filter((point) => point.id !== id) });
}

 
export interface PointSend {
  points: readonly PagePoint[];
  /** Sent: they stay quiet on the page. Not sent: they are his chips again. */
  settle: (sent: boolean) => void;
}



export function takePoints(key: string): PointSend {
  const was = pagePoints(key);
  const going = was.points.filter((point) => !point.sent);
  const ids = new Set(going.map((point) => point.id));
  if (going.length > 0 || was.on) {
    write(key, { ...was, on: false, points: was.points.map((point) => (ids.has(point.id) ? { ...point, sent: true } : point)) });
  }
  return {
    points: going,
    settle: (sent) => {
      if (sent || ids.size === 0) return;
      const now = pagePoints(key);
      if (!now.points.some((point) => ids.has(point.id))) return;
      write(key, { ...now, points: now.points.map((point) => (ids.has(point.id) ? { ...point, sent: false } : point)) });
    },
  };
}

/** THE PAGE'S VERSION, as its window says it: a new version is the lane's next round, so every sent point made on an
 *  earlier one goes. A point not sent stays, its chip in the box; its marker shows only on the version it was made on. */
export function notePagePointVersion(key: string, sha: string): void {
  const was = pagePoints(key);
  if (was.sha === sha) return;
  const points = was.sha === null ? was.points : was.points.filter((point) => !point.sent || point.sha === sha);
  write(key, { ...was, sha, points });
}

/** The markers to draw on the page now: the points made on this version at this width. */
export function markersOn(points: readonly PagePoint[], sha: string, width: PointWidth): PagePoint[] {
  return points.filter((point) => point.sha === sha && point.width === width);
}

/** A share as a whole percentage, as the chip and the lane read it. */
export function percent(value: number): number {
  return Math.round(share(value) * 100);
}

/* ---- THE WORDS THAT GO TO THE LANE ------------------------------------------------------------------------------------ */

/** One point as the lane reads it: its number, the version it was made on where that is not the one sent, its share of
 *  the page as shown, and its place in the page's own view. */
export function pointLine(point: PagePoint, sha: string): string {
  const version = point.sha === sha ? '' : ` (on version ${point.sha.slice(0, 7)})`;
  const x = Math.round(point.x * point.w);
  const y = Math.round(point.y * point.h);
  return `Point ${point.n}${version}: ${percent(point.x)}% across and ${percent(point.y)}% down the page as shown `
    + `(x ${x}, y ${y} of its ${point.w} by ${point.h} view).`;
}

/** The one line after the points: the page's path, and what could not be sent with them. */
export function pointsFooter(media: string): string {
  return `The points are on ${media}, where the page stood in view. The page runs sealed in SIMUX, so its scroll, the `
    + 'part under each point and a picture of it could not be sent.';
}



export function pointWords(words: string, points: readonly PagePoint[], page: { media: string; sha: string }): string {
  const text = words.trim();
  if (points.length === 0) return text;
  const lines = [...points.map((point) => pointLine(point, page.sha)), pointsFooter(page.media)];
  return text === '' ? lines.join('\n') : `${text}\n${lines.join('\n')}`;
}

const POINT_LINE = /^Point (\d+)(?: \(on version [0-9a-f]{7}\))?: \d+% across and \d+% down the page as shown \(x \d+, y \d+ of its \d+ by \d+ view\)\.$/;
const POINTS_FOOTER = /^The points are on .+, where the page stood in view\. The page runs sealed in SIMUX, so its scroll, the part under each point and a picture of it could not be sent\.$/;



export function pointsOf(words: string): { words: string; points: number[] } {
  const lines = words.replace(/\r\n?/g, '\n').split('\n');
  let end = lines.length;
  while (end > 0 && lines[end - 1]!.trim() === '') end -= 1;
  if (end === 0 || !POINTS_FOOTER.test(lines[end - 1]!.trim())) return { words: words.trim(), points: [] };
  let start = end - 1;
  const points: number[] = [];
  while (start > 0) {
    const said = POINT_LINE.exec(lines[start - 1]!.trim());
    if (said === null) break;
    points.unshift(Number(said[1]));
    start -= 1;
  }
  if (points.length === 0) return { words: words.trim(), points: [] };
  return { words: lines.slice(0, start).join('\n').trim(), points };
}

/** Back to the first state, for a test. */
export function resetPagePointsForTest(): void {
  records = new Map();
  serial = 0;
  stamp += 1;
  for (const listen of [...listeners]) listen();
}
