

import {
  createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties,
  type ReactNode, type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { CARD_MORE_WORDS, cardMoreOpen, rememberCardMore } from '../../lib/cardFold';
import { scrollerOf, scrollTopFor } from './dropdownView';
import css from './CardMore.module.css';

/** The places in the region, in the order they read. */
export const FOLD_SLOTS = ['words', 'asks', 'files'] as const;

/** Where a folded part reads: the note's own words, the form's own lines, or its files and the note's file name. */
export type FoldSlot = (typeof FOLD_SLOTS)[number];

interface CardFold {
  slots: Readonly<Record<FoldSlot, HTMLElement>>;
  /** A part says it is here; the answer takes it away again. */
  register: () => () => void;
  /** Where the card holds its own foot, or null. */
  setHost: (el: HTMLElement | null) => void;
}

const CardFoldContext = createContext<CardFold | null>(null);

/** Is this drawn in a card under its row in the inbox, where the fold holds? Off the inbox nothing folds or drops. */
export function useFolding(): boolean {
  return useContext(CardFoldContext) !== null;
}

/** A PART THAT FOLDS: under the card's More row in the inbox, where it stands everywhere else. Only wrap something
 *  that draws: a Fold says a part is there, and the row is drawn for it. */
export function Fold({ slot, children }: { slot: FoldSlot; children: ReactNode }): JSX.Element {
  const fold = useContext(CardFoldContext);
  const register = fold?.register;
  useLayoutEffect(() => (register === undefined ? undefined : register()), [register]);
  if (fold === null) return <>{children}</>;
  return createPortal(children, fold.slots[slot]);
}

/** WHERE THE CARD HOLDS ITS FOOT: drawn last in a card's own column, after its act, so the More row and what it opens
 *  stand on the card's own edges. Nothing outside the inbox's dropdown, and nothing at all while nothing folds. */
export function CardMoreHost(): JSX.Element | null {
  const fold = useContext(CardFoldContext);
  if (fold === null) return null;
  return <div ref={fold.setHost} className={css.host} data-card-more-host="" />;
}

/** The pause after which a fold that never told its end is ended anyway, in ms. */
const SETTLE_MS = 700;

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** OPEN OR CLOSE THE REGION IN PLACE: from its height and fade now (mid way, when a second press turns it back) to its
 *  height and fade then, and hidden once closed. Under Reduce Motion, at once. Answers the way to stop following it,
 *  which leaves it where it stands for the next move to start from. */
function slide(el: HTMLElement, open: boolean, done: () => void): () => void {
  const end = (): void => {
    el.removeAttribute('data-card-more-moving');
    el.style.height = '';
    el.style.opacity = '';
    el.hidden = !open;
  };
  if (reducedMotion()) {
    end();
    done();
    return () => undefined;
  }
  const from = el.hidden ? 0 : el.getBoundingClientRect().height;
  const fade = el.hidden ? '0' : window.getComputedStyle(el).opacity;
  el.hidden = false;
  el.setAttribute('data-card-more-moving', '');
  el.style.height = `${from}px`;
  el.style.opacity = fade;
  const to = open ? el.scrollHeight : 0;
  /* Read once, so the start is laid out before the end is set and the browser has two heights to move between. */
  void el.offsetHeight;
  el.style.height = `${to}px`;
  el.style.opacity = open ? '1' : '0';
  let live = true;
  const leave = (): void => {
    live = false;
    el.removeEventListener('transitionend', onEnd);
    window.clearTimeout(timer);
  };
  const finish = (): void => {
    if (!live) return;
    leave();
    end();
    done();
  };
  const onEnd = (event: TransitionEvent): void => {
    if (event.target === el && event.propertyName === 'height') finish();
  };
  el.addEventListener('transitionend', onEnd);
  const timer = window.setTimeout(finish, SETTLE_MS);
  return leave;
}

/** THE REGION OPENED IN SIGHT: when what he opened stands below the list's edge, the list moves just enough to show
 *  it, as the dropdown itself opens in sight (./dropdownView); a region taller than the list brings the row to the top. */
function bringIntoSight(foot: HTMLElement): void {
  const scroller = scrollerOf(foot);
  if (scroller === null) return;
  const top = scrollTopFor(scroller, foot);
  if (top === null) return;
  if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' });
  else scroller.scrollTop = top;
}

function Chevron(): JSX.Element {
  return (
    <svg className={css.chevron} viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" data-card-more-chevron="">
      <path d="M4.5 2.75 7.75 6 4.5 9.25" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The card's own edges, from the dropdown's edges: the row and what it opens stand between them, whatever kind drew
 *  the card. Read off the blocks the card draws (its left from the nearest of them, its right from the furthest), so a
 *  kind's own inset is followed rather than restated here, and a key that stands beside a label never sets the edge. */
interface Inset { start: number; end: number }

function useCardInset(box: RefObject<HTMLElement | null>, foot: RefObject<HTMLElement | null>, shown: boolean): Inset | null {
  const [inset, setInset] = useState<Inset | null>(null);
  useLayoutEffect(() => {
    const here = box.current;
    if (!shown || here === null) return undefined;
    const measure = (): void => {
      const edge = here.getBoundingClientRect();
      const blocks = [...here.querySelectorAll<HTMLElement>('p, li, button, textarea, input, h3, [data-ask-card], [data-note-door]')]
        .filter((el) => !foot.current?.contains(el) && el.getClientRects().length > 0 && el.getBoundingClientRect().width > 0);
      const left = Math.min(...blocks.map((el) => el.getBoundingClientRect().left));
      const right = Math.max(...blocks.map((el) => el.getBoundingClientRect().right));
      const at: Inset | null = blocks.length === 0 ? null : {
        start: Math.max(0, Math.round(left - edge.left)),
        end: Math.max(0, Math.round(edge.right - right)),
      };
      setInset((was) => (was !== null && at !== null && was.start === at.start && was.end === at.end ? was : at));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(here);
    return () => watch.disconnect();
  }, [box, foot, shown]);
  return inset;
}

/** THE FOLD UNDER ONE CARD, for its dropdown: the context its parts fold into, and the row and region at its foot,
 *  drawn where the card holds it when `hostAllowed` (the dropdown draws no note box under the card), else in place. */
export function useCardMore(memory: string, box: RefObject<HTMLElement | null>, hostAllowed = true): {
  fold: CardFold;
  foot: ReactNode;
} {
  const [count, setCount] = useState(0);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const register = useCallback(() => {
    setCount((n) => n + 1);
    return () => setCount((n) => n - 1);
  }, []);
  /* The places are made once, outside React's own drawing, so a part can be drawn into its place in the very frame the
   * card opens; the region takes them in as it mounts. */
  const [slots] = useState<Record<FoldSlot, HTMLElement>>(() => {
    const made = {} as Record<FoldSlot, HTMLElement>;
    for (const slot of FOLD_SLOTS) {
      const el = document.createElement('div');
      el.className = css.slot ?? '';
      el.setAttribute('data-card-more-slot', slot);
      made[slot] = el;
    }
    return made;
  });
  const fold = useMemo<CardFold>(() => ({ slots, register, setHost }), [slots, register, setHost]);
  const hosted = count > 0 && hostAllowed && host !== null;
  const drawn = <CardMoreFoot memory={memory} shown={count > 0} slots={slots} box={box} hosted={hosted} />;
  return { fold, foot: hosted ? createPortal(drawn, host) : drawn };
}

function CardMoreFoot({ memory, shown, slots, box, hosted }: {
  memory: string;
  shown: boolean;
  slots: Readonly<Record<FoldSlot, HTMLElement>>;
  box: RefObject<HTMLElement | null>;
  /** Drawn where the card holds it, on its edges already, so nothing is read off its blocks. */
  hosted: boolean;
}): JSX.Element {
  const [open, setOpen] = useState(() => cardMoreOpen(memory));
  const id = useId();
  const foot = useRef<HTMLDivElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const places = useRef<HTMLDivElement>(null);
  const inset = useCardInset(box, foot, shown && !hosted);
  /* The places go into the region once, in their reading order. */
  useLayoutEffect(() => {
    const at = places.current;
    if (at === null) return;
    for (const slot of FOLD_SLOTS) if (slots[slot].parentElement !== at) at.appendChild(slots[slot]);
  }, [slots]);
  /* OPEN OR CLOSED AS HE LEFT IT, from the first frame the row stands in; every change after that moves in place. */
  const drawn = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const el = region.current;
    if (el === null) return;
    if (!drawn.current) {
      el.hidden = !(open && shown);
      if (shown) drawn.current = true;
      return;
    }
    stop.current?.();
    stop.current = slide(el, open && shown, () => {
      stop.current = null;
      if (open && shown && foot.current !== null) bringIntoSight(foot.current);
    });
  }, [open, shown]);
  useLayoutEffect(() => () => { stop.current?.(); }, []);
  const toggle = (event: { currentTarget: HTMLButtonElement }): void => {
    /* FOLDED OVER THE KEYS: a control inside what folds away gives the keyboard to the row, never to the page. */
    if (open && region.current?.contains(document.activeElement) === true) event.currentTarget.focus({ preventScroll: true });
    rememberCardMore(memory, !open);
    setOpen(!open);
  };
  const style = inset === null ? undefined
    : ({ '--card-more-inset': `${inset.start}px`, '--card-more-inset-end': `${inset.end}px` } as CSSProperties);
  return (
    <div ref={foot} className={css.foot} data-card-more={shown ? (open ? 'open' : 'closed') : undefined} style={style}>
      {shown && (
        <button
          type="button"
          className={css.more}
          aria-expanded={open}
          aria-controls={id}
          aria-label={open ? CARD_MORE_WORDS.hide : CARD_MORE_WORDS.show}
          data-card-more-toggle=""
          onClick={(event) => { event.stopPropagation(); toggle(event); }}
        >
          <Chevron />
          <span className={css.word}>{CARD_MORE_WORDS.more}</span>
        </button>
      )}
      <div ref={region} id={id} className={css.region} data-card-more-region="">
        <div ref={places} className={css.places} />
      </div>
    </div>
  );
}

/** The provider a card's dropdown stands its parts in. */
export function CardFoldScope({ fold, children }: { fold: CardFold; children: ReactNode }): JSX.Element {
  return <CardFoldContext.Provider value={fold}>{children}</CardFoldContext.Provider>;
}
