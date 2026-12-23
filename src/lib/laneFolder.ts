


import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './pty';

/** The wire shape `lane_folder` answers (dmux_pty::LaneFolder, serde). */
interface RawFolder {
  kind?: string;
  detail?: string;
  path?: unknown;
}

/** The lane host's answer, read field by field. An absence is a first-class
 *  answer with the reason named, exactly as `lib/laneIntel` treats its files. */
export type FolderFetch =
  | { kind: 'absent'; detail: string }
  | { kind: 'read'; path: string };

let harnessFolder: FolderFetch | null = null;

/** Browser design harness only. Native reads never consult this value. */
export function publishLaneFolderForTest(folder: FolderFetch | null): void {
  harnessFolder = folder;
}

/**
 * Ask the lane host which folder this lane's pane is standing in.
 *
 * NEVER THROWS, the same rule and the same reason as `fetchLaneGeometry`: the
 * caller is a click handler that has to open a document either way, and a throw
 * inside it would cost the operator the door as well as the folder.
 */
export async function fetchLaneFolder(host: string, lane: string): Promise<FolderFetch> {
  if (!isTauri()) {
    return harnessFolder ?? { kind: 'absent', detail: 'no estate link in the browser harness' };
  }
  if (!lane.trim()) return { kind: 'absent', detail: 'this pane names no lane' };
  let raw: RawFolder;
  try {
    raw = await invoke<RawFolder>('lane_folder', { host, lane });
  } catch (err) {
    return { kind: 'absent', detail: err instanceof Error ? err.message : String(err) };
  }
  if (!raw || typeof raw !== 'object') {
    return { kind: 'absent', detail: 'the lane host answered in a shape this app cannot read' };
  }
  if (raw.kind === 'transportMissing') {
    return {
      kind: 'absent',
      detail: 'ssh is not installed on this Mac, so the lane host cannot be reached',
    };
  }
  if (raw.kind !== 'read') {
    return { kind: 'absent', detail: raw.detail ?? 'the lane host said nothing' };
  }
  /* AN ABSOLUTE PATH OR NOTHING, which is the crate's own rule read again on
   * this side. A blank base would join every relative token onto the root of
   * the filesystem, and a wrong file opened with confidence is the one outcome
   * this whole round exists to prevent. */
  const path = typeof raw.path === 'string' ? raw.path.trim() : '';
  if (!path.startsWith('/')) {
    return { kind: 'absent', detail: 'the lane host answered a folder this app cannot use' };
  }
  return { kind: 'read', path };
}

/**
 * THE FOLDER A RELATIVE PATH IN THIS PANE IS RELATIVE TO, in order:
 *
 *   1. where the pane is standing NOW, off the lane host,
 *   2. the folder the seat declares (`Agent.laneCwd`),
 *   3. the folder the project declares (`Project.hostPath`).
 *
 * Two and three arrive already folded into `declared`, which is what
 * `spawnSpecFor` puts on `SpawnSpec.hostCwd`. Blank when there is nothing to
 * resolve against at all, and the caller then declines the link rather than
 * building a path out of a guess.
 */
export async function pressRoot(
  declared: string,
  live: (() => Promise<FolderFetch>) | undefined,
): Promise<string> {
  if (!live) return declared;
  const answer = await live();
  return answer.kind === 'read' ? answer.path : declared;
}
