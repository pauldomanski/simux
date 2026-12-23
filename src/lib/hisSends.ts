

import { exists, readTextFile, rename, writeTextFile } from '@tauri-apps/plugin-fs';
import { dmuxDir, ensureDir } from './persistence/projectFiles';
import { isTauri } from './pty';

/** One message SIMUX typed for him: where, the words it typed, and when (this device's clock). */
export interface HisSend {
  host: string;
  lane: string;
  text: string;
  at: number;
  /** EVIDENCE OF AN EVAL SEND (2026-11-06), absent on every other send and on rows from before it: the items carrying a
   *  verdict, the items under review, and the surface that sent it. Counts and one short word only. */
  judged?: number;
  total?: number;
  surface?: EvalSurface;
}

/** The four surfaces that send an eval's verdicts. */
export type EvalSurface = 'eval' | 'film' | 'table' | 'writing';

interface HisSendsFile {
  v: 1;
  /** When this device began its record; rows before it keep the old rule. */
  startedAt: number;
  sends: HisSend[];
}

export interface HisSendsStorage {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}

/** How many sends are kept, newest first. */
export const HIS_SENDS_KEPT = 600;
/** How old a kept send may be. */
export const HIS_SENDS_DAYS = 30;
/** How long after his send the lane's row of it may come: a busy lane takes a queued message in hours later. */
export const HIS_SEND_WINDOW_MS = 24 * 60 * 60 * 1000;
/** How far before his send the lane's row may be stamped: the row carries the lane host's clock, the send this Mac's. */
export const HIS_SEND_SLACK_MS = 5 * 60 * 1000;

const KEY = 'dmux.his-sends';
const FILE = 'his-sends.json';

export const hisSendsStorage: HisSendsStorage = {
  async read() {
    if (!isTauri()) {
      try { return globalThis.localStorage?.getItem(KEY) ?? null; } catch { return null; }
    }
    const path = `${await dmuxDir()}/projects/${FILE}`;
    return await exists(path) ? readTextFile(path) : null;
  },
  async write(text) {
    if (!isTauri()) {
      try { globalThis.localStorage?.setItem(KEY, text); } catch { /* A harness with storage denied keeps memory only. */ }
      return;
    }
    const dir = `${await dmuxDir()}/projects`;
    await ensureDir(dir);
    const path = `${dir}/${FILE}`;
    await writeTextFile(`${path}.tmp`, text);
    await rename(`${path}.tmp`, path);
  },
};

let record: HisSendsFile | null = null;
/** Sends recorded before the file was read: merged in once it is. */
let early: HisSend[] = [];
let storage: HisSendsStorage = hisSendsStorage;
let writing: Promise<void> = Promise.resolve();
let version = 0;
const subs = new Set<() => void>();

function told(): void {
  version += 1;
  for (const cb of subs) {
    try { cb(); } catch { /* One listener that throws never costs the others. */ }
  }
}

function isSend(value: unknown): value is HisSend {
  if (typeof value !== 'object' || value === null) return false;
  const s = value as Record<string, unknown>;
  return typeof s.host === 'string' && typeof s.lane === 'string' && typeof s.text === 'string'
    && typeof s.at === 'number' && Number.isFinite(s.at);
}

/** The file's record, or null when it holds nothing this version can read. */
function parse(raw: string | null): HisSendsFile | null {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (value.v !== 1 || typeof value.startedAt !== 'number' || !Number.isFinite(value.startedAt)
      || !Array.isArray(value.sends)) return null;
    return { v: 1, startedAt: value.startedAt, sends: value.sends.filter(isSend) };
  } catch {
    return null;
  }
}

function sameSend(a: HisSend, b: HisSend): boolean {
  return a.at === b.at && a.text === b.text && a.lane === b.lane && a.host === b.host;
}

/** Both lists as one, each send once, oldest first, trimmed to what is kept. */
function merged(a: readonly HisSend[], b: readonly HisSend[], now: number): HisSend[] {
  const all = [...a];
  for (const s of b) if (!all.some((t) => sameSend(s, t))) all.push(s);
  const floor = now - HIS_SENDS_DAYS * 24 * 60 * 60 * 1000;
  return all.filter((s) => s.at >= floor).sort((x, y) => x.at - y.at).slice(-HIS_SENDS_KEPT);
}

