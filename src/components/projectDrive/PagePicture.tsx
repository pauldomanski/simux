

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { DriveKind, ProjectDrive } from '../../lib/projectDrive';
import { DriveKindMark } from './DriveGlyph';
import { LruMap } from '../../lib/lruMap';
import { registerPageMemory } from '../../lib/pageMemory';
import css from './ProjectDrive.module.css';

/** The first screen a page is laid out at, in CSS pixels: the files prototype's own page pictures. */
export const PAGE_FIRST_SCREEN = { width: 1200, height: 800 } as const;

/** How many pages are read at once. */
export const PAGES_AT_ONCE = 2;

/** PAGE MEMORY CAP (task 1028): each map holds at most 16 (lib/lruMap PAGE_CACHE_ENTRIES) pages, the least recently used
 *  dropped; a dropped page is read again when its tile next needs it. */
const pages = new LruMap<string, string | null>();
/** A page asked for: its words or null (none to give), or undefined when it could not be read this time. */
const asks = new LruMap<string, Promise<string | null | undefined>>();
/** What the two page maps hold, for the page memory line (lib/pageMemory). */
export function pagePictureSize(): { pages: number; chars: number; asks: number } {
  let chars = 0;
  for (const html of pages.values()) chars += html === null ? 0 : html.length;
  return { pages: pages.size, chars, asks: asks.size };
}
registerPageMemory('pagePicture', () => pagePictureSize());
const queue: Array<() => void> = [];
let running = 0;

function pump(): void {
  while (running < PAGES_AT_ONCE && queue.length > 0) {
    running += 1;
    queue.shift()!();
  }
}

/** A page's words, read once and kept; a few at a time. A read that failed is not kept: it is tried again the next time
 *  the page is drawn. */
export function readPage(drive: ProjectDrive, path: string): Promise<string | null | undefined> {
  const id = `${drive.projectId}\u0000${path}`;
  const known = asks.get(id);
  if (known !== undefined) {
    /* The words may have been dropped from `pages` while the ask stayed: put them back on the way out. */
    if (!pages.has(id)) void known.then((html) => { if (html !== undefined && !pages.has(id)) pages.set(id, html); });
    return known;
  }
  const ask = new Promise<string | null | undefined>((resolve) => {
    queue.push(() => {
      const read = drive.page === undefined ? Promise.resolve(null) : drive.page(path);
      void read.then((html) => {
        pages.set(id, html);
        resolve(html);
      }, () => {
        asks.delete(id);
        resolve(undefined);
      }).finally(() => {
        running -= 1;
        pump();
      });
    });
    pump();
  });
  asks.set(id, ask);
  return ask;
}

/* ---- A THING WITH NO PICTURE TO GIVE: its tile stands as words, as the files prototype drew such a thing (a page too
 * large or unread, one whose first screen carries a name kept off his screen, a file whose picture could not be made). */
const none = new Set<string>();
const noneListeners = new Set<() => void>();
let noneStamp = 0;

function noneKey(drive: Pick<ProjectDrive, 'projectId'>, key: string): string {
  return `${drive.projectId}\u0000${key}`;
}

/** Say that a thing has no picture to give; every tile that draws it redraws as words. */
export function markNoPicture(drive: Pick<ProjectDrive, 'projectId'>, key: string): void {
  const id = noneKey(drive, key);
  if (none.has(id)) return;
  none.add(id);
  noneStamp += 1;
  noneListeners.forEach((fn) => fn());
}

/** Whether a thing was found to have no picture to give. */
export function hasNoPicture(drive: Pick<ProjectDrive, 'projectId'>, key: string | undefined): boolean {
  return key !== undefined && none.has(noneKey(drive, key));
}

/** For a component that asks {@link hasNoPicture}: it redraws when a thing is found to have none. */
export function useNoPictureStamp(): number {
  return useSyncExternalStore(
    (fn) => { noneListeners.add(fn); return () => { noneListeners.delete(fn); }; },
    () => noneStamp,
    () => noneStamp,
  );
}

/** THE PAGE'S OWN LIGHT DRESS: a page that dresses itself for a dark reader is drawn in its light dress, as the files
 *  prototype pictured every page, whatever the reader's scheme; the page itself is never changed, only its picture. */
/** A TILE DRAWS ONLY WHAT THE PAGE CARRIES (security, 16 Nov 2026 18:19Z): a policy at the head of the frame, on top of the
 *  app's own, so a picture or font from another address never asks the network while a tile nears the screen. A page
 *  with remote pictures draws without them; every delivered page carries its own (rule 19). */
export const TILE_POLICY = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:\">";

