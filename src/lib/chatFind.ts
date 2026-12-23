

import { useSyncExternalStore } from 'react';

 
export const CHAT_FIND_WORDS = {
  field: 'Find in this chat',
  placeholder: 'Find in this chat',
  count: (at: number, of: number): string => `${at} of ${of}`,
  none: 'No matches',
  looking: 'Looking further back',
  next: 'Next match, older',
  previous: 'Previous match, newer',
  close: 'Close find',
} as const;

/* ---- WHAT A QUERY FINDS ------------------------------------------------------------------------------------------- */

/** The query as one pattern: case ignored, any run of spaces in it matching any run of white space in the chat (a line
 *  break included). Null for a query with no words. */
export function findPattern(query: string): RegExp | null {
  const words = query.trim();
  if (words === '') return null;
  const body = words.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  return new RegExp(body, 'giu');
}

/** Markdown's marks taken off, so a reply's words read as the chat draws them: emphasis and code marks, and a link's
 *  address (its words stay). */
export function plainWords(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]+/g, '')
    .replace(/^\s*(?:#+|>)\s*/gm, '');
}

/** Does this text hold a match of the query? */
export function textHasMatch(text: string, query: string): boolean {
  const pattern = findPattern(query);
  return pattern !== null && pattern.test(plainWords(text));
}

/** The words of a reply, its lead and its paragraphs, never its code: what {@link replyHasMatch} reads. */
export interface ReplyWords {
  lead: string | null;
  parts: ReadonlyArray<{ kind: 'words' | 'code'; text: string }>;
}

/** Does a reply hold a match, anywhere in its words? (No longer read by the chat: replies draw whole.) */
export function replyHasMatch(row: ReplyWords, query: string): boolean {
  if (query.trim() === '') return false;
  const words = [row.lead ?? '', ...row.parts.filter((p) => p.kind === 'words').map((p) => p.text)].join('\n\n');
  return textHasMatch(words, query);
}

/** The next match to show: `dir` 1 is the next one back in time (Enter), -1 the one before (Shift Enter), wrapping. */
export function stepMatch(at: number, total: number, dir: 1 | -1): number {
  if (total <= 0) return 0;
  return (((at + dir) % total) + total) % total;
}

/** What the bar says: "3 of 12", "No matches" once nothing more can be read, "Looking further back" while it is read,
 *  and nothing before a word is typed. */
export function findCountWords(at: number, total: number, query: string, looking: boolean): string {
  if (query.trim() === '') return '';
  if (total > 0) return CHAT_FIND_WORDS.count(at + 1, total);
  return looking ? CHAT_FIND_WORDS.looking : CHAT_FIND_WORDS.none;
}

/* ---- THE MATCHES IN WHAT THE CHAT DRAWS ---------------------------------------------------------------------------- */

 
export const FIND_BLOCKS = '[data-lane-chat-you] [data-lane-chat-bubble], [data-lane-chat-say]';
/** Inside them, what is not words of the message: the bubble's "From your inbox" line and its picture count. */
const NOT_WORDS = '[data-lane-chat-origin], [data-lane-chat-count], [data-lane-chat-picture], button';

/** One match: the message that holds it, and where its words start and end in that message's text nodes. */
export interface ChatMatch {
  block: Element;
  start: { node: Text; offset: number };
  end: { node: Text; offset: number };
}

/** The text nodes of one message, in order, with the words each one adds. */
function wordsOf(block: Element): { text: string; nodes: Array<{ node: Text; from: number }> } {
  const doc = block.ownerDocument;
  const walker = doc.createTreeWalker(block, 4 /* NodeFilter.SHOW_TEXT */);
  const nodes: Array<{ node: Text; from: number }> = [];
  let text = '';
  for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
    const node = n as Text;
    if (node.parentElement?.closest(NOT_WORDS) != null) continue;
    nodes.push({ node, from: text.length });
    text += node.data;
  }
  return { text, nodes };
}

/** Where a character of the message's words lies: its node and its offset in it. `end` takes the node a match ends in,
 *  so a match that ends where a node ends stays in that node. */
function pointAt(nodes: ReadonlyArray<{ node: Text; from: number }>, at: number, end: boolean): { node: Text; offset: number } {
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const { node, from } = nodes[i];
    if (end ? from < at : from <= at) return { node, offset: at - from };
  }
  return { node: nodes[0].node, offset: 0 };
}

/** Every match in the chat, newest first: the last message drawn first and, inside one message, its last match first. */
export function chatMatches(root: Element, query: string): ChatMatch[] {
  const pattern = findPattern(query);
  if (pattern === null) return [];
  const out: ChatMatch[] = [];
  for (const block of root.querySelectorAll(FIND_BLOCKS)) {
    const { text, nodes } = wordsOf(block);
    if (nodes.length === 0) continue;
    const here: ChatMatch[] = [];
    pattern.lastIndex = 0;
    for (let m = pattern.exec(text); m !== null; m = pattern.exec(text)) {
      if (m[0].length === 0) { pattern.lastIndex += 1; continue; }
      here.push({ block, start: pointAt(nodes, m.index, false), end: pointAt(nodes, m.index + m[0].length, true) });
    }
    out.push(...here);
  }
  return out.reverse();
}

/** The key a match is known by across a new reading of the chat (a reply arriving, older turns joining): its message's
 *  key and its place among that message's matches. */
export function matchKey(match: ChatMatch, all: readonly ChatMatch[]): string {
  const owner = match.block.closest('[data-lane-chat-key]')?.getAttribute('data-lane-chat-key') ?? '';
  const nth = all.filter((m) => m.block === match.block).indexOf(match);
  return `${owner}\u0000${nth}`;
}

