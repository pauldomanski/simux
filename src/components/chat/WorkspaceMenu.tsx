/* ONE MENU, THREE OWNERS.
 *
 * Rename and archive left the thread row as buttons, so the right-click menu
 * is where a thread's acts live now; the artifact's three doors were already
 * here; a restored thread's one act joined them. All three draw from this one
 * list so a fourth owner cannot arrive with a fourth dress.
 *
 * THE MARKS ARE THE STRIP'S OWN. A split-right door wears `ts-iconRight` and a
 * split-down door wears `ts-iconDown`, the same two drawn shapes the strip's
 * SPLIT RIGHT and SPLIT DOWN carry, so the menu's promise and the strip's are
 * visibly the same promise. A tab of its own wears a bordered square, because
 * the strip has no shape for that and inventing a third icon language for one
 * row would be worse than a plain one.
 */

import ts from '../terminal/TabStrip.module.css';
import css from './DetachedWorkspace.module.css';

export type MenuMark = 'right' | 'down' | 'tab';

export interface MenuItem {
  label: string;
  /** The short caption on the right of a row: DEFAULT, a key, or nothing. */
  note: string;
  mark: MenuMark;
  act: () => void;
}

interface Props {
  /* `heading` rather than the obvious word, and tests/tips.test.tsx is why:
   * the HTML tooltip attribute is banned outright in this tree, the engine's
   * own box reads it and places itself where the tip layer cannot, and the
   * ban is a text sweep over every .tsx file rather than a rendered check. */
  heading: string;
  x: number;
  y: number;
  items: MenuItem[];
  onDismiss: () => void;
}

function Mark({ mark }: { mark: MenuMark }): JSX.Element {
  if (mark === 'right') {
    return (
      <span className={`${css.menuMark} ${ts.iconRight}`} aria-hidden="true">
        <span />
        <span />
      </span>
    );
  }
  if (mark === 'down') {
    return (
      <span className={`${css.menuMark} ${ts.iconDown}`} aria-hidden="true">
        <span />
        <span />
      </span>
    );
  }
  return <span className={`${css.menuMark} ${css.menuTabMark}`} aria-hidden="true" />;
}

export default function WorkspaceMenu({ heading, x, y, items, onDismiss }: Props): JSX.Element {
  return (
    <>
      {/* The dismiss layer is a button and not a div, because pressing outside
          a menu to close it is an act and the platform should say so. */}
      <button
        type="button"
        className={css.menuVeil}
        aria-label="Dismiss menu"
        data-workspace-menu-veil=""
        onClick={onDismiss}
      />
      <div
        className={css.menu}
        role="menu"
        aria-label={heading}
        data-workspace-menu=""
        style={{ left: `${Math.round(x)}px`, top: `${Math.round(y)}px` }}
      >
        <div className={`mono ${css.menuHead}`}>{heading}</div>
        {items.map((item) => (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            className={css.menuRow}
            data-menu-item={item.label}
            onClick={item.act}
          >
            <Mark mark={item.mark} />
            <span className={css.menuLabel}>{item.label}</span>
            {item.note && <span className={`mono ${css.menuNote}`}>{item.note}</span>}
          </button>
        ))}
      </div>
    </>
  );
}
