/* THE BROWSER'S TWO PURE READINGS (browser build 1, step A4, 14 Oct 2026).
 *
 * `pageWords` decides how the page bar's address field names a page at rest, as the stage's sheet draws it ("Pages by
 * name"): the site's name in the stronger weight, a quiet slash, the page's title, and the host beside in the quietest
 * ink. The engine gives only a title and an address, so the site's name is found by comparing the title's parts with the
 * host. `readTyped` decides what he typed is an address or words. Both are pure and total, and tests/browserWords holds
 * them as tables.
 */

import { isWebUrl } from './openTarget';
import { BROWSER_SEARCH_NAME, browserSearchAddress } from './browserSearch';
import type { VisitedPage } from './browserVisited';
import { withThe } from './theWord';
import { CHROME_MIRROR_WORDS, type ChromeHistoryPage } from './chromeMirror';
import { CHROME_NAME, type OutsideOpen } from './outsideBrowser';

/** How a page is named in the address field. */
export type PageWords =
  /** No address: the field reads its placeholder. */
  | { kind: 'empty' }
  /** A title is known: the site's name when it was found (else null), the title, and the host beside. */
  | { kind: 'named'; site: string | null; title: string; host: string; secure: boolean }
  /** No title yet: the host in the stronger weight and the path after it, quiet. */
  | { kind: 'host'; host: string; path: string; secure: boolean };

/** What the field says where there is no address. */
export const BROWSER_ADDRESS_PLACEHOLDER = 'Search, or type an address';

/** The separators a title joins the site to the page with, spaced as the title spaces them. The long dashes too. */
const SEPARATORS = [' - ', ' | ', ' · ', ' : ', ' – ', ' — '];

/** Only letters and digits, in lower case: how a title's part is compared with a host's first label. */
function plain(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/** Does this part of a title name this host? Either holds the other, but the shorter must be two letters or more. */
function partNamesHost(part: string, label: string): boolean {
  const a = plain(part);
  if (a.length < 2 || label.length < 2) return false;
  return a.includes(label) || label.includes(a);
}

/** Split a title at its last separator; null when there is none. */
function splitTitle(title: string): [string, string] | null {
  let at = -1;
  let width = 0;
  for (const sep of SEPARATORS) {
    const i = title.lastIndexOf(sep);
    if (i > at) { at = i; width = sep.length; }
  }
  if (at < 0) return null;
  return [title.slice(0, at).trim(), title.slice(at + width).trim()];
}

/** The words an address and a title make. */
export function pageWords(address: string, title: string): PageWords {
  const trimmed = address.trim();
  if (trimmed === '' || !isWebUrl(trimmed)) return { kind: 'empty' };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { kind: 'empty' };
  }
  const host = url.hostname.replace(/^www\./i, '');
  const secure = url.protocol === 'https:';
  const named = title.replace(/\s+/g, ' ').trim();
  if (named === '') {
    const path = `${url.pathname === '/' ? '' : url.pathname}${url.search}`;
    return { kind: 'host', host, path, secure };
  }
  const label = plain(host.split('.')[0] ?? '');
  const parts = splitTitle(named);
  if (parts !== null) {
    const [first, last] = parts;
    /* The site's name usually ends a title ("Page - Site") but may lead it ("GitHub - org/repo"): the last part first. */
    if (last !== '' && partNamesHost(last, label)) return { kind: 'named', site: last, title: first, host, secure };
    if (first !== '' && partNamesHost(first, label)) return { kind: 'named', site: first, title: last, host, secure };
  }
  return { kind: 'named', site: null, title: named, host, secure };
}

/** What he typed, read. */
export type TypedTarget =
  | { kind: 'none' }
  | { kind: 'address'; url: string }
  | { kind: 'words'; url: string };

