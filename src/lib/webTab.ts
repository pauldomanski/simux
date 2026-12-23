


import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import { failureText, reportFailure, reportNotice, retractFailure } from './alert';
import { downloadBegan, downloadEnded } from './downloadLine';
import { savingSentence } from './actWords';
import { savedNameOf, sayFileNotSaved, sayFileSaved } from './savedLine';
import { anyStillKept, dropStill, liftStills } from './browserStill';
import { createReachWatch, type ReachAnswer } from './browserReach';
import { returnToChat } from './chatHome';
import { backToLane } from './chatView';
import { setStageViewDrop } from './laneStage';
import { setBrowserDoorLinks } from './laneStageDoor';
import { isBrowserWindowLabel } from './browserWindowLabel';
import { openOutside, type OutsideOpen } from './outsideBrowser';
import { openInLaneInFront, setWebStageOpener, setWebTabOpener, thisWindowLabel } from './webLink';
import { setCaptureCover } from './pty';
import { coverDecision, coverPoints } from './webCover';
import { allBrowserTabs, browserTabsOf, markBrowserTabsSleeping, noteBrowserTabPage, subscribeBrowserTabs } from './browserTabs';
import { setLaneLeaveHook, useStore, type State } from '../store/useStore';
import { paneKind } from '../types/estate';
import { meterSpan } from './mainThreadMeter';

/** Native to page. src-tauri/src/webtab.rs holds the same strings. */
export const EVENT_PAGE = 'webtab://page';
export const EVENT_TITLE = 'webtab://title';
export const EVENT_DOWNLOAD = 'webtab://download';
export const EVENT_FAILED = 'webtab://failed';
/** Native to page: he pressed Escape while the keyboard was inside a page, and the native half has hidden its view. */
export const EVENT_ESCAPE = 'webtab://escape';
/** Native to main: a page that was away in a window of its own is in main again, hidden (src-tauri/src/webtab.rs
 *  `came_home`). */
export const EVENT_HOME = 'webtab://home';
/** Native to page: these tabs of a browser were let go to keep memory down (src-tauri/src/webtab.rs, past LIVE_VIEW_CAP live
 *  views). Sent with `emit`, so main and the browser's own window both hear it. */
export const EVENT_SLEPT = 'webtab://slept';

/** A pane's rectangle in this page's CSS pixels, the window's logical points. */
export interface PaneRect { x: number; y: number; width: number; height: number }

/** What a tab can do now, for its toolbar. Never written to the estate. */
export interface TabState {
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** Something of DMUX's is drawn over the box, so the view is hidden. */
  covered: boolean;
  /** The last thing that went wrong, in a sentence, until the next load. */
  problem?: string;
  /** This tab's project asked for a store of its own and was given General's, so
   *  its sign ins are shared with every other project's. `sharedReason` says why. */
  sharedStore?: boolean;
  /** Why the store is shared: 'switch' while the switch is off (the
   *  native half's PROJECT_STORES_PROVED is false), 'oldMac' below macOS 14. */
  sharedReason?: SharedReason;
  /** THIS PROJECT'S TAB GOT A STORE OF ITS OWN (the browser in its own window, 21 Nov 2026): the native show answered, a
   *  project was asked for, and the store is not shared. Never set for the General browser (no project asked), for a shared
   *  store (`sharedStore`) or while nothing has answered. The stage says so in one plain line (lib/browserWords
   *  `BROWSER_OWN_STORE_WORDS`). */
  ownStore?: boolean;
  /** THE PAGE GOT NO ANSWER (browser reach, 22 Oct 2026): the one plain sentence saying why, until the next commit, the
   *  next navigation or Try again. Set by lib/browserReach's watch; the stage's page area draws it in place of the view. */
  unreached?: { line: string };
}

/** The two reasons a project's tab opens in General's store. */
export type SharedReason = 'switch' | 'oldMac';

const IDLE: TabState = { loading: false, canGoBack: false, canGoForward: false, covered: false };

/* ---------- 1. the acts, in order ---------- */

const queues = new Map<string, Promise<unknown>>();
/** How many acts asked of each view have not settled yet, so a hide knows whether its turn would wait. */
const pending = new Map<string, number>();

/** Run `act` after every act already asked of `pane`, and fail only itself. */
function inOrder<T>(pane: string, act: () => Promise<T>): Promise<T> {
  const before = queues.get(pane) ?? Promise.resolve();
  pending.set(pane, (pending.get(pane) ?? 0) + 1);
  const next = before.then(act, act);
  const settled = next.then(() => undefined, () => undefined);
  queues.set(pane, settled);
  void settled.then(() => {
    const left = (pending.get(pane) ?? 1) - 1;
    if (left > 0) pending.set(pane, left); else pending.delete(pane);
  });
  return next;
}

/** The tabs on screen now, and where, so a window picture can lift them off
 *  and put them back (see `coverTabsForCapture`). */
const shown = new Map<string, { url: string; rect: PaneRect; project?: string; tab?: string }>();
/** Told when a tab is shown or put away, so the cover watch's page observer stands only while a tab is shown. */
const shownListeners = new Set<() => void>();
function shownMoved(): void {
  for (const tell of shownListeners) tell();
}

/** The views the native half has been asked to make, until they are closed. The browser's door asks it (a view that
 *  exists is navigated, one that does not is made at the record's address), because `webtab_show` on an existing view
 *  moves and shows it and does not load. Marked as the show is asked for, not as it lands: acts on one view run in order,
 *  so a navigate asked for after that show runs after the view exists. */
const made = new Set<string>();

/** A VIEW'S OWN NAME in the books above (slice 4): the browser's, and its tab's after a colon when the show named one. A pane
 *  id never holds a colon (the native half's label rule), so the name splits one way only. A show naming no tab is the
 *  browser's one old view, named by the pane alone, as before. */
function viewKey(pane: string, tab?: string): string {
  return tab === undefined || tab === '' ? pane : `${pane}:${tab}`;
}

/** Every view of `pane` this module has been asked to make, so a whole close clears them all. */
function viewKeysOf(pane: string): string[] {
  return [...made].filter((key) => key === pane || key.startsWith(`${pane}:`));
}

/** The panes whose views were made by main and moved into this window (`adoptTab`). Read only when the native half's show
 *  answer says nothing of making (one older than slice 4's fix, `ShowAnswer.made`): then, as before, a first show here is
 *  taken as only a placing and starts no watch for a load that never comes. */
const adopted = new Set<string>();

