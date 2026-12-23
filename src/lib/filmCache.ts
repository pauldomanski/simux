


import { noteMediaDoorBytes } from './mediaDoor';
import { filmDisk, type FilmDisk } from './filmDisk';

/** Where one film's fetch stands. */
export type FilmState = 'idle' | 'loading' | 'ready' | 'failed' | 'missing';

export interface FilmLoad {
  state: FilmState;
  /** Bytes in memory so far. */
  loaded: number;
  /** The film's whole size, once the door has said it; null until then. */
  total: number | null;
  /** What the <video> plays: a blob: address when ready, else null. */
  url: string | null;
}

export const FILM_IDLE: FilmLoad = { state: 'idle', loaded: 0, total: null, url: null };

/** When a dropped fetch is tried again, in milliseconds, before it gives up. */
export const FILM_RETRY_MS = [1500, 5000, 12000] as const;

/** How many films this window keeps in memory. A round is six films of about
 *  15 MB; eight covers a round and the one he came from. Only films nobody is
 *  drawing are ever let go. */
export const FILM_KEEP = 8;

/** How often a download tells its watchers, so a 15 MB fetch in 64 KB chunks
 *  is not 230 renders. */
const TELL_EVERY_MS = 150;

interface Entry {
  key: string;
  /** The newest address asked for this film, which is what a retry uses. */
  address: string;
  load: FilmLoad;
  chunks: Uint8Array[];
  type: string;
  watchers: Set<(load: FilmLoad) => void>;
  queued: boolean;
  running: boolean;
  used: number;
  /** Streamed from the door: `ready` means its start is warm and `load.url` is the door address. */
  stream: boolean;
}

/** Injected seams, so the tests drive a real download without a network. */
export interface FilmSeams {
  fetch: (address: string, init?: RequestInit) => Promise<Response>;
  blobUrl: ((blob: Blob) => string) | null;
  revoke: (url: string) => void;
  wait: (ms: number) => Promise<void>;
  now: () => number;
  /** This Mac's disk for films (lib/filmDisk), or none: outside the app there is none. */
  disk: FilmDisk | null;
}

function defaultSeams(): FilmSeams {
  const hasBlobUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
  return {
    fetch: (address, init) => fetch(address, init),
    blobUrl: hasBlobUrl ? (blob) => URL.createObjectURL(blob) : null,
    revoke: (url) => { if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url); },
    wait: (ms) => new Promise((done) => { setTimeout(done, ms); }),
    now: () => Date.now(),
    disk: filmDisk(),
  };
}

/** The bytes of a film's start the warm asks for: one range, once per sha. */
export const FILM_WARM_BYTES = 1_048_576;

let seams: FilmSeams | null = null;
/** Every sha whose start has been asked for in this session, so none is asked twice, even after its entry is let go. */
const warmed = new Set<string>();
const films = new Map<string, Entry>();
const queue: string[] = [];
let clock = 0;

function io(): FilmSeams {
  if (seams === null) seams = defaultSeams();
  return seams;
}

/** For tests: replace the seams and forget every film. */
export function resetFilmCacheForTest(next?: Partial<FilmSeams>): void {
  for (const entry of films.values()) {
    if (entry.load.url !== null && !entry.stream) io().revoke(entry.load.url);
  }
  films.clear();
  warmed.clear();
  queue.length = 0;
  seams = next === undefined ? null : { ...defaultSeams(), ...next };
}

/** Whether this window can hold a film in memory at all. */
export function filmsCanBeHeld(): boolean {
  return io().blobUrl !== null;
}

/** Whether this address is the door's (/m/<sha>), which a film can stream from. */
export function isDoorFilm(address: string): boolean {
  return filmKey(address) !== address;
}

