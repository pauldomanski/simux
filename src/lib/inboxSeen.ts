


import { cacheLoaded, cacheReady, cacheStore, type CacheStore } from './cacheFiles';

export const INBOX_SEEN_KEY = 'dmux.inbox.seen.v1';

/** How many keys the memory keeps. Many days of notes and requests. */
export const INBOX_SEEN_MAX = 4_000;

 
export type InboxSeen = Readonly<Record<string, true>>;

const ASK_PREFIX = 'ask:';

/** A request's key, kept apart from note ids so the two can never collide. */
export function askSeenKey(id: string): string {
  return `${ASK_PREFIX}${id}`;
}

/** Is this a request's key ({@link askSeenKey}) rather than a note's filing id? */
export function isAskSeenKey(key: string): boolean {
  return key.startsWith(ASK_PREFIX);
}

/** Has he had this one in front of him? Prototype safe. */
export function wasSeen(seen: InboxSeen, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(seen, key) && seen[key] === true;
}

/** Is anything behind this dot new since he last looked? */
export function anyUnseen(seen: InboxSeen, keys: readonly string[]): boolean {
  return keys.some((key) => !wasSeen(seen, key));
}

/** Add these keys. THE SAME OBJECT when nothing is new, so a store write that
 *  adds nothing re-renders nothing and an effect that calls it cannot loop. */
export function seeKeys(seen: InboxSeen, keys: readonly string[]): InboxSeen {
  const fresh = keys.filter((key) => !wasSeen(seen, key));
  if (fresh.length === 0) return seen;
  const next: Record<string, true> = { ...seen };
  for (const key of fresh) next[key] = true;
  const all = Object.keys(next);
  if (all.length <= INBOX_SEEN_MAX) return next;
  const kept: Record<string, true> = {};
  for (const key of all.slice(all.length - INBOX_SEEN_MAX)) kept[key] = true;
  return kept;
}



export function forgetKeys(seen: InboxSeen, keys: readonly string[]): InboxSeen {
  const gone = keys.filter((key) => wasSeen(seen, key));
  if (gone.length === 0) return seen;
  const next: Record<string, true> = { ...seen };
  for (const key of gone) delete next[key];
  return next;
}

/** In the app the memory lives in this file under the app's own folder (lib/cacheFiles), never in page storage. */
const INBOX_SEEN_FILE = 'inbox-seen.json';

function storage(): CacheStore | null {
  try {
    return cacheStore(INBOX_SEEN_KEY, INBOX_SEEN_FILE);
  } catch {
    return null;
  }
}

/** Resolves when the memory can be read: at once in a browser, after the file is read in the app. */
export function inboxSeenReady(): Promise<void> {
  return cacheReady(INBOX_SEEN_KEY, INBOX_SEEN_FILE);
}

/** The memory as this window last kept it, or empty. A damaged entry reads as
 *  empty, which errs toward a dot he can dismiss, never a note he never sees. */
export function loadInboxSeen(): InboxSeen {
  const store = storage();
  if (!store) return {};
  try {
    const raw = store.getItem(INBOX_SEEN_KEY);
    if (raw === null) return {};
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return {};
    const out: Record<string, true> = {};
    for (const key of list) if (typeof key === 'string') out[key] = true;
    return out;
  } catch {
    return {};
  }
}

let lastSeenText: string | null = null;

/** Keep the memory for the next launch. A full or refused storage loses only
 *  the memory, never the dot's honesty for this session. */
export function saveInboxSeen(seen: InboxSeen): void {
  const store = storage();
  /* In the app, before its file is read, a write would put a partial memory over the whole one; lib/cacheBoot merges
   * the file into the store's memory as soon as it is read, and the next change saves the whole. */
  if (!store || !cacheLoaded(INBOX_SEEN_KEY, INBOX_SEEN_FILE)) return;
  try {
    const text = JSON.stringify(Object.keys(seen));
    /* Unchanged since the last write (or the last read of the store): nothing to hand to storage. */
    if (text === lastSeenText && store.getItem(INBOX_SEEN_KEY) === text) return;
    store.setItem(INBOX_SEEN_KEY, text);
    lastSeenText = text;
  } catch {
    /* The session's memory still holds. */
  }
}
