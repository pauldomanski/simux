

import { createPortal } from 'react-dom';
import { failureText, reportFailure } from '../../lib/alert';
import { BROWSER_WINDOW_WORDS, openBrowserWindow } from '../../lib/browserWindow';
import { useTip } from '../../lib/tips';
import css from './BrowserWindow.module.css';

/** The glyph's size in the head, in points: the page bar's glyph size. */
export const OPEN_WINDOW_GLYPH = 16;

/** A WINDOW WITH AN ARROW OUT OF IT, on the set's 24 grid: the window's frame left open at its top right corner, where the
 *  arrow leaves it. */
export function WindowOutGlyph({ size = OPEN_WINDOW_GLYPH }: { size?: number }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-browser-window-glyph=""
    >
      <path d="M10.75 4.75h-4a3 3 0 0 0-3 3v9.5a3 3 0 0 0 3 3h9.5a3 3 0 0 0 3-3v-4" />
      <path d="M11.75 12.25l8.5-8.5" />
      <path d="M14.75 3.75h5.5v5.5" />
    </svg>
  );
}

/** The key, drawn into the head's doors slot (null until the head has mounted: nothing is drawn yet). */
export function OpenWindowKey({ slot, view }: { slot: HTMLElement | null; view: string }): JSX.Element | null {
  const tip = useTip();
  if (slot === null) return null;
  const press = (): void => {
    void openBrowserWindow(view).catch(
      (err: unknown) => reportFailure(BROWSER_WINDOW_WORDS.openFailed, failureText(err)),
    );
  };
  return createPortal(
    <button
      type="button"
      className={css.openKey}
      aria-label={BROWSER_WINDOW_WORDS.open}
      data-tip={tip(BROWSER_WINDOW_WORDS.open)}
      data-browser-window-open={view}
      onClick={press}
    >
      <WindowOutGlyph />
    </button>,
    slot,
  );
}
