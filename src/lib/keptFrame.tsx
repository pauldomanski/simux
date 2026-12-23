

import { useLayoutEffect, useRef, type CSSProperties, type SyntheticEvent } from 'react';

/** The most frames kept at once, on screen and put away together: past it, the least recently used one put away is let
 *  go. Each is one page, loaded and running. */
export const KEPT_FRAMES_MAX = 4;

/** A test's switch: the keeper stands in jsdom, which has no layout (frames are laid over their slots at zero size). */
let keptForTest = false;
export function keptFramesForTest(on: boolean): void {
  keptForTest = on;
}

/** Whether this window lays pages out, so a frame can be laid over its slot. jsdom has no layout. */
export function framesCanBeKept(): boolean {
  if (keptForTest) return true;
  return typeof window !== 'undefined' && typeof document !== 'undefined' && typeof requestAnimationFrame === 'function'
    && !/jsdom/i.test(typeof navigator === 'undefined' ? '' : navigator.userAgent);
}

/** Anything in a page that could play a sound or draw another page: a media element, a nested frame or object, a script
 *  from elsewhere, or an audio, speech, capture or play call. */
const LOUD = /<(?:audio|video|iframe|frame|object|embed)\b|<script\b[^>]*\bsrc\s*=|AudioContext|\bAudio\s*\(|speechSynthesis|getUserMedia|\.play\s*\(|createElement(?:NS)?\s*\([^)]*['"`](?:audio|video)\b/i;

/** A PAGE THAT CANNOT MAKE A SOUND, read from its own text: only such a page is parked when it is put away. */
export function quietPage(html: string): boolean {
  return !LOUD.test(html);
}

/** WHETHER THE FRAME HOLDS AUDIO OR VIDEO THAT IS PLAYING NOW, read from its own document where this window may read it
 *  (a frame of this window's origin, such as the reader's sealed frame). A frame of another origin, or one sealed to an
 *  origin of its own (the door's pages have an opaque origin), cannot be read from outside in any engine; for those the
 *  text check ({@link quietPage}) stands, which refuses any page that has a media element, makes one or calls play. */
export function holdsPlayingMedia(frame: HTMLIFrameElement): boolean {
  let doc: Document | null = null;
  try {
    doc = frame.contentDocument;
  } catch {
    doc = null;
  }
  if (doc === null) return false;
  try {
    return Array.from(doc.querySelectorAll('audio, video')).some((el) => {
      const media = el as HTMLMediaElement;
      return !media.paused && !media.ended;
    });
  } catch {
    return false;
  }
}

/** What the frame is: its address or its document, its seal, its name, and the attributes it wears. */
export interface KeptFrameProps {
  /** The frame's key in the keeper: its address, or its seal and document. Null: an ordinary frame in its own tree. */
  keepKey: string | null;
  /** The page has been read and cannot make a sound, so it may be parked when its slot goes. */
  quiet: boolean;
  

  parkUnloaded?: boolean;
  src?: string;
  srcDoc?: string;
  sandbox?: string;
  referrerPolicy?: 'no-referrer';
  label: string;
  className?: string;
  style?: CSSProperties;
  /** Data and aria attributes, as the frame wore them in its own tree. */
  attrs?: Record<string, string | undefined>;
  tabIndex?: number;
  frameRef?: (node: HTMLIFrameElement | null) => void;
  /** The frame has loaded (each time it loads). */
  onLoad?: (frame: HTMLIFrameElement) => void;
  /** The frame was taken back already loaded: no load will come for this open. */
  onKept?: (frame: HTMLIFrameElement) => void;
}

interface Kept {
  key: string;
  shell: HTMLDivElement;
  frame: HTMLIFrameElement;
  loaded: boolean;
  /** The slot holding it now and its latest props, or null while parked. */
  holder: symbol | null;
  props: (() => KeptFrameProps) | null;
  /** Made while another slot held the same key: it goes with its slot. */
  single: boolean;
  follow: number;
}

const kept = new Map<string, Kept>();
/** Each shell's own number, which its slot names while it holds it (two slots of one page, the stage's Both, share a key). */
let shells = 0;

/** Whether a frame for this key is parked loaded now, so a caller can start its first frame as loaded. */
export function keptFrameLoaded(key: string): boolean {
  const rec = kept.get(key);
  return rec !== undefined && rec.holder === null && rec.loaded && rec.frame.isConnected;
}

const FRAME_STYLE = 'position:absolute;left:0;top:0;width:100%;height:100%;border:0;margin:0;padding:0;display:block;transform:none;';
const SHELL_STYLE = 'position:fixed;left:0;top:0;margin:0;padding:0;border:0;transform-origin:0 0;visibility:hidden;pointer-events:none;';

function setAttr(el: Element, name: string, value: string | undefined | null): void {
  if (value === undefined || value === null) el.removeAttribute(name);
  else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/** The frame's own attributes, kept as its caller draws them. Its address and seal are set once, when it is made. */
function wear(rec: Kept, p: KeptFrameProps): void {
  const f = rec.frame;
  setAttr(f, 'class', p.className ?? null);
  setAttr(f, 'aria-label', p.label);
  setAttr(f, 'tabindex', p.tabIndex === undefined ? null : String(p.tabIndex));
  for (const [name, value] of Object.entries(p.attrs ?? {})) setAttr(f, name, value);
}

function make(key: string, holder: symbol, get: () => KeptFrameProps, single: boolean): Kept {
  const p = get();
  const shell = document.createElement('div');
  shell.setAttribute('data-kept-frame', String(hashOf(key)));
  shells += 1;
  shell.setAttribute('data-kept-frame-n', String(shells));
  shell.style.cssText = SHELL_STYLE;
  const frame = document.createElement('iframe');
  frame.style.cssText = FRAME_STYLE;
  /* The seal and the referrer go on before the address, so the first load is the sealed one. */
  if (p.sandbox !== undefined) frame.setAttribute('sandbox', p.sandbox);
  if (p.referrerPolicy !== undefined) frame.setAttribute('referrerpolicy', p.referrerPolicy);
  const rec: Kept = { key, shell, frame, loaded: false, holder, props: get, single, follow: 0 };
  wear(rec, p);
  frame.addEventListener('load', () => {
    rec.loaded = true;
    rec.props?.().onLoad?.(frame);
  });
  /* The address goes on as the ATTRIBUTE, exactly as React sets an ordinary frame's src and srcdoc: whatever watches
   * setAttribute on frames (the key matrix's rig adds the door's Escape forwarder there) sees it, and the property
   * reflects the attribute in every engine, so the load is the same. */
  if (p.srcDoc !== undefined) frame.setAttribute('srcdoc', p.srcDoc);
  else if (p.src !== undefined) frame.setAttribute('src', p.src);
  shell.appendChild(frame);
  document.body.appendChild(shell);
  return rec;
}

/** Take the parked frame for this key back, or make one. */
function take(key: string, holder: symbol, get: () => KeptFrameProps): Kept {
  const was = kept.get(key);
  if (was !== undefined && (!was.frame.isConnected || !was.shell.isConnected)) kept.delete(key);
  const now = kept.get(key);
  if (now !== undefined && now.holder === null) {
    now.holder = holder;
    now.props = get;
    wear(now, get());
    kept.delete(key);
    kept.set(key, now);
    return now;
  }
  const rec = make(key, holder, get, now !== undefined);
  if (now === undefined) {
    kept.set(key, rec);
    trim();
  }
  return rec;
}

/** PAST THE CAP, LET THE LEAST RECENTLY USED GO: only a frame put away is let go, the one used longest ago first (the
 *  map is in order of use: a frame moves to its end when it is taken and when it is put away). */
function trim(): void {
  let over = kept.size - KEPT_FRAMES_MAX;
  for (const rec of Array.from(kept.values())) {
    if (over <= 0) return;
    if (rec.holder !== null) continue;
    drop(rec);
    over -= 1;
  }
}

function drop(rec: Kept): void {
  cancelAnimationFrame(rec.follow);
  rec.shell.remove();
  if (kept.get(rec.key) === rec) kept.delete(rec.key);
}

/** Its slot has gone: park it when it has loaded, is quiet and plays nothing, else let it go. Past the cap, the least
 *  recently used frame put away goes. */
function release(rec: Kept, holder: symbol, quiet: boolean, parkUnloaded = false): void {
  if (rec.holder !== holder) return;
  cancelAnimationFrame(rec.follow);
  rec.holder = null;
  rec.props = null;
  if (rec.single || (!rec.loaded && !parkUnloaded) || !quiet || !rec.frame.isConnected || holdsPlayingMedia(rec.frame)) {
    drop(rec);
    return;
  }
  hide(rec);
  /* Put away now, so it is the most recently used. */
  kept.delete(rec.key);
  kept.set(rec.key, rec);
  trim();
}

function px(value: string): number {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

/** LAY THE SHELL OVER ITS SLOT, as the slot stands in this frame: place, size and transform; the opacity and visibility of
 *  the boxes around it; the clip of every box that clips it, with the rounded corners of the nearest; and the layer of the
 *  outermost box that sets one, so it paints where the frame painted. */
function layOver(rec: Kept, slot: HTMLElement, wantsHidden: boolean): void {
  const s = rec.shell.style;
  const own = getComputedStyle(slot);
  /* The slot itself is always hidden: whether the frame shows is its parent's visibility and its caller's own style. */
  const around = slot.parentElement === null ? null : getComputedStyle(slot.parentElement);
  const r = slot.getBoundingClientRect();
  const w = slot.offsetWidth;
  const h = slot.offsetHeight;
  if (!slot.isConnected || wantsHidden || around === null || own.display === 'none' || around.visibility === 'hidden' || w === 0 || h === 0) {
    hide(rec);
    return;
  }
  const origin = own.transformOrigin.split(' ').map(px);
  const scaled = own.transform !== 'none' && (origin[0] ?? 0) === 0 && (origin[1] ?? 0) === 0;
  let sx = 1;
  let sy = 1;
  if (scaled) {
    const m = /matrix\(([^)]+)\)/.exec(own.transform);
    const v = m === null ? [] : m[1]!.split(',').map(px);
    sx = v[0] || 1;
    sy = v[3] || 1;
  }
  const bw = scaled ? w : r.width;
  const bh = scaled ? h : r.height;
  let opacity = 1;
  let layer: string | null = null;
  let clip = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
  let corners: { el: HTMLElement; cs: CSSStyleDeclaration; box: DOMRect } | null = null;
  for (let el = slot.parentElement; el !== null && el !== document.documentElement; el = el.parentElement) {
    const cs = getComputedStyle(el);
    opacity *= px(cs.opacity) || (cs.opacity === '0' ? 0 : 1);
    if (cs.position !== 'static' && cs.zIndex !== 'auto') layer = cs.zIndex;
    if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
      const box = el.getBoundingClientRect();
      clip = {
        left: Math.max(clip.left, box.left + el.clientLeft), top: Math.max(clip.top, box.top + el.clientTop),
        right: Math.min(clip.right, box.left + el.clientLeft + el.clientWidth),
        bottom: Math.min(clip.bottom, box.top + el.clientTop + el.clientHeight),
      };
      if (corners === null) corners = { el, cs, box };
    }
  }
  s.left = `${r.left}px`;
  s.top = `${r.top}px`;
  s.width = `${bw}px`;
  s.height = `${bh}px`;
  s.transform = scaled ? own.transform : 'none';
  s.opacity = String(opacity);
  s.zIndex = layer ?? '0';
  /* THE CLIP, in the shell's own units (before its scale), and a rounded corner wherever a corner of the shell stands on
   * the nearest clipping box's own rounded corner. */
  const t = Math.max(0, clip.top - r.top) / sy;
  const lft = Math.max(0, clip.left - r.left) / sx;
  const rgt = Math.max(0, r.left + bw * sx - clip.right) / sx;
  const btm = Math.max(0, r.top + bh * sy - clip.bottom) / sy;
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1.5;
  let round = '';
  if (corners !== null) {
    const { cs, box } = corners;
    const R = r.left + bw * sx;
    const B = r.top + bh * sy;
    const tl = near(r.left, box.left) && near(r.top, box.top) ? px(cs.borderTopLeftRadius) / sx : 0;
    const tr = near(R, box.right) && near(r.top, box.top) ? px(cs.borderTopRightRadius) / sx : 0;
    const br = near(R, box.right) && near(B, box.bottom) ? px(cs.borderBottomRightRadius) / sx : 0;
    const bl = near(r.left, box.left) && near(B, box.bottom) ? px(cs.borderBottomLeftRadius) / sx : 0;
    if (tl + tr + br + bl > 0) round = ` round ${tl}px ${tr}px ${br}px ${bl}px`;
  }
  const path = t + lft + rgt + btm > 0 || round !== '' ? `inset(${t}px ${rgt}px ${btm}px ${lft}px${round})` : '';
  if (s.clipPath !== path) {
    s.clipPath = path;
    s.setProperty('-webkit-clip-path', path);
  }
  s.visibility = 'visible';
  s.pointerEvents = own.pointerEvents === 'none' ? 'none' : 'auto';
  if (rec.frame.style.visibility !== '') rec.frame.style.visibility = '';
}

/** Hidden, shell and frame both: a frame class that says `visibility: visible` would show a frame in a hidden shell. */
function hide(rec: Kept): void {
  rec.shell.style.visibility = 'hidden';
  rec.shell.style.pointerEvents = 'none';
  rec.frame.style.visibility = 'hidden';
}

/** A short stable number for a key, for the shell's attribute (a key can be a whole document). */
/** A short number for a page's text, so a kept frame's key never holds the page itself. */
export function textHash(text: string): number {
  return hashOf(text);
}

function hashOf(text: string): number {
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * THE FRAME, KEPT: drawn as an ordinary frame where it cannot be kept (no key, or no layout), else as its slot, with the
 * frame itself laid over the slot from the keeper. The frame's ref, load and attributes behave as the ordinary frame's.
 */
export function KeptFrame(p: KeptFrameProps): JSX.Element {
  const keep = p.keepKey !== null && framesCanBeKept();
  const slotRef = useRef<HTMLIFrameElement>(null);
  const latest = useRef(p);
  latest.current = p;
  const me = useRef<symbol>(Symbol('kept frame slot'));
  const held = useRef<Kept | null>(null);
  useLayoutEffect(() => {
    if (!keep || p.keepKey === null) return undefined;
    const slot = slotRef.current;
    if (slot === null) return undefined;
    const holder = me.current;
    const rec = take(p.keepKey, holder, () => latest.current);
    held.current = rec;
    slot.setAttribute('data-kept-frame-n', rec.shell.getAttribute('data-kept-frame-n') ?? '');
    latest.current.frameRef?.(rec.frame);
    const hiddenByCaller = (): boolean => latest.current.style?.visibility === 'hidden';
    layOver(rec, slot, hiddenByCaller());
    const follow = (): void => {
      if (rec.holder !== holder) return;
      layOver(rec, slot, hiddenByCaller());
      rec.follow = requestAnimationFrame(follow);
    };
    rec.follow = requestAnimationFrame(follow);
    if (rec.loaded) latest.current.onKept?.(rec.frame);
    return () => {
      held.current = null;
      latest.current.frameRef?.(null);
      release(rec, holder, latest.current.quiet, latest.current.parkUnloaded === true);
    };
  }, [keep, p.keepKey]);
  useLayoutEffect(() => {
    if (held.current !== null) wear(held.current, latest.current);
  });
  if (!keep) {
    return (
      <iframe
        ref={p.frameRef}
        className={p.className}
        style={p.style}
        src={p.src}
        srcDoc={p.srcDoc}
        sandbox={p.sandbox}
        referrerPolicy={p.referrerPolicy}
        aria-label={p.label}
        tabIndex={p.tabIndex}
        {...p.attrs}
        /* NO LISTENER WHERE NOBODY LISTENS: a frame with no load handler hangs none, as an ordinary frame never did (a
         * listener on a sealed page that keeps no place moved when the reader's pictures settled: tests/viewerHosts). */
        {...(p.onLoad === undefined ? {} : { onLoad: (event: SyntheticEvent<HTMLIFrameElement>) => { p.onLoad?.(event.currentTarget); } })}
      />
    );
  }
  return (
    <iframe
      ref={slotRef}
      className={p.className}
      style={{ ...p.style, visibility: 'hidden' }}
      sandbox=""
      tabIndex={-1}
      aria-hidden="true"
      data-kept-frame-slot={String(hashOf(p.keepKey!))}
    />
  );
}

/** For tests: let every kept frame go. */
export function forgetKeptFramesForTest(): void {
  for (const rec of Array.from(kept.values())) drop(rec);
  kept.clear();
}
