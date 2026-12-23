

import { useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  answersFixture, harnessAnswers, holdLaneReadRows, readRow, type AnswerRowRead,
} from './answers';
import { isTauri } from './pty';

/** The most notes one read asks for: the core's own cap (crates/dmux-pty `ANSWERS_LANE_MAX`). */
export const LANE_READ_MAX = 200;

/** How long the panel waits before it says the read failed. The core gives up at 25 s; this is the app's own bound. */
export const LANE_READ_TIMEOUT_MS = 30_000;

/** What the panel says about the read, in one place. */
export const LANE_READ_WORDS = {
  reading: 'Reading everything this lane sent…',
  failed: 'SIMUX could not read this lane’s older notes, so only the newest are listed.',
  timedOut: 'Reading this lane’s older notes took too long, so only the newest are listed.',
} as const;

/** Where one lane's read stands. `rows` is what the last good read brought, kept through a new read and a failure. */
export type LaneRead =
  | { kind: 'reading'; rows: readonly AnswerRowRead[] }
  | { kind: 'read'; rows: readonly AnswerRowRead[] }
  | { kind: 'failed'; rows: readonly AnswerRowRead[]; line: string };

const NOTHING: LaneRead = { kind: 'read', rows: [] };

const reads = new Map<string, LaneRead>();
const generations = new Map<string, number>();
const listeners = new Set<() => void>();

function keyOf(host: string, lane: string): string {
  return `${host}\u0000${lane}`;
}

function set(key: string, read: LaneRead): void {
  reads.set(key, read);
  listeners.forEach((fn) => fn());
}

/** Where this lane's read stands now. A lane never read is an empty finished read. */
export function laneReadOf(host: string, lane: string): LaneRead {
  return reads.get(keyOf(host, lane)) ?? NOTHING;
}

/** The core's answer, as the rows it carries, or the one line the panel says instead. */
/** THE BROWSER HARNESS has no core: the seeded inbox stands in for the lane's folder, as it does for the listing. */
function harnessRows(host: string, lane: string): AnswerRowRead[] {
  const seeded = harnessAnswers(answersFixture(), host);
  return seeded?.kind === 'read' ? seeded.rows.filter((r) => r.lane === lane) : [];
}

async function ask(host: string, lane: string): Promise<{ rows: AnswerRowRead[] } | { line: string }> {
  const raw = await invoke<{ kind?: string; rows?: unknown }>('answers_lane_index', { host, lane, limit: LANE_READ_MAX });
  if (raw === null || typeof raw !== 'object' || raw.kind !== 'read' || !Array.isArray(raw.rows)) {
    return { line: LANE_READ_WORDS.failed };
  }
  const rows: AnswerRowRead[] = [];
  for (const item of raw.rows) {
    const row = readRow(item);
    /* A row this side cannot read is left out, as the panel leaves out what it cannot name; the rest still list. */
    if (row === null || row.lane !== lane) continue;
    if (host.trim() !== '') row.host = host.trim();
    rows.push(row);
  }
  return { rows };
}

/**
 * READ ONE LANE'S OWN NOTES, once per call: the panel calls it as it opens. A read already running for the lane is
 * superseded, so only the newest answer lands, and an answer for a lane whose panel has closed still lands in its own
 * slot and nowhere else.
 */
export async function readLaneNotes(host: string, lane: string, timeoutMs = LANE_READ_TIMEOUT_MS): Promise<void> {
  const key = keyOf(host, lane);
  const generation = (generations.get(key) ?? 0) + 1;
  generations.set(key, generation);
  if (!isTauri()) {
    const rows = harnessRows(host, lane);
    holdLaneReadRows(host, lane, rows);
    set(key, { kind: 'read', rows });
    return;
  }
  const had = laneReadOf(host, lane).rows;
  set(key, { kind: 'reading', rows: had });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ line: string }>((resolve) => {
    timer = setTimeout(() => resolve({ line: LANE_READ_WORDS.timedOut }), timeoutMs);
  });
  let answer: { rows: AnswerRowRead[] } | { line: string };
  try {
    answer = await Promise.race([ask(host, lane), late]);
  } catch {
    answer = { line: LANE_READ_WORDS.failed };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  if (generations.get(key) !== generation) return;
  if ('rows' in answer) {
    holdLaneReadRows(host, lane, answer.rows);
    set(key, { kind: 'read', rows: answer.rows });
  } else {
    set(key, { kind: 'failed', rows: had, line: answer.line });
  }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Where this lane's read stands, for a component: it redraws when that changes. */
export function useLaneRead(host: string, lane: string): LaneRead {
  return useSyncExternalStore(subscribe, () => laneReadOf(host, lane), () => laneReadOf(host, lane));
}

/** Tests only: every read forgotten. */
export function resetLaneReadsForTest(): void {
  reads.clear();
  generations.clear();
  listeners.forEach((fn) => fn());
}
