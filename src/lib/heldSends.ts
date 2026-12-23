

import { isTauri } from '@tauri-apps/api/core';
import { recentRecordProof, sendKey, transcriptProves } from './confirmedDraft';
import { journalSend } from './sendJournal';

/** One send's words, as the file keeps them. Lane and host only, because a pane's id and its pty are this run's. */
export interface HeldSend {
  id: string;
  /** The lane's host field, blank for the workspace server. */
  host: string;
  lane: string;
  /** The message as it was sent, attachment paths and all, so it goes back exactly as his Remove would give it. */
  words: string;
  since: number;
  /** When this send was given its one late Enter (lib/lateEnter), so the stamp outlives the run that pressed it. */
  lateEnterAt?: number;
  /** Old builds could hand the words to the waker. Null marks a send this build kept itself. */
  wakeHandedAt?: number | null;
  /** An earlier run's send whose words were given back to his own message box at once (`takeHeldWords` with `keep`), the
   *  row kept only so his own Send of that copy is the same send (`claimShownLeftovers`): nothing watches or presses it. */
  shown?: true;
  hasFile?: boolean;
  lineClosed?: true;
}

export interface HeldSendsStorage {
  read(): Promise<string | null>;
  wakeJournals?(): Promise<string[]>;
  write(text: string): Promise<void>;
}

const KEY = 'dmux.held-sends';
const FILE = 'held-sends.json';

function tauriHere(): boolean {
  try { return isTauri(); } catch { return false; }
}

