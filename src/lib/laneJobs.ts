


/** The schema the worker writer stamps on every lane jobs file. */
export const LANE_JOBS_SCHEMA = 'lane_jobs@1';

/** What the pill and the list say for a job whose label is empty after trimming. The writer never
 *  records one (the label is what makes a job), so this is only a reader's guard. */
export const LANE_JOBS_NO_LABEL = 'A long job for this lane';

/** One live job, as the dock reads it. */
export interface LaneJob {
  pid: number;
  /** The lane's own sentence, from ESTATE_ROUND_LABEL. */
  label: string;
  /** When the job's root process started, epoch MILLISECONDS, or null when the file did not say. */
  startedAt: number | null;
  /** The job's log, when its wrapper named one in ESTATE_ROUND_LOG. */
  log: string | null;
}

/** One lane's jobs file, read: the live jobs, or the reason there is nothing to draw. */
export type LaneJobsRead =
  | { kind: 'items'; lane: string | null; items: readonly LaneJob[] }
  | { kind: 'absent'; detail: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A label as one line of plain words, or the guard when nothing is left. */
function cleanLabel(raw: unknown): string {
  const words = typeof raw === 'string' ? raw.replace(/\s+/gu, ' ').trim() : '';
  return words === '' ? LANE_JOBS_NO_LABEL : words;
}

/**
 * Parse one lane_jobs@1 file. `live` is the set of pids the far side's `kill -0` proved running
 * when the bytes crossed: a job whose pid is not in it has ended and is not drawn, the worker
 * line's own law (the reader never probes a pid itself). A file of another schema, or one that is
 * not an object with an items list, is a named absence and never a reading.
 */
export function readLaneJobsJson(text: string, live: readonly number[]): LaneJobsRead {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: 'absent', detail: 'the lane jobs file is not JSON' };
  }
  if (!isRecord(raw)) return { kind: 'absent', detail: 'the lane jobs file is not an object' };
  if (raw.schema !== LANE_JOBS_SCHEMA) {
    return { kind: 'absent', detail: `the lane jobs file names schema ${String(raw.schema)}, not ${LANE_JOBS_SCHEMA}` };
  }
  if (!Array.isArray(raw.items)) return { kind: 'absent', detail: 'the lane jobs file has no items list' };
  const proven = new Set(live);
  const items: LaneJob[] = [];
  for (const item of raw.items) {
    if (!isRecord(item)) continue;
    const pid = item.pid;
    if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 1 || !proven.has(pid)) continue;
    const started = item.started_at;
    items.push({
      pid,
      label: cleanLabel(item.label),
      startedAt: typeof started === 'number' && Number.isFinite(started) && started > 0 ? started * 1000 : null,
      log: typeof item.log === 'string' && item.log !== '' ? item.log : null,
    });
  }
  return { kind: 'items', lane: typeof raw.lane === 'string' ? raw.lane : null, items };
}

/** The live jobs a reading holds, or none for an absence. */
export function liveLaneJobs(read: LaneJobsRead | null | undefined): readonly LaneJob[] {
  return read && read.kind === 'items' ? read.items : [];
}

