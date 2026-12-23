/* THE PAGE MEMORY LINE (task 1028): a measurement and nothing more. Every five minutes while the window lives, one line,
 * "page-memory", goes to the page journal (lib/bootJournal `noteJournal`) with the counts and characters each text cache
 * holds, so a growing heap can be told apart from a growing cache. Each module that holds one registers a small read only
 * size function here when it loads; this file imports none of them, so it adds no cycle. Nothing here changes what the
 * page draws, and it never throws at the caller. ALL MACS: plain JS; `performance.memory` is read only where the engine
 * has it (Chromium-based webviews) and left out elsewhere. */
import { noteJournal } from './bootJournal';

/** How often the line is written, in ms. */
export const PAGE_MEMORY_LINE_MS = 5 * 60 * 1000;

export type MemorySizes = Record<string, number>;
type Source = () => MemorySizes;

const sources = new Map<string, Source>();

/** A module's size reader: `name` prefixes each of its fields in the line. Registering again replaces. */
export function registerPageMemory(name: string, read: Source): void {
  sources.set(name, read);
}

/** The words of the line (after "page-memory"): `name.field=number` for every registered reader, in name order. */
export function pageMemoryWords(): string {
  const parts: string[] = [];
  for (const name of [...sources.keys()].sort()) {
    let sizes: MemorySizes = {};
    try { sizes = sources.get(name)!(); } catch { /* A reader that fails leaves its fields out. */ }
    for (const [field, n] of Object.entries(sizes)) parts.push(`${name}.${field}=${Number.isFinite(n) ? Math.round(n) : 0}`);
  }
  try {
    const used = (globalThis.performance as (Performance & { memory?: { usedJSHeapSize?: number } }) | undefined)
      ?.memory?.usedJSHeapSize;
    if (typeof used === 'number' && Number.isFinite(used)) parts.push(`heap.usedJSHeapSize=${Math.round(used)}`);
  } catch { /* Not every engine has it. */ }
  return parts.join(' ');
}

/** Write one line now. */
export function writePageMemoryLine(): void {
  try { noteJournal('page-memory', pageMemoryWords()); } catch { /* Best effort: the meter never breaks the page. */ }
}

/** Start the five minute line; the answer stops it. */
export function startPageMemoryLine(): () => void {
  const timer = setInterval(writePageMemoryLine, PAGE_MEMORY_LINE_MS);
  return () => clearInterval(timer);
}
