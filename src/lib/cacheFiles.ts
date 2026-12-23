/* FOUR BIG CACHES LIVE IN THE APP'S OWN FILES, NOT IN PAGE STORAGE (31 Oct 2026).
 *
 * The hub's WebKit local storage write ahead log reached 1.18 GB in two days, growing about 44 MB an hour, because the
 * app rewrote its big caches (the inbox's last good listing, the lane names, the inbox's seen keys and the lane effort
 * record) into window.localStorage and WebKit never folded the log back while the app ran. Every Mac that runs SIMUX
 * for days would grow the same file.
 *
 * So inside the real app (Tauri) each of the four keeps its text in a small file under `<dmuxDir>/projects/`, written
 * atomically (a temp file, then a rename) as lib/heldSends and lib/askMemory write theirs. In a plain browser (the
 * prototype, the tests) nothing changes: the same page storage, the same key.
 *
 * THE BOOT ORDER. A file read is async and these caches are read synchronously at module load. So a cache store here
 * answers a synchronous read from memory once its file has been read, and until then from the old page storage key
 * (which holds the value on the first run after this change, and nothing afterwards). `cacheReady` is the promise
 * for the file read; lib/cacheBoot waits for it before the first paint, hydrates every reader from it, and the inbox
 * read waits for it before it decides what stands in for a failed read, so a launch with the server unreachable never
 * draws an empty inbox while the cached listing is still loading.
 *
 * MIGRATION. When the file does not exist and page storage holds a value, the value is written to the file first and
 * only then is the page storage key removed. A file that could not be read is NOT a missing file: nothing is migrated
 * or removed and the page storage value stands in, as a failed read always did.
 *
 * A failed file read or write behaves like a failed page storage read or write: quietly, held in memory for this run,
 * never thrown into the UI.
 *
 * A FIFTH, SMALL ONE since 10 Nov 2026: what he has seen of each project Lead's chat (lib/projectChatNew), which waits
 * for its own file before it reads or writes anything, so lib/cacheBoot does not hydrate it. */
import { isTauri } from '@tauri-apps/api/core';

/** The slice of Storage the four caches use. */
export interface CacheStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface Slot {
  key: string;
  file: string;
  value: string | null;
  /** Written or removed by this run before the file was read: this run's word wins over the file's. */
  dirty: boolean;
  ready: boolean;
  readyPromise: Promise<void>;
  queued: boolean;
  writes: Promise<void>;
  store: CacheStore;
}

const slots = new Map<string, Slot>();

function tauriHere(): boolean {
  try { return isTauri(); } catch { return false; }
}

function pageStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

/** The file plugin and the folder helpers, imported once and shared, so four caches starting together import them once. */
let modules: Promise<[typeof import('@tauri-apps/plugin-fs'), typeof import('./persistence/projectFiles')]> | null = null;
function loadModules(): Promise<[typeof import('@tauri-apps/plugin-fs'), typeof import('./persistence/projectFiles')]> {
  if (!modules) {
    /* One after the other: the folder helpers import the file plugin themselves, and two imports of it at once can be
     * resolved twice by a bundler or a test runner. */
    modules = (async () => {
      const fs = await import('@tauri-apps/plugin-fs');
      const files = await import('./persistence/projectFiles');
      return [fs, files] as [typeof import('@tauri-apps/plugin-fs'), typeof import('./persistence/projectFiles')];
    })();
    modules.catch(() => { modules = null; });
  }
  return modules;
}

async function filePath(file: string): Promise<{ dir: string; path: string }> {
  const [, { dmuxDir }] = await loadModules();
  const dir = `${await dmuxDir()}/projects`;
  return { dir, path: `${dir}/${file}` };
}

async function writeAtomic(file: string, text: string): Promise<void> {
  const [{ rename, writeTextFile }, { ensureDir }] = await loadModules();
  const { dir, path } = await filePath(file);
  await ensureDir(dir);
  await writeTextFile(`${path}.tmp`, text);
  await rename(`${path}.tmp`, path);
}

function queueWrite(slot: Slot): void {
  if (slot.queued) return;
  slot.queued = true;
  slot.writes = slot.writes.then(async () => {
    slot.queued = false;
    const value = slot.value;
    try {
      if (value !== null) {
        await writeAtomic(slot.file, value);
      } else {
        const [{ exists, remove }] = await loadModules();
        const { path } = await filePath(slot.file);
        if (await exists(path)) await remove(path);
      }
    } catch { /* kept in memory for this run, as a refused page storage write was */ }
  });
}

async function startSlot(slot: Slot): Promise<void> {
  let fileText: string | null = null;
  let readOk = true;
  try {
    const [{ exists, readTextFile }] = await loadModules();
    const { path } = await filePath(slot.file);
    if (await exists(path)) fileText = await readTextFile(path);
  } catch {
    readOk = false;
  }
  let legacy: string | null = null;
  const page = pageStorage();
  try { legacy = page ? page.getItem(slot.key) : null; } catch { legacy = null; }
  if (slot.dirty) {
    /* This run already wrote; the file takes its word, and the old key goes. */
    slot.ready = true;
    queueWrite(slot);
    if (readOk) { try { page?.removeItem(slot.key); } catch { /* none */ } }
    return;
  }
  if (fileText !== null) {
    slot.value = fileText;
  } else if (!readOk) {
    slot.value = legacy;
  } else if (legacy !== null) {
    slot.value = legacy;
    try {
      await writeAtomic(slot.file, legacy);
      try { page?.removeItem(slot.key); } catch { /* none */ }
    } catch { /* the page storage value stands; the next launch tries again */ }
  }
  slot.ready = true;
  if (slot.dirty) queueWrite(slot);
}

function slotFor(key: string, file: string): Slot {
  const held = slots.get(key);
  if (held) return held;
  const slot: Slot = {
    key, file, value: null, dirty: false, ready: false, queued: false, writes: Promise.resolve(),
    readyPromise: Promise.resolve(),
    store: {
      getItem(k) {
        if (slot.ready || slot.dirty) return slot.value;
        const page = pageStorage();
        try { return page ? page.getItem(k) : null; } catch { return null; }
      },
      setItem(_k, v) {
        slot.value = v;
        slot.dirty = true;
        if (slot.ready) queueWrite(slot);
      },
      removeItem(k) {
        slot.value = null;
        slot.dirty = true;
        if (slot.ready) queueWrite(slot);
        else { try { pageStorage()?.removeItem(k); } catch { /* none */ } }
      },
    },
  };
  slots.set(key, slot);
  slot.readyPromise = startSlot(slot).catch(() => { slot.ready = true; });
  return slot;
}

/** The store for one cache: page storage in a browser (null when there is none), the app's own file in the app. */
export function cacheStore(key: string, file: string): CacheStore | null {
  return tauriHere() ? slotFor(key, file).store : pageStorage();
}

/** Resolves when the cache's file has been read (at once in a browser). Never rejects. */
export function cacheReady(key: string, file: string): Promise<void> {
  return tauriHere() ? slotFor(key, file).readyPromise : Promise.resolve();
}

/** In the app, has this cache's file been read? Always true in a browser. */
export function cacheLoaded(key: string, file: string): boolean {
  return tauriHere() ? slotFor(key, file).ready : true;
}

/** Tests only: forget this run's slots, as a relaunch does, keeping the files. */
export function resetCacheFilesForTest(): void {
  slots.clear();
}

/** Tests only: resolves once every pending file write has gone. */
export async function cacheFilesIdleForTest(): Promise<void> {
  for (const slot of slots.values()) { await slot.readyPromise; await slot.writes; }
}
