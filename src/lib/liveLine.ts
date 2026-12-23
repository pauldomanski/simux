

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useStore } from '../store/useStore';
import { runningWork } from './glance';
import { laneJobsOf } from './laneIntel';
import { laneJobsLine } from './laneJobsPill';
import { useLaneChat } from './laneChatFollow';
import { THINKING, type LaneChatModel } from './laneChat';
import { heldLaneTranscript, laneTranscriptsBefore, laneWorkExtrasFor, onLaneWorkChange } from './laneWork';
import { seatForAddress, type LaneAddress } from './laneMap';

/** What a busy lane with nothing better to say says (already in the app). */
export const WORKING_ON_IT = 'Working on it';

/** How long a shown line stands before the next one may replace it. */
export const DWELL_MS = 1200;

/** The words a step has when its own words cannot be shown, in both tenses the chat says them
 *  (laneChat `PLAIN`, plainWords `PLAIN_DOING`), and the lane's thinking. They say nothing about what the lane does. */
const GENERIC = new Set([
  THINKING, 'Ran a command', 'Running a command', 'Searched the files', 'Searching the files',
  /* A CHECKLIST WRITE IS HOUSEKEEPING (the lead and helpers view, 17 Nov 2026): the task it writes says what the
   * lane is on, so the line says the task, never "Updating the task list" (lib/plainWords). */
  'Updated the task list', 'Updating the task list',
]);

/** Is this a step sentence that says nothing a person could use? */
export function isGeneric(words: string | null | undefined): boolean {
  return words === null || words === undefined || words.trim() === '' || GENERIC.has(words.trim());
}

/** One live line, as a look reads it. */
export interface LiveLine {
  /** The line, one sentence. */
  words: string;
  /** The in-progress task's own short words, or null; drawn where `words` cannot fit one line. */
  short: string | null;
  /** When the shown line came in (ms, this Mac's clock). */
  since: number;
}

/** What the feed wants shown, before the dwell. */
export type LiveWant = Pick<LiveLine, 'words' | 'short'>;

/** The task in progress, newest by when it went in progress (one never moved counts as the oldest). */
function taskDoing(model: Pick<LaneChatModel, 'tasks'> | null): { doing: string | null; words: string } | null {
  if (model === null) return null;
  let best: LaneChatModel['tasks'][number] | null = null;
  for (const task of model.tasks) {
    if (task.state !== 'doing') continue;
    if (best === null || (task.at ?? -1) >= (best.at ?? -1)) best = task;
  }
  return best === null ? null : { doing: best.doing ?? null, words: best.words };
}

/** One task's short words: its activeForm, else its subject, trimmed; null when empty. */
function said(text: string | null | undefined): string | null {
  const clean = text?.replace(/\s+/g, ' ').trim() ?? '';
  return clean === '' ? null : clean;
}

/**
 * THE FEED, PURE. Null when the lane's terminal does not read busy; otherwise the one line, from the model the
 * transcript scan built (whatever started its newest turn), the lane's running helper label, or nothing better.
 */
export function liveLine(
  busy: boolean,
  model: Pick<LaneChatModel, 'live' | 'tasks'> | null,
  helper: string | null,
  job: string | null = null,
): LiveWant | null {
  if (!busy) return null;
  const task = taskDoing(model);
  const taskWords = task === null ? null : said(task.doing) ?? said(task.words);
  const step = said(model?.live?.words);
  const words = (isGeneric(step) ? null : step) ?? taskWords ?? said(helper) ?? said(job) ?? WORKING_ON_IT;
  return { words, short: taskWords };
}

/* ------------------------------------------------------------------------------------------------
 * THE DWELL
 * --------------------------------------------------------------------------------------------- */

/**
 * ONE STEP OF THE DWELL, PURE. `shown` is the line on screen, `want` what the feed says now. A line with other words
 * replaces the shown one only once that has stood {@link DWELL_MS}; until then `waitMs` says when to look again. The

 * placeholder "Working on it" gives way to real words at once. The same words keep their `since` (a new `short` is not a
 * new line). A lane that stops reading busy clears at once.
 */
