

import { useSyncExternalStore } from 'react';
import { canonicalHost } from './lanes';
import { isFileOnlyMessage } from './chatPaths';

/** A picture he sent, as the echo draws it until the transcript's own bytes replace it. */
export interface ChatEchoPicture {
  key: string;
  src: string;
}

export interface ChatEcho {
  id: string;
  host: string;
  lane: string;
   
  words: string;
  at: number;
  /** Where the send's own state is read: the message box outbox's entry, or an inbox reply's attempt. */
  send: { road: 'box' | 'reply'; id: string } | null;
  images: ChatEchoPicture[];
  /** A reply from his inbox: the note's own line, for the caption. */
  replyTo: string | null;
  /** A reply from his inbox: the note's file name. */
  note: string | null;
}

interface Held extends ChatEcho {
  release: (() => void) | null;
}

/** Echoes kept per lane at most, a bound on memory only: a lane's chat finds each one's row within seconds. */
export const ECHOES_KEPT = 24;
/** Transcript rows an echo already ended on, remembered so a second message with the same words finds its own. */
const USED_KEPT = 200;

let echoes: readonly Held[] = [];
let used: string[] = [];
let version = 0;
let serial = 0;
const subs = new Set<() => void>();

function wake(): void {
  version += 1;
  subs.forEach((cb) => cb());
}

function letGo(echo: Held): void {
  try { echo.release?.(); } catch { /* a thumbnail already given back */ }
}

 
const PATH_ALONE = /^\s*(?:~\/|\/)\S+\s*$/;

export function hisWords(words: string): string {
  return isFileOnlyMessage(words.trim()) ? words.trim() : wordsAlone(words);
}



export function wordsAlone(words: string): string {
  const lines = words.replace(/\r\n?/g, '\n').split('\n');
  let end = lines.length;
  while (end > 0 && (PATH_ALONE.test(lines[end - 1]) || lines[end - 1].trim() === '')) end -= 1;
  return lines.slice(0, end).join('\n').trim();
}

export interface ChatSend {
  host: string;
  lane: string;
  words: string;
  at?: number;
  send?: ChatEcho['send'];
  /** The thumbnails the message box sent; a picture with no thumbnail is not drawn. */
  images?: readonly { src: string | null }[];
  /** Gives the thumbnails back, once, when the echo ends. */
  release?: () => void;
  replyTo?: string | null;
  note?: string | null;
}

/** A road took a message of his for this lane. Answers the echo's id, or null when there was nothing to draw. */
export function noteChatSend(sent: ChatSend): string | null {
  const said = hisWords(sent.words);
  const pictures = (sent.images ?? []).flatMap((picture) => (picture.src ? [picture.src] : []));
  if ((said === '' && pictures.length === 0) || sent.lane === '') {
    try { sent.release?.(); } catch { /* nothing held */ }
    return null;
  }
  const host = canonicalHost(sent.host);
  const id = `echo-${++serial}`;
  const echo: Held = {
    id, host, lane: sent.lane, words: said, at: sent.at ?? Date.now(), send: sent.send ?? null,
    images: pictures.map((src, i) => ({ key: `${id}:i${i}`, src })),
    replyTo: sent.replyTo ?? null, note: sent.note ?? null, release: sent.release ?? null,
  };
  const mine = echoes.filter((e) => e.host === host && e.lane === sent.lane);
  const others = echoes.filter((e) => e.host !== host || e.lane !== sent.lane);
  const kept = mine.slice(-(ECHOES_KEPT - 1));
  mine.slice(0, mine.length - kept.length).forEach(letGo);
  echoes = [...others, ...kept, echo];
  wake();
  return id;
}

/** His Remove or Cancel took the send back: its echo ends and gives its pictures back. */
export function dropChatEcho(id: string): void {
  const echo = echoes.find((e) => e.id === id);
  if (!echo) return;
  echoes = echoes.filter((e) => e.id !== id);
  letGo(echo);
  wake();
}

/** The chat found the transcript row that carries each of these sends (or found the send taken back, `row` null):
 *  the echoes end, their pictures are given back, and each row is remembered as spoken for. */
export function settleChatEchoes(settled: ReadonlyArray<{ id: string; row: string | null }>): void {
  const ids = new Set(settled.map((s) => s.id));
  const gone = echoes.filter((e) => ids.has(e.id));
  if (gone.length === 0) return;
  echoes = echoes.filter((e) => !ids.has(e.id));
  used = [...used, ...settled.flatMap((s) => (s.row === null ? [] : [s.row]))].slice(-USED_KEPT);
  gone.forEach(letGo);
  wake();
}

/** This lane's sends the chat has not found a row for yet, oldest first. */
export function chatEchoesFor(host: string, lane: string): ChatEcho[] {
  const at = canonicalHost(host);
  return echoes.filter((e) => e.host === at && e.lane === lane).map(({ release: _release, ...echo }) => echo);
}

/** The words of every send of his the chat has not yet found a row for, on any lane: the record laneChat keeps a long
 *  first turn of his by (an unrecorded long first turn is the estate's own start prompt). */
export function heldEchoWords(): string[] {
  return echoes.map((e) => e.words);
}

/** Transcript rows an earlier echo already ended on. */
export function echoRowsUsed(): ReadonlySet<string> {
  return new Set(used);
}

export function onChatEcho(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

function readVersion(): number {
  return version;
}

/** React reader: re-renders when any lane's echoes move. */
export function useChatEchoVersion(): number {
  return useSyncExternalStore(onChatEcho, readVersion, readVersion);
}

export function resetChatEchoForTest(): void {
  echoes.forEach(letGo);
  echoes = [];
  used = [];
  wake();
}
