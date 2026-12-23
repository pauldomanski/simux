


import { sayFileNotSaved, sayFileSaved } from './savedLine';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { failureText, reportFailure, reportNotice } from './alert';
import { backToLane, chatInFront } from './chatView';
import { browserChromeFellBack } from './browserWords';
import { openOutside, type OutsideOpen } from './outsideBrowser';
import { setFrameLinks, setLivePageDownloads } from './htmlPage';
import { isWebUrl, routeWebLink, type WebLinkRoute } from './openTarget';

/** Native to webview: "a page asked to open this address."
 *  src-tauri/src/weblink.rs holds the same string; change them together. */
export const EVENT_OPEN_LINK = 'dmux://open-link';

/** Native to webview: "a download in the main window started or ended."
 *  src-tauri/src/weblink.rs holds the same string; change them together. */
export const EVENT_DOWNLOAD = 'dmux://download';

/** What the main window's download event carries. */
export type MainDownloadEvent = { key?: string | null; url?: string; state?: string; path?: string | null; reason?: string | null };

/** The one line a saved file gets, and its Show in Finder door (lib/savedLine, the one save sentence). */
export function savedLine(path: string): void {
  sayFileSaved(path);
}

/** The one line a file that could not be saved gets: a plain sentence, never a code. */
export function saveFailedLine(reason: unknown): void {
  sayFileNotSaved(reason);
}

/** Say what the main window's download event means: a line when it ended, nothing when it began. */
export function sayMainDownload(event: MainDownloadEvent | undefined): void {
  if (!event) return;
  if (event.state === 'finished') {
    sayFileSaved(event.path);
  } else if (event.state === 'failed') saveFailedLine(event.reason ?? 'The download did not finish');
}

/** The save door: a `data:` file written to Downloads by the native half, then one line. Never throws. */
export async function saveDataLink(url: string, name?: string): Promise<void> {
  try {
    const path = await invoke<string>('save_data_url', name === undefined ? { url } : { url, name });
    savedLine(path);
  } catch (err) {
    saveFailedLine(err);
  }
}

let downloadsExplained = false;

/** Older WebKit can ignore a sandbox token. Say the way to save once in a session, never on every page he opens. */
export function explainLivePageDownloads(frame: HTMLIFrameElement): void {
  if (downloadsExplained) return;
  if (!frame.matches('iframe[sandbox~="allow-downloads"]:not([aria-hidden="true"])')) return;
  try {
    if (frame.sandbox?.supports?.('allow-downloads')) return;
  } catch {
    // Older token lists can throw when asked which tokens they support.
  }
  downloadsExplained = true;
  reportNotice('If a file does not save here, open the original page in your browser.');
}

/** What opens a DMUX browser tab for an address, when this window has one. */
export type WebTabOpener = (url: string) => void;

let tabOpener: WebTabOpener | null = null;

/** Register (or with null, withdraw) this window's browser tab opener. */
export function setWebTabOpener(opener: WebTabOpener | null): void {
  tabOpener = opener;
}

/** What puts an address on the seat's lane stage; true when it did. */
export type WebStageOpener = (url: string) => boolean;

let stageOpener: WebStageOpener | null = null;

/** Register (or with null, withdraw) this window's lane stage opener. */
export function setWebStageOpener(opener: WebStageOpener | null): void {
  stageOpener = opener;
}

/** DMUX's own origin, so a link that resolved against it is known for what it
 *  is: a file beside a document, not a web page. */
function appOrigin(): string | undefined {
  return typeof window === 'undefined' ? undefined : window.location?.origin;
}

/** The route this window would take for an address. */
export function webLinkRoute(target: string): WebLinkRoute {
  return routeWebLink(target, { appOrigin: appOrigin() });
}



export async function openWebLink(target: string, laneId?: string, fromView?: string): Promise<void> {
  const route = webLinkRoute(target);
  switch (route.kind) {
    case 'stage':
    case 'tab':
      /* A claude design or artifact link goes to the seat's stage first; one the stage will not take is a web link. */
      if (route.kind === 'stage' && stageOpener?.(route.url)) return;
      if (await openInLaneBrowser(laneId, route.url, fromView)) return;
      if (tabOpener) {
        tabOpener(route.url);
        return;
      }
      await openUrl(route.url);
      return;
    case 'chrome': {
      /* Chrome by its own command where it is installed, else the Mac's own browser; a refusal by Chrome is said in one
       * line naming where it went (the browser audit's fix 5). */
      const opened = await openOutside(route.url);
      if (opened.fellBack) reportNotice(browserChromeFellBack(opened.went));
      return;
    }
    case 'macos':
      await openUrl(route.url);
      return;
    case 'save':
      await saveDataLink(route.url);
      return;
    case 'refused':
      throw new Error(route.reason);
  }
}

