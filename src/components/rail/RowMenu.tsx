


import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useBackdropDismiss } from '../dialogs/useBackdropDismiss';
import SetGlyph from '../avatar/SetGlyph';
import css from './RowMenu.module.css';
import pickerCss from '../composer/ComposerDock.module.css';

/** What one page of the menu says and offers. The subject is the accessible
 *  label, so a screen reader always hears what the rows on screen are about. */
export interface RowMenuPage {
  subject: string;
  items: RowMenuItem[];
  /** THE SMALL HEAD OVER THE ROWS (tile 9 of the nine screens, passed 8 Oct 2026 at 03:53Z: "SCOUT" over the lane's
   *  menu), naming what the rows act on. The rail hands it up; a menu with none draws no head. Drawn for the eye only:
   *  the menu's accessible name is its subject, as before. */
  head?: string;
  /** ONE QUIET LINE UNDER THE ROWS (folders on the left side, 14 Oct 2026): what a folder's Delete does ("Its projects go
   *  back to the list. Nothing in them is deleted."), or why a lane's menu has no folder row ("A lane stays in its project.
   *  Move the project into a folder instead."). Words, not a row: it cannot be pressed. */
  note?: string;
}

/** WHAT A ROW DOES, and it is exactly one of two things.
 *
 *  `run` performs an act and the menu closes, which is every row this file has
 *  ever had. `submenu` REPLACES the page in place: the same menu, the same
 *  backdrop, the same Escape, one more list of rows. Spelled as a union so a
 *  row carrying both, or neither, does not compile: a menu item whose act is
 *  ambiguous is a menu item nobody can predict.
 *
 *  IN PLACE, AND NOT A SECOND MENU, which is the rail's own law ("one of each,
 *  for the whole rail"). A second mounted menu is a second set of dismissal
 *  rules and a second focus trap to keep in step, and it cannot be built out of
 *  this machine anyway: a row runs and THEN the menu closes, so a row that
 *  opened a menu would have it shut in the same commit. */
type RowMenuAct =
  | { run: () => void; submenu?: undefined }
  | { submenu: () => RowMenuPage; run?: undefined };

/** One row of the menu. Every one of these has somewhere to go: see the file
 *  header for why a dead item is not offered. */
export type RowMenuItem = {
  /** Stable machine id, for the tests and for the DOM. Never shown. */
  id: string;
  /** What the operator reads. */
  label: string;
  secondary?: string;
  checked?: boolean;
  disabled?: boolean;
  /** A THIN ICON FROM THE SET before the words (tile 9: rename, edit, inspect, move, archive), by its file name. A
   *  name the set does not hold draws nothing. */
  icon?: string;
  /** THE KEYS THAT DO THE SAME ACT, shown at the row's right in the quiet mono (tile 9: the Command and I keys beside
   *  Inspect). Only a shortcut the app really answers is ever handed up. Drawn by the sheet from the row's own
   *  attribute, so the row's words stay its label alone. */
  shortcut?: string;
  /** A hairline before this row (tile 9: before the archive row), setting it apart from the rows above. */
  divided?: boolean;
} & RowMenuAct;

/** An open menu: where the pointer was, what is in it, and what it is about. */
export interface RowMenuAt extends RowMenuPage {
  x: number;
  y: number;
  /** Which edge `x` names. `start`, the default, opens the menu rightward from
   *  the pointer. `end` ENDS it at `x`, for a menu dropped from a mark at the
   *  right end of a bar (pane/DocMenu), which would otherwise open over the
   *  pane beside it and be pushed back by the clamp alone. */
  align?: 'start' | 'end';
}

/** The air the menu keeps between itself and the window's own edge, in px. The
 *  rail's own outer gutter is 9px (`.list`), and a menu clamped against the
 *  viewport lands on the same line the rail already stands on. */
const MENU_EDGE = 9;

/**
 * WHERE THE MENU OPENS: at the pointer, clamped into the window.
 *
 * The same shape `ComposerDock.useCardAnchor` uses for the sub-agent card, and
 * for the same two reasons. It is MEASURED rather than computed from an item
 * count, so a menu that grows a row cannot start opening off the screen; and
 * the clamp is written with `Math.max` around the far stop so a window smaller
 * than the menu lands it on the near gutter instead of inverting and parking it
 * off the opposite edge.
 *
 * A LAYOUT EFFECT, so the correction happens before the browser paints and the
 * operator never sees the menu move. Null until it can be measured, which is
 * the first render only.
 */
function usePlacement(
  panel: { current: HTMLElement | null },
  x: number,
  y: number,
  /** The page on screen. Not read: it is in the dependency list so a page that
   *  swaps one list of rows for a taller one is measured again before paint,
   *  which is the same guarantee the note above makes about a menu that grows a
   *  row between builds. */
  page: RowMenuPage,
  align: 'start' | 'end' = 'start',
): { left: number; top: number } | null {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) {
      setAt(null);
      return undefined;
    }
    const place = (): void => {
      const box = el.getBoundingClientRect();
      const w = box.width || el.offsetWidth;
      const h = box.height || el.offsetHeight;
      const rightStop = Math.max(MENU_EDGE, window.innerWidth - w - MENU_EDGE);
      const bottomStop = Math.max(MENU_EDGE, window.innerHeight - h - MENU_EDGE);
      const want = align === 'end' ? x - w : x;
      setAt({
        left: Math.round(Math.min(Math.max(want, MENU_EDGE), rightStop)),
        top: Math.round(Math.min(Math.max(y, MENU_EDGE), bottomStop)),
      });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [panel, x, y, page, align]);
  return at;
}

