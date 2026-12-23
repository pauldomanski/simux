

import { useSyncExternalStore } from 'react';
import { feedRows, rowHost, type AnswerRowRead } from './answers';
import { readRemoteBytes } from './doc';
import { queueThumbnail, requestThumbnail, thumbnailSrc } from './fileThumbnail';
import { unionRows } from './laneFiles';
import { laneForSeat, mapRows, type LaneMapFeed } from './laneMap';
import { laneReadOf, readLaneNotes } from './laneRead';
import { laneNameSendable } from './lanes';
import { macZone } from './macClock';
import { hostKey } from './presence';
import { fileProjectNotes, privateWordOf, type FilingCounts } from './projectFiling';
import { driveFromRecord, type RecordProject } from './projectRecord';
import {
  driveKeptWhen, openProjectDrive, projectDriveOf, registerProjectDrive, type DriveView, type ProjectDrive,
} from './projectDrive';
import { useStore } from '../store/useStore';
import type { Project } from '../types/estate';

/** How many lanes are read at once. */
export const FOLDER_READ_AT_ONCE = 3;

/** After this long with a lane still out, the read is said to be slow, with its seconds. */
export const FOLDER_SLOW_MS = 8_000;

/** The most bytes a page's first screen is drawn from: a page larger than this stands as words. */
export const PAGE_PICTURE_MAX = 3 * 1024 * 1024;

/** WHERE ONE PROJECT'S READ STANDS. `at` is when the listing on screen was read: null before any read landed. */
export type FolderRead =
  | { kind: 'idle' }
  | { kind: 'reading'; started: number; lanes: number; done: number; at: number | null; oldest: number | null }
  | { kind: 'read'; at: number; lanes: number }
  | { kind: 'failed'; at: number; lanes: number; missed: number };

/** Every word the read says, in one place. */
export const FOLDER_WORDS = {
  reading: (done: number, lanes: number): string => `Reading what this project’s lanes filed, ${done} of ${lanes} ${lanes === 1 ? 'lane' : 'lanes'} read.`,
  asRead: (when: string): string => `As read ${when}.`,
  again: (done: number, lanes: number): string => `Reading it again, ${done} of ${lanes} ${lanes === 1 ? 'lane' : 'lanes'} read.`,
  slow: (done: number, lanes: number, seconds: number): string =>
    `Still reading, ${done} of ${lanes} ${lanes === 1 ? 'lane' : 'lanes'} read in ${seconds} s.`,
  missed: (missed: number, lanes: number): string => (missed >= lanes
    ? 'SIMUX could not read this project’s lanes, so their newest files may be missing here.'
    : `SIMUX could not read ${missed} of ${lanes} lanes, so what ${missed === 1 ? 'it' : 'they'} filed is missing here.`),
  retry: 'Try again',
  noLanes: 'This project has no lanes yet, so nothing is filed here.',
} as const;

/** THE ONE LINE THE FOLDER SAYS ABOUT ITS READ, or null when there is nothing to say (read, and nothing missing). */
export function folderReadLine(read: FolderRead, now: number, zone: string = macZone()): { line: string; retry: boolean } | null {
  switch (read.kind) {
    case 'idle':
    case 'read':
      return null;
    case 'failed':
      return { line: FOLDER_WORDS.missed(read.missed, read.lanes), retry: true };
    case 'reading': {
      if (read.lanes === 0) return null;
      /* A listing he already had keeps its age, slow or not. */
      const age = read.at !== null ? FOLDER_WORDS.asRead(driveKeptWhen(read.at, now, zone)) : null;
      const slow = read.oldest !== null && now - read.oldest >= FOLDER_SLOW_MS;
      const said = slow
        ? FOLDER_WORDS.slow(read.done, read.lanes, Math.max(0, Math.floor((now - read.started) / 1000)))
        : age !== null ? FOLDER_WORDS.again(read.done, read.lanes) : FOLDER_WORDS.reading(read.done, read.lanes);
      return { line: age !== null ? `${age} ${said}` : said, retry: false };
    }
  }
}

/* ------------------------------------------------------------------------------------------------------------------
 * THE PROJECT'S LANES.
 * --------------------------------------------------------------------------------------------------------------- */

/** EVERY LANE THAT FILES FOR THE PROJECT, by address on its host: its seats' lanes first (by the estate's map, else the
 *  seat's workspace), then every other lane the map files under the project, archived ones included. Only names the
 *  core will send. */
