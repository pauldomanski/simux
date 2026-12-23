

import { useSyncExternalStore } from 'react';

export interface InboxNoteAsk {
  /** The note's box, lane and file: the inbox row to open. */
  host: string;
  lane: string;
  file: string;
  /** Which ask this is, so the panel answers each one once. */
  seq: number;
  /** When it was asked, ms since the epoch. */
  at: number;
}

/** How long an ask waits for the panel to draw its row before it is let go, in ms. */
export const ASK_LIFE_MS = 5_000;

let ask: InboxNoteAsk | null = null;
let seq = 0;
const listeners = new Set<() => void>();
let version = 0;

function told(): void {
  version += 1;
  for (const listen of listeners) listen();
}

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

/** Ask the inbox panel to open this note under its own row. */
export function askInboxNote(of: { host: string; lane: string; file: string }): void {
  seq += 1;
  ask = { host: of.host, lane: of.lane, file: of.file, seq, at: Date.now() };
  told();
}

/** The ask waiting for the panel, or null; one older than ASK_LIFE_MS reads as none. */
export function inboxNoteAsk(now = Date.now()): InboxNoteAsk | null {
  return ask !== null && now - ask.at <= ASK_LIFE_MS ? ask : null;
}

/** The ask waiting for the panel, kept current. */
export function useInboxNoteAsk(): InboxNoteAsk | null {
  useSyncExternalStore(subscribe, () => version, () => version);
  return inboxNoteAsk();
}

/** The panel has opened the note this ask named: it is answered, and asks nothing more. */
export function answerInboxNote(answered: number): void {
  if (ask === null || ask.seq !== answered) return;
  ask = null;
  told();
}

/** No ask waiting, for a test. */
export function resetInboxNoteForTest(): void {
  ask = null;
  told();
}