/** A host that is this computer or a numbered one: it gets http, as every browser gives it. */
const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\d+\.\d+\.\d+\.\d+|\[[0-9a-f:]+\])(:\d+)?([/?#]|$)/i;

/**
 * READ WHAT HE TYPED. An address is text with a web scheme, or with no space that holds a dot between two names in its
 * host part, or `localhost` with or without a port (and a numbered address); https:// goes in front when there is no
 * scheme, and http:// for a local host, which no one serves with a certificate. Anything else is words, and words go to
 * the search engine. A scheme that is not http or https never becomes an address: it is words too, so nothing but a web
 * page is ever loaded by what he types.
 */
export function readTyped(typed: string): TypedTarget {
  const text = typed.trim();
  if (text === '') return { kind: 'none' };
  const words: TypedTarget = { kind: 'words', url: browserSearchAddress(text) };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    return isWebUrl(text) && !/\s/.test(text) ? { kind: 'address', url: text } : words;
  }
  if (/\s/.test(text)) return words;
  const local = LOCAL.test(text);
  if (!local && !/^[^\s/?#]+\.[^\s/?#]+/.test(text)) return words;
  const url = `${local ? 'http' : 'https'}://${text}`;
  return isWebUrl(url) ? { kind: 'address', url } : words;
}

/** The sentence under the page bar when an address the web link rule sends out of SIMUX (YouTube) went to Chrome. */
export const BROWSER_CHROME_NOTE = 'This site is set to open in Chrome, so it opened there.';

/** THE ONE PLAIN LINE WHEN CHROME REFUSED A PAGE (the browser audit's fix 5, 16 Nov 2026): it opened in the Mac's own
 *  browser instead, named (lib/outsideBrowser `openOutside`). */
export function browserChromeFellBack(went: string): string {
  return `Chrome could not open that page, so it opened in ${went}.`;
}

/** THE LINE UNDER THE PAGE BAR for an address the web link rule sends out of SIMUX, naming the browser it really went to
 *  (the browser audit's fix 5): Chrome where Chrome took it, else the Mac's own browser by its name. */
export function browserOutsideNote(opened: OutsideOpen): string {
  if (opened.fellBack) return browserChromeFellBack(opened.went);
  if (opened.went === CHROME_NAME) return BROWSER_CHROME_NOTE;
  return `This site is set to open outside SIMUX, so it opened in ${opened.went}.`;
}

/* THE WORDS OF THE ROWS ABOVE THE PAGE (browser build 1, step A5, 14 Oct 2026), pure like the readings above. The sentences
 * are the sheets' own (tiles/key/browser-project-b-change-ink.html and browser-project-b-general-ink.html): a link from
 * another project, and a link from outside SIMUX. The brief's sentence for General ended "with its own sign ins"; the
 * sheet draws "opened in your General browser.", and where the two differ the sheet's words win. */

/** What General is called wherever a person reads it. */
export const BROWSER_GENERAL_NAME = 'General';

/** The sentence of the link line. `from` is the name of the project the link came from, or null for a link from
 *  outside SIMUX (which opens in General's browser). */
export function linkLineSentence(from: string | null): string {
  return from === null
    ? `This link came from outside SIMUX, so it opened in your ${BROWSER_GENERAL_NAME} browser.`
    : `This link came from ${from}, so it opened in ${withThe(from)} browser, with its own sign ins.`;
}

/** The link line's one key: the lane's own browser, named by the lane's project, or General's for a lane in none. A
 *  name that ends in s takes only the apostrophe. */
export function ownBrowserKeyWords(ownProjectName: string | null): string {
  if (ownProjectName === null) return `Use the ${BROWSER_GENERAL_NAME} browser`;
  return /s$/i.test(ownProjectName) ? `Use ${ownProjectName}’ browser` : `Use ${ownProjectName}’s browser`;
}

/** The shared store line's words, one for each reason (A1): they are WebPane's own, held there too, and
 *  tests/browserWords checks the two agree. */
export const BROWSER_SHARED_STORE_WORDS = {
  oldMac: 'This Mac is older than macOS 14, so every project shares one set of sign ins here.',
  switch: 'Every project shares one set of sign ins for now.',
} as const;

/** The own sign ins line (the browser in its own window, 21 Nov 2026): said in the shared line's slot on a Mac where a
 *  project's tab got a store of its own. It names no account and no site's user. Not held in WebPane, which only knows the
 *  shared store. */
export const BROWSER_OWN_STORE_WORDS = 'This project keeps its own sign ins.';

/** The close mark of the shared store line (and of the own sign ins line, which keeps the same key). */
export const BROWSER_SHARED_HIDE = 'Hide this line';

/* THE SUGGESTIONS UNDER THE ADDRESS (browser build 1, step B1, 16 Oct 2026), pure like the readings above. While he types,
 * the first row says what Enter will do with the text by `readTyped`'s own rule, and up to three of this browser's pages
 * (lib/browserVisited) follow, each holding every typed word. Nothing is asked of a search engine: see the head of
 * lib/browserVisited.
 *
 * CHROME'S PAGES AFTER HIS OWN (the Chrome mirror, 25 Oct 2026; the SIMUX lead's ruling, option (a): every browser).
 * Every browser also hands in his Chrome history (lib/chromeMirror, one read shared by every browser, read on his Mac and
 * never asked for as he types): its pages follow that browser's session pages, by the same match and inside the same
 * three rows, ONE ROW PER ADDRESS, so a page he already has in this browser is listed once, as its own. Each is tagged
 * with the mirror's own name, "From Chrome", as its group in the saved places list is headed. */

/** The most rows the band holds. */
export const BROWSER_SUGGESTION_MAX = 4;

/** What the first row says: the engine's name for words, "Go to this address" for an address. */
export const BROWSER_GO_WORDS = 'Go to this address';
export const browserSearchWords = (): string => `Search ${BROWSER_SEARCH_NAME}`;

/** The tag of a page row: "<Project>'s history", a name that ends in s taking only the apostrophe. */
export function historyTag(projectName: string): string {
  return /s$/i.test(projectName) ? `${projectName}’ history` : `${projectName}’s history`;
}

/** One row of the band. `address` is what taking the row sends to the browser's door. */
export type SuggestionRow =
  | { kind: 'go'; via: 'search' | 'address'; text: string; tag: string; address: string }
  | { kind: 'page'; text: string; host: string; tag: string; address: string };

/** The rows for what he typed, the first always what Enter does. None when nothing is typed. `chrome` is his Chrome
 *  history, newest first, which every browser hands in (see above). */
export function suggestionRows(
  typed: string,
  visited: readonly VisitedPage[],
  projectName: string,
  chrome: readonly ChromeHistoryPage[] = [],
): SuggestionRow[] {
  const text = typed.trim();
  const read = readTyped(text);
  if (read.kind === 'none') return [];
  const rows: SuggestionRow[] = [{
    kind: 'go', via: read.kind === 'address' ? 'address' : 'search', text, address: text,
    tag: read.kind === 'address' ? BROWSER_GO_WORDS : browserSearchWords(),
  }];
  const needles = text.toLowerCase().split(/\s+/).filter((w) => w !== '');
  const listed = new Set<string>();
  const add = (page: { address: string; title: string }, tag: string): void => {
    if (listed.has(page.address)) return;
    const hay = `${page.title} ${page.address}`.toLowerCase();
    if (!needles.every((w) => hay.includes(w))) return;
    listed.add(page.address);
    const words = pageWords(page.address, page.title);
    const host = words.kind === 'empty' ? page.address : words.host;
    rows.push({ kind: 'page', text: page.title !== '' ? page.title : page.address, host, tag, address: page.address });
  };
  const own = historyTag(projectName);
  for (const page of visited) {
    if (rows.length >= BROWSER_SUGGESTION_MAX) break;
    add(page, own);
  }
  for (const page of chrome) {
    if (rows.length >= BROWSER_SUGGESTION_MAX) break;
    add(page, CHROME_MIRROR_WORDS.group);
  }
  return rows;
}
