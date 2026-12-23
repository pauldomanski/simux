

import {
  createContext, useContext, useEffect, useLayoutEffect, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type ReactElement, type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { armEscapeLayer } from '../../lib/escapeLayer';
import type { KeepSpec } from '../../lib/laneSaved';
import { useTip } from '../../lib/tips';
import SetGlyph from '../avatar/SetGlyph';
import { useBackdropDismiss } from '../dialogs/useBackdropDismiss';
import { KeepKey, useKeepShown } from '../laneFiles/KeepKey';
import menuCss from '../rail/RowMenu.module.css';
import { DOC_ACTION_WORDS, DocArrow, openDocAddress, type DocActionAttrs } from './DocActions';
import doc from './DocActions.module.css';
import noteCss from './NoteRead.module.css';
import css from './DoorLooks.module.css';

/** Every word the looks draw that is not the note's own or the door pair's (./DocActions `DOC_ACTION_WORDS`). */
export const DOOR_LOOK_WORDS = {
  /** The round key's name: what it is more of. */
  more: (name: string): string => (name.trim() === '' ? 'More' : `More for ${name.trim()}`),
  /** The round key's tip: what its menu holds. */
  moreTip: 'Download or save to folder',
} as const;

/** One door's Download, as ./NoteRead's door hands it. */
export interface DoorDownloadKey {
  press: () => void;
  attrs?: DocActionAttrs;
}

/** What one file's door is given, in every form: the door's words, the file's name, its two ways to open (the caller's
 *  door wins over an address), Download, the door at work, what the last press came to, the kind's own hooks on its
 *  door, and the thing as Save to folder keeps it. */
export interface DoorProps {
  action: string;
  name: string;
  onOpen?: () => void;
  href?: string;
  download?: DoorDownloadKey | null;
  busy?: 'view' | 'download' | null;
  said?: { tone: 'done' | 'fault'; text: string } | null;
  attrs?: DocActionAttrs;
  keep?: KeepSpec | null;
}

/** The file's name, as a screen reader hears it after a key's words ("Download, Trip plan"). */
function spokenWith(name: string): (word: string) => string {
  return (word) => (name.trim() === '' ? word : `${word}, ${name.trim()}`);
}

/** The door's own press, as ./DocActions presses View: the caller's door, else the address in his browser; never a
 *  second press while one works, and never the card it stands in. */
function viewPressOf({ onOpen, href, busy }: Pick<DoorProps, 'onOpen' | 'href' | 'busy'>): {
  canView: boolean;
  out: boolean;
  press: (event: MouseEvent<HTMLButtonElement>) => void;
} {
  const address = href !== undefined && href.trim() !== '' ? href.trim() : undefined;
  return {
    canView: onOpen !== undefined || address !== undefined,
    /* A bare web address leaves SIMUX for his browser, so its arrow points up and out. */
    out: onOpen === undefined && address !== undefined,
    press: (event) => {
      event.stopPropagation();
      if ((busy ?? null) !== null) return;
      if (onOpen !== undefined) onOpen();
      else if (address !== undefined) void openDocAddress(address);
    },
  };
}

/** WHAT THE LINE UNDER A FILE SAYS: the door at work (Opening only where the door's own key cannot say it, Saving), else
 *  where the last copy landed or what stopped it. */
function statusOf(busy: DoorProps['busy'], said: DoorProps['said'], opening: boolean): { tone: 'busy' | 'done' | 'fault'; text: string } | null {
  if (busy === 'download') return { tone: 'busy', text: DOC_ACTION_WORDS.saving };
  if (busy === 'view' && opening) return { tone: 'busy', text: DOC_ACTION_WORDS.opening };
  return said ?? null;
}

/* ---- ONE LINE PER FILE ---------------------------------------------------------------------------------------- */

/** The menu's gap under its key, and the air it keeps from the window's edges, in px. */
const MENU_GAP = 6;
const MENU_EDGE = 9;

/** THE SMALL MENU THE ROUND KEY DROPS: the house's one raised surface (rail/RowMenu, whose backdrop, card and rows it
 *  wears), on the page's own body so no scrolling list clips it, under its key and inside the window. */
function DoorMenu({ anchor, name, download, onClose }: {
  anchor: RefObject<HTMLButtonElement | null>;
  name: string;
  download: DoorDownloadKey;
  /** Close it; true gives the keyboard back to the key. */
  onClose: (back: boolean) => void;
}): JSX.Element {
  const panel = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const closing = useRef(onClose);
  closing.current = onClose;
  /* UNDER THE KEY, ITS LEFT EDGE ON THE KEY'S, inside the window; over the key when the window's foot is too near. It
   * follows the key while the list under it scrolls, and goes when the key leaves the window. */
  useLayoutEffect(() => {
    const measure = (): void => {
      const key = anchor.current;
      const menu = panel.current;
      if (key === null || menu === null) return;
      const k = key.getBoundingClientRect();
      if (k.bottom < 0 || k.top > window.innerHeight) { closing.current(false); return; }
      const w = menu.offsetWidth;
      const h = menu.offsetHeight;
      const below = k.bottom + MENU_GAP;
      const top = below + h + MENU_EDGE <= window.innerHeight ? below : Math.max(MENU_EDGE, k.top - MENU_GAP - h);
      const left = Math.min(Math.max(MENU_EDGE, k.left), Math.max(MENU_EDGE, window.innerWidth - w - MENU_EDGE));
      setPlace((was) => (was !== null && was.left === Math.round(left) && was.top === Math.round(top)
        ? was : { left: Math.round(left), top: Math.round(top) }));
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [anchor]);
  /* ESCAPE CLOSES IT FROM WHEREVER THE KEYBOARD IS (lib/escapeLayer), before the card's own Escape folds the card, and the
   * key takes the keyboard back. */
  useEffect(() => armEscapeLayer(() => closing.current(true)), []);
  /* THE FIRST ROW TAKES THE KEYBOARD as it opens, so the menu can be finished without the pointer. */
  useEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, []);
  /* A PRESS AND RELEASE OUTSIDE IT closes it, as the house's menus close (dialogs/useBackdropDismiss). */
  const backdrop = useBackdropDismiss(() => closing.current(false));
  const keys = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    /* Its keys are its own: none reaches the inbox's list or the card behind it. */
    event.stopPropagation();
    const rows = [...(panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    const at = rows.findIndex((row) => row === document.activeElement);
    const to = (index: number): void => {
      event.preventDefault();
      rows[index]?.focus({ preventScroll: true });
    };
    if (event.key === 'ArrowDown') to(at < 0 ? 0 : (at + 1) % rows.length);
    else if (event.key === 'ArrowUp') to(at <= 0 ? rows.length - 1 : at - 1);
    else if (event.key === 'Home') to(0);
    else if (event.key === 'End') to(rows.length - 1);
    else if (event.key === 'Tab') {
      /* The menu is one stop: Tab gives the keyboard back to its key, as a menu does. */
      event.preventDefault();
      closing.current(true);
    }
  };
  const stop = (event: { stopPropagation: () => void }): void => { event.stopPropagation(); };
  return createPortal(
    /* Every press on the menu or around it stays here: a portal's events still travel up the cards it was drawn from, and
     * a press there would open or fold the card (pane/DocMenu keeps its presses the same way). */
    <div data-door-menu-layer="" onMouseDown={stop} onMouseUp={stop} onClick={stop} onKeyDown={keys}>
      <div className={menuCss.backdrop} data-door-menu-backdrop="" {...backdrop}>
        <div
          ref={panel}
          className={`${menuCss.menu} ${css.menu}`}
          role="menu"
          aria-label={DOOR_LOOK_WORDS.more(name)}
          data-door-menu=""
          style={place === null ? { left: 0, top: 0, visibility: 'hidden' } : { left: place.left, top: place.top }}
        >
          <button
            type="button"
            role="menuitem"
            className={menuCss.item}
            data-doc-action="download"
            data-note-download=""
            {...download.attrs}
            onClick={(event) => {
              event.stopPropagation();
              closing.current(true);
              download.press();
            }}
          >
            <DocArrow way="down" className={css.menuGlyph} />
            <span className={menuCss.label}>{DOC_ACTION_WORDS.download}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}



function RoundKey({ name, download, keep, busy }: {
  name: string;
  download: DoorDownloadKey | null;
  keep: KeepSpec | null;
  busy: DoorProps['busy'];
}): JSX.Element | null {
  const tip = useTip();
  const [open, setOpen] = useState(false);
  const key = useRef<HTMLButtonElement | null>(null);
  const keeps = useKeepShown(keep);
  const stood = (busy ?? null) !== null;
  /* A door at work takes its menu with it. */
  useEffect(() => { if (stood) setOpen(false); }, [stood]);
  const spoken = spokenWith(name);
  if (download !== null && keeps) {
    return (
      <>
        <button
          ref={key}
          type="button"
          className={css.round}
          aria-label={DOOR_LOOK_WORDS.more(name)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-busy={busy === 'download' || undefined}
          disabled={stood}
          data-door-more={open ? 'open' : 'shut'}
          data-tip={tip(open ? null : DOOR_LOOK_WORDS.moreTip)}
          onClick={(event) => { event.stopPropagation(); setOpen((was) => !was); }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown' || open) return;
            event.preventDefault();
            event.stopPropagation();
            setOpen(true);
          }}
        >
          <SetGlyph name="ctl-more" size={16} className={css.roundGlyph} />
        </button>
        {open && (
          <DoorMenu
            anchor={key}
            name={name}
            download={download}
            onClose={(back) => {
              setOpen(false);
              if (back) key.current?.focus({ preventScroll: true });
            }}
          />
        )}
      </>
    );
  }
  if (download !== null) {
    return (
      <button
        type="button"
        className={css.round}
        aria-label={spoken(DOC_ACTION_WORDS.download)}
        aria-busy={busy === 'download' || undefined}
        disabled={stood}
        data-doc-action="download"
        data-note-download=""
        data-tip={tip(DOC_ACTION_WORDS.download)}
        {...download.attrs}
        onClick={(event) => { event.stopPropagation(); if (!stood) download.press(); }}
      >
        <DocArrow way="down" className={css.roundGlyph} />
      </button>
    );
  }
  return null;
}

/** ONE LINE PER FILE. Its door in today's quiet outline, then the round key; under them, only after a press, the line
 *  that says what it came to. */
export function DoorLine({ action, name, onOpen, href, download = null, busy = null, said = null, attrs, keep = null }: DoorProps): JSX.Element {
  const view = viewPressOf({ onOpen, href, busy });
  const spoken = spokenWith(name);
  const status = statusOf(busy, said, false);
  return (
    <div className={css.line} data-note-door="" data-door-form="line">
      <div className={`${css.lineKeys} ${doc.size_sm} ${doc.tone_quiet}`} role="group" aria-label={name} data-doc-actions="quiet">
        {view.canView && (
          <button
            type="button"
            className={`${doc.key} ${doc.view}`}
            aria-label={spoken(action)}
            aria-busy={busy === 'view' || undefined}
            disabled={busy !== null}
            data-doc-action="view"
            data-doc-action-busy={busy === 'view' ? '' : undefined}
            data-note-door-open=""
            {...attrs}
            onClick={view.press}
          >
            <span className={doc.word}>{busy === 'view' ? DOC_ACTION_WORDS.opening : action}</span>
            <DocArrow way={view.out ? 'out' : 'right'} />
          </button>
        )}
        {/* SAVE TO FOLDER, ITS OWN VISIBLE KEY, the one the single file door pair draws: In folder once saved, ONE FILE PER PRESS. */}
        <KeepKey keep={keep} className={`${doc.key} ${doc.keep}`} mark={{ word: doc.word, glyph: doc.folder }} />
        <RoundKey name={name} download={download} keep={keep} busy={busy} />
      </div>
      {status !== null && (
        <p className={doc.said} role="status" data-doc-actions-said={status.tone === 'busy' ? undefined : status.tone}
          data-door-busy={status.tone === 'busy' ? '' : undefined}>
          {status.text}
        </p>
      )}
    </div>
  );
}

/* ---- THE DOORS ----------------------------------------------------------------------------------------------------- */

/** HOW A DOOR IS DRAWN HERE: ./NoteRead's `NoteDoors` hands a card's several file doors to {@link DoorsAsLines}, and each
 *  door (./NoteRead `DeliveryDoor`) reads this to draw its one line instead of the door pair. */
const DoorFormContext = createContext<DoorForm>('pair');

/** How one file's door is drawn: the door pair as it ever was, or one line with a round key. */
export type DoorForm = 'pair' | 'line';

export function useDoorForm(): DoorForm {
  return useContext(DoorFormContext);
}

/** THE FILES OF A CARD, ONE LINE EACH: each of `doors` is one file's door (./NoteRead `DeliveryDoor`), drawn as a line. */
export function DoorsAsLines({ doors }: { doors: readonly ReactElement[] }): JSX.Element {
  return (
    <div className={noteCss.doors} data-note-doors="" data-doors-look="a">
      {doors.map((door, i) => (
        <DoorFormContext.Provider key={door.key ?? i} value="line">{door}</DoorFormContext.Provider>
      ))}
    </div>
  );
}
