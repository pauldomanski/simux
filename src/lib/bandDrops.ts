




 
export const BAND_DROP_ORDER = [
  'fable', 'sevenDay', 'fiveHour', 'clock', 'effort', 'model', 'name',
] as const;

export type BandUnit = typeof BAND_DROP_ORDER[number];





export const DOCK_BAND_DROP_ORDER = [
  'job', 'air', 'meters', 'clock', 'sevenDay', 'fiveHourBack', 'fiveHour', 'accountWord', 'uploadWord', 'effort', 'model',
  'name',
] as const;

export type DockBandUnit = typeof DOCK_BAND_DROP_ORDER[number];

/** Past this the band is the emblem and CTX, and there is nothing left to
 *  give up: the row clips rather than losing the one reading that matters. */
export const MAX_BAND_DROPS = BAND_DROP_ORDER.length;

/** The same cap for the console's shorter list. */
export const MAX_DOCK_BAND_DROPS = DOCK_BAND_DROP_ORDER.length;

/** WHAT IS STILL ON THE ROW at a given rung, for whichever list the band is
 *  climbing. A unit is drawn while the ladder has not reached it. */
export function unitsAt<Unit extends string>(
  drops: number,
  order: readonly Unit[],
): Record<Unit, boolean> {
  const shown = {} as Record<Unit, boolean>;
  order.forEach((unit, at) => { shown[unit] = drops <= at; });
  return shown;
}

/** The chat band's units at a given rung. */
export function bandUnitsAt(drops: number): Record<BandUnit, boolean> {
  return unitsAt(drops, BAND_DROP_ORDER);
}

/** The console band's units at a given rung. */
export function dockBandUnitsAt(drops: number): Record<DockBandUnit, boolean> {
  return unitsAt(drops, DOCK_BAND_DROP_ORDER);
}

export interface BandMeasure {
  /** The row's own width. Zero means nothing has been laid out yet. */
  room: number;
  /** How wide the row's content actually is. */
  content: number;
}

/** The margin a rung has to clear before the band climbs back up, in pixels.
 *  Small enough that a real resize is answered, wide enough that a row on a
 *  boundary does not oscillate. */
export const BAND_CLIMB_MARGIN = 12;

/**
 * The next rung, given where the band is and what it just measured.
 *
 * `failedAt` is the width that could not hold the row at each rung it left,
 * which is what makes the climb honest: coming back up needs more room than
 * the rung below actually failed in, not merely enough room for what is on the
 * row right now.
 *
 * Returns the same number when nothing should move, so a caller can skip the
 * write and the render with a plain comparison.
 *
 * `max` is the length of the caller's own list, so the two bands share this
 * arithmetic without sharing a ladder: the chat's seven rungs and the
 * console's five are the same maths run to different caps.
 */
export function nextBandDrops(
  drops: number,
  measure: BandMeasure,
  failedAt: ReadonlyMap<number, number>,
  max: number = MAX_BAND_DROPS,
): number {
  if (measure.room < 1) return drops;
  const over = measure.content - measure.room;
  if (over > 1) return drops < max ? drops + 1 : drops;
  if (drops <= 0) return drops;
  const failed = failedAt.get(drops - 1);
  return failed === undefined || measure.room > failed + BAND_CLIMB_MARGIN
    ? drops - 1
    : drops;
}