/** THE LANE ON SCREEN: the seat in front when it is an agent of a project, else none (a main window with no lane on
 *  screen, before any project exists). */
export function laneOnScreen(state: { agent: string; projects: readonly { agents: readonly { id: string }[] }[] }): string | undefined {
  return state.projects.some((p) => p.agents.some((a) => a.id === state.agent)) ? state.agent : undefined;
}

/**
 * Put an address in the browser of the project a lane belongs to, on that lane's sheet, through the link door
 * (browser build 1, step A6; the browser audit's fix 1). The store is reached here, at call time, so this module keeps no
 * store import at load. False in a window that is not the main window (it registered no tab opener), which keeps opening
 * his browser, and in a main window with no lane on screen. Throws, with the reason, for a project the native half cannot
 * name a browser for: nothing is opened and the caller says so.
 *
 * WITH NO LANE NAMED it is the lane on screen, and THE PAGE IS BROUGHT IN FRONT the way the header's browser key brings
 * it (components/terminal/AgentHeader `BrowserKey`): Chat is turned on when it is off, and from the terminal or another
 * tab the lane's chat comes first, so a link pressed in the terminal, a document or search is seen, never opened behind
 * them. A lane named by its chat is already in front, so nothing moves for it.
 *
 * `fromView` is a browser's view name (lib/browserPage): the page that asked was that browser's, so its project's
 * browser takes the link, as a new tab, on the lane on screen.
 */
async function openInLaneBrowser(laneId: string | undefined, url: string, fromView?: string): Promise<boolean> {
  /* A window that registered no tab opener is not the main window (a detached chat window): it keeps his browser. */
  if (tabOpener === null) return false;
  const [{ useStore, yieldAssistantCover }, { browserDoorLinks, openLinkOnStage }, { browserProjectOf }, { projectOfView }] = await Promise.all([
    import('../store/useStore'),
    import('./laneStageDoor'),
    import('./browserPage'),
    import('./browserPagesSaved'),
  ]);
  const get = useStore.getState;
  const lane = laneId ?? laneOnScreen(get());
  if (lane === undefined) return false;
  const asked = fromView === undefined ? undefined : projectOfView(fromView);
  const project = asked === undefined ? browserProjectOf(get().projects, lane) : asked;
  if (laneId === undefined) await bringChatForward(lane);
  /* A link pressed while Assistant's chat stands comes to the front, as a page, document or note does (ask 0fbede). */
  yieldAssistantCover();
  const shown = openLinkOnStage(
    lane,
    { project, address: url.trim() },
    {
      ensure: (p) => get().ensureBrowserPage(p),
      addressOf: (view) => get().browserPages[view]?.address ?? '',
      setAddress: (view, address) => get().setBrowserAddress(view, address),
      ...browserDoorLinks(),
    },
  );
  if (shown === null) throw new Error("That lane's project has no browser that page can open in");
  return true;
}

/** THE TAB OPENER'S OWN DOOR (lib/webTab): an address in the browser of the lane in front, brought in front. False with no
 *  lane on screen, or in a window that registered no tab opener. */
export function openInLaneInFront(url: string): Promise<boolean> {
  return openInLaneBrowser(undefined, url);
}

/** The header's browser key's own first step (components/terminal/AgentHeader `BrowserKey`): Chat on, and the lane's
 *  chat in front, so the stage the page goes up on is the one he sees. */
async function bringChatForward(lane: string): Promise<void> {
  const { useStore } = await import('../store/useStore');
  const st = useStore.getState();
  const off = !st.simpleMode;
  if (off) st.setSimpleMode(true);
  const now = useStore.getState();
  if (off || !chatInFront(lane, now.sessions[lane])) backToLane(lane, now);
}



export async function openWebLinkHere(target: string): Promise<void> {
  const { useStore } = await import('../store/useStore');
  const { agent, projects } = useStore.getState();
  const lane = projects.some((p) => p.agents.some((a) => a.id === agent)) ? agent : undefined;
  await openWebLink(target, lane);
}



