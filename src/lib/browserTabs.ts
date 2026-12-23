

import { useSyncExternalStore } from 'react';

/** One page of a browser. */
export interface BrowserTab {
  id: string;
  /** The tab's page: its last address while another tab is shown. The shown tab's live page is the record's address, and
   *  this follows it as each page tells its title, so the address and the title below are always one page's.
   *  '' for a New Tab that has no page yet. */
  address: string;
  /** WHO OPENED IT AS ITS OWN: a note that hands him a website (lib/noteFold, by the note's key), whose next press shows
   *  this tab wherever he walked in it. Absent for a link's tab. */
  owner?: string;
  /** THE PAGE'S TITLE, as the browser last told it while this tab was shown (`noteBrowserTabTitle`). Absent until a title
   *  came, and for a page that has none. */
  title?: string;
  /** WHEN HE LAST HAD IT SHOWN, in this window: a count this file keeps, larger is later. Absent for a tab not shown
   *  since the start. Never saved. */
  shownAt?: number;
  /** ASLEEP (slice 4, one live page per tab): the native half let this tab's view go to keep memory down
   *  (`webtab://slept`, `markBrowserTabsSleeping`). Its address and title stay as they were, and pressing it makes its view
   *  again at that address, which loads it fresh. Cleared the moment the tab is shown (`shownNow`). Never saved: a restart
   *  makes views lazily anyway, so no tab is asleep after one. */
  sleeping?: boolean;
}

/** A browser's tabs and the one shown. */
export interface BrowserTabs {
  tabs: readonly BrowserTab[];
  shown: string;
  /** THE LIST HAS HELD TWO TABS (the browser audit's fix 2, 16 Nov 2026): set once the list first holds two, and kept
   *  until its last tab is closed and across a restart (lib/browserTabsSaved). It decided whether a row of one tab stood
   *  until the lead's mail of 16 Nov 2026, 18:01Z; the row now stands from the first page
   *  (components/lanestage/browser/TabRow `tabRowStands`), so nothing reads it to draw. */
  rowed?: boolean;
}

/** A tab he closed lately, as the row's tab list offers it back (see the header). */
export interface ClosedBrowserTab {
  /** Its own name in the list, for the list's row and its reopening; never a tab's id. */
  key: string;
  address: string;
  title?: string;
  /** Where it stood in the row when he closed it: it opens again there. */
  at: number;
}

/** The most closed tabs one browser keeps, newest first (the lead's call 3). */
export const CLOSED_TABS_MAX = 10;

/** What `closeBrowserTab` answers when he closed the browser's LAST tab: nothing to load, the browser is empty. */
export const BROWSER_EMPTIED = '';

/** What `showBrowserTab` and `closeBrowserTab` answer when the tab now shown is a NEW TAB with no page: the caller empties
 *  the record (the store's `clearBrowserAddress`) instead of loading. Never a web address, so no door would load it. */
export const BROWSER_NEW_TAB = 'simux:newtab';

const lists = new Map<string, BrowserTabs>();
/** Each browser's tabs closed lately, newest first, in this window only. */
const closedLately = new Map<string, readonly ClosedBrowserTab[]>();
/** The browsers whose page he has had up, beside the chat, over it or in its own window (StageWeb marks it as it draws a
 *  page). Such a page is kept as a tab when a link comes; a page he never had up (the prototype's first page, set
 *  before he ever opened the browser) is simply the link's to take. */
const seen = new Set<string>();
const subs = new Set<() => void>();
let serial = 0;
let closedSerial = 0;
/** The count `shownAt` reads: one more each time a tab is shown. */
let clock = 0;

const NO_CLOSED: readonly ClosedBrowserTab[] = [];

function wake(): void {
  subs.forEach((cb) => cb());
}

function nextId(): string {
  serial += 1;
  return `tab-${serial}`;
}

function tick(): number {
  clock += 1;
  return clock;
}

/** Is this a New Tab, with no page yet? */
export function isNewBrowserTab(tab: Pick<BrowserTab, 'address'>): boolean {
  return tab.address === '';
}

