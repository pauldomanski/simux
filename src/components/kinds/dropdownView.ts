

import { useLayoutEffect, type RefObject } from 'react';
import { unmarkCut } from '../../lib/cutMark';

/** The row's two lines, as the inbox marks them: its title and its quiet line under it. */
export const ROW_WORDS = 'data-row-words';
/** A block in the dropdown that only repeats its row: not drawn (KindDropdown.module.css). */
export const REPEAT_MARK = 'data-kind-repeat';
/** The row's quiet line while the dropdown says it whole: not drawn (KindDropdown.module.css). */
export const SAID_BELOW_MARK = 'data-kind-said-below';

/** How far from the list's edges the opened row stands, in points. */
export const IN_VIEW_MARGIN = 8;
/** How long the list keeps the opened row in sight while the dropdown is still growing, in milliseconds. */
export const FOLLOW_MS = 1_200;

/** The blocks of words a dropdown is read in. */
const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, dt, dd, figcaption';
/** Anything he presses or looks at, which is never a repeat and ends the head the rule reads. */
const DOORS = 'button, a, input, textarea, select, img, video, audio, iframe, [role="button"], [tabindex]';

/** Words, compared as words: one space, no cut mark, no closing stop, the same quotes. */
export function wordsKey(text: string | null | undefined): string {
  return unmarkCut((text ?? '').replace(/\s+/g, ' '))
    .replace(/[‘’]/g, '\'')
    .replace(/[“”]/g, '"')
    .replace(/[\s.!?:;,]+$/u, '')
    .trim();
}

/** Does `words` begin with `head` as whole words, and say more after it? */
function runsOnPast(words: string, head: string): boolean {
  if (head === '' || words.length <= head.length || !words.startsWith(head)) return false;
  return /^[\s.!?:;,'")\]]/u.test(words.slice(head.length));
}

/** The row's title and quiet line, where the inbox marked them, and null for a line it does not draw. */
function rowWords(row: Element): { title: HTMLElement | null; line: HTMLElement | null } {
  return {
    title: row.querySelector<HTMLElement>(`[${ROW_WORDS}="title"]`),
    line: row.querySelector<HTMLElement>(`[${ROW_WORDS}="line"]`),
  };
}

/**
 * MARK WHAT THE DROPDOWN WOULD SAY TWICE. Pure over the DOM: it sets and clears only its two marks, so React's own
 * attributes are never touched and a block React redraws is read again on the next pass. Answers whether the row's
 * line steps back.
 */
export function markRepeats(box: HTMLElement, row: Element): boolean {
  box.querySelectorAll(`[${REPEAT_MARK}]`).forEach((el) => { el.removeAttribute(REPEAT_MARK); });
  const said = rowWords(row);
  const title = wordsKey(said.title?.textContent);
  const line = wordsKey(said.line?.textContent);
  let lineSaidBelow = false;
  const firstDoor = box.querySelector(DOORS);
  for (const el of box.querySelectorAll<HTMLElement>(BLOCKS)) {
    /* Only the head: the words before the dropdown's first control. */
    if (firstDoor !== null && (firstDoor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) break;
    if (el.querySelector(DOORS) !== null || el.parentElement?.closest(`[${REPEAT_MARK}]`)) continue;
    const words = wordsKey(el.textContent);
    if (words === '') continue;
    const inList = el.tagName === 'LI';
    if (words === title) {
      el.setAttribute(REPEAT_MARK, '');
    } else if (line !== '' && words === line && !inList) {
      el.setAttribute(REPEAT_MARK, '');
    } else if (line !== '' && (words === line || runsOnPast(words, line))) {
      /* A list stays whole, and a paragraph that runs on says the line in its place. */
      lineSaidBelow = true;
    }
  }
  if (said.line !== null) {
    if (lineSaidBelow) said.line.setAttribute(SAID_BELOW_MARK, '');
    else said.line.removeAttribute(SAID_BELOW_MARK);
  }
  return lineSaidBelow;
}

/** The list that scrolls the row: the inbox's own, else the nearest box that scrolls. */
export function scrollerOf(row: Element): HTMLElement | null {
  const list = row.closest<HTMLElement>('[data-answer-rows]');
  if (list !== null) return list;
  for (let at = row.parentElement; at !== null; at = at.parentElement) {
    const flow = window.getComputedStyle(at).overflowY;
    if (flow === 'auto' || flow === 'scroll' || flow === 'overlay') return at;
  }
  return null;
}

/**
 * WHERE THE LIST STANDS SO THE WHOLE ROW IS IN SIGHT, or null when it already is. The least move that shows all of it
 * with a small margin; a row taller than the list brings its head to the top, never its foot, so he reads it from the
 * start. Never past either end of the list.
 */
export function scrollTopFor(scroller: HTMLElement, row: Element, margin = IN_VIEW_MARGIN): number | null {
  const view = scroller.getBoundingClientRect();
  const box = row.getBoundingClientRect();
  const top = view.top + scroller.clientTop;
  const height = scroller.clientHeight;
  if (height <= 0) return null;
  const bottom = top + height;
  let move = 0;
  if (box.height + margin * 2 > height) move = box.top - margin - top;
  else if (box.bottom + margin > bottom) move = box.bottom + margin - bottom;
  else if (box.top - margin < top) move = box.top - margin - top;
  if (Math.abs(move) < 1) return null;
  const most = Math.max(0, scroller.scrollHeight - height);
  const to = Math.min(most, Math.max(0, scroller.scrollTop + move));
  return Math.abs(to - scroller.scrollTop) < 1 ? null : Math.round(to);
}

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function glide(scroller: HTMLElement, top: number): void {
  const behavior: ScrollBehavior = reducedMotion() ? 'auto' : 'smooth';
  if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top, behavior });
  else scroller.scrollTop = top;
}

