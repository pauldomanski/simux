

import { useEffect, useSyncExternalStore } from 'react';

import { readRemoteText } from './doc';
import { isPublicEdition } from './edition';
import { hasNativeShell } from './reveal';
import { sweepCadence } from './viewVisibility';

/** The folder the shape files live in, on the workspace server. */
export const PROJECT_SHAPE_DIR = '~/.dmux/state/simux-project-shape';
/** The workspace server. */
export const PROJECT_SHAPE_HOST = '';
/** The file's own schema word. */
export const PROJECT_SHAPE_SCHEMA = 'simux_project_shape@1';
/** 1 minute. */
export const PROJECT_LENS_POLL_MS = 60 * 1000;
/** A window brought to the front within this long of the last read does not read again: 10 seconds. */
export const PROJECT_LENS_FOCUS_GAP_MS = 10 * 1000;
/** Failed or refused reads in a row before the last good lenses are dropped: three, over two minutes. */
export const PROJECT_LENS_MISSES = 3;
/** The most lenses a project draws, and the most rows a lens opens to. */
export const PROJECT_LENS_MAX = 12;
export const LENS_ROWS_MAX = 50;
/** The longest name, sentence and row a lens may carry, in characters. */
const NAME_MAX = 40;
const SAYS_MAX = 240;
const ROW_MAX = 240;

/** One row a lens opens to. */
export interface LensRow {
  text: string;
  /** When the row's fact was written, ms since the epoch, or null. */
  at: number | null;
}

/** One lens of a project. */
export interface ProjectLens {
  id: string;
  /** Its short name ("Leads sent"). */
  name: string;
  /** A glyph name of the app's own set (components/avatar/glyphSet), or '' for none; the panel draws the plain helper
   *  mark for a name the set does not hold. */
  icon: string;
  /** One plain sentence of where it stands. */
  says: string;
  /** When that sentence was written, ms since the epoch, or null. */
  writtenAt: number | null;
  rows: readonly LensRow[];
}

/** Every word the lenses put on screen. */
export const LENS_WORDS = {
  section: 'Lenses',
  open: (name: string, says: string): string => `${name}: ${says.replace(/[.!?]+$/, '')}. Open it here`,
  back: 'Back to the agents',
  empty: 'Nothing in this lens yet.',
} as const;

/** A project id the path may carry: the app's own ids are plain words, so anything else reads nothing. */
export function projectShapePath(projectId: string): string | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(projectId)) return null;
  return `${PROJECT_SHAPE_DIR}/${projectId}.json`;
}

/** One line: whitespace folded, trimmed; null for nothing or past the cap. */
function line(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const words = value.replace(/\s+/g, ' ').trim();
  return words === '' || words.length > max ? null : words;
}

/** A writer's stamp: an ISO string, or seconds since the epoch; null for anything else. */
function stamp(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value * 1000 : null;
  if (typeof value !== 'string') return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** THE READER'S RULE, pure: a shape file's text gives the project's lenses in the file's order, or null for a file the
 *  rule refuses (bad JSON, the wrong schema, no lens list). A lens with no id, name or sentence is left out alone. */
export function projectLensesFrom(text: string | null): readonly ProjectLens[] | null {
  if (text === null) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return null; }
  const file = record(parsed);
  if (file === null || file.schema !== PROJECT_SHAPE_SCHEMA || !Array.isArray(file.lenses)) return null;
  const lenses: ProjectLens[] = [];
  const seen = new Set<string>();
  for (const entry of file.lenses) {
    if (lenses.length >= PROJECT_LENS_MAX) break;
    const lens = record(entry);
    if (lens === null) continue;
    const id = line(lens.id, 64);
    const name = line(lens.name, NAME_MAX);
    const says = line(lens.says, SAYS_MAX);
    if (id === null || name === null || says === null || seen.has(id)) continue;
    seen.add(id);
    const rows: LensRow[] = [];
    if (Array.isArray(lens.rows)) {
      for (const r of lens.rows) {
        if (rows.length >= LENS_ROWS_MAX) break;
        const row = record(r);
        const words = row === null ? null : line(row.text, ROW_MAX);
        if (row === null || words === null) continue;
        rows.push({ text: words, at: stamp(row.written_at ?? row.at) });
      }
    }
    lenses.push({ id, name, icon: line(lens.icon, 64) ?? '', says, writtenAt: stamp(lens.written_at), rows });
  }
  return lenses;
}

