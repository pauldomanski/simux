

import { emitTo, listen } from '@tauri-apps/api/event';
import { failureText, reportFailure } from './alert';
import { bringBrowserBack, EVENT_READY, projectOfView } from './browserWindow';
import { browserWindowLabelFor } from './browserWindowLabel';
import { emptyProjectBrowser } from './browserClose';
import {
  allBrowserTabs, BROWSER_EMPTIED, BROWSER_NEW_TAB, browserTabsOf, closeBrowserTab, closedBrowserTabs, moveBrowserTab,
  noteBrowserTabTitle, openNewBrowserTab, relayBrowserTabs, reopenBrowserTab, setBrowserTitleRelay, showBrowserTab,
  subscribeBrowserTabs, type BrowserTab, type BrowserTabs, type ClosedBrowserTab,
} from './browserTabs';
import { hasNativeShell } from './reveal';
import { isTabAway } from './webTab';
import { thisWindowLabel } from './webLink';
import { useStore } from '../store/useStore';

/** The window to main: one press on the tab row, or one title the page told. */
export const EVENT_TABS = 'browser://tabs';
/** Main to the window: that browser's whole list and its tabs closed lately, after a press or a change. */
export const EVENT_TABS_LIST = 'browser://tabs-list';

/** The line the window says when main could not be reached, so the tabs did not change. */
export const TABS_RELAY_FAILED = 'This window could not reach SIMUX\'s main window, so your tabs did not change.';

/** What a window asks of main. */
export type TabAct =
  | { op: 'show'; id: string }
  | { op: 'close'; id: string }
  | { op: 'new' }
  | { op: 'reopen'; key: string }
  | { op: 'move'; id: string; to: number }
  | { op: 'title'; title: string };

/** A command as it arrived, checked. */
export interface TabCommand { view: string; current: string; act: TabAct }

/** A browser's view name, or null. */
function viewOf(raw: unknown): string | null {
  return typeof raw === 'string' && projectOfView(raw) !== undefined ? raw : null;
}

/** A command as it arrived, checked, or null. */
export function readTabCommand(raw: unknown): TabCommand | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const view = viewOf(r.view);
  if (view === null || typeof r.current !== 'string') return null;
  if (typeof r.act !== 'object' || r.act === null) return null;
  const a = r.act as Record<string, unknown>;
  const current = r.current;
  switch (a.op) {
    case 'show':
    case 'close':
      return typeof a.id === 'string' ? { view, current, act: { op: a.op, id: a.id } } : null;
    case 'new':
      return { view, current, act: { op: 'new' } };
    case 'reopen':
      return typeof a.key === 'string' ? { view, current, act: { op: 'reopen', key: a.key } } : null;
    case 'move':
      return typeof a.id === 'string' && typeof a.to === 'number' && Number.isInteger(a.to)
        ? { view, current, act: { op: 'move', id: a.id, to: a.to } }
        : null;
    case 'title':
      return typeof a.title === 'string' ? { view, current, act: { op: 'title', title: a.title } } : null;
    default:
      return null;
  }
}

/** A text field that may be absent, or null when it is there and is not text. */
function optionalText(raw: unknown): string | undefined | null {
  if (raw === undefined) return undefined;
  return typeof raw === 'string' ? raw : null;
}

/** One tab as lib/browserTabs keeps it, or null. */
function tabOf(raw: unknown): BrowserTab | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || typeof r.address !== 'string') return null;
  const owner = optionalText(r.owner);
  const title = optionalText(r.title);
  if (owner === null || title === null) return null;
  if (r.shownAt !== undefined && typeof r.shownAt !== 'number') return null;
  if (r.sleeping !== undefined && typeof r.sleeping !== 'boolean') return null;
  return {
    id: r.id,
    address: r.address,
    ...(owner === undefined ? {} : { owner }),
    ...(title === undefined ? {} : { title }),
    ...(typeof r.shownAt === 'number' ? { shownAt: r.shownAt } : {}),
    ...(r.sleeping === true ? { sleeping: true } : {}),
  };
}