/* ---- THE MARKS ----------------------------------------------------------------------------------------------------- */

/** The highlight names, styled in components/simple/ChatFind.module.css. */
export const FIND_HIGHLIGHT = 'simux-chat-find';
export const FIND_HIGHLIGHT_NOW = 'simux-chat-find-now';

interface HighlightRegistryLike { set(name: string, value: unknown): void; delete(name: string): boolean }

function highlights(): { registry: HighlightRegistryLike; make: (ranges: Range[]) => unknown } | null {
  const css = (globalThis as { CSS?: { highlights?: HighlightRegistryLike } }).CSS;
  const Make = (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  if (css?.highlights === undefined || typeof Make !== 'function') return null;
  return { registry: css.highlights, make: (ranges) => new Make(...ranges) };
}

function rangeOf(match: ChatMatch): Range | null {
  try {
    const range = match.block.ownerDocument.createRange();
    range.setStart(match.start.node, match.start.offset);
    range.setEnd(match.end.node, match.end.offset);
    return range;
  } catch {
    return null;
  }
}

/** Take every mark off: the highlights and the attributes under `root`. */
export function clearFindMarks(root: ParentNode | null): void {
  const h = highlights();
  h?.registry.delete(FIND_HIGHLIGHT);
  h?.registry.delete(FIND_HIGHLIGHT_NOW);
  if (root === null) return;
  for (const el of root.querySelectorAll('[data-chat-find-hit], [data-chat-find-now]')) {
    el.removeAttribute('data-chat-find-hit');
    el.removeAttribute('data-chat-find-now');
  }
}

/** Mark every match, and the one he is on apart from the rest. */
export function paintFindMarks(root: ParentNode, matches: readonly ChatMatch[], now: number): void {
  clearFindMarks(root);
  const blocks = new Set(matches.map((m) => m.block));
  for (const block of blocks) block.setAttribute('data-chat-find-hit', '');
  matches[now]?.block.setAttribute('data-chat-find-now', '');
  const h = highlights();
  if (h === null) return;
  const all = matches.filter((_m, i) => i !== now).map(rangeOf).filter((r): r is Range => r !== null);
  const current = matches[now] === undefined ? null : rangeOf(matches[now]);
  h.registry.set(FIND_HIGHLIGHT, h.make(all));
  if (current !== null) h.registry.set(FIND_HIGHLIGHT_NOW, h.make([current]));
}

/* ---- WHICH CHAT THE CHORD OPENS IN --------------------------------------------------------------------------------- */

/**
 * THE LANE WHOSE CHAT COMMAND F OPENS FIND IN, or null when the chord is not SIMUX's here (lib/keyMap `CHORDS`).
 *
 * Ours: the keyboard in the chat's own words (anywhere in the lane's chat but a sheet over it), or in the message box,
 * or on nothing at all, while the lane's chat is on screen with nothing standing over it. The lane in front is
 * `selectedLane`; with it unknown, the one chat on screen.
 *
 * Not ours, so the press goes on untouched: a sheet over the chat (a page, a picture, a note on the stage), a browser
 * page holding the keyboard, a terminal, the inbox, any other field, and any frame.
 */
export function chatFindLane(active: Element | null, doc: Document, selectedLane: string | null, composer: boolean): string | null {
  const free = (chat: Element): boolean => chat.querySelector('[data-lane-sheet]') === null;
  if (active !== null && active !== doc.body && active !== doc.documentElement && !composer) {
    if (active.closest('[data-lane-sheet], iframe') !== null || active.hasAttribute('data-viewport-canvas')) return null;
    const chat = active.closest('[data-lane-chat]');
    if (chat === null || !free(chat)) return null;
    return chat.getAttribute('data-lane-chat');
  }
  const chats = [...doc.querySelectorAll('[data-lane-chat]')];
  const front = selectedLane === null ? null : chats.find((c) => c.getAttribute('data-lane-chat') === selectedLane) ?? null;
  const chat = front ?? (chats.length === 1 ? chats[0] : null);
  if (chat === null || !free(chat)) return null;
  return chat.getAttribute('data-lane-chat');
}

/* ---- THE BAR'S STATE: OPEN, AND IN WHICH LANE ---------------------------------------------------------------------- */

interface FindOpen { lane: string | null; asked: number }

let state: FindOpen = { lane: null, asked: 0 };
const subs = new Set<() => void>();

function set(next: FindOpen): void {
  state = next;
  for (const cb of subs) cb();
}

/** Open the bar in this lane's chat, or, already open there, ask it to take the keyboard again. */
export function openChatFind(lane: string): void {
  set({ lane, asked: state.asked + 1 });
}

/** Close the bar, wherever it is open. */
export function closeChatFind(): void {
  if (state.lane !== null) set({ lane: null, asked: state.asked });
}

/** The lane whose chat holds the bar now, or null. */
export function chatFindOpenLane(): string | null {
  return state.lane;
}

/** For a chat: is the bar open in it, and the count of Command F presses that asked for it (a new press takes the
 *  keyboard back to the field). */
export function useChatFind(lane: string): { open: boolean; asked: number } {
  const lane0 = useSyncExternalStore(
    (cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
    () => state.lane,
  );
  const asked = useSyncExternalStore(
    (cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
    () => state.asked,
  );
  return { open: lane0 === lane, asked };
}

export function resetChatFindForTest(): void {
  state = { lane: null, asked: 0 };
  subs.clear();
}