/** A browser's tabs, or null for one with no list: no page yet, or its first page not yet shown here (StageWeb then
 *  gives it its one tab, `startBrowserTabs`). */
export function browserTabsOf(view: string): BrowserTabs | null {
  return lists.get(view) ?? null;
}

/**
 * A PAGE SHOWN WITH NO LIST YET GETS ITS ONE TAB (the lead's mail of 16 Nov 2026, 18:01Z: the row stands from the first
 * page). Called by the body that shows the page (components/lanestage/StageWeb, on a lane's stage), so the row and its
 * close key stand for a browser that has only ever held one page, and closing that tab empties the browser as any last
 * tab does. Nothing when the browser already has a list, or no page. Answers the list.
 */
export function startBrowserTabs(view: string, address: string): BrowserTabs | null {
  const held = lists.get(view);
  if (held !== undefined) return held;
  const page = address.trim();
  if (page === '') return null;
  const id = nextId();
  const next: BrowserTabs = { tabs: [{ id, address: page, shownAt: tick() }], shown: id };
  lists.set(view, next);
  wake();
  return next;
}

/** He has a page of this browser up (StageWeb, as it draws one). */
export function markBrowserSeen(view: string): void {
  seen.add(view);
}

/** Has he had a page of this browser up in this window? */
export function browserSeen(view: string): boolean {
  return seen.has(view);
}

/** The tabs with the shown one brought to the page it is on now. A New Tab shown while the record holds no page stays a
 *  New Tab; one he has loaded a page in takes that page. */
function withShownAt(held: BrowserTabs, current: string): BrowserTab[] {
  return held.tabs.map((tab) => (tab.id === held.shown && current !== '' ? { ...tab, address: current } : tab));
}

/** The tab `id` marked as shown now. */
function shownNow(tabs: readonly BrowserTab[], id: string): BrowserTab[] {
  const at = tick();
  return tabs.map((tab) => {
    if (tab.id !== id) return tab;
    /* A tab shown is awake: its view is made again as the show asks for it. */
    const { sleeping: _asleep, ...rest } = tab;
    return { ...rest, shownAt: at };
  });
}

/** What a caller loads for a tab now shown: its address, or {@link BROWSER_NEW_TAB} for a New Tab. */
function pageOf(tab: BrowserTab): string {
  return isNewBrowserTab(tab) ? BROWSER_NEW_TAB : tab.address;
}

/**
 * A NEW TAB: `address` opens after the others and is shown. The page shown now (`current`, the record's address) stays as
 * a tab of its own; a browser with no list yet starts one from it. A page that is already one of its tabs is never opened
 * twice: that tab is shown instead, where it stands in the row. Answers the list.
 */
export function openBrowserTab(view: string, current: string, address: string): BrowserTabs {
  const held = lists.get(view);
  const kept = held === undefined
    ? (current === '' ? [] : [{ id: nextId(), address: current }])
    : withShownAt(held, current);
  const twin = kept.find((t) => t.address === address);
  const tab: BrowserTab = twin ?? { id: nextId(), address };
  const tabs = shownNow(twin === undefined ? [...kept, tab] : kept, tab.id);
  const next: BrowserTabs = { tabs, shown: tab.id, ...(held?.rowed === true || tabs.length >= 2 ? { rowed: true } : {}) };
  lists.set(view, next);
  wake();
  return next;
}

/**
 * HE PRESSED THE ROW'S PLUS (the lead's call 4): a New Tab with no page at the row's end, shown at once. The page shown
 * now (`current`) stays as a tab of its own. The caller empties the record, so the browser shows its empty face (see the
 * header). Answers the list.
 */
export function openNewBrowserTab(view: string, current: string): BrowserTabs {
  const held = lists.get(view);
  const kept = held === undefined
    ? (current === '' ? [] : [{ id: nextId(), address: current }])
    : withShownAt(held, current);
  const tab: BrowserTab = { id: nextId(), address: '' };
  const tabs = shownNow([...kept, tab], tab.id);
  const next: BrowserTabs = { tabs, shown: tab.id, ...(held?.rowed === true || tabs.length >= 2 ? { rowed: true } : {}) };
  lists.set(view, next);
  wake();
  return next;
}

