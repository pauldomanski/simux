

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { pageWords } from '../../../lib/browserWords';
import {
  CHROME_MIRROR_WORDS, chromeMirrorLine, chromeMirrorListOpened, useChromeMirror, type ChromeBookmark,
} from '../../../lib/chromeMirror';
import { savedOf } from '../../../lib/savedPlaces';
import { useTip } from '../../../lib/tips';
import { useStore } from '../../../store/useStore';
import css from './SavedPlacesList.module.css';

/** The words of the saved places key and its list. */
export const SAVED_PLACES_WORDS = {
  key: 'Saved places',
  empty: 'No saved places yet. The star in the address saves a page.',
  remove: 'Remove',
} as const;

/** The remove key's label on the row of a place saved under this name. */
export function savedPlaceRemoveLabel(name: string): string {
  return `Remove ${name}`;
}

/** The list's width, in points, when the page's place has room for it. */
export const SAVED_PLACES_WIDTH = 320;
/** How far under the sheet's head the list's top stands, in points. */
export const SAVED_PLACES_DROP = 4;
/** The air the list keeps inside each edge of the page's place, in points: its width and height give way to the place
 *  less twice this. */
export const SAVED_PLACES_EDGE = 6;
/** One row's height, in points: the title over the host. A row whose words wrap grows to hold them (the prototype's
 *  nothing cut rule), so this is its least height. */
export const SAVED_PLACES_ROW = 44;
/** Toward the chat: how far the list's right edge stands short of its sheet's left edge, in points: the 12 point gutter
 *  between the chat and the page (lib/laneStageSplit `LANE_SPLIT.gutter`) and SAVED_PLACES_EDGE of air inside the chat. */
export const SAVED_PLACES_TO_CHAT = 12 + SAVED_PLACES_EDGE;

/** A rectangle in the window's points. */
export interface PlacesRect { left: number; top: number; width: number; height: number }

/** Where the list stands in the body's own box, its width and its tallest, in points. */
export interface PlacesPlacement { left: number; top: number; width: number; maxHeight: number }

/**
 * Where the list stands, from four measures in the window's points: the key, the bottom of the sheet's head, the page's
 * place and the body's own box (the list's containing box), answered in the body's points. Pure.
 *
 * The left edge is the key's, clamped into the page's place with SAVED_PLACES_EDGE of air each side; the far stop is held
 * with Math.max, as the rail's menu clamps (rail/RowMenu `usePlacement`), so a place narrower than the list lands it on
 * the near edge instead of inverting.
 */
export function placeSavedPlaces(key: PlacesRect, headBottom: number, page: PlacesRect, body: PlacesRect): PlacesPlacement {
  const width = Math.max(0, Math.min(SAVED_PLACES_WIDTH, page.width - 2 * SAVED_PLACES_EDGE));
  const nearStop = page.left + SAVED_PLACES_EDGE;
  const farStop = Math.max(nearStop, page.left + page.width - SAVED_PLACES_EDGE - width);
  const left = Math.min(Math.max(key.left, nearStop), farStop);
  return {
    left: Math.round(left - body.left),
    top: Math.round(headBottom - body.top + SAVED_PLACES_DROP),
    width: Math.round(width),
    maxHeight: Math.max(0, Math.round(page.height - 2 * SAVED_PLACES_EDGE)),
  };
}

/**
 * Where the list stands TOWARD THE CHAT, while its sheet stands beside the lane's chat (see the header), from three
 * measures in the window's points: the sheet, the bottom of the sheet's head and the page's place, answered in the
 * window's own points, since the list is then drawn at the window's root. Pure.
 *
 * Its right edge stands SAVED_PLACES_TO_CHAT short of the sheet's left edge, in the chat's room, so no point of it is over
 * the page; it is 320 points wide, or the room left of that edge less SAVED_PLACES_EDGE when that is narrower; its top is
 * the head's bottom and SAVED_PLACES_DROP, as over the page; and it is as tall as its rows down to the page's foot less
 * SAVED_PLACES_EDGE.
 */
export function placeSavedPlacesToChat(sheet: PlacesRect, headBottom: number, page: PlacesRect): PlacesPlacement {
  const right = sheet.left - SAVED_PLACES_TO_CHAT;
  const width = Math.max(0, Math.min(SAVED_PLACES_WIDTH, right - SAVED_PLACES_EDGE));
  const top = headBottom + SAVED_PLACES_DROP;
  return {
    left: Math.round(right - width),
    top: Math.round(top),
    width: Math.round(width),
    maxHeight: Math.max(0, Math.round(page.top + page.height - SAVED_PLACES_EDGE - top)),
  };
}

