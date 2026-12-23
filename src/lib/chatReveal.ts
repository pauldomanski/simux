

import { useCallback, useSyncExternalStore } from 'react';
import { parseMarkdown, type Block } from './markdown';
import { hasDetails, parseWithDetails } from './detailsBlock';
import type { ChatSay, ChatSayPart } from './laneChat';

/** How fast the lane's new words arrive on screen while he watches, in characters a second. */
export const STREAM_CHARS_PER_SECOND = 190;


export const STREAM_MAX_MS = 1_600;
/** The most replies the clock keeps; the oldest are let go first. */
export const REVEAL_ENTRIES_MAX = 256;
/** At a turn's end, the frames the rest of a reply still being written is drawn in. */
export const END_DRAIN_FRAMES = 8;

/* ------------------------------------------------------------------------------------------------
 * A REPLY'S WORDS UP TO A POINT
 * --------------------------------------------------------------------------------------------- */

/** How many characters a reply's words hold: its lead and every part. */
export function revealLength(row: ChatSay): number {
  return (row.lead?.length ?? 0) + row.parts.reduce((n, part) => n + part.text.length, 0);
}

/** The words of a reply up to `n` characters, cut at a word. */
export function revealUpTo(row: ChatSay, n: number): ChatSay {
  let left = n;
  const take = (text: string): string => {
    if (left <= 0) return '';
    if (text.length <= left) { left -= text.length; return text; }
    const cut = text.slice(0, left);
    left = 0;
    const space = cut.lastIndexOf(' ');
    return space > 0 ? cut.slice(0, space) : cut;
  };
  const lead = row.lead === null ? null : take(row.lead);
  const parts: ChatSayPart[] = [];
  for (const part of row.parts) {
    if (left <= 0) break;
    const text = take(part.text);
    if (text !== '') parts.push({ ...part, text });
  }
  return { ...row, lead: lead === '' ? null : lead, parts };
}

/* ------------------------------------------------------------------------------------------------
 * THE WORDS READ ONCE
 * --------------------------------------------------------------------------------------------- */