/** A list as main sent it, checked: a whole list, or null for no list. `undefined` for anything that is not a list. */
function listOf(raw: unknown): BrowserTabs | null | undefined {
  if (raw === null) return null;
  if (typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.tabs) || typeof r.shown !== 'string') return undefined;
  const tabs: BrowserTab[] = [];
  for (const t of r.tabs) {
    const tab = tabOf(t);
    if (tab === null) return undefined;
    tabs.push(tab);
  }
  if (tabs.length === 0 || !tabs.some((t) => t.id === r.shown)) return undefined;
  return { tabs, shown: r.shown, ...(r.rowed === true ? { rowed: true } : {}) };
}

/** The tabs closed lately as main sent them, checked, or undefined when they are not a list of them. */
function closedOf(raw: unknown): ClosedBrowserTab[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ClosedBrowserTab[] = [];
  for (const c of raw) {
    if (typeof c !== 'object' || c === null) return undefined;
    const r = c as Record<string, unknown>;
    const title = optionalText(r.title);
    if (typeof r.key !== 'string' || typeof r.address !== 'string' || typeof r.at !== 'number' || title === null) return undefined;
    out.push({ key: r.key, address: r.address, at: r.at, ...(title === undefined ? {} : { title }) });
  }
  return out;
}

/** What main sends the window, as it arrived, checked, or null. */
export function readTabsList(raw: unknown): { view: string; list: BrowserTabs | null; closed: ClosedBrowserTab[] } | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const view = viewOf(r.view);
  const list = listOf(r.list);
  const closed = closedOf(r.closed);
  if (view === null || list === undefined || closed === undefined) return null;
  return { view, list, closed };
}

/* ---------- main's half ---------- */

/** Send `view`'s list and closed tabs to its window. A window that is not there is no fault: it hears them when it next
 *  says ready. */
async function sendList(view: string): Promise<void> {
  const label = browserWindowLabelFor(view);
  if (label === null) return;
  await emitTo(label, EVENT_TABS_LIST, { view, list: browserTabsOf(view), closed: closedBrowserTabs(view) });
}

/** Carry out what a writer answered, as StageWeb does on the stage (`showTabPage`, `closeTabPage`): an address is the
 *  record's, a New Tab empties the record, and the last tab closed brings the page back and empties the browser.
 *
 *  NOTHING IS LOADED HERE (slice 4, one live page per tab). Each tab has its own view, so a tab pressed, closed to its
 *  neighbour or reopened is SHOWN by the window, which sees the new shown tab in the list main sends back and shows that
 *  tab's view (components/lanestage/StageWeb); a view that does not exist yet is made there at the address. A navigation
 *  asked of main would reach the page's shown view, which is the tab he just left. The views of a tab that goes are closed
 *  by lib/webTab's own watch on the lists (`armWebTabs`). */
async function carryOut(view: string, next: string | null): Promise<void> {
  if (next === null) return;
  if (next === BROWSER_EMPTIED) {
    await bringBrowserBack(view);
    emptyProjectBrowser(view);
    return;
  }
  const store = useStore.getState();
  if (next === BROWSER_NEW_TAB) {
    store.clearBrowserAddress(view);
    return;
  }
  /* An address main's record already holds still goes to the page: the record is stale while the page is away. */
  store.setBrowserAddress(view, next);
}

/** Apply one checked command, with the window's own address. Answers what is still to be carried out. */
function apply({ view, current, act }: TabCommand): string | null {
  switch (act.op) {
    case 'show': return showBrowserTab(view, act.id, current);
    case 'close': return closeBrowserTab(view, act.id, current);
    case 'reopen': return reopenBrowserTab(view, act.key, current);
    case 'new':
      openNewBrowserTab(view, current);
      return BROWSER_NEW_TAB;
    case 'move':
      moveBrowserTab(view, act.id, act.to);
      return null;
    case 'title':
      noteBrowserTabTitle(view, act.title, current);
      return null;
  }
}

