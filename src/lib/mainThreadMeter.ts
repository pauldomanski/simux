/* THE MAIN THREAD METER AND THE LAUNCH MARKS (speed build, 17 Oct 2026, ranks 10 and 12).
 *
 * The page's main thread is a third to a half busy all day and nothing recorded why. This file is the quiet
 * instrument that records it, so every later speed gain is measured and not hoped. It only READS and WRITES
 * JOURNAL LINES: it changes no pixel, no word and no behaviour.
 *
 * - A lag probe: a 1 s setTimeout whose lateness is the time the thread was busy when the timer was due.
 * - A frame gap counter: requestAnimationFrame runs for only 5 s of each minute, because a permanent rAF loop would
 *   itself keep WebKit painting every frame and so cost the thing it measures.
 * - Spans: `meterSpan(name, fn)` times the sync work of a poll's apply step, checkCovers and remask, and the minute
 *   line says how many ran, their total and their longest.
 * - ONE journal line a minute ("main-thread ..."), and ONE launch line ("launch js= estate= render= commit= idle=
 *   attach47="), both through lib/bootJournal into boot-journal.log.
 *
 * Launch times are milliseconds since the Rust process start when the app handed it over (window.__DMUX_T0__, set
 * from the launch_t0 command), else since the page's own time origin; the line ends t0=process or t0=page to say which.
 */

import { noteBoot } from './bootJournal';

export const LAG_PROBE_MS = 1000;
export const FRAME_WINDOW_MS = 5000;
export const REPORT_MS = 60_000;
/** A frame gap longer than this is a dropped frame at 60 Hz plus slack. */
export const LONG_GAP_MS = 50;
/** The launch line waits for the Nth attach, then writes anyway after this long. */
export const ATTACH_TARGET = 47;
export const LAUNCH_LINE_DEADLINE_MS = 60_000;

/* `chat`: the first paint of the chat of the lane on screen (silk build S3, the brief's gate "Launch, first paint with
 * the last lane's chat": 1.5 s); `attached`: every lane the launch could attach has (its queue ran dry, lib/autoAttach;
 * gate 6 s, today 12.8 s for 47 by `attach47`). */
export const LAUNCH_MARKS = ['js', 'estate', 'render', 'commit', 'idle', 'chat', 'attached'] as const;
export type LaunchMark = (typeof LAUNCH_MARKS)[number];

declare global {
  interface Window { __DMUX_T0__?: number }
}

interface SpanStat { n: number; total: number; max: number }

let spans = new Map<string, SpanStat>();
let lags: number[] = [];
let lastFrameWindow: { frames: number; gapMax: number; long: number } | null = null;

const nowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Add one measured span. */
export function recordSpan(name: string, ms: number): void {
  const stat = spans.get(name) ?? { n: 0, total: 0, max: 0 };
  stat.n += 1;
  stat.total += ms;
  if (ms > stat.max) stat.max = ms;
  spans.set(name, stat);
}

