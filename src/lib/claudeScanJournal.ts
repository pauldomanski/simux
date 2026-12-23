import { isTauri } from '@tauri-apps/api/core';
import { appDataDir, join } from '@tauri-apps/api/path';
import { mkdir, stat, writeFile } from '@tauri-apps/plugin-fs';
import { scanChrome, type ChromeGrid, type ChromeScan, type ClaudeScanTrace, type ScanGeometry } from './chrome';

export const CLAUDE_SCAN_LOG = 'claude-scan-misses.jsonl';
export const CLAUDE_SCAN_LOG_BYTES = 1024 * 1024;
export const CLAUDE_SCAN_LOG_INTERVAL_MS = 60_000;

export interface ClaudeScanIdentity {
  paneId: string;
  lane: string;
}

export interface ClaudeScanMiss extends ClaudeScanIdentity {
  kind: 'box-missing' | 'reading-missing';
  ptyId: string;
  cols: number;
  rows: number;
  cursor: { x: number | null; y: number | null; baseY: number | null; viewportY: number | null };
  crop: { tailRows: number; appliedRows: number; hiddenRows: number; shift: string };
  lines: ChromeGrid;
  geometry: ScanGeometry;
  reading: ChromeScan;
}

const lastMiss = new Map<string, number>();
let writes: Promise<void> = Promise.resolve();

/** The same app-data filesystem route as bootJournal.ts. Rotation replaces
 * the old log before the next complete record would exceed one MiB. */
async function writeMiss(at: number, miss: ClaudeScanMiss): Promise<void> {
  const trace: ClaudeScanTrace = { candidates: [] };
  scanChrome(miss.lines, miss.geometry, trace);
  const { lines, ...snapshot } = miss;
  const record = { at: new Date(at).toISOString(), runtime: 'Claude Code', ...snapshot,
    firstRow: Math.max(0, lines.length - 40),
    last40Rows: lines.slice(-40).map((row) => typeof row === 'string' ? row : row.text),
    trace,
  };
  const bytes = new TextEncoder().encode(`${JSON.stringify(record)}\n`);
  // Never truncate a grid or emit half a JSON record for a pathological pane.
  if (bytes.byteLength > CLAUDE_SCAN_LOG_BYTES) return;
  const dir = await appDataDir();
  await mkdir(dir, { recursive: true });
  const path = await join(dir, CLAUDE_SCAN_LOG);
  let size: number | null = null;
  try { size = (await stat(path)).size; } catch { /* An unreadable size requires a bounded replacement. */ }
  await writeFile(path, bytes, { append: size !== null && size + bytes.byteLength <= CLAUDE_SCAN_LOG_BYTES });
}

/** Capture the admitted scan synchronously; trace, encoding and I/O run in a
 * later task. The rate key survives scanner re-arms and PTY replacement and the queue serializes
 * size checks with writes. A failed log cannot fail a pane scan or attach. */
export function noteClaudeScanMiss(paneId: string, capture: () => ClaudeScanMiss): void {
  if (!isTauri()) return;
  const now = Date.now();
  const last = lastMiss.get(paneId);
  if (last !== undefined && now - last < CLAUDE_SCAN_LOG_INTERVAL_MS) return;
  for (const [id, at] of lastMiss) {
    if (now - at >= CLAUDE_SCAN_LOG_INTERVAL_MS) lastMiss.delete(id);
  }
  lastMiss.set(paneId, now);
  const miss = capture();
  setTimeout(() => {
    writes = writes.then(() => writeMiss(now, miss)).catch(() => undefined);
  }, 0);
}