/** The view each pane was last asked to show, so a switch to another tab is told from a rectangle report of the same one. */
const lastAsked = new Map<string, string>();

/** EACH TAB'S OWN FAILURE, by view name (see the header): the unreached line and the problem line it last had, until its page
 *  commits, a navigation of it begins, or it is let go or closed. Never saved. */
const failures = new Map<string, Pick<TabState, 'unreached' | 'problem'>>();

/** The view each browser's reach watch is for, from its begin until its verdict or its end, so the verdict is kept by the
 *  tab it spoke of, and the line its begin cleared (`before`), which a switch away puts back while the watch is pending. */
const watched = new Map<string, { key: string; before?: { line: string } }>();

/** The shown tabs that something of DMUX's covers now: their views are hidden
 *  and the box says so (see `armCoverWatch`). */
const covered = new Set<string>();

/** The views a hide has put away and no show has brought back since: `webTabStill` asks none of them for a picture. */
const putAway = new Set<string>();

/** The views put away with their media held (`hideTab`'s `quiet`), until a show or a close: a second quiet put away of
 *  one of them asks nothing again, and a plain put away never stands in for a quiet one. */
const quieted = new Set<string>();

/** The panes whose page is in a window of its own (see the header), marked as the move is asked for and kept only if it
 *  lands, and the panes whose move out is still on its way. */
const away = new Set<string>();
const leaving = new Set<string>();
const awayWatchers = new Map<string, Set<(away: boolean) => void>>();

/** Pictures of the window in flight: the cover watch leaves views alone. */
let lifting = 0;

function setCovered(pane: string, on: boolean): void {
  if (on) covered.add(pane); else covered.delete(pane);
  if (tabState(pane).covered !== on) put(pane, { covered: on });
}

/** What the native half answers to a show. `made` (slice 4, the SIMUX lead's check of 21 Nov 2026, finding 2): whether this
 *  show made the view, its first load; absent from a native half older than that fix. */
interface ShowAnswer { sharedStore: boolean; sharedReason?: SharedReason | null; made?: boolean }

/** How a show landed: whether the native half says it made the view (undefined when its answer does not say), or null when
 *  the show never went (a hide or a move out overtook it). */
type ShowLanded = { made: boolean | undefined } | null;

/** WHETHER A SHOW OVER `rect` CAN MAKE A VIEW (the SIMUX lead's follow up of slice 4, 21 Nov 2026, item 1). The native half
 *  takes a rectangle with nothing in it (any side not a finite number, or narrower or shorter than one point: the crate's
 *  `policy::bounds`, crates/dmux-webtab/src/lib.rs) as a hide of the browser's views, and makes no view. `watchBounds`
 *  publishes such a rectangle while the page's place measures nothing (a fold, a sheet not yet laid out), so a show over
 *  it is not the view's first: neither marked made nor watched, and the show that really makes the view is. */
function rectHolds(rect: PaneRect): boolean {
  const sides = [rect.x, rect.y, rect.width, rect.height];
  return sides.every((v) => Number.isFinite(v)) && rect.width >= 1 && rect.height >= 1;
}

/** Ask the native half to show the tab, and fold in whether its project's store
 *  had to be General's on this Mac, so the box can say so in a line. */
function invokeShow(pane: string, url: string, rect: PaneRect, project?: string, tab?: string): Promise<ShowLanded> {
  const key = viewKey(pane, tab);
  const madeBefore = made.has(key);
  /* A show over an empty rectangle makes nothing (`rectHolds`), so its view is not marked as asked for. */
  const makes = rectHolds(rect);
  if (makes) made.add(key);
  return inOrder(pane, async () => {
    /* A SHOW THAT A HIDE HAS OVERTAKEN NEVER GOES UP (15 Oct 2026): a hide asked for while this show waited its turn
     * took the view off the window at once (`hideTab`), so the page must not come back over the chat when the act it
     * waited on settles. A view this show would have made is not made. */
    if (!shown.has(pane) || away.has(pane)) {
      if (!madeBefore && makes) made.delete(key);
      return null;
    }
    const got = await invoke<ShowAnswer | null | undefined>(
      'webtab_show',
      tab === undefined || tab === '' ? { pane, url, rect, project } : { pane, tab, url, rect, project },
    );
    const shared = got?.sharedStore === true;
    /* An answer that names no reason came from a native half that only knew the old Mac. */
    const reason: SharedReason | undefined = shared ? (got?.sharedReason ?? 'oldMac') : undefined;
    /* A STORE OF ITS OWN is the native half's own answer read the other way round: it answered, a project was asked for, and
     * the store is not shared. Nothing is read from the Mac's version here, so it holds on every Mac. */
    const own = got != null && !!project && !shared;
    const now = tabState(pane);
    if (shared !== (now.sharedStore === true) || reason !== now.sharedReason || own !== (now.ownStore === true)) {
      put(pane, { sharedStore: shared, sharedReason: reason, ownStore: own });
    }
    /* THE TAB'S OWN FAILURE COMES BACK WITH IT (see the header), once the native half is on its view (a show over an empty
     * rectangle moves nothing there), and only while the page still wants this tab shown. */
    const want = shown.get(pane);
    if (makes && want !== undefined && viewKey(pane, want.tab) === key) showFailureOf(pane, key);
    return { made: typeof got?.made === 'boolean' ? got.made : undefined };
  });
}

/** Put the tab over `rect`, making it at `url` the first time, in the store of
 *  `project`'s browser (General's when none: a tab from no lane or a lane in no
 *  project, and every tab restored after a restart). The store is chosen when the
 *  view is made; a view that already exists keeps the store it was made in. */
