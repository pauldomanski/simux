

import { documentKey, type ReadableLocation } from '../types/estate';
import type { DocLoad } from './doc';
import {
  lastPage, stageFoldMark, stageOpen, stagePiece, stageRoom, type StageFit, type StagePiece, type StagePieceKind,
  type StageState,
} from './laneStage';
import {
  BROWSER_NEW_TAB, browserSeen, browserTabsOf, openBrowserTab, ownShownBrowserTab, ownedBrowserTab, showBrowserTab,
} from './browserTabs';
import { stageChoice } from './laneStageChoice';
import { fitOf, measurePage, openingState, type PageMeasure } from './laneStageRule';
import { docKind, type DocKind } from './openTarget';

/** How long a page may hold its move for its own read, in milliseconds. A first number: nothing measures how long a
 *  server page takes yet. */
export const STAGE_OPEN_HOLD_MS = 250;

/** A document the seat already holds in a tab of its own, as the stage names it. */
export interface StageHeld {
  paneId: string;
  kind: Exclude<StagePieceKind, 'web'>;
  location: ReadableLocation;
  name: string;
}

type StageDoorRead = (location: ReadableLocation, kind: DocKind) => Promise<DocLoad>;

let primeRead: StageDoorRead | null = null;

/** lib/doc hands in the read the pane will ask for (`primeDoc`), once, as it loads. */
export function setStageDoorRead(read: StageDoorRead): void {
  primeRead = read;
}

/** The last measure of each document read in this window, by its own key. */
const measures = new Map<string, PageMeasure>();
/** Whose turn it is on each seat's stage: the newest open's number. The numbers are never reused. */
const turns = new Map<string, number>();
let turnSeq = 0;

/** The read a held piece asks for: a page is read as HTML; a file (the one sheet's, 14 Oct 2026) as the kind its own
 *  path says, which is what the doc pane drawing it asks too. */
function readKindOf(held: StageHeld): DocKind {
  return held.kind === 'html' ? 'html' : docKind(held.location.path) ?? 'text';
}

/** Start the read the pane will ask for. Never throws: a reader that cannot be reached is a read that failed. */
function startRead(held: StageHeld): Promise<DocLoad> {
  const kind = readKindOf(held);
  try {
    if (primeRead !== null) return primeRead(held.location, kind);
    return import('./doc').then((doc) => doc.primeDoc(held.location, kind));
  } catch (err) {
    return Promise.reject(err);
  }
}

/** What a read says of the page's size, or null for a read that did not bring a page. */
function measureOf(load: DocLoad): PageMeasure | null {
  return load.kind === 'html' && typeof load.text === 'string' ? measurePage(load.text) : null;
}

/** The sort of page this measure is, on this seat's stage as it stands now. */
function fitHere(agentId: string, measure: PageMeasure): StageFit {
  return fitOf(measure, stageRoom(agentId).side);
}

/** Say what sort of page the piece that is up turned out to be. NOTHING MOVES: the piece keeps the state it has,
 *  whoever set it, and no choice is written. A piece that has left the stage in the meantime is left alone. */
function fillFit(agentId: string, paneId: string, fit: StageFit): void {
  const up = stagePiece(agentId);
  if (up === null || up.paneId !== paneId || up.fit === fit) return;
  stageOpen(agentId, { ...up, fit });
}

/**
 * Put a held document on this seat's stage. Resolves to the state the piece went up in, or null when a later open or
 * a fold on the same seat overtook it.
 *
 * The state is `openingState(fit, stageChoice(kind, fit))`, with the fit read off the page's measure against the side
 * card's width at this stage. When the hold ran out first, or the read failed, the page is treated as short and its
 * fit is left unknown until a read says what it is.
 */
