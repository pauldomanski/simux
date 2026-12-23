


import { bgSpanWords, displaySentence, purposeSentence } from './backgroundStates';
import type { LaneJob } from './laneJobs';

/** The pill's key on the bar. No row key has this form. */
export const LANE_JOBS_PILL_KEY = 'running:jobs';

/** The word the face leads with, and says after a count. */
export const LANE_JOBS_WORD = 'Running';

/** Everything the one pill draws and says. */
export interface LaneJobsPillRead {
  key: string;
  /** The face: "Running · 1 hr 20 min", "2 running · 1 hr 20 min", or "Running" alone when no start
   *  is on record. Never a label. */
  face: string;
  /** How many live jobs the pill stands for. */
  count: number;
  /** The longest running job's time, "1 hr 20 min", or null when no start is on record. */
  span: string | null;
  /** The accessible name: the face's facts and every job's label. */
  label: string;
  /** The tip: each job's label as its own sentence, with how long it has run. */
  tip: string;
  /** The jobs, longest running first, for the list the pill opens. */
  jobs: readonly LaneJob[];
}

/** How long one job has run, "1 hr 20 min", or null with no start on record. */
export function laneJobSpan(job: LaneJob, now: number): string | null {
  return job.startedAt !== null && now >= job.startedAt ? bgSpanWords(now - job.startedAt) : null;
}



export function laneJobWords(job: LaneJob): string {
  return displaySentence(purposeSentence('job', job.label));
}

/** One job as a sentence for the tip and the name: "Run the safety tests, running 1 hr 20 min." */
function jobSentence(job: LaneJob, now: number): string {
  const span = laneJobSpan(job, now);
  const label = laneJobWords(job).replace(/[.\s]+$/u, '');
  return span === null ? `${label}, running.` : `${label}, running ${span}.`;
}

/**
 * THE PILL, OR NONE WHEN THE LANE HAS NO LIVE JOB. The time on the face is the longest running
 * job's, because that is how long the lane has been working in the background.
 */
export function laneJobsPill(jobs: readonly LaneJob[], now: number): LaneJobsPillRead | null {
  if (jobs.length === 0) return null;
  const ordered = [...jobs].sort((a, b) => {
    const sa = a.startedAt ?? Number.MAX_SAFE_INTEGER;
    const sb = b.startedAt ?? Number.MAX_SAFE_INTEGER;
    return sa - sb || a.pid - b.pid;
  });
  const span = laneJobSpan(ordered[0], now);
  const lead = ordered.length === 1 ? LANE_JOBS_WORD : `${ordered.length} ${LANE_JOBS_WORD.toLowerCase()}`;
  const face = span === null ? lead : `${lead} · ${span}`;
  const sentences = ordered.map((job) => jobSentence(job, now));
  const head = ordered.length === 1 ? 'A background job is running' : `${ordered.length} background jobs are running`;
  return {
    key: LANE_JOBS_PILL_KEY,
    face,
    count: ordered.length,
    span,
    label: `${head}: ${sentences.join(' ')}`,
    tip: sentences.join(' '),
    jobs: ordered,
  };
}

/** The list's head line: "1 job running", "2 jobs running". */
export function laneJobsHeading(count: number): string {
  return `${count} ${count === 1 ? 'job' : 'jobs'} running`;
}

/** The rail row's words for a lane's live jobs: "1 background job", "2 background jobs". */
export function laneJobCount(count: number): string {
  return `${count} background ${count === 1 ? 'job' : 'jobs'}`;
}

/**
 * THE LINE A BUSY LANE WITH NO LIVE TURN SAYS (the header's live line, lib/liveLine): the newest job's own plain
 * sentence, and "and 1 more" when more than one runs. The newest is the latest start on record; a job with no start
 * counts as the oldest, and the pid breaks a tie. Null when the lane has no live job.
 */
export function laneJobsLine(jobs: readonly LaneJob[]): string | null {
  if (jobs.length === 0) return null;
  let newest = jobs[0];
  for (const job of jobs) {
    const a = job.startedAt ?? -1;
    const b = newest.startedAt ?? -1;
    if (a > b || (a === b && job.pid > newest.pid)) newest = job;
  }
  const words = laneJobWords(newest).replace(/[.\s]+$/u, '');
  const more = jobs.length - 1;
  return more > 0 ? `${words}, and ${more} more` : words;
}