export function showTab(pane: string, url: string, rect: PaneRect, project?: string, tab?: string): Promise<void> {
  /* AN AWAY PAGE IS ITS OWN WINDOW'S TO SHOW (see the header): nothing is recorded and nothing is asked. */
  if (away.has(pane)) return Promise.resolve();
  shown.set(pane, { url, rect, ...(project ? { project } : {}), ...(tab ? { tab } : {}) });
  shownMoved();
  putAway.delete(pane);
  /* The native show releases the media a quiet put away held (src-tauri/src/webtab.rs `webtab_show`). */
  quieted.delete(pane);
  /* A covered tab is only recorded: the uncover shows it, at this rect. */
  if (covered.has(pane)) return Promise.resolve();
  /* A SHOW THAT MAKES THE VIEW LOADS ITS ADDRESS, so it is a navigation asked for (lib/browserReach). A show of a view that
   * exists only moves it, and a page he went on to is no navigation of this view's asking.
   *
   * THE WATCH RUNS ONCE PER VIEW, FOR THE LOAD OF THE WINDOW THAT REALLY MADE IT (slice 4, the SIMUX lead's check of 21 Nov
   * 2026, finding 2). This window's books know only the views IT asked for, and with one view per tab that is not every
   * view it shows: a tab made in the browser's own window comes home already loaded, so main took its first show for a
   * first load, watched a page that never commits again, and the probe's "connected" put "The secure connection to ... did
   * not work." over a page that had loaded; and the window, which took every view as main's (`adopted`), never watched a
   * tab it made itself, so a dead address there stayed blank. So a show this window's books do not know BEGINS the watch,
   * at once (a fast page's commit may be heard before the show's answer, and must find the watch there to end it), and
   * the native half's answer decides: a show that made nothing ends the watch with no line (the watch's own rejection of
   * `asked`). An answer that says nothing of making leaves the books to decide, as before. */
  const key = viewKey(pane, tab);
  /* A show over an empty rectangle is never the first (`rectHolds`): it makes nothing, and a watch begun there would end
   * with no line and leave the view marked, so the real show that makes it later would go unwatched. */
  const first = !made.has(key) && rectHolds(rect);
  const guessed = !adopted.has(pane);
  /* A SWITCH TO ANOTHER TAB ends the watch of the one he left (its lines, if any, spoke of that page) and, once the show has
   * landed, brings the toolbar to the tab now shown (back, forward and loading are each view's own). It ends the watch
   * before a new one begins, so a tab made by this very show is watched. */
  const switched = lastAsked.has(pane) && lastAsked.get(pane) !== key;
  lastAsked.set(pane, key);
  if (switched) dropLines(pane);
  const shownAt = invokeShow(pane, url, rect, project, tab);
  if (switched) void shownAt.then(() => refreshTab(pane), () => undefined).catch(() => undefined);
  if (first) {
    watchLoad(pane, key, url, shownAt.then((landed) => {
      if (landed === null || !made.has(key)) throw new Error('the view was not made');
      if (!(landed.made ?? guessed)) throw new Error('the view was there already');
    }));
  }
  return shownAt.then(() => undefined);
}



export function hideTab(pane: string, quiet = false): Promise<void> {
  /* AN AWAY PAGE IS ITS OWN WINDOW'S TO HIDE: nothing is asked of it from here. */
  if (away.has(pane)) return (queues.get(pane) ?? Promise.resolve()).then(() => undefined);
  /* A view already put away and not shown since is not asked again: the hide that put it away covers every act before
   * it, and the sheet's own effect and the lane's leave both end here. A quiet put away of a view a plain one put away
   * still goes, so a card's move that hid the view first never keeps its page playing. */
  if (putAway.has(pane) && !shown.has(pane) && (!quiet || quieted.has(pane))) {
    return (queues.get(pane) ?? Promise.resolve()).then(() => undefined);
  }
  shown.delete(pane);
  shownMoved();
  putAway.add(pane);
  if (quiet) quieted.add(pane);
  setCovered(pane, false);
  const args = quiet ? { pane, quiet: true } : { pane };
  if ((pending.get(pane) ?? 0) > 0) void invoke<void>('webtab_hide', args).catch(() => undefined);
  return inOrder(pane, () => invoke<void>('webtab_hide', args));
}

/** Hide every view on screen now, at once (`hideTab`): a lane he leaves takes its pages off the window with it, and
 *  their sound with them. */
export function hideShownTabs(): void {
  for (const pane of [...shown.keys()]) {
    if (!away.has(pane)) void hideTab(pane, true).catch(() => undefined);
  }
}

/**
 * HE PRESSED ESCAPE INSIDE A PAGE (15 Oct 2026, the same words as `hideTab`). A native view holds the keyboard once he
 * clicks in it, and no key of DMUX's page arrives from there, so the native half catches Escape on the view itself,
 * hides the view and says so (`EVENT_ESCAPE`). This half then does what Escape does from anywhere else in the window:
 * back to the chat (lib/chatHome `returnToChat`), or, for a lane with no chat to go back to, back to the lane's own tab
 * (lib/chatView `backToLane`), which folds the stage too. Nothing here asks the page anything.
 */
export function escapeFromPage(pane: string): void {
  /* A PAGE IN A WINDOW OF ITS OWN is not on this window's stage, so its Escape folds nothing here (browser build C, step
   * 2): the page stays where it is, and so does the lane. */
  if (away.has(pane)) return;
  void hideTab(pane, true).catch(() => undefined);
  const s = useStore.getState();
  if (!returnToChat(s)) backToLane(s.agent, s);
}

/* A web piece that leaves a lane's stage, and a lane he leaves, hide their views at once (lib/laneStage and the store
 * may not import this file: it imports the store, which imports them). */
setStageViewDrop((view) => { void hideTab(view, true).catch(() => undefined); });
setLaneLeaveHook(hideShownTabs);

/**
 * Close the tab for good. The native half holds its media and sends it to about:blank before it lets the view go, so
 * a closed page can never play on where nothing reaches it (src-tauri/src/webtab.rs `webtab_close`).
 *
 * WITH `tab` (slice 4) ONE TAB'S VIEW IS CLOSED and the browser stays: its pop ups go with it, and nothing else of the
 * browser changes (its record, its other tabs' views, its window and its picture are the browser's, not the tab's). A tab
 * that was the shown one leaves the browser with nothing shown until the body shows the neighbour the list chose. Without
 * `tab` the whole browser closes, every view of it, as before.
 */
export function closeTab(pane: string, tab?: string): Promise<void> {
  if (tab !== undefined && tab !== '') {
    const key = viewKey(pane, tab);
    made.delete(key);
    if (lastAsked.get(pane) === key) lastAsked.delete(pane);
    failures.delete(key);
    if (watched.get(pane)?.key === key) endWatch(pane);
    return inOrder(pane, () => invoke<void>('webtab_close', { pane, tab }));
  }
  for (const key of viewKeysOf(pane)) made.delete(key);
  adopted.delete(pane);
  lastAsked.delete(pane);
  shown.delete(pane);
  shownMoved();
  covered.delete(pane);
  putAway.delete(pane);
  quieted.delete(pane);
  /* A page closed for good is away no more: the native half closes it wherever it is. */
  leaving.delete(pane);
  setAway(pane, false);
  /* The picture the browser kept of this page goes with its view (lib/browserStill: its URL is revoked). */
  dropStill(pane);
  endWatch(pane);
  for (const key of [...failures.keys()]) if (key === pane || key.startsWith(`${pane}:`)) failures.delete(key);
  const done = inOrder(pane, () => invoke<void>('webtab_close', { pane }));
  void done.then(() => { states.delete(pane); queues.delete(pane); }, () => undefined);
  return done;
}