/** The film's own name: the sha in a door address, or the address itself. */
export function filmKey(address: string): string {
  const sha = /\/m\/([0-9a-f]{64})(?:[?#]|$)/.exec(address);
  return sha === null ? address : sha[1];
}

function tell(entry: Entry): void {
  for (const cb of Array.from(entry.watchers)) cb(entry.load);
}

function running(): number {
  let n = 0;
  for (const entry of films.values()) if (entry.running) n += 1;
  return n;
}

/** Let go of films nobody draws, oldest first, down to FILM_KEEP. */
function trim(): void {
  if (films.size <= FILM_KEEP) return;
  const idle = Array.from(films.values())
    .filter((e) => e.watchers.size === 0 && !e.running && !e.queued)
    .sort((a, b) => a.used - b.used);
  for (const entry of idle) {
    if (films.size <= FILM_KEEP) break;
    if (entry.load.url !== null && !entry.stream) io().revoke(entry.load.url);
    films.delete(entry.key);
  }
}

/** Start the next queued prefetch, but only when nothing else is downloading:
 *  the film he is looking at never shares the pipe with one he is not. */
function pump(): void {
  if (running() > 0) return;
  while (queue.length > 0) {
    const key = queue.shift()!;
    const entry = films.get(key);
    if (entry === undefined) continue;
    entry.queued = false;
    if (entry.load.state === 'ready' || entry.running) continue;
    void download(entry);
    return;
  }
}

/** The chunks as one run of bytes, for the disk. */
function joined(chunks: Uint8Array[]): Uint8Array {
  if (chunks.length === 1) return chunks[0];
  let size = 0;
  for (const c of chunks) size += c.byteLength;
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

/** The whole size a ranged answer says: the figure after the slash of Content-Range, else a whole answer's length. */
function sizeFrom(answer: Response): number | null {
  const range = /\/(\d+)\s*$/.exec(answer.headers?.get?.('Content-Range') ?? '');
  if (range !== null) return Number(range[1]);
  if (answer.status === 206) return null;
  const length = Number(answer.headers?.get?.('Content-Length') ?? '');
  return Number.isFinite(length) && length > 0 ? length : null;
}

/** Read the start of an answer, up to FILM_WARM_BYTES, and let the rest go: a door that ignored the range and sent
 *  the whole film is not read to the end. */
async function readStart(answer: Response): Promise<number> {
  const body = answer.body;
  if (body === null || body === undefined) {
    return Math.min(FILM_WARM_BYTES, (await answer.arrayBuffer()).byteLength);
  }
  const reader = body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value === undefined) continue;
    got += value.byteLength;
    if (got >= FILM_WARM_BYTES) {
      try { await reader.cancel(); } catch { /* the rest was not wanted */ }
      break;
    }
  }
  return got;
}

/** WARM A STREAMED FILM: one first range, so the press finds the start cached and the door has said the film is
 *  there. The film itself is never held; the <video> asks the door for the rest as it plays. */
async function warm(entry: Entry): Promise<void> {
  const { fetch: get, wait } = io();
  entry.running = true;
  entry.load = { ...entry.load, state: 'loading', url: null };
  tell(entry);
  let failures = 0;
  /* A RANGED ASK THAT THROWS IS ASKED ONCE MORE WITHOUT ITS RANGE (3 Dec 2026). The door's preflight names only
   * If-None-Match, so a WebKit that does not count a plain bytes Range as a safe header asks first and is refused, and
   * the fetch throws before any answer. The same ask with no Range needs no preflight; its start is read and the rest
   * let go (`readStart`), so it costs no more than the range would. */
  let ranged = true;
  for (;;) {
    try {
      const answer = await get(entry.address, ranged ? { headers: { Range: `bytes=0-${FILM_WARM_BYTES - 1}` } } : undefined);
      if (answer.status === 404 || answer.status === 410) {
        entry.load = { state: 'missing', loaded: 0, total: null, url: null };
        break;
      }
      if (!answer.ok) throw new Error(`the door answered ${answer.status}`);
      const total = sizeFrom(answer);
      const got = await readStart(answer);
      noteMediaDoorBytes();
      warmed.add(entry.key);
      entry.load = { state: 'ready', loaded: got, total, url: entry.address };
      break;
    } catch (error) {
      if (ranged && !(error instanceof Error && /^the door answered /.test(error.message))) {
        ranged = false;
        continue;
      }
      const pause = FILM_RETRY_MS[failures];
      failures += 1;
      if (pause === undefined) {
        entry.load = { ...entry.load, state: 'failed', url: null };
        break;
      }
      tell(entry);
      await wait(pause);
    }
  }
  entry.running = false;
  tell(entry);
  trim();
  pump();
}

async function download(entry: Entry): Promise<void> {
  const { fetch: get, blobUrl, wait, now, disk } = io();
  entry.running = true;
  entry.load = { ...entry.load, state: 'loading', url: null };
  tell(entry);
  /* THE DISK FIRST (2026-10-14): a film kept whole on this Mac plays from there, and the door is never asked. */
  if (disk !== null && entry.load.loaded === 0) {
    let kept: { bytes: Uint8Array; type: string } | null = null;
    try {
      kept = await disk.read(entry.key);
    } catch {
      kept = null;
    }
    if (kept !== null) {
      entry.type = kept.type || entry.type;
      const blob = new Blob([kept.bytes as BlobPart], { type: entry.type });
      const url = blobUrl === null ? entry.address : blobUrl(blob);
      const size = kept.bytes.byteLength;
      entry.load = { state: 'ready', loaded: size, total: size, url };
      entry.running = false;
      tell(entry);
      trim();
      pump();
      return;
    }
  }
  let told = now();
  let failures = 0;
  /* Whether the last ranged ask was refused before any answer came, which is
   * how a webview that preflights Range and is told no looks from here. */
  let rangeRefused = false;
  for (;;) {
    const from = entry.load.loaded;
    const before = from;
    const ranged = from > 0 && !rangeRefused;
    let answered = false;
    try {
      const answer = await get(entry.address, ranged
        ? { headers: { Range: `bytes=${from}-` } }
        : undefined);
      answered = true;
      if (answer.status === 404 || answer.status === 410) {
        /* NOT ON THE SERVER YET, which is a fact about the file and not about
         * the door: the door answered. Said at once, never retried here. */
        entry.chunks = [];
        entry.load = { state: 'missing', loaded: 0, total: null, url: null };
        break;
      }
      if (!answer.ok) throw new Error(`the door answered ${answer.status}`);
      if (answer.status !== 206 || !ranged) {
        /* A WHOLE ANSWER: start again from byte zero, whatever was held. */
        entry.chunks = [];
        entry.load = { ...entry.load, loaded: 0 };
      }
      const length = Number(answer.headers?.get?.('Content-Length') ?? '');
      const size = Number.isFinite(length) && length > 0 ? entry.load.loaded + length : null;
      entry.type = answer.headers?.get?.('Content-Type') || entry.type;
      entry.load = { ...entry.load, total: size ?? entry.load.total };
      tell(entry);
      const body = answer.body;
      if (body === null || body === undefined) {
        const whole = new Uint8Array(await answer.arrayBuffer());
        entry.chunks.push(whole);
        entry.load = { ...entry.load, loaded: entry.load.loaded + whole.byteLength };
      } else {
        const reader = body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value === undefined) continue;
          entry.chunks.push(value);
          entry.load = { ...entry.load, loaded: entry.load.loaded + value.byteLength };
          if (now() - told >= TELL_EVERY_MS) { told = now(); noteMediaDoorBytes(); tell(entry); }
        }
      }
      noteMediaDoorBytes();
      if (entry.load.total !== null && entry.load.loaded < entry.load.total) {
        throw new Error('the connection closed before the whole film arrived');
      }
      const blob = new Blob(entry.chunks as BlobPart[], { type: entry.type });
      /* KEPT ON DISK once it is whole, under its sha, for the next start (lib/filmDisk). */
      if (disk !== null) void disk.write(entry.key, joined(entry.chunks), entry.type).catch(() => undefined);
      entry.chunks = [];
      const url = blobUrl === null ? entry.address : blobUrl(blob);
      entry.load = {
        state: 'ready', loaded: entry.load.loaded, total: entry.load.loaded, url,
      };
      break;
    } catch {
      if (ranged && !answered) rangeRefused = true;
      else if (!ranged) rangeRefused = false;
      /* A DROP AFTER PROGRESS IS A NEW DROP, not the same one again: a long
       * film over a tunnel that blinks twice must still arrive. */
      if (entry.load.loaded > before) failures = 0;
      const pause = FILM_RETRY_MS[failures];
      failures += 1;
      if (pause === undefined) {
        entry.load = { ...entry.load, state: 'failed' };
        break;
      }
      tell(entry);
      await wait(pause);
    }
  }
  entry.running = false;
  tell(entry);
  trim();
  pump();
}

