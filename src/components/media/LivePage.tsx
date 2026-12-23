


import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { registerChatSender } from '../../lib/pageChatFold';
import { invoke } from '@tauri-apps/api/core';
import { useStore } from '../../store/useStore';
import type { AskItem } from '../../lib/ask';
import { PAGE_DESIGN_SIZE } from '../../lib/ask';
import { ASK_LABELS, ASK_SENTENCES } from '../../lib/askWords';
import { failureText, reportFailure } from '../../lib/alert';
import { REACH_WAIT_MS, reachLine, type ReachAnswer } from '../../lib/browserReach';
import { isPrivateHostAddress, isWebPageMedia } from '../../lib/protoAddress';
import { hasNativeShell } from '../../lib/reveal';
import { liveDoorFrameSrc, liveFrameSandbox } from '../../lib/htmlPage';
import { explainLivePageDownloads, openWebLink } from '../../lib/webLink';
import { waitHeadline } from '../../lib/replyWaitWords';
import { BOX_ATTACH_WORDS, useBoxAttach, withAttachedPaths } from '../../lib/boxAttach';
import { isPublicEdition } from '../../lib/edition';
import { seatForAddress } from '../../lib/laneMap';
import { useLaneNames } from '../../lib/laneNames';
import { plainLaneWords } from '../../lib/laneWords';
import { healedAddress, mediaAddress } from '../../lib/mediaDoor';
import { pageWordsText, useLivePage } from '../../lib/livePage';
import { docPlaceKey } from '../../lib/docPlace';
import { useDocPlaceScope, useFramePlace } from '../../lib/framePlace';
import { usePageWeight } from '../../lib/pageWeight';
import { pagePointKey, pointWords, removePoint, takePoints, usePagePoints } from '../../lib/pagePoint';
import { pageWordsOf, setPageWords, subscribePageWords } from '../../lib/pageAnswerWords';
import { sendReply, type ReplyOutcome } from '../../lib/reply';
import { beginReplyAttempt, MAY_NOT_HAVE_SENT_HEADLINE, replyAttemptMark } from '../../lib/replyRetry';
import { sastWhen } from '../../lib/requestsQueue';
import { AttachChips } from '../chat/AttachChips';
import { HeavyPageLine } from './HeavyPage';
import type { ReplyTarget } from '../inbox/AskCard';
import askCss from '../inbox/AskCard.module.css';
import boxCss from '../kinds/NoteBox.module.css';
import css from './LivePage.module.css';
import { framesCanBeKept, KeptFrame, keptFrameLoaded, quietPage } from '../../lib/keptFrame';
import { pageRunsNoScript } from '../../lib/frameKeys';
import { LruMap } from '../../lib/lruMap';
import { registerPageMemory } from '../../lib/pageMemory';

/** What each page address the window has framed was read to be: quiet (it cannot make a sound), so it may be kept loaded
 *  when it is put away (lib/keptFrame), or not. */
const quietAt = new Map<string, boolean>();
/** The quiet checks in flight, one per address: two frames of one page (Both) share the one read (SIMUX lead, 23 Oct 2026:
 *  at most one extra download per page per session). */
const quietAsking = new Map<string, Promise<void>>();
import { PointChips } from './PagePoints';
import { isSendAndCloseKey, isSendKey } from '../../lib/sendKeys';

/** Each door page's own text, read once per address and shared by every reading of it (the quiet check above and the
 *  script check below), so a page is still downloaded at most once more per session. */
const pageTexts = new LruMap<string, { ask: Promise<string | null>; chars: number }>();
/** THE PAGE MEMORY CAP (task 1028): at most 16 (lib/lruMap PAGE_CACHE_ENTRIES) pages' words are kept, the least recently used
 *  dropped. The two checks keep their own answers (`quietAt`, `scriptlessAt`), so a dropped page's words are read again
 *  only when a check or the page-text reader asks for it afresh. */