/** How long a lifted view is given to leave the window's picture: the window
 *  server composites a frame or two after the view is hidden. */
export const COVER_SETTLE_MS = 150;

/**
 * NO PICTURE OF DMUX CARRIES HIS PAGES (SCOPE.md section 4, captures). DMUX's
 * own window picture (the capture instrument, src-tauri/src/paneshot.rs) sees
 * a browser tab like any pixel, and a picture may be sent to an agent. So a
 * capture lifts every browser tab off the window first, waits for the window
 * to redraw without it, and puts each back where it was after. Returns what
 * puts them back.
 *
 * THE BROWSER'S KEPT PICTURES GO TOO (browser build 1, step A2, retry 2, 14
 * Oct 2026). The stage's browser keeps a still picture of its page (lib/
 * browserStill) and draws it under the live view at rest and in its place
 * through every move, so a capture taken mid fold, with no view shown at all,
 * would carry his page. So the pictures are lifted FIRST, before any wait and
 * whether or not a view is shown, and the wait is taken whenever a view was
 * shown or a picture may be drawn; the restore puts them back on every path.
 */
export async function coverTabsForCapture(): Promise<() => void> {
  /* An away page is not in this window's picture, and is not lifted from it or put back. */
  const lifted = [...shown.entries()].filter(([pane]) => !away.has(pane));
  const putStillsBack = liftStills();
  if (lifted.length === 0 && !anyStillKept()) return putStillsBack;
  lifting += 1;
  await Promise.all(lifted.map(([pane]) => inOrder(pane, () => invoke<void>('webtab_hide', { pane })).catch(() => undefined)));
  await new Promise((resolve) => { setTimeout(resolve, COVER_SETTLE_MS); });
  return () => {
    lifting -= 1;
    for (const [pane, at] of lifted) {
      /* Only a tab still wanted on screen goes back: one hidden or closed in
       * the meantime stays as its pane left it. */
      if (shown.get(pane) === at && !covered.has(pane) && !away.has(pane)) void showTab(pane, at.url, at.rect, at.project, at.tab).catch(() => undefined);
    }
    putStillsBack();
  };
}

/** Load what he typed in the address field. */
export function navigateTab(pane: string, url: string): Promise<void> {
  const done = inOrder(pane, () => invoke<void>('webtab_navigate', { pane, url }));
  /* A NAVIGATION ASKED FOR is watched for a commit (lib/browserReach); asking clears any line from the last one. */
  watchLoad(pane, lastAsked.get(pane) ?? tabKey(pane), url, done);
  return done;
}

/**
 * WHY AN ADDRESS DOES NOT ANSWER (browser reach, 22 Oct 2026): the native half's plain TCP connect to the address's host
 * and port, bounded at 8 s (src-tauri/src/webtab.rs `webtab_reach`). Tests mock this one function.
 */
export async function reachTab(url: string): Promise<ReachAnswer> {
  const got = await invoke<ReachAnswer>('webtab_reach', { url });
  if (!got || typeof got.kind !== 'string') throw new Error('the probe gave no answer');
  return got;
}

/* The browser's door (lib/laneStageDoor `openBrowserOnStage`) learns from here whether a view exists and how to load an
 * address in it. It may not import this file: this file imports the store, which imports the door. */
setBrowserDoorLinks({
  /* THE SHOWN TAB'S VIEW (slice 4): a navigation reaches the browser's shown view, so the door navigates only when the tab
   * now shown has one. A tab with none (a New Tab, a link's new tab, one let go) is made by the body's show at the record's
   * address, and a navigation asked first would load that address into the tab he is leaving. */
  made: (view) => made.has(viewKey(view, browserTabsOf(view)?.shown)),
  navigate: (view, address) => {
    void navigateTab(view, address).catch((err: unknown) => reportFailure('Could not open that address.', failureText(err)));
  },
});

/** BACK, FORWARD, RELOAD or STOP. */
export function actOnTab(pane: string, act: 'back' | 'forward' | 'reload' | 'stop'): Promise<void> {
  return inOrder(pane, async () => {
    const got = await invoke<NativeState>('webtab_act', { pane, act });
    fold(pane, got);
  });
}

/** Hand the page out of SIMUX: to Chrome by its own command where Chrome is installed, else to the Mac's own browser
 *  (lib/outsideBrowser `openOutside`, the browser audit's fix 5). Answers where it went. */
export function openInChrome(url: string): Promise<OutsideOpen> {
  return openOutside(url);
}

