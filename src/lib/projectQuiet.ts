import { macZone } from './macClock';



 
/** The hour on that zone's wall clock when the quiet ends by itself. */
export const QUIET_END_HOUR = 7;
/** The map bound: an entry is spent at its morning, so this only trims a mangled file. */
export const QUIET_PROJECTS_MAX = 200;

/** One quiet project. */
export interface ProjectQuietEntry {
  /** When it ends, epoch ms: the next 07:00 on the Mac's own clock after the press. */
  until: number;
  /** When he pressed it, epoch ms. */
  at: number;
}

/** Every quiet project, by project id. */
export type QuietProjects = Record<string, ProjectQuietEntry>;

export const NO_QUIET_PROJECTS: QuietProjects = {};

/** The menu's words. Plain, and the same words as the demo he saw. */
export const PROJECT_QUIET_WORDS = {
  /** The item that quiets it, with the end in his zone: "Quiet until 07:00 (SAST)". */
  quiet: (end: string) => `Quiet until ${end}`,
  /** The item that ends it early. */
  end: 'End quiet',
  /** The mark after the name, as its tip and spoken label. */
  mark: (end: string) => `Quiet until ${end}. Its notes still land, with no sound.`,
} as const;

interface WallClock { year: number; month: number; day: number; hour: number; minute: number; second: number }

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (f === undefined) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(zone, f);
  }
  return f;
}

/** The wall clock in `zone` at `at`, from the platform's zone data. Throws if the platform does not know the zone. */
function wallClock(at: number, zone: string): WallClock {
  const parts = formatterFor(zone).formatToParts(new Date(at));
  const n = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? NaN);
  /* An engine that writes midnight as 24 under h23 is read as 0 of the same day. */
  const hour = n('hour') % 24;
  const out = { year: n('year'), month: n('month'), day: n('day'), hour, minute: n('minute'), second: n('second') };
  if (Object.values(out).some((v) => !Number.isFinite(v))) throw new Error(`no wall clock for ${zone}`);
  return out;
}

/** How far `zone`'s wall clock is ahead of UTC at `at`, in ms, as its zone data says for that instant. */
function zoneAhead(at: number, zone: string): number {
  const w = wallClock(at, zone);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - Math.floor(at / 1000) * 1000;
}

/** The instant `zone`'s wall clock reads year, month, day at `hour`:00. Asked of the zone data twice, so a day on which
 *  the clocks change is read at the offset of the hour itself. */
function instantAt(year: number, month: number, day: number, hour: number, zone: string): number {
  const asUtc = Date.UTC(year, month - 1, day, hour, 0, 0);
  let at = asUtc - zoneAhead(asUtc, zone);
  at = asUtc - zoneAhead(at, zone);
  return at;
}

/** THE NEXT MORNING: the first instant after `now` at which `zone`'s wall clock reads `hour`:00. Where the platform
 *  cannot read the zone, the Mac's own clock decides (its local `hour`:00), the closest honest answer it has. */
export function nextMorning(now: number, zone: string = macZone(), hour: number = QUIET_END_HOUR): number {
  try {
    const w = wallClock(now, zone);
    for (let step = 0; step < 3; step += 1) {
      const day = new Date(Date.UTC(w.year, w.month - 1, w.day + step));
      const at = instantAt(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), hour, zone);
      if (at > now) return at;
    }
  } catch {
    /* No zone data for this zone: the Mac's own clock below. */
  }
  const local = new Date(now);
  local.setHours(hour, 0, 0, 0);
  if (local.getTime() <= now) local.setDate(local.getDate() + 1);
  return local.getTime();
}

/** The end as he reads it: "07:00 (SAST)", on the zone's own wall clock, with the zone in brackets. */
export function quietEndWords(until: number, zone: string = macZone()): string {
  const two = (v: number): string => String(v).padStart(2, '0');
  try {
    const w = wallClock(until, zone);
    return `${two(w.hour)}:${two(w.minute)} (${zoneWord(until, zone)})`;
  } catch {
    const d = new Date(until);
    return `${two(d.getHours())}:${two(d.getMinutes())}`;
  }
}

/** The zone's short name: SAST for South Africa, else what the platform calls it. */
function zoneWord(at: number, zone: string): string {
  if (zone === 'Africa/Johannesburg') return 'SAST';
  try {
    const part = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'short' }).formatToParts(new Date(at))
      .find((p) => p.type === 'timeZoneName')?.value;
    return part ?? zone;
  } catch {
    return zone;
  }
}

/** One entry read defensively: anything but two finite times is no entry (that project is loud). */
function readEntry(value: unknown): ProjectQuietEntry | null {
  if (typeof value !== 'object' || value === null) return null;
  const { until, at } = value as Record<string, unknown>;
  if (typeof until !== 'number' || !Number.isFinite(until)) return null;
  if (typeof at !== 'number' || !Number.isFinite(at)) return null;
  return { until, at };
}

/** The whole map as estate.json holds it. An entry already spent at `now` is dropped, so a quiet that ended while the
 *  app was shut is simply over. */
export function readQuietProjects(value: unknown, now: number = Date.now()): QuietProjects {
  const out: QuietProjects = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out;
  for (const [id, entry] of Object.entries(value as Record<string, unknown>).slice(0, QUIET_PROJECTS_MAX)) {
    const read = readEntry(entry);
    if (read !== null && read.until > now) out[id] = read;
  }
  return out;
}

/** Is this project quiet at `now`? */
export function projectIsQuiet(quiet: QuietProjects, projectId: string, now: number): boolean {
  if (!Object.prototype.hasOwnProperty.call(quiet, projectId)) return false;
  return quiet[projectId].until > now;
}

/** When this project's quiet ends, if it is quiet at `now`, else null. */
export function projectQuietUntil(quiet: QuietProjects, projectId: string, now: number): number | null {
  return projectIsQuiet(quiet, projectId, now) ? quiet[projectId].until : null;
}

/** Quiet one project from `now` until the next 07:00 in its zone. Spent entries are dropped on the way. */
export function quietProject(quiet: QuietProjects, projectId: string, now: number): QuietProjects {
  const next: QuietProjects = {};
  for (const [id, entry] of Object.entries(quiet)) if (entry.until > now) next[id] = entry;
  next[projectId] = { until: nextMorning(now), at: now };
  return next;
}

/** End one project's quiet now. The same map back when it was not quiet. */
export function endProjectQuiet(quiet: QuietProjects, projectId: string): QuietProjects {
  if (!Object.prototype.hasOwnProperty.call(quiet, projectId)) return quiet;
  const next = { ...quiet };
  delete next[projectId];
  return next;
}

/** IS THIS ARRIVAL'S CALL QUIETED: its project is quiet at `now` and none of its filings is marked important. A note in
 *  no project is never quieted. */
export function arrivalQuieted(
  quiet: QuietProjects,
  projectId: string | null,
  important: boolean,
  now: number,
): boolean {
  if (projectId === null || important) return false;
  return projectIsQuiet(quiet, projectId, now);
}