export function pageTextOf(at: string): Promise<string | null> {
  let asking = pageTexts.get(at);
  if (asking === undefined) {
    const entry = { ask: Promise.resolve<string | null>(null), chars: 0 };
    entry.ask = fetch(at, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' })
      .then((res) => (res.ok ? res.text() : null))
      .catch(() => null)
      .then((text) => { entry.chars = text === null ? 0 : text.length; return text; });
    pageTexts.set(at, entry);
    asking = entry;
  }
  return asking.ask;
}
/** What the door page words cache holds, for the page memory line (lib/pageMemory). */
export function pageTextsSize(): { entries: number; chars: number } {
  let chars = 0;
  for (const entry of pageTexts.values()) chars += entry.chars;
  return { entries: pageTexts.size, chars };
}
registerPageMemory('livePage', () => pageTextsSize());


const scriptlessAt = new Map<string, boolean>();

/** The door as a surface reads it: where it stands and the two cache breakers its addresses carry. */
export interface LivePageDoor {
  state: 'checking' | 'open' | 'shut';
  origin: string | null;
  epoch: number;
  reload: number;
}

/** The page's design size: the note's `w` and `h`, else the size a page with none is drawn at. */
export function pageSize(item: Pick<AskItem, 'w' | 'h'>): { w: number; h: number } {
  return {
    w: item.w > 0 ? item.w : PAGE_DESIGN_SIZE.w,
    h: item.h > 0 ? item.h : PAGE_DESIGN_SIZE.h,
  };
}

/** The door's origin while it is open, else none: a shut door is asked nothing. */
function openOrigin(door: LivePageDoor): string | null {
  return door.state === 'open' ? door.origin : null;
}

/* ---- A PAGE AT ITS OWN ADDRESS (a lane's live prototype, lib/protoAddress) ------------------------------------------- */

/** How long a page at its own address may take to load before its place says so, in ms: the browser's own wait for a
 *  page that does not commit (lib/browserReach). */
export const WEB_PAGE_WAIT_MS = REACH_WAIT_MS;

/** The words a page at its own address puts on screen. */
export const WEB_PAGE_WORDS = {
  /** Its one door when it did not open here: the address the way it always opened. */
  inTab: 'Open in a tab',
} as const;

/** One frame of a page at its own address, by name: its address and how many times he has reloaded it. The name is the
 *  frame's own, never its address, so a Reload is a new frame of the very same address (its query and its route are
 *  never touched), loaded behind the one on screen as a republish is. */
function webFrameName(address: string, reload: number): string {
  return `${address}\u0000${reload}`;
}

/** The address a frame named by {@link webFrameName} loads; any other name is its own address. */
function frameSource(name: string): string {
  const cut = name.indexOf('\u0000');
  return cut < 0 ? name : name.slice(0, cut);
}

/** WHY A PAGE AT ITS OWN ADDRESS DOES NOT ANSWER, from the native half's plain connect to its host and port (the probe a
 *  browser tab's silence asks, lib/browserReach), or null where there is no native half or it gave no answer. */
async function reachOf(address: string): Promise<ReachAnswer | null> {
  if (!hasNativeShell()) return null;
  try {
    const got = await invoke<ReachAnswer>('webtab_reach', { url: address });
    return got !== null && typeof got === 'object' && typeof got.kind === 'string' ? got : null;
  } catch {
    return null;
  }
}

/** The host and port an address names, for the line when the probe could not say. */
function addressAt(address: string): ReachAnswer {
  try {
    const url = new URL(address);
    return { kind: 'connected', host: url.hostname, port: url.port !== '' ? Number(url.port) : 443 };
  } catch {
    return { kind: 'bad', host: '', port: 0 };
  }
}

/**
 * WHETHER A HOST IS ONE LABEL, a dotless machine name such as "estate-host" (not localhost, not an IPv4 or bracketed
 * IPv6 literal). Evals' hub finding of 22 Nov 2026: the native probe's plain getaddrinfo said a dotless name was not
 * found, while WebKit resolved it and drew the page, because on macOS the browser applies the network's search domains
 * to a dotless name and a bare lookup may not. Reads only the text of the host, never the Mac.
 */
export function isDotlessName(host: string): boolean {
  const h = host.trim();
  if (h === '' || h.includes('.') || h.includes(':') || h.startsWith('[')) return false;
  return h.toLowerCase() !== 'localhost';
}

/**
 * NEVER A BLANK, NEVER A WAIT WITHOUT END (ALL MACS law 5: "On a Mac where something cannot work, SIMUX says one plain
 * line and offers the next step"): the line a page at its own address stands under in its place, or null while it may
 * still open. The probe is asked once as it goes up, and a host this Mac cannot reach at all is said at once, whatever
 * the frame did (a frame that failed may still say it loaded); a page that has not loaded after {@link WEB_PAGE_WAIT_MS}
 * is said too. A probe that only timed out, or whose name lookup was still going (slow), says nothing over a page that
 * loaded. Nothing is asked for any other page.
 */
function useWebPageLine(web: boolean, address: string, loaded: boolean): string | null {
  const [probed, setProbed] = useState<ReachAnswer | null>(null);
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    setProbed(null);
    if (!web) return undefined;
    let here = true;
    void reachOf(address).then((answer) => { if (here) setProbed(answer); });
    return () => { here = false; };
  }, [web, address]);
  useEffect(() => {
    setStalled(false);
    if (!web || loaded) return undefined;
    const timer = window.setTimeout(() => setStalled(true), WEB_PAGE_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [web, address, loaded]);
  if (!web) return null;
  /* A dotless name the page itself just reached: the plain lookup cannot be trusted (see isDotlessName). */
  if (loaded && probed !== null && probed.kind === 'name' && isDotlessName(addressAt(address).host)) return null;
  if (probed !== null && probed.kind !== 'connected' && !(loaded && (probed.kind === 'timeout' || probed.kind === 'slow'))) return reachLine(probed, 'gaveUp', true);
  if (stalled && !loaded) return reachLine(addressAt(address), 'stall', true);
  return null;
}

/** THE LINE IN THE PLACE OF A PAGE THAT DID NOT OPEN HERE, over the whole box, with the address's old door: a tab. */
function WebPageLine({ words, address }: { words: string; address: string }): JSX.Element {
  return (
    <div className={css.unreached} role="status" data-live-page-unreached="">
      <p className={css.unreachedWords}>{words}</p>
      <button
        type="button"
        className={css.unreachedDoor}
        data-live-page-in-tab=""
        onClick={() => {
          void openWebLink(address).catch((err: unknown) => reportFailure('Could not open that address.', failureText(err)));
        }}
      >
        {WEB_PAGE_WORDS.inTab}
      </button>
    </div>
  );
}



export function useLaneDisplayName(target: Pick<ReplyTarget, 'lane' | 'host'>): string {
  const namer = useLaneNames();
  const seatName = useStore((s) => seatForAddress(s.projects, { host: target.host, lane: target.lane })?.name ?? null);
  /* A lane neither the table nor the rail names reads as plain words, never its address (the lead's ruling R3). */
  const fallback = seatName !== null && seatName.trim() !== '' ? seatName : plainLaneWords(target.lane);
  return namer.name(target.lane, fallback, target.host);
}



export function layoutAtBox(
  item: { w: number; h: number },
  box: { width: number; height: number } | null,
  surface: 'tile' | 'stage' | 'window',
  at: 'design' | 'box',
): boolean {
  if (surface !== 'window' || box === null || !(box.width > 0) || !(box.height > 0)) return false;
  return at === 'box' || !(item.w > 0 && item.h > 0);
}

/**
 * THE PAGE ITSELF, LIVE. `surface` says which: `tile`, scaled to the tile's width, a preview whose press opens the
 * large view; `stage`, fully usable at its design size where that fits, else fit to the box; `window`, the page on
 * the lane's stage in a note's place (the prototype window, ask 5cef1f), which fills the box it is given: a page that
 * names a design size stands at that size where it fits, else fit keeping its proportions, as on `stage`, and a page
 * that names none is laid out at the box's own size, as a browser window lays out a page. `fill` lays the frame over a
 * box the caller has already sized (the eval screen's hero, the stage's sheet); without it the frame holds the page's
 * own aspect at the width it is given, before a byte loads. `overlay` is drawn over the page inside its scaled sheet,
 * handed the page's own layout size, so whatever it places by share rides the page's scale and width (the points on a
 * page on the design stage, components/media/PagePoints).
 */
export function LivePageFrame({ item, door, surface, fill = false, at = 'design', onOpen, waiting, overlay, after, onLoaded, kept = false, onPageText }: {
  item: AskItem;
  door: LivePageDoor;
  surface: 'tile' | 'stage' | 'window';
  fill?: boolean;
  /** Where a window lays the page out: `design`, at the size the page names (as above); `box`, at the window's own
   *  size whatever the page names, as a phone lays a page out at its own width (the stage's Phone width). */
  at?: 'design' | 'box';
  /** The press that opens the large view, from the tile. */
  onOpen?: () => void;
  /** The surface's own quiet wait, drawn until the first version has loaded; the frame's steady ground without it. */
  waiting?: JSX.Element;
  /** Drawn over the page inside its sheet, handed the page's layout size in its own pixels. */
  overlay?: (layout: { w: number; h: number }) => ReactNode;
  /** A FRAME THAT FOLLOWS ANOTHER (the stage's Both, components/kinds/page): the address the leading frame of the same
   *  page has loaded, or null while it has loaded none. This frame asks for an address only once the leader has loaded
   *  it, so the page comes from the leader's cache and is never fetched twice; until then it keeps what it shows.
   *  Left out, the frame asks at once, as every other surface does. */
  after?: string | null;
  /** Told each address this frame has loaded, so a follower can take it from the cache. */
  onLoaded?: (src: string) => void;
  /** KEEP THE FRAME LOADED when it is put away (lib/keptFrame): the stage's window, whose next open of the same page in
   *  the same lane stands on it in its first frame, at his place. */
  kept?: boolean;
  /** TOLD THE PAGE'S OWN TEXT from the copy the scriptless check below downloads anyway, never a fetch of its own (task 848,
   *  components/kinds/page/pageDoc, the rule on the prototype's own controls): the stage reads what the page is from it.
   *  Told null when that copy could not be had (the door did not answer it, or no fetch here); never for a page too heavy to
   *  frame, which is not downloaded at all. */
  onPageText?: (text: string | null) => void;
}): JSX.Element {
  /* A PAGE AT ITS OWN ADDRESS (the header): framed at that address whatever the media door is doing, and never weighed,
   * kept or placed through the door, which serves nothing of it. */
  const web = isWebPageMedia(item.media);
  const origin = web ? null : openOrigin(door);
  const live = useLivePage(item, origin);
  const address = web
    ? webFrameName(item.media.trim(), door.reload)
    : origin === null ? null : healedAddress(mediaAddress(origin, 'm', live.sha), door.epoch, door.reload);
  /* HELD for the leader: an address the leading frame has not loaded yet is not asked for here. */
  const held = after !== undefined && address !== null && address !== after;
  

  const weight = usePageWeight(origin, live.sha);

  /* THE FRAME ON SCREEN, and with it the one being swapped in. The version on screen stays until the newest has loaded
   * over it, so a republish never shows an empty box. A frame that has loaded (`loaded`) is put on screen (`shown`)
   * only when it is the current address and the page's first read has come back (lib/livePage `checked`): a card
   * filed before the lane's latest republish names a sha the door no longer serves, and its frame, loading meanwhile,
   * is never shown. `first` is the first version shown, which alone comes up with a fade. */
  

  

  const keepWeb = web && surface !== 'tile' && isPrivateHostAddress(item.media);
  const keepDoor = kept && surface === 'window' && !web;
  const keep = keepDoor || keepWeb;
  /* HIS PLACE IS KEPT PER LANE AND PAGE PATH (below), and so is a kept frame: a page with the same bytes at another path,
   * or in another lane, is its own frame at its own place. A page at its own address keeps none: it is not the door's,
   * and posts no place (lib/framePlace), so nothing is sent into it. */
  const scope = useDocPlaceScope();
  const placeKey = item.media === '' || web ? null : docPlaceKey(scope, 'page', item.media);
  /* A kept prototype is keyed by its address and its lane (it has no place of its own to key by). */
  const keepPlace = web ? docPlaceKey(scope, 'page', item.media.trim()) : placeKey;
  const keyOf = (src: string): string => `${src}\n${keepPlace ?? ''}`;
  const [loaded, setLoaded] = useState<string | null>(() => (keep && address !== null && keptFrameLoaded(keyOf(address)) ? address : null));
  const [onScreen, setOnScreen] = useState<{ src: string; first: boolean } | null>(() => (loaded === null ? null : { src: loaded, first: false }));
  /* Whether the page can make a sound, read once from the door's own bytes after the page has loaded: only a quiet page
   * is kept running while it is put away. */
  const [, heardQuiet] = useState(0);
  const loadedHere = loaded !== null && loaded === address;
  useEffect(() => {
    if (!keepDoor || address === null || !loadedHere || quietAt.has(address) || !framesCanBeKept() || typeof fetch !== 'function') return undefined;
    let here = true;
    const at = address;
    /* ONE extra download of the page per session, kept out of the engine's cache (`no-store`): the door varies the page on
     * Sec-Fetch-Dest, so a fetch's copy would replace the frame's cached copy and the next frame of the same page (Both's
     * follower) would download it again. SIMUX lead's ruling, 23 Oct 2026. fetch's cache modes are in Safari 14. */
    let asking = quietAsking.get(at);
    if (asking === undefined) {
      asking = pageTextOf(at)
        .then((text) => { quietAt.set(at, text !== null && quietPage(text)); }, () => { quietAt.set(at, false); });
      quietAsking.set(at, asking);
    }
    void asking.then(() => { if (here) heardQuiet((n) => n + 1); });
    return () => { here = false; };
  }, [keepDoor, address, loadedHere]);
  const [, heardScriptless] = useState(0);
  useEffect(() => {
    /* A tile takes no keyboard, and a heavy page is never framed nor downloaded (lib/pageWeight). */
    if (web || surface === 'tile' || weight.state !== 'light' || address === null || scriptlessAt.has(address)
      || typeof fetch !== 'function') return undefined;
    let here = true;
    const at = address;
    void pageTextOf(at).then((text) => {
      scriptlessAt.set(at, text !== null && pageRunsNoScript(text));
      if (here) heardScriptless((n) => n + 1);
    });
    return () => { here = false; };
  }, [web, surface, weight.state, address]);
  /* THE SAME COPY, HANDED ON (`onPageText`): the shared answer above, so the page is still downloaded at most once more per
   * session; a later open of the same address is handed the copy already held. */
  const onPageTextNow = useRef(onPageText);
  onPageTextNow.current = onPageText;
  const wantsText = onPageText !== undefined;
  useEffect(() => {
    if (!wantsText || web || surface === 'tile' || weight.state !== 'light' || address === null) return undefined;
    if (typeof fetch !== 'function') {
      onPageTextNow.current?.(null);
      return undefined;
    }
    let here = true;
    void pageTextOf(address).then((text) => { if (here) onPageTextNow.current?.(text); });
    return () => { here = false; };
  }, [wantsText, web, surface, weight.state, address]);
  useEffect(() => {
    /* A door that went away takes its frames with it, so the next one shown is a first again. */
    if (address === null) {
      setLoaded(null);
      setOnScreen(null);
      return;
    }
    

    if ((live.checked || (live.sha === item.sha256 && weight.state === 'light' && weight.served)) && loaded === address) {
      setOnScreen((was) => (was?.src === address ? was : { src: address, first: was === null }));
    }
  }, [address, live.checked, live.sha, item.sha256, loaded, weight]);
  const shown = onScreen?.src ?? null;
  /* A PAGE AT ITS OWN ADDRESS THAT DID NOT OPEN HERE says so in its place, with its old door ({@link useWebPageLine}). */
  const webLine = useWebPageLine(web, item.media.trim(), shown !== null);
  

  const placed = useFramePlace(placeKey, shown, surface === 'tile');
  /* The weigh comes first (a heavy page is never framed, a page being weighed adds no frame), then the hold for the
   * leader (Both, lib/pageView), then today's swap. */
  const frames: string[] = address === null || weight.state === 'heavy'
    ? []
    : weight.state === 'reading'
      ? (shown !== null && shown !== address ? [shown] : [])
      : held
        ? (shown === null ? [] : [shown])
        : shown !== null && shown !== address ? [shown, address] : [address];

  /* THE BOX'S OWN SIZE, read before the first paint and again whenever it moves, so the page is laid out at its
   * design size and scaled to the box rather than squeezed into it. */
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (el === null) return undefined;
    const read = (): void => {
      const next = { width: el.clientWidth, height: el.clientHeight };
      setBox((was) => (was !== null && was.width === next.width && was.height === next.height ? was : next));
    };
    read();
    if (typeof ResizeObserver !== 'function') return undefined;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => { watch.disconnect(); };
  }, []);
  /* THE PAGE'S LAYOUT SIZE: its design size, or, in a window, for a page that names none or one asked `at` the box,
   * the window's own. */
  const own = layoutAtBox(item, box, surface, at);
  const { w, h } = own && box !== null ? { w: box.width, h: box.height } : pageSize(item);
  const scale = box === null || !(box.width > 0)
    ? null
    : surface === 'tile'
      ? box.width / w
      : Math.min(1, box.width / w, box.height > 0 ? box.height / h : Number.POSITIVE_INFINITY);
  /* A BOX THE CALLER SIZED AT THE PAGE'S OWN PROPORTIONS (the eval hero) is whole pixels, so the page scaled by its
   * tighter side would stand up to a pixel short of the other and leave a sliver of ground: where the two sides
   * agree to within a hundredth, each side takes its own scale, a difference no eye can see. */
  const across = fill && scale !== null && box !== null && box.height > 0
    && Math.abs((box.width / w) / (box.height / h) - 1) < 0.01 && Math.min(box.width / w, box.height / h) <= 1
    ? { x: box.width / w, y: box.height / h }
    : null;
  const sheet = scale === null ? undefined : across !== null
    ? { width: `${box!.width}px`, height: `${box!.height}px` }
    : { width: `${w * scale}px`, height: `${h * scale}px` };
  const page = scale === null
    ? undefined
    : { width: `${w}px`, height: `${h}px`, transform: across !== null ? `scale(${across.x}, ${across.y})` : `scale(${scale})` };
  const caption = item.alt.trim() === '' ? item.id : item.alt;

  return (
    <div
      ref={boxRef}
      className={`${css.box} ${fill ? css.boxFill : ''}`}
      style={fill ? undefined : { aspectRatio: `${w} / ${h}` }}
      data-live-page={item.id}
      data-live-surface={surface}
      data-live-version={live.sha}
      data-live-loaded={shown === null ? 'no' : 'yes'}
      data-live-weight={weight.state}
    >
      <div className={css.sheet} style={sheet}>
        {/* THE APP'S OWN QUIET WAIT until the first frame has loaded: the surface's own, else the frame's steady
            ground, and no words. */}
        {shown === null && weight.state !== 'heavy'
          && (waiting ?? <span className={css.waiting} data-live-page-waiting="" aria-hidden="true" />)}
        {frames.map((src) => {
          const ready = src === shown;
          return (
            <KeptFrame
              key={src}
              keepKey={keep ? keyOf(src) : null}
              /* A version swapped out by a republish is never wanted again: it goes, never kept. */
              quiet={src === address && (keepWeb || quietAt.get(src) === true)}
              parkUnloaded={keepWeb}
              className={[
                css.page, ready ? css.pageShown : css.pageWaiting, ready && onScreen?.first === true ? css.pageFirst : '',
                surface === 'tile' ? css.pageTile : '',
              ].join(' ')}
              style={page}
              frameRef={placed.ref(src)}
              /* A page at its own address loads that address, exactly as written; a door's page its own `/m` address. */
              src={web ? frameSource(src) : liveDoorFrameSrc(src)}
              sandbox={liveFrameSandbox(web)}
              referrerPolicy="no-referrer"
              /* ITS NAME IS ITS CAPTION, for a screen reader. Never a title: the app's one tooltip is data-tip, and a
                 title is the engine's own box (tests/tips.test.tsx). */
              label={caption}
              /* A TILE IS A PREVIEW: its page takes no press and no caret, so the press is the tile's own. */
              attrs={{
                'data-live-page-frame': ready ? 'shown' : 'loading',
                'data-frame-scriptless': !web && scriptlessAt.get(src) === true ? '' : undefined,
                ...(surface === 'tile' ? { 'aria-hidden': 'true' } : {}),
              }}
              tabIndex={surface === 'tile' ? -1 : undefined}
              /* A FRESH FRAME IS SHOWN ONCE IT STANDS AT HIS PLACE, DOC_PLACE_RESTORE_MS after its load at most. */
              onLoad={(frame) => {
                explainLivePageDownloads(frame);
                placed.arrive(src, () => { setLoaded(src); onLoaded?.(src); });
              }}
              onKept={(frame) => {
                explainLivePageDownloads(frame);
                placed.settle(src);
                setLoaded(src);
                setOnScreen((was) => (was?.src === src ? was : { src, first: false }));
                onLoaded?.(src);
              }}
            />
          );
        })}
        {weight.state !== 'heavy' && overlay?.({ w, h })}
      </div>
      {
}
      {shown === null && weight.state !== 'heavy'
        && (
          <span className={css.loadBar} data-live-page-bar="" aria-hidden="true">
            <span className={css.loadBarFill} />
          </span>
        )}
      {/* THE LINE IN THE PAGE'S PLACE, over the whole box (not the scaled sheet), so it reads at its own size. */}
      {weight.state === 'heavy' && <HeavyPageLine bytes={weight.bytes} told={weight.told} />}
      {webLine !== null && <WebPageLine words={webLine} address={item.media.trim()} />}
      {surface === 'tile' && onOpen !== undefined && (
        <button
          type="button"
          className={css.open}
          data-live-page-open={item.id}
          aria-label={`${ASK_LABELS.stageFullSize}: ${caption}`}
          onClick={onOpen}
        />
      )}
    </div>
  );
}



