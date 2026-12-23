

import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent,
  type PointerEvent as ReactPointerEvent, type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import {
  browserTabName, browserTabsByRecency, type BrowserTab, type BrowserTabs, type ClosedBrowserTab,
} from '../../../lib/browserTabs';
import {
  cardLeft, dropIndex, fadeMask, layoutRow, listMatches, siteWords, tabLook, TAB_ROW, type RowLayout,
} from '../../../lib/tabRowLayout';
import { useTip } from '../../../lib/tips';
import { GreyGlobe, TabFavicon } from './TabFavicon';
import css from './TabRow.module.css';

/** The row's words: its name for a screen reader, each close key's, and every word its keys, list and card say. None
 *  carries a hyphen, a dash or an ellipsis. */
export const TAB_ROW_WORDS = {
  row: 'Pages in this browser',
  close: (name: string) => `Close ${name}`,
  newTab: 'New Tab',
  search: 'Search tabs',
  plus: 'New tab',
  openTabs: 'Open tabs',
  closedTabs: 'Recently closed',
  /** A tab closed lately, as its button is named (ask 0add57). */
  reopen: (name: string) => `Reopen ${name}`,
  none: 'No tabs found',
  /** The line a sleeping tab's hover card adds (slice 4, one live page per tab): plain words for what pressing it does. */
  sleeping: 'Asleep to save memory. It reloads when you open it.',
} as const;

/** THE HOVER CARD STANDS (the lead's call 2). False is the lead's alternative: no card, and each tab's whole name is its
 *  tip. One line. */
export const TAB_HOVER_CARD = true;

/** Where the tab list may draw now (see NOTHING STANDS OVER A LIVE PAGE): over the page's place, held as its picture; as
 *  a band of this row; or toward the chat. */
export type TabListWhere = 'over' | 'band' | 'chat';
/** Where the hover card may draw now: over the page's place, held as its picture, or above its tab. */
export type TabCardWhere = 'over' | 'above';
/** What the body grants the list and the card now; null while it is not granted (not asked, or the picture still on its
 *  way, or the commit that hides the view not yet past). */
export interface TabRowHold { list: TabListWhere | null; card: TabCardWhere | null }
export type TabRowHolder = 'tabs' | 'card';

export interface TabRowProps {
  tabs: BrowserTabs;
  /** The shown tab's live page: the record's address ('' while a New Tab is shown). */
  address: string;
  onShow: (id: string) => void;
  onClose: (id: string) => void;
  /** Can the last tab be closed here, emptying the browser? Absent: yes. */
  lastClosable?: boolean;
  /** The tabs closed lately, newest first (lib/browserTabs `useClosedBrowserTabs`). Absent: none. */
  closed?: readonly ClosedBrowserTab[];
  /** The plus: a New Tab at the end. Absent: no plus is drawn. */
  onNew?: () => void;
  /** A tab dropped at a new place in the row. */
  onMove?: (id: string, to: number) => void;
  /** A tab closed lately, chosen in the list. */
  onReopen?: (key: string) => void;
  /** THE HELD PICTURE ROUTE (see the header): what the body grants, and the asks. Absent: nothing live to hold. */
  hold?: TabRowHold;
  onHold?: (by: TabRowHolder) => void;
  onRelease?: (by: TabRowHolder) => void;
}

/** Does the row stand for these tabs? From one tab, where the last page can be emptied from here; else from two. */
export function tabRowStands(tabs: BrowserTabs, lastClosable = true): boolean {
  return tabs.tabs.length >= (lastClosable ? 1 : 2);
}

/** A tab's page now: the record's address for the shown tab, its own for the rest. */
function pageOf(tab: BrowserTab, shown: boolean, address: string): string {
  return shown && address !== '' ? address : tab.address;
}

/** How many tabs wear a number: Command 1 to 8 pick the first eight, Command 9 the last (lib/pageTabKeys). */
const TAB_NUM_MAX = 8;
/** What the number takes in front of the favicon and the title: its 6 points of figure (10 point mono) and 6 of margin. */
const TAB_NUM_SHIFT = 12;

/** A tab's name in the row: its page's title or address in words (lib/browserTabs `browserTabName`), or New Tab for a tab
 *  with no page. `address` is the record's, the shown tab's live page. */
export function tabRowName(tab: BrowserTab, shown: boolean, address: string): string {
  const page = pageOf(tab, shown, address);
  return page === '' ? TAB_ROW_WORDS.newTab : browserTabName(page, tab.title ?? '');
}

/* ---------- the glyphs, as the demo draws them ---------- */

const CHEVRON = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M4.6 6.4 8 9.8l3.4-3.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const PLUS = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M8 4.25v7.5M4.25 8h7.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);
const CROSS = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);
const SEARCH = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
    <circle cx="7" cy="7" r="4.4" />
    <path d="M10.3 10.3 13.6 13.6" />
  </svg>
);

/* ---------- a title's natural width, measured once in the row's own face ---------- */

const widths = new Map<string, number>();
let meter: HTMLSpanElement | null = null;
function textWidth(text: string): number {
  const known = widths.get(text);
  if (known !== undefined) return known;
  if (typeof document === 'undefined') return 0;
  if (meter === null || !meter.isConnected) {
    meter = document.createElement('span');
    meter.className = css.meter;
    meter.setAttribute('aria-hidden', 'true');
    document.body.appendChild(meter);
  }
  meter.textContent = text;
  const w = meter.getBoundingClientRect().width;
  widths.set(text, w);
  return w;
}