interface NativeState {
  url?: string | null;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

/* ---------- 1b. a page in a window of its own ---------- */

/** Is `pane`'s page in a window of its own? */
export function isTabAway(pane: string): boolean {
  return away.has(pane);
}

/** Hear `pane`'s page leave for its own window and come back. Returns what stops it. */
export function watchAway(pane: string, cb: (away: boolean) => void): () => void {
  let set = awayWatchers.get(pane);
  if (!set) { set = new Set(); awayWatchers.set(pane, set); }
  set.add(cb);
  return () => { set!.delete(cb); if (set!.size === 0) awayWatchers.delete(pane); };
}

function setAway(pane: string, on: boolean): void {
  if (away.has(pane) === on) return;
  if (on) away.add(pane); else away.delete(pane);
  for (const cb of [...(awayWatchers.get(pane) ?? [])]) cb(on);
}

/** The words a second move out is refused with. */
export const ALREADY_AWAY = 'That page is already open in its own window.';

/**
 * MOVE `pane`'s PAGE INTO ITS OWN WINDOW (the native half's `webtab_move_out`). It is marked away at once, so nothing in
 * this window shows, hides, lifts or covers it from here on, and it leaves this window's books (shown, covered). A page
 * already away, or on its way, is refused in a sentence and nothing is asked. If the native half refuses, the mark is
 * taken off again and the refusal is the answer.
 */
export function moveTabOut(pane: string): Promise<void> {
  if (away.has(pane) || leaving.has(pane)) return Promise.reject(new Error(ALREADY_AWAY));
  leaving.add(pane);
  shown.delete(pane);
  shownMoved();
  setCovered(pane, false);
  putAway.add(pane);
  setAway(pane, true);
  return inOrder(pane, () => invoke<void>('webtab_move_out', { pane })).then(
    () => { leaving.delete(pane); },
    (err: unknown) => { leaving.delete(pane); setAway(pane, false); throw err; },
  );
}

/**
 * BRING `pane`'s PAGE BACK into this window (the native half's `webtab_move_back`), hidden, in the pane's queue. Asked
 * even when this window thinks the page is home: the native half answers Ok then, and a mark left over is cleared. The
 * mark comes off only when the move lands, and then the stage's show brings the page up at its rectangle.
 */
export function moveTabBack(pane: string): Promise<void> {
  return inOrder(pane, () => invoke<void>('webtab_move_back', { pane })).then(() => {
    tabCameHome(pane);
  });
}

/** THE PAGE IS HOME, hidden: the mark comes off and the stage's own show brings it up. Said by a move back that landed and
 *  by the native half's `EVENT_HOME`, whichever comes first; the second changes nothing. */
function tabCameHome(pane: string): void {
  putAway.add(pane);
  setAway(pane, false);
}

/**
 * THIS WINDOW HOLDS `pane`'s PAGE NOW (the page's own window, browser build C, step 2): main moved the live view here and
 * said so. The view exists, so this window's first show only places it and never keeps a watch for a load that would
 * never come (lib/browserReach: since slice 4 the native half's show answer says so, `ShowAnswer.made`, and a tab this
 * window makes itself is watched like any first load), and the page bar asks the page where it can go.
 */
export function adoptTab(pane: string): void {
  made.add(pane);
  adopted.add(pane);
  void refreshTab(pane).catch(() => undefined);
}

/* ---------- 3a. per tab state the toolbar reads ---------- */

const states = new Map<string, TabState>();
const watchers = new Map<string, Set<(state: TabState) => void>>();

/** What the toolbar of `pane` should draw now. */
export function tabState(pane: string): TabState {
  return states.get(pane) ?? IDLE;
}

/** Hear every change to `pane`'s state. Returns what stops it. */
export function watchTab(pane: string, cb: (state: TabState) => void): () => void {
  let set = watchers.get(pane);
  if (!set) { set = new Set(); watchers.set(pane, set); }
  set.add(cb);
  return () => { set!.delete(cb); if (set!.size === 0) watchers.delete(pane); };
}

function put(pane: string, patch: Partial<TabState>): void {
  const next = { ...tabState(pane), ...patch };
  states.set(pane, next);
  for (const cb of watchers.get(pane) ?? []) cb(next);
}

function fold(pane: string, got: NativeState): void {
  put(pane, { loading: got.loading, canGoBack: got.canGoBack, canGoForward: got.canGoForward });
  if (got.url) useStore.getState().setWebPage(pane, { url: got.url });
}

/** Ask the native half what the tab can do, and fold it in. */
export async function refreshTab(pane: string): Promise<void> {
  const got = await invoke<NativeState>('webtab_state', { pane });
  fold(pane, got);
}

/* ---------- 3a2. the watch for a page that gets no answer ---------- */

/** lib/browserReach, wired to the real native half: the state read, the probe, and the verdict kept on the tab's state. */
const reach = createReachWatch({
  readState: async (pane) => {
    const got = await invoke<NativeState | null>('webtab_state', { pane });
    if (!got) return { loading: true };
    fold(pane, got);
    return { loading: got.loading };
  },
  probe: reachTab,
  verdict: (pane, line) => {
    /* Kept by the tab the watch spoke of, whatever the browser draws now. */
    const key = watched.get(pane)?.key;
    if (key !== undefined) {
      keepFailure(key, { unreached: line === null ? undefined : { line } });
      if (line !== null) watched.delete(pane);
    }
    if ((states.get(pane)?.unreached?.line ?? null) === line) return;
    if (line === null && states.get(pane)?.unreached === undefined) return;
    put(pane, { unreached: line === null ? undefined : { line } });
  },
});

/** THE SHOWN PAGE'S LINES GO (a switch to another tab): its watch ends, and the unreached line and the problem line, which
 *  spoke of the page he left, are cleared. */
function dropLines(pane: string): void {
  /* A TRY AGAIN STILL ON ITS WAY as he leaves the tab has its watch ended here, so the line its begin cleared goes back on
   * that tab: if the page commits meanwhile its event clears it, and if it dies he still sees why when he comes back. */
  const left = watched.get(pane);
  if (left?.before !== undefined && failures.get(left.key)?.unreached === undefined) keepFailure(left.key, { unreached: left.before });
  endWatch(pane);
  const now = states.get(pane);
  if (now?.unreached !== undefined || now?.problem !== undefined) put(pane, { unreached: undefined, problem: undefined });
}

/** Watch a navigation of view `key` of `pane` (lib/browserReach), its verdict kept by that view. */
function watchLoad(pane: string, key: string, url: string, asked: Promise<unknown>): void {
  const before = failures.get(key)?.unreached;
  watched.set(pane, before === undefined ? { key } : { key, before });
  reach.begin(pane, url, asked);
}

/** End `pane`'s watch with no verdict. */
function endWatch(pane: string): void {
  reach.end(pane);
  watched.delete(pane);
}

/** The view an event of `pane` came from: its own tab's when it names one, else the shown tab's. */
function tabKey(pane: string, tab?: string | null): string {
  if (typeof tab === 'string' && tab !== '') return viewKey(pane, tab);
  const list = browserTabsOf(pane);
  return list !== null ? viewKey(pane, list.shown) : (lastAsked.get(pane) ?? pane);
}

/** Change what view `key` keeps of its failure; a field given as undefined is cleared. */
function keepFailure(key: string, patch: Pick<TabState, 'unreached' | 'problem'>): void {
  const next = { ...failures.get(key), ...patch };
  if (next.unreached === undefined) delete next.unreached;
  if (next.problem === undefined) delete next.problem;
  if (next.unreached === undefined && next.problem === undefined) failures.delete(key); else failures.set(key, next);
}

/** The browser draws view `key`'s own failure, or none. */
function showFailureOf(pane: string, key: string): void {
  const kept = failures.get(key);
  const now = states.get(pane);
  if (now?.unreached?.line === kept?.unreached?.line && now?.problem === kept?.problem) return;
  put(pane, { unreached: kept?.unreached, problem: kept?.problem });
}

/** Each browser's shown tab now, by its view name. */
function shownTabIds(): Map<string, string> {
  const out = new Map<string, string>();
  for (const [view, list] of allBrowserTabs()) out.set(view, list.shown);
  return out;
}

/* ---------- 3b. the still picture, for the flip ---------- */

/** How long a flip waits for the still picture. The native half holds the same
 *  deadline; this one also covers a native half that never answers. */
export const STILL_DEADLINE_MS = 250;

/**
 * A still picture of `pane`'s live page, for the card flip only: while the card
 * turns, the page's place shows this picture, and the live view is swapped in
 * when the card lands. Resolves to a JPEG Blob, or null on ANY error (a tab
 * that is hidden, missing or still loading, a Mac that cannot, no answer in
 * 250 ms), so a flip never waits on it and this never throws.
 *
 * A VIEW A HIDE HAS PUT AWAY IS NEVER ASKED (15 Oct 2026): the way out of a page hides its view at once (`hideTab`)
 * and the fold then asks for its picture to draw on the way down. A picture is WebKit's to make from the page, so it is
 * not asked of a view that is off the window: null at once, the plain surface stands in, and the way out never waits
 * on the page.
 *
 * THE CALLER OWNS THE OBJECT URL. Make it with URL.createObjectURL(blob) and
 * revoke it when the picture leaves the screen. The bytes go to the main
 * window's own view and nowhere else: never store, log or send the Blob.
 */
export async function webTabStill(pane: string): Promise<Blob | null> {
  if (putAway.has(pane)) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), STILL_DEADLINE_MS); });
    const bytes = await Promise.race([invoke<ArrayBuffer | number[]>('webtab_still', { pane }), late]);
    if (!bytes) return null;
    const data = bytes instanceof ArrayBuffer ? bytes : Uint8Array.from(bytes).buffer;
    return data.byteLength > 0 ? new Blob([data], { type: 'image/jpeg' }) : null;
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/* ---------- 2. the bounds reporter ---------- */