export function openOnStage(agentId: string, held: StageHeld): Promise<StageState | null> {
  turnSeq += 1;
  const turn = turnSeq;
  turns.set(agentId, turn);

  /* Already up: it is there, at the size he left it. Nothing is read, because no pane is waiting for a read. */
  const up = stagePiece(agentId);
  if (up !== null && up.paneId === held.paneId) return Promise.resolve(up.state);

  const key = documentKey(held.location);
  const measured: Promise<PageMeasure | null> = startRead(held).then((load) => {
    const measure = measureOf(load);
    if (measure !== null) measures.set(key, measure);
    return measure;
  }, () => null);

  const put = (state: StageState, fit: StageFit | undefined): StageState => {
    stageOpen(agentId, {
      paneId: held.paneId, kind: held.kind, state, location: held.location, name: held.name,
      ...(fit === undefined ? {} : { fit }),
    });
    return state;
  };
  /** When the read answers after the piece is up, its fit is filled in. */
  const fillWhenRead = (): void => {
    void measured.then((measure) => {
      if (measure !== null) fillFit(agentId, held.paneId, fitHere(agentId, measure));
    });
  };

  const known = measures.get(key);
  if (known !== undefined) {
    const fit = fitHere(agentId, known);
    const state = put(openingState(fit, stageChoice(held.kind, fit)), fit);
    fillWhenRead();
    return Promise.resolve(state);
  }

  const forShort = stageChoice(held.kind, 'short');
  const forWide = stageChoice(held.kind, 'wide');
  if (forShort !== null && forShort === forWide) {
    const state = put(forShort, undefined);
    fillWhenRead();
    return Promise.resolve(state);
  }

  return new Promise<StageState | null>((resolve) => {
    const folds = stageFoldMark(agentId);
    let landed = false;
    const land = (measure: PageMeasure | null): void => {
      if (landed) return;
      landed = true;
      clearTimeout(hold);
      if (turns.get(agentId) !== turn || stageFoldMark(agentId) !== folds) {
        resolve(null);
        return;
      }
      const fit = measure === null ? undefined : fitHere(agentId, measure);
      const treatedAs: StageFit = fit ?? 'short';
      resolve(put(openingState(treatedAs, stageChoice(held.kind, treatedAs)), fit));
      if (measure === null) fillWhenRead();
    };
    const hold = setTimeout(() => land(null), STAGE_OPEN_HOLD_MS);
    void measured.then(land);
  });
}

/** Forget every measure, and overtake every page still on its way. */
export function resetLaneStageDoorForTest(): void {
  measures.clear();
  turns.clear();
}

/** What the browser's door needs of the store and of lib/webTab, handed in so this file imports neither (see the ring
 *  note at the top: the store imports this file, and lib/webTab imports the store). */
export interface BrowserDoorIo {
  /** Make sure the project's browser record exists (the store's `ensureBrowserPage`); its view name, or null for a
   *  project the native half cannot name, which opens nothing and never falls back to General. */
  ensure: (project: string | null) => string | null;
  /** The address the record holds now ('' for none). */
  addressOf: (view: string) => string;
  /** Set the record's address (the store's `setBrowserAddress`; an address that is no web address is ignored). */
  setAddress: (view: string, address: string) => void;
  /** Has the native half been asked to make this view yet? */
  made: (view: string) => boolean;
  /** Load an address in a view that already exists (lib/webTab `navigateTab`). */
  navigate: (view: string, address: string) => void;
}

/** The two things only lib/webTab knows, registered by it as it loads (as `setStageDoorRead` is lib/doc's). */
export interface BrowserDoorLinks { made: BrowserDoorIo['made']; navigate: BrowserDoorIo['navigate'] }

let browserLinks: BrowserDoorLinks = { made: () => false, navigate: () => undefined };

/** lib/webTab hands in whether a view has been made and how to load an address in one, once, as it loads. */
export function setBrowserDoorLinks(links: BrowserDoorLinks): void {
  browserLinks = links;
}

/** The webTab half of the door's io, as registered. */
export function browserDoorLinks(): BrowserDoorLinks {
  return browserLinks;
}

export interface BrowserDoorAsk {
  /** The project whose browser it is, or null for General (a lane in no project). */
  project: string | null;
  /** Where to send the browser, if anywhere. */
  address?: string;
  /** What the card's head calls the piece. Absent: 'Browser', or the name the piece already has. */
  name?: string;
  /** Where the link came from (step A5): the id of the project whose link it was, or null for a link from outside
   *  SIMUX. Kept on the piece, so the sheet can say why this is not the lane's own browser. Absent for a browser the
   *  lane's own key opened; given again for the browser already up, it replaces the one kept, and absent it keeps it. */
  cameFrom?: string | null;
  

  state?: StageState;
}

/**
 * THE DOOR OF THE BROWSER (browser build 1, step A2, 14 Oct 2026): put a project's browser on this seat's stage. It
 * replaces S3's door for a held web tab, which no caller needs now that a link opens in the browser.
 *
 * It makes sure the project's record exists (step A1), and puts a web piece up naming the record's view, on the tick in
 * one move (M3), taking the seat's turn like a document does: a document still on its way never goes up over the page.
 * Called again for the browser already up on this seat, it leaves the piece alone: no move, no new piece. (A name it is
 * given again for that piece is the one change: the card's head says what the page now is, and the key stays, so nothing
 * moves.)
 *
 * AT THE SIZE IT LAST STOOD AT (the browser beside the chat, 15 Nov 2026, ask ef3981). Until that day the piece always
 * went up flipped, its one size. Now it may stand beside the chat too, so the door puts this browser up at the size it
 * last stood at on this seat in this window (lib/laneStage `lastPage`), and flipped the first time, as before: the browser
 * key brings the page back as he left it, which is that key's own promise.
 *
 * WITH AN ADDRESS it sends the browser there, and does ONE of two things, never both. The native half's `webtab_show`
 * on a view that exists only moves and shows it, it does not load (src-tauri/src/webtab.rs, `webtab_show`), so:
 *   - a view that exists is told to navigate once (`navigate`), and the record follows from the page's own event;
 *   - a view that does not exist yet is not navigated at all: the record's address is set here, and the body's first
 *     show makes the view at that address.
 * An address the record already holds sends nowhere: the browser is there. An address that is no web address is
 * ignored by the record, and then sends nowhere either.
 *
 * WHERE A LINK CAME FROM (step A5): `cameFrom` is kept on the piece for the sheet's link line (see StagePiece).
 *
 * Answers the state the piece is up in, or null for a project that cannot name a browser, which opens nothing.
 */