function entryFor(address: string): Entry {
  const key = filmKey(address);
  let entry = films.get(key);
  if (entry === undefined) {
    entry = {
      key, address, load: FILM_IDLE, chunks: [], type: 'video/mp4',
      watchers: new Set(), queued: false, running: false, used: 0, stream: false,
    };
    films.set(key, entry);
  } else {
    /* THE NEWEST ADDRESS WINS, so a retry after a heal goes to the forward
     * that is open now rather than the port that closed. */
    entry.address = address;
    if (entry.stream && entry.load.state === 'ready' && entry.load.url !== address) {
      entry.load = { ...entry.load, url: address };
    }
  }
  clock += 1;
  entry.used = clock;
  return entry;
}

/** Fetch this film now, ahead of any prefetch, and return where it stands. With `stream` and a door address it is
 *  warmed (its first range, once per sha) and streamed rather than held; a sound never passes it. */
export function fetchFilm(address: string, how?: { stream?: boolean }): FilmLoad {
  if (!filmsCanBeHeld()) return { state: 'ready', loaded: 0, total: null, url: address };
  const entry = entryFor(address);
  if ((how?.stream === true || entry.stream) && isDoorFilm(address) && (entry.stream || entry.load.state !== 'ready')) {
    entry.stream = true;
    if (entry.load.state === 'failed' || entry.load.state === 'missing') entry.load = FILM_IDLE;
    if (!entry.running && entry.load.state !== 'ready') {
      if (warmed.has(entry.key)) {
        /* ASKED BEFORE IN THIS SESSION: the start is cached, so nothing is asked again. */
        entry.load = { state: 'ready', loaded: 0, total: null, url: address };
      } else {
        void warm(entry);
      }
    }
    return entry.load;
  }
  /* A FAILED OR MISSING FILM IS ASKED FOR AGAIN whenever it is asked for: the
   * card's reload and the tile's missing clock both come through here. */
  if (entry.load.state === 'failed' || entry.load.state === 'missing') entry.load = FILM_IDLE;
  if (!entry.running && entry.load.state !== 'ready') {
    const at = queue.indexOf(entry.key);
    if (at >= 0) queue.splice(at, 1);
    entry.queued = false;
    void download(entry);
  }
  return entry.load;
}