/** How often a pane that neither resized nor saw the window resize is measured
 *  anyway: a sibling's change can move it without resizing it, and nothing
 *  reports a move. Reading one rectangle this often costs nothing measurable. */
export const BOUNDS_POLL_MS = 400;

/** The rectangle of `el`, rounded to whole points. */
export function paneRect(el: Element): PaneRect {
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
}

/**
 * Publish `el`'s rectangle now and every time it changes: on its own resize (a
 * split, a close, a rail toggle), on the window's, and on a slow poll for the
 * moves no observer reports. Only a CHANGED rectangle is published. Returns
 * what stops it.
 */
export function watchBounds(
  el: Element,
  publish: (rect: PaneRect) => void,
  win: Window = window,
): () => void {
  let last = '';
  const measure = (): void => {
    const rect = paneRect(el);
    const key = `${rect.x},${rect.y},${rect.width},${rect.height}`;
    if (key === last) return;
    last = key;
    publish(rect);
  };
  /* One measure per frame however many observers fire in it. A window with no
   * frame clock (a test's) measures on the next task instead. */
  const nextFrame = (cb: () => void): number => (typeof win.requestAnimationFrame === 'function'
    ? win.requestAnimationFrame(cb)
    : win.setTimeout(cb, 16));
  const cancelFrame = (id: number): void => {
    if (typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(id);
    else win.clearTimeout(id);
  };
  let frame = 0;
  const soon = (): void => {
    if (frame) return;
    frame = nextFrame(() => { frame = 0; measure(); });
  };
  const Observer = (win as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  const observer = Observer ? new Observer(soon) : null;
  observer?.observe(el);
  win.addEventListener('resize', soon);
  const poll = win.setInterval(measure, BOUNDS_POLL_MS);
  measure();
  return () => {
    observer?.disconnect();
    win.removeEventListener('resize', soon);
    win.clearInterval(poll);
    if (frame) cancelFrame(frame);
  };
}

/* ---------- 2b. the cover watch ---------- */

/** The safety net under the mutation observer: how often covers are looked for
 *  anyway, for what no mutation announces (a pointer-events change by a class,
 *  a transition ending). */
export const COVER_POLL_MS = 400;

const topElement = (x: number, y: number): Element | null => (
  typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null
);

/** Walk the shown tabs once: hide the view of any whose box something of
 *  DMUX's covers, show again any whose cover has gone. */
export function checkCovers(topAt: (x: number, y: number) => Element | null = topElement): void {
  meterSpan('checkCovers', () => checkCoversNow(topAt));
}

function checkCoversNow(topAt: (x: number, y: number) => Element | null): void {
  if (lifting > 0) return;
  for (const [pane] of [...shown]) {
    if (away.has(pane)) continue;
    const box = document.querySelector(`[data-web-pane="${pane}"] [data-web-view]`);
    if (!box) continue;
    const over = coverDecision(coverPoints(paneRect(box)), topAt, box);
    const was = covered.has(pane);
    if (over === was) continue;
    setCovered(pane, over);
    if (over) {
      void inOrder(pane, () => invoke<void>('webtab_hide', { pane })).catch(() => undefined);
    } else {
      const at = shown.get(pane);
      if (at) void invokeShow(pane, at.url, at.rect, at.project, at.tab).catch(() => undefined);
    }
  }
}

/** Watch for anything covering a shown tab's box. Checks are only scheduled,
 *  at most one per frame, and none while no tab is shown. Returns what stops it. */
export function armCoverWatch(win: Window = window): () => void {
  let frame = 0;
  const schedule = (): void => {
    if (frame || shown.size === 0) return;
    const run = (): void => { frame = 0; checkCovers(); };
    frame = typeof win.requestAnimationFrame === 'function' ? win.requestAnimationFrame(run) : win.setTimeout(run, 16);
  };
  /* THE PAGE OBSERVER STANDS ONLY WHILE A TAB IS SHOWN (speed pass, 17 Oct 2026): it watched the whole body for the
   * life of the window, though nothing it reports matters until a view is up. It reports only the attributes that move
   * a box over a tab, and drops records inside a terminal's own nodes and the parking lot, which are never a cover. */
  const noise = (node: Node | null): boolean => {
    const el = node instanceof Element ? node : node?.parentElement ?? null;
    return el !== null && el.closest('.xterm, #dmux-parked') !== null;
  };
  const observer = new MutationObserver((records) => {
    if (records.every((record) => noise(record.target))) return;
    schedule();
  });
  let watching = false;
  const sync = (): void => {
    if (shown.size > 0 && !watching) {
      watching = true;
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open'] });
      schedule();
    } else if (shown.size === 0 && watching) {
      watching = false;
      observer.disconnect();
    }
  };
  shownListeners.add(sync);
  sync();
  const poll = win.setInterval(schedule, COVER_POLL_MS);
  return () => {
    shownListeners.delete(sync);
    observer.disconnect();
    win.clearInterval(poll);
    if (frame) {
      if (typeof win.requestAnimationFrame === 'function') win.cancelAnimationFrame(frame);
      else win.clearTimeout(frame);
    }
  };
}

/* ---------- 3b and 4. the events, and the life of a view ---------- */

/** Every browser's tab ids as the lists hold them now, for the watch that closes the view of a tab that leaves one. */
function allTabIds(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const [view, list] of allBrowserTabs()) out.set(view, new Set(list.tabs.map((t) => t.id)));
  return out;
}

/** Every browser tab pane id in every seat, and the view name of every project's
 *  browser record, which is what may have a view. */
export function webPaneIds(state: Pick<State, 'sessions'> & Partial<Pick<State, 'browserPages'>>): Set<string> {
  const ids = new Set<string>();
  for (const session of Object.values(state.sessions)) {
    for (const tab of session.tabs) {
      for (const pane of tab.panes) if (paneKind(pane) === 'web') ids.add(pane.id);
    }
  }
  /* A BROWSER'S VIEW lives as long as its record: the watcher below closes the
   * view of a name that leaves this set, so a record that stands is never closed. */
  for (const view of Object.keys(state.browserPages ?? {})) ids.add(view);
  return ids;
}

/** Every event of a view carries its pane and, since slice 4, its tab: null for the browser's old one view and for a failure
 *  of the whole browser (its window, its move home). A native half older than slice 4 sends no `tab`, which reads the same. */
interface PageEvent { pane: string; tab?: string | null; url: string; loading: boolean }
interface TitleEvent { pane: string; tab?: string | null; title: string }
interface DownloadEvent { pane: string; tab?: string | null; url: string; state: 'started' | 'finished' | 'failed'; path?: string | null }
interface FailedEvent { pane: string; tab?: string | null; reason: string }
interface SleptEvent { pane: string; tabs: string[] }

/** Whose an event is: the browser's SHOWN tab's (`null`, then it goes to the record and the toolbar as it always did), a
 *  hidden tab's (its id, then it goes to that tab's own entry), or a tab that is no longer in the list (`GONE`). A browser
 *  with no list, an event naming no tab, and the shown tab all read as the shown one.
 *
 *  A TAB THAT IS GONE IS NEVER THE SHOWN ONE (slice 4, the SIMUX lead's check of 21 Nov 2026). A tab closed has its view
 *  sent to about:blank as it goes (src-tauri/src/webtab.rs `destroy`), and its last page, title or failure events can
 *  arrive after the list has let it go. Read as the shown tab's, such an event ended the shown page's watch, blanked its
 *  title or put another page's problem under its bar; it is dropped instead. */
const GONE = Symbol('gone');
function hiddenTabOf(pane: string, tab: string | null | undefined): string | null | typeof GONE {
  if (typeof tab !== 'string' || tab === '') return null;
  const list = browserTabsOf(pane);
  if (list === null || list.shown === tab) return null;
  return list.tabs.some((t) => t.id === tab) ? tab : GONE;
}
interface EscapeEvent { pane: string }
interface HomeEvent { pane: string }

/**
 * Arm the browser tabs in the main window: hear the native half, make web
 * links open in a tab, and close the view of every tab that goes. Returns what
 * undoes all of it. Outside the native shell there is nothing to arm. In a
 * page's own window only the hearing and the cover watch are armed (see the
 * header, HOME IS HEARD AT ONCE).
 */
export async function armWebTabs(): Promise<() => void> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return () => undefined;
  const store = useStore;
  /* EACH EVENT ONCE (browser build C, step 1 fix, 25 Oct 2026): every listen names this window, so it hears only what
   * the native half sends here, once, and never the copy it sends to the window a page is away in. */
  const here = { target: thisWindowLabel() };
  /* IN A PAGE'S OWN WINDOW (see the header) the page's events are heard, and main's jobs are left to main. */
  const pageWindow = isBrowserWindowLabel(here.target);
  const unlisten: UnlistenFn[] = [];
  unlisten.push(await listen<PageEvent>(EVENT_PAGE, ({ payload }) => {
    if (!payload?.pane) return;
    /* A TAB THAT IS NOT SHOWN moved (slice 4): its own entry takes the address; the record, the toolbar and the watch are
     * the shown tab's. In a page's own window the list is main's copy, so main notes it and the window leaves it. */
    const hidden = hiddenTabOf(payload.pane, payload.tab);
    if (hidden === GONE) return;
    /* A PAGE THAT COMMITS has loaded: its tab's failure goes, shown or not. */
    if (payload.loading) failures.delete(hidden !== null ? viewKey(payload.pane, hidden) : tabKey(payload.pane, payload.tab));
    if (hidden !== null) {
      if (!pageWindow && payload.url) noteBrowserTabPage(payload.pane, hidden, { url: payload.url });
      return;
    }
    put(payload.pane, { loading: payload.loading, ...(payload.loading ? { problem: undefined } : {}) });
    /* A COMMIT ENDS THE WATCH AT ONCE, and clears any line (lib/browserReach): a page that commits never shows one. */
    if (payload.loading) { reach.commit(payload.pane); watched.delete(payload.pane); }
    if (payload.url) store.getState().setWebPage(payload.pane, { url: payload.url });
    void refreshTab(payload.pane).catch(() => undefined);
  }, here));
  unlisten.push(await listen<TitleEvent>(EVENT_TITLE, ({ payload }) => {
    if (!payload?.pane) return;
    const hidden = hiddenTabOf(payload.pane, payload.tab);
    if (hidden === GONE) return;
    if (hidden !== null) {
      /* A hidden tab's title is its own, never the record's and never the shown tab's (slice 4). */
      if (!pageWindow) noteBrowserTabPage(payload.pane, hidden, { title: payload.title ?? '' });
      return;
    }
    store.getState().setWebPage(payload.pane, { title: payload.title ?? '' });
  }, here));
  unlisten.push(await listen<DownloadEvent>(EVENT_DOWNLOAD, ({ payload }) => {
    if (!payload) return;
    /* A download is no page and no failure to reach one. */
    if (payload.pane) endWatch(payload.pane);
    /* ONE LINE PER DOWNLOAD (lib/downloadLine): the working line comes down as the download ends, and the saved line
     * names the file from the start's path when WebKit's end carries none. */
    if (payload.state === 'started') {
      const card = reportNotice(savingSentence(savedNameOf(payload.path ?? payload.url))) as { id?: number } | undefined;
      /* A card with no id (a stand-in that answers nothing) is noted as none to take down; its path is still kept. */
      downloadBegan(payload.url, typeof card?.id === 'number' ? card.id : null, payload.path);
      return;
    }
    const ended = downloadEnded(payload.url, payload.path);
    if (ended.cardId !== null) retractFailure(ended.cardId);
    if (payload.state === 'finished') sayFileSaved(ended.path);
    else sayFileNotSaved('The download did not finish');
  }, here));
  unlisten.push(await listen<FailedEvent>(EVENT_FAILED, ({ payload }) => {
    if (!payload?.pane) return;
    /* A refusal of a tab that is not shown is said, and is not the shown page's problem line (slice 4); one of a tab that
     * is gone is not said at all: he closed it. */
    const whose = hiddenTabOf(payload.pane, payload.tab);
    if (whose === GONE) return;
    /* Kept by its own tab, so it comes back when that tab is shown again (see the header). */
    keepFailure(whose !== null ? viewKey(payload.pane, whose) : tabKey(payload.pane, payload.tab), { problem: payload.reason });
    if (whose === null) {
      endWatch(payload.pane);
      put(payload.pane, { problem: payload.reason });
    }
    reportFailure('The browser tab could not do that.', payload.reason);
  }, here));
  unlisten.push(await listen<EscapeEvent>(EVENT_ESCAPE, ({ payload }) => {
    /* Escape does nothing in a page's own window: nothing there folds. */
    if (payload?.pane && !pageWindow) escapeFromPage(payload.pane);
  }, here));
  unlisten.push(await listen<HomeEvent>(EVENT_HOME, ({ payload }) => {
    if (payload?.pane) tabCameHome(payload.pane);
  }, here));
  unlisten.push(await listen<SleptEvent>(EVENT_SLEPT, ({ payload }) => {
    if (!payload?.pane || !Array.isArray(payload.tabs)) return;
    const ids = payload.tabs.filter((id): id is string => typeof id === 'string' && id !== '');
    for (const id of ids) {
      made.delete(viewKey(payload.pane, id));
      /* A tab let go loads fresh when it is shown, watched as a first load: nothing of its old failure stays. */
      failures.delete(viewKey(payload.pane, id));
      if (lastAsked.get(payload.pane) === viewKey(payload.pane, id)) lastAsked.delete(payload.pane);
    }
    /* The mark is main's (the list is main's); a page's own window gets it with main's next list (lib/browserTabsRelay). */
    if (!pageWindow) markBrowserTabsSleeping(payload.pane, ids);
  }, here));

  /* A TAB SWITCHED TAKES THE LINES OF THE ONE HE LEFT (the SIMUX lead's follow up of slice 4, 21 Nov 2026, item 3). While
   * a page's unreached line stands the stage hides the view and asks no show, so a switch by any road (a row press, a tab
   * key, a link to a live tab, or main's list coming to a page's own window) moved the list and the record but left the
   * line, and Try again then loaded the new tab's address into the failed tab's view. The lines are the shown tab's, so a
   * change of the shown tab clears them here, in every window that holds a list, whether the stage is drawn or not; the
   * stage, free to show again, shows the tab now shown. A list that first appears, or one that goes, changes no shown
   * tab. */
  let shownBefore = shownTabIds();
  unlisten.push(subscribeBrowserTabs(() => {
    const now = shownTabIds();
    for (const [view, id] of now) {
      const was = shownBefore.get(view);
      if (was !== undefined && was !== id) dropLines(view);
    }
    shownBefore = now;
  }));

  /* A PICTURE OF THE WINDOW NEVER CARRIES A PAGE. The cover watch stands in every window that shows a page. */
  const stopCover = armCoverWatch();
  if (pageWindow) {
    /* A PAGE'S OWN WINDOW takes no window picture, opens no link and closes no view: main does each (see the header). */
    return () => {
      stopCover();
      for (const off of unlisten) off();
    };
  }
  setCaptureCover(coverTabsForCapture);

  /* A WEB LINK OPENS IN THE PROJECT'S BROWSER, in this window and only here (the browser audit's fix 1, 16 Nov 2026):
   * registering an opener is what marks this as the window that holds the browsers, so lib/webLink opens a `tab` route
   * in the browser of the lane in front, as a tab of its row, and never in the older browser's tab strip. lib/webLink
   * asks the lane in front itself first; this opener is reached for an address handed to it directly, or with no lane on
   * screen at all (before any project exists), when the page goes to his Mac's browser. */
  setWebTabOpener((url) => {
    void openInLaneInFront(url)
      .then((shown) => (shown ? undefined : openUrl(url)))
      .catch((err: unknown) => reportFailure('Could not open that link.', failureText(err)));
  });

  /* A CLAUDE DESIGN OR ARTIFACT LINK GOES TO THE SEAT'S STAGE when the seat takes it; a refusal falls to a tab. */
  setWebStageOpener((url) => store.getState().openWebOnLaneStage(url));

  /* A TAB OF A BROWSER THAT GOES TAKES ITS VIEW WITH IT (slice 4), whichever door closed it: the row's key, a chord, the
   * window's relay, a note's own tab, or the browser emptied. Main owns every list, so this watch stands in main only. A
   * browser whose whole list goes (emptied, or its tabs restored after a start) closes the view of each tab it had, and the
   * close of a view that is not there is an answer of Ok from the native half. */
  let tabsBefore = new Map([...allTabIds()]);
  const stopTabs = subscribeBrowserTabs(() => {
    const now = allTabIds();
    for (const [view, ids] of tabsBefore) {
      const kept = now.get(view);
      for (const id of ids) {
        if (kept === undefined || !kept.has(id)) {
          void closeTab(view, id).catch((err) => reportFailure('Could not close that browser tab.', failureText(err)));
        }
      }
    }
    tabsBefore = new Map([...now]);
  });

  /* A TAB THAT GOES TAKES ITS VIEW WITH IT. Every seat's tabs are watched, not
   * only the one on screen: a lane's tab can be closed from its own strip
   * while its view is hidden. */
  let live = webPaneIds(store.getState());
  const stop = store.subscribe((state) => {
    const now = webPaneIds(state);
    for (const id of live) {
      if (!now.has(id)) void closeTab(id).catch((err) => reportFailure('Could not close that browser tab.', failureText(err)));
    }
    live = now;
  });

  return () => {
    stop();
    stopTabs();
    stopCover();
    setCaptureCover(null);
    setWebTabOpener(null);
    setWebStageOpener(null);
    for (const off of unlisten) off();
  };
}
