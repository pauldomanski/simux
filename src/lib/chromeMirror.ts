


import { invoke } from '@tauri-apps/api/core';
import { useSyncExternalStore } from 'react';
import { isBrowserWindowLabel } from './browserWindowLabel';

/** What one read found (src-tauri/src/chromemirror.rs `STATE_`). */
export type ChromeMirrorState =
  | 'read'
  | 'no_chrome'
  | 'no_profile'
  | 'locked_bookmarks'
  | 'no_history_tool'
  | 'history_failed'
  | 'refused';

const STATES: readonly ChromeMirrorState[] = [
  'read', 'no_chrome', 'no_profile', 'locked_bookmarks', 'no_history_tool', 'history_failed', 'refused',
];

/** One Chrome bookmark: its address, its title, and the Chrome folders above it joined with " / ", root first. */
export interface ChromeBookmark { address: string; title: string; folder: string }

/** One Chrome history page, in lib/browserVisited's shape (`at` in milliseconds since the epoch) with Chrome's visit count. */
export interface ChromeHistoryPage { address: string; title: string; at: number; visits: number }

/** One read, as the native half answered it and this module checked it. */
export interface ChromeMirrorRead {
  state: ChromeMirrorState;
  /** The OS error's kind for a refusal or a failure (`PermissionDenied`), never a path. */
  why: string | null;
  /** The Chrome profile folder read (`Default`, `Profile 2`), or null when none was. */
  profile: string | null;
  bookmarks: readonly ChromeBookmark[];
  history: readonly ChromeHistoryPage[];
}

/** The words the mirror adds where he reads them. The group's name is also the tag of Chrome's pages in the suggestions. */
export const CHROME_MIRROR_WORDS = {
  group: 'From Chrome',
  no_chrome: 'Chrome is not on this Mac, so there is nothing to bring in.',
  no_profile: "Chrome's profile could not be found on this Mac.",
  locked_bookmarks: 'Chrome now locks its bookmarks, so SIMUX cannot read them yet.',
  refused: "This Mac did not let SIMUX read Chrome's bookmarks.",
} as const;

/** The one plain line the group says in place of rows for a read whose bookmarks could not be read, else null. */
export function chromeMirrorLine(state: ChromeMirrorState): string | null {
  switch (state) {
    case 'no_chrome': return CHROME_MIRROR_WORDS.no_chrome;
    case 'no_profile': return CHROME_MIRROR_WORDS.no_profile;
    case 'locked_bookmarks': return CHROME_MIRROR_WORDS.locked_bookmarks;
    case 'refused': return CHROME_MIRROR_WORDS.refused;
    default: return null;
  }
}

/** How often main reads again while SIMUX runs. */
export const CHROME_MIRROR_EVERY_MS = 10 * 60 * 1000;
/** A read younger than this is not repeated when the list opens. */
export const CHROME_MIRROR_FRESH_MS = 60 * 1000;
/** The most rows kept, as the native half caps them. */
export const CHROME_BOOKMARKS_MAX = 2000;
export const CHROME_HISTORY_MAX = 1000;

let last: ChromeMirrorRead | null = null;
/** When the last good read landed, by Date.now, or null before one has. */
let lastAt: number | null = null;
let running: Promise<void> | null = null;
let armed: (() => void) | null = null;
const listeners = new Set<() => void>();

/** Which kind of window this page is: main, a browser page's own window, or neither (a chat window, or outside the app). */
type Role = 'main' | 'window' | null;

function role(): Role {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return null;
  const shell = window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: unknown } } } };
  const label = shell.__TAURI_INTERNALS__?.metadata?.currentWindow?.label;
  if (label === 'main') return 'main';
  if (typeof label === 'string' && isBrowserWindowLabel(label)) return 'window';
  return null;
}

function isWebAddress(address: string): boolean {
  return /^https?:\/\//i.test(address);
}

function hostOf(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
}

function text(raw: unknown): string | null {
  return typeof raw === 'string' ? raw : null;
}

