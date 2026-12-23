


import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../store/useStore';
import css from './TipLayer.module.css';
import { TIP_ON_STRIP } from '../lib/tips';
import { SAFE_USAGE_ATTR, SAFE_VIEW_ATTR } from '../lib/safeView';

const GAP = 6;
const MARGIN = 8;
const INSTRUMENT_STRIP = [
  '[data-status-strip]',
  'footer[data-dmux-band] > [data-band-drops]',
  '[data-estate-instrument]',
].join(', ');

type Tip = { text: string; anchor: Element };

export default function TipLayer() {
  const on = useStore((s) => s.tooltips);
  const [tipState, setTip] = useState<Tip | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);

  const hide = useCallback(() => setTip(null), []);

  useEffect(() => {
    if (!on) {
      setTip(null);
      return undefined;
    }
    const over = (e: MouseEvent) => {
      const el = (e.target as Element | null)?.closest?.('[data-tip]') ?? null;
      const text = el?.getAttribute('data-tip');
      /* SAFE VIEW (lib/safeView): a usage reading's tip says its figures, so while the view is on none speaks. */
      const safeHidden = el !== null && document.documentElement.hasAttribute(SAFE_VIEW_ATTR) && el.closest(`[${SAFE_USAGE_ATTR}]`) !== null;
      if (!el || !text || safeHidden || (el.closest(INSTRUMENT_STRIP) && !el.hasAttribute(TIP_ON_STRIP))) {
        setTip(null);
        return;
      }
      setTip((prev) => (prev && prev.anchor === el && prev.text === text ? prev : { text, anchor: el }));
    };
    const out = (e: MouseEvent) => {
      const to = e.relatedTarget as Element | null;
      setTip((prev) => {
        if (!prev) return prev;
        if (to && (prev.anchor.contains(to) || to.closest?.('[data-tip]') === prev.anchor)) {
          return prev;
        }
        return null;
      });
    };
    document.addEventListener('mouseover', over);
    document.addEventListener('mouseout', out);
    document.addEventListener('mousedown', hide);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      document.removeEventListener('mouseover', over);
      document.removeEventListener('mouseout', out);
      document.removeEventListener('mousedown', hide);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [on, hide]);

  /* Placement runs after render, off the real boxes: centered on the anchor,
   * bottom edge GAP above the anchor's top, clamped inside the viewport. When
   * the anchor is flush under the window's top there is no room above; the box
   * flips below rather than being drawn clipped, which keeps "above, naturally"
   * the rule and clipping the exception. */
  useEffect(() => {
    const box = boxRef.current;
    if (!box || !tipState) return;
    const anchor = tipState.anchor.getBoundingClientRect();
    const self = box.getBoundingClientRect();
    const left = Math.max(
      MARGIN,
      Math.min(anchor.left + anchor.width / 2 - self.width / 2, window.innerWidth - self.width - MARGIN),
    );
    const above = anchor.top - GAP - self.height;
    const top = above >= MARGIN ? above : anchor.bottom + GAP;
    box.style.left = `${Math.round(left)}px`;
    box.style.top = `${Math.round(top)}px`;
    /* THE POINTER UNDER OR OVER THE TIP (the full look, tile 9 of the nine screens, passed 8 Oct 2026 at 03:53Z): the
     * tip's small arrow points at the anchor's middle from whichever side the tip took. Placement only; the words and
     * the layer's rules are unchanged. */
    box.dataset.side = above >= MARGIN ? 'above' : 'below';
    box.style.setProperty('--tip-ax', `${Math.round(anchor.left + anchor.width / 2 - left)}px`);
  }, [tipState]);

  if (!on || !tipState) return null;
  return (
    <div ref={boxRef} className={css.tip} role="presentation" data-tip-layer>
      {tipState.text}
    </div>
  );
}
