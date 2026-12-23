/* ONE INTL FORMATTER PER SHAPE, NOT ONE PER WORD DRAWN (silk build S2, repair round, 20 Oct 2026).
 *
 * Building an `Intl.DateTimeFormat` costs far more than formatting with one, and a lane press draws the dock's reset
 * clocks, the queued pill's arrival line and every clock time in a background row inside its own frame: the profile of a
 * held press at four times slower read lib/headroom `clockTime` at 3.1 ms, lib/macClock `zoneLabel` at 1.8 ms and
 * `macZone` at 0.7 ms of the press's own time, nearly all of it constructing formatters. A formatter is a pure function of
 * its locale, its options and its zone, so one built for a shape answers every later call of that shape exactly as a new
 * one would. What could make a kept one wrong is said and closed here:
 *
 * - THE MAC'S ZONE. A formatter with no `timeZone` bakes in the zone the Mac was set to when it was built. So such a
 *   formatter is kept per zone, and the zone is read again for every task (`systemZone`): it is remembered only until
 *   the task that asked for it ends, and at once read again if the Mac's offset from UTC moved inside that task.
 * - THE CONSTRUCTOR ITSELF. Tests stand in their own `Intl.DateTimeFormat` to draw in another locale or zone; every kept
 *   formatter belongs to the constructor that built it, and a different constructor starts an empty cache.
 * - A ZONE THE ENGINE DOES NOT KNOW. Building the formatter throws exactly as before, and nothing is kept for it.
 */

type Ctor = typeof Intl.DateTimeFormat;

const KEPT_MAX = 128;
let owner: Ctor | null = null;
const kept = new Map<string, Intl.DateTimeFormat>();
let zoneNow: { zone: string; offset: number; owner: Ctor } | null = null;

function ownedBy(ctor: Ctor): void {
  if (owner === ctor) return;
  owner = ctor;
  kept.clear();
  zoneNow = null;
}

/** The zone the Mac is set to, as the engine reports it (UTC when it reports none), read once a task. */
export function systemZone(): string {
  const ctor = Intl.DateTimeFormat;
  ownedBy(ctor);
  const offset = new Date().getTimezoneOffset();
  if (zoneNow !== null && zoneNow.owner === ctor && zoneNow.offset === offset) return zoneNow.zone;
  let zone = 'UTC';
  try {
    const read = new ctor().resolvedOptions().timeZone;
    if (typeof read === 'string' && read !== '') zone = read;
  } catch { /* no zone data in this engine */ }
  zoneNow = { zone, offset, owner: ctor };
  queueMicrotask(() => { zoneNow = null; });
  return zone;
}

/**
 * A formatter for `locale` and `options`, built once per shape. `shape` names the options (the caller's own short key:
 * the options object is a fresh literal at every call site, so it cannot be the key). A formatter with no `timeZone` in
 * its options is kept per Mac zone; one with a `timeZone` is kept per that zone, which `shape` must carry.
 */
export function dateFormat(locale: string | undefined, options: Intl.DateTimeFormatOptions, shape: string): Intl.DateTimeFormat {
  const ctor = Intl.DateTimeFormat;
  ownedBy(ctor);
  const zone = options.timeZone === undefined ? systemZone() : '';
  const key = `${locale ?? ''}\u0000${shape}\u0000${zone}`;
  const was = kept.get(key);
  if (was !== undefined) return was;
  const made = new ctor(locale, options);
  if (kept.size >= KEPT_MAX) kept.clear();
  kept.set(key, made);
  return made;
}

/** Test seam: forget every kept formatter and the zone. */
export function resetIntlCacheForTest(): void {
  owner = null;
  kept.clear();
  zoneNow = null;
}
