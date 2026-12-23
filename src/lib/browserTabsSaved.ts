

import type { BrowserPage, Project, Session } from '../types/estate';
import { paneKind } from '../types/estate';
import { browserViewName, GENERAL_BROWSER_VIEW } from './browserPage';
import { projectOfView, SAVED_TITLE_MAX } from './browserPagesSaved';
import { isWebUrl } from './openTarget';

/** One tab as estate.json keeps it. */
export interface SavedBrowserTab { address: string; owner?: string; title?: string }

/** One browser's tabs as estate.json keeps it: the tabs in order, the index of the one shown, and whether the list has
 *  held two tabs (lib/browserTabs `rowed`). */
export interface SavedBrowserTabList { tabs: SavedBrowserTab[]; shown: number; rowed?: true }

/** Every browser's tabs, by view name. */
export type SavedBrowserTabs = Record<string, SavedBrowserTabList>;

/** The most tabs one browser keeps across a restart: a row, never an archive. The shown tab is always kept. */
export const SAVED_TABS_MAX = 50;

/** The longest owner key kept, in characters (a note's box, lane and file). */
const OWNER_MAX = 600;

/** One tab list in the shape lib/browserTabs restores (ids are minted there). */
export interface TabListRead { tabs: SavedBrowserTab[]; shown: number; rowed: boolean }

/** The lists an estate file holds, read defensively: a key that is not a browser's view name, a tab whose address is not
 *  an http or https address, and an owner that is not text each cost that one tab or list, never the read; a title that
 *  is not text costs only the title, and a long one is cut to SAVED_TITLE_MAX. A shown index out of range reads as the
 *  first tab. At most {@link SAVED_TABS_MAX} tabs a browser, the shown one always among them. */
export function readBrowserTabs(raw: unknown): Record<string, TabListRead> {
  const out: Record<string, TabListRead> = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [view, row] of Object.entries(raw as Record<string, unknown>)) {
    if (projectOfView(view) === undefined || typeof row !== 'object' || row === null || Array.isArray(row)) continue;
    const r = row as Record<string, unknown>;
    if (!Array.isArray(r.tabs)) continue;
    const shownAt = typeof r.shown === 'number' && Number.isInteger(r.shown) ? r.shown : 0;
    const tabs: SavedBrowserTab[] = [];
    let shown = -1;
    r.tabs.forEach((t, i) => {
      if (typeof t !== 'object' || t === null || Array.isArray(t)) return;
      const tab = t as Record<string, unknown>;
      if (typeof tab.address !== 'string' || !isWebUrl(tab.address)) return;
      const address = tab.address.trim();
      if (tabs.some((kept) => kept.address === address)) return;
      const owner = typeof tab.owner === 'string' && tab.owner !== '' && tab.owner.length <= OWNER_MAX ? tab.owner : undefined;
      const title = typeof tab.title === 'string' ? tab.title.trim().slice(0, SAVED_TITLE_MAX) : undefined;
      if (i === shownAt) shown = tabs.length;
      tabs.push(savedTab(address, owner, title));
    });
    if (tabs.length === 0) continue;
    if (shown < 0) shown = 0;
    out[view] = { ...capped(tabs, shown), rowed: r.rowed === true };
  }
  return out;
}

/** One tab as the file keeps it: the owner and the title only when it has them. */
function savedTab(address: string, owner: string | undefined, title: string | undefined): SavedBrowserTab {
  return {
    address,
    ...(owner === undefined ? {} : { owner }),
    ...(title === undefined || title === '' ? {} : { title }),
  };
}

/** At most {@link SAVED_TABS_MAX} tabs, the shown one always kept: the oldest others go first. */
function capped(tabs: SavedBrowserTab[], shown: number): { tabs: SavedBrowserTab[]; shown: number } {
  if (tabs.length <= SAVED_TABS_MAX) return { tabs, shown };
  const keep = new Set<number>([shown]);
  for (let i = tabs.length - 1; i >= 0 && keep.size < SAVED_TABS_MAX; i -= 1) keep.add(i);
  const kept = tabs.filter((_, i) => keep.has(i));
  return { tabs: kept, shown: kept.indexOf(tabs[shown]) };
}

/** What lib/browserTabs holds for one browser, as this module needs it. */
export interface LiveTabList {
  tabs: readonly { id: string; address: string; owner?: string; title?: string }[];
  shown: string;
  rowed?: boolean;
}

/** estate.json's browserTabs: each browser that holds a tab, in order. `current` is each browser's record address, the
 *  shown tab's live page (lib/browserTabs: the shown tab's own address is only brought up to date as another is shown).
 *  A tab with no page (a New Tab) is not written; when it is the one shown, the nearest tab before it that has a page
 *  is written as shown, else the first. Null while no browser holds a tab (the key is then not written at all). */
export function savedBrowserTabs(
  lists: ReadonlyMap<string, LiveTabList>,
  current: (view: string) => string,
): SavedBrowserTabs | null {
  const out: SavedBrowserTabs = {};
  for (const [view, list] of lists) {
    if (projectOfView(view) === undefined) continue;
    const at = current(view);
    const tabs: SavedBrowserTab[] = [];
    let shown = 0;
    for (const tab of list.tabs) {
      const address = tab.id === list.shown && isWebUrl(at) ? at.trim() : tab.address;
      if (!isWebUrl(address)) {
        /* A New Tab shown: the nearest kept tab before it stands as shown. */
        if (tab.id === list.shown) shown = Math.max(0, tabs.length - 1);
        continue;
      }
      if (tab.id === list.shown) shown = tabs.length;
      tabs.push(savedTab(address, tab.owner, tab.title?.trim().slice(0, SAVED_TITLE_MAX)));
    }
    if (tabs.length === 0) continue;
    const cut = capped(tabs, shown);
    out[view] = list.rowed === true ? { ...cut, rowed: true } : cut;
  }
  return Object.keys(out).length === 0 ? null : out;
}

