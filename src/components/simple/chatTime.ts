/* THE CHAT'S TIMES, written once for the thread and the Now card (Look C, 7 Oct 2026). Every time a person reads here is
 * this Mac's own clock; no dash in anything this file writes (canon 17a). */

/** Under a minute in seconds ("4s"), then minutes and seconds ("1 min 12 s"), as the frames' clock reads. */
export function clockWords(ms: number): string {
  const whole = Math.max(0, Math.floor(ms / 1000));
  if (whole < 60) return `${whole}s`;
  return `${Math.floor(whole / 60)} min ${whole % 60} s`;
}

/** How long a finished turn worked, to the minute once it passes one ("1 min"), in hours past sixty. */
export function workedWords(ms: number): string {
  const whole = Math.max(0, Math.round(ms / 1000));
  if (whole < 60) return `${whole}s`;
  const min = Math.round(whole / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** A time of day on this Mac's own clock, as "18:33". */
export function dayTime(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** THE NOW CARD'S RUNNING CLOCK: minutes and seconds ("27:04"), then hours, minutes and seconds ("1:12:05"). */
export function runWords(ms: number): string {
  const whole = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${String(m).padStart(2, '0')}:${s}`;
}

/** A wait in whole minutes ("13 min"), as the Now card says how long it has waited. */
export function waitWords(ms: number): string {
  return `${Math.max(0, Math.floor(ms / 60_000))} min`;
}
