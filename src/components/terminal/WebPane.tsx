


import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useStore } from '../../store/useStore';
import { failureText, reportFailure } from '../../lib/alert';
import { hasNativeShell } from '../../lib/reveal';
import { useTip } from '../../lib/tips';
import { readTypedAddress, webHost } from '../../lib/webAddress';
import { webLinkRoute } from '../../lib/webLink';
import {
  actOnTab, hideTab, navigateTab, openInChrome, showTab, tabState, watchBounds, watchTab, type TabState,
} from '../../lib/webTab';
import type { Pane } from '../../types/estate';
import { DOOR } from '../pane/door';
import { LaneDoor } from '../pane/LaneDoor';
import css from './WebPane.module.css';

export interface WebPaneProps {
  pane: Pane;
  paneIndex: number;
  multi: boolean;
  focused: boolean;
  span: boolean;
}

/** What the box says where there is no page over it yet. */
export const WEB_PANE_EMPTY = 'Type an address above, or press a link anywhere in SIMUX.';
export const WEB_PANE_COVERED = 'The page is hidden while a SIMUX menu or panel is open over it.';
export const WEB_PANE_NO_SHELL = 'Browser tabs open in the SIMUX app.';
/** Said when this Mac cannot keep a browser for each project: never shared in silence. */
export const WEB_PANE_SHARED_STORE = 'This Mac is older than macOS 14, so every project shares one set of sign ins here.';
/** Said while the project stores wait for their test: never shared in silence. */
export const WEB_PANE_SHARED_SWITCH = 'Every project shares one set of sign ins for now.';
const CHROME_NOTE = 'This site is set to open in Chrome, so it opened there.';

function failed(what: string): (err: unknown) => void {
  return (err) => reportFailure(what, failureText(err));
}

