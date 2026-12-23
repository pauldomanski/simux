import { invoke } from '@tauri-apps/api/core';
import { mediaKind } from './searchMedia';
import type { SearchMedia, SearchRow } from './answersSearch';




/** The chips over the results, in the order he reads them. */
export type SearchCategory = 'all' | 'evals' | 'pages' | 'pictures' | 'films' | 'documents' | 'sounds';
export const SEARCH_CATEGORIES: readonly { key: SearchCategory; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'evals', label: 'Evals' },
  { key: 'pages', label: 'Pages' },
  { key: 'pictures', label: 'Pictures' },
  { key: 'films', label: 'Films' },
  { key: 'documents', label: 'Documents' },
  { key: 'sounds', label: 'Sounds' },
];

const PAGE_FILE = /\.html?$/i;
const SOUND_FILE = /\.(mp3|wav|m4a|ogg|aac|flac)$/i;
const DOCUMENT_FILE = /\.(pdf|docx?|xlsx?|pptx?|csv|md|txt|rtf|pages|numbers|key)$/i;

function bareName(path: string): string {
  return path.split(/[?#]/)[0]!.split('/').filter(Boolean).pop() ?? '';
}

/** What a note is, from what its own grammar says (an eval question, a page it
 *  delivers) and from the kinds of file it carries. */
export function noteCategories(kinds: readonly string[], media: readonly SearchMedia[]): Set<SearchCategory> {
  const out = new Set<SearchCategory>();
  if (kinds.includes('eval')) out.add('evals');
  if (kinds.includes('page')) out.add('pages');
  for (const item of media) {
    const name = bareName(item.path);
    const kind = mediaKind(name);
    if (kind === 'picture') out.add('pictures');
    else if (kind === 'video') out.add('films');
    else if (PAGE_FILE.test(name)) out.add('pages');
    else if (SOUND_FILE.test(name)) out.add('sounds');
    else if (DOCUMENT_FILE.test(name)) out.add('documents');
  }
  return out;
}

/** A query folded the way the host folds a note's words (answers_search.py
 *  fold): compatibility decomposed, case folded, accents dropped. */
export function foldWords(text: string): string {
  return text.normalize('NFKD').toLowerCase().replace(/\p{M}+/gu, '').replace(/ß/g, 'ss');
}

/** One row as answers_search_index sends it. */
export interface IndexWireRow {
  lane: string;
  file: string;
  question: string;
  asked: string;
  timestamp: number;
  media: SearchMedia[];
  words: string;
  kinds: string[];
  changed: number;
}

export interface IndexEntry extends SearchRow {
  words: string;
  categories: ReadonlySet<SearchCategory>;
  changed: number;
  /** host/lane, the key the lane filter selects by. */
  laneKey: string;
}

export interface SearchQuery {
  text: string;
  category: SearchCategory;
  /** host/lane keys; empty means every lane. */
  lanes: ReadonlySet<string>;
  limit: number;
}

export interface IndexAnswer {
  rows: IndexEntry[];
  /** More matched than the limit, so only the newest are shown. */
  capped: boolean;
}

export function laneKey(host: string, lane: string): string {
  return `${host}/${lane}`;
}

function validWireRow(value: unknown): value is IndexWireRow {
  const row = value as IndexWireRow | null;
  return !!row && typeof row === 'object'
    && ['lane', 'file', 'question', 'asked', 'words'].every(key => typeof row[key as keyof IndexWireRow] === 'string')
    && Number.isFinite(row.timestamp) && Number.isFinite(row.changed)
    && Array.isArray(row.kinds) && row.kinds.every(kind => typeof kind === 'string')
    && Array.isArray(row.media) && row.media.every(item => !!item && typeof item.path === 'string'
      && (item.host === null || typeof item.host === 'string'));
}

function newestFirst(a: IndexEntry, b: IndexEntry): number {
  return b.timestamp - a.timestamp || (a.lane < b.lane ? -1 : a.lane > b.lane ? 1 : 0)
    || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || (a.host < b.host ? -1 : a.host > b.host ? 1 : 0);
}

/** The index itself: every note of every machine, held newest first. */
export class SearchIndex {
  private readonly hosts = new Map<string, Map<string, IndexEntry>>();
  private ordered: IndexEntry[] | null = null;

  /** Takes one machine's reading. A whole reading replaces what was held for
   *  that machine (so a note gone from it goes here too); a reading of the
   *  changes since a time adds and replaces only those notes. */
  apply(host: string, rows: readonly unknown[], whole: boolean): void {
    const held = whole ? new Map<string, IndexEntry>() : (this.hosts.get(host) ?? new Map<string, IndexEntry>());
    for (const row of rows) {
      if (!validWireRow(row)) continue;
      held.set(`${row.lane}/${row.file}`, {
        host, lane: row.lane, file: row.file, question: row.question, asked: row.asked,
        timestamp: row.timestamp, media: row.media, words: row.words, changed: row.changed,
        categories: noteCategories(row.kinds, row.media), laneKey: laneKey(host, row.lane),
      });
    }
    this.hosts.set(host, held);
    this.ordered = null;
  }

  /** Forgets a machine that is no longer among his machines. */
  drop(host: string): void {
    if (this.hosts.delete(host)) this.ordered = null;
  }

  count(host: string): number {
    return this.hosts.get(host)?.size ?? 0;
  }

  /** The newest change seen on a machine, its own clock. */
  newest(host: string): number {
    let newest = 0;
    for (const entry of this.hosts.get(host)?.values() ?? []) newest = Math.max(newest, entry.changed);
    return newest;
  }

  private all(): IndexEntry[] {
    if (!this.ordered) this.ordered = [...this.hosts.values()].flatMap(held => [...held.values()]).sort(newestFirst);
    return this.ordered;
  }

  /** Every lane with a note, as host/lane keys. */
  lanes(): { host: string; lane: string; key: string }[] {
    const seen = new Map<string, { host: string; lane: string; key: string }>();
    for (const entry of this.all()) {
      if (!seen.has(entry.laneKey)) seen.set(entry.laneKey, { host: entry.host, lane: entry.lane, key: entry.laneKey });
    }
    return [...seen.values()];
  }

  /** The newest notes that carry every word of the query, in the chosen
   *  category and lanes. A word is found inside a longer one ("marlow" finds
   *  "globex"), exactly as the archive search found it. */
  query({ text, category, lanes, limit }: SearchQuery): IndexAnswer {
    const terms = foldWords(text).split(/\s+/).filter(Boolean);
    const rows: IndexEntry[] = [];
    for (const entry of this.all()) {
      if (lanes.size > 0 && !lanes.has(entry.laneKey)) continue;
      if (category !== 'all' && !entry.categories.has(category)) continue;
      if (!terms.every(term => entry.words.includes(term))) continue;
      if (rows.length === limit) return { rows, capped: true };
      rows.push(entry);
    }
    return { rows, capped: false };
  }
}

/* THE APP'S ONE INDEX, and how each machine's reading of it stands. */

export type IndexState = 'reading' | 'ready' | 'failed';
const index = new SearchIndex();
const states = new Map<string, IndexState>();
const running = new Map<string, Promise<void>>();
const again = new Set<string>();
const whole = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
  version += 1;
  listeners.forEach(listener => listener());
}

export function searchIndex(): SearchIndex {
  return index;
}

/** Bumps each time the index or a machine's state changes, for
 *  useSyncExternalStore. */
export function searchIndexVersion(): number {
  return version;
}

export function subscribeSearchIndex(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function searchIndexState(host: string): IndexState {
  return states.get(host) ?? 'reading';
}

async function readHost(host: string): Promise<void> {
  const ready = states.get(host) === 'ready';
  const since = ready && !whole.has(host) ? index.newest(host) : 0;
  whole.delete(host);
  if (!ready && states.get(host) !== 'reading') { states.set(host, 'reading'); changed(); }
  try {
    const result = await invoke<{ kind?: string; rows?: unknown[]; total?: number }>('answers_search_index', { host, since });
    if (result?.kind !== 'read' || !Array.isArray(result.rows) || !Number.isFinite(result.total)) throw new Error();
    index.apply(host, result.rows, since === 0);
    states.set(host, 'ready');
    changed();
    /* A NOTE ADDED WITH AN OLD TIME, or one removed, does not show as a change
     * since a time; the count does, so the next reading is a whole one. */
    if (since > 0 && index.count(host) !== result.total) {
      whole.add(host);
      again.add(host);
    }
  } catch {
    /* A machine already read keeps its notes and stays searchable; only one
     * never read says it cannot be searched. */
    if (!ready) { states.set(host, 'failed'); changed(); }
  }
}

/** Reads each machine's changes into the index, or the whole archive the
 *  first time. One reading per machine at a time: a call while one runs asks
 *  for one more after it. */
export function refreshSearchIndex(hosts: readonly string[]): Promise<void> {
  for (const host of [...index.lanes().map(lane => lane.host), ...states.keys()]) {
    if (!hosts.includes(host)) { index.drop(host); states.delete(host); }
  }
  return Promise.all(hosts.map(host => {
    const now = running.get(host);
    if (now) { again.add(host); return now; }
    const run = (async () => {
      do {
        again.delete(host);
        await readHost(host);
      } while (again.has(host));
      running.delete(host);
    })();
    running.set(host, run);
    return run;
  })).then(() => undefined);
}

/** For tests: an empty index and no machine read. */
export function resetSearchIndexForTests(): void {
  for (const lane of index.lanes()) index.drop(lane.host);
  states.clear(); running.clear(); again.clear(); whole.clear();
  changed();
}