/** What one project holds: the last good text and how many reads in a row have given none since. */
interface Held { text: string | null; misses: number }

const NONE: readonly ProjectLens[] = Object.freeze([]) as readonly ProjectLens[];
const held = new Map<string, Held>();
/** The drawn lenses per project, kept by reference so a render reads the same list until a read moves it. */
const drawn = new Map<string, readonly ProjectLens[]>();
const listeners = new Set<() => void>();
const holders = new Map<string, { count: number; stop: () => void }>();
const lastReadAt = new Map<string, number>();
let epoch = 0;

function moved(projectId: string, next: Held): void {
  held.set(projectId, next);
  const lenses = next.misses >= PROJECT_LENS_MISSES ? null : projectLensesFrom(next.text);
  drawn.set(projectId, lenses === null || lenses.length === 0 ? NONE : lenses);
  for (const l of [...listeners]) l();
}

/** One read of a project's file. Never throws. A good text replaces the held one; a failed read or a refused text keeps
 *  it, and only {@link PROJECT_LENS_MISSES} in a row drop it. */
export async function readProjectLensesOnce(projectId: string): Promise<void> {
  if (isPublicEdition()) return;
  const path = projectShapePath(projectId);
  if (path === null) return;
  const asked = epoch;
  let text: string | null = null;
  try {
    const answer = await readRemoteText(PROJECT_SHAPE_HOST, path);
    if (answer.kind === 'text') text = answer.text;
  } catch { text = null; }
  if (asked !== epoch) return;
  const was = held.get(projectId) ?? { text: null, misses: 0 };
  const good = projectLensesFrom(text) !== null;
  moved(projectId, good ? { text, misses: 0 } : { text: was.text, misses: was.misses + 1 });
}

function hold(projectId: string): () => void {
  if (isPublicEdition() || !hasNativeShell() || projectShapePath(projectId) === null) return () => undefined;
  const mine = epoch;
  const now = holders.get(projectId);
  if (now !== undefined) now.count += 1;
  else {
    const stop = sweepCadence({
      every: PROJECT_LENS_POLL_MS, run: async (reason) => {
        const at = Date.now();
        if (reason === 'shown' && at - (lastReadAt.get(projectId) ?? 0) < PROJECT_LENS_FOCUS_GAP_MS) return;
        lastReadAt.set(projectId, at);
        await readProjectLensesOnce(projectId);
      },
    });
    holders.set(projectId, { count: 1, stop });
  }
  let released = false;
  return () => {
    if (released || mine !== epoch) return;
    released = true;
    const h = holders.get(projectId);
    if (h === undefined) return;
    h.count -= 1;
    if (h.count > 0) return;
    h.stop();
    holders.delete(projectId);
  };
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** A project's lenses now, or none. */
export function projectLensesOf(projectId: string): readonly ProjectLens[] {
  return drawn.get(projectId) ?? NONE;
}

/** A project's lenses, kept current. Mounted by the project's Agents panel: the first panel of a project starts its one
 *  read a minute, the last stops it. */
export function useProjectLenses(projectId: string): readonly ProjectLens[] {
  useEffect(() => hold(projectId), [projectId]);
  return useSyncExternalStore(subscribe, () => projectLensesOf(projectId), () => projectLensesOf(projectId));
}

/** Tests only: hand a project a text as if a read had answered it (null: a read that failed). */
export function setProjectShapeForTest(projectId: string, text: string | null): void {
  const was = held.get(projectId) ?? { text: null, misses: 0 };
  const good = projectLensesFrom(text) !== null;
  moved(projectId, good ? { text, misses: 0 } : { text: was.text, misses: was.misses + 1 });
}

/** Tests only: stop every cadence and forget everything held. */
export function resetProjectLensesForTest(): void {
  epoch += 1;
  holders.forEach((h) => { h.stop(); });
  holders.clear();
  held.clear();
  drawn.clear();
  lastReadAt.clear();
}