export function dwell(
  shown: LiveLine | null, want: LiveWant | null, now: number, dwellMs: number = DWELL_MS,
): { shown: LiveLine | null; waitMs: number | null } {
  if (want === null) return { shown: null, waitMs: null };
  if (shown === null) return { shown: { ...want, since: now }, waitMs: null };
  if (shown.words === want.words) {
    return { shown: shown.short === want.short ? shown : { ...shown, short: want.short }, waitMs: null };
  }
  /* "Working on it" is the placeholder before a first word: the first real words replace it at once (a lane opened a
   * moment ago must not stand on the placeholder for the dwell). */
  const stood = shown.words === WORKING_ON_IT ? dwellMs : now - shown.since;
  if (stood >= dwellMs) return { shown: { ...want, since: now }, waitMs: null };
  return { shown, waitMs: dwellMs - stood };
}

/* ------------------------------------------------------------------------------------------------
 * THE HOOK
 * --------------------------------------------------------------------------------------------- */

/** How many characters of `words` fit Assistant's two lines (measured: 61 whole, tests/assistantTwoLines.test.tsx), with margin. */
export const ASSISTANT_LINE_FITS = 56;

/** The words a look draws where `words` can hold at most `fits` characters: `short` when `words` is longer and a short
 *  exists, else `words`. */
export function fitted(line: Pick<LiveLine, 'words' | 'short'>, fits: number): string {
  return line.words.length > fits && line.short !== null ? line.short : line.words;
}

/**
 * THE LANE'S ONE LIVE LINE, or null while its terminal does not read busy. The transcript is followed while the hook is
 * mounted and read at once on opening (laneChatFollow beats the moment a follower starts, then every 2 s). `opts.busy` is the
 * caller's reading when it has one (Assistant's row passes hers); else the seat's own status in the store. `opts.helper: false`
 * leaves the helper's label out (Assistant's corner: an 80 character label never fits her two lines).
 */
export function useLiveLine(address: LaneAddress, opts: { busy?: boolean; helper?: boolean } = {}): LiveLine | null {
  const { host, lane } = address;
  const seat = useStore((s) => seatForAddress(s.projects, address));
  const reads = opts.busy ?? seat?.status === 'working';
  const claude = seat === null || seat.runtime === 'Claude Code';
  // Draft changes publish a new work model, but do not change this lane's transcript extras.
  const readExtras = useCallback(() => laneWorkExtrasFor(host, lane), [host, lane]);
  const extras = useSyncExternalStore(onLaneWorkChange, readExtras, readExtras);
  const named = extras?.transcript ?? heldLaneTranscript(host, lane);
  /* Read while the hook is mounted, busy or not: the first busy beat then already has its words. */
  const ref = claude ? named : null;
  const before = ref === null ? null : laneTranscriptsBefore(host, lane).filter((b) => b.transcript !== ref.transcript);
  const read = useLaneChat(host, ref, before);
  const model = read?.kind === 'ready' ? read.model : null;
  const feed = useStore((s) => s.subagentsFeed);
  const helper = reads && opts.helper !== false ? runningWork(feed, host, lane, Date.now())?.label ?? null : null;
  /* A LANE BUSY OVER A LONG JOB ALONE has no turn to stream: the ring says busy because a labelled job runs, so the line
   * says the job (the rail and the dock read the same sweep through the same laneJobsOf). */
  const job = reads && opts.helper !== false ? laneJobsLine(laneJobsOf(feed[host], lane, Date.now())) : null;
  const want = useMemo(
    () => liveLine(reads, model, helper, job),
    // The model object is new on every beat; only its live words and in-progress task matter to the line.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reads, model?.live?.words, JSON.stringify(model?.tasks.filter((t) => t.state === 'doing').map((t) => [t.words, t.doing, t.at]) ?? null), helper, job],
  );
  const [shown, setShown] = useState<LiveLine | null>(() => dwell(null, want, Date.now()).shown);
  const held = useRef(shown);
  held.current = shown;
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const next = dwell(held.current, want, Date.now());
    if (next.shown !== held.current) setShown(next.shown);
    if (next.waitMs === null) return undefined;
    const timer = setTimeout(() => setTick((n) => n + 1), next.waitMs);
    return () => clearTimeout(timer);
  }, [want, tick]);
  return reads ? shown : null;
}
