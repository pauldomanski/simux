/**
 * THE TWO LINES THAT CAN STAND ABOVE THE PAGE BAR (browser build 1, step A5, 14 Oct 2026), drawn from the sheets
 * tiles/key/browser-project-b-change-ink.html and browser-project-b-general-ink.html (`.br-line`).
 *
 * Each is an ORDINARY ROW OF THE BODY'S COLUMN, never a layer: the page's place is the element under every row, and the
 * rectangle reported to the native half is that element's own, so a row that appears pushes the page down by its height
 * and nothing of SIMUX's stands over the page. The height is set from BROWSER_LINE_ROW so a test reads it.
 *
 *   - THE SHARED STORE LINE says that projects share one set of sign ins, in A1's words for the reason the view's state
 *     gives. It carries a close mark, "Hide this line"; hidden, it stays hidden for every browser until SIMUX restarts
 *     (module state, never saved). It never shows when each project has its own store; on a Mac where a project's tab
 *     got a store of its own it says so instead, in the same slot, as one plain line ("This project keeps its own sign
 *     ins."), the same row, the same key and the same hidden flag (21 Nov 2026).
 *   - THE LINK LINE says why the browser up is not the lane's own, when a link from another project (or from outside
 *     SIMUX) opened it, and offers one key to use the lane's own browser instead.
 *
 * ORDER when both stand: the shared store line, then the link line, then the page bar (StageWeb).
 */
import { useSyncExternalStore } from 'react';
import {
  BROWSER_OWN_STORE_WORDS, BROWSER_SHARED_HIDE, BROWSER_SHARED_STORE_WORDS, linkLineSentence, ownBrowserKeyWords,
} from '../../../lib/browserWords';
import { useTip } from '../../../lib/tips';
import type { SharedReason } from '../../../lib/webTab';
import { ProjectTile, useProjectName } from './ProjectMarker';
import css from './LinkRows.module.css';

/** The height of each of the two lines, in points (the sheet's `.br-line`). */
export const BROWSER_LINE_ROW = 34;

/* ---- the shared store line's hidden state: one flag for every browser, until SIMUX restarts ---- */
let sharedHidden = false;
const subs = new Set<() => void>();
const hear = (cb: () => void): (() => void) => {
  subs.add(cb);
  return () => { subs.delete(cb); };
};

/** Forget that the line was hidden (a test's reset; nothing in the app calls it). */
export function resetSharedStoreLineForTest(): void {
  sharedHidden = false;
  subs.forEach((cb) => cb());
}

const CLOSE = (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinecap="round" aria-hidden="true">
    <path d="M4.5 4.5l7 7" /><path d="M11.5 4.5l-7 7" />
  </svg>
);

/** The shared store line. Draws nothing when the store is not shared, or when it was hidden. `own` (a project's tab got a
 *  store of its own) draws the own sign ins line in its place when the store is not shared. */
export function SharedStoreLine(
  { shared, reason, own = false }: { shared: boolean; reason: SharedReason | undefined; own?: boolean },
): JSX.Element | null {
  const tip = useTip();
  const hidden = useSyncExternalStore(hear, () => sharedHidden, () => sharedHidden);
  const ownLine = own && !shared;
  if ((!shared && !ownLine) || hidden) return null;
  const words = ownLine
    ? BROWSER_OWN_STORE_WORDS
    : reason === 'switch' ? BROWSER_SHARED_STORE_WORDS.switch : BROWSER_SHARED_STORE_WORDS.oldMac;
  return (
    <div
      className={css.line}
      style={{ height: BROWSER_LINE_ROW }}
      data-browser-shared-line={ownLine ? undefined : reason ?? 'oldMac'}
      data-browser-own-store-line={ownLine ? '' : undefined}
    >
      <span className={css.words}>{words}</span>
      <button
        type="button"
        className={css.close}
        aria-label={BROWSER_SHARED_HIDE}
        data-tip={tip(BROWSER_SHARED_HIDE)}
        data-browser-shared-hide=""
        onClick={() => { sharedHidden = true; subs.forEach((cb) => cb()); }}
      >
        {CLOSE}
      </button>
    </div>
  );
}

/** The link line. `from` is the project the link came from (null: outside SIMUX); `own` is the lane's own project (null:
 *  none). One press of the key calls `onUse` once. */
export function LinkLine({ from, own, onUse }: { from: string | null; own: string | null; onUse: () => void }): JSX.Element {
  const fromName = useProjectName(from);
  const ownName = useProjectName(own);
  const sentence = linkLineSentence(from === null ? null : fromName);
  return (
    <div className={css.line} style={{ height: BROWSER_LINE_ROW }} data-browser-link-line={from ?? 'outside'}>
      <ProjectTile project={from} />
      <span className={css.words} data-browser-link-words="">{sentence}</span>
      <button type="button" className={css.use} data-browser-link-use="" onClick={onUse}>
        {ownBrowserKeyWords(own === null ? null : ownName)}
      </button>
    </div>
  );
}