/** THE BROWSER A PAGE OF THE OLDER BROWSER BELONGS IN: its project's, while that project is still here and can name a
 *  browser; General's for a pane that named no project, or a project that is gone or cannot name one. The one rule for
 *  the move below and for a held page opened later (lib/heldOpen, components/terminal/HeldWebLine). */
export function heldPageView(browserProject: string | undefined, projects: readonly Pick<Project, 'id'>[]): string {
  const named = browserProject !== undefined && projects.some((p) => p.id === browserProject)
    ? browserViewName(browserProject) : null;
  return named ?? GENERAL_BROWSER_VIEW;
}

/** What the one time move hands back: every browser's tabs after it, the records that took an address, and how many
 *  pages of the older browser it found. */
export interface HeldMove {
  lists: Record<string, TabListRead>;
  pages: Record<string, BrowserPage>;
  moved: number;
}

/**
 * THE OLDER BROWSER'S PAGES BECOME TABS (see the header). `sessions` are the seats' sessions as boot restored them;
 * `pages` the browsers' records; `lists` the tabs already read (none on a first run). Pure: answers the new lists and the
 * new records, and touches neither its arguments nor the sessions.
 */
export function moveHeldWebPanes(
  sessions: Readonly<Record<string, Session>>,
  pages: Readonly<Record<string, BrowserPage>>,
  lists: Readonly<Record<string, TabListRead>>,
  projects: readonly Pick<Project, 'id'>[],
): HeldMove {
  const nextLists: Record<string, TabListRead> = {};
  for (const [view, list] of Object.entries(lists)) nextLists[view] = { ...list, tabs: [...list.tabs] };
  const nextPages: Record<string, BrowserPage> = { ...pages };
  let moved = 0;
  for (const session of Object.values(sessions)) {
    for (const tab of session.tabs) {
      for (const pane of tab.panes) {
        if (paneKind(pane) !== 'web' || typeof pane.url !== 'string' || !isWebUrl(pane.url)) continue;
        const address = pane.url.trim();
        const view = heldPageView(pane.browserProject, projects);
        const project = view === GENERAL_BROWSER_VIEW ? null : pane.browserProject ?? null;
        moved += 1;
        let list = nextLists[view];
        if (list === undefined) {
          const held = nextPages[view]?.address ?? '';
          list = { tabs: isWebUrl(held) ? [{ address: held.trim() }] : [], shown: 0, rowed: false };
          nextLists[view] = list;
        }
        if (!list.tabs.some((t) => t.address === address)) list.tabs.push({ address });
        const record = nextPages[view];
        if (record === undefined || !isWebUrl(record.address)) {
          nextPages[view] = { project, address: list.tabs[list.shown].address, title: '' };
        }
      }
    }
  }
  for (const [view, list] of Object.entries(nextLists)) {
    const cut = capped(list.tabs, list.shown);
    nextLists[view] = { ...list, ...cut };
  }
  return { lists: nextLists, pages: nextPages, moved };
}

/**
 * EACH LIST'S SHOWN TAB IS ITS RECORD'S PAGE (lib/browserTabs: the record's address is the shown tab's page). A list read
 * back whose browser has no record, or a record with no web address, gives its record the shown tab's address; a record
 * that holds a page keeps it, and the shown tab is brought to it. Pure: answers the lists and records to put back, and
 * whether a record changed.
 */
export function alignBrowserRecords(
  lists: Readonly<Record<string, TabListRead>>,
  pages: Readonly<Record<string, BrowserPage>>,
): { lists: Record<string, TabListRead>; pages: Record<string, BrowserPage>; changed: boolean } {
  const nextLists: Record<string, TabListRead> = {};
  const nextPages: Record<string, BrowserPage> = { ...pages };
  let changed = false;
  for (const [view, list] of Object.entries(lists)) {
    const project = projectOfView(view);
    if (project === undefined || list.tabs.length === 0) continue;
    const shown = Math.min(Math.max(list.shown, 0), list.tabs.length - 1);
    const record = nextPages[view];
    if (record === undefined || !isWebUrl(record.address)) {
      nextPages[view] = { project, address: list.tabs[shown].address, title: record?.title ?? '' };
      changed = true;
      nextLists[view] = { ...list, shown };
      continue;
    }
    const at = record.address.trim();
    /* The shown tab brought to the record's page takes the record's title with it: its own was its old page's. */
    const tabs = list.tabs.map((tab, i) => (i === shown && tab.address !== at
      ? savedTab(at, tab.owner, record.title.trim().slice(0, SAVED_TITLE_MAX))
      : tab));
    /* The record's page may already be another tab: that tab is the shown one, and no address stands twice. */
    const twin = tabs.findIndex((tab, i) => i !== shown && tab.address === at);
    if (twin >= 0) {
      const kept = tabs.filter((_, i) => i !== shown);
      nextLists[view] = { ...list, tabs: kept, shown: kept.indexOf(tabs[twin]) };
    } else {
      nextLists[view] = { ...list, tabs, shown };
    }
  }
  return { lists: nextLists, pages: nextPages, changed };
}
