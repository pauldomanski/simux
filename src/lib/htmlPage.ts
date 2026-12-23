


import { displayImageSrc } from './images';
import type { ReadableLocation } from '../types/estate';
import type { MediaItem } from './media';
import { extensionOf } from './openTarget';

let parserConstructionCount = 0;

/** Construct one parser and expose its count only to measurement tests. */
function htmlParser(): DOMParser {
  if (import.meta.env.MODE === 'test') parserConstructionCount += 1;
  return new DOMParser();
}

export function resetParserConstructionsForTest(): void {
  parserConstructionCount = 0;
}

export function parserConstructionsForTest(): number {
  return parserConstructionCount;
}

/** Is this path an HTML document by name? */
export function isHtmlPath(path: string): boolean {
  const ext = extensionOf(path);
  return ext === 'html' || ext === 'htm';
}

/**
 * THE FILE BEHIND A URL, or null when the url is really the web.
 *
 * `isWebUrl` answers "may this leave for the browser" and is narrow on
 * purpose. This is the other half of the same question: of the things that are
 * NOT the web, which ones name an HTML file DMUX can open in a pane. Three
 * shapes reach it, and all three come out of seats in this estate:
 *
 *   file:///Users/operator/day32.html   a page block written with a scheme
 *   /Users/operator/day32.html          a page block written as a bare path
 *   ~/outputs/day32.html            the same, spelled against a home
 *
 * A `file:` url with a HOST in it (`file://box/share/x.html`) is somebody
 * else's machine and is refused: DMUX has one story about which filesystem a
 * path is on and it is told by the caller, never guessed from a url.
 */
export function localPagePath(url: string): string | null {
  const path = localFilePath(url);
  return path !== null && isHtmlPath(path) ? path : null;
}

/**
 * THE SAME QUESTION WITHOUT THE FILE TYPE: which strings name a file on a disk
 * this window can be told about, whatever kind of file it is.
 *
 * `routeChatLink` needs this one. A `file:` link in a seat's prose has to lose
 * its scheme before anything asks the disk for it, or the reader looks for a
 * file literally named `file:///Users/...` and reports it missing, which is a
 * refusal about a file that is there. That is true of a markdown link exactly
 * as much as of a page, so the unwrapping is general and only the ROUTING
 * above is narrow.
 */