/** A read as the native half answered it, checked, or null when it is not one. Rows of the wrong shape are left out. */
export function readChromeMirror(raw: unknown): ChromeMirrorRead | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const state = STATES.find((s) => s === r.state);
  if (state === undefined) return null;
  if (!Array.isArray(r.bookmarks) || !Array.isArray(r.history)) return null;
  const bookmarks: ChromeBookmark[] = [];
  const marked = new Set<string>();
  for (const item of r.bookmarks as unknown[]) {
    if (bookmarks.length >= CHROME_BOOKMARKS_MAX) break;
    if (typeof item !== 'object' || item === null) continue;
    const b = item as Record<string, unknown>;
    const address = text(b.address);
    const title = text(b.title);
    const folder = text(b.folder);
    if (address === null || title === null || folder === null || !isWebAddress(address) || marked.has(address)) continue;
    marked.add(address);
    bookmarks.push({ address, title: title.trim() === '' ? hostOf(address) : title, folder });
  }
  const history: ChromeHistoryPage[] = [];
  const visited = new Set<string>();
  for (const item of r.history as unknown[]) {
    if (history.length >= CHROME_HISTORY_MAX) break;
    if (typeof item !== 'object' || item === null) continue;
    const h = item as Record<string, unknown>;
    const address = text(h.address);
    const title = text(h.title);
    const at = h.at;
    const visits = h.visits;
    if (address === null || title === null || !isWebAddress(address) || visited.has(address)) continue;
    if (typeof at !== 'number' || !Number.isFinite(at) || typeof visits !== 'number' || !Number.isFinite(visits)) continue;
    visited.add(address);
    history.push({ address, title, at, visits });
  }
  return { state, why: text(r.why), profile: text(r.profile), bookmarks, history };
}

/** The last good read, or null before one has landed. */
export function chromeMirror(): ChromeMirrorRead | null {
  return last;
}

/** The last read's state, or null before one has landed. */
export function chromeMirrorState(): ChromeMirrorState | null {
  return last?.state ?? null;
}

/** Chrome's bookmarks with their folders, in Chrome's order (none before a read). */
export function chromeBookmarks(): readonly ChromeBookmark[] {
  return last?.bookmarks ?? [];
}

/** Chrome's history pages, newest first (none before a read). */
export function chromeHistory(): readonly ChromeHistoryPage[] {
  return last?.history ?? [];
}

/** The last good read as a component draws it, drawn again when a new read lands. */
export function useChromeMirror(): ChromeMirrorRead | null {
  return useSyncExternalStore(onChromeMirror, () => last, () => last);
}

/** Hear each new good read. Gives back the way to stop hearing. */
export function onChromeMirror(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Read again now. Nothing outside the app or in another kind of window; one read at a time; a failure keeps the last. */
export function refreshChromeMirror(): Promise<void> {
  if (role() === null) return Promise.resolve();
  if (running !== null) return running;
  /* The body starts after `running` is set, so even an invoke that throws at once cannot leave a settled read behind. */
  const read = Promise.resolve().then(async () => {
    try {
      const found = readChromeMirror(await invoke('chrome_mirror_read'));
      if (found === null) return;
      last = found;
      lastAt = Date.now();
      for (const listener of [...listeners]) listener();
    } catch {
      /* The last good read and its state stay. */
    } finally {
      running = null;
    }
  });
  running = read;
  return read;
}

/** The saved places list opened: read again when the last read is older than a minute, in main and in a page's window. */
export function chromeMirrorListOpened(): Promise<void> {
  if (role() === null) return Promise.resolve();
  if (lastAt !== null && Date.now() - lastAt < CHROME_MIRROR_FRESH_MS) return Promise.resolve();
  return refreshChromeMirror();
}

/** In main: read now and every CHROME_MIRROR_EVERY_MS. Anywhere else nothing. Gives back the way to stop; arming twice
 *  gives back the same stop. Main's boot calls it (src/main.tsx). */
export function armChromeMirror(): () => void {
  if (role() !== 'main') return () => undefined;
  if (armed !== null) return armed;
  void refreshChromeMirror();
  const timer = window.setInterval(() => {
    void refreshChromeMirror();
  }, CHROME_MIRROR_EVERY_MS);
  const stop = (): void => {
    window.clearInterval(timer);
    if (armed === stop) armed = null;
  };
  armed = stop;
  return stop;
}

/** Forget the read, the timer and the listeners (a test's reset; nothing in the app calls it). */
export function resetChromeMirrorForTest(): void {
  armed?.();
  armed = null;
  last = null;
  lastAt = null;
  running = null;
  for (const listener of [...listeners]) listener();
  listeners.clear();
}