/** Fetch this film when the pipe is free: after whatever is downloading now. */
export function prefetchFilm(address: string): void {
  if (!filmsCanBeHeld()) return;
  const entry = entryFor(address);
  if (entry.running || entry.queued || entry.load.state === 'ready') return;
  if (entry.load.state === 'failed') return;
  entry.queued = true;
  queue.push(entry.key);
  pump();
}

/** Whether this window keeps films on this Mac's disk. */
export function filmsKeptOnDisk(): boolean {
  return io().disk !== null;
}

/** Whether this film is kept whole on this Mac's disk, without reading it or starting anything. */
export async function filmOnDisk(address: string): Promise<boolean> {
  const disk = io().disk;
  if (disk === null) return false;
  try {
    return await disk.has(filmKey(address));
  } catch {
    return false;
  }
}

/** Where this film stands, without starting anything. */
export function peekFilm(address: string): FilmLoad {
  if (!filmsCanBeHeld()) return { state: 'ready', loaded: 0, total: null, url: address };
  return films.get(filmKey(address))?.load ?? FILM_IDLE;
}

/** Hear every change to one film. The return puts the listener away. */
export function watchFilm(address: string, cb: (load: FilmLoad) => void): () => void {
  if (!filmsCanBeHeld()) return () => undefined;
  const entry = entryFor(address);
  entry.watchers.add(cb);
  return () => { entry.watchers.delete(cb); trim(); };
}

/** Megabytes to one place, the way the loading line says them. */
export function megabytes(bytes: number): string {
  return (bytes / 1_000_000).toFixed(1);
}