/** MAIN APPLIES EACH COMMAND A WINDOW SENDS, carries it out, and sends that browser's list back (see the header). Returns
 *  what stops it. */
export async function armBrowserTabsMain(): Promise<() => void> {
  if (!hasNativeShell()) return () => undefined;
  const here = { target: thisWindowLabel() };
  let applying = false;
  const offTabs = await listen<unknown>(EVENT_TABS, ({ payload }) => {
    const command = readTabCommand(payload);
    if (command === null) return;
    const { view } = command;
    applying = true;
    let next: string | null;
    try {
      next = apply(command);
    } finally {
      applying = false;
    }
    /* The list goes back at once, so the row follows the press; the page's load and any bringing back follow it. */
    void sendList(view).catch(() => undefined);
    void carryOut(view, next)
      .catch((err: unknown) => reportFailure('Could not carry out that tab press.', failureText(err)))
      .then(() => sendList(view))
      .catch(() => undefined);
  }, here);
  const offReady = await listen<{ pane?: unknown }>(EVENT_READY, ({ payload }) => {
    const view = viewOf(payload?.pane);
    if (view !== null) void sendList(view).catch(() => undefined);
  }, here);
  /* A change of main's own, while a browser's page is in its window, reaches that window too. */
  let before = new Map(allBrowserTabs());
  let beforeClosed = new Map<string, readonly ClosedBrowserTab[]>([...before.keys()].map((v) => [v, closedBrowserTabs(v)]));
  const stop = subscribeBrowserTabs(() => {
    const now = new Map(allBrowserTabs());
    const was = before;
    const wasClosed = beforeClosed;
    before = now;
    beforeClosed = new Map([...now.keys()].map((v) => [v, closedBrowserTabs(v)]));
    if (applying) return;
    for (const view of new Set([...was.keys(), ...now.keys(), ...wasClosed.keys()])) {
      const changed = was.get(view) !== now.get(view) || (wasClosed.get(view) ?? []) !== closedBrowserTabs(view);
      if (changed && isTabAway(view)) void sendList(view).catch(() => undefined);
    }
  });
  return () => { stop(); offTabs(); offReady(); };
}

/* ---------- the window's half ---------- */

/** Where the window's presses go, or null when this window's relay is not armed (a stage, or a window that could not arm). */
let armedFor: string | null = null;

/** Is this window's relay armed for `view`? StageWeb in window mode sends presses only then, and otherwise keeps its own
 *  writers, so a window that could not arm still works as it did. */
export function tabsRelayArmed(view: string): boolean {
  return armedFor === view;
}

/** THE WINDOW'S PRESS, handed to main by main's label (see the header). Answers whether it was sent: false when the relay
 *  is not armed, so the caller does it here. A failure to reach main is said in one plain line. */
export function sendTabAct(view: string, current: string, act: TabAct): boolean {
  if (armedFor !== view) return false;
  void emitTo('main', EVENT_TABS, { view, current, act })
    .catch((err: unknown) => reportFailure(TABS_RELAY_FAILED, failureText(err)));
  return true;
}

/** THE WINDOW HANDS ITS PRESSES AND TITLES TO MAIN AND TAKES MAIN'S LIST (see the header). Returns what stops it. */
export async function armBrowserTabsWindow(view: string): Promise<() => void> {
  if (!hasNativeShell()) return () => undefined;
  const off = await listen<unknown>(EVENT_TABS_LIST, ({ payload }) => {
    const heard = readTabsList(payload);
    if (heard === null || heard.view !== view) return;
    relayBrowserTabs(view, heard.list, heard.closed);
  }, { target: thisWindowLabel() });
  armedFor = view;
  setBrowserTitleRelay((v, title, current) => { sendTabAct(v, current, { op: 'title', title }); });
  return () => {
    armedFor = null;
    setBrowserTitleRelay(null);
    off();
  };
}