export default function RowMenu({ at, onClose }: { at: RowMenuAt; onClose: () => void }) {
  const panel = useRef<HTMLDivElement | null>(null);
  /* THE PAGE ON SCREEN, which starts as the rows the rail handed up and becomes
     whatever a `submenu` row swaps in. Reset on a NEW `at`, because the rail
     builds a fresh one on every press: right clicking a second row while a
     submenu is up shows that row's own items, never the page it replaced. */
  const [page, setPage] = useState<RowMenuPage>({
    subject: at.subject, items: at.items, ...(at.head ? { head: at.head } : {}), ...(at.note ? { note: at.note } : {}),
  });
  useEffect(() => {
    setPage({
      subject: at.subject, items: at.items, ...(at.head ? { head: at.head } : {}), ...(at.note ? { note: at.note } : {}),
    });
  }, [at]);
  const placed = usePlacement(panel, at.x, at.y, page, at.align);
  /* A ROW WITH NO ICON KEEPS THE ICON'S PLACE while any row of the page has one, so every row's words start on one
     line; a page with no icons at all draws as it always did. */
  const iconed = page.items.some((item) => item.icon !== undefined);
  const backdrop = useBackdropDismiss(onClose);

  /* Escape closes it, on the CAPTURE phase and eaten. A menu is the innermost
   * thing on screen, so its Escape is the only one this press means: without
   * the stop, one key would close the menu AND clear the rail's search box,
   * which is a second act the operator did not ask for. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  /* The first item takes the keyboard, so the menu can be finished without the
   * pointer that opened it. Tab walks the rest; there is no custom arrow
   * machinery, because a three item list of real buttons does not need one. */
  useEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [page]);

  return (
    <div
      className={css.backdrop}
      data-row-menu-backdrop=""
      {...backdrop}
    >
      <div
        ref={panel}
        className={css.menu}
        role="menu"
        aria-label={page.subject}
        data-row-menu={page.subject}
        /* Unplaced draws at the pointer, which is where the operator is
           looking; the layout effect corrects it into the window before paint.
           See `usePlacement`. */
        style={{ left: `${placed?.left ?? at.x}px`, top: `${placed?.top ?? at.y}px` }}
        data-menu-left={placed ? String(placed.left) : undefined}
        data-menu-top={placed ? String(placed.top) : undefined}
      >
        {page.head && <div className={css.head} data-row-menu-head="" aria-hidden="true">{page.head}</div>}
        {page.items.map((item) => (
          <Fragment key={item.id}>
          {item.divided && <div className={css.rule} role="separator" data-menu-rule="" />}
          <button
            type="button"
            role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={item.checked}
            disabled={item.disabled}
            className={css.item}
            data-menu-item={item.id}
            data-menu-shortcut={item.shortcut}
            /* THE ACT AND THE CLOSE ARE ONE PRESS, in that order. Closing first
               would unmount the item mid handler; running first and closing
               after is what makes "the menu goes away when it has done
               something" true of every row without each row remembering to say
               so. */
            onClick={() => {
              /* A SUBMENU ROW NEITHER ACTS NOR CLOSES. It swaps the page, and
                 the effect above hands the keyboard to the first row of it, so
                 the whole of a two step choice is reachable without the pointer
                 that opened the menu. */
              if (item.disabled || item.checked) return;
              if (item.submenu) {
                setPage(item.submenu());
                return;
              }
              item.run();
              onClose();
            }}
          >
            {iconed && !item.icon && <span className={css.iconGap} data-menu-gap="" aria-hidden="true" />}
            {item.checked !== undefined ? (
              <span className={css.choice}>
                <span className={pickerCss.modelRowBody}>
                  <span>{item.label}</span>
                  {item.secondary && <span className={pickerCss.menuRowNote}>{item.secondary}</span>}
                </span>
                <span aria-hidden="true" className={pickerCss.menuRowMark}>{item.checked ? '✓' : ''}</span>
              </span>
            ) : (
              <>
                {item.icon && <SetGlyph name={item.icon} size={14} className={css.icon} />}
                <span className={css.label}>{item.label}</span>
                {/* A ROW THAT OPENS A SECOND LIST says so with the set's chevron (tile 9: Move to project). */}
                {item.submenu && <SetGlyph name="compose-chevron" size={12} className={css.more} />}
              </>
            )}
          </button>
          </Fragment>
        ))}
        {page.note && <div className={css.note} data-row-menu-note="">{page.note}</div>}
      </div>
    </div>
  );
}