/** The dropdown in `box` opens in sight, and keeps its row in sight while it grows, until he moves the list. `whole`
 *  is what must be seen: the row the box opens under (a dropdown), or the box itself (a list opened inside a row). */
export function useOpensInSight(box: RefObject<HTMLElement | null>, whole: 'row' | 'self' = 'row', openKey?: string): void {
  useLayoutEffect(() => {
    /* A REMOUNT OF AN OPEN CARD DOES NOT GLIDE. Only the press that opens the row does: a card that mounts again while
     * its row stands open (a changed body remounts it) finds its key still held and stays where the list stands. */
    const remount = openKey !== undefined && claimOpen(openKey);
    const here = box.current;
    const row = (whole === 'self' ? here : here?.closest<HTMLElement>('[data-answer-row]')) ?? null;
    const release = (): void => { if (openKey !== undefined) releaseOpen(openKey); };
    if (remount) return release;
    if (here === null || here === undefined || row === null) return release;
    const scroller = scrollerOf(row);
    if (scroller === null) return release;
    let his = false;
    const bring = (): void => {
      if (his) return;
      const top = scrollTopFor(scroller, row);
      if (top !== null) glide(scroller, top);
    };
    bring();
    const mine = (): void => { his = true; };
    scroller.addEventListener('wheel', mine, { passive: true });
    scroller.addEventListener('touchmove', mine, { passive: true });
    let watch: ResizeObserver | null = typeof ResizeObserver === 'function' ? new ResizeObserver(bring) : null;
    watch?.observe(row);
    const done = window.setTimeout(() => { watch?.disconnect(); watch = null; }, FOLLOW_MS);
    return () => {
      window.clearTimeout(done);
      watch?.disconnect();
      scroller.removeEventListener('wheel', mine);
      scroller.removeEventListener('touchmove', mine);
      release();
    };
  }, [box, whole, openKey]);
}

/* The rows that stand open, by key. A cleanup lets go after a tick, so a remount in the same commit finds the key held
 * and a real close frees it. */
const openRows = new Map<string, ReturnType<typeof setTimeout> | null>();
function claimOpen(key: string): boolean {
  if (!openRows.has(key)) { openRows.set(key, null); return false; }
  const timer = openRows.get(key);
  if (timer !== null && timer !== undefined) clearTimeout(timer);
  openRows.set(key, null);
  return true;
}
function releaseOpen(key: string): void {
  openRows.set(key, setTimeout(() => { openRows.delete(key); }, 0));
}
/** For tests: forget every held row. */
export function resetOpenRows(): void {
  openRows.forEach((timer) => { if (timer !== null) clearTimeout(timer); });
  openRows.clear();
}

/** The dropdown in `box` never repeats its row: read before the first paint and again whenever its words change. */
export function useSaysItOnce(box: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const here = box.current;
    const row = here?.closest('[data-answer-row]') ?? null;
    if (here === null || here === undefined || row === null) return undefined;
    markRepeats(here, row);
    const watch = typeof MutationObserver === 'function'
      ? new MutationObserver(() => { markRepeats(here, row); })
      : null;
    watch?.observe(here, { childList: true, subtree: true, characterData: true });
    return () => {
      watch?.disconnect();
      rowWords(row).line?.removeAttribute(SAID_BELOW_MARK);
    };
  }, [box]);
}