export function lightDress(html: string): string {
  const light = html
    .replace(/\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi, '(max-width: 0px)')
    .replace(/\(\s*prefers-color-scheme\s*:\s*light\s*\)/gi, '(min-width: 0px)');
  /* Right after a leading doctype, else first (security 18:22Z): the parser puts the meta in the implied head and reads a
   * later head tag as the same head, so the page draws the same and keeps its standards mode, and no comment holding the
   * word head can catch the policy. */
  const doctype = /^\s*<!doctype[^>]*>/i.exec(light);
  return doctype === null ? TILE_POLICY + light : doctype[0] + TILE_POLICY + light.slice(doctype[0].length);
}

/** Each page's first screen, once read: shown, or kept off his screen. */
const verdicts = new Map<string, 'shown' | 'kept'>();

/** DOES THE NAME STAND INSIDE THE FIRST SCREEN: any text the page lays out above its first screen's foot that carries it.
 *  A page the app cannot read is kept off, as one that carries it. */
export function firstScreenCarries(doc: Document | null, name: RegExp): boolean {
  const body = doc?.body ?? null;
  if (doc === null || body === null) return true;
  if (!name.test(body.textContent ?? '')) return false;
  const walk = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node !== null; node = walk.nextNode()) {
    if (!name.test(node.textContent ?? '')) continue;
    const range = doc.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.bottom > 0 && box.top < PAGE_FIRST_SCREEN.height) return true;
  }
  return false;
}

/** Tests only: every page forgotten. */
export function resetPagePicturesForTest(): void {
  pages.clear();
  asks.clear();
  verdicts.clear();
  none.clear();
  noneStamp += 1;
  queue.length = 0;
  running = 0;
}

export default function PagePicture({ drive, path, kind, className }: {
  drive: ProjectDrive; path: string; kind: DriveKind; className: string;
}): JSX.Element {
  const id = `${drive.projectId}\u0000${path}`;
  const [html, setHtml] = useState<string | null>(pages.get(id) ?? null);
  /* Laid out unseen until its first screen is read: 'shown' once clear, 'kept' when the name stands in it. */
  const [seen, setSeen] = useState<'reading' | 'shown' | 'kept'>(verdicts.get(id) ?? 'reading');
  const [scale, setScale] = useState(0);
  const well = useRef<HTMLSpanElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (pages.has(id) || drive.page === undefined) return undefined;
    const el = well.current;
    let here = true;
    const start = (): void => {
      void readPage(drive, path).then((got) => {
        if (got === undefined) return;
        if (got === null) markNoPicture(drive, path);
        if (here) setHtml(got);
      });
    };
    if (el === null || typeof IntersectionObserver === 'undefined') {
      start();
      return () => { here = false; };
    }
    const watch = new IntersectionObserver((seen) => {
      if (!seen.some((entry) => entry.isIntersecting)) return;
      watch.disconnect();
      start();
    }, { rootMargin: '240px' });
    watch.observe(el);
    return () => { here = false; watch.disconnect(); };
  }, [drive, path, id]);

  useLayoutEffect(() => {
    const el = well.current;
    if (el === null) return undefined;
    const read = (): void => setScale(el.clientWidth / PAGE_FIRST_SCREEN.width);
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  /* The keyboard never enters the picture: inert where the engine knows it (Safari 15.5 and later), never focusable. */
  useEffect(() => { frame.current?.setAttribute('inert', ''); }, [html]);

  /* Its first screen read once it is laid out: shown when the project's private name stands nowhere in it. */
  const loaded = (): void => {
    const name = drive.privateName ?? null;
    let verdict: 'shown' | 'kept' = 'shown';
    if (name !== null) {
      try { verdict = firstScreenCarries(frame.current?.contentDocument ?? null, name) ? 'kept' : 'shown'; } catch { verdict = 'kept'; }
    }
    verdicts.set(id, verdict);
    if (verdict === 'kept') markNoPicture(drive, path);
    setSeen(verdict);
  };
  const dressed = useMemo(() => (html === null ? null : lightDress(html)), [html]);

  const drawn = html !== null && seen !== 'kept';
  return (
    <span ref={well} className={className} data-drive-thumb={drawn && seen === 'shown' ? 'page' : 'mark'}>
      {drawn && scale > 0 && (
        <iframe
          ref={frame}
          className={css.pageFrame}
          aria-hidden="true"
          tabIndex={-1}
          sandbox="allow-same-origin"
          scrolling="no"
          referrerPolicy="no-referrer"
          srcDoc={dressed ?? ''}
          onLoad={loaded}
          style={{
            width: PAGE_FIRST_SCREEN.width, height: PAGE_FIRST_SCREEN.height, transform: `scale(${scale})`,
            visibility: seen === 'shown' ? 'visible' : 'hidden',
          }}
        />
      )}
      {!(drawn && seen === 'shown') && <DriveKindMark kind={kind} size={40} />}
    </span>
  );
}