/** Run `fn` and record how long its synchronous work took. A throw is recorded and rethrown unchanged. */
export function meterSpan<T>(name: string, fn: () => T): T {
  const start = nowMs();
  try {
    return fn();
  } finally {
    recordSpan(name, nowMs() - start);
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
}

const r1 = (n: number): string => (Math.round(n * 10) / 10).toString();

/** The minute line, from what was gathered. Pure, so a test can read it. */
export function mainThreadWords(
  lagSamples: readonly number[],
  frame: { frames: number; gapMax: number; long: number } | null,
  spanStats: ReadonlyMap<string, SpanStat>,
): string {
  const sorted = [...lagSamples].sort((a, b) => a - b);
  const parts = [
    `lag-n=${sorted.length}`,
    `lag-p50=${r1(percentile(sorted, 0.5))}`,
    `lag-p95=${r1(percentile(sorted, 0.95))}`,
    `lag-max=${r1(sorted.length ? sorted[sorted.length - 1]! : 0)}`,
    frame
      ? `frames=${frame.frames} gap-max=${r1(frame.gapMax)} long=${frame.long}`
      : 'frames=none',
  ];
  for (const [name, s] of [...spanStats].sort(([a], [b]) => a.localeCompare(b))) {
    parts.push(`${name}=${s.n}x/${r1(s.total)}ms/max${r1(s.max)}`);
  }
  return parts.join(' ');
}

function emitMinute(): void {
  const words = mainThreadWords(lags, lastFrameWindow, spans);
  lags = [];
  spans = new Map();
  lastFrameWindow = null;
  try { noteBoot('main-thread', words); } catch { /* Best effort: the meter never breaks the page. */ }
}

/** Start the meter. Returns what stops it. Idempotent per call: a second start stops nothing of the first. */
export function startMainThreadMeter(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  let stopped = false;
  let probe = 0;
  let report = 0;
  let frameEnd = 0;
  let raf = 0;
  let expected = nowMs() + LAG_PROBE_MS;

  const tick = (): void => {
    if (stopped) return;
    const now = nowMs();
    /* A hidden window throttles timers by design, so its lateness is not the thread's. */
    if (!document.hidden) lags.push(Math.max(0, now - expected));
    expected = now + LAG_PROBE_MS;
    probe = window.setTimeout(tick, LAG_PROBE_MS);
  };
  probe = window.setTimeout(tick, LAG_PROBE_MS);

  const sampleFrames = (): void => {
    if (stopped || document.hidden || typeof window.requestAnimationFrame !== 'function') return;
    let last = 0;
    let frames = 0;
    let gapMax = 0;
    let long = 0;
    let end = 0;
    const step = (t: number): void => {
      if (stopped) return;
      if (!end) end = t + FRAME_WINDOW_MS;
      if (last) {
        const gap = t - last;
        frames += 1;
        if (gap > gapMax) gapMax = gap;
        if (gap > LONG_GAP_MS) long += 1;
      }
      last = t;
      if (t < end) {
        raf = window.requestAnimationFrame(step);
      } else {
        raf = 0;
        lastFrameWindow = { frames, gapMax, long };
      }
    };
    raf = window.requestAnimationFrame(step);
  };

  report = window.setInterval(() => {
    emitMinute();
    sampleFrames();
  }, REPORT_MS);
  /* The first frame window opens 30 s in, so the first minute line already carries one. */
  frameEnd = window.setTimeout(sampleFrames, REPORT_MS / 2);

  return () => {
    stopped = true;
    window.clearTimeout(probe);
    window.clearInterval(report);
    window.clearTimeout(frameEnd);
    if (raf && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(raf);
  };
}

/* ---------- launch marks ---------- */

const marks = new Map<LaunchMark, number>();
let attachCount = 0;
let attach47: number | null = null;
let launchLineWritten = false;
let deadline = 0;

/** The wall clock of now, from the page's own time origin (so it can be read against T0 later). */
function epochNow(): number {
  return typeof performance !== 'undefined' && performance.timeOrigin ? performance.timeOrigin + performance.now() : Date.now();
}

/** The origin a mark is read against: the Rust process start when it was handed over, else the page's own start.
 *  Marks are kept as wall clock and subtracted at write time, so a mark made before T0 arrived is still right. */
function launchOrigin(): { at: number; kind: 'process' | 'page' } {
  const t0 = typeof window !== 'undefined' ? window.__DMUX_T0__ : undefined;
  if (typeof t0 === 'number' && t0 > 0) return { at: t0, kind: 'process' };
  return { at: typeof performance !== 'undefined' && performance.timeOrigin ? performance.timeOrigin : 0, kind: 'page' };
}

/** The launch line's words, marks being wall clock times read against `origin`. Pure. A mark that never came reads "none". */
export function launchWords(m: ReadonlyMap<LaunchMark, number>, attached47: number | null, origin: { at: number; kind: 'process' | 'page' }): string {
  const v = (n: number | null | undefined): string => (n == null ? 'none' : String(Math.max(0, Math.round(n - origin.at))));
  return [
    ...LAUNCH_MARKS.map((name) => `${name}=${v(m.get(name))}`),
    `attach${ATTACH_TARGET}=${v(attached47)}`,
    `t0=${origin.kind}`,
  ].join(' ');
}

function maybeWriteLaunchLine(force: boolean): void {
  if (launchLineWritten) return;
  /* Every lane attached: the 47th, or the launch's queue run dry with fewer (silk build S3). */
  const done = marks.has('idle') && (attach47 !== null || marks.has('attached'));
  if (!done && !force) return;
  launchLineWritten = true;
  if (deadline) window.clearTimeout(deadline);
  try { noteBoot('launch', launchWords(marks, attach47, launchOrigin())); } catch { /* Best effort. */ }
}

/** Name a launch step once. The first call for a name wins; later calls are ignored. */
export function launchMark(name: LaunchMark): void {
  if (marks.has(name)) return;
  marks.set(name, epochNow());
  if (name === 'idle' || name === 'attached') maybeWriteLaunchLine(false);
}

/** One more lane attached; the 47th stamps attach47. */
export function launchAttached(): void {
  attachCount += 1;
  if (attachCount === ATTACH_TARGET && attach47 === null) {
    attach47 = epochNow();
    maybeWriteLaunchLine(false);
  }
}

/** Ask the app for the Rust start time once, then arm the line's deadline. Never throws. */
export async function armLaunchOrigin(): Promise<void> {
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const t0 = await invoke<number>('launch_t0');
    if (typeof t0 === 'number' && t0 > 0) window.__DMUX_T0__ = t0;
  } catch { /* Not in the app, or an older shell: marks read from the page's own start. */ }
}

/** Write the launch line even if the 47th attach never came (fewer lanes, or a slow boot). */
export function armLaunchDeadline(): void {
  if (typeof window === 'undefined' || launchLineWritten || deadline) return;
  deadline = window.setTimeout(() => maybeWriteLaunchLine(true), LAUNCH_LINE_DEADLINE_MS);
}

/** After the first committed frame: stamp commit, then idle at the first quiet moment. */
export function markFirstCommit(): void {
  launchMark('commit');
  armLaunchDeadline();
  const idle = (): void => launchMark('idle');
  const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (typeof ric === 'function') ric.call(window, idle, { timeout: 2000 });
  else window.setTimeout(idle, 0);
}

/** A suite resets the module between cases. */
export function resetMainThreadMeterForTest(): void {
  spans = new Map();
  lags = [];
  lastFrameWindow = null;
  marks.clear();
  attachCount = 0;
  attach47 = null;
  launchLineWritten = false;
  if (deadline) window.clearTimeout(deadline);
  deadline = 0;
}
