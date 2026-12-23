


import {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';
import RowMenu, { type RowMenuAt } from '../rail/RowMenu';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { reportFailure } from '../../lib/alert';
import { useTip } from '../../lib/tips';
import { DOOR } from './door';
import SetGlyph from '../avatar/SetGlyph';
import css from './DocMenu.module.css';

/** One row of the document menu. */
export interface DocMenuItem {
  /** Stable machine id: `data-menu-item` on the row. Never shown. */
  id: string;
  /** What the row says, in sentence case like every other menu row. */
  label: string;
  run: () => void;
  disabled?: boolean;
  /** The word the bar shows once this row has been picked, while it is true:
   *  COPIED, RELOADING, SAVED. Absent when the act leaves nothing to report. */
  receipt?: string;
}

/** The menu's accessible name and its tip. */
export const DOC_MENU_LABEL = 'Document actions';

/** A document bar's icon door: the one door, square, holding a drawn mark. */
export const ICON_DOOR = `${DOOR} ${css.icon}`;

/** The way back, drawn: an arrow pointing left. A glyph character would be
 *  text to the contrast audit and would read as a word. */
export function BackMark(): JSX.Element {
  return (
    <svg className={css.mark} viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
      <path
        d="M13 8H3.5M7.5 4 3.5 8l4 4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The "more" mark: three dots in a row. */
function MoreMark(): JSX.Element {
  return (
    <svg className={css.mark} viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
      <circle cx="3.5" cy="8" r="1.35" fill="currentColor" />
      <circle cx="8" cy="8" r="1.35" fill="currentColor" />
      <circle cx="12.5" cy="8" r="1.35" fill="currentColor" />
    </svg>
  );
}

/** Where the menu stands below its mark, in px. */
const MENU_DROP = 4;

/**
 * COPY'S STATE, one machine for every document bar that copies.
 *
 * COPIED is the whole receipt: nothing can read the pasteboard back, so the
 * word is the proof, for 1.6 seconds, and a write that failed says so on the
 * failure alert instead. A second document starts clean, because COPIED left
 * standing over bytes that arrived after the press would be a receipt for the
 * wrong document.
 */
export function useCopyState(
  text: string,
  write: (text: string) => Promise<unknown>,
): { word: 'COPY' | 'COPYING' | 'COPIED'; copy: () => void } {
  const [copy, setCopy] = useState<'idle' | 'copying' | 'copied'>('idle');
  useEffect(() => {
    if (copy !== 'copied') return undefined;
    const id = window.setTimeout(() => setCopy('idle'), 1600);
    return () => window.clearTimeout(id);
  }, [copy]);
  useEffect(() => { setCopy('idle'); }, [text]);
  const run = useCallback(() => {
    setCopy('copying');
    write(text).then(
      () => setCopy('copied'),
      (error) => {
        setCopy('idle');
        reportFailure(
          'Could not copy that document.',
          error instanceof Error ? error.message : String(error),
        );
      },
    );
  }, [text, write]);
  return {
    word: copy === 'copying' ? 'COPYING' : copy === 'copied' ? 'COPIED' : 'COPY',
    copy: run,
  };
}

/** The copy row, off `useCopyState`. */
export function copyItem(state: ReturnType<typeof useCopyState>): DocMenuItem {
  return {
    id: 'copy',
    label: 'Copy',
    run: state.copy,
    disabled: state.word === 'COPYING',
    ...(state.word === 'COPY' ? {} : { receipt: state.word }),
  };
}



export function DocMenu({ items, bare = false }: { items: DocMenuItem[]; bare?: boolean }): JSX.Element | null {
  const tip = useTip();
  const trigger = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  /* THE ROWS AS THEY ARE AT THE MOMENT OF THE PICK. The menu is built once, at
     the press that opens it, so a render while it is open cannot hand the
     keyboard back to its first row; the pick then reads the row live, so a
     state that changed while the menu was up (a copy that finished) acts on
     what is true now. */
  const live = useRef(items);
  live.current = items;
  const open = at !== null;

  const close = useCallback(() => {
    setAt(null);
    const mark = trigger.current;
    if (mark?.isConnected) mark.focus({ preventScroll: true });
  }, []);

  useEffect(() => (open ? armEscapeLayer(() => close()) : undefined), [open, close]);

  const menu = useMemo<RowMenuAt | null>(() => (at === null ? null : {
    subject: DOC_MENU_LABEL,
    x: at.x,
    y: at.y,
    align: 'end',
    items: live.current.map((item) => ({
      id: item.id,
      label: item.label,
      ...(item.disabled ? { disabled: true } : {}),
      run: () => {
        const now = live.current.find((row) => row.id === item.id);
        if (!now || now.disabled) return;
        setPicked(item.id);
        now.run();
      },
    })),
  }), [at]);

  if (items.length === 0) return null;
  const receipt = picked === null ? undefined : items.find((item) => item.id === picked)?.receipt;

  return (
    <>
      {receipt && (
        <span className={bare ? css.bareReceipt : css.receipt} role="status" data-doc-receipt="">{receipt}</span>
      )}
      <button
        ref={trigger}
        type="button"
        className={bare ? css.bare : ICON_DOOR}
        data-doc-menu=""
        data-lane-stage-door={bare ? 'menu' : undefined}
        aria-label={DOC_MENU_LABEL}
        aria-haspopup="menu"
        aria-expanded={open}
        data-tip={tip(DOC_MENU_LABEL)}
        /* A press on the mark keeps the reader's selection where it is, so
           COPY can still hand over what he selected rather than the file. */
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.stopPropagation();
          if (open) {
            close();
            return;
          }
          const box = event.currentTarget.getBoundingClientRect();
          setAt({ x: box.right, y: box.bottom + MENU_DROP });
        }}
      >
        {bare ? <SetGlyph name="ctl-more" size={15} /> : <MoreMark />}
      </button>
      {menu && createPortal(
        <div
          className={css.layer}
          data-doc-menu-layer=""
          /* Every press on the menu or its backdrop stays here: the surfaces
             behind a document bar act on presses of their own, and a press
             that dismissed this menu must not also close the drawer it sits
             in or focus a pane. A right click is cancelled here too, because
             stopping it keeps it from the document listener that cancels
             WebKit's page menu (lib/defaultContextMenu), whose Reload item
             reloads the whole app. */
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}
        >
          <RowMenu at={menu} onClose={close} />
        </div>,
        document.body,
      )}
    </>
  );
}
