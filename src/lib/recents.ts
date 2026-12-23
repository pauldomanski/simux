/* What a project's host has written lately.
 *
 * The chooser's Photoshop shelf, and the Cowork moment behind the whole split
 * surface: an agent delivers an artifact and it is right there to open.
 *
 * IT COMES OFF THE LANE HOST, and that is not an implementation detail. The
 * agents run in tmux lanes on the server, so the Markdown they deliver is
 * written there; a recents list built from the Mac's disk would be a list of
 * files nobody just delivered. `scripts/recent-files.py` does the walk on that
 * side and this reads its answer.
 *
 * Parsed defensively, the way `lib/seats` reads the meter: a field the far side
 * changed costs a column, never the list.
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './pty';
import { canBringToMac, docKind, type DocKind } from './openTarget';

/** One file the host offered. */
export interface RecentFile {
  /** Absolute, ON THE HOST. Never a Mac path. */
  path: string;
  name: string;
  /** Relative to the project root, which is what a shelf tile can show. */
  rel: string;
  /** What DMUX can do with it, decided by THIS side's reader list rather than
   *  by the script's, so the two sides cannot drift. HTML is now a reader view
   *  and lights its tiles; PDF stays null here and the chooser offers BRING TO
   *  MAC instead, because a tile that promised a render DMUX will not do would
   *  be a control that lies. */
  doc: DocKind | null;
  bytes: number;
  minutesAgo: number;
}

export type Recents =
  | { kind: 'transportMissing' }
  | { kind: 'unavailable'; detail: string }
  /** `detail` carries the far side's note, such as a project path that does not
   *  exist on this host. A seeded project pointing at another machine is the
   *  ordinary case, not an error. */
  | { kind: 'files'; files: RecentFile[]; root: string; truncated: boolean; detail: string | null };

interface RawRecents {
  kind: 'transportMissing' | 'unavailable' | 'listing';
  detail?: string;
  json?: string;
}

/**
 * Ask a host for its recent previewable files.
 *
 * `host` is the project's own; blank means the workspace server. `dir` is the
 * project path ON THAT HOST. Never throws: a shelf that cannot be filled has to
 * say so on the surface, not blow up the pane it is in.
 */
export async function fetchRecents(host: string, dir: string, limit = 24): Promise<Recents> {
  if (!isTauri()) return { kind: 'unavailable', detail: 'no estate link in the browser harness' };
  let raw: RawRecents;
  try {
    raw = await invoke<RawRecents>('recent_files', { host, dir, limit });
  } catch (err) {
    return { kind: 'unavailable', detail: err instanceof Error ? err.message : String(err) };
  }
  if (raw.kind === 'transportMissing') return { kind: 'transportMissing' };
  if (raw.kind !== 'listing' || !raw.json) {
    return { kind: 'unavailable', detail: raw.detail ?? 'the host said nothing' };
  }
  return readRecentsJson(raw.json);
}

/** Parse the script's answer. Exported so the shape can be pinned without a
 *  host to ask. */
export function readRecentsJson(text: string): Recents {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: 'unavailable', detail: 'the host did not answer in JSON' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { kind: 'unavailable', detail: 'the host answered with nothing usable' };
  }
  const body = parsed as Record<string, unknown>;
  if (body.ok === false) {
    return { kind: 'unavailable', detail: str(body.detail) || 'the listing refused' };
  }
  const rows = Array.isArray(body.files) ? body.files : [];
  return {
    kind: 'files',
    files: rows.map(readFile).filter((f): f is RecentFile => f !== null),
    root: str(body.root),
    truncated: body.truncated === true,
    detail: str(body.detail) || null,
  };
}

function readFile(v: unknown): RecentFile | null {
  if (!v || typeof v !== 'object') return null;
  const f = v as Record<string, unknown>;
  const path = str(f.path);
  // Without a path there is nothing to open, whatever else came back.
  if (!path) return null;
  const name = str(f.name) || path.split('/').pop() || path;
  return {
    path,
    name,
    rel: str(f.rel) || name,
    // The reader list is this side's, deliberately. See RecentFile.doc.
    doc: docKind(path),
    bytes: num(f.bytes),
    minutesAgo: num(f.minutesAgo),
  };
}

/** The shelf's own eligibility, applied AFTER the walk rather than during it.
 *
 *  `scripts/recent-files.py` now returns neutral metadata: every recent file the
 *  host has, source and text included, so the chat `#` picker can reference them.
 *  The chooser's shelf wants the narrower set it can act on, so a tile earns its
 *  place only when DMUX can DRAW the file in a doc pane (`doc`), or bring one of
 *  the fetchable types (a PDF above all) to this Mac. Selecting HERE, and not in
 *  the walk, is what lets the two consumers read one listing and want different
 *  things from it. The display slice is taken last, so a run of files DMUX has no
 *  reader for never crowds a drawable one off the shelf. */
export function shelfEligible(files: RecentFile[], limit: number): RecentFile[] {
  return files
    .filter((f) => f.doc !== null || canBringToMac(f.path))
    .slice(0, limit);
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
}

/** How long ago, for a tile. The shelf is for finding what JUST changed, so the
 *  recent end is the precise end and a week ago is only ever "a week ago". */
export function agoText(minutesAgo: number): string {
  if (minutesAgo < 1) return 'just now';
  if (minutesAgo < 60) return `${minutesAgo}m ago`;
  const hours = Math.floor(minutesAgo / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${days}d ago`;
}
