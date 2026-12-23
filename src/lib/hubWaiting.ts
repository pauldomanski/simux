


/** One job waiting for the hub, as `hub_waiting` names it. */
export interface HubWaitingJob {
  takeId: string;
  sequence: number | null;
  /** What the job is for, in the lane's own words. */
  purpose: string | null;
  /** The job's title when its file has one, else its purpose; never empty here. */
  title: string | null;
  need: 'browser' | 'desktop' | 'sim' | null;
  kind: string | null;
  /** When the job joined the line, epoch MILLISECONDS, or null. */
  created: number | null;
  /** Its place in the whole line, counted from 1 by the writer, or null when the writer gave none. */
  queuePlace: number | null;
  /** How many jobs wait in the whole line, by the writer, or null. */
  queueTotal: number | null;
}

/** The server's own time at one read, and this Mac's time at that same read, both epoch ms. */
export interface HubServerClock {
  serverMs: number;
  readMs: number;
}

/** A place is fresh for under this long after the writer's pass (contract 9b). */
export const HUB_PLACES_FRESH_MS = 120_000;

/** A UTC stamp as the writer spells it: seconds, an optional fraction, and the Z. */
const UTC_STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u;

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function place(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : null;
}

/** A UTC stamp as epoch ms, or null when it is missing or does not parse as one. */
export function readHubStamp(value: unknown): number | null {
  if (typeof value !== 'string' || !UTC_STAMP.test(value.trim())) return null;
  const ms = Date.parse(value.trim());
  return Number.isFinite(ms) ? ms : null;
}

/**
 * THE `hub_waiting` LIST, in the writer's order. Anything but a list is no jobs, and an entry that
 * is not an object, or names neither a title nor a purpose, is left out: a job nobody can name is
 * not drawn. A place the writer did not give as a whole number from 1, or a place past its own
 * total, is read as no place, so the pill says "waiting" rather than an impossible "5 of 3".
 */
export function readHubWaiting(value: unknown): HubWaitingJob[] {
  if (!Array.isArray(value)) return [];
  const out: HubWaitingJob[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const job = entry as Record<string, unknown>;
    const purpose = text(job.purpose);
    const title = text(job.title) ?? purpose;
    if (title === null) continue;
    const queuePlace = place(job.queue_place);
    const queueTotal = place(job.queue_total);
    const whole = queuePlace !== null && queueTotal !== null && queuePlace <= queueTotal;
    out.push({
      takeId: text(job.take_id) ?? '',
      sequence: typeof job.sequence === 'number' && Number.isFinite(job.sequence) ? job.sequence : null,
      purpose,
      title,
      need: job.need === 'browser' || job.need === 'desktop' || job.need === 'sim' ? job.need : null,
      kind: text(job.kind),
      created: readHubStamp(job.created),
      queuePlace: whole ? queuePlace : null,
      queueTotal: whole ? queueTotal : null,
    });
  }
  return out;
}

/** The server's time now: its time at the read, plus what this Mac has counted since. Null when the
 *  read brought no server time back, and null when this Mac's clock ran backwards since the read,
 *  because then nothing it counted can be added. */
export function hubServerNow(clock: HubServerClock | null | undefined, localNow: number): number | null {
  if (clock === null || clock === undefined) return null;
  if (!Number.isFinite(clock.serverMs) || !Number.isFinite(clock.readMs) || !Number.isFinite(localNow)) return null;
  const since = localNow - clock.readMs;
  return since >= 0 ? clock.serverMs + since : null;
}

/**
 * MAY A PLACE IN LINE BE SHOWN (contract 9b and 9e). True only when the stamp parsed, the server's
 * time is known, and the stamp's age on that clock is zero or more and under 120 seconds. Every
 * other case is stale: no stamp, no server time, a stamp in the server's future, 120 seconds or more.
 */
export function hubPlacesFresh(stampMs: number | null | undefined, serverNowMs: number | null | undefined): boolean {
  if (stampMs === null || stampMs === undefined || !Number.isFinite(stampMs)) return false;
  if (serverNowMs === null || serverNowMs === undefined || !Number.isFinite(serverNowMs)) return false;
  const age = serverNowMs - stampMs;
  return age >= 0 && age < HUB_PLACES_FRESH_MS;
}
