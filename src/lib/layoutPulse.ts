


/** How long after a discrete layout act the frame observer fits at once. */
export const LAYOUT_PULSE_MS = 150;

/* THE CLOCK IS MONOTONIC AND THE AGE IS NONNEGATIVE (PULSECLOCK, r16
 * finding P3-1). The pulse rode `Date.now` with a bare `now - pulsedAt <
 * 150`, so a wall-clock correction stepping backward left the fast fit
 * armed until time caught the old value: a fixed 150ms lifetime turned
 * open-ended by an NTP nudge. Two rails now, either sufficient alone:
 * `performance.now` cannot step backward, and the age check refuses a
 * negative age anyway, so even an injected clock that runs backward
 * disarms instead of arming. */

/** The pulse marker for "never pulsed". Not 0: the monotonic clock starts
 *  near zero at page load, and a zero marker would read as a live pulse for
 *  the app's first {@link LAYOUT_PULSE_MS}. */
const NEVER = Number.NEGATIVE_INFINITY;

let pulsedAt = NEVER;

/** The store's discrete layout actions (split, close, new tab, tab switch)
 *  call this beside their `noteLayoutIntent`. */
export function noteLayoutPulse(now = performance.now()): void {
  pulsedAt = now;
}

/** Is a discrete layout act fresh enough that a frame fit should not wait?
 *  The age must be NONNEGATIVE: a reading from before the pulse proves
 *  nothing about the pulse, so it answers false rather than fast. */
export function recentLayoutPulse(now = performance.now()): boolean {
  const age = now - pulsedAt;
  return age >= 0 && age < LAYOUT_PULSE_MS;
}

/** The frame observer's debounce for this moment, in ms. Pure, so the choice
 *  itself is pinnable: 0 inside a pulse window, the drag debounce outside. */
export function frameFitDelay(now = performance.now()): number {
  return recentLayoutPulse(now) ? 0 : 90;
}

/** Test seam: put the pulse back to "never", so one file's act cannot leak
 *  into the next file's timing. */
export function resetLayoutPulseForTest(): void {
  pulsedAt = NEVER;
}
