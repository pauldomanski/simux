

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** The line height to judge by where the page does not say a number (the working line's 20 point lines). */
export const WORKING_LINE_PX = 20;

/** Does an element's text take two lines? Judged by its drawn height against its own line height. */
export function takesTwoLines(el: HTMLElement): boolean {
  const lh = Number.parseFloat(getComputedStyle(el).lineHeight);
  const line = Number.isFinite(lh) && lh > 0 ? lh : WORKING_LINE_PX;
  return el.getBoundingClientRect().height >= line * 1.5;
}

/**
 * Put `ref` on the words' box, whose LAST child holds the current words (the old words, while they roll out, come before
 * it). `held` is true from the first time those words took two lines until the node goes.
 */
export function useHoldTwo(words: string): { ref: RefObject<HTMLSpanElement>; held: boolean } {
  const ref = useRef<HTMLSpanElement>(null);
  const [held, setHeld] = useState(false);
  useLayoutEffect(() => {
    if (held) return;
    const now = ref.current?.lastElementChild;
    if (now instanceof HTMLElement && takesTwoLines(now)) setHeld(true);
  }, [words, held]);
  return { ref, held };
}
