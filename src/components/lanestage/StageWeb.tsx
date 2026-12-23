

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { failureText, reportFailure } from '../../lib/alert';
import { browserChromeFellBack, browserOutsideNote, readTyped } from '../../lib/browserWords';
import { outsideBrowserNow, outsideName } from '../../lib/outsideBrowser';
import {
  BROWSER_EMPTIED, BROWSER_NEW_TAB, closeBrowserTab, isNewBrowserTab, markBrowserSeen, moveBrowserTab, openNewBrowserTab, reopenBrowserTab,
  showBrowserTab, startBrowserTabs, useBrowserTabs, useClosedBrowserTabs,
} from '../../lib/browserTabs';
import { emptyProjectBrowser } from '../../lib/browserClose';
import { dropStill, keepStill, STAGE_WEB_STILL_WAIT_MS, useKeptStill } from '../../lib/browserStill';
import { bringBrowserBack } from '../../lib/browserWindow';
import { sendTabAct, tabsRelayArmed } from '../../lib/browserTabsRelay';
import { browserDoorLinks, openBrowserOnStage } from '../../lib/laneStageDoor';
import { hasNativeShell } from '../../lib/reveal';
import { registerPageTabKeys, tabToShow, type PageTabKey } from '../../lib/pageTabKeys';
import { sendToChrome, webLinkRoute } from '../../lib/webLink';
import {
  actOnTab, hideTab, isTabAway, navigateTab, openInChrome, showTab, tabState, watchAway, watchBounds, watchTab,
  webTabStill, type PaneRect, type TabState,
} from '../../lib/webTab';
import { useStore } from '../../store/useStore';
import { OpenWindowKey } from '../browserWindow/OpenWindowKey';
import type { StageMotion } from './LaneStage';
import { LinkLine, SharedStoreLine } from './browser/LinkRows';
import { useProjectName } from './browser/ProjectMarker';
import { SavedPlacesKey } from './browser/InertKeys';
import { PageBar, ProgressRow } from './browser/PageBar';
import { TabRow, type TabCardWhere, type TabListWhere, type TabRowHold, type TabRowHolder } from './browser/TabRow';
import { SavedPlacesList } from './browser/SavedPlacesList';
import { useSheetBeside } from './sheetBeside';
import css from './StageWeb.module.css';

/** How far the page rectangle sits inside the sheet's left, right and bottom edges, in points. StageWeb.module.css's
 *  `.page` margin (0, 6, 6) says the same number, and tests/stageWebPiece reads the two against each other: the page is
 *  an element of the body's column and takes its place from that margin, so nothing here lays it out by this constant. */
export const STAGE_WEB_INSET = 6;
/** How long a card at rest is waited on before the view is shown: past the commit that learns of a move (see above). */
export const STAGE_WEB_SETTLE_TICK_MS = 0;

export interface StageWebProps {
  /** The browser's view name (lib/browserPage `browserViewName`), which is the key of its record in the store. */
  view: string;
  /** The project the browser belongs to, or null for General. It picks the store of sign ins the view is made in. */
  project: string | null;
  /** The card's motion; absent reads at rest. */
  motion?: StageMotion;
  /** THE LANE'S OWN PROJECT (step A5), or null for a lane in none: the browser the link line offers instead of this one.
   *  Absent: the lane is not known here, and no link line stands. */
  ownProject?: string | null;
  /** Where the link that opened this browser came from (the piece's `cameFrom`): a project's id, or null for a link from
   *  outside SIMUX. The link line stands only when this is given and the browser is not the lane's own. */
  cameFrom?: string | null;
  /** THE SHEET'S RISE (the one sheet over the chat card, the Hairline way, 14 Oct 2026): how long the sheet that holds
   *  this body moves as it comes, in milliseconds. The sheet rises by a transform, which a native view does not follow,
   *  so the view is hidden for that long after the body mounts, as for any move, and shown at the settled rectangle. Not
   *  waited under Reduce Motion, where the sheet does not move. Absent or 0: nothing to wait out. The stand in drawn
   *  meanwhile is the browser's kept picture (lib/browserStill), as for any move. */
  enterMs?: number;
  /** THE SHEET HEAD'S DOORS SLOT (step B2), null until the head has mounted: the saved places key is drawn into it. Absent:
   *  no head hands one down, and no key is drawn. */
  doorsSlot?: HTMLElement | null;
  /** THE LANE THIS STAGE BELONGS TO (step B2): its id, for the face of the send to the lane key, and the name its header
   *  draws. The send key is drawn only when both are given. */
  laneId?: string;
  laneName?: string;
  /** WHERE THIS BODY STANDS (browser build C, step 2): 'stage', the default, on a lane's stage, or 'window' in the browser's own
   *  window (components/browserWindow/BrowserWindow). See IN ITS OWN WINDOW above. */
  mode?: 'stage' | 'window';
  /** In its own window: main has said the page is this window's, so this body may show it. Ignored on a stage. */
  held?: boolean;
  /** In its own window: the page's place as measured there, each time it changes. Absent: nobody is told. */
  onPlace?: (rect: PaneRect) => void;
}