/** Read the file and merge, then write the whole record back. Chained, so two saves never cross. */
function save(): Promise<void> {
  writing = writing.then(async () => {
    if (record === null) return;
    try {
      const disk = parse(await storage.read());
      if (disk !== null) {
        record = {
          v: 1, startedAt: Math.min(disk.startedAt, record.startedAt), sends: merged(disk.sends, record.sends, Date.now()),
        };
      }
      await storage.write(JSON.stringify(record));
    } catch {
      /* A save that fails keeps the record in memory for this run; the next send saves it again. */
    }
  });
  return writing;
}

/**
 * READ THE RECORD AT LAUNCH. A device with no record yet (or one this version cannot read) starts one now, and its
 * start time is written at once, so a restart keeps it. Sends recorded before the read are kept.
 */
export async function loadHisSends(from: HisSendsStorage = hisSendsStorage, now: number = Date.now()): Promise<void> {
  storage = from;
  let disk: HisSendsFile | null = null;
  try { disk = parse(await from.read()); } catch { disk = null; }
  const start = disk?.startedAt ?? Math.min(now, ...early.map((s) => s.at));
  record = { v: 1, startedAt: start, sends: merged(disk?.sends ?? [], early, now) };
  early = [];
  told();
  await save();
}

/** Evidence an eval surface noted at its Send, waiting for the send's own row (a queued reply types it later). */
interface EvalEvidence { host: string; lane: string; text: string; judged: number; total: number; surface: EvalSurface; at: number }
let evidence: EvalEvidence[] = [];

/** NOTE THE EVIDENCE OF AN EVAL SEND beside the send itself. The row is written where the words are typed, framed, so
 *  the evidence waits here and joins the row whose words carry these. Never throws. */
export function noteEvalSend(
  host: string, lane: string, text: string, tally: { judged: number; total: number }, surface: EvalSurface,
  at: number = Date.now(),
): void {
  try {
    if (text.trim() === '') return;
    evidence = [...evidence.filter((e) => at - e.at < HIS_SEND_WINDOW_MS), { host, lane, text, ...tally, surface, at }].slice(-20);
  } catch {
    /* Evidence must never cost the send. */
  }
}

function takeEvidence(host: string, lane: string, text: string, at: number): Pick<HisSend, 'judged' | 'total' | 'surface'> {
  const i = evidence.findIndex((e) => e.host === host && e.lane === lane && at >= e.at && text.includes(e.text));
  const e = evidence[i];
  if (e === undefined) return {};
  evidence = evidence.filter((_, n) => n !== i);
  return { judged: e.judged, total: e.total, surface: e.surface };
}

 
export function recordHisSend(host: string, lane: string, text: string, at: number = Date.now()): void {
  try {
    if (text.trim() === '') return;
    const send: HisSend = { host, lane, text, at, ...takeEvidence(host, lane, text, at) };
    /* Before the read nothing judges by the record (lib/chatProofs), so nothing is told until the read joins it in. */
    if (record === null) {
      early = [...early, send].slice(-HIS_SENDS_KEPT);
      return;
    }
    record = { ...record, sends: merged(record.sends, [send], at) };
    told();
    void save();
  } catch {
    /* The record must never cost the send. */
  }
}

/** When this device began its record, or null before it has been read. */
export function hisSendsSince(): number | null {
  return record?.startedAt ?? null;
}

/** Every send kept, oldest first, those recorded before the read included. */
export function hisSendsList(): readonly HisSend[] {
  return record === null ? early : early.length === 0 ? record.sends : [...record.sends, ...early];
}

/** Changes with every send recorded and every read. */
export function hisSendsVersion(): number {
  return version;
}

export function onHisSends(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** The last save is on its way or done. */
export function hisSendsSaved(): Promise<void> {
  return writing;
}

/** Tests only: forget the record as a fresh launch would, keeping nothing in memory. */
export function resetHisSendsForTest(): void {
  record = null;
  early = [];
  evidence = [];
  storage = hisSendsStorage;
  writing = Promise.resolve();
  version += 1;
}