/**
 * HE PRESSED A TAB: the shown tab keeps the page it is on now (`current`), and the pressed tab is shown. Answers the
 * address to load, {@link BROWSER_NEW_TAB} for a New Tab, or null when the pressed tab is the one shown or is not this
 * browser's.
 */
export function showBrowserTab(view: string, id: string, current: string): string | null {
  const held = lists.get(view);
  if (held === undefined || held.shown === id) return null;
  const tab = held.tabs.find((t) => t.id === id);
  if (tab === undefined) return null;
  lists.set(view, { ...held, tabs: shownNow(withShownAt(held, current), id), shown: id });
  wake();
  return pageOf(tab);
}

/**
 * HE CLOSED A TAB. A tab that is not shown just goes. The shown one goes and its neighbour is shown: the one after it,
 * else the one before. Answers the address to load (the neighbour's, or {@link BROWSER_NEW_TAB} when the neighbour is a
 * New Tab), or null when the shown page stays. A tab with a page goes to the tabs closed lately (see the header).
 *
 * THE LAST TAB (the browser audit's fix 2, 16 Nov 2026: everything he opens can be seen and closed): its list goes, and
 * the browser is no longer one he has had up, and the answer is {@link BROWSER_EMPTIED}: the caller empties the browser
 * (lib/browserClose `emptyProjectBrowser`), so no hidden page stays behind.
 */
export function closeBrowserTab(view: string, id: string, current: string): string | null {
  const held = lists.get(view);
  if (held === undefined) return null;
  const at = held.tabs.findIndex((t) => t.id === id);
  if (at < 0) return null;
  const brought = withShownAt(held, current);
  keepClosed(view, brought[at], at);
  if (held.tabs.length === 1) {
    lists.delete(view);
    seen.delete(view);
    wake();
    return BROWSER_EMPTIED;
  }
  const tabs = brought.filter((t) => t.id !== id);
  if (held.shown !== id) {
    lists.set(view, { ...held, tabs, shown: held.shown });
    wake();
    return null;
  }
  const next = tabs[Math.min(at, tabs.length - 1)];
  lists.set(view, { ...held, tabs: shownNow(tabs, next.id), shown: next.id });
  wake();
  return pageOf(next);
}

/** Keep a closed tab at the head of its browser's tabs closed lately; a New Tab with no page is not kept. */
function keepClosed(view: string, tab: BrowserTab, at: number): void {
  if (isNewBrowserTab(tab)) return;
  closedSerial += 1;
  const entry: ClosedBrowserTab = tab.title === undefined
    ? { key: `closed-${closedSerial}`, address: tab.address, at }
    : { key: `closed-${closedSerial}`, address: tab.address, title: tab.title, at };
  closedLately.set(view, [entry, ...(closedLately.get(view) ?? NO_CLOSED)].slice(0, CLOSED_TABS_MAX));
}

/** A browser's tabs closed lately, newest first (see the header). */
export function closedBrowserTabs(view: string): readonly ClosedBrowserTab[] {
  return closedLately.get(view) ?? NO_CLOSED;
}

/**
 * HE CHOSE A TAB CLOSED LATELY (the row's tab list): it opens again in the place it stood, or at the end when the row is
 * shorter now, with its title, and is shown; the shown tab keeps the page it is on now (`current`). It leaves the tabs
 * closed lately. Answers the address to load, or null when there is no such closed tab or no list to open it in.
 */
export function reopenBrowserTab(view: string, key: string, current: string): string | null {
  const held = lists.get(view);
  const shut = closedLately.get(view) ?? NO_CLOSED;
  const entry = shut.find((c) => c.key === key);
  if (held === undefined || entry === undefined) return null;
  closedLately.set(view, shut.filter((c) => c !== entry));
  const tab: BrowserTab = entry.title === undefined
    ? { id: nextId(), address: entry.address }
    : { id: nextId(), address: entry.address, title: entry.title };
  const tabs = withShownAt(held, current);
  tabs.splice(Math.min(Math.max(entry.at, 0), tabs.length), 0, tab);
  lists.set(view, { ...held, tabs: shownNow(tabs, tab.id), shown: tab.id, rowed: true });
  wake();
  return tab.address;
}