const AT_REST: StageMotion = { move: null, leaving: false };

/** Reduce Motion, as the system says it now. */
function reduceMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Who shows each view now. Module level because two bodies, in two lanes, can name one view. */
const owners = new Map<string, symbol>();

/** WHERE THE TAB LIST DRAWS BESIDE A LIVE PAGE that gave no picture (the lead's held picture rule, 17 Nov 2026, 05:33Z):
 *  toward the chat while the sheet stands beside it, as the saved places list opens there. */
export const TAB_LIST_BESIDE_CHAT: TabListWhere = 'chat';
/** ...and over the chat card or in the page's own window, where nothing stands beside the page: a band of the tab row,
 *  pushing the page bar and the live page down, as the suggestions band does. One line. */
export const TAB_LIST_BESIDE_ELSEWHERE: TabListWhere = 'band';
/** WHERE THE HOVER CARD DRAWS BESIDE A LIVE PAGE that gave no picture: above its tab, over the sheet's head, as the app's
 *  tips stand above their key. One line. */
export const TAB_CARD_BESIDE: TabCardWhere = 'above';

/** Who holds the page's place now (see ONE ROUTE HOLDS THE PAGE FOR ALL THREE). */
type PageHolder = 'places' | TabRowHolder;
interface PageHold {
  view: string;
  by: PageHolder;
  /** A picture came for this ask: the page as it stood as it opened. */
  picture: boolean;
  /** A live view stood when it was asked. */
  live: boolean;
}

