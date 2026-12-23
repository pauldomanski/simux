/* WHAT COVERS A BROWSER PANE'S BOX (browser tabs, stage 2).
 *
 * A native page sits above all of DMUX's HTML, so a menu or dialog drawn over
 * a browser pane would sit hidden beneath the page. This module is the pure
 * half of finding out whether anything of DMUX's is over a box: a grid of
 * sample points across the box's rectangle, and a verdict from what the page
 * says is on top at each. The hit test is injected, because jsdom has none;
 * the real one is (x, y) => document.elementFromPoint(x, y), which skips
 * elements with pointer-events: none (DMUX's tip layer), as wanted: hovering a
 * tip must not hide the page.
 */

export interface CoverRect { x: number; y: number; width: number; height: number }
export interface CoverPoint { x: number; y: number }

/** Points across `rect`, no more than `spacing` apart in either direction,
 *  kept `inset` inside every edge, always including the four inset corners.
 *  A rect too small to hold a point gives none. */
export function coverPoints(rect: CoverRect, spacing = 48, inset = 4): CoverPoint[] {
  const axis = (start: number, size: number): number[] => {
    const lo = start + inset;
    const hi = start + size - inset;
    if (!(hi >= lo) || size <= 0) return [];
    const steps = Math.max(1, Math.ceil((hi - lo) / spacing));
    const out: number[] = [];
    for (let i = 0; i <= steps; i += 1) out.push(lo + ((hi - lo) * i) / steps);
    return [...new Set(out)];
  };
  const xs = axis(rect.x, rect.width);
  const ys = axis(rect.y, rect.height);
  const points: CoverPoint[] = [];
  for (const y of ys) for (const x of xs) points.push({ x, y });
  return points;
}

/** True when, at any point, something other than the box or what is inside it
 *  is on top. Nothing on top (null) is not a cover. */
export function coverDecision(
  points: CoverPoint[],
  topAt: (x: number, y: number) => Element | null,
  box: Element,
): boolean {
  for (const { x, y } of points) {
    const top = topAt(x, y);
    if (top && top !== box && !box.contains(top)) return true;
  }
  return false;
}