/**
 * HE MOVED A TAB along the row (his drag): `id` now stands at index `to` of the row, the others keeping their order.
 * Answers whether anything moved.
 */
export function moveBrowserTab(view: string, id: string, to: number): boolean {
  const held = lists.get(view);
  if (held === undefined) return false;
  const from = held.tabs.findIndex((t) => t.id === id);
  if (from < 0) return false;
  const at = Math.min(Math.max(Math.round(to), 0), held.tabs.length - 1);
  if (at === from) return false;
  const tabs = [...held.tabs];
  const [tab] = tabs.splice(from, 1);
  tabs.splice(at, 0, tab);
  lists.set(view, { ...held, tabs });
  wake();
  return true;
}

/**
 * THE BROWSER TOLD THE PAGE'S TITLE (the store's `setWebPage`, from the native half's `webtab://title`): it is the SHOWN
 * tab's, which keeps it until the next title comes, so a tab not shown keeps its last one (see the header). `current` is
 * the record's address as the title came. A New Tab shown while the record holds no page takes no title (any that comes
 * is the hidden view's old page's); one he has loaded a page in takes that page as its own, with its title. An empty
 * title takes the tab's title away, so it is named by its address.
 *
 * THE TITLE COMES WITH ITS PAGE (the SIMUX lead's follow up of slice 4, 21 Nov 2026, item 2): the tab takes `current`, the
 * page the title belongs to, with it. It kept its first address while taking each later page's title, so tab A browsed
 * on to D held A under D's title, and A typed again in it then gave the record and the page history D's name for A
 * (the store's `setBrowserAddress` takes the shown tab's title when the record moves to that tab's address).
 */
export function noteBrowserTabTitle(view: string, title: string, current: string): void {
  const held = lists.get(view);
  if (held === undefined) return;
  const shown = held.tabs.find((t) => t.id === held.shown);
  if (shown === undefined) return;
  const page = current.trim();
  if (isNewBrowserTab(shown) && page === '') return;
  const words = title.trim();
  const address = page !== '' ? page : shown.address;
  if (address === shown.address && (words === '' ? shown.title === undefined : shown.title === words)) return;
  /* IN A PAGE'S OWN WINDOW the list is main's (lib/browserTabsRelay): a title that would change the shown tab is handed to
   * main, which notes it and sends the list back, and this copy is left as it is. */
  if (titleRelay !== null) {
    titleRelay(view, title, current);
    return;
  }
  const { title: _old, ...rest } = shown;
  const next: BrowserTab = words === '' ? { ...rest, address } : { ...rest, address, title: words };
  lists.set(view, { ...held, tabs: held.tabs.map((t) => (t.id === shown.id ? next : t)) });
  wake();
}

/**
 * THE NATIVE HALF LET THESE TABS' VIEWS GO (`webtab://slept`, slice 4): `ids` of `view`'s tabs are marked asleep, so the row
 * draws them a little quieter. The shown tab is never marked (a view being shown is never the one let go), an id that is
 * not a tab of this browser is ignored, and a tab already asleep changes nothing. Called on main only: a page's own window
 * takes the mark from main's list (lib/browserTabsRelay).
 */
export function markBrowserTabsSleeping(view: string, ids: readonly string[]): void {
  const held = lists.get(view);
  if (held === undefined) return;
  let changed = false;
  const tabs = held.tabs.map((tab) => {
    if (tab.id === held.shown || tab.sleeping === true || !ids.includes(tab.id)) return tab;
    changed = true;
    return { ...tab, sleeping: true };
  });
  if (!changed) return;
  lists.set(view, { ...held, tabs });
  wake();
}

/**
 * A PAGE EVENT OF A TAB THAT IS NOT THE SHOWN ONE (slice 4): with a view for each tab, a hidden tab's page can still move
 * (a redirect that lands late, a title that arrives after he left it). The record belongs to the shown tab alone, so such
 * an event comes here instead and changes only that tab: its address when the event names a web address, and its title
 * (an empty one takes the title away). A tab that is not this browser's, and an event that changes nothing, are ignored.
 */