export function LivePageLine({ item, door, target, className }: {
  item: AskItem;
  door: LivePageDoor;
  target: Pick<ReplyTarget, 'lane' | 'host'>;
  className?: string;
}): JSX.Element {
  const live = useLivePage(item, openOrigin(door));
  const lane = useLaneDisplayName(target);
  /* IT WRAPS BETWEEN ITS PARTS AND NEVER INSIDE ONE, and no row opens on a dot (LivePage.module.css .lineRow). */
  return (
    <p className={`mono ${askCss.tileMeta} ${css.line} ${className ?? ''}`} data-live-page-line={item.id}>
      <span className={css.lineRow}>
        <span className={css.part} data-live-page-lane="">{lane}</span>
        {live.written !== null && (
          <span className={css.part} data-live-page-changed="">{`changed ${sastWhen(live.written, Date.now())}`}</span>
        )}
      </span>
    </p>
  );
}

/** The box's own Send key, where it has one (`LiveWords` `sendKey`): the note box's word, and its name with its key. */
export const LIVE_WORDS_SEND = {
  key: 'Send',
  label: (lane: string): string => `Send to ${lane} (Return)`,
} as const;

 
function wordsLine(out: ReplyOutcome, lane: string): { sent: boolean; words: string } {
  if (out.state === 'delivered') return { sent: true, words: `Sent to ${lane}` };
  if (out.state === 'queued') {
    return {
      sent: true,
      words: replyAttemptMark(out.attemptId) === 'not-confirmed' ? MAY_NOT_HAVE_SENT_HEADLINE
        : waitHeadline(isPublicEdition(), out.lane.kind === 'refused' ? out.lane.why : undefined),
    };
  }
  const why = out.lane.kind === 'refused' && out.lane.why.trim() !== ''
    ? out.lane.why
    : out.filed.kind === 'refused' && out.filed.detail.trim() !== '' ? out.filed.detail : ASK_SENTENCES.notSent;
  return { sent: false, words: why };
}