function rectOf(el: Element): PlacesRect {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/** The list's place, measured before the browser paints and again on every resize of the window. Null until measured,
 *  which is the first render only. */
function usePlacement(
  anchor: RefObject<HTMLElement>,
  box: RefObject<HTMLElement>,
  page: RefObject<HTMLElement>,
  toChat: boolean,
): PlacesPlacement | null {
  const [at, setAt] = useState<PlacesPlacement | null>(null);
  useLayoutEffect(() => {
    const place = (): void => {
      const key = anchor.current;
      const body = box.current;
      const room = page.current;
      if (key === null || body === null || room === null) return;
      const bodyRect = rectOf(body);
      /* The body stands right under the head, so a sheet with no head to read still answers the head's bottom. */
      const head = key.closest('[data-lane-sheet-head]');
      const headBottom = head === null ? bodyRect.top : head.getBoundingClientRect().bottom;
      const sheet = toChat ? key.closest('[data-lane-sheet]') : null;
      setAt(sheet !== null
        ? placeSavedPlacesToChat(rectOf(sheet), headBottom, rectOf(room))
        : placeSavedPlaces(rectOf(key), headBottom, rectOf(room), bodyRect));
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchor, box, page, toChat]);
  return at;
}

/** The host a row reads under its title: the address bar's own host words, else the address itself. */
function hostWords(address: string): string {
  const words = pageWords(address, '');
  return words.kind === 'empty' ? address : words.host;
}

/** The remove key's mark: the page bar's own cross (its stop key), smaller. */
const CROSS = (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4.5 4.5l7 7" />
    <path d="M11.5 4.5l-7 7" />
  </svg>
);

export interface SavedPlacesListProps {
  /** The browser's view name, whose saved places are listed. */
  view: string;
  /** The saved places key: the list hangs from it, and a press on it is not a press outside. */
  anchor: RefObject<HTMLElement>;
  /** StageWeb's own box, the list's containing box. */
  box: RefObject<HTMLElement>;
  /** The page's place, which the list keeps inside. */
  page: RefObject<HTMLElement>;
  /** A row was chosen: open this address in this browser (StageWeb's `go`) and close the list. */
  onOpen: (address: string) => void;
  /** Close the list; true gives the keyboard back to the key. */
  onClose: (keyTakesKeyboard: boolean) => void;
  /** Its sheet stands beside the lane's chat: the list opens toward the chat, never over the page (see the header). */
  toChat?: boolean;
}

const NO_BOOKMARKS: readonly ChromeBookmark[] = [];

export function SavedPlacesList({ view, anchor, box, page, onOpen, onClose, toChat = false }: SavedPlacesListProps): JSX.Element {
  const tip = useTip();
  const id = useId();
  const places = useStore((s) => savedOf(s.savedPlaces, view));
  /* FROM CHROME (see the header): the one read every browser shares, or null before the first. */
  const mirror = useChromeMirror();
  const chromeLine = mirror === null ? null : chromeMirrorLine(mirror.state);
  const bookmarks = mirror === null || chromeLine !== null ? NO_BOOKMARKS : mirror.bookmarks;
  /* Never an empty group: a line, or at least one row. */
  const chromeGroup = mirror !== null && (chromeLine !== null || bookmarks.length > 0);
  const panel = useRef<HTMLDivElement>(null);
  const placed = usePlacement(anchor, box, page, toChat);
  /* Every row the keyboard walks, his then Chrome's, in the order they are drawn. */
  const rows = useCallback(
    (): HTMLElement[] => Array.from(
      panel.current?.querySelectorAll<HTMLElement>('[data-browser-saved-row], [data-browser-chrome-row]') ?? [],
    ),
    [],
  );

  /* THE LIST OPENED: it asks for a new read of his Chrome when the last is over a minute old. */
  useEffect(() => {
    chromeMirrorListOpened();
  }, []);

  /* OPENING PUTS THE KEYBOARD ON THE FIRST ROW, or on the list itself when it holds none, as the rail's menu hands its
   * first item the keyboard, so the list is finished without the pointer that opened it. */
  useEffect(() => {
    (rows()[0] ?? panel.current)?.focus({ preventScroll: true });
  }, [rows]);

  /* AFTER A REMOVE the keyboard goes to the next row (now at the removed row's place), else the previous, else the list:
   * in the commit that draws the shorter list, before it paints. */
  const after = useRef<number | null>(null);
  useLayoutEffect(() => {
    const at = after.current;
    if (at === null) return;
    after.current = null;
    const all = rows();
    const next = all[Math.min(at, all.length - 1)];
    if (next !== undefined) next.focus();
    else panel.current?.focus({ preventScroll: true });
  }, [places, rows]);
  const remove = (index: number): void => {
    const place = places[index];
    if (place === undefined) return;
    after.current = index;
    useStore.getState().removePlace(view, place.address);
  };

  /* A POINTER PRESS ANYWHERE OUTSIDE THE LIST AND ITS KEY closes it, and the press goes on to what it was for. The key's
   * own press toggles the list, so it is not heard here. The page's place is SIMUX's own element while the list is open. */
  const closing = useRef(onClose);
  closing.current = onClose;
  useEffect(() => {
    const down = (event: Event): void => {
      const at = event.target;
      if (!(at instanceof Node)) return;
      if (panel.current?.contains(at) === true || anchor.current?.contains(at) === true) return;
      closing.current(false);
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [anchor]);

  const keys = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
      return;
    }
    const all = rows();
    const at = all.findIndex((row) => row === document.activeElement);
    const toRow = (index: number): void => {
      event.preventDefault();
      all[index]?.focus();
    };
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      if (all.length === 0) return;
      if (event.key === 'ArrowDown') toRow(at < 0 ? 0 : (at + 1) % all.length);
      else if (event.key === 'ArrowUp') toRow(at <= 0 ? all.length - 1 : at - 1);
      else toRow(event.key === 'Home' ? 0 : all.length - 1);
      return;
    }
    /* Enter and the removing keys act on the row the keyboard is on, never on a key inside it. His rows come first, so a
     * row past them is Chrome's, which opens and is never removed. */
    if (at < 0 || event.target !== all[at]) return;
    const place = at < places.length ? places[at] : bookmarks[at - places.length];
    if (place === undefined) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onOpen(place.address);
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && at < places.length) {
      event.preventDefault();
      remove(at);
    }
  };

  const style = placed === null
    ? { top: SAVED_PLACES_DROP, left: 0, width: SAVED_PLACES_WIDTH }
    : { top: placed.top, left: placed.left, width: placed.width, maxHeight: placed.maxHeight };
  const empty = <p className={css.empty} data-browser-saved-empty="">{SAVED_PLACES_WORDS.empty}</p>;
  const own = places.map((place, index) => {
    const nameId = `${id}-${index}-name`;
    const hostId = `${id}-${index}-host`;
    return (
      <div
        key={place.address}
        className={css.row}
        style={{ minHeight: SAVED_PLACES_ROW }}
        role="menuitem"
        tabIndex={-1}
        aria-labelledby={`${nameId} ${hostId}`}
        data-browser-saved-row={place.address}
        onClick={() => onOpen(place.address)}
      >
        <span className={css.words}>
          <span className={css.name} id={nameId} data-browser-saved-name="">{place.title}</span>
          <span className={css.host} id={hostId} data-browser-saved-host="">{hostWords(place.address)}</span>
        </span>
        <button
          type="button"
          className={css.remove}
          tabIndex={-1}
          aria-label={savedPlaceRemoveLabel(place.title)}
          data-tip={tip(SAVED_PLACES_WORDS.remove)}
          data-browser-saved-remove=""
          onClick={(event) => { event.stopPropagation(); remove(index); }}
        >
          {CROSS}
        </button>
      </div>
    );
  });
  /* FROM CHROME (see the header): the hairline, the group's small head, then his bookmarks drawn as his rows are, with the
   * folder where his rows name the host and no remove key; or the one plain line in their place. */
  const headId = `${id}-chrome`;
  const group = mirror === null || !chromeGroup ? null : (
    <div className={css.group} role="group" aria-labelledby={headId} data-browser-chrome-group={mirror.state}>
      <div className={css.rule} role="separator" data-browser-chrome-rule="" />
      <div className={css.head} id={headId} data-browser-chrome-head="">{CHROME_MIRROR_WORDS.group}</div>
      {chromeLine !== null ? (
        <p className={css.empty} data-browser-chrome-line="">{chromeLine}</p>
      ) : bookmarks.map((mark, index) => {
        const nameId = `${id}-chrome-${index}-name`;
        const folderId = `${id}-chrome-${index}-folder`;
        return (
          <div
            key={`chrome:${mark.address}`}
            className={`${css.row} ${css.chromeRow}`}
            style={{ minHeight: SAVED_PLACES_ROW }}
            role="menuitem"
            tabIndex={-1}
            aria-labelledby={`${nameId} ${folderId}`}
            data-browser-chrome-row={mark.address}
            onClick={() => onOpen(mark.address)}
          >
            <span className={css.words}>
              <span className={css.name} id={nameId} data-browser-chrome-name="">{mark.title}</span>
              <span className={css.host} id={folderId} data-browser-chrome-folder="">{mark.folder}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
  const list = (
    <div
      ref={panel}
      className={toChat ? `${css.list} ${css.toChat}` : css.list}
      role="menu"
      aria-label={SAVED_PLACES_WORDS.key}
      tabIndex={-1}
      style={style}
      data-browser-saved-list={toChat ? 'chat' : ''}
      onKeyDown={keys}
    >
      {group === null ? (
        places.length === 0 ? empty : <div className={css.rows} data-browser-saved-rows="">{own}</div>
      ) : (
        /* His rows, or his one line, and Chrome's group scroll as one inside the list's padding. */
        <div className={css.rows} data-browser-saved-rows="">
          {places.length === 0 ? empty : own}
          {group}
        </div>
      )}
    </div>
  );
  /* TOWARD THE CHAT (see the header) the list is drawn at the window's root, so neither the sheet that holds its key nor
   * the stage clips it where it stands over the chat. */
  return toChat ? createPortal(list, document.body) : list;
}