export function noteBrowserTabPage(view: string, id: string, page: { url?: string; title?: string }): void {
  const held = lists.get(view);
  if (held === undefined) return;
  const tab = held.tabs.find((t) => t.id === id);
  if (tab === undefined || tab.id === held.shown) return;
  const url = page.url !== undefined && /^https?:\/\//i.test(page.url.trim()) ? page.url.trim() : undefined;
  const words = page.title === undefined ? undefined : page.title.trim();
  const sameAddress = url === undefined || url === tab.address;
  const sameTitle = words === undefined || (words === '' ? tab.title === undefined : tab.title === words);
  if (sameAddress && sameTitle) return;
  const { title: _old, ...rest } = tab;
  const keptTitle = words === undefined ? tab.title : words === '' ? undefined : words;
  const next: BrowserTab = { ...rest, address: url ?? tab.address, ...(keptTitle === undefined ? {} : { title: keptTitle }) };
  lists.set(view, { ...held, tabs: held.tabs.map((t) => (t.id === id ? next : t)) });
  wake();
}

/** Where a page's own window sends a title instead of noting it (lib/browserTabsRelay), or null on a stage. */
let titleRelay: ((view: string, title: string, current: string) => void) | null = null;

/** Hand titles on to `send` (a page's own window), or take them here again with null. */
export function setBrowserTitleRelay(send: ((view: string, title: string, current: string) => void) | null): void {
  titleRelay = send;
}

/**
 * MAIN'S LIST, TAKEN WHOLE BY A PAGE'S OWN WINDOW (lib/browserTabsRelay): this window's copy of `view`'s tabs and tabs
 * closed lately are replaced by what main sent, and the readers are woken. A null list removes the browser's list, and no
 * closed tabs removes its closed list. Never called on a stage, where the lists are the browser's own.
 */
export function relayBrowserTabs(view: string, list: BrowserTabs | null, closed: readonly ClosedBrowserTab[]): void {
  if (list === null) lists.delete(view);
  else lists.set(view, list);
  if (closed.length === 0) closedLately.delete(view);
  else closedLately.set(view, closed);
  wake();
}

/** The tabs most recent first, for the row's tab list: by when each was last shown in this window, and a tab not shown
 *  since the start after those, in the row's order. Pure. */
export function browserTabsByRecency(tabs: readonly BrowserTab[]): BrowserTab[] {
  return tabs
    .map((tab, index) => ({ tab, index }))
    .sort((a, b) => (b.tab.shownAt ?? -1) - (a.tab.shownAt ?? -1) || a.index - b.index)
    .map(({ tab }) => tab);
}

/** FORGET A BROWSER'S TABS (lib/browserClose, as its page is emptied; the store, as its project goes): no list, no tabs
 *  closed lately, and not one he has had up. */
export function forgetBrowserTabs(view: string): void {
  const had = lists.delete(view);
  const hadClosed = closedLately.delete(view);
  seen.delete(view);
  if (had || hadClosed) wake();
}

/** THE TAB `owner` OPENED AS ITS OWN, while it is still one of this browser's tabs, or null (never opened, or closed). */
export function ownedBrowserTab(view: string, owner: string): BrowserTab | null {
  return lists.get(view)?.tabs.find((t) => t.owner === owner) ?? null;
}

/** The page a tab is on now: the shown tab's is the record's address (`current`), another's the last it had. */
export function browserTabPage(view: string, tab: BrowserTab, current: string): string {
  return lists.get(view)?.shown === tab.id && current !== '' ? current : tab.address;
}

/**
 * THE SHOWN PAGE IS `owner`'S OWN TAB (lib/laneStageDoor `openLinkOnStage`, for a note that hands him a website): the tab
 * shown now becomes the owner's, and no other tab stays its. A browser with no list yet starts one from the page it shows
 * (`current`), a list of one tab. A New Tab the note's page was loaded in takes that page as its own.
 */