/** lib/markdown's own opener of a run of code. */
const FENCE = /^\s*(```|~~~)\s*([\w+-]*)\s*$/;

/** One part of a reply as LaneChat's `Say` reads it: a run of code as one block, words as their blocks. */
export function partBlocks(part: Pick<ChatSayPart, 'kind' | 'text'>): Block[] {
  return part.kind === 'code' ? [{ t: 'code', lang: '', text: part.text }] : parseWithDetails(part.text);
}

/**
 * Where the words from `from` on may be cut so the blocks before the cut never change again: just past the last blank
 * line outside a run of code, among the lines that are already whole (a line still being written is never cut at). Every
 * block lib/markdown reads (a paragraph, a list, a table, a quote, a heading, a rule) ends at a blank line; only a run of
 * code goes on through one, so the runs of code are followed exactly as lib/markdown follows them: opened by a line that
 * is only a fence, closed by the first line after it that starts with the same fence. `from` must be such a cut, or 0.
 */
export function lastStableCut(text: string, from: number): number {
  let cut = from;
  let fence: string | null = null;
  let at = from;
  for (;;) {
    const end = text.indexOf('\n', at);
    if (end === -1) return cut;
    const line = text.slice(at, end);
    if (fence !== null) {
      if (line.trimStart().startsWith(fence)) fence = null;
    } else {
      const open = FENCE.exec(line);
      if (open) fence = open[1]!;
      else if (line.trim() === '') cut = end + 1;
    }
    at = end + 1;
  }
}

/**
 * A REPLY BEING WRITTEN, READ AS BLOCKS FRAME BY FRAME, keeping what will not change. Each frame hands it the parts
 * written so far; the parts before the last are whole and kept by their words, and the last is read from its kept
 * stable start on. The blocks it answers are, block for block, what `partBlocks` reads of the same parts, and the blocks
 * kept are the same objects from frame to frame, so a block already drawn is never drawn again.
 */
export class RevealLexer {
  private whole: Array<{ kind: string; text: string; blocks: Block[] } | undefined> = [];

  private stable: { part: number; text: string; blocks: Block[] } = { part: -1, text: '', blocks: [] };

  blocks(parts: ReadonlyArray<Pick<ChatSayPart, 'kind' | 'text'>>): Block[] {
    const out: Block[] = [];
    parts.forEach((part, i) => {
      out.push(...(i < parts.length - 1 ? this.wholePart(i, part) : this.growingPart(i, part)));
    });
    return out;
  }

  private wholePart(i: number, part: Pick<ChatSayPart, 'kind' | 'text'>): Block[] {
    const was = this.whole[i];
    if (was !== undefined && was.kind === part.kind && was.text === part.text) return was.blocks;
    const blocks = partBlocks(part);
    this.whole[i] = { kind: part.kind, text: part.text, blocks };
    return blocks;
  }

  private growingPart(i: number, part: Pick<ChatSayPart, 'kind' | 'text'>): Block[] {
    if (part.kind === 'code') return partBlocks(part);
    const text = part.text.includes('\r') ? part.text.replace(/\r\n?/g, '\n') : part.text;
    /* A details fence (lib/detailsBlock) is cut out of the words before they are read: such words are read whole. */
    if (hasDetails(text)) return parseWithDetails(text);
    let kept = this.stable;
    if (kept.part !== i || !text.startsWith(kept.text)) kept = { part: i, text: '', blocks: [] };
    const cut = lastStableCut(text, kept.text.length);
    if (cut > kept.text.length) {
      kept = { part: i, text: text.slice(0, cut), blocks: [...kept.blocks, ...parseMarkdown(text.slice(kept.text.length, cut))] };
    }
    this.stable = kept;
    return [...kept.blocks, ...parseMarkdown(text.slice(kept.text.length))];
  }
}

/* ------------------------------------------------------------------------------------------------
 * THE ONE CLOCK
 * --------------------------------------------------------------------------------------------- */

interface Entry {
  key: string;
  /** How the first drawing of it drew it: written onto the screen ('typing', it landed while its turn worked) or whole
   *  ('whole', it landed with the turn's end, or with Reduce Motion on). Null until it is first drawn. */
  mode: 'typing' | 'whole' | null;
  /** Characters drawn so far, and in all (what the reply shows: its first paragraph when it folds). */
  shown: number;
  total: number;
  /** Characters a second, from the whole reply's length, as it always was. */
  rate: number;
  /** When the pace was last set, and from how many characters. */
  start: number;
  from: number;
  /** Frames left to draw the rest in, once its turn has ended; null while it keeps the pace. */
  drain: number | null;
  /** It has been drawn: a later drawing never fades it in again. */
  drawn: boolean;
}

const entries = new Map<string, Entry>();
const active = new Set<Entry>();
const watchers = new Map<string, Set<() => void>>();
const typingWatchers = new Set<() => void>();
let frame = 0;
let still: MediaQueryList | null | undefined;

const clock = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function reduced(): boolean {
  if (still === undefined) {
    still = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  }
  return still?.matches === true;
}

function tell(key: string): void {
  const set = watchers.get(key);
  if (set !== undefined) for (const cb of [...set]) cb();
}

function tellTyping(): void {
  for (const cb of [...typingWatchers]) cb();
}

function tick(): void {
  frame = 0;
  const now = clock();
  const calm = reduced();
  const done: Entry[] = [];
  for (const e of active) {
    let next: number;
    if (calm) next = e.total;
    else if (e.drain !== null) {
      next = e.shown + Math.ceil((e.total - e.shown) / Math.max(1, e.drain));
      e.drain -= 1;
    } else {
      /* The pace is read off the one clock the start was read from, never the frame's own stamp: a frame's stamp is when
       * that frame began, which can be before the start, and the words would step back for a frame. */
      next = e.from + Math.max(0, Math.round(((now - e.start) / 1000) * e.rate));
    }
    next = Math.min(e.total, Math.max(e.shown, next));
    if (next !== e.shown) {
      e.shown = next;
      tell(e.key);
    }
    if (e.shown >= e.total) done.push(e);
  }
  for (const e of done) {
    active.delete(e);
    e.drain = null;
  }
  if (done.length > 0) tellTyping();
  schedule();
}

function schedule(): void {
  if (frame !== 0 || active.size === 0) return;
  if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(tick);
  else frame = setTimeout(tick, 16) as unknown as number;
}

function run(e: Entry): void {
  if (e.mode !== 'typing' || !e.drawn || e.shown >= e.total) return;
  active.add(e);
  schedule();
}

/** A reply of the chat in front has just arrived: hold it, so its first drawing may write it onto the screen. A reply
 *  held already keeps what it had. The oldest are let go past {@link REVEAL_ENTRIES_MAX}. */
export function revealArrived(key: string): void {
  if (entries.has(key)) return;
  entries.set(key, { key, mode: null, shown: 0, total: 0, rate: STREAM_CHARS_PER_SECOND, start: 0, from: 0, drain: null, drawn: false });
  if (entries.size <= REVEAL_ENTRIES_MAX) return;
  for (const [old, e] of entries) {
    if (entries.size <= REVEAL_ENTRIES_MAX) break;
    if (active.has(e)) continue;
    entries.delete(old);
  }
}

/** How a drawing of a reply draws it: written onto the screen or whole, and whether it fades in. */
export interface RevealClaim {
  typing: boolean;
  fade: boolean;
}

const WHOLE: RevealClaim = { typing: false, fade: false };

/**
 * The drawing of an arrived reply asks how to draw it. The first drawing decides for good: written onto the screen when
 * its turn is at work (`live`), else whole; `total` is what it shows, `full` its whole length, which sets the pace. A
 * reply the clock does not hold (drawn in a chat opened after it, or let go since) is drawn whole and does not fade.
 */
export function revealClaim(key: string, live: boolean, total: number, full: number): RevealClaim {
  const e = entries.get(key);
  if (e === undefined) return WHOLE;
  if (e.mode === null) {
    e.mode = live && !reduced() ? 'typing' : 'whole';
    e.total = total;
    e.rate = Math.max(STREAM_CHARS_PER_SECOND, (full * 1000) / STREAM_MAX_MS);
    if (e.mode === 'whole') e.shown = total;
    e.from = e.shown;
    e.start = clock();
  }
  return { typing: e.mode === 'typing', fade: !e.drawn };
}

/** The drawing is on the screen: the reply never fades in again, and one being written starts its pace now. */
export function revealDrawn(key: string): void {
  const e = entries.get(key);
  if (e === undefined || e.drawn) return;
  e.drawn = true;
  e.from = e.shown;
  e.start = clock();
  run(e);
}

/** What the reply shows changed (more words came into it, or its fold opened): the pace carries on from where it is. */
export function revealTotal(key: string, total: number, full: number): void {
  const e = entries.get(key);
  if (e === undefined || e.mode !== 'typing' || e.total === total) return;
  e.total = total;
  e.rate = Math.max(STREAM_CHARS_PER_SECOND, (full * 1000) / STREAM_MAX_MS);
  if (e.shown > total) e.shown = total;
  e.from = e.shown;
  e.start = clock();
  if (e.shown < total) run(e);
  else {
    active.delete(e);
    tellTyping();
  }
  tell(key);
}

/** The turn these replies stand in has ended: whatever of them is still being written is drawn within
 *  {@link END_DRAIN_FRAMES} frames. */
export function revealDrain(keys: readonly string[]): void {
  for (const key of keys) {
    const e = entries.get(key);
    if (e === undefined || e.mode !== 'typing' || e.shown >= e.total) continue;
    if (e.drain === null) e.drain = END_DRAIN_FRAMES;
    active.add(e);
  }
  schedule();
}

/** How many characters of the reply to draw now, or null to draw it whole. */
export function revealShown(key: string): number | null {
  const e = entries.get(key);
  if (e === undefined || e.mode !== 'typing' || e.shown >= e.total) return null;
  return e.shown;
}

/** Of these replies (keys joined by spaces), the ones on the screen still being written, joined the same way; '' for
 *  none. A reply claimed in this very render and not yet drawn is not counted, so reading this never tears a render. */
export function revealTyping(keys: string): string {
  if (keys === '') return '';
  return keys.split(' ').filter((key) => entries.get(key)?.drawn === true && revealShown(key) !== null).join(' ');
}

function watch(key: string, cb: () => void): () => void {
  let set = watchers.get(key);
  if (set === undefined) {
    set = new Set();
    watchers.set(key, set);
  }
  set.add(cb);
  return () => {
    set!.delete(cb);
    if (set!.size === 0) watchers.delete(key);
  };
}

const quiet = (): (() => void) => () => undefined;

/** How many characters of an arrived reply to draw, or null for whole; redrawn once a frame while it is written. */
export function useRevealShown(key: string | null): number | null {
  const subscribe = useCallback((cb: () => void) => (key === null ? quiet() : watch(key, cb)), [key]);
  const read = useCallback(() => (key === null ? null : revealShown(key)), [key]);
  return useSyncExternalStore(subscribe, read, read);
}

/** Which of these replies (keys joined by spaces) are still being written; redrawn only when one starts or ends. */
export function useRevealTyping(keys: string): string {
  const subscribe = useCallback((cb: () => void) => {
    if (keys === '') return quiet();
    typingWatchers.add(cb);
    return () => { typingWatchers.delete(cb); };
  }, [keys]);
  const read = useCallback(() => revealTyping(keys), [keys]);
  return useSyncExternalStore(subscribe, read, read);
}

/* ------------------------------------------------------------------------------------------------
 * THE REPLIES A CHAT HAS SEEN
 * --------------------------------------------------------------------------------------------- */

/** How many replies a chat remembers beyond those it holds now (components/simple/LaneChat). */
export const SAY_KEYS_KEPT = 2_048;

/**
 * A chat notes the replies it holds now (the keys of every reply in its model, in order), so one it drew already is
 * never taken for one that just arrived. Returns the ones it had never seen: the ones that just arrived.
 *
 * BOUNDED, AND NEVER BY A REPLY THE CHAT HOLDS (the check of 20 Oct 2026: a trim of the oldest seen, held or not, let go
 * of replies the chat still drew once it held more than 2,048, and the next drawing took them for new and faded them in
 * again). Every reply the chat holds is remembered. Of the ones it no longer holds (turns that left the top as new ones
 * landed, which "Show earlier" brings back), the last {@link SAY_KEYS_KEPT} are remembered too; only older ones are let
 * go, oldest first, and only when something new came in. So a lane open all day remembers what its chat holds and at
 * most that many more, and a reply it drew comes back known.
 */
export function noteSaysSeen(seen: Set<string>, keys: readonly string[], kept = SAY_KEYS_KEPT): string[] {
  const fresh: string[] = [];
  for (const key of keys) {
    if (seen.has(key)) continue;
    seen.add(key);
    fresh.push(key);
  }
  if (fresh.length === 0 || seen.size <= kept) return fresh;
  /* Every key the chat holds is in `seen` now, so what is past them is the ones it no longer holds. */
  const held = new Set(keys);
  let over = seen.size - held.size - kept;
  for (const key of seen) {
    if (over <= 0) break;
    if (held.has(key)) continue;
    seen.delete(key);
    over -= 1;
  }
  return fresh;
}

/** How many replies the clock holds, for a test. */
export function revealHeldForTest(): number {
  return entries.size;
}

/** Let go of every reply and stop the clock, for a test. */
export function resetRevealsForTest(): void {
  entries.clear();
  active.clear();
  watchers.clear();
  typingWatchers.clear();
  if (frame !== 0) {
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
    clearTimeout(frame);
  }
  frame = 0;
  still = undefined;
}
