

import { useSyncExternalStore } from 'react';
import type { StageNote } from './stageNote';

export interface PageChatFold {
  open: boolean;
  draft: string;
  keys: number;
  /** The newest line he has seen, or null before the chat has been read at all. */
  seen: string | null;
}

const FOLDED: PageChatFold = Object.freeze({ open: false, draft: '', keys: 0, seen: null });

/** The words the tab and the chat's fold key put on screen. `lane` is the lane's display name. */
export const PAGE_CHAT_FOLD_WORDS = {
  tab: 'Chat',
  open: (lane: string): string => `Talk to ${lane} about this page`,
  fresh: (lane: string): string => `${lane} said something new about this page`,
  fold: 'Fold the chat away',
} as const;

/** The note whose page is on a stage: its box, lane and file. Never the moment it went up (lib/notePlace `noteKey`). */
export function pageChatKey(note: Pick<StageNote, 'host' | 'lane' | 'file'>): string {
  return `${note.host}\u0000${note.lane}\u0000${note.file}`;
}

/* ---- THE ONE MEMORY ------------------------------------------------------------------------------------------------- */

/** Records kept at most: a bound on memory only. The oldest go first. */
const KEPT = 40;

let records = new Map<string, PageChatFold>();
let stamp = 0;
const listeners = new Set<() => void>();

function told(): void {
  stamp += 1;
  for (const listen of listeners) listen();
}

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

function write(key: string, next: PageChatFold): void {
  records.delete(key);
  records.set(key, next);
  while (records.size > KEPT) {
    const oldest = records.keys().next().value;
    if (oldest === undefined) break;
    records.delete(oldest);
  }
}

/** The record for one page, or the folded record for a page never touched (and for none). */
export function pageChatFold(key: string | null): PageChatFold {
  return key === null ? FOLDED : records.get(key) ?? FOLDED;
}

/** The record for one page, kept current. */
export function usePageChatFold(key: string | null): PageChatFold {
  useSyncExternalStore(subscribe, () => stamp, () => stamp);
  return pageChatFold(key);
}



export function openPageChat(key: string, typed = ''): void {
  const was = pageChatFold(key);
  write(key, { ...was, open: true, draft: `${was.draft}${typed}`, keys: was.keys + 1 });
  told();
}

/** Fold the chat away to its tab. His unsent words stay. */
export function foldPageChat(key: string): void {
  const was = pageChatFold(key);
  if (!was.open) return;
  write(key, { ...was, open: false });
  told();
}

 
export function keepPageChatDraft(key: string, draft: string): void {
  const was = pageChatFold(key);
  if (was.draft === draft) return;
  records.set(key, { ...was, draft });
}

/** The newest line he has had in front of him. Tells the tab only when it changes. */
export function seePageChat(key: string, newest: string): void {
  const was = pageChatFold(key);
  if (was.seen === newest) return;
  write(key, { ...was, seen: newest });
  told();
}

/** Back to the window's first state, for a test. */
export function resetPageChatFoldForTest(): void {
  records = new Map();
  told();
}




export interface ChatSender {
  /** The words in the box now. */
  words: () => string;
  /** The box's own send; true when the words went (or are held to go), false when they did not. */
  send: () => Promise<boolean>;
}

const senders = new Map<string, ChatSender>();
const sending = new Set<string>();

/** The box of a note puts its send up; the returned call takes it down again (only if it is still the one up). */
export function registerChatSender(key: string, sender: ChatSender): () => void {
  senders.set(key, sender);
  return () => { if (senders.get(key) === sender) senders.delete(key); };
}

/** THE TICK OVER A NOTE: with words in its box, they are sent by the box's own send, and `file` runs only once they have
 *  gone; a send that did not go files nothing and the box keeps its words and its failure line. With no words, `file`
 *  runs at once, as it always did. A second press while the send is out is inert. */
export function tickSendsDraft(key: string, file: () => void): void {
  if (sending.has(key)) return;
  const sender = senders.get(key);
  if (sender === undefined || sender.words().trim() === '') { file(); return; }
  sending.add(key);
  void sender.send().then((went) => { sending.delete(key); if (went) file(); }, () => { sending.delete(key); });
}

/** Back to nothing registered, for a test. */
export function resetChatSendersForTest(): void {
  senders.clear();
  sending.clear();
}
