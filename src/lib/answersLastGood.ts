


import type { AnswerRowRead } from './answers';
import { cacheLoaded, cacheReady, cacheStore, type CacheStore } from './cacheFiles';
import { macZone, macZoneWord } from './macClock';

/** The one storage key. The version is in the name so a later shape never reads this one. */
export const LAST_GOOD_KEY = 'dmux.inbox.lastGood.v1';

/** The most characters the whole stored value may hold. About 2 MB in UTF-16,
 *  well inside the webview's 5 MB for the whole origin, and nearly three times
 *  the measured listing. */
export const LAST_GOOD_MAX_CHARS = 1_000_000;

/** The most hosts kept. The estate and a few client boxes; a host past this is
 *  simply not kept. */
export const LAST_GOOD_MAX_HOSTS = 8;

/** One host's last good listing and when it was read, in epoch milliseconds. */
export interface LastGoodListing {
  at: number;
  rows: AnswerRowRead[];
}

interface Stored {
  v: 1;
  hosts: Record<string, LastGoodListing>;
}

/** In the app the listing lives in this file under the app's own folder (lib/cacheFiles), never in page storage. */
const LAST_GOOD_FILE = 'inbox-last-good.json';

function storage(): CacheStore | null {
  try {
    return cacheStore(LAST_GOOD_KEY, LAST_GOOD_FILE);
  } catch {
    return null;
  }
}

/** Resolves when the stored listing can be read: at once in a browser, after the file is read in the app. */
export function lastGoodReady(): Promise<void> {
  return cacheReady(LAST_GOOD_KEY, LAST_GOOD_FILE);
}

const OPTIONAL_FIELDS = ['host', 'category', 'supersedes', 'body', 'reply', 'frontMatter'] as const;


const KNOWN_FIELDS = new Set<string>(['lane', 'file', 'asked', 'question', 'phoneMark', ...OPTIONAL_FIELDS]);

/** The phone's word as the wire reads it (lib/answers): a mark of cleared or uncleared and a digest. */
function storedPhoneMark(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const mark = value as Record<string, unknown>;
  return (mark.mark === 'cleared' || mark.mark === 'uncleared')
    && typeof mark.digest === 'string' && mark.digest.trim() !== ''
    && Object.keys(mark).every((key) => key === 'mark' || key === 'digest');
}

/** One stored row, or null. The four fields the wire requires, every other
 *  field a string when present (the phone's word its own small shape), nothing unknown, and the host it was read from. */
function storedRow(value: unknown, host: string): AnswerRowRead | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  for (const key of Object.keys(row)) if (!KNOWN_FIELDS.has(key)) return null;
  for (const key of ['lane', 'file', 'asked', 'question']) {
    if (typeof row[key] !== 'string' || (row[key] as string).trim() === '') return null;
  }
  for (const key of OPTIONAL_FIELDS) {
    if (key in row && typeof row[key] !== 'string') return null;
  }
  if ('phoneMark' in row && !storedPhoneMark(row.phoneMark)) return null;
  /* THE HOST IS THE ENTRY'S OWN. A named host stamps every row it read, and the
   * estate stamps none, so a row that says anything else was not read here. */
  const stamped = typeof row.host === 'string' ? row.host : '';
  if (stamped !== host) return null;
  return row as unknown as AnswerRowRead;
}

function storedListing(value: unknown, host: string): LastGoodListing | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entry = value as { at?: unknown; rows?: unknown };
  if (typeof entry.at !== 'number' || !Number.isFinite(entry.at) || entry.at <= 0) return null;
  if (!Array.isArray(entry.rows) || entry.rows.length === 0) return null;
  const rows: AnswerRowRead[] = [];
  for (const item of entry.rows) {
    const row = storedRow(item, host);
    if (!row) return null;
    rows.push(row);
  }
  return { at: entry.at, rows };
}

function readStored(store: CacheStore): Record<string, LastGoodListing> {
  let raw: string | null;
  try {
    raw = store.getItem(LAST_GOOD_KEY);
  } catch {
    return {};
  }
  if (raw === null || raw.length > LAST_GOOD_MAX_CHARS) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  const stored = parsed as Partial<Stored> | null;
  if (!stored || typeof stored !== 'object' || stored.v !== 1) return {};
  if (!stored.hosts || typeof stored.hosts !== 'object' || Array.isArray(stored.hosts)) return {};
  const out: Record<string, LastGoodListing> = {};
  for (const [host, value] of Object.entries(stored.hosts).slice(0, LAST_GOOD_MAX_HOSTS)) {
    if (host.length > 512) continue;
    const listing = storedListing(value, host);
    if (listing) out[host] = listing;
  }
  return out;
}

/** Every host's stored listing that reads cleanly. Nothing stored, a corrupt
 *  value, or no storage at all is an empty map, never a throw. */
export function loadLastGood(): Map<string, LastGoodListing> {
  const store = storage();
  return new Map(store ? Object.entries(readStored(store)) : []);
}

/* WHAT THIS RUN LAST WROTE, KEPT IN MEMORY. The value in storage is parsed again only when it is not the text this run
 * wrote (another window, a test, a cleared store); otherwise the held map stands. A read that found the same rows as
 * the last write for its host writes nothing at all. */
let writtenText: string | null = null;
let writtenHosts: Record<string, LastGoodListing> = {};
const signatures = new Map<string, { rows: AnswerRowRead[]; at: number }>();
/** An unchanged listing is rewritten once in this long, so the stored read time does not go stale. */
const LAST_GOOD_REFRESH_MS = 10 * 60 * 1000;