export async function sendToChrome(target: string): Promise<OutsideOpen> {
  const url = target.trim();
  if (!isWebUrl(url)) throw new Error('That page has no web address to open outside SIMUX');
  return openOutside(url);
}

/**
 * THIS WINDOW'S OWN LABEL, for a listen that hears only what the native half sends to this window (browser build C,
 * step 1 fix, 25 Oct 2026). A listen with no target is Tauri's `Any`, and Tauri hands an `Any` listener every emission
 * whatever window it was sent to (tauri 2.11.5 src/event/listener.rs `match_any_or_filter`): with a page away in a
 * window of its own, the native half sends each of its events to main and to that window, so an `Any` listener in
 * either heard each event twice. A string target is `AnyLabel` (@tauri-apps/api event.js `listen`), which hears only
 * an emit to this label (manager/mod.rs `emit_to`'s `filter_target`). Read at run time from the window itself, never
 * typed: the same field @tauri-apps/api's `getCurrentWindow()` reads (window.js,
 * `window.__TAURI_INTERNALS__.metadata.currentWindow.label`), read here directly so this module does not load
 * @tauri-apps/api/window and all it brings. Throws, with the reason, when the window does not say: an `Any` listen in
 * its place would hear twice again.
 */
export function thisWindowLabel(): string {
  const shell = (typeof window === 'undefined' ? undefined : window) as unknown as
    | { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: unknown } } } }
    | undefined;
  const label = shell?.__TAURI_INTERNALS__?.metadata?.currentWindow?.label;
  if (typeof label !== 'string' || label === '') throw new Error('SIMUX could not tell which window this is');
  return label;
}

/** The one catch for a link that came from a frame: said, never swallowed. */
function linkFailed(err: unknown): void {
  reportFailure('Could not open that link.', failureText(err));
}

/**
 * Once this listener is ready, live pages in the main window may download. It also reports a menu download
 * if WebKit sends one to the native handler. The app tells the user once the save ends.
 */
export async function armMainDownloads(): Promise<() => void> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return () => undefined;
  const label = thisWindowLabel();
  if (label !== 'main') return () => undefined;
  // Wry on macOS reports the destination at the start and omits it at the end.
  // Concurrent saves of the same URL can finish in either order. Only name a file we can identify.
  const pending = new Map<string, { count: number; path: string | null }>();
  const stop = await listen<MainDownloadEvent>(EVENT_DOWNLOAD, ({ payload }) => {
    const key = payload?.key ?? payload?.url;
    if (!key) {
      sayMainDownload(payload);
      return;
    }
    const started = pending.get(key);
    if (payload.state === 'started') {
      pending.set(key, { count: (started?.count ?? 0) + 1, path: started ? null : payload.path ?? null });
      return;
    }
    if (payload.state !== 'finished' && payload.state !== 'failed') return;
    if (started) {
      started.count -= 1;
      if (started.count === 0) pending.delete(key);
    }
    sayMainDownload({ ...payload, path: payload.path ?? started?.path });
  }, { target: label });
  setLivePageDownloads(true);
  return () => { setLivePageDownloads(false); stop(); };
}

/**
 * Listen for links the main window's frames hand up, and only once the
 * listener is up, let the frames hand them up. Returns what undoes both.
 *
 * Outside the native shell there is no handler to hand anything to, so the
 * frames stay sealed and this resolves to a no op.
 */
export async function armFrameLinks(): Promise<() => void> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return () => undefined;
  /* Heard once per emit to THIS window (`thisWindowLabel`): a link a page away in its own window hands on is sent to
   * main and to that window, and each opens it once at most. */
  const unlisten = await listen<{ url?: unknown; from?: unknown }>(EVENT_OPEN_LINK, (event) => {
    const url = typeof event.payload?.url === 'string' ? event.payload.url : '';
    /* A PAGE OF A PROJECT'S BROWSER asking for a new tab names its view (src-tauri/src/webtab.rs `OpenLink.from`): the
     * link opens in that browser as a new tab (the browser audit's fix 1, R3). A report's frame names none. */
    const from = typeof event.payload?.from === 'string' && event.payload.from !== '' ? event.payload.from : undefined;
    void openWebLink(url, undefined, from).catch(linkFailed);
  }, { target: thisWindowLabel() });
  setFrameLinks(true);
  return () => {
    setFrameLinks(false);
    unlisten();
  };
}