/** Reduce Motion, as the system says it now. */
function reduceMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** What the row drew for each tab last, for a tab that closes or a tab that opens. */
interface Drawn { x: number; w: number; name: string; page: string }

/** A tab sliding away after its close: drawn as it last stood, its width going to nothing, with no mark of a tab. */
interface Ghost extends Drawn { id: string; until: number }

export function TabRow({
  tabs, address, onShow, onClose, lastClosable = true, closed = [], onNew, onMove, onReopen, hold, onHold, onRelease,
}: TabRowProps): JSX.Element | null {
  const tip = useTip();
  const rowRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLButtonElement>(null);

  /* THE ROW'S WIDTH, measured as it lays out and on every resize. */
  const [stripW, setStripW] = useState(0);
  useLayoutEffect(() => {
    const el = stripRef.current;
    if (el === null) return undefined;
    const read = (): void => setStripW(el.clientWidth);
    read();
    const Observer = (window as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    if (Observer !== undefined) {
      const watch = new Observer(read);
      watch.observe(el);
      return () => watch.disconnect();
    }
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, []);

  const ids = useMemo(() => tabs.tabs.map((t) => t.id), [tabs]);
  const byId = useMemo(() => new Map(tabs.tabs.map((t) => [t.id, t])), [tabs]);

  /* HOVER, PRESS AND DRAG. */
  const [hover, setHover] = useState<string | null>(null);
  const press = useRef<{ id: string; x0: number; tx: number; pid: number } | null>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; order: string[] } | null>(null);
  const middle = useRef<string | null>(null);
  /* Each tab's width, held after a close by the pointer until the pointer leaves the row. */
  const [frozen, setFrozen] = useState<Map<string, number> | null>(null);
  const scroll = useRef(0);
  const [, setScrollTick] = useState(0);
  const noReveal = useRef(false);

   
  const [listWant, setListWant] = useState(false);
  const [cardWant, setCardWant] = useState<string | null>(null);
  /* The card fading out as the pointer leaves, as the demo's does; the page is given back once it is gone. */
  const [cardLeaving, setCardLeaving] = useState(false);
  const cardTimer = useRef<number | undefined>(undefined);
  const fadeTimer = useRef<number | undefined>(undefined);
  const free = onHold === undefined;
  const listWhere: TabListWhere | null = listWant ? (free ? 'over' : hold?.list ?? null) : null;
  const cardWhere: TabCardWhere | null = TAB_HOVER_CARD && cardWant !== null ? (free ? 'over' : hold?.card ?? null) : null;

  /* TABS THAT OPEN AND TABS THAT CLOSE, read as the list changes, in the same render (React's own pattern for state
   * derived from the last render): a tab new since the last list is drawn first at no width where it will stand, then
   * slides open; a tab gone is kept, with no mark of a tab, where it stood while its width slides to nothing. */
  const drawn = useRef(new Map<string, Drawn>());
  const jumpNext = useRef(false);
  const lastLayout = useRef<RowLayout | null>(null);
  const [seen, setSeen] = useState(tabs);
  const [entering, setEntering] = useState<ReadonlyMap<string, number>>(new Map());
  const [ghosts, setGhosts] = useState<readonly Ghost[]>([]);
  const [domOrder, setDomOrder] = useState<readonly string[]>(ids);
  if (seen !== tabs) {
    const before = new Set(seen.tabs.map((t) => t.id));
    const now = new Set(ids);
    /* A WHOLE NEW LIST (a restart's tabs, a browser put back): nothing slides, it is laid out at once. */
    const fresh = ids.every((id) => !before.has(id));
    if (fresh) jumpNext.current = true;
    const still = !reduceMotion() && !fresh;
    const prior = lastLayout.current;
    const opening = new Map<string, number>();
    if (still && prior !== null) {
      ids.forEach((id, at) => {
        if (before.has(id)) return;
        opening.set(id, at < prior.xs.length ? prior.xs[at] : Math.max(0, prior.total - TAB_ROW.overlap));
      });
    }
    const gone: Ghost[] = [];
    if (still) {
      for (const id of before) {
        if (now.has(id)) continue;
        const was = drawn.current.get(id);
        if (was !== undefined) gone.push({ ...was, id, until: Date.now() + TAB_ROW.slideMs + 40 });
      }
    }
    setSeen(tabs);
    if (opening.size > 0) setEntering(opening);
    if (gone.length > 0) setGhosts((g) => [...g.filter((x) => !now.has(x.id)), ...gone]);
    const ghostIds = new Set([...ghosts.map((g) => g.id), ...gone.map((g) => g.id)]);
    setDomOrder((order) => [...order.filter((id) => now.has(id) || ghostIds.has(id)), ...ids.filter((id) => !order.includes(id))]);
    if (frozen !== null) {
      const kept = new Map([...frozen].filter(([id]) => now.has(id)));
      if (kept.size !== frozen.size) setFrozen(kept);
    }
  }

  /* THE ORDER HE SEES: the list's, or the drag's while he carries a tab. */
  const order = drag !== null ? drag.order.filter((id) => byId.has(id)) : ids;
  const ordered = order.map((id) => byId.get(id)!).filter(Boolean);
  const shownAt = ordered.findIndex((t) => t.id === tabs.shown);
  const held = frozen === null ? undefined : ordered.map((t) => frozen.get(t.id));
  const lastShown = useRef<string | null>(null);
  const lastCount = useRef(0);
  const lastWidth = useRef(0);
  const reveal = !noReveal.current
    && (tabs.shown !== lastShown.current || ordered.length > lastCount.current || stripW !== lastWidth.current);
  const layout = layoutRow(stripW, ordered.length, shownAt, scroll.current, reveal, held);
  const indexOf = new Map(ordered.map((t, i) => [t.id, i]));

  /* A layout that should jump, not slide (the first, a resize, the wheel, a whole new list): the row's transitions are held
   * for one frame. */
  const jump = useRef(true);
  if (stripW !== lastWidth.current || jumpNext.current) jump.current = true;
  jumpNext.current = false;
  const instant = useRef(false);

  useLayoutEffect(() => {
    scroll.current = layout.scroll;
    lastShown.current = tabs.shown;
    lastCount.current = ordered.length;
    lastWidth.current = stripW;
    noReveal.current = false;
    lastLayout.current = layout;
    const next = new Map<string, Drawn>();
    ordered.forEach((tab, i) => {
      const shown = tab.id === tabs.shown;
      next.set(tab.id, { x: layout.xs[i], w: layout.ws[i], name: tabRowName(tab, shown, address), page: pageOf(tab, shown, address) });
    });
    drawn.current = next;
    const root = rowRef.current;
    if (root !== null && (jump.current || reduceMotion())) {
      root.classList.add(css.noanim);
      void root.offsetWidth;
      root.classList.remove(css.noanim);
    }
    jump.current = false;
    if (root !== null && instant.current) {
      instant.current = false;
      root.classList.add(css.instant);
      const lift = (): void => { root.classList.remove(css.instant); };
      if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(() => window.requestAnimationFrame(lift));
      else window.setTimeout(lift, 32);
    }
  });

  /* A TAB THAT OPENS: drawn at no width in one commit, then at its own in the next, so it slides open. */
  useLayoutEffect(() => {
    if (entering.size === 0) return;
    void rowRef.current?.offsetWidth;
    setEntering(new Map());
  }, [entering]);

  /* A TAB THAT CLOSED goes once its slide is over; the document's order then follows the row's, so the keyboard and a
   * screen reader meet the tabs in the order he sees (moved only after the slides, so no slide is cut short). */
  useEffect(() => {
    if (ghosts.length === 0) return undefined;
    const wait = Math.max(0, Math.min(...ghosts.map((g) => g.until)) - Date.now());
    const timer = window.setTimeout(() => setGhosts((g) => g.filter((x) => x.until > Date.now())), wait + 5);
    return () => window.clearTimeout(timer);
  }, [ghosts]);
  useEffect(() => {
    if (drag !== null) return undefined;
    const want = [...ids, ...ghosts.map((g) => g.id)];
    if (want.length === domOrder.length && want.every((id, i) => domOrder[i] === id)) return undefined;
    const timer = window.setTimeout(() => setDomOrder(want), ghosts.length > 0 ? TAB_ROW.slideMs + 50 : TAB_ROW.slideMs + 40);
    return () => window.clearTimeout(timer);
  }, [ids, ghosts, domOrder, drag]);

  /* THE WHEEL AND THE TRACKPAD scroll a row past its floor; a listener of its own, not passive, so the page never scrolls. */
  const layoutNow = useRef(layout);
  layoutNow.current = layout;
  useEffect(() => {
    const el = viewportRef.current;
    if (el === null) return undefined;
    const wheel = (event: WheelEvent): void => {
      const now = layoutNow.current;
      if (now.maxScroll <= 0) return;
      event.preventDefault();
      const d = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      scroll.current = Math.min(now.maxScroll, Math.max(0, scroll.current + d));
      noReveal.current = true;
      jump.current = true;
      setCardWant(null);
      setScrollTick((n) => n + 1);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  /* THE HOVER CARD'S CLOCK (see the header): the half second's rest, then the body's hold; it follows the pointer from tab
   * to tab while it is up; it goes a moment after the pointer leaves the tabs. */
  const release = useRef(onRelease);
  release.current = onRelease;
  const askHold = useRef(onHold);
  askHold.current = onHold;
  const cardUp = useRef<string | null>(null);
  cardUp.current = cardWant;
  const pointTo = useCallback((id: string | null) => {
    setHover(id);
    window.clearTimeout(cardTimer.current);
    if (!TAB_HOVER_CARD) return;
    if (id === null) {
      cardTimer.current = window.setTimeout(() => {
        if (cardUp.current === null) return;
        setCardLeaving(true);
        fadeTimer.current = window.setTimeout(() => {
          setCardLeaving(false);
          setCardWant(null);
          release.current?.('card');
        }, TAB_ROW.cardFadeMs);
      }, TAB_ROW.cardHideMs);
      return;
    }
    if (cardUp.current !== null) {
      /* Back on a tab while the card fades: it stays, on this tab, and nothing is asked again. */
      window.clearTimeout(fadeTimer.current);
      setCardLeaving(false);
      setCardWant(id);
      return;
    }
    cardTimer.current = window.setTimeout(() => {
      setCardWant(id);
      askHold.current?.('card');
    }, TAB_ROW.cardDelayMs);
  }, []);
  const dropCard = useCallback(() => {
    window.clearTimeout(cardTimer.current);
    window.clearTimeout(fadeTimer.current);
    if (cardUp.current !== null) release.current?.('card');
    setCardLeaving(false);
    setCardWant(null);
  }, []);
  useEffect(() => () => { window.clearTimeout(cardTimer.current); window.clearTimeout(fadeTimer.current); }, []);

  /* THE LIST opens and closes (see the header). */
  const openList = useCallback(() => {
    window.clearTimeout(cardTimer.current);
    window.clearTimeout(fadeTimer.current);
    setCardLeaving(false);
    setCardWant(null);
    setHover(null);
    setListWant(true);
    askHold.current?.('tabs');
  }, []);
  const closeList = useCallback((searchTakesKeyboard: boolean) => {
    setListWant(false);
    release.current?.('tabs');
    if (searchTakesKeyboard) {
      searchRef.current?.focus({ preventScroll: true });
      return;
    }
    /* The list's field held the keyboard: the sheet takes it back, so its Escape still folds it. */
    const at = document.activeElement;
    if (at instanceof HTMLElement && at.closest('[data-browser-tabs-list]') !== null) {
      const sheet = rowRef.current?.closest<HTMLElement>('[role="dialog"]') ?? null;
      if (sheet !== null) sheet.focus({ preventScroll: true });
      else at.blur();
    }
  }, []);
  const listOpen = useRef(listWant);
  listOpen.current = listWant;
  /* A press on the search key acts on the press; the click that follows it is that press's, not a second one. */
  const pressedSearch = useRef(0);

  /* A PRESS ON A TAB hands the keyboard to the sheet, as Chrome hands it to the page, so a ring or a field left open by
   * the keyboard does not linger through pointer use; the list keeps it while it is open. */
  const letGoFocus = useCallback(() => {
    const at = document.activeElement;
    const body = rowRef.current?.closest<HTMLElement>('[data-lane-stage-web]') ?? rowRef.current;
    if (!(at instanceof HTMLElement) || body === null || !body.contains(at)) return;
    const sheet = at.closest<HTMLElement>('[role="dialog"]');
    if (sheet !== null && sheet !== at && !sheet.hasAttribute('data-browser-tabs-list')) sheet.focus({ preventScroll: true });
    else at.blur();
  }, []);

  const closeTab = useCallback((id: string, byPointer: boolean) => {
    if (byPointer) {
      const kept = new Map(frozen ?? []);
      ordered.forEach((t, i) => { if (!kept.has(t.id)) kept.set(t.id, layout.ws[i]); });
      setFrozen(kept);
      noReveal.current = true;
    }
    if (hover === id) setHover(null);
    dropCard();
    instant.current = true;
    onClose(id);
  }, [frozen, ordered, layout.ws, hover, dropCard, onClose]);

  const down = (event: ReactPointerEvent<HTMLDivElement>, id: string): void => {
    if (event.button === 1) {
      event.preventDefault();
      middle.current = id;
      return;
    }
    if (event.button !== 0) return;
    event.preventDefault();
    letGoFocus();
    dropCard();
    if (tabs.shown !== id) instant.current = true;
    onShow(id);
    press.current = { id, x0: event.clientX, tx: layout.xs[indexOf.get(id) ?? 0] ?? 0, pid: event.pointerId };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* a pointer the engine will not capture */
    }
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const p = press.current;
    if (p === null || event.pointerId !== p.pid || onMove === undefined) return;
    const dx = event.clientX - p.x0;
    if (drag === null && Math.abs(dx) < TAB_ROW.dragStart) return;
    const now = drag?.order ?? ids;
    const at = now.indexOf(p.id);
    if (at < 0) return;
    const w = layout.ws[at] ?? 0;
    const x = Math.min(Math.max(p.tx + dx, 0), Math.max(0, layout.total - w));
    const best = dropIndex(layout.xs, layout.ws, at, x);
    let nextOrder = now;
    if (best !== at) {
      nextOrder = [...now];
      nextOrder.splice(at, 1);
      nextOrder.splice(best, 0, p.id);
    }
    if (drag === null) {
      setHover(null);
      dropCard();
    }
    setDrag({ id: p.id, x, order: nextOrder });
  };
  const up = (event: ReactPointerEvent<HTMLDivElement>, id: string): void => {
    if (event.button === 1) {
      if (middle.current === id) {
        middle.current = null;
        closeTab(id, true);
      }
      return;
    }
    const p = press.current;
    if (p === null || event.pointerId !== p.pid) return;
    press.current = null;
    if (drag !== null) {
      const to = drag.order.indexOf(drag.id);
      setDrag(null);
      noReveal.current = false;
      if (to >= 0) onMove?.(drag.id, to);
    }
  };

  /* THE ARROWS, HOME AND END move along the row, as a tab list's keys do. */
  const tabKey = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const i = ordered.findIndex((t) => t.id === tabs.shown);
    if (i < 0) return;
    let k = -1;
    if (event.key === 'ArrowRight') k = Math.min(ordered.length - 1, i + 1);
    else if (event.key === 'ArrowLeft') k = Math.max(0, i - 1);
    else if (event.key === 'Home') k = 0;
    else if (event.key === 'End') k = ordered.length - 1;
    if (k < 0) return;
    event.preventDefault();
    const target = ordered[k];
    onShow(target.id);
    const key = rowRef.current?.querySelector<HTMLButtonElement>(`[data-browser-tab="${target.id}"] [data-browser-tab-name]`);
    key?.focus({ preventScroll: true });
  };

  const leaveRow = (): void => {
    if (press.current !== null) return;
    pointTo(null);
    if (frozen !== null) setFrozen(null);
  };

  if (!tabRowStands(tabs, lastClosable)) return null;

  const frameW = rowRef.current?.clientWidth ?? stripW;
  const lifted = listWhere === 'over' || cardWhere === 'over';
  const rowClass = `${css.row}${lifted ? ` ${css.lifted}` : ''}`;
  const ghostById = new Map(ghosts.map((g) => [g.id, g]));

  const tabNode = (id: string): JSX.Element | null => {
    const tab = byId.get(id);
    const ghost = tab === undefined ? ghostById.get(id) : undefined;
    if (tab === undefined && ghost === undefined) return null;
    /* A TAB CLOSING (`ghost`) is drawn as it last stood, the same nodes, so its favicon is not asked again and its title
     * is cut by its own edge as its width slides to nothing; it carries no mark of a tab, no role and no key. */
    const i = tab === undefined ? -1 : indexOf.get(id) ?? 0;
    const shown = tab !== undefined && id === tabs.shown;
    const dragging = tab !== undefined && drag !== null && drag.id === id;
    const hovered = tab !== undefined && id === hover && drag === null && !listWant;
    const opening = entering.get(id);
    const w = ghost !== undefined ? 0 : opening !== undefined ? 0 : layout.ws[i];
    const x = ghost !== undefined ? ghost.x : opening !== undefined ? opening : dragging ? drag!.x : layout.xs[i];
    const name = ghost?.name ?? tabRowName(tab!, shown, address);
    const page = ghost?.page ?? pageOf(tab!, shown, address);
    /* THE TAB'S NUMBER: asked for on the first eight live tabs in row order; the look gives it room before the title and works
     * the title's fade out after it, and drops it where the title would be left under 6 points (lib/tabRowLayout `tabLook`). */
    const wantsNum = tab !== undefined && ghost === undefined && i < TAB_NUM_MAX;
    const look = tabLook(ghost !== undefined ? ghost.w : w, shown, hovered, textWidth(name), wantsNum ? TAB_NUM_SHIFT : 0);
    const next = i >= 0 ? ordered[i + 1] : undefined;
    const nextLit = next !== undefined && (next.id === tabs.shown || (next.id === hover && drag === null && !listWant));
    const sepGone = ghost !== undefined || shown || hovered || nextLit
      || (drag !== null && (drag.id === id || (next !== undefined && drag.id === next.id)));
    /* A SLEEPING TAB (slice 4): its page was let go to keep memory down, so its title reads a little quieter and its card
     * says it reloads when opened. The shown tab is never asleep (lib/browserTabs `shownNow` wakes it). */
    const asleep = tab !== undefined && tab.sleeping === true && !shown;
    const cls = [css.tab, shown ? css.shown : '', asleep ? css.sleeping : '', hovered ? css.hovered : '', dragging ? css.dragging : '', ghost !== undefined ? css.closing : '']
      .filter(Boolean).join(' ');
    const numShown = wantsNum && look.numbered;
    const titleStyle: CSSProperties = {
      left: look.titleLeft - 10,
      right: (look.showClose ? (ghost?.w ?? w) - look.titleRight : TAB_ROW.insetX) - 10,
      WebkitMaskImage: fadeMask(look.fade),
      maskImage: fadeMask(look.fade),
    };
    const live = ghost === undefined;
    return (
      <div
        key={id}
        className={cls}
        style={{ width: w, transform: `translateX(${x}px)` }}
        aria-hidden={live ? undefined : true}
        data-browser-tab={live ? id : undefined}
        data-browser-tab-shown={shown ? '' : undefined}
        data-browser-tab-sleeping={asleep ? '' : undefined}
        data-browser-tab-hover={hovered ? '' : undefined}
        data-browser-tab-closing={live ? undefined : ''}
      >
        <div className={css.shape} aria-hidden="true">
          <div className={`${css.foot} ${css.footLeft}`} />
          <div className={css.body} />
          <div className={`${css.foot} ${css.footRight}`} />
        </div>
        <div className={css.pill} aria-hidden="true" />
        <div
          className={css.hit}
          onPointerEnter={live ? () => { if (press.current === null) pointTo(id); } : undefined}
          onPointerLeave={live ? () => { if (press.current === null && hover === id) pointTo(null); } : undefined}
          onPointerDown={live ? (event) => down(event, id) : undefined}
          onPointerMove={live ? move : undefined}
          onPointerUp={live ? (event) => up(event, id) : undefined}
          onPointerCancel={live ? (event) => up(event, id) : undefined}
        >
          <button
            type="button"
            role={live ? 'tab' : undefined}
            aria-selected={live ? shown : undefined}
            aria-label={live ? name : undefined}
            tabIndex={shown ? 0 : -1}
            className={css.label}
            data-browser-tab-name={live ? '' : undefined}
            data-tip={tip(live && !TAB_HOVER_CARD ? name : undefined)}
            onClick={live ? () => onShow(id) : undefined}
            onKeyDown={live ? tabKey : undefined}
          >
            <span className={css.clip}>
              {numShown && (
                <span className={css.num} aria-hidden="true" data-browser-tab-num={i + 1}>{i + 1}</span>
              )}
              <TabFavicon
                address={page}
                ask={page !== ''}
                className={`${css.fav}${look.center ? ` ${css.favCenter}` : ''}${look.showIcon ? '' : ` ${css.favGone}`}${numShown ? ` ${css.favNum}` : ''}`}
              />
              <span
                className={`${css.title}${look.titleShown ? '' : ` ${css.titleGone}`}`}
                style={titleStyle}
                data-browser-tab-words={live ? '' : undefined}
                data-browser-tab-faded={live && look.fade > 0 ? '' : undefined}
              >
                {name}
              </span>
            </span>
          </button>
          {live && (
            <button
              type="button"
              tabIndex={-1}
              className={`${css.close}${look.showClose ? ` ${css.closeShown}` : ''}${look.closeOnly ? ` ${css.closeOnly}` : ''}`}
              aria-label={TAB_ROW_WORDS.close(name)}
              data-browser-tab-close={id}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                closeTab(id, event.detail > 0);
              }}
            >
              {CROSS}
            </button>
          )}
        </div>
        <div className={`${css.sep}${sepGone ? ` ${css.sepGone}` : ''}`} aria-hidden="true" data-browser-tab-sep={sepGone ? undefined : ''} />
      </div>
    );
  };

  const cardTab = cardWant === null ? undefined : byId.get(cardWant);
  const cardIndex = cardWant === null ? -1 : indexOf.get(cardWant) ?? -1;

  return (
    <div
      ref={rowRef}
      className={rowClass}
      data-browser-tabs={tabs.tabs.length}
      onPointerLeave={leaveRow}
    >
      <div ref={stripRef} className={css.strip} data-browser-tabs-strip="">
        <button
          ref={searchRef}
          type="button"
          className={css.search}
          aria-label={TAB_ROW_WORDS.search}
          aria-haspopup="dialog"
          aria-expanded={listWant}
          data-tip={tip(TAB_ROW_WORDS.search)}
          data-browser-tabs-search=""
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            pressedSearch.current = Date.now();
            if (listOpen.current) closeList(false);
            else openList();
          }}
          onClick={() => {
            if (Date.now() - pressedSearch.current < 1000) {
              pressedSearch.current = 0;
              return;
            }
            if (listOpen.current) closeList(true);
            else openList();
          }}
        >
          {CHEVRON}
        </button>
        <div
          ref={viewportRef}
          className={css.viewport}
          style={{ left: layout.viewportLeft, width: layout.viewportWidth }}
          data-browser-tabs-run=""
          data-browser-tabs-total={layout.total}
          data-browser-tabs-room={layout.room}
          data-browser-tabs-scroll={layout.scroll}
        >
          <div
            className={css.run}
            role="tablist"
            aria-label={TAB_ROW_WORDS.row}
            style={{ left: layout.runLeft, transform: `translateX(${-layout.scroll}px)` }}
          >
            {domOrder.map(tabNode)}
            {ids.filter((id) => !domOrder.includes(id)).map(tabNode)}
          </div>
        </div>
        <div className={`${css.edge} ${css.edgeLeft}${layout.edgeLeftShown ? ` ${css.edgeShown}` : ''}`} style={{ left: layout.edgeLeftX }} aria-hidden="true" data-browser-tabs-edge={layout.edgeLeftShown ? 'left' : undefined} />
        <div className={`${css.edge} ${css.edgeRight}${layout.edgeRightShown ? ` ${css.edgeShown}` : ''}`} style={{ left: layout.edgeRightX }} aria-hidden="true" data-browser-tabs-edge={layout.edgeRightShown ? 'right' : undefined} />
        {onNew !== undefined && (
          <button
            type="button"
            className={css.plus}
            aria-label={TAB_ROW_WORDS.plus}
            data-tip={tip(TAB_ROW_WORDS.plus)}
            data-browser-tabs-new=""
            style={{ transform: `translateX(${layout.plusX}px)` }}
            onClick={() => {
              setFrozen(null);
              instant.current = true;
              onNew();
            }}
          >
            {PLUS}
          </button>
        )}
      </div>
      {listWhere !== null && (
        <TabList
          where={listWhere}
          tabs={tabs}
          address={address}
          closed={closed}
          row={rowRef}
          search={searchRef}
          onChoose={(id) => { closeList(false); if (id !== tabs.shown) instant.current = true; onShow(id); }}
          onReopen={(key) => { closeList(false); instant.current = true; onReopen?.(key); }}
          onCloseTab={(id) => { instant.current = true; onClose(id); }}
          onClose={closeList}
        />
      )}
      {TAB_HOVER_CARD && cardTab !== undefined && cardWhere !== null && (
        <TabCard
          where={cardWhere}
          name={tabRowName(cardTab, cardTab.id === tabs.shown, address)}
          site={siteWords(pageOf(cardTab, cardTab.id === tabs.shown, address)) || TAB_ROW_WORDS.newTab}
          left={cardLeft(layout, Math.max(0, cardIndex), frameW)}
          row={rowRef}
          tabId={cardTab.id}
          leaving={cardLeaving}
          sleeping={cardTab.sleeping === true && cardTab.id !== tabs.shown}
        />
      )}
    </div>
  );
}