export function ownShownBrowserTab(view: string, current: string, owner: string): void {
  const held = lists.get(view);
  if (held === undefined) {
    if (current === '') return;
    const id = nextId();
    lists.set(view, { tabs: [{ id, address: current, owner, shownAt: tick() }], shown: id });
  } else {
    lists.set(view, {
      ...held,
      tabs: held.tabs.map((tab) => {
        if (tab.id === held.shown) return isNewBrowserTab(tab) && current !== '' ? { ...tab, address: current, owner } : { ...tab, owner };
        if (tab.owner !== owner) return tab;
        const { owner: _gone, ...rest } = tab;
        return rest;
      }),
      shown: held.shown,
    });
  }
  wake();
}

function subscribe(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** Hear every change to any browser's tabs (lib/persist schedules a save on it). Returns what stops it. */
export function subscribeBrowserTabs(cb: () => void): () => void {
  return subscribe(cb);
}

/** Every browser's tabs, by view name, as they stand (lib/persist writes them, lib/browserTabsSaved). */
export function allBrowserTabs(): ReadonlyMap<string, BrowserTabs> {
  return lists;
}

/**
 * THE TABS COME BACK AFTER A RESTART (the browser audit's fix 1, 16 Nov 2026: the tab lists persist, lib/browserTabsSaved).
 * Each list as estate.json kept it, in order, with the shown one and each tab's owner and title; every tab is given a new
 * id, as a tab opened now is, and the shown one is the most recent. Replaces whatever this window held, and no tab closed
 * lately is carried over. A browser's page is not loaded here: the record's address is already its shown tab's page, and
 * the view is made only when he opens the browser.
 */
export function restoreBrowserTabs(
  saved: Readonly<Record<string, {
    tabs: readonly { address: string; owner?: string; title?: string }[];
    shown: number;
    rowed?: boolean;
  }>>,
): void {
  lists.clear();
  closedLately.clear();
  for (const [view, list] of Object.entries(saved)) {
    if (list.tabs.length === 0) continue;
    const tabs: BrowserTab[] = list.tabs.map((tab) => ({
      id: nextId(),
      address: tab.address,
      ...(tab.owner === undefined ? {} : { owner: tab.owner }),
      ...(tab.title === undefined || tab.title === '' ? {} : { title: tab.title }),
    }));
    const shown = tabs[Math.min(Math.max(list.shown, 0), tabs.length - 1)];
    lists.set(view, {
      tabs: shownNow(tabs, shown.id),
      shown: shown.id,
      ...(list.rowed === true || tabs.length >= 2 ? { rowed: true } : {}),
    });
  }
  wake();
}

/** React reader: a browser's tabs, redrawn when they change. */
export function useBrowserTabs(view: string): BrowserTabs | null {
  return useSyncExternalStore(subscribe, () => lists.get(view) ?? null, () => lists.get(view) ?? null);
}

/** React reader: a browser's tabs closed lately, newest first, redrawn when they change. */
export function useClosedBrowserTabs(view: string): readonly ClosedBrowserTab[] {
  return useSyncExternalStore(subscribe, () => closedLately.get(view) ?? NO_CLOSED, () => closedLately.get(view) ?? NO_CLOSED);
}

/** A tab's name in the row: the page's own title when the browser told it (`BrowserTab.title`), else the page's last
 *  part in words ("Web_accessibility" reads "Web accessibility"), else its site. Whole here: a long one fades at the
 *  tab's edge where the tabs must share the row (the lead's call 6), and the whole name is in the tab's hover card
 *  (components/lanestage/browser/TabRow). */
export function browserTabName(address: string, title = ''): string {
  if (title.trim() !== '') return title.trim();
  try {
    const url = new URL(address);
    const last = url.pathname.split('/').filter(Boolean).pop() ?? '';
    let words = '';
    try {
      words = decodeURIComponent(last);
    } catch {
      words = last;
    }
    words = words.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_+-]+/g, ' ').trim();
    return words !== '' ? words : url.hostname.replace(/^www\./, '');
  } catch {
    return address;
  }
}

export function resetBrowserTabsForTest(): void {
  titleRelay = null;
  lists.clear();
  closedLately.clear();
  seen.clear();
  serial = 0;
  closedSerial = 0;
  clock = 0;
  wake();
}
