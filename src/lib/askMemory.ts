


import { isTauri } from '@tauri-apps/api/core';
import type { AskMarks, AskPicks, AskWords } from './ask';

export interface ReplyAttachment {
  id: number;
  name: string;
  state: 'uploading' | 'uploaded' | 'refused';
  path?: string;
  failure?: string;
  /** Bytes taken so far and the file's size, while it uploads. */
  sent?: number;
  total?: number;
}

export interface AskMemory {
  picks: AskPicks;
  words: AskWords;
  marks: AskMarks;
  skipped: Record<string, boolean>;
  draft: string;
  attachments?: readonly ReplyAttachment[];
}

/** The note a memory belongs to; the same three fields the reply attempt keys on. */
export interface AskMemoryKey {
  host: string;
  lane: string;
  note: string;
  /** WHICH FILING of this file name (Astra, 2026-09-08 review, finding 7): a
   *  note refiled under the same name is a different note, and a memory keyed
   *  on the name alone would replay his old words and verdicts onto it. The
   *  pane derives it from the row's body; absent means the caller has no
   *  body to derive it from and the name stands alone. */
  generation?: string;
}

/** How many notes' half written replies are held at once. Well above what one
 *  inbox draws, and small enough that the map is never the thing that grows. */
export const ASK_MEMORY_CAP = 64;

export interface AskMemoryStorage {
  load(): Promise<string | null>;
  save(text: string): Promise<void>;
}

const KEY = 'dmux.ask-memory';
const FILE = 'ask-memory.json';

function tauriHere(): boolean {
  try { return isTauri(); } catch { return false; }
}

/** The same app directory and atomic replacement as heldSends. */
export const askMemoryStorage: AskMemoryStorage = {
  async load() {
    if (!tauriHere()) return typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
    const { exists, readTextFile } = await import('@tauri-apps/plugin-fs');
    const { dmuxDir } = await import('./persistence/projectFiles');
    const path = `${await dmuxDir()}/projects/${FILE}`;
    return await exists(path) ? readTextFile(path) : null;
  },
  async save(text) {
    if (!tauriHere()) {
      if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, text);
      return;
    }
    const { rename, writeTextFile } = await import('@tauri-apps/plugin-fs');
    const { dmuxDir, ensureDir } = await import('./persistence/projectFiles');
    const dir = `${await dmuxDir()}/projects`;
    await ensureDir(dir);
    const path = `${dir}/${FILE}`;
    await writeTextFile(`${path}.tmp`, text);
    await rename(`${path}.tmp`, path);
  },
};

type Entry = [key: string, memory: AskMemory, touchedAt: number];
const held = new Map<string, { memory: AskMemory; touchedAt: number }>();
const listeners = new Set<() => void>();
let storage = askMemoryStorage;
let loaded: Promise<void> | null = null;
let loadingDone = false;
const changedBeforeLoad = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let writes = Promise.resolve();

function hasAnswers(memory: AskMemory): boolean {
  return Object.values(memory.picks).some((picks) => picks.length > 0)
    || Object.values(memory.words).some((words) => words.trim() !== '')
    || Object.values(memory.marks).some((marks) => Object.values(marks).some((mark) =>
      mark.verdict !== null || mark.note.trim() !== ''));
}

