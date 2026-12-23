

import { useEffect, useState } from 'react';

/** The bar's measured box, in window points. */
export interface Box { top: number; bottom: number; height: number }
export interface AssistantSpace { height: number; foot: number }

/** Her line fills the bar card's box; absent layout leaves the quiet line's fallback in place. */
export function assistantBarSpace(card: Box | null, railBottom: number): AssistantSpace | null {
  if (card === null) return null;
  const { height, bottom } = card;
  if (!(height > 0) || ![height, bottom, railBottom].every(Number.isFinite)) return null;
  return { height: Math.round(height * 2) / 2, foot: Math.max(0, Math.round((railBottom - bottom) * 2) / 2) };
}

/** Read the real bar card, keeping her quiet line level with it. */
export function readAssistantBar(rail: Element | null): AssistantSpace | null {
  if (rail === null || typeof document === 'undefined') return null;
  const strip = document.querySelector('footer[data-dmux-band] [data-status-strip]');
  if (strip === null) return null;
  return assistantBarSpace((strip.parentElement ?? strip).getBoundingClientRect(), rail.getBoundingClientRect().bottom);
}

/** Follow the dock's size changes without letting a growing message box enlarge her. */
export function useAssistantBar(rail: () => Element | null): AssistantSpace | null {
  const [space, setSpace] = useState<AssistantSpace | null>(null);
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const next = readAssistantBar(rail());
      setSpace((was) => (was?.height === next?.height && was?.foot === next?.foot ? was : next));
    };
    const soon = () => {
      if (frame === 0 && typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(read);
      else if (frame === 0) read();
    };
    read();
    window.addEventListener('resize', soon);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(soon);
    const watch = () => {
      ro?.disconnect();
      const dock = document.querySelector('footer[data-dmux-band]');
      const r = rail();
      if (r !== null) ro?.observe(r);
      if (dock !== null) {
        ro?.observe(dock);
        dock.querySelectorAll('[data-status-strip]').forEach((el) => ro?.observe(el.parentElement ?? el));
      }
    };
    watch();
    /* The dock publishes `--dock-band` on the root as its band changes; that is a style change on the root, and the dock
     * mounting or leaving is a child change, so both say "look again". */
    /* ONLY A CHANGE OF THE BAND ITSELF says look again: the root's style is written for other reasons all the time,
     * and each of those used to re-arm every observer and re-read two boxes. */
    let band = document.documentElement.style.getPropertyValue('--dock-band');
    const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => {
      const now = document.documentElement.style.getPropertyValue('--dock-band');
      if (now === band) return;
      band = now;
      watch();
      soon();
    });
    mo?.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    return () => {
      if (frame !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
      window.removeEventListener('resize', soon);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [rail]);
  return space;
}