export function projectLanes(project: Project, feed: LaneMapFeed): string[] {
  const out: string[] = [];
  const add = (lane: string): void => {
    const name = lane.trim();
    if (name !== '' && laneNameSendable(name) && !out.includes(name)) out.push(name);
  };
  for (const agent of project.agents) add(laneForSeat(feed, project, agent));
  for (const agent of project.agents) add(agent.workspace);
  for (const row of mapRows(feed)) if (row.project === project.id) add(row.lane);
  return out;
}

/** The Lead's lane, which keeps the folder: the seat named Lead, else none. */
function leadLane(project: Project, feed: LaneMapFeed): string | null {
  const lead = project.agents.find((a) => a.name.trim().toLowerCase() === 'lead') ?? null;
  return lead === null ? null : laneForSeat(feed, project, lead);
}

/* ------------------------------------------------------------------------------------------------------------------
 * THE DRIVE, FROM THE ROWS.
 * --------------------------------------------------------------------------------------------------------------- */

const lastCounts = new Map<string, FilingCounts>();

/** How the project's record was last made, counted: for tests and for whoever reads it against the notes. */
export function folderCountsOf(projectId: string): FilingCounts | null {
  return lastCounts.get(projectId) ?? null;
}

/** How many times a picture still being made is asked for again, a second apart, before this read lets it go. */
const PICTURE_PATIENCE = 20;

const pause = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

/** A THING'S PICTURE BY ITS FILE, through the app's own picture road (lib/fileThumbnail), as the Files list asks for
 *  one (components/files/FileThumbnail): in the host's own queue, asked again while it is being made, and once more
 *  after a failure that says it may pass. Null only when there is none to give (a format it cannot draw, a failure that
 *  will not pass); a picture it could not get this time rejects, and is asked for again the next time it is drawn. */
function pictureOf(host: string): (path: string) => Promise<string | null> {
  return (path) => new Promise<string | null>((resolve, reject) => {
    const location = { kind: 'remote' as const, host, path };
    const work = async (): Promise<void> => {
      try {
        let got = await requestThumbnail(location, undefined, 480);
        for (let i = 0; got.kind === 'preparing' && i < PICTURE_PATIENCE; i += 1) {
          await pause(1000);
          got = await requestThumbnail(location, undefined, 480);
        }
        if (got.kind === 'failed' && got.retryable) {
          await pause(500);
          got = await requestThumbnail(location, undefined, 480, true);
        }
        if (got.kind === 'ready') { resolve(thumbnailSrc(got)); return; }
        if (got.kind === 'unsupported' || (got.kind === 'failed' && !got.retryable)) { resolve(null); return; }
        reject(new Error('the picture is not ready yet'));
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };
    const enqueue = (): void => { if (queueThumbnail(location, work) === null) setTimeout(enqueue, 300); };
    enqueue();
  });
}

/** A PAGE'S WORDS FOR ITS FIRST SCREEN: its bytes by the road a note's page comes by (lib/doc). Null when it is too
 *  large to draw small; a read that failed rejects, and is tried again the next time the page is drawn. Whether its first
 *  screen may be shown is read once it is laid out (components/projectDrive/PagePicture, against `privateName`). */
function pageOf(host: string): (path: string) => Promise<string | null> {
  return async (path) => {
    const got = await readRemoteBytes(host, path);
    if ('detail' in got) throw new Error(got.detail);
    if (got.bytes.byteLength > PAGE_PICTURE_MAX) return null;
    return new TextDecoder('utf-8').decode(got.bytes);
  };
}

/** THE PROJECT'S FOLDER FROM THE ROWS ITS LANES FILED. */
export function driveFromRows(project: Project, rows: readonly AnswerRowRead[], feed: LaneMapFeed): ProjectDrive {
  const host = hostKey(project);
  const { record, counts } = fileProjectNotes(project, rows, host);
  lastCounts.set(project.id, counts);
  return driveForRecord(project, record, feed);
}

/** The drive for a record made elsewhere, with the project's own doors: its pictures, its pages, its Lead. */
function driveForRecord(project: Project, record: RecordProject, feed: LaneMapFeed): ProjectDrive {
  const host = hostKey(project);
  const lead = leadLane(project, feed);
  const drive = driveFromRecord(record, {
    ...(lead !== null ? { keptBy: lead } : {}),
    thumb: pictureOf(host),
  });
  const privateName = privateWordOf(project.id, project.name);
  return { ...drive, name: project.name, page: pageOf(host), ...(privateName !== null ? { privateName } : {}) };
}

/* ------------------------------------------------------------------------------------------------------------------
 * THE READ.
 * --------------------------------------------------------------------------------------------------------------- */

const reads = new Map<string, FolderRead>();
const generations = new Map<string, number>();
const listeners = new Set<() => void>();
const IDLE: FolderRead = { kind: 'idle' };

function setRead(projectId: string, read: FolderRead): void {
  reads.set(projectId, read);
  listeners.forEach((fn) => fn());
}

/** Where a project's read stands now. */
export function folderReadOf(projectId: string): FolderRead {
  return reads.get(projectId) ?? IDLE;
}

/** Where a project's read stands, for a component: it redraws when that changes. */
export function useFolderRead(projectId: string): FolderRead {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    () => folderReadOf(projectId),
    () => folderReadOf(projectId),
  );
}