export const heldSendsStorage: HeldSendsStorage = {
  async read() {
    if (!tauriHere()) return typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
    const { exists, readTextFile } = await import('@tauri-apps/plugin-fs');
    const { dmuxDir } = await import('./persistence/projectFiles');
    const path = `${await dmuxDir()}/projects/${FILE}`;
    return await exists(path) ? readTextFile(path) : null;
  },
  async wakeJournals() {
    if (!tauriHere()) return [];
    const { appDataDir, join } = await import('@tauri-apps/api/path');
    const { readFile } = await import('@tauri-apps/plugin-fs');
    const dir = await appDataDir();
    return Promise.all(['boot-journal.log.old', 'boot-journal.log'].map(async (name) => {
      try { return new TextDecoder().decode(await readFile(await join(dir, name))); } catch { return ''; }
    }));
  },
  async write(text) {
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

let storage: HeldSendsStorage = heldSendsStorage;
/** This run's held sends, by id. */
const live = new Map<string, HeldSend>();
/** The sends an earlier run left in the file, until their lane's box takes their words back. */
let leftovers: HeldSend[] = [];
let loaded: Promise<void> | null = null;
let writes: Promise<void> = Promise.resolve();

function parse(text: string | null): HeldSend[] {
  if (!text) return [];
  try {
    const rows = JSON.parse(text) as unknown;
    if (!Array.isArray(rows)) return [];
    return rows.filter((r): r is HeldSend => !!r && typeof r === 'object'
      && typeof (r as HeldSend).id === 'string' && typeof (r as HeldSend).host === 'string'
      && typeof (r as HeldSend).lane === 'string' && typeof (r as HeldSend).words === 'string'
      && (r as HeldSend).words.trim() !== '' && typeof (r as HeldSend).since === 'number');
  } catch { return []; }
}

/** Older held rows have no handoff flag. Their journal names the lane and queued ID after the write. */
async function readLegacyHandoffs(rows: HeldSend[]): Promise<void> {
  const unknown = new Map(rows.filter((r) => r.wakeHandedAt === undefined).map((r) => [r.id, r]));
  if (!unknown.size || !storage.wakeJournals) return;
  const handoff = /^(\S+) send:(\S+) (?:send|proof) (composer-\d+-\d+): (?:exit: typed once into the sleeping pane,|typed into the sleeping pane,|the Enter after its line in the sleeping pane failed,)/;
  for (const journal of await storage.wakeJournals()) {
    for (const line of journal.split('\n')) {
      const match = handoff.exec(line);
      const row = match && unknown.get(match[3]);
      if (row && row.lane === match[2] && row.wakeHandedAt === undefined) {
        const at = Date.parse(match[1]);
        if (Number.isFinite(at)) row.wakeHandedAt = at;
      }
    }
  }
}

const claims = new Map<string, { source: 'transcript' | 'record'; rows: Set<string> }>();
const provedSends = new Set<string>();

function hasFile(send: HeldSend): boolean {
  // Older rows kept only the sent text, including each attachment path on its own line.
  return send.hasFile ?? /^\s*~?\/\S+/m.test(send.words);
}

/** Match distinct sends to distinct rows in one record. A transcript strips attachment paths. */
export function heldSendReached(send: HeldSend): boolean {
  if (provedSends.has(send.id)) return true;
  const words = sendKey(send.words);
  const key = JSON.stringify([send.host, send.lane, words]);
  const prior = claims.get(key);
  const used = prior?.rows ?? new Set<string>();
  const transcript = prior?.source !== 'record' && !hasFile(send)
    ? transcriptProves(send, words, send.since, used) : null;
  const proof = transcript?.key ?? (prior?.source !== 'transcript'
    ? recentRecordProof(send.host, send.lane, send.words, send.since, used) : null);
  if (proof === null) return false;
  provedSends.add(send.id);
  used.add(proof);
  claims.set(key, { source: transcript ? 'transcript' : 'record', rows: used });
  if (!send.shown && leftovers.includes(send)) save();
  return true;
}

function worthReturning(send: HeldSend): boolean {
  return Date.now() - send.since <= 12 * 60 * 60_000 || Array.from(send.words).length >= 12 || hasFile(send);
}

export function closeHeldLines(ids: ReadonlySet<string>): void {
  for (const row of [...leftovers, ...live.values()]) {
    if (ids.has(row.id)) row.lineClosed = true;
  }
  save();
}

/** Read the file once per run: what it holds is the earlier run's leftovers. */
export function loadHeldSends(): Promise<void> {
  if (!loaded) {
    loaded = (async () => {
      try {
        const rows = parse(await storage.read());
        leftovers = rows.filter((s) => s.shown || worthReturning(s));
        if (leftovers.length !== rows.length) save();
        await readLegacyHandoffs(leftovers);
      } catch { /* The held words survive an unreadable journal. */ }
    })();
  }
  return loaded;
}

/** Write the file after it was read, one write at a time, never failing a send. */
function save(): void {
  writes = writes.then(async () => {
    await loadHeldSends();
    /* A row kept after its words went back to his box is looked for only for the last day, then let go. */
    const now = Date.now();
    leftovers = leftovers.filter((s) => s.shown ? now - s.since <= RESCUE_WITHIN_MS : !provedSends.has(s.id));
    try { await storage.write(JSON.stringify([...leftovers, ...live.values()])); } catch { /* kept in memory */ }
  });
}

/** A send of his is held: keep its words until it is proved, removed or gone. */
export function keepHeldSend(send: HeldSend): void {
  if (send.words.trim() === '') return;
  live.set(send.id, { ...send, wakeHandedAt: send.wakeHandedAt ?? null });
  save();
}

/**
 * STAMP A HELD SEND WITH ITS ONE LATE ENTER (lib/lateEnter), before the key, and wait for the file. False only when the
 * file refused the write, and then nothing is pressed. A send with no held row (one to an unnamed pane) has nothing to
 * carry: its checks live and die with this run, so this run's budget is its whole record, and it answers true.
 */
export async function markHeldSendLateEnter(id: string, at: number): Promise<boolean> {
  const row = live.get(id);
  if (!row) return true;
  /* A row already stamped had its one Enter: nothing more is pressed for it, whoever asks. */
  if (row.lateEnterAt !== undefined) return false;
  live.set(id, { ...row, lateEnterAt: at });
  let ok = true;
  writes = writes.then(async () => {
    await loadHeldSends();
    try { await storage.write(JSON.stringify([...leftovers, ...live.values()])); } catch { ok = false; }
  });
  await writes;
  return ok;
}

/** The send no longer needs its words kept: proved, removed, or off the list. */
export function letGoHeldSend(id: string): void {
  if (!live.delete(id)) return;
  save();
}

/**
 * THE WORDS AN EARLIER RUN HELD FOR THIS LANE, oldest first, taken out of the file: the caller puts them back into the
 * lane's message box. Empty when there are none, or when `still` says the caller no longer wants them, so words are
 * only ever taken by a caller that will put them back.
 */
export async function takeHeldSends(
  host: string, lane: string, still: () => boolean = () => true, keep = false,
  watch?: (row: HeldSend, handedAt: number) => void,
): Promise<HeldSend[]> {
  await loadHeldSends();
  if (!still()) return [];
  if (watch) {
    leftovers = leftovers.filter((row) => {
      if (row.host !== host || row.lane !== lane || typeof row.wakeHandedAt !== 'number') return true;
      watch(row, row.wakeHandedAt);
      return false;
    });
  }
  const mine = leftovers.filter((s) => s.host === host && s.lane === lane && s.shown !== true)
    .sort((a, b) => a.since - b.since);
  if (mine.length === 0) return [];
  const back = mine.filter((s) => worthReturning(s) && !heldSendReached(s));
  

  const now = Date.now();
  leftovers = leftovers.flatMap((s) => {
    if (!mine.includes(s)) return [s];
    return keep && back.includes(s) && s.lateEnterAt === undefined && now - s.since >= 0 && now - s.since <= RESCUE_WITHIN_MS
      ? [{ ...s, shown: true as const }] : [];
  });
  save();
  if (back.length) journalSend(lane, `held ${back.length} message${back.length === 1 ? '' : 's'} from before the app restarted, `
    + 'given back to the message box');
  return back;
}

export async function takeHeldWords(
  host: string, lane: string, still?: () => boolean, keep = false, watch?: (row: HeldSend, handedAt: number) => void,
): Promise<string[]> {
  return (await takeHeldSends(host, lane, still, keep, watch)).map((s) => s.words);
}

/** HOW LONG A LEFT OVER SEND GIVEN BACK TO HIS BOX IS KEPT FOR HIS SEND OF THE COPY: the last day. */
export const RESCUE_WITHIN_MS = 24 * 60 * 60_000;

/**
 * HIS SEND OF THE COPY GIVEN BACK TO HIS BOX IS THE SAME SEND (polish wave 2 item 3): the rows an earlier run left for this
 * lane, given back to his box (`shown`) within the last day, whose words his message carries, are taken out of the file
 * NOW, at his press, and that send settles them. Answers the rows taken.
 */
export function claimShownLeftovers(host: string, lane: string, message: string, now: number = Date.now()): HeldSend[] {
  const mine = leftovers.filter((s) => s.host === host && s.lane === lane && s.shown === true
    && now - s.since >= 0 && now - s.since <= RESCUE_WITHIN_MS && s.words.trim() !== '' && message.includes(s.words));
  if (mine.length === 0) return [];
  leftovers = leftovers.filter((s) => !mine.includes(s));
  save();
  return mine;
}



export function returnClaimedLeftovers(rows: readonly HeldSend[]): void {
  const back = rows.filter((r) => !leftovers.some((s) => s.id === r.id));
  if (back.length === 0) return;
  leftovers = [...leftovers, ...back];
  save();
}



export async function unshownLeftovers(now: number = Date.now()): Promise<HeldSend[]> {
  await loadHeldSends();
  return leftovers.filter((s) => !s.shown && !s.lineClosed && now >= s.since && now - s.since <= RESCUE_WITHIN_MS
    && worthReturning(s) && !heldSendReached(s));
}

/** HIS BOX WITHOUT THE COPY IT WAS GIVEN BACK: the draft with `words` taken out once, or null when the draft no longer
 *  holds them as he left them (he edited or sent them). Only the blank lines the copy sat between are tidied. */
export function withoutHeldWords(draft: string, words: string): string | null {
  const at = draft.indexOf(words);
  if (at < 0 || words.trim() === '') return null;
  const rest = `${draft.slice(0, at)}${draft.slice(at + words.length)}`;
  return rest.replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
}

/** Remove one intact block previously restored to the draft. Keep any edits to its words. */
export function withoutRestoredBlock(draft: string, words: string): string {
  if (draft === words) return '';
  if (draft.startsWith(words + '\n\n')) return draft.slice(words.length + 2);
  if (draft.endsWith('\n\n' + words)) return draft.slice(0, -words.length - 2);
  return draft.replace('\n\n' + words + '\n\n', '\n\n');
}

/** Tests only: the file's text once every pending write has gone. */
export async function heldSendsFileForTest(): Promise<string | null> {
  await writes;
  return storage.read();
}

/** Tests only: forget this run, as a quit does, keeping the file; with `using`, read and write that storage. */
export async function restartHeldSendsForTest(using?: HeldSendsStorage): Promise<void> {
  await writes;
  live.clear();
  claims.clear();
  provedSends.clear();
  leftovers = [];
  loaded = null;
  writes = Promise.resolve();
  if (using) storage = using;
}
