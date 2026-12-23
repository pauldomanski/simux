


/** The least of an element this module needs. An interface rather than
 *  `HTMLElement` so a test can hand over a scripted box. */
export interface DockBox {
  getBoundingClientRect(): { top: number };
}

/** The cadence shared by dock age labels and the always visible top clock. */
export const DOCK_CLOCK_MS = 30_000;

let published: number | null = null;
let node: DockBox | null = null;
const subs = new Set<() => void>();

/** The dock hands its element over on mount and takes it back (null) on
 *  unmount. Nothing else may call this: two docks would race for the same
 *  slot, and there is only ever one band at the bottom of the console.
 *
 *  The element travels as well as the published number because the dock MOVES
 *  without resizing every time the window's height changes - it is pinned to
 *  the bottom of the console - and a ResizeObserver does not fire when an
 *  element only moves. A stored top would then be a coordinate older than the
 *  grid coordinate it is about to be compared with; measuring the tracked
 *  element at the moment a pane asks leaves no window in which the two can
 *  disagree. */
export function trackDockElement(el: DockBox | null): void {
  node = el;
}

/**
 * The viewport y of the dock's top edge, or null when nothing has measured
 * one - before the dock mounts, and after it unmounts.
 *
 * Consumers map null to Infinity: an unmeasured dock hides nothing. That is
 * the whole contract, and it is the safe direction now that the dock is a
 * clamp rather than the cover.
 */
export function dockTop(): number | null {
  if (node) return Math.round(node.getBoundingClientRect().top);
  return published;
}

/** The dock reports its own top edge here, on mount, on every resize of its
 *  box and on every window resize; null on unmount. Rounded, because
 *  sub-pixel churn on a layout measurement would wake every terminal in the
 *  window for a change nobody can see, and a no-op write is dropped without
 *  notifying for the same reason. */
export function publishDockTop(px: number | null): void {
  const next = px === null ? null : Math.round(px);
  if (next === published) return;
  published = next;
  subs.forEach((cb) => cb());
}

/** Subscribe to changes. Returns the unsubscribe. */
export function onDockTop(cb: () => void): () => void {
  subs.add(cb);
  return () => subs.delete(cb);
}

/** Test seam: back to a fresh module without a re-import. */
export function resetDockTopForTest(): void {
  published = null;
  node = null;
  subs.clear();
}