/** THE BOX IS DRAWN: in the page and under no hidden ancestor, so its own measure means something (ask 670306). */
export function boxDrawn(el: Element): boolean {
  return el.isConnected && el.getClientRects().length > 0;
}



export function LiveWords({ item, door, target, className, frameClassName, fieldClassName, seed, onDraft, quietWhenSent = false, answer = false, aboutNote = false, asksThoughts, sendKey = false, onSentClose, onSending, sendsFor }: {
  item: AskItem;
  door: LivePageDoor;
  target: ReplyTarget;
  className?: string;
  /** The surface's own field look, where it has one (the eval screen's reason field); the reply field's by default. */
  frameClassName?: string;
  fieldClassName?: string;
  seed?: { text: string; seq: number };
  onDraft?: (text: string) => void;
  /** The box stands under a chat that shows the send itself: a send that went says nothing under the box. */
  quietWhenSent?: boolean;
  /** The box stands in an answer (the eval screen, the gallery card): its unsent words are his note on this page. */
  answer?: boolean;
  /** The box stands under a note that hands no page: `item` names the note, and nothing is asked of the door. */
  aboutNote?: boolean;
  

  asksThoughts?: boolean;
  /** The note box's own Send key stands beside the field (the chat under an inbox row). */
  sendKey?: boolean;
  /** Command Return sends and then closes: told once a send pressed that way has gone, never when it did not. */
  onSentClose?: () => void;
  

  onSending?: () => void;
  /** The note's key (lib/pageChatFold `pageChatKey`): the note's tick sends this box's words by it. */
  sendsFor?: string;
}): JSX.Element {
  const live = useLivePage(item, aboutNote ? null : openOrigin(door));
  const lane = useLaneDisplayName(target);
  const [draft, setDraftState] = useState(() => seed?.text ?? (answer ? pageWordsOf(target)[item.id] ?? '' : ''));
  const [said, setSaid] = useState<{ sent: boolean; words: string } | null>(null);
  const caption = item.alt.trim() === '' ? item.id : item.alt;
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  

  const later = useRef<() => void>(() => undefined);
  const attach = useBoxAttach({
    key: `${target.host}\u0000${target.lane}\u0000${target.note}\u0000${item.id}`, host: target.host, lane: target.lane,
    say: setSaid, send: () => later.current(), focus: () => fieldRef.current?.focus(),
  });
  /* THE POINTS ON THE PAGE not sent yet, kept by the same key as his pictures, so a box drawn again holds them. */
  const pointKey = pagePointKey({ host: target.host, lane: target.lane, note: target.note, item: item.id });
  const pointed = usePagePoints(pointKey).points.filter((point) => !point.sent);
  /* THE WORDS IN THE BOX NOW, and the one hand that changes them, which tells the caller too. A send that comes back
   * refused after the box has gone still reaches the caller. */
  const draftNow = useRef(draft);
  draftNow.current = draft;
  const heard = useRef(onDraft);
  heard.current = onDraft;
  const setDraft = (value: string): void => {
    draftNow.current = value;
    setDraftState(value);
    heard.current?.(value);
    if (answer) setPageWords(target, item.id, value);
  };
  /* IN AN ANSWER, THE BOX FOLLOWS ITS KEPT WORDS: a Send that carried them empties it, and the same page's box drawn
   * elsewhere for the same note shows what he typed in this one. */
  useEffect(() => {
    if (!answer) return undefined;
    const follow = (): void => {
      const kept = pageWordsOf(target)[item.id] ?? '';
      if (kept === draftNow.current || (kept === '' && draftNow.current.trim() === '')) return;
      draftNow.current = kept;
      setDraftState(kept);
      requestAnimationFrameSafe(() => grow(fieldRef.current));
    };
    follow();
    return subscribePageWords(follow);
  }, [answer, target.host, target.lane, target.note, item.id]);

  

  const grow = (el: HTMLTextAreaElement | null): void => {
    if (el === null || !boxDrawn(el)) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  };
  

  useEffect(() => {
    const el = fieldRef.current;
    if (el === null || typeof ResizeObserver !== 'function') return undefined;
    let width = -1;
    const watch = new ResizeObserver(() => {
      const now = el.getBoundingClientRect().width;
      if (now === width) return;
      width = now;
      grow(el);
    });
    watch.observe(el);
    return () => { watch.disconnect(); };
  }, []);

  /* A NEW SEED PUTS ITS WORDS IN THE BOX, and the box is as tall as they are; one it starts from is drawn at once. */
  const seedSeq = useRef(seed?.seq ?? 0);
  const seedNow = seed?.seq ?? 0;
  const seedText = seed?.text ?? '';
  useLayoutEffect(() => {
    if (seedNow === seedSeq.current) return;
    seedSeq.current = seedNow;
    if (seedText !== draftNow.current) {
      draftNow.current = seedText;
      setDraftState(seedText);
    }
    requestAnimationFrameSafe(() => grow(fieldRef.current));
  }, [seedNow, seedText]);
  useLayoutEffect(() => {
    if (draftNow.current !== '') grow(fieldRef.current);
  }, []);

  /* WHETHER THE NEXT SEND CLOSES AFTER IT GOES (ask fa3e2f): set by the key that pressed it, and kept across a send held
   * behind a file still landing, which goes by itself through `later` with no key of its own. */
  const closeWhenSent = useRef(false);
  const sendingNow = useRef(onSending);
  sendingNow.current = onSending;
  const closeNow = useRef(onSentClose);
  closeNow.current = onSentClose;
  const send = (): Promise<boolean> => {
    const files = attach.take(draft.trim() !== '' || pointed.length > 0);
    if (files === null) return Promise.resolve(false);
    const closing = closeWhenSent.current;
    closeWhenSent.current = false;
    const words = draft;
    const points = takePoints(pointKey);
    const about = pointWords(words, points.points, { media: item.media, sha: live.sha });
    const text = withAttachedPaths(pageWordsText(caption, live.sha, about), files.paths);
    setDraft('');
    setSaid(null);
    requestAnimationFrameSafe(() => grow(fieldRef.current));
    const started = beginReplyAttempt({ host: target.host, lane: target.lane, note: target.note }, { aside: true });
    sendingNow.current?.();
    return sendReply({
      host: target.host, lane: target.lane, note: target.note, ptyId: target.ptyId, headline: target.headline,
      text, attemptId: started.attemptId, ...files.echo,
    }, { notice: () => undefined }).then((out) => {
      const line = wordsLine(out, lane);
      setSaid(quietWhenSent && out.state === 'delivered' ? null : line);
      files.settle(line.sent);
      points.settle(line.sent);
      /* WORDS THAT DID NOT GO ARE PUT BACK, into an empty box only, so nothing he has typed since is lost. */
      if (!line.sent && draftNow.current === '') setDraft(words);
      

      const unsure = out.state === 'queued' && replyAttemptMark(out.attemptId) === 'not-confirmed';
      if (closing && line.sent && !unsure) closeNow.current?.();
      return line.sent && !unsure;
    }, () => {
      setSaid({ sent: false, words: ASK_SENTENCES.notSent });
      files.settle(false);
      points.settle(false);
      if (draftNow.current === '') setDraft(words);
      return false;
    });
  };
  later.current = () => { void send(); };
  

  const sendNow = useRef(send);
  sendNow.current = send;
  useEffect(() => {
    if (sendsFor === undefined) return undefined;
    return registerChatSender(sendsFor, { words: () => draftNow.current, send: () => sendNow.current() });
  }, [sendsFor]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>): void => {
     
    if (!isSendKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
    /* Command Return sends and closes where the caller can close (ask fa3e2f); Return alone sends and stays. */
    closeWhenSent.current = onSentClose !== undefined && isSendAndCloseKey(event);
    void send();
  };

  const placeholder = (asksThoughts ?? aboutNote) ? `Tell ${lane} what you think` : `Tell ${lane} what to change`;
  /* SEND RESTS WHILE THERE IS NOTHING TO SEND: no words, no picture or file in the box and no point on the page, exactly
   * what a send would refuse. */
  const ready = draft.trim() !== '' || attach.items.length > 0 || pointed.length > 0;
  const frame = (
    <div
      className={[frameClassName ?? `${askCss.fieldFrame} ${css.wordsFrame}`,
        attach.items.length > 0 || pointed.length > 0 ? css.wordsHolding : '',
        attach.lit ? css.wordsLit : ''].filter(Boolean).join(' ')}
      {...attach.drop}
    >
      <AttachChips
        items={attach.items}
        onRemove={attach.remove}
        className={css.wordsChips}
        lead={pointed.length > 0 ? (
          <PointChips
            points={pointed}
            lane={lane}
            onRemove={(id) => { removePoint(pointKey, id); fieldRef.current?.focus(); }}
          />
        ) : null}
      />
      <textarea
        ref={(node) => { fieldRef.current = node; }}
        className={fieldClassName ?? `${askCss.frameField} ${askCss.fieldGrow} ${css.wordsField}${sendKey ? ` ${boxCss.field}` : ''}`}
        rows={1}
        value={draft}
        placeholder={placeholder}
        aria-label={placeholder}
        data-live-words-input={item.id}
        onChange={(event) => { setDraft(event.target.value); grow(event.currentTarget); }}
        onKeyDown={onKeyDown}
        onPaste={attach.onPaste}
      />
      {attach.lit && <span className={css.wordsDrop} aria-hidden="true">{BOX_ATTACH_WORDS.drop}</span>}
    </div>
  );
  return (
    <div className={`${css.words} ${className ?? ''}`} data-live-words={item.id}>
      {sendKey ? (
        <div className={boxCss.line} data-live-words-line="">
          {frame}
          <button
            type="button"
            className={boxCss.send}
            data-live-words-send={item.id}
            aria-label={LIVE_WORDS_SEND.label(lane)}
            disabled={!ready}
            onClick={() => { closeWhenSent.current = false; void send(); fieldRef.current?.focus({ preventScroll: true }); }}
          >
            {LIVE_WORDS_SEND.key}
          </button>
        </div>
      ) : frame}
      <p
        className={`${askCss.replyState} ${css.wordsSaid}`}
        data-live-words-said={said === null ? '' : said.sent ? 'sent' : 'fault'}
        role="status"
        aria-live="polite"
      >
        {said?.words ?? ''}
      </p>
    </div>
  );
}

/** A frame's worth of wait where there is a frame clock, else at once (a test, the node bench). */
function requestAnimationFrameSafe(run: () => void): void {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => run());
  else run();
}