/* ---------- the hover card ---------- */

function TabCard({ where, name, site, left, row, tabId, leaving, sleeping }: {
  where: TabCardWhere; name: string; site: string; left: number; row: RefObject<HTMLDivElement>; tabId: string; leaving: boolean;
  sleeping: boolean;
}): JSX.Element {
  const card = useRef<HTMLDivElement>(null);
  /* The first place is taken with no slide and the card fades in there; later tabs slide it along. */
  const [shown, setShown] = useState(false);
  const [above, setAbove] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (where !== 'above') return;
    const tab = row.current?.querySelector<HTMLElement>(`[data-browser-tab="${tabId}"]`);
    const rowBox = row.current?.getBoundingClientRect();
    const h = card.current?.offsetHeight ?? 0;
    if (tab === null || tab === undefined || rowBox === undefined) return;
    const t = tab.getBoundingClientRect();
    setAbove({ left: Math.round(rowBox.left + left), top: Math.max(4, Math.round(t.top - 4 - h)) });
  }, [where, left, tabId, name, row]);
  useEffect(() => {
    const frame = window.requestAnimationFrame?.(() => setShown(true));
    if (frame === undefined) setShown(true);
    return () => { if (frame !== undefined) window.cancelAnimationFrame(frame); };
  }, []);
  const style: CSSProperties = where === 'over'
    ? { transform: `translate(${left}px, ${shown ? TAB_ROW.cardTop : TAB_ROW.cardTop - 3}px)` }
    : { left: above?.left ?? -9999, top: above?.top ?? 0, transform: shown ? 'none' : 'translateY(3px)' };
  const node = (
    <div
      ref={card}
      className={`${css.card}${where === 'above' ? ` ${css.cardAbove}` : ''}${shown && !leaving && (where === 'over' || above !== null) ? ` ${css.cardShown}` : ''}`}
      style={style}
      aria-hidden="true"
      data-browser-tabs-card={where}
    >
      <div className={css.cardTitle}>{name}</div>
      <div className={css.cardSite}>{site}</div>
      {sleeping && <div className={css.cardSleep} data-browser-tabs-card-sleep="">{TAB_ROW_WORDS.sleeping}</div>}
    </div>
  );
  return where === 'above' ? createPortal(node, document.body) : node;
}