export function localFilePath(url: string): string | null {
  const target = url.trim();
  if (!target) return null;
  if (/^file:\/\//i.test(target)) {
    let parsed: URL;
    try {
      parsed = new URL(target);
    } catch {
      return null;
    }
    if (parsed.host && parsed.host !== 'localhost') return null;
    const path = decodeURIComponent(parsed.pathname);
    return path || null;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return null;
  if (!target.startsWith('/') && !target.startsWith('~')) return null;
  return target;
}

/**
 * THE DOCUMENT'S OWN NAME, and null when it has not given one.
 *
 * Cowork's bar reads "2026 08 26 daylist day32 v09", which is the page's
 * `<title>` and not its file name, and that is the right answer: these files
 * are named by a generator and titled by their author. The doc pane has always
 * read it (`parseHtml` hands it back); this is the same reading for the chat's
 * split, which holds bytes rather than a parse.
 *
 * The FILE NAME is the fallback and the raw path never is: a bar reading
 * `/Users/operator/Documents/AcmeClientA/outputs/...` is a path where a name
 * belongs.
 */
export function pageTitle(source: string): string | null {
  try {
    const title = htmlParser().parseFromString(source, 'text/html').title.trim();
    return title || null;
  } catch {
    return null;
  }
}

/** The directory a document's relative references sit beside. */
export function pageDir(path: string): string {
  const cut = path.lastIndexOf('/');
  return cut <= 0 ? '' : path.slice(0, cut);
}

/**
 * HOW A REFERENCE BESIDE THE FILE BECOMES SOMETHING THE FRAME CAN FETCH, and
 * null when there is no such route.
 *
 * There is a route only for a file on THIS Mac, read through Tauri's asset
 * protocol, whose scope is `$HOME`, `$TEMP` and the app's own data folder
 * (tauri.conf.json). A document on a lane host has none: its stylesheet lives
 * on another machine's disk and no scheme in this window reaches it. A window
 * with no Tauri bridge under it has none either. Both of those answer null,
 * and the bar then says how many files did not come.
 */
export function pageAssetResolver(
  location: ReadableLocation | undefined,
): ((href: string) => string | null) | null {
  if (!location || location.kind === 'remote') return null;
  const dir = pageDir(location.path);
  if (!dir.startsWith('/')) return null;
  return (href: string): string | null => {
    const absolute = href.startsWith('/') ? href : `${dir}/${href.replace(/^\.\//, '')}`;
    const url = displayImageSrc(absolute);
    /* `displayImageSrc` hands a path straight back when there is no bridge to
     * convert it, and a bare path in a `src` resolves against the frame's own
     * opaque origin and reaches nothing. Same string means no route. */
    return url === absolute ? null : url;
  };
}

/** Where a document names something it wants loaded. `href` is here for
 *  `<link>` alone: an `<a href>` is navigation, and a link a reader cannot
 *  follow is not a file that failed to load.
 *
 *  A `<script src>` IS NOT IN THIS LIST, and the reason is measured rather
 *  than assumed: no script in this frame runs at all (see `scriptCount`), so
 *  pointing one at the asset protocol would fetch bytes nothing executes and
 *  then report the page as having got everything it asked for. Scripts are
 *  counted on their own line instead, whether they carry a src or their code. */
const REFERENCE: ReadonlyArray<{ selector: string; attribute: string }> = [
  { selector: 'link[href]', attribute: 'href' },
  { selector: 'img[src]', attribute: 'src' },
  { selector: 'source[src]', attribute: 'src' },
  { selector: 'track[src]', attribute: 'src' },
  { selector: 'video[src]', attribute: 'src' },
  { selector: 'audio[src]', attribute: 'src' },
  { selector: 'embed[src]', attribute: 'src' },
  { selector: 'iframe[src]', attribute: 'src' },
  { selector: 'video[poster]', attribute: 'poster' },
  { selector: 'object[data]', attribute: 'data' },
];

type Reach = 'ignore' | 'beside' | 'web';

/** What kind of reference this is, before anything tries to reach it. */
function reachOf(value: string): Reach {
  const href = value.trim();
  if (!href || href.startsWith('#')) return 'ignore';
  if (href.startsWith('//')) return 'web';
  if (/^https?:/i.test(href)) return 'web';
  /* data:, blob: and about: are already in the document or already refused by
   * the window's own policy, and neither is a file beside this page. Any other
   * scheme is somebody's mail client or terminal, not an asset. */
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return 'ignore';
  return 'beside';
}

export interface PreparedPage {
  /** What the frame navigates to. */
  doc: string;
  /** References the frame cannot reach: files beside a document DMUX has no
   *  route to, and anything the page pulls off the web, which this window's
   *  content policy does not fetch. */
  unreachable: number;
  /** The one short sentence the bar carries, or null when the page got
   *  everything it asked for. */
  note: string | null;
  /** How many scripts this page carries that will not run. Zero for the
   *  documents this estate's seats actually write, which carry their design in
   *  an inline `<style>` and no code at all, and the bar then says nothing. */
  scripts: number;
  /** The films and sounds beside the page that the frame was pointed at, in
   *  page order. The page's own controls cannot play them (see
   *  {@link PageMedia}), so the bar offers to. Empty for nearly every page. */
  media: PageMedia[];
}

/**
 * A FILM OR A SOUND BESIDE THE PAGE, which only DMUX's own viewer can play.
 *
 * Hub round 1050 (1 Oct): a film inside an HTML document showed black, and its
 * Play button did nothing. WebKit builds its media controls with script, and in
 * a frame sandboxed without `allow-scripts` it drops every event those controls
 * listen for (JSEventListener::handleEvent asks canExecuteScripts with no world,
 * and a script-sandboxed document answers no), so the button draws and no press
 * reaches it. The frame stays sealed: "NO `allow-scripts`, EVER". Instead the
 * bar carries a door that opens these in the media lightbox, where the controls
 * are DMUX's own. Only files the frame was actually given count: a film off the
 * web is refused by the window's policy and is already on the bar's note.
 */
export interface PageMedia {
  /** The address the frame was given; the viewer plays the same one. */
  src: string;
  /** The file's own name, as the page wrote it. */
  name: string;
  kind: 'video' | 'audio';
  /** The still the page names for a film, when it names one beside it. */
  poster?: string;
}

/**
 * A SCRIPT THAT WOULD RUN IF ANYTHING COULD RUN, counted.
 *
 * `type` decides it. A `<script type="application/json">` is DATA that a page
 * reads back out of its own DOM, and an estate report full of chart data would
 * otherwise put a warning on the bar about code it does not have.
 */
function scriptCount(doc: Document): number {
  let count = 0;
  for (const element of Array.from(doc.querySelectorAll('script'))) {
    const type = (element.getAttribute('type') ?? '').trim().toLowerCase();
    const runnable = type === ''
      || type === 'module'
      || type.includes('javascript')
      || type.includes('ecmascript');
    if (!runnable) continue;
    if (!element.hasAttribute('src') && !element.textContent?.trim()) continue;
    count += 1;
  }
  return count;
}

/**
 * WHAT THE BAR SAYS ABOUT A PAGE THAT BROUGHT CODE, and nothing when it
 * brought none.
 *
 * Round two measured the old RUN SCRIPTS door and found it could not keep its
 * promise: this app's content policy is `script-src 'self'`, and a document in
 * a `srcdoc` frame inherits the embedding page's policy whole, so an inline
 * script was blocked by the policy after the sandbox let it through. Three
 * frame sources were walked in Chromium under the app's exact policy: `srcdoc`
 * loaded and its script was refused, a `data:` frame and a `blob:` frame were
 * refused before they loaded at all, and only a document SERVED from somewhere
 * with a policy of its own ran. So the door came off, and the page says
 * plainly that its code did not run rather than a control promising it will.
 *
 * THE DOOR THAT DOES WORK IS ALREADY ON THIS BAR: a right click offers Open in
 * a browser tab, and the project browser is a real browser with a real page.
 */
export const SCRIPTS_SEALED = 'Scripts do not run here';

/** The doctype the file opened with, so a rewritten document keeps it. */
function doctypeOf(source: string): string {
  const match = /^\s*<!doctype[^>]*>/i.exec(source);
  return match ? `${match[0].trim()}\n` : '';
}

/**
 * THE DOCUMENT A FRAME SHOULD NAVIGATE TO, and what to say about it.
 *
 * THE BYTES ARE THE FILE'S OWN WHENEVER NOTHING NEEDED RESOLVING. That is the
 * ordinary case for the pages this estate writes, which carry their design in
 * an inline `<style>`, and it is stated as a rule rather than left to fall out:
 * a document with nothing beside it is handed to the frame exactly as it was
 * read, so the reader shows what the file says and COPY, the reload and the
 * frame are all looking at one string.
 *
 * A REWRITE HAPPENS ONLY TO REACH A FILE BESIDE THE PAGE. Tauri's asset
 * protocol percent-encodes the WHOLE path into one url segment, so a `<base>`
 * cannot serve this: a relative `marks/rule.png` under such a base resolves to
 * a sibling of the app rather than a sibling of the document. Each reference is
 * therefore pointed at its own asset url, and nothing else in the markup is
 * touched. The operator's copy of the document is still the file: see the two
 * COPY controls, which read the source and never this.
 *
 * ONE MORE REWRITE, AND ONLY WHERE LINKS ARE ROUTED (browser tabs, 2026-09-26):
 * a link to a heading in the same page gets `target="_self"`, so it still
 * jumps inside the frame once `framedPage` sends every other link out.
 */
export function preparePage(
  source: string,
  resolve: ((href: string) => string | null) | null,
): PreparedPage {
  let doc: Document;
  try {
    doc = htmlParser().parseFromString(source, 'text/html');
  } catch {
    /* A parse this window cannot do is not a page this window can measure.
     * The bytes go to the frame unread and the bar claims nothing. */
    return { doc: source, unreachable: 0, note: null, scripts: 0, media: [] };
  }
  let unreachable = 0;
  let rewrote = false;
  /* Each reference pointed at a file beside the page, with the words the page
   * wrote, so the films among them can be named on the bar. */
  const reached = new Map<Element, Map<string, { url: string; written: string }>>();
  for (const { selector, attribute } of REFERENCE) {
    for (const element of Array.from(doc.querySelectorAll(selector))) {
      const value = element.getAttribute(attribute) ?? '';
      const reach = reachOf(value);
      if (reach === 'ignore') continue;
      if (reach === 'web') { unreachable += 1; continue; }
      const url = resolve?.(value.trim()) ?? null;
      if (url === null) { unreachable += 1; continue; }
      element.setAttribute(attribute, url);
      rewrote = true;
      const own = reached.get(element) ?? new Map<string, { url: string; written: string }>();
      own.set(attribute, { url, written: value.trim() });
      reached.set(element, own);
    }
  }
  /* A JUMP TO A HEADING STAYS IN THE PAGE. Where links leave the frame (see
   * `framedPage`), every link without a target of its own opens a new window,
   * and a table of contents pointing at `#findings` would ask for one too. So
   * each same page jump names its own frame, and only where links are routed:
   * a sealed frame keeps the file's own bytes. */
  if (linksRouted) {
    for (const element of Array.from(doc.querySelectorAll('a[href], area[href]'))) {
      if (!(element.getAttribute('href') ?? '').trim().startsWith('#')) continue;
      if (element.hasAttribute('target')) continue;
      element.setAttribute('target', '_self');
      rewrote = true;
    }
  }
  return {
    doc: rewrote ? `${doctypeOf(source)}${doc.documentElement.outerHTML}` : source,
    unreachable,
    note: assetNote(unreachable),
    scripts: scriptCount(doc),
    media: pageMedia(doc, reached),
  };
}

/** The films and sounds the frame was given, one per media element: its own
 *  `src`, else its first `<source>` that reached a file. */
function pageMedia(
  doc: Document,
  reached: ReadonlyMap<Element, ReadonlyMap<string, { url: string; written: string }>>,
): PageMedia[] {
  const found: PageMedia[] = [];
  for (const element of Array.from(doc.querySelectorAll('video, audio'))) {
    const kind = element.tagName === 'VIDEO' ? 'video' : 'audio';
    const own = reached.get(element)?.get('src');
    const fromSource = Array.from(element.querySelectorAll('source'))
      .map((child) => reached.get(child)?.get('src'))
      .find((hit) => hit !== undefined);
    const hit = own ?? fromSource;
    if (hit === undefined) continue;
    const poster = kind === 'video' ? reached.get(element)?.get('poster')?.url : undefined;
    found.push({
      src: hit.url,
      name: fileNameOf(hit.written),
      kind,
      ...(poster === undefined ? {} : { poster }),
    });
  }
  return found;
}

/** The last segment of what the page wrote, decoded where it can be. */
function fileNameOf(written: string): string {
  const bare = written.split(/[?#]/u)[0] ?? written;
  const last = bare.split('/').filter(Boolean).pop() ?? bare;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** The bar door's word: what pressing it plays, counted. Null with nothing to
 *  play, and then the bar draws no door. */
export function mediaDoorWord(media: readonly PageMedia[]): string | null {
  if (media.length === 0) return null;
  const films = media.filter((item) => item.kind === 'video').length;
  const one = media.length === 1;
  const noun = films === media.length
    ? (one ? 'FILM' : 'FILMS')
    : films === 0 ? (one ? 'SOUND' : 'SOUNDS') : 'CLIPS';
  return one ? `PLAY ${noun}` : `PLAY ${media.length} ${noun}`;
}

/** The lightbox's set for these, in page order, so its arrows walk them. */
export function pageMediaItems(media: readonly PageMedia[]): MediaItem[] {
  return media.map((item, at) => ({
    id: `page-media-${at}`,
    src: item.src,
    alt: item.name,
    kind: item.kind,
    ...(item.poster === undefined ? {} : { poster: item.poster }),
  }));
}



export function assetNote(unreachable: number): string | null {
  if (unreachable <= 0) return null;
  return unreachable === 1
    ? '1 linked file cannot load here'
    : `${unreachable} linked files cannot load here`;
}



export function fileUrlFor(path: string): string {
  return `file://${path.split('/').map(encodeURIComponent).join('/')}`;
}




let linksRouted = false;

/** Called by `lib/webLink` once the main window's link listener is up. */
export function setFrameLinks(on: boolean): void {
  linksRouted = on;
}

/** Are links in this window's HTML frames routed out? */
export function frameLinksRouted(): boolean {
  return linksRouted;
}

let liveDownloads = false;

/** The main window enables live downloads once it can report their outcome. */
export function setLivePageDownloads(on: boolean): void {
  liveDownloads = on;
}

export const LIVE_DOOR_SANDBOX = 'allow-scripts allow-downloads';
export const LIVE_ADDRESS_SANDBOX = 'allow-scripts allow-same-origin allow-downloads';

/** Only the main window has a native download handler. Only a page at its own address keeps its origin. */
export function liveFrameSandbox(ownAddress: boolean): string {
  if (liveDownloads) return ownAddress ? LIVE_ADDRESS_SANDBOX : LIVE_DOOR_SANDBOX;
  return ownAddress ? 'allow-scripts allow-same-origin' : 'allow-scripts';
}

/** Door responses are immutable for a year. A new iframe URL fetches the download policy for artwork opened before. */
export function liveDoorFrameSrc(address: string): string {
  if (!liveDownloads) return address;
  const url = new URL(address);
  url.searchParams.set('simux-policy', 'downloads');
  return url.href;
}

/** The two grants a routed frame gets: it may ask for a popup (every link does) and it may download (a button that
 *  saves a picture, a link with a download attribute). Scripts and same origin stay off. */
export const ROUTED_SANDBOX = 'allow-popups allow-downloads';

/** The frame's sandbox: empty where links are sealed, two grants where they are
 *  routed. */
export function frameSandbox(): string {
  return linksRouted ? ROUTED_SANDBOX : '';
}

/** The element that turns every link in the page into a new window request. */
export const LINK_RULE = '<base target="_blank">';

/**
 * THE DOCUMENT THE FRAME NAVIGATES TO, with the link rule where links are
 * routed and untouched where they are not.
 *
 * The rule goes in by string, right after the doctype, rather than by a parse
 * and a rewrite: the page stays its author's bytes plus one element. The HTML
 * parser puts a `<base>` met before `<html>` into the head it creates, merges
 * the author's own `<html>` attributes onto that element, and keeps the
 * author's head content in the head. A `srcdoc` document is never put in
 * quirks mode by a missing doctype, so a page without one reads as it did.
 * A `<base>` the author wrote still counts for its `href`; this one carries
 * only a target, and the first target in the document wins.
 */
export function framedPage(doc: string): string {
  if (!linksRouted) return doc;
  const doctype = /^\s*<!doctype[^>]*>/i.exec(doc);
  if (!doctype) return `${LINK_RULE}${doc}`;
  const at = doctype.index + doctype[0].length;
  return `${doc.slice(0, at)}${LINK_RULE}${doc.slice(at)}`;
}

/**
 * A ROW OF LINKS IN A HANDED DOCUMENT WRAPS (22 Oct 2026). The reader is often narrower than the page was written for,
 * and a contents strip that scrolls sideways there cut its last link at the reader's edge, in
 * a long report. In the reader only, a row in the page's navigation wraps onto further lines, at its own gap and
 * alignment. `flex-wrap` does nothing to a block, a grid or a column with room, so nothing else in the page moves.
 */
export const READING_RULE = '<style data-simux-reading>nav,nav :is(ol,ul){flex-wrap:wrap!important}</style>';

/** THE DOCUMENT THE READER'S SEALED FRAME DRAWS: the reading rule by string, right after the doctype, as `framedPage`
 *  adds its link rule, so the parser puts it in the page's own head. */
export function readingPage(doc: string): string {
  const doctype = /^\s*<!doctype[^>]*>/i.exec(doc);
  if (!doctype) return `${READING_RULE}${doc}`;
  const at = doctype.index + doctype[0].length;
  return `${doc.slice(0, at)}${READING_RULE}${doc.slice(at)}`;
}



const expandedPages = new Set<() => void>();

export function holdExpandedPage(restore: () => void): () => void {
  expandedPages.add(restore);
  return () => { expandedPages.delete(restore); };
}

/** Put every expanded page back in its pane. Says how many there were. */
export function restoreExpandedPages(): number {
  const held = [...expandedPages];
  held.forEach((restore) => restore());
  return held.length;
}