function currentHosts(store: CacheStore): Record<string, LastGoodListing> {
  let raw: string | null = null;
  try { raw = store.getItem(LAST_GOOD_KEY); } catch { /* fall through to a parse */ }
  if (raw !== null && raw === writtenText) return { ...writtenHosts };
  signatures.clear();
  return readStored(store);
}

function writeStored(store: CacheStore, hosts: Record<string, LastGoodListing>): boolean {
  const text = JSON.stringify({ v: 1, hosts } satisfies Stored);
  if (text.length > LAST_GOOD_MAX_CHARS) return false;
  try {
    if (Object.keys(hosts).length === 0) {
      store.removeItem(LAST_GOOD_KEY);
      writtenText = null;
      writtenHosts = {};
    } else {
      store.setItem(LAST_GOOD_KEY, text);
      writtenText = text;
      writtenHosts = hosts;
    }
    return true;
  } catch {
    return false;
  }
}

/** Without the bodies and replies, which are what make a listing large. A row
 *  with no body keeps the on demand read it always had. A large note's front
 *  matter is kept: it is bounded by the core, and it is what keeps a restored
 *  large eval reading as an eval rather than an update. */
function withoutBodies(rows: readonly AnswerRowRead[]): AnswerRowRead[] {
  return rows.map(({ body: _body, reply: _reply, ...row }) => row);
}

/** Field by field, no text built: the same rows, in the same order. */
function sameRows(a: readonly AnswerRowRead[], b: readonly AnswerRowRead[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] as unknown as Record<string, unknown>;
    const y = b[i] as unknown as Record<string, unknown>;
    if (x === y) continue;
    const keys = Object.keys(x);
    if (keys.length !== Object.keys(y).length) return false;
    for (const k of keys) {
      if (x[k] === y[k]) continue;
      /* The phone's word is a small object, read fresh each time: the same mark and digest are the same word. */
      if (k === 'phoneMark') {
        const p = x[k] as { mark?: unknown; digest?: unknown } | undefined;
        const q = y[k] as { mark?: unknown; digest?: unknown } | undefined;
        if (p && q && p.mark === q.mark && p.digest === q.digest) continue;
      }
      return false;
    }
  }
  return true;
}

/** Keep this host's good listing, read at `at`. A listing that will not fit is
 *  kept without its bodies, and one that still will not fit is not kept, so the
 *  older one it would have replaced is taken off rather than left to stand in
 *  for a newer truth. A read that found the rows it last wrote writes nothing (the stored time is refreshed once in
 *  ten minutes), so the 880 K characters are not parsed and rewritten every minute. Never throws. */
export function saveLastGood(host: string, rows: readonly AnswerRowRead[], at: number): void {
  const store = storage();
  if (!store || !cacheLoaded(LAST_GOOD_KEY, LAST_GOOD_FILE)) return;
  const hosts = currentHosts(store);
  const held = signatures.get(host);
  if (rows.length > 0 && held && host in hosts && sameRows(held.rows, rows) && at >= held.at && at - held.at < LAST_GOOD_REFRESH_MS) {
    return;
  }
  delete hosts[host];
  signatures.delete(host);
  if (rows.length === 0 || Object.keys(hosts).length >= LAST_GOOD_MAX_HOSTS) {
    writeStored(store, hosts);
    return;
  }
  const whole = rows.map((r) => ({ ...r }));
  if (writeStored(store, { ...hosts, [host]: { at, rows: whole } })) {
    signatures.set(host, { rows: whole, at });
    return;
  }
  if (writeStored(store, { ...hosts, [host]: { at, rows: withoutBodies(rows) } })) return;
  writeStored(store, hosts);
}

/** Forget this host's listing: a genuine read said nothing is filed there. */
export function forgetLastGood(host: string): void {
  const store = storage();
  if (!store || !cacheLoaded(LAST_GOOD_KEY, LAST_GOOD_FILE)) return;
  const hosts = currentHosts(store);
  signatures.delete(host);
  if (!(host in hosts)) {
    /* A value this app cannot read is still taken off when it is the only thing there. */
    try {
      if (store.getItem(LAST_GOOD_KEY) !== null && Object.keys(hosts).length === 0) {
        store.removeItem(LAST_GOOD_KEY);
      }
    } catch { /* storage refused; nothing to forget */ }
    return;
  }
  delete hosts[host];
  writeStored(store, hosts);
}

/** Test seam: take the stored value off. */
export function clearLastGoodStorageForTest(): void {
  writtenText = null;
  writtenHosts = {};
  signatures.clear();
  try { storage()?.removeItem(LAST_GOOD_KEY); } catch { /* none */ }
}



export function lastReadLine(at: number): string {
  return `Last read ${sastClock(at)} (${macZoneWord(at)})`;
}

function sastClock(at: number): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: macZone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(at));
    const hour = parts.find((p) => p.type === 'hour')?.value;
    const minute = parts.find((p) => p.type === 'minute')?.value;
    if (hour && minute) return `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
  } catch { /* no zone data here; the fixed offset below is the same clock */ }
  const shifted = new Date(at + 2 * 60 * 60 * 1000);
  return `${String(shifted.getUTCHours()).padStart(2, '0')}:${String(shifted.getUTCMinutes()).padStart(2, '0')}`;
}