/* ---------- the tab list ---------- */

interface ListRow { kind: 'open' | 'closed'; key: string; title: string; site: string; page: string }

function TabList({ where, tabs, address, closed, row, search, onChoose, onReopen, onCloseTab, onClose }: {
  where: TabListWhere;
  tabs: BrowserTabs;
  address: string;
  closed: readonly ClosedBrowserTab[];
  row: RefObject<HTMLDivElement>;
  search: RefObject<HTMLButtonElement>;
  onChoose: (id: string) => void;
  onReopen: (key: string) => void;
  onCloseTab: (id: string) => void;
  onClose: (searchTakesKeyboard: boolean) => void;
}): JSX.Element {
  const panel = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const rowsBox = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [sel, setSel] = useState(0);

  const rows = useMemo((): ListRow[] => {
    const open = browserTabsByRecency(tabs.tabs).map((tab): ListRow => {
      const shown = tab.id === tabs.shown;
      const page = pageOf(tab, shown, address);
      return { kind: 'open', key: tab.id, title: tabRowName(tab, shown, address), site: siteWords(page) || TAB_ROW_WORDS.newTab, page };
    });
    const shut = closed.map((c): ListRow => ({
      kind: 'closed', key: c.key, title: browserTabName(c.address, c.title ?? ''), site: siteWords(c.address), page: c.address,
    }));
    return [...open, ...shut].filter((r) => listMatches(query, r.title, r.site));
  }, [tabs, address, closed, query]);
  const at = Math.min(sel, Math.max(0, rows.length - 1));

  /* WHERE IT STANDS: over the page's place, held as its picture; as a band of the row; or toward the chat. */
  const [place, setPlace] = useState<CSSProperties>({});
  useLayoutEffect(() => {
    const rowEl = row.current;
    if (rowEl === null) return undefined;
    const measure = (): void => {
      const box = rowEl.closest<HTMLElement>('[data-lane-stage-web]') ?? rowEl.parentElement ?? rowEl;
      const r = rowEl.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      if (where === 'over') {
        setPlace({ maxHeight: Math.max(120, Math.round(b.bottom - r.top - TAB_ROW.listTop - 8)) });
      } else if (where === 'band') {
        setPlace({ maxHeight: Math.max(160, Math.min(360, Math.round(b.height * 0.5))) });
      } else {
        const sheet = rowEl.closest<HTMLElement>('[data-lane-sheet]');
        const s = (sheet ?? box).getBoundingClientRect();
        const right = s.left - 18;
        const width = Math.max(0, Math.min(TAB_ROW.listW, right - 6));
        const top = Math.round(r.top + TAB_ROW.listTop);
        setPlace({ left: Math.round(right - width), top, width, maxHeight: Math.max(120, Math.round(b.bottom - 6 - top)) });
      }
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [where, row]);

  /* IT OPENS WITH ITS FIELD READY TO TYPE, at its top, the most recent tab first. */
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
    if (rowsBox.current !== null) rowsBox.current.scrollTop = 0;
  }, []);

  /* A LONG TITLE FADES at the row's end, as the tabs' do. */
  useLayoutEffect(() => {
    rowsBox.current?.querySelectorAll<HTMLElement>('[data-browser-tabs-list-title]').forEach((el) => {
      const mask = el.scrollWidth > el.clientWidth + 1 ? fadeMask(20) : 'none';
      el.style.webkitMaskImage = mask;
      el.style.maskImage = mask;
    });
  });

  /* The highlighted row stays in view as the keys move it. */
  useLayoutEffect(() => {
    const lit = rowsBox.current?.querySelector<HTMLElement>('[data-browser-tabs-list-lit]');
    if (lit !== null && lit !== undefined && typeof lit.scrollIntoView === 'function') lit.scrollIntoView({ block: 'nearest' });
  }, [at]);

  /* A PRESS ANYWHERE OUTSIDE THE LIST AND ITS KEY closes it, and the press goes on to what it was for. */
  const closing = useRef(onClose);
  closing.current = onClose;
  useEffect(() => {
    const downOutside = (event: Event): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panel.current?.contains(target) === true || search.current?.contains(target) === true) return;
      closing.current(false);
    };
    document.addEventListener('pointerdown', downOutside, true);
    return () => document.removeEventListener('pointerdown', downOutside, true);
  }, [search]);

  const choose = (k: number): void => {
    const r = rows[k];
    if (r === undefined) return;
    if (r.kind === 'open') onChoose(r.key);
    else onReopen(r.key);
  };
  const keys = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSel(Math.min(rows.length - 1, at + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSel(Math.max(0, at - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(at);
    } else if (event.key === 'Escape') {
      /* Spent here, so the sheet, which folds on an Escape nothing took, stays up. */
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    }
  };

  const openCount = rows.filter((r) => r.kind === 'open').length;
  /* A press already answered on its way down (the pointer's own route below), so the click that follows it is not a second
   * reopen. */
  const downChose = useRef<string | null>(null);
  /* A TAB CLOSED LATELY IS A REAL BUTTON (ask 0add57): a pointer press reopened it, but it stood as plain words to a screen
   * reader and to an accessibility press, so a press that was not a pointer did nothing. Now it is a native button named
   * "Reopen <title>", in the option's own look: Enter, Space and an accessibility press reach it as a click, and the
   * pointer keeps its press on the way down, which keeps the keyboard in the field. It stands in a group of its own beside
   * the open tabs' list, since a list of options holds options only. */
  const closedRow = (r: ListRow, k: number): JSX.Element => {
    const lit = k === at;
    const said = TAB_ROW_WORDS.reopen(r.title);
    return (
      <button
        type="button"
        key={`${r.kind}:${r.key}`}
        id={`tablist-${r.kind}-${r.key}`}
        className={`${css.optionButton} ${css.option}${lit ? ` ${css.optionLit}` : ''}`}
        tabIndex={-1}
        aria-label={said}
        data-browser-tabs-list-row={r.kind}
        data-browser-tabs-list-lit={lit ? '' : undefined}
        onPointerMove={() => { if (sel !== k) setSel(k); }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          downChose.current = r.key;
          choose(k);
        }}
        onClick={() => {
          if (downChose.current === r.key) { downChose.current = null; return; }
          choose(k);
        }}
      >
        <GreyGlobe className={css.optionFav} />
        <span className={css.optionWords}>
          <span className={css.optionTitle} data-browser-tabs-list-title="">{r.title}</span>
          <span className={css.optionSite}>{r.site}</span>
        </span>
      </button>
    );
  };
  const option = (r: ListRow, k: number): JSX.Element => {
    const lit = k === at;
    return (
      <div
        key={`${r.kind}:${r.key}`}
        id={`tablist-${r.kind}-${r.key}`}
        className={`${css.option}${lit ? ` ${css.optionLit}` : ''}`}
        role="option"
        aria-selected={lit}
        data-browser-tabs-list-row={r.kind}
        data-browser-tabs-list-lit={lit ? '' : undefined}
        onPointerMove={() => { if (sel !== k) setSel(k); }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          if ((event.target as Element).closest('[data-browser-tabs-list-close]') !== null) return;
          choose(k);
        }}
      >
        {r.kind === 'open'
          ? <TabFavicon address={r.page} ask={r.page !== ''} className={css.optionFav} />
          : <GreyGlobe className={css.optionFav} />}
        <div className={css.optionWords}>
          <div className={css.optionTitle} data-browser-tabs-list-title="">{r.title}</div>
          <div className={css.optionSite}>{r.site}</div>
        </div>
        {r.kind === 'open' && (
          <button
            type="button"
            tabIndex={-1}
            className={css.optionClose}
            aria-label={TAB_ROW_WORDS.close(r.title)}
            data-browser-tabs-list-close={r.key}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.stopPropagation();
              onCloseTab(r.key);
              field.current?.focus({ preventScroll: true });
            }}
          >
            {CROSS}
          </button>
        )}
      </div>
    );
  };

  const cls = `${css.list}${where === 'band' ? ` ${css.listBand}` : where === 'chat' ? ` ${css.listChat}` : ''}`;
  const node = (
    <div
      ref={panel}
      className={cls}
      style={place}
      role="dialog"
      aria-label={TAB_ROW_WORDS.search}
      data-browser-tabs-list={where}
    >
      <label className={css.field}>
        <span className={css.fieldGlyph} aria-hidden="true">{SEARCH}</span>
        <input
          ref={field}
          className={css.input}
          type="text"
          placeholder={TAB_ROW_WORDS.search}
          aria-label={TAB_ROW_WORDS.search}
          aria-activedescendant={rows[at] === undefined ? undefined : `tablist-${rows[at].kind}-${rows[at].key}`}
          autoComplete="off"
          spellCheck={false}
          value={query}
          data-browser-tabs-list-field=""
          onChange={(event) => {
            setQuery(event.target.value);
            setSel(0);
            if (rowsBox.current !== null) rowsBox.current.scrollTop = 0;
          }}
          onKeyDown={keys}
        />
      </label>
      <div ref={rowsBox} className={css.rows}>
        {rows.length === 0 ? <p className={css.empty}>{TAB_ROW_WORDS.none}</p> : (
          <>
            {openCount > 0 && <div className={css.section} role="presentation">{TAB_ROW_WORDS.openTabs}</div>}
            {openCount > 0 && (
              <div role="listbox" aria-label={TAB_ROW_WORDS.openTabs}>
                {rows.slice(0, openCount).map((r, k) => option(r, k))}
              </div>
            )}
            {rows.length > openCount && <div className={css.section} role="presentation">{TAB_ROW_WORDS.closedTabs}</div>}
            {rows.length > openCount && (
              <div role="group" aria-label={TAB_ROW_WORDS.closedTabs}>
                {rows.slice(openCount).map((r, k) => closedRow(r, openCount + k))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
  return where === 'chat' ? createPortal(node, document.body) : node;
}
