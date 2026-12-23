


import { fetchFilm, filmsCanBeHeld, watchFilm, FILM_KEEP, type FilmLoad } from './filmCache';
import { noteMediaDoorBytes } from './mediaDoor';
import { beginCardPreload } from './chatReads';

/** One thing to fetch ahead: a film or a sound for the film cache, or a still. */
export interface PreloadStep {
  kind: 'film' | 'sound' | 'picture';
  address: string;
}

/** How long one still may take before the next item is started anyway. The
 *  still keeps loading; the order only stops waiting on it. */
export const PICTURE_PRELOAD_WAIT_MS = 30_000;

/** Each seam resolves when its item has settled, however it settled. The
 *  `stop` argument lets a cancelled run let go of what it was waiting on. */
export interface PreloadSeams {
  film: (address: string, stop: AbortSignal) => Promise<void>;
  sound: (address: string, stop: AbortSignal) => Promise<void>;
  picture: (address: string, stop: AbortSignal) => Promise<void>;
}

function settled(load: FilmLoad): boolean {
  return load.state === 'ready' || load.state === 'failed' || load.state === 'missing';
}

function loadFilm(address: string, stop: AbortSignal, stream = false): Promise<void> {
  if (!filmsCanBeHeld()) return Promise.resolve();
  return new Promise((done) => {
    let over = false;
    let unwatch: () => void = () => undefined;
    const finish = (): void => {
      if (over) return;
      over = true;
      unwatch();
      stop.removeEventListener('abort', finish);
      done();
    };
    stop.addEventListener('abort', finish);
    unwatch = watchFilm(address, (load) => { if (settled(load)) finish(); });
    if (settled(fetchFilm(address, stream ? { stream: true } : undefined))) finish();
  });
}

function loadPicture(address: string, stop: AbortSignal): Promise<void> {
  if (typeof Image === 'undefined') return Promise.resolve();
  return new Promise((done) => {
    const img = new Image();
    let over = false;
    const finish = (): void => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      stop.removeEventListener('abort', finish);
      img.onload = null;
      img.onerror = null;
      done();
    };
    const timer = setTimeout(finish, PICTURE_PRELOAD_WAIT_MS);
    stop.addEventListener('abort', finish);
    img.onload = () => { noteMediaDoorBytes(); finish(); };
    img.onerror = finish;
    img.decoding = 'async';
    img.src = address;
  });
}

/* A FILM OF THE DOOR IS WARMED, NOT HELD (2026-10-16, ask 85fb33): its first range is asked once per sha and the
 * stage streams the rest from the door. A sound goes through the film cache whole, exactly as before. */
const DEFAULT_SEAMS: PreloadSeams = {
  film: (address, stop) => loadFilm(address, stop, true),
  sound: (address, stop) => loadFilm(address, stop),
  picture: loadPicture,
};
let seams: PreloadSeams = DEFAULT_SEAMS;

/** For tests: replace one or both seams, or put the real ones back. */
export function resetRoundPreloadForTest(next?: Partial<PreloadSeams>): void {
  seams = next === undefined ? DEFAULT_SEAMS : { ...DEFAULT_SEAMS, ...next };
}

/** The steps as they will run: item order kept, and films and sounds past
 *  FILM_KEEP (they share the one cache) left for the stage to fetch when it
 *  reaches them. */
export function preloadPlan(steps: PreloadStep[]): PreloadStep[] {
  let held = 0;
  return steps.filter((step) => {
    if (step.kind === 'picture') return true;
    held += 1;
    return held <= FILM_KEEP;
  });
}

/** Fetch one step through its seam and resolve when it has settled, however it settled. The inbox's background
 *  preloader (lib/inboxMediaPreload) walks its files through this too, so both fetch the same bytes the same way. */
export function preloadOne(step: PreloadStep, stop: AbortSignal): Promise<void> {
  return step.kind === 'film'
    ? seams.film(step.address, stop)
    : step.kind === 'sound'
      ? seams.sound(step.address, stop)
      : seams.picture(step.address, stop);
}

/**
 * Fetch every step in order, each after the one before has settled. Starts at
 * once. Returns the stop, which a card calls when it goes away or when its
 * addresses change; a film already downloading keeps going in the cache.
 *
 * AN OPENED CARD GOES FIRST (2026-10-14): while this walk runs, the inbox's
 * background preloader starts no file of its own (lib/chatReads
 * `beginCardPreload`), so the card he is on has the pipe to itself between
 * files. The count ends when the walk ends or is stopped, whichever is first.
 */
export function preloadInOrder(steps: PreloadStep[]): () => void {
  const control = new AbortController();
  const plan = preloadPlan(steps);
  const end = beginCardPreload();
  control.signal.addEventListener('abort', end);
  const run = async (): Promise<void> => {
    try {
      for (const step of plan) {
        if (control.signal.aborted) return;
        try {
          await preloadOne(step, control.signal);
        } catch {
          /* One item that could not be fetched never stops the rest. */
        }
      }
    } finally {
      end();
    }
  };
  void run();
  return () => { control.abort(); };
}
