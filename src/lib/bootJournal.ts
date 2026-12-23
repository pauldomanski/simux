


import { appDataDir, join } from '@tauri-apps/api/path';
import { rename, stat, writeTextFile } from '@tauri-apps/plugin-fs';
import { isTauri } from './pty';

const lastWord = new Map<string, string>();
const subs = new Set<() => void>();
let journalPath: Promise<string | null> | null = null;

/**
 * The journal's path, asked for ONCE and awaited by everyone.
 *
 * THE RACE THIS SHAPE EXISTS TO CLOSE, and it ate exactly the lines that
 * matter most. The old guard set a `pathAsked` flag and then awaited the two
 * path calls. Every pane that called in during that await found the flag
 * already set and the path still null, so it was turned away and its line was
 * dropped in silence. At a boot, eleven panes narrate in the same tick, so one
 * pane resolved the path and the rest of that first batch wrote nothing. The
 * journal exists to diagnose a STUCK BOOT, and the first batch is the part of
 * a boot worth reading.
 *
 * A remembered promise fixes it without asking twice: the first caller starts
 * the work, and every caller, first or hundredth, awaits the same answer.
 */
/**
 * ONE LINE PER APP RUN, AND THE FILE IS NOT ANALYSABLE WITHOUT IT.
 *
 * The journal appends across every run forever, and a pane id is NOT stable
 * between them: `mkPane`'s serial is module state, so it restarts at every load
 * and `pane-49` in one run is a different pane in the next. Nothing in the file
 * said where one run ended and the next began.
 *
 * MEASURED COST, 2026-09-06, on 16,093 real lines: pairing a
 * "waiting for room to attach" with the pane's own later "attached" is the only
 * way to ask how long a lane sat unattached, and without a boundary it cannot be
 * done. Pairing naively crosses restarts and invents a sixteen hour hold.
 * Splitting on a quiet gap is wrong the other way, because a run is quiet while
 * nothing is attaching, and it threw away a real 474 second pair. Splitting on
 * the pane serial restarting looks sound and is not: a pane's first APPEARANCE
 * in the log is not its creation order, so it found 781 runs in one file. Three
 * methods, all wrong, and the question stayed unanswerable.
 *
 * So the run says so itself. Written where the path is resolved, which happens
 * exactly ONCE per run because that promise is memoized, and awaited before the
 * path is handed out, so no pane line can precede it.
 */


export const BOOT_JOURNAL_KEEP_BYTES = 2 * 1024 * 1024;

async function trimJournal(path: string): Promise<void> {
  try {
    const info = await stat(path);
    if (info.size > BOOT_JOURNAL_KEEP_BYTES) await rename(path, `${path}.old`);
  } catch {
    /* No file yet, or no right to look: the run simply appends. */
  }
}

async function markBoot(path: string): Promise<void> {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  await writeTextFile(path, `${new Date().toISOString()} --- boot ${id} ---\n`, { append: true });
}

function pathOf(): Promise<string | null> {
  if (!journalPath) {
    journalPath = (async () => {
      try {
        const path = await join(await appDataDir(), 'boot-journal.log');
        /* BEST EFFORT, AND IT MAY NEVER COST THE JOURNAL ITS PATH. A marker
         * that cannot be written is a marker missing from one run; a throw
         * here would return null and lose every line of it, which is the
         * instrument breaking the thing it exists to observe. */
        await trimJournal(path);
        try {
          await markBoot(path);
        } catch {
          // The run simply has no marker. Every pane line still lands.
        }
        return path;
      } catch {
        return null;
      }
    })();
  }
  return journalPath;
}

/** The memo, so a suite can drive the path race more than once. */
export function resetBootJournalForTest(): void {
  journalPath = null;
  lastWord.clear();
  queued = [];
  if (flushTimer !== null) clearTimeout(flushTimer);
  flushTimer = null;
  written = Promise.resolve();
}

/* ONE APPEND FOR MANY LINES (speed pass, 17 Oct 2026): a line used to be one IPC to the core, 582 of them in the first 14
 * seconds of a launch, each a write of its own on the same thread that is attaching the lanes. Lines now wait in a
 * queue and go as one append, 250 ms after the first of them or at once when fifty are waiting. The order is kept, the
 * run marker still precedes every line, and a line is still never dropped for a path that is not found yet. */
export const BOOT_BATCH_MS = 250;
export const BOOT_BATCH_LINES = 50;
let queued: string[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
/** The last append, so batches land in the order they were cut. */
let written: Promise<void> = Promise.resolve();

/** Write what is queued now. */
export function flushBootJournal(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (queued.length === 0) return;
  const text = queued.join('');
  queued = [];
  written = written.then(async () => {
    const path = await pathOf();
    if (!path) return;
    await writeTextFile(path, text, { append: true });
  }).catch(() => undefined);
}

/** One step of one pane's attach. The overlay re-renders; the file gets a
 *  line; neither can throw at the caller. */
export function noteBoot(paneId: string, word: string): void {
  lastWord.set(paneId, word);
  subs.forEach((cb) => cb());
  noteJournal(paneId, word);
}

/**
 * A LINE IN THE FILE AND NOTHING ELSE (late history, 26 Oct 2026): the same queue, batch and run marker as
 * {@link noteBoot}, but never the overlay's word map, so a reader that is not a pane's attach (a chat's history read,
 * the window going to background) leaves no word for an overlay to draw. Never throws at the caller.
 */
export function noteJournal(key: string, word: string): void {
  /* Twenty-nine suites mock lib/pty whole, and a journal that can throw on a
   * missing mock export would fail the spawn it narrates. */
  try {
    if (!isTauri()) return;
  } catch {
    return;
  }
  queued.push(`${new Date().toISOString()} ${key} ${word}\n`);
  if (queued.length >= BOOT_BATCH_LINES) flushBootJournal();
  else if (flushTimer === null) flushTimer = setTimeout(flushBootJournal, BOOT_BATCH_MS);
}

/** The latest step this pane's attach reported, for the overlay. */
export function bootWord(paneId: string): string | null {
  return lastWord.get(paneId) ?? null;
}

/** A pane that finished, either way, stops narrating. */
export function clearBootWord(paneId: string): void {
  lastWord.delete(paneId);
  subs.forEach((cb) => cb());
}

export function onBootWord(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}