/** A FOLDER FOR EVERY PROJECT, the moment it is asked for: the last one this Mac drew, else its own empty shape, so the
 *  key never opens nothing and the sheet never stands blank. */
export function ensureProjectFolder(project: Project): ProjectDrive {
  const had = projectDriveOf(project.id);
  if (had !== null) return had;
  const feed = useStore.getState().laneMap;
  const drive = driveForRecord(project, { id: project.id, name: project.name, things: [], toFile: [] }, feed);
  registerProjectDrive(drive);
  return drive;
}

/** The rows the project's lanes have filed, as this Mac holds them now: the inbox listing's own, then each lane's last
 *  read (a failed read keeps what its last good read brought). */
function heldRows(host: string, lanes: readonly string[]): AnswerRowRead[] {
  const wanted = new Set(lanes);
  const listing = feedRows(useStore.getState().answers).filter((r) => wanted.has(r.lane) && rowHost(r) === host);
  return unionRows(listing, lanes.flatMap((lane) => laneReadOf(host, lane).rows));
}

/** READ THE PROJECT'S FOLDER AGAIN: every lane, a few at a time, the folder redrawn as each answers. A read already
 *  running for the project is let go, so only the newest lands. */
export async function readProjectFolder(project: Project): Promise<void> {
  const projectId = project.id;
  const generation = (generations.get(projectId) ?? 0) + 1;
  generations.set(projectId, generation);
  const current = (): boolean => generations.get(projectId) === generation;
  const feed = useStore.getState().laneMap;
  const host = hostKey(project);
  const lanes = projectLanes(project, feed);
  const before = folderReadOf(projectId);
  const shownAt = before.kind === 'read' || before.kind === 'failed' ? before.at : before.kind === 'reading' ? before.at : null;
  const started = Date.now();
  let done = 0;
  let missed = 0;
  /* When each lane read still out began: slow is judged on the oldest of them. */
  const out = new Map<string, number>();
  const reading = (): void => {
    const oldest = out.size === 0 ? null : Math.min(...out.values());
    setRead(projectId, { kind: 'reading', started, lanes: lanes.length, done, at: shownAt, oldest });
  };
  reading();
  const redraw = (): void => {
    if (!current()) return;
    const latest = useStore.getState().projects.find((p) => p.id === projectId) ?? project;
    registerProjectDrive(driveFromRows(latest, heldRows(host, lanes), useStore.getState().laneMap));
  };
  const queue = [...lanes];
  const worker = async (): Promise<void> => {
    for (let lane = queue.shift(); lane !== undefined; lane = queue.shift()) {
      if (!current()) return;
      out.set(lane, Date.now());
      reading();
      await readLaneNotes(host, lane);
      out.delete(lane);
      if (!current()) return;
      if (laneReadOf(host, lane).kind === 'failed') missed += 1;
      done += 1;
      redraw();
      reading();
    }
  };
  await Promise.all(Array.from({ length: Math.min(FOLDER_READ_AT_ONCE, Math.max(1, lanes.length)) }, () => worker()));
  if (!current()) return;
  redraw();
  const at = Date.now();
  setRead(projectId, missed > 0 ? { kind: 'failed', at, lanes: lanes.length, missed } : { kind: 'read', at, lanes: lanes.length });
}

/** OPEN A PROJECT'S FOLDER, full screen, at once, and read it again behind the sheet. `from` is the lane he pressed its
 *  key in, by its address, or null from the left side. True when it opened. */
export function openProjectFolder(project: Project, at: Partial<Omit<DriveView, 'projectId'>> = {}): boolean {
  ensureProjectFolder(project);
  const opened = openProjectDrive(project.id, { from: null, ...at });
  if (opened && folderReadOf(project.id).kind !== 'reading') void readProjectFolder(project);
  return opened;
}

/** Tests only: every read forgotten. */
export function resetProjectFolderForTest(): void {
  reads.clear();
  generations.clear();
  lastCounts.clear();
  listeners.forEach((fn) => fn());
}