export function openBrowserOnStage(agentId: string, ask: BrowserDoorAsk, io: BrowserDoorIo): StageState | null {
  const view = io.ensure(ask.project);
  if (view === null) return null;
  turnSeq += 1;
  turns.set(agentId, turnSeq);

  const address = ask.address?.trim() ?? '';
  if (address !== '' && address !== io.addressOf(view)) {
    const existed = io.made(view);
    io.setAddress(view, address);
    /* Only an address the record took is sent: the record refuses what is no web address. */
    if (existed && io.addressOf(view) === address) io.navigate(view, address);
  }

  const up = stagePiece(agentId);
  if (up !== null && up.kind === 'web' && up.paneId === view) {
    const renamed = ask.name !== undefined && ask.name !== up.name;
    const moved = ask.cameFrom !== undefined && ask.cameFrom !== up.cameFrom;
    if (renamed || moved) {
      stageOpen(agentId, {
        ...up,
        ...(renamed ? { name: ask.name } : {}),
        ...(moved ? { cameFrom: ask.cameFrom } : {}),
      } as StagePiece);
    }
    return up.state;
  }
  const last = lastPage(agentId);
  const state: StageState = ask.state ?? (last !== null && last.kind === 'web' && last.paneId === view ? last.state : 'flip');
  stageOpen(agentId, {
    paneId: view, kind: 'web', state, projectId: ask.project, name: ask.name ?? 'Browser',
    ...(ask.cameFrom === undefined ? {} : { cameFrom: ask.cameFrom }),
  });
  return state;
}



export function openLinkOnStage(
  agentId: string,
  ask: { project: string | null; address: string; name?: string; owner?: string },
  io: BrowserDoorIo,
): StageState | null {
  const view = io.ensure(ask.project);
  if (view === null) return null;
  const address = ask.address.trim();
  const up = stagePiece(agentId);
  const isUp = up !== null && up.kind === 'web' && up.paneId === view;
  const current = io.addressOf(view);
  /* A NOTE PRESSED AGAIN: its own tab is shown, at the page he walked to in it (null: it is the one shown already). */
  const own = ask.owner === undefined ? null : ownedBrowserTab(view, ask.owner);
  let goTo = address;
  if (own !== null) {
    /* A note's own tab always holds its page; a New Tab answer would load nothing here. */
    const page = showBrowserTab(view, own.id, current);
    /* ONE VIEW PER TAB (slice 4): the tab pressed is SHOWN by the body (it has its own live page), so the record takes its
     * page here and nothing is navigated: the door's navigate would reach the page's shown view, the tab he is leaving. */
    if (page !== null && page !== BROWSER_NEW_TAB) io.setAddress(view, page);
    goTo = '';
  } else {
    const held = browserTabsOf(view);
    const asTab = isUp || browserSeen(view) || held !== null;
    if (asTab && current !== '' && address !== '' && address !== current) {
      openBrowserTab(view, current, address);
      /* THE LINK'S TAB IS SHOWN, NEVER THE TAB HE LEAVES NAVIGATED (slice 4, the SIMUX lead's check of 21 Nov 2026,
       * finding 1). `openBrowserTab` has made the link's tab the shown one: a new tab, or the tab that already holds this
       * address. Either way the body shows that tab's own view (a new one is made at the record's address, its first
       * load; one that exists is only brought up), so the record takes the address here and the door navigates nothing.
       * The door's navigate is queued at once and reaches the view the native half showed LAST, the tab he is leaving,
       * before the body's show lands: for a tab that already held the address, its view counted as made, so the door
       * loaded the address into the tab he left, and both tabs then read the same page. */
      io.setAddress(view, address);
      goTo = '';
    }
  }
  const state = openBrowserOnStage(agentId, {
    project: ask.project, address: goTo,
    ...(ask.name === undefined ? {} : { name: ask.name }),
    ...(isUp ? {} : { state: 'side' as const }),
  }, io);
  /* The page the note opened is its own tab from now on, wherever he walks in it. */
  if (state !== null && own === null && ask.owner !== undefined && address !== '' && io.addressOf(view) === address) {
    ownShownBrowserTab(view, address, ask.owner);
  }
  return state;
}