export default function WebPane({ pane, paneIndex, multi, focused, span }: WebPaneProps): JSX.Element {
  const tip = useTip();
  const setWebPage = useStore((s) => s.setWebPage);
  const focusPane = useStore((s) => s.focusPane);
  const url = pane.url ?? '';
  const hasPage = url !== '';
  const native = hasNativeShell();

  const [state, setState] = useState<TabState>(() => tabState(pane.id));
  useEffect(() => {
    setState(tabState(pane.id));
    return watchTab(pane.id, setState);
  }, [pane.id]);

  /* THE ADDRESS FIELD shows where the page is, until he starts typing. */
  const [typed, setTyped] = useState(url);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { if (!editing) setTyped(url); }, [url, editing]);
  const field = useRef<HTMLInputElement>(null);
  /* A CLICK INTO THE ADDRESS SELECTS ALL OF IT, as it does in Safari and
   * Chrome, so one press of Copy or one word typed acts on the whole address.
   * The focus handler selects it, and in WebKit the same click's mouseup then
   * put the caret where the pointer was and dropped the selection (hub round
   * 1048, 1 Oct: Edit, Copy after a click copied nothing). So the mouseup of
   * the click that focused the field is cancelled; a click into a field that
   * already has the keyboard places the caret as usual. */
  const focusingClick = useRef(false);

  /* A NEW TAB WAITS FOR AN ADDRESS with the field ready for typing. */
  useEffect(() => {
    if (!hasPage) field.current?.focus();
  }, [hasPage]);

  /* THE VIEW FOLLOWS THE BOX. The address rides a ref: the view is made at the
   * address it has when it first shows, and after that the page goes where he
   * browses without this effect running again, which would hide and show the
   * view on every page he opens. */
  const box = useRef<HTMLDivElement>(null);
  const address = useRef(url);
  address.current = url;
  /* The project's browser is fixed when the tab opens; it rides a ref like the address, so a rename or a move of the
   * lane never hides and shows the view. */
  const project = useRef(pane.browserProject);
  project.current = pane.browserProject;
  useEffect(() => {
    const el = box.current;
    if (!el || !hasPage || !native) return undefined;
    const stop = watchBounds(el, (rect) => {
      void showTab(pane.id, address.current, rect, project.current).catch(failed('Could not show that browser tab.'));
    });
    return () => {
      stop();
      /* PUT AWAY, SO QUIET (closed page sound, 28 Oct 2026): the tab is left (the way back to the lane, another tab, the
       * lane left), so the page's media is held with the view (lib/webTab `hideTab`). The page is kept. */
      void hideTab(pane.id, true).catch(() => undefined);
    };
  }, [pane.id, hasPage, native]);

  const go = (event: FormEvent): void => {
    event.preventDefault();
    const read = readTypedAddress(typed);
    if (read.kind === 'refused') {
      setNote(read.reason);
      return;
    }
    setNote(null);
    setEditing(false);
    field.current?.blur();
    if (webLinkRoute(read.url).kind === 'chrome') {
      setNote(CHROME_NOTE);
      void openInChrome(read.url).catch(failed('Could not open that page in Chrome.'));
      return;
    }
    setWebPage(pane.id, { url: read.url });
    /* A tab with a page already goes there; a new one is made there by the
     * effect above, the moment the store gives it an address. */
    if (hasPage) void navigateTab(pane.id, read.url).catch(failed('Could not open that address.'));
  };

  const cls = ['sidePane', css.pane, multi && focused ? 'sidePaneFocused' : '', span ? 'sidePaneSpan' : ''].join(' ');
  const problem = note ?? state.problem ?? null;

  return (
    

    <section
      className={cls}
      data-closed-card
      data-web-pane={pane.id}
      onMouseDown={() => { if (paneIndex >= 0) focusPane(paneIndex); }}
    >
      <form className={`mono ${css.bar}`} data-web-bar="" onSubmit={go}>
        {
}
        <LaneDoor />
        <span className={css.globe} aria-hidden="true" />
        <button
          type="button"
          className={DOOR}
          data-web-back=""
          disabled={!state.canGoBack}
          data-tip={tip('Go back a page')}
          onClick={() => { void actOnTab(pane.id, 'back').catch(failed('Could not go back.')); }}
        >
          BACK
        </button>
        <button
          type="button"
          className={DOOR}
          data-web-forward=""
          disabled={!state.canGoForward}
          data-tip={tip('Go forward a page')}
          onClick={() => { void actOnTab(pane.id, 'forward').catch(failed('Could not go forward.')); }}
        >
          FORWARD
        </button>
        <button
          type="button"
          className={DOOR}
          data-web-reload={state.loading ? 'stop' : 'reload'}
          disabled={!hasPage}
          data-tip={tip(state.loading ? 'Stop loading this page' : 'Load this page again')}
          onClick={() => {
            void actOnTab(pane.id, state.loading ? 'stop' : 'reload').catch(failed('Could not reload that page.'));
          }}
        >
          {state.loading ? 'STOP' : 'RELOAD'}
        </button>
        <input
          ref={field}
          className={css.address}
          data-web-address=""
          aria-label="Address"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          placeholder="Type a web address"
          value={typed}
          onMouseDown={(event) => { focusingClick.current = document.activeElement !== event.currentTarget; }}
          onMouseUp={(event) => {
            if (focusingClick.current) event.preventDefault();
            focusingClick.current = false;
          }}
          onFocus={(event) => { setEditing(true); event.currentTarget.select(); }}
          onBlur={() => { setEditing(false); focusingClick.current = false; }}
          onChange={(event) => { setTyped(event.target.value); setNote(null); }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setTyped(url);
              setNote(null);
              event.currentTarget.blur();
            }
          }}
        />
        <button
          type="button"
          className={DOOR}
          data-web-chrome=""
          disabled={!hasPage}
          data-tip={tip(hasPage ? `Open ${webHost(url) || 'this page'} in Chrome` : undefined)}
          onClick={() => { void openInChrome(url).catch(failed('Could not open that page in Chrome.')); }}
        >
          OPEN IN CHROME
        </button>
      </form>
      {problem && <p className={css.problem} data-web-problem="">{problem}</p>}
      {!problem && state.sharedStore && (
        <p className={css.problem} data-web-shared-store="">
          {state.sharedReason === 'switch' ? WEB_PANE_SHARED_SWITCH : WEB_PANE_SHARED_STORE}
        </p>
      )}
      <div ref={box} className={css.view} data-web-view={hasPage ? 'page' : 'empty'}>
        {!hasPage && <p className={css.empty}>{native ? WEB_PANE_EMPTY : WEB_PANE_NO_SHELL}</p>}
        {hasPage && state.covered && <p className={css.empty} data-web-covered="">{WEB_PANE_COVERED}</p>}
      </div>
    </section>
  );
}
