


import { mkdir, readFile, writeFile } from '@tauri-apps/plugin-fs';
import { dmuxDir } from './persistence/projectFiles';
import { isTauri } from './pty';

/** The folder under the app's own folder (lib/persistence/projectFiles `dmuxDir`, where every file write is granted). */
export const FILM_DISK_DIR = 'media-cache';
/** The index's name in it. The version is in the content, so a later shape never reads this one. */
export const FILM_DISK_INDEX = 'index.json';
/** The most bytes kept on disk in all: about 64 films of 15 MB. */
export const FILM_DISK_BYTES = 1_000_000_000;

/** One kept file, as the index names it. */
export interface FilmDiskEntry {
  key: string;
  bytes: number;
  type: string;
  at: number;
}

/** What the film cache asks of a disk (lib/filmCache `FilmSeams.disk`). */
export interface FilmDisk {
  /** The kept bytes and their media type, or null when this film is not kept whole. */
  read: (key: string) => Promise<{ bytes: Uint8Array; type: string } | null>;
  /** Keep these bytes under this film's sha. Resolves when written, or at once when it will not be. */
  write: (key: string, bytes: Uint8Array, type: string) => Promise<void>;
  /** Whether this film is kept, without reading it. */
  has: (key: string) => Promise<boolean>;
}

const isSha = (key: string): boolean => /^[0-9a-f]{64}$/.test(key);

/** The index as stored, or none: anything this app cannot read whole is none. */
export function parseFilmDiskIndex(text: string): FilmDiskEntry[] {
  try {
    const raw = JSON.parse(text) as { v?: unknown; files?: unknown };
    if (raw?.v !== 1 || !Array.isArray(raw.files)) return [];
    const out: FilmDiskEntry[] = [];
    const seen = new Set<string>();
    for (const f of raw.files as Array<Record<string, unknown>>) {
      if (typeof f?.key !== 'string' || !isSha(f.key) || seen.has(f.key)) continue;
      if (typeof f.bytes !== 'number' || !Number.isSafeInteger(f.bytes) || f.bytes <= 0) continue;
      if (typeof f.type !== 'string' || typeof f.at !== 'number' || !Number.isFinite(f.at)) continue;
      seen.add(f.key);
      out.push({ key: f.key, bytes: f.bytes, type: f.type, at: f.at });
    }
    return out;
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------------------------------------ the disk */

let dirPath: string | null = null;
async function dir(): Promise<string> {
  if (dirPath === null) {
    const d = `${await dmuxDir()}/${FILM_DISK_DIR}`;
    await mkdir(d, { recursive: true });
    dirPath = d;
  }
  return dirPath;
}

const fileOf = (key: string): string => `${key}.bin`;

/* ------------------------------------------------------------------------------------------------ the state */

/** Newest first. */
let index: FilmDiskEntry[] = [];
let restoring: Promise<void> | null = null;
let chain: Promise<void> = Promise.resolve();
let bound = FILM_DISK_BYTES;

function restore(): Promise<void> {
  if (restoring === null) {
    restoring = (async () => {
      try {
        const text = new TextDecoder().decode(await readFile(`${await dir()}/${FILM_DISK_INDEX}`));
        index = parseFilmDiskIndex(text);
      } catch {
        index = [];
      }
    })();
  }
  return restoring;
}

/** Run one change to the files or the index after every change before it. A change that fails ends quietly. */
function inTurn(work: () => Promise<void>): Promise<void> {
  const next = chain.then(work).catch(() => undefined);
  chain = next;
  return next;
}

async function writeIndex(): Promise<void> {
  await writeFile(`${await dir()}/${FILM_DISK_INDEX}`, new TextEncoder().encode(JSON.stringify({ v: 1, files: index })));
}

async function readKept(key: string): Promise<{ bytes: Uint8Array; type: string } | null> {
  if (!isSha(key)) return null;
  await restore();
  const entry = index.find((e) => e.key === key);
  if (entry === undefined) return null;
  let bytes: Uint8Array | null = null;
  try {
    bytes = await readFile(`${await dir()}/${fileOf(key)}`);
  } catch {
    bytes = null;
  }
  if (bytes !== null && bytes.byteLength === entry.bytes) return { bytes, type: entry.type };
  /* NOT WHOLE: dropped from the index, so the door is asked again and the next write keeps it afresh. */
  await inTurn(async () => {
    index = index.filter((e) => e.key !== key);
    await writeIndex();
  });
  return null;
}

function keep(key: string, bytes: Uint8Array, type: string): Promise<void> {
  if (!isSha(key) || bytes.byteLength <= 0 || bytes.byteLength > bound) return Promise.resolve();
  return inTurn(async () => {
    await restore();
    if (index.some((e) => e.key === key)) return;
    const d = await dir();
    /* THE FILE FIRST, THEN THE INDEX, so the index never names a file that is not whole on disk. */
    await writeFile(`${d}/${fileOf(key)}`, bytes);
    index = [{ key, bytes: bytes.byteLength, type, at: Date.now() }, ...index];
    let total = index.reduce((sum, e) => sum + e.bytes, 0);
    while (total > bound && index.length > 1) {
      const oldest = index[index.length - 1];
      await writeFile(`${d}/${fileOf(oldest.key)}`, new Uint8Array(0));
      index = index.slice(0, -1);
      total -= oldest.bytes;
    }
    await writeIndex();
  });
}

async function hasKept(key: string): Promise<boolean> {
  if (!isSha(key)) return false;
  await restore();
  return index.some((e) => e.key === key);
}

const DISK: FilmDisk = { read: readKept, write: keep, has: hasKept };

/** This Mac's disk for films, or none outside the app. */
export function filmDisk(): FilmDisk | null {
  return isTauri() ? DISK : null;
}

/** What the index names now, newest first, once it has been read. For the tests and the receipt. */
export async function filmDiskIndex(): Promise<FilmDiskEntry[]> {
  await restore();
  await chain;
  return index.map((e) => ({ ...e }));
}

/** Tests: forget this run's memory of the index, as a restart does; the files themselves stay. A bound may be set. */
export function resetFilmDiskForTest(nextBound: number = FILM_DISK_BYTES): void {
  index = [];
  restoring = null;
  chain = Promise.resolve();
  dirPath = null;
  bound = nextBound;
}