/** Explicit fields keep attachments out of both restored and written memories. */
function savedMemory({ picks, words, marks, skipped, draft }: AskMemory): AskMemory {
  return { picks, words, marks, skipped, draft };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validMemory(value: unknown): value is AskMemory {
  return record(value) && typeof value.draft === 'string'
    && record(value.picks) && Object.values(value.picks).every((picks) =>
      Array.isArray(picks) && picks.every((pick) => typeof pick === 'string'))
    && record(value.words) && Object.values(value.words).every((words) => typeof words === 'string')
    && record(value.skipped) && Object.values(value.skipped).every((skip) => typeof skip === 'boolean')
    && record(value.marks) && Object.values(value.marks).every((marks) => record(marks)
      && Object.values(marks).every((mark) => record(mark) && typeof mark.note === 'string'
        && (mark.verdict === null || mark.verdict === 'Pass' || mark.verdict === 'Fail')));
}

function parse(text: string | null): Entry[] {
  if (!text) return [];
  try {
    const file: unknown = JSON.parse(text);
    if (!record(file) || file.v !== 1 || !Array.isArray(file.entries)) return [];
    return file.entries.filter((row): row is Entry => Array.isArray(row) && row.length === 3
      && typeof row[0] === 'string' && validMemory(row[1]) && hasAnswers(row[1])
      && typeof row[2] === 'number' && Number.isFinite(row[2]));
  } catch { return []; }
}

function trim(): void {
  while (held.size > ASK_MEMORY_CAP) {
    const oldest = held.keys().next().value;
    if (oldest === undefined) break;
    held.delete(oldest);
    if (!loadingDone) changedBeforeLoad.add(oldest);
  }
}

/** Boot reads once, without replacing edits or reviving a reply forgotten during the read. */
export function loadAskMemory(): Promise<void> {
  if (loaded === null) {
    loaded = (async () => {
      let entries: Entry[] = [];
      try { entries = parse(await storage.load()); } catch { /* start empty */ }
      entries.sort((a, b) => a[2] - b[2]);
      const live = [...held];
      held.clear();
      for (const [key, memory, touchedAt] of entries) {
        if (!changedBeforeLoad.has(key)) held.set(key, { memory: savedMemory(memory), touchedAt });
      }
      /* This run's edits follow the restored entries, even if the clock moved backwards. */
      for (const [key, entry] of live) held.set(key, entry);
      loadingDone = true;
      changedBeforeLoad.clear();
      trim();
      listeners.forEach((listener) => listener());
    })();
  }
  return loaded;
}

function saveSoon(): void {
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    writes = writes.then(async () => {
      await loadAskMemory();
      const entries: Entry[] = [...held].filter(([, entry]) => hasAnswers(entry.memory))
        .map(([key, entry]) => [key, savedMemory(entry.memory), entry.touchedAt]);
      try { await storage.save(JSON.stringify({ v: 1, entries })); } catch { /* kept in memory */ }
    });
  }, 500);
}

/** Uploads can finish while a note is folded or open in another inbox view. */
export function subscribeAskMemory(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** A NUL between the parts, which no host, lane or file name can carry. */
function keyOf(target: AskMemoryKey): string {
  return `${target.host}\u0000${target.lane}\u0000${target.note}\u0000${target.generation ?? ''}`;
}

/** What the card last held for this note, or null when nothing was ever held. */
export function recallAsk(target: AskMemoryKey): AskMemory | null {
  return held.get(keyOf(target))?.memory ?? null;
}

/** Hold part or all of a card's state for this note. A field not named keeps
 *  what it had; a note never held starts from the empty memory. */
export function rememberAsk(target: AskMemoryKey, change: Partial<AskMemory>): void {
  const key = keyOf(target);
  const was = held.get(key)?.memory ?? { picks: {}, words: {}, marks: {}, skipped: {}, draft: '' };
  /* Re-insert so the map's order is last touched first dropped. */
  held.delete(key);
  held.set(key, { memory: { ...was, ...change }, touchedAt: Date.now() });
  if (!loadingDone) changedBeforeLoad.add(key);
  trim();
  saveSoon();
  listeners.forEach((listener) => listener());
}

/** The reply went out, or the card was reset: nothing to remember any more. */
export function forgetAsk(target: AskMemoryKey): void {
  const key = keyOf(target);
  keepDraft(target, '');
  held.delete(key);
  if (!loadingDone) changedBeforeLoad.add(key);
  saveSoon();
  listeners.forEach((listener) => listener());
}



const keptDrafts = new Map<string, string>();
const draftKey = (target: AskMemoryKey): string => `${target.host}\u0000${target.lane}\u0000${target.note}`;
export function keptDraft(target: AskMemoryKey): string {
  return keptDrafts.get(draftKey(target)) ?? '';
}
export function keepDraft(target: AskMemoryKey, text: string): void {
  if (text === '') keptDrafts.delete(draftKey(target));
  else keptDrafts.set(draftKey(target), text);
}

/** A short stable digest of a note's body, the generation the pane passes.
 *  FNV-1a over the text, eight hex digits: not a security hash, a change
 *  detector, and the same text always yields the same word. */
export function askGeneration(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Tests only, the same courtesy lib/veil and lib/byteSilence extend. */
export function resetAskMemoryForTest(using: AskMemoryStorage = { load: async () => null, save: async () => undefined }): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  held.clear();
  keptDrafts.clear();
  changedBeforeLoad.clear();
  loaded = null;
  loadingDone = false;
  storage = using;
  writes = Promise.resolve();
}

/** Tests only: wait for writes whose debounce has elapsed. */
export async function askMemoryFileForTest(): Promise<string | null> {
  await writes;
  return storage.load();
}