export default function StageWeb({ view, project, motion = AT_REST, enterMs = 0, ownProject, cameFrom, doorsSlot = null, laneId, laneName, mode = 'stage', held = false, onPlace }: StageWebProps): JSX.Element {
  const native = hasNativeShell();
  /* IN ITS OWN WINDOW (see the header): this body is the window's, which holds the page. */
  const inWindow = mode === 'window';
  /* The window's measure goes to whoever asked for it now, so a new callback is no reason to measure again. */
  const placeTo = useRef(onPlace);
  placeTo.current = onPlace;
  const address = useStore((s) => s.browserPages[view]?.address ?? '');
  const title = useStore((s) => s.browserPages[view]?.title ?? '');
  /* THIS BROWSER'S TABS (lib/browserTabs), null while it has had one page. */
  const tabs = useBrowserTabs(view);
  const hasPage = address !== '';
  /* HE HAS THIS BROWSER'S PAGE UP (lib/browserTabs `markBrowserSeen`): a link he presses later keeps it as a tab. */
  useEffect(() => { if (hasPage) markBrowserSeen(view); }, [view, hasPage]);
  /* THE ROW FROM THE FIRST PAGE (the lead's mail of 16 Nov 2026, 18:01Z): a page shown here with no tab list yet gets its
   * one tab, so the row and its close key stand (nothing when the browser has a list). A layout effect, so the row is in
   * the first frame painted and the page's place is measured under it. On a lane's stage only: a page's own window keeps
   * no tab list (lib/persist `startPersistence`), and its tabs stay main's. */
  useLayoutEffect(() => {
    if (!inWindow && address !== '') startBrowserTabs(view, address);
  }, [view, address, inWindow]);
  const projectName = useProjectName(project);
  const picture = useKeptStill(view, address);
  /* What the tab can do now, for the page bar: back, forward, loading and the problem line. */
  const [state, setState] = useState<TabState>(() => tabState(view));
  useEffect(() => {
    setState(tabState(view));
    return watchTab(view, setState);
  }, [view]);
  /* THE PAGE IS IN A WINDOW OF ITS OWN (see the header): that window shows it, and this body does not. In the window
   * itself the page is away by design, so it is away from here only on a stage. */
  const [away, setAway] = useState<boolean>(() => isTabAway(view));
  useEffect(() => {
    setAway(isTabAway(view));
    return watchAway(view, setAway);
  }, [view]);
  const awayHere = away && !inWindow;
  /* IN ITS OWN WINDOW nothing is shown until the page is that window's, AND (slice 4) until main's list has come: every tab
   * has its own view there, and a show that names no tab would make the browser's old single view beside them. A window
   * whose relay could not be armed has no list and shows as it did. */
  const mayShow = inWindow ? held && (tabs !== null || !tabsRelayArmed(view)) : !awayHere;
  /* THE TAB SHOWN NOW (slice 4): the one whose own live page this body shows. It rides a ref, as the address does, so a tab
   * pressed is no reason to hide and show the view: the effect below that follows it asks the native half to show the
   * other tab's view in the same place. */
  const tabId = tabs?.shown;
  const tabNow = useRef(tabId);
  tabNow.current = tabId;
  /* Where the view was last placed, and which tab it was last asked to show here. */
  const lastRect = useRef<PaneRect | null>(null);
  const askedTab = useRef<string | undefined>(undefined);
  /* A line about an address that went to Chrome, until he types again or the page changes: it spoke of the page he was
   * on, so another page (a tab pressed, a link opened, a page he browsed to) takes it away. */
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { setNote(null); }, [address]);
  /* The sheet's rise, read once as the body mounts: a new piece mounts a new sheet, and so a new body. */
  const [rising, setRising] = useState(() => enterMs > 0 && !reduceMotion());
  useEffect(() => {
    if (!rising) return undefined;
    const timer = window.setTimeout(() => setRising(false), enterMs);
    return () => window.clearTimeout(timer);
  }, [rising, enterMs]);
  /* HIS DRAG OF THE DIVIDER is a move as well (the browser beside the chat, 15 Nov 2026, ./LaneSplit): the view is hidden
   * while the page's place follows his pointer, its picture stands in, and it is shown once where he lets go. */
  const settled = motion.move === null && !motion.leaving && motion.settling !== true && motion.sizing !== true && !rising;
  /* The address rides a ref, as WebPane's does: a page he browses to is not a reason to hide and show the view. */
  const now = useRef(address);
  now.current = address;
  /* THE PAGE GOT NO ANSWER (lib/browserReach): the sentence saying why, while it stands. The view is hidden meanwhile. */
  const unreachedLine = state.unreached?.line ?? null;
  const unreached = unreachedLine !== null;
  /* The page's place: the element under the rows. THE VIEW IS LAID OVER THIS ELEMENT'S OWN RECTANGLE. */
  const page = useRef<HTMLDivElement>(null);
  /* The body's own box, which the saved places list is placed in. */
  const box = useRef<HTMLDivElement>(null);
  /* WHO HOLDS THE PAGE'S PLACE (see the header): the saved places list, the tab list or the hover card, or nobody. Kept by
   * the view's name, so a body handed another browser's view never draws the first one's list. */
  const [hold, setHold] = useState<PageHold | null>(null);
  const pageHold = hold !== null && hold.view === view ? hold : null;
  const placesOpen = pageHold?.by === 'places';
  /* Over the page's place: the view is hidden while it stands (the saved places list always; the tab list and the card
   * with a fresh picture, or with no live view to hide). */
  const overPage = pageHold !== null && (pageHold.by === 'places' || pageHold.picture || !pageHold.live);
  /* What holds the place over it is drawn one commit after the commit that hides the view, never in it. */
  const [overDrawn, setOverDrawn] = useState(false);
  /* The holder whose picture is on its way, and the one still wanted when it comes (a card the pointer left meanwhile is
   * not drawn). */
  const asking = useRef<PageHolder | null>(null);
  const wanted = useRef<PageHolder | null>(null);
  /* Which ask is this body's own now: an answer to an ask taken over by a later one is dropped unread. */
  const askSeq = useRef(0);
  const closedTabs = useClosedBrowserTabs(view);
  /* NOTHING OVER THE PAGE BESIDE THE CHAT (the browser beside the chat, 15 Nov 2026): while this body's sheet stands beside
   * the lane's chat (./sheetBeside), the saved places list opens toward the chat, never over the page's place
   * (./browser/SavedPlacesList, TOWARD THE CHAT). Every other thing the head and the page bar open is a row of this column
   * or a tip drawn above its key, over the head, so nothing else ever stands over the page there. */
  const beside = useSheetBeside();
  const placesKey = useRef<HTMLButtonElement>(null);
  /* Whether this body shows the view now: set as it asks for the show, cleared as the show effect ends. */
  const viewUp = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useLayoutEffect(() => {
    const el = page.current;
    if (!settled || !hasPage || !native || el === null || unreached || overPage || !mayShow) return undefined;
    const me = Symbol(view);
    let stop: (() => void) | null = null;
    let shown = false;
    /* A rectangle reported after this effect has ended (a move began, the list opened) shows nothing. */
    let live = true;
    const timer = window.setTimeout(() => {
      stop = watchBounds(el, (rect) => {
        if (!live) return;
        shown = true;
        viewUp.current = true;
        owners.set(view, me);
        lastRect.current = rect;
        askedTab.current = tabNow.current;
        /* IN ITS OWN WINDOW the place is also handed on (see the header). */
        if (inWindow) placeTo.current?.(rect);
        void showTab(view, now.current, rect, project ?? undefined, tabNow.current).catch(
          (err: unknown) => reportFailure('Could not show the browser.', failureText(err)),
        );
      });
    }, STAGE_WEB_SETTLE_TICK_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
      stop?.();
      if (shown) viewUp.current = false;
      /* Hidden as the move begins, the card leaves, the saved places list opens or the body goes: never left over the chat
       * or under the list. Only by the body that still owns the view: another lane's body may have taken it, and its show
       * must not be hidden by this one. */
      if (shown && owners.get(view) === me) {
        owners.delete(view);
        void hideTab(view).catch(() => undefined);
      }
    };
  }, [view, project, hasPage, native, settled, unreached, overPage, mayShow, inWindow]);

  /* A TAB PRESSED SHOWS ITS OWN VIEW (slice 4, one live page per tab). While this body shows the page, a change of the shown
   * tab asks the native half to show that tab's view at the place the page already stands in: a view that exists is only
   * brought up, with whatever was typed in it, and one that does not (never shown, or let go to keep memory down) is made
   * at the tab's address, which is its first load. Nothing is navigated. The view is not hidden and shown again: the native
   * show hides the browser's other views itself. While the body shows nothing (a move, a list, a New Tab, a page that got no
   * answer) this asks nothing: the effect above shows the tab shown by then when it stands up again. */
  useLayoutEffect(() => {
    const rect = lastRect.current;
    if (!viewUp.current || rect === null || tabId === undefined || askedTab.current === tabId) return;
    const tab = tabs?.tabs.find((t) => t.id === tabId);
    const url = tab !== undefined && tab.address !== '' ? tab.address : now.current;
    if (url === '') return;
    askedTab.current = tabId;
    void showTab(view, url, rect, project ?? undefined, tabId).catch(
      (err: unknown) => reportFailure('Could not show the browser.', failureText(err)),
    );
  }, [tabId, tabs, view, project]);

  /* THE LIST IS DRAWN ONLY ONCE THE VIEW IS HIDDEN. Every layout cleanup of a commit runs before any layout setup, so in
   * the commit that opens the list the show effect above has already asked for the hide when this runs, and the list it
   * draws comes in the next commit, still before the browser paints. The same for the tab list and the card. */
  useLayoutEffect(() => {
    setOverDrawn(overPage);
  }, [overPage]);

  const act = useCallback((what: 'back' | 'forward' | 'reload' | 'stop') => {
    const words = { back: 'Could not go back.', forward: 'Could not go forward.', reload: 'Could not reload that page.', stop: 'Could not stop that page.' };
    void actOnTab(view, what).catch((err: unknown) => reportFailure(words[what], failureText(err)));
  }, [view]);

  /* TRY AGAIN loads the record's address afresh: a navigation, which clears the line (lib/webTab `navigateTab` begins a new
   * watch), and the view is shown again by the effect above as the line goes. A reload would be the wrong act: a view
   * whose load never committed has no page for the reload to reload. */
  const tryAgain = useCallback(() => {
    void navigateTab(view, now.current).catch((err: unknown) => reportFailure('Could not open that address.', failureText(err)));
  }, [view]);

  /* ONE ADDRESS INTO THIS BROWSER, as the browser's door sends it (lib/laneStageDoor `openBrowserOnStage`, which sets the
   * record and navigates a view that exists): what he typed, a saved place, or the page of a tab he pressed. */
  const load = useCallback((url: string) => {
    if (inWindow) {
      /* IN ITS OWN WINDOW the address goes to this browser alone (see the header): the record takes it, and the page goes
       * there once the record has, as the stage door's own navigate sends it. An address it already holds sends nowhere. */
      const store = useStore.getState();
      const before = store.browserPages[view]?.address ?? '';
      if (before === url) return;
      store.setBrowserAddress(view, url);
      /* A NEW TAB has no view yet (slice 4): its first address is only the record's, and this body's show makes the view at
       * it. A navigation asked of the browser would reach the shown view, which is the tab he left. */
      if (before !== '' && useStore.getState().browserPages[view]?.address === url) {
        void navigateTab(view, url).catch((err: unknown) => reportFailure('Could not open that address.', failureText(err)));
      }
      return;
    }
    const st = useStore.getState();
    openBrowserOnStage(
      st.agent,
      { project, address: url },
      {
        ensure: (p) => useStore.getState().ensureBrowserPage(p),
        addressOf: (v) => useStore.getState().browserPages[v]?.address ?? '',
        setAddress: (v, a) => useStore.getState().setBrowserAddress(v, a),
        ...browserDoorLinks(),
      },
    );
  }, [project, view, inWindow]);

  /* WHAT HE TYPED GOES THROUGH THE BROWSER'S DOOR ONCE (`load`). An address Chrome should have goes to Chrome, with its
   * reason shown, as WebPane does. */
  const go = useCallback((typed: string) => {
    const read = readTyped(typed);
    if (read.kind === 'none') return;
    setNote(null);
    if (webLinkRoute(read.url).kind === 'chrome') {
      /* The line names the browser it really went to, once it has gone (the browser audit's fix 5). */
      void openInChrome(read.url)
        .then((opened) => setNote(browserOutsideNote(opened)))
        .catch((err: unknown) => reportFailure(`Could not open that page in ${outsideName(outsideBrowserNow())}.`, failureText(err)));
      return;
    }
    load(read.url);
  }, [load]);

  /* A TAB PRESSED shows its page; A TAB CLOSED goes, and when it was the shown one its neighbour's page is shown
   * (lib/browserTabs). The shown tab keeps the page it is on now, the record's address. ONE VIEW PER TAB (slice 4): the
   * record takes the pressed tab's address and the effect above shows that tab's own view, which loads only when it has
   * none; the view of a tab that closed is closed by lib/webTab's watch on the lists. */
  const showTabPage = useCallback((id: string) => {
    /* IN ITS OWN WINDOW the press goes to main, which owns the list and loads the page (lib/browserTabsRelay). */
    if (inWindow && sendTabAct(view, now.current, { op: 'show', id })) { setNote(null); return; }
    const next = showBrowserTab(view, id, now.current);
    if (next === null) return;
    setNote(null);
    /* A NEW TAB shown: the record holds no page, and the browser shows its empty face (see the header). */
    if (next === BROWSER_NEW_TAB) {
      useStore.getState().clearBrowserAddress(view);
      return;
    }
    useStore.getState().setBrowserAddress(view, next);
  }, [view, inWindow]);
  const closeTabPage = useCallback((id: string) => {
    if (inWindow && sendTabAct(view, now.current, { op: 'close', id })) { setNote(null); return; }
    const next = closeBrowserTab(view, id, now.current);
    if (next === null) return;
    setNote(null);
    /* THE LAST TAB CLOSED EMPTIES THE BROWSER (the browser audit's fix 2): no page up, no mark, the view released. */
    if (next === BROWSER_EMPTIED) {
      emptyProjectBrowser(view);
      return;
    }
    if (next === BROWSER_NEW_TAB) {
      useStore.getState().clearBrowserAddress(view);
      return;
    }
    useStore.getState().setBrowserAddress(view, next);
  }, [view, inWindow]);

  /* OPEN IN CHROME: the page he is on, out of SIMUX: Chrome by its own command where it is installed, else the Mac's own
   * browser (the browser audit's fix 5). A Chrome that refused it is said in one line naming where it went instead. */
  const toChrome = useCallback(() => {
    const at = now.current;
    if (at === '') return;
    setNote(null);
    void sendToChrome(at)
      .then((opened) => { if (opened.fellBack) setNote(browserChromeFellBack(opened.went)); })
      .catch((err: unknown) => reportFailure(`Could not open that page in ${outsideName(outsideBrowserNow())}.`, failureText(err)));
  }, []);

  /* THE PAGE GIVEN BACK by its holder, and nothing it still waits on is drawn. */
  const releaseHold = useCallback((by: PageHolder) => {
    if (wanted.current === by) wanted.current = null;
    setHold((h) => (h !== null && h.by === by ? null : h));
  }, []);

  /* THE SAVED PLACES LIST CLOSES, and the key takes the keyboard back unless a press elsewhere is taking it. */
  const closePlaces = useCallback((keyTakesKeyboard: boolean) => {
    releaseHold('places');
    if (keyTakesKeyboard) placesKey.current?.focus({ preventScroll: true });
  }, [releaseHold]);

  /* THE ONE ASK (see the header): the page is held for `by`, with the picture its own rule asks for. */
  const askHold = useCallback((by: PageHolder) => {
    const now0 = hold !== null && hold.view === view ? hold : null;
    /* The card does not take the page from the list or the saved places list. */
    if (by === 'card' && now0 !== null && now0.by !== 'card') return;
    /* One ask at a time, but the list and the saved places list take over a card's ask still on its way, so a press
     * during the card's half second is never lost and the card's late answer never holds the page for nobody. */
    if (asking.current !== null && !(asking.current === 'card' && by !== 'card')) return;
    askSeq.current += 1;
    asking.current = null;
    wanted.current = by;
    /* The card's held picture passes to the list: the page has stood hidden under it since. */
    if (by === 'tabs' && now0 !== null && now0.by === 'card' && (now0.picture || !now0.live)) {
      setHold({ ...now0, by: 'tabs' });
      return;
    }
    if (!viewUp.current) {
      setHold({ view, by, picture: false, live: false });
      return;
    }
    asking.current = by;
    const seq = askSeq.current;
    const at = now.current;
    /* The saved places list waits as it always did, for the picture's own deadline; the tab list and the card for the
     * still wait, as a fold does. */
    const ask = webTabStill(view).catch(() => null);
    const answer = by === 'places'
      ? ask
      : Promise.race([ask, new Promise<null>((resolve) => { window.setTimeout(() => resolve(null), STAGE_WEB_STILL_WAIT_MS); })]);
    void answer.then((blob) => {
      if (seq !== askSeq.current) return;
      asking.current = null;
      if (!alive.current || wanted.current !== by) return;
      if (blob !== null) keepStill(view, blob, at);
      else if (by !== 'places') dropStill(view);
      setHold({ view, by, picture: blob !== null, live: true });
    });
  }, [hold, view]);

  /* BRING IT BACK: the page comes home, hidden, and the show effect above shows it here as `away` clears. */
  const bringBack = useCallback(() => {
    void bringBrowserBack(view).catch((err: unknown) => reportFailure('Could not bring the page back.', failureText(err)));
  }, [view]);

  /* THE SAVED PLACES KEY opens the list in the header's order, (a) the picture, then (b) `placesOpen`, whose commit hides the
   * view, then (c) the list; or, while it is open, closes it. Without a page shown there is nothing to picture or hide. */
  const togglePlaces = useCallback(() => {
    if (placesOpen) {
      closePlaces(true);
      return;
    }
    askHold('places');
  }, [placesOpen, closePlaces, askHold]);

  /* THE TAB ROW'S OWN ASKS: the plus, a tab dropped at a new place, a tab closed lately chosen in its list. */
  /* Each press of the plus asks the page bar for its field and the keyboard (PageBar `askAddress`). */
  const [askAddress, setAskAddress] = useState(0);
  const newTab = useCallback(() => {
    /* In the window main adds the tab (and empties its own record); this window's record is emptied here, as on the stage. */
    if (!(inWindow && sendTabAct(view, now.current, { op: 'new' }))) openNewBrowserTab(view, now.current);
    useStore.getState().clearBrowserAddress(view);
    setNote(null);
    setAskAddress((n) => n + 1);
  }, [view, inWindow]);
  const moveTab = useCallback((id: string, to: number) => {
    if (inWindow && sendTabAct(view, now.current, { op: 'move', id, to })) return;
    moveBrowserTab(view, id, to);
  }, [view, inWindow]);
  /* IN ITS OWN WINDOW a press that leaves a New Tab shown (a tab pressed, a tab closed) empties this window's record too,
   * as main empties its own: told by the relayed list, once for each time the shown tab becomes a New Tab. A page he loads
   * in a New Tab afterwards is no reason to empty it again. */
  const shownWas = useRef<string | null>(null);
  useEffect(() => {
    if (!inWindow || tabs === null) { shownWas.current = null; return; }
    const was = shownWas.current;
    shownWas.current = tabs.shown;
    if (was === null || was === tabs.shown) return;
    const tab = tabs.tabs.find((t) => t.id === tabs.shown);
    if (tab === undefined) return;
    if (isNewBrowserTab(tab)) {
      if (now.current !== '') useStore.getState().clearBrowserAddress(view);
    } else if (now.current !== tab.address) {
      /* The tab main says is shown has its own page (slice 4): the record follows it, as it does on the stage, since no
       * navigation of this window's asking brings the address any more. */
      useStore.getState().setBrowserAddress(view, tab.address);
    }
  }, [inWindow, tabs, view]);
  const reopenTab = useCallback((key: string) => {
    if (inWindow && sendTabAct(view, now.current, { op: 'reopen', key })) { setNote(null); return; }
    const next = reopenBrowserTab(view, key, now.current);
    if (next === null) return;
    setNote(null);
    load(next);
  }, [view, load, inWindow]);
  /* THE BROWSER'S TAB KEYS (lib/pageTabKeys, 21 Nov 2026): Command T, W, Shift T, R, 1 to 9 and the two Control Tab chords
   * reach a page that holds the keyboard only as native menu items, which tell this window `page-tab:`. This body takes
   * them only while it shows the browser's page in this window, on the same condition the page bar is told it is findable,
   * so a page away in its own window is run by that window's body alone and a page that did not load is run by nobody.
   * Everything the handler reads rides a ref, so the registration is made once per view and never churns on a render.
   * A browser with no tab list yet has one page: it can open a new tab and reload, and the rest are nothing. */
  /* THE LAST TAB'S CLOSE KEY: offered on a stage whose page is home, and in the page's own window, where closing it brings the
   * page back and empties the browser (lib/browserTabsRelay). Not on a stage whose page is away in its window. */
  const tabRowLastClosable = !awayHere;
  /* IN ITS OWN WINDOW THE KEYS RUN WHILE THE ROW IS UP (the hub press of 29 Nov 2026): there Command W is always this
   * browser's tab close (src-tauri menu.rs `close_focused`), told even while the keyboard is in the address field, which is
   * where Command T leaves it on a New Tab with no page loaded yet. So the window's body takes the keys whenever it shows
   * its tab row, a New Tab or a page that did not load included; before, it took none there and Command W closed the whole
   * window. The stage keeps its rule: there a chord is only ever told while a loaded page holds the keyboard. */
  const tabKeysOn = native && mayShow && ((hasPage && !unreached) || (inWindow && tabs !== null));
  const tabKeyRun = useRef<(key: PageTabKey) => void>(() => undefined);
  tabKeyRun.current = (key) => {
    if (key.kind === 'new') { newTab(); return; }
    if (key.kind === 'reload') { act('reload'); return; }
    if (tabs === null) return;
    if (key.kind === 'close') {
      /* The only tab, where the row would not offer its close key: nothing closes, as the key's absence says. */
      const lastClosable = tabRowLastClosable; /* the tab row's own prop */
      if (tabs.tabs.length <= 1 && !lastClosable) return;
      closeTabPage(tabs.shown);
      return;
    }
    if (key.kind === 'reopen') {
      /* The list is newest first (lib/browserTabs), so the newest closed tab is the head. */
      const newest = closedTabs[0];
      if (newest !== undefined) reopenTab(newest.key);
      return;
    }
    const id = tabToShow(tabs.tabs, tabs.shown, key);
    if (id !== null && id !== tabs.shown) showTabPage(id);
  };
  useEffect(() => {
    if (!tabKeysOn) return undefined;
    return registerPageTabKeys(view, (key) => tabKeyRun.current(key));
  }, [view, tabKeysOn]);
  /* What the tab row's list and card may draw now (see the header). */
  const rowHold: TabRowHold = {
    list: pageHold?.by === 'tabs'
      ? (overPage ? (overDrawn ? 'over' : null) : beside ? TAB_LIST_BESIDE_CHAT : TAB_LIST_BESIDE_ELSEWHERE)
      : null,
    card: pageHold?.by === 'card' ? (overPage ? (overDrawn ? 'over' : null) : TAB_CARD_BESIDE) : null,
  };

  /* A ROW CHOSEN in the list opens its address through the address field's own door, then the list closes. */
  const openPlace = useCallback((saved: string) => {
    go(saved);
    closePlaces(true);
  }, [go, closePlaces]);

  /* THE LINK LINE's one key: the same page, in the lane's own browser, on this stage. The door is called with the lane's
   * project and the address the page stands at; this browser keeps its page (the door never touches another record). */
  const useOwn = useCallback(() => {
    if (ownProject === undefined) return;
    const st = useStore.getState();
    openBrowserOnStage(
      st.agent,
      { project: ownProject, address: st.browserPages[view]?.address ?? '' },
      {
        ensure: (p) => useStore.getState().ensureBrowserPage(p),
        addressOf: (v) => useStore.getState().browserPages[v]?.address ?? '',
        setAddress: (v, a) => useStore.getState().setBrowserAddress(v, a),
        ...browserDoorLinks(),
      },
    );
  }, [view, ownProject]);
  const linkLine = !inWindow && cameFrom !== undefined && ownProject !== undefined && project !== ownProject;

  const problem = note ?? state.problem ?? null;
  return (
    <div
      ref={box}
      className={css.box}
      data-lane-stage-web=""
      data-web-pane={view}
    >
      <SharedStoreLine shared={state.sharedStore === true} reason={state.sharedReason} own={project !== null && state.ownStore === true} />
      {linkLine && <LinkLine from={cameFrom} own={ownProject} onUse={useOwn} />}
      <SavedPlacesKey slot={doorsSlot} open={placesOpen} onToggle={togglePlaces} onClose={() => closePlaces(true)} keyRef={placesKey} />
      {!inWindow && hasPage && !away && <OpenWindowKey slot={doorsSlot} view={view} />}
      {tabs !== null && (
        <TabRow
          tabs={tabs}
          address={address}
          onShow={showTabPage}
          onClose={closeTabPage}
          lastClosable={tabRowLastClosable}
          closed={closedTabs}
          onNew={newTab}
          onMove={moveTab}
          onReopen={reopenTab}
          hold={rowHold}
          onHold={askHold}
          onRelease={releaseHold}
        />
      )}
      <PageBar address={address} pageTitle={title} state={state} onAct={act} onGo={go} view={view} projectName={projectName} laneId={inWindow ? undefined : laneId} laneName={inWindow ? undefined : laneName} findable={native && hasPage && mayShow && !unreached} onChrome={toChrome} askAddress={askAddress} />
      <ProgressRow loading={state.loading} />
      {problem !== null && <p className={css.problem} data-lane-stage-web-problem="">{problem}</p>}
      <div ref={page} className={css.page} data-web-view={hasPage ? 'page' : 'empty'} data-lane-stage-web-page="">
        {awayHere
          ? (
            <div className={css.unreached} data-lane-stage-web-away="">
              <p className={css.unreachedLine} data-lane-stage-web-away-line="">This browser is open in its own window, with all its tabs.</p>
              <button type="button" className={css.unreachedKey} data-lane-stage-web-bring-back="" onClick={bringBack}>Bring it back</button>
            </div>
          )
          : unreachedLine !== null
            ? (
              <div className={css.unreached} data-lane-stage-web-unreached="">
                <p className={css.unreachedLine} data-lane-stage-web-unreached-line="">{unreachedLine}</p>
                <button type="button" className={css.unreachedKey} data-lane-stage-web-try-again="" onClick={tryAgain}>Try again</button>
              </div>
            )
            : picture === null
              ? <div className={css.still} data-lane-stage-web-still="" />
              : <img className={css.picture} src={picture} alt="" decoding="sync" draggable={false} data-lane-stage-web-picture="" />}
      </div>
      {placesOpen && overDrawn && (
        <SavedPlacesList view={view} anchor={placesKey} box={box} page={page} onOpen={openPlace} onClose={closePlaces} toChat={beside} />
      )}
    </div>
  );
}
