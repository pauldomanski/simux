

import { useLayoutEffect, type RefObject } from 'react';
import { keepNotePlace, noteKey, notePlace, type NoteOf } from '../../lib/notePlace';

/** How long a place is tried for while what it names is still coming, in ms. */
export const STAGE_KEEP_TRY_MS = 2_400;

/** An element's place in a root's tree: the child index at each step down, joined with dots. Null for one outside. */
export function placeIn(root: Element, el: Element): string | null {
  const steps: number[] = [];
  let at: Element | null = el;
  while (at !== null && at !== root) {
    const parent: Element | null = at.parentElement;
    if (parent === null) return null;
    steps.unshift(Array.prototype.indexOf.call(parent.children, at) as number);
    at = parent;
  }
  return at === root ? steps.join('.') : null;
}

/** The element at a place in a root's tree, or null when the tree does not hold it (yet). */
export function atPlace(root: Element, place: string): Element | null {
  if (place === '') return root;
  let at: Element | null = root;
  for (const step of place.split('.')) {
    const index = Number(step);
    if (at === null || !Number.isInteger(index)) return null;
    at = at.children[index] ?? null;
  }
  return at;
}

/**
 * KEEP AND PUT BACK the scroll and the media second of whatever stands in the sheet's body, for the note `of`. `sentinel`
 * is a hidden element of the note's own drawing; its parent, the sheet's body, is what is listened on.
 */
export function useStageKeeper(sentinel: RefObject<HTMLElement | null>, of: NoteOf | null): void {
  const key = of === null ? null : noteKey(of);
  useLayoutEffect(() => {
    const root = sentinel.current?.parentElement ?? null;
    if (root === null || of === null) return undefined;
    const kept = notePlace(of);
    let scroll = kept.scroll ?? null;
    let second = kept.second ?? null;
    let moved = false;
    let putting = false;

    const onScroll = (event: Event): void => {
      const el = event.target;
      if (putting || !(el instanceof Element) || el === root || !root.contains(el)) return;
      const place = placeIn(root, el);
      if (place !== null) keepNotePlace(of, { scroll: { place, top: el.scrollTop } }, true);
    };
    const onTime = (event: Event): void => {
      const el = event.target;
      if (!(el instanceof HTMLMediaElement) || !root.contains(el) || second !== null) return;
      const place = placeIn(root, el);
      if (place !== null && Number.isFinite(el.currentTime)) keepNotePlace(of, { second: { place, at: el.currentTime } }, true);
    };
    const onReady = (event: Event): void => {
      const el = event.target;
      if (second === null || !(el instanceof HTMLMediaElement) || placeIn(root, el) !== second.place) return;
      const at = second.at;
      second = null;
      try {
        if (Number.isFinite(at) && at > 0) el.currentTime = at;
      } catch {
        /* A film that cannot seek yet starts at its top, as before. */
      }
    };
    const onHand = (): void => { moved = true; };

    root.addEventListener('scroll', onScroll, true);
    root.addEventListener('timeupdate', onTime, true);
    root.addEventListener('loadedmetadata', onReady, true);
    root.addEventListener('wheel', onHand, { capture: true, passive: true });
    root.addEventListener('keydown', onHand, true);
    root.addEventListener('pointerdown', onHand, true);

    /* A FILM ALREADY STANDING (its data was in hand before this frame) is put back at once. */
    if (second !== null) {
      const el = atPlace(root, second.place);
      if (el instanceof HTMLMediaElement && el.readyState >= 1) onReady({ target: el } as unknown as Event);
    }

    /* THE SCROLL, put back once its element stands and is tall enough to reach it. */
    const began = Date.now();
    let frame = 0;
    const put = (): void => {
      frame = 0;
      if (scroll === null || moved) return;
      const el = atPlace(root, scroll.place);
      if (el !== null && el.scrollHeight - el.clientHeight >= scroll.top - 1) {
        putting = true;
        el.scrollTop = scroll.top;
        putting = false;
        if (Math.abs(el.scrollTop - scroll.top) <= 1) {
          scroll = null;
          return;
        }
      }
      if (Date.now() - began < STAGE_KEEP_TRY_MS) frame = window.requestAnimationFrame(put);
    };
    put();

    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      root.removeEventListener('scroll', onScroll, true);
      root.removeEventListener('timeupdate', onTime, true);
      root.removeEventListener('loadedmetadata', onReady, true);
      root.removeEventListener('wheel', onHand, true);
      root.removeEventListener('keydown', onHand, true);
      root.removeEventListener('pointerdown', onHand, true);
      /* The film he leaves: its second as it stands now, the moment it goes. */
      for (const media of Array.from(root.querySelectorAll('video, audio'))) {
        const place = placeIn(root, media);
        if (place !== null && media instanceof HTMLMediaElement && Number.isFinite(media.currentTime) && media.currentTime > 0) {
          keepNotePlace(of, { second: { place, at: media.currentTime } }, true);
        }
      }
    };
    /* Once per note: the same note drawn again keeps its listeners. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
