

import { useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';

/* ---- 1. the core's words ------------------------------------------------------------------------------------------- */

/** docfetch.rs `BUSY_DETAIL`: no place on the wire within a minute, or both tries refused a session. */
export const BUSY_DETAIL = 'the server was too busy to send it';
/** docfetch.rs `STALLED_OPENING`: no new byte for 30 seconds. */
export const STALLED_OPENING = 'no new bytes arrived for';
/** docfetch.rs `CEILING_OPENING`: the whole save passed the limit its size allows. */
export const CEILING_OPENING = 'the download ran past its limit of';
/** lib.rs `TIMED_OUT`: a read passed its 25 seconds. */
export const TIMED_OUT_OPENING = 'timed out after';

export type FetchWhy = 'busy' | 'stalled' | 'limit';

/** Which way a fetch stopped, from the core's own detail; null for any other answer, which keeps its own sentence. */
export function fetchWhy(detail: string | null | undefined): FetchWhy | null {
  const d = (detail ?? '').trim();
  if (d === '') return null;
  if (d.startsWith(BUSY_DETAIL) || /session open refused|session request failed|no more sessions/i.test(d) || /^(server busy|never started)/i.test(d)) return 'busy';
  if (d.startsWith(STALLED_OPENING)) return 'stalled';
  if (d.startsWith(CEILING_OPENING) || d.startsWith(TIMED_OUT_OPENING)) return 'limit';
  return null;
}

/** Every word this file puts on screen. */
export const DOC_FETCH_WORDS = {
  busy: 'The server was too busy to send this file.',
  stalled: 'This file stopped arriving.',
  limit: 'This file took too long to arrive.',
  /** The viewer's own give up: nothing heard for a while, the fetch may still be on its way. Slow, never dead. */
  slow: 'This file is taking longer than usual to arrive.',
  tryAgain: 'Try again',
  /** While bytes arrive, under the reading line. */
  arrived: (got: string, total: string | null): string => (total === null ? `${got} arrived` : `${got} of ${total} arrived`),
} as const;

/** The one plain line for a way a fetch stopped. */
export function fetchWhyLine(why: FetchWhy): string {
  return DOC_FETCH_WORDS[why];
}

/** A file's weight in words: "512 KB", "4.0 MB" (the document type's own `weightWords` shape). */
export function arrivedWeight(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The reading line's second half while a save runs: how much has arrived, of how much when the size is known. */
export function arrivedLine(progress: FetchProgress | null): string | null {
  if (progress === null || progress.bytes <= 0) return null;
  const total = typeof progress.total === 'number' && progress.total > 0 ? arrivedWeight(progress.total) : null;
  return DOC_FETCH_WORDS.arrived(arrivedWeight(progress.bytes), total);
}

/* ---- 2. the viewer's own limit ----------------------------------------------------------------------------------- */

/** How long the viewer waits with NO answer and NO new byte before it stops and says so. The core's longest honest
 *  silence is a read's wait for a place (60 s) plus the save's own stall bar (30 s); a minute and a half covers either
 *  alone, and a stream that is still arriving resets it with every byte. */
export const VIEW_QUIET_MS = 90_000;
/** How often the viewer asks how many bytes have arrived. */
export const PROGRESS_EVERY_MS = 1_000;

export interface FetchProgress {
  bytes: number;
  total: number | null;
}

/** The bytes a save of this file has put on this Mac so far, or null (none running, or the core cannot say). */
export async function readFetchProgress(host: string, path: string): Promise<FetchProgress | null> {
  try {
    const got = await invoke<{ bytes?: unknown; total?: unknown } | null>('fetch_progress', { host, path });
    if (got === null || got === undefined || typeof got.bytes !== 'number') return null;
    return { bytes: got.bytes, total: typeof got.total === 'number' ? got.total : null };
  } catch {
    return null;
  }
}

/** A running watch: `stop` ends it; `poke` counts as a sign of life (a step of the fetch answered), so its quiet clock
 *  starts again, as a new byte does. */
export interface FetchWatch {
  stop: () => void;
  poke: () => void;
}

/**
 * WATCH ONE READ: ask how many bytes have arrived every {@link PROGRESS_EVERY_MS}, tell `onProgress` when the count
 * moves, and call `onQuiet` once if {@link VIEW_QUIET_MS} pass with no new byte and no `poke`. Built on the page's own
 * timers, so a test drives it with a fake clock.
 */
export function watchFetch(
  host: string,
  path: string,
  onProgress: (progress: FetchProgress) => void,
  onQuiet: () => void,
  read: (host: string, path: string) => Promise<FetchProgress | null> = readFetchProgress,
): FetchWatch {
  let stopped = false;
  let last = -1;
  let quietTimer: ReturnType<typeof setTimeout> | null = null;
  let ask: ReturnType<typeof setInterval> | null = null;
  const stop = (): void => {
    stopped = true;
    if (ask !== null) clearInterval(ask);
    if (quietTimer !== null) clearTimeout(quietTimer);
  };
  const quietFromNow = (): void => {
    if (stopped) return;
    if (quietTimer !== null) clearTimeout(quietTimer);
    quietTimer = setTimeout(() => {
      if (stopped) return;
      stop();
      onQuiet();
    }, VIEW_QUIET_MS);
  };
  quietFromNow();
  ask = setInterval(() => {
    void read(host, path).then((progress) => {
      if (stopped || progress === null || progress.bytes === last) return;
      last = progress.bytes;
      quietFromNow();
      onProgress(progress);
    });
  }, PROGRESS_EVERY_MS);
  return { stop, poke: quietFromNow };
}

/* ---- 3. the fault, by document, for the row that started it ---------------------------------------------------- */

const faults = new Map<string, string>();
const tries = new Map<string, number>();
const subs = new Set<() => void>();
const tell = (): void => { for (const sub of subs) sub(); };
const subscribe = (sub: () => void): (() => void) => { subs.add(sub); return () => { subs.delete(sub); }; };

/** The viewer's line for this document, or null to clear it. */
export function noteDocFault(key: string, line: string | null): void {
  if (line === null) {
    if (!faults.has(key)) return;
    faults.delete(key);
  } else {
    if (faults.get(key) === line) return;
    faults.set(key, line);
  }
  tell();
}

/** Start this document's read once more, wherever it is drawn. */
export function retryDoc(key: string): void {
  faults.delete(key);
  tries.set(key, (tries.get(key) ?? 0) + 1);
  tell();
}

/** The line the viewer last said for this document, or null. */
export function useDocFault(key: string | null): string | null {
  return useSyncExternalStore(subscribe, () => (key === null ? null : faults.get(key) ?? null));
}

/** How many times Try again has been pressed for this document; a viewer reads again when it moves. */
export function useDocTries(key: string | null): number {
  return useSyncExternalStore(subscribe, () => (key === null ? 0 : tries.get(key) ?? 0));
}

/** For a suite. */
export function resetDocFetchForTest(): void {
  faults.clear();
  tries.clear();
  tell();
}
