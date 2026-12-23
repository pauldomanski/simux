


import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState,
  type RefObject,
} from 'react';
import { caretBox, caretShows, revealScroll, type CaretBox } from '../../lib/caret';
import css from './BlockCaret.module.css';

/** What the dock may ask of the caret besides drawing itself. */
export interface BlockCaretHandle {
  /** Scroll the caret's LINE fully into the box's view.
   *
   *  THE DOCK CALLS THIS ON EDITS AND ON NOTHING ELSE, from its own autosize
   *  layout effect, AFTER the height it writes has settled - the parent's
   *  layout effect runs after this child's, so the call is the commit's last
   *  word on the box's geometry and cannot be undone by it. It lives here
   *  because the caret's on-screen line is a measurement this component
   *  already owns (the mirror), and because that makes ONE writer for the
   *  box's scroll: the operator's wheel, the engine's own edit reveal, and
   *  this - each moving it for a reason the operator caused. */
  reveal: () => void;
  /** Move the block only if a number the measurement reads has moved since the last full one (the box's width,
   *  height or scroll, the draft, the caret index). The dock's autosize calls this instead of `remeasure` on every
   *  key: the commit has just measured this very draft, so a key that leaves the box as it was needs no second
   *  layout. Anything that did move measures in full, exactly as `remeasure` does. */
  settle: () => void;
  /** Lay the mirror out again and move the block to where it now belongs.
   *
   *  THE MIRROR IS A MEASUREMENT OF A BOX, and every number it takes comes off
   *  that box: its `clientWidth`, which is where the draft wraps, its
   *  `clientHeight`, which is what the block can be scrolled out of, and its
   *  `scrollTop`. This component watches the two gestures that move them with
   *  an event of their own, a scroll and a window resize, and there is no
   *  event at all for the rest: the dock's own autosize rewriting the height,
   *  the rail or the inspector opening, a full screen toggle, the box's own
   *  scrollbar arriving at the cap. Each of those rewraps the draft, and a
   *  block positioned from a mirror that has not seen the rewrap sits on the
   *  wrong cell, which is what "the text gets hidden behind the cursor" looks
   *  like from the operator's chair.
   *
   *  THE DOCK CALLS IT AS THE LAST WORD OF ITS AUTOSIZE, on an edit, on a
   *  width change and on the face settling, after every number above has
   *  stopped moving. The window resize this component already listens for runs
   *  one frame too early for the same reason: it fires before the dock has
   *  rewritten the height and the offset. It moves nothing and scrolls
   *  nothing; it re-reads and re-draws. */
  remeasure: () => void;
}

interface Props {
  /** The box this caret belongs to. A ref rather than an element, because the
   *  dock owns the textarea and mounts this beside it. */
  area: RefObject<HTMLTextAreaElement>;
  /** The draft, passed as a prop rather than read off the element: it is what
   *  makes this re-render when the operator types, and the mirror has to hold
   *  the same string the box does. */
  value: string;
  onReveal?: () => void;
}

/**
 * The properties the mirror has to inherit for its line breaks to be the
 * textarea's line breaks: everything that decides a glyph's advance or where a
 * line ends, and nothing else.
 *
 * NO `width`, NO `boxSizing`, NO PADDING AND NO BORDER, and that is a
 * correction rather than an omission. `getComputedStyle().width` resolves to the
 * CONTENT box, so copying it together with `box-sizing: border-box` and the
 * paddings - which is the obvious reading, and what the mirror recipes on the
 * web do - lays the mirror out one padding and one border NARROWER than the box
 * it is mirroring, and every wrapped line then breaks a word or two early.
 * Instead the mirror is a padding-free content-box element whose width is
 * measured from `clientWidth` (see `measure`), which is unambiguous on every
 * engine and also accounts for a scrollbar taking width. The box's own padding
 * re-enters the arithmetic downstream, as `padLeft`/`padTop` in `lib/caret`.
 */
const MIRRORED = [
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'fontStretch',
  'letterSpacing', 'wordSpacing', 'lineHeight', 'textIndent', 'textTransform',
  'tabSize', 'whiteSpace', 'wordBreak', 'overflowWrap', 'direction',
] as const;

/** U+2060 WORD JOINER: the marker's stand-in for an empty tail. No outline, no
 *  advance, no kern pairs, and NOT a break opportunity - see the marker's own
 *  comment for what a stand-in with an outline did to the caret. */
const WORD_JOINER = '\u2060';

/** A line box in pixels, from a computed style that may answer `normal`. */
function lineHeightOf(style: CSSStyleDeclaration): number {
  const raw = Number.parseFloat(style.lineHeight);
  if (Number.isFinite(raw) && raw > 0) return raw;
  const size = Number.parseFloat(style.fontSize);
  // The browser's own `normal` is face-dependent and unreadable from here; 1.2
  // is the CSS default's own ratio, and it is a fallback rather than a value
  // this app ever ships - `.input` sets `line-height: 1.5`.
  return Number.isFinite(size) ? size * 1.2 : 0;
}

const BlockCaret = forwardRef<BlockCaretHandle, Props>(function BlockCaret(
  { area, value, onReveal }: Props,
  handle,
): JSX.Element {
  const mirrorRef = useRef<HTMLSpanElement>(null);
  const markerRef = useRef<HTMLSpanElement>(null);
  const inkRef = useRef<HTMLSpanElement>(null);
  const blockRef = useRef<HTMLSpanElement>(null);
  const pendingReveal = useRef(false);
  const [revealTick, setRevealTick] = useState(0);
  const syncOverlay = useRef(onReveal);
  syncOverlay.current = onReveal;

  /* WHERE the caret is, as an index, and WHETHER it should be drawn at all.
   * Held together because they change together and every event that moves one
   * can move the other. `null` means "no caret here", which is what the three
   * refusals in `caretShows` produce. */
  const [at, setAt] = useState<number | null>(null);
  const [box, setBox] = useState<CaretBox>(null);
  /** What the last full measurement read off the box, for `settle`. */
  const seen = useRef<{
    at: number | null; value: string; width: number; height: number; left: number; top: number; visible: boolean;
  } | null>(null);

  /** Read the element: does it hold the keyboard, and where is its caret? */
  const readState = useCallback(() => {
    const el = area.current;
    if (!el) { setAt(null); return; }
    const shows = caretShows({
      focused: document.activeElement === el,
      disabled: el.disabled,
      selectionStart: el.selectionStart,
      selectionEnd: el.selectionEnd,
    });
    const next = shows ? el.selectionStart ?? 0 : null;
    // Compared rather than set: `selectionchange` fires on every keystroke and
    // every pointer move inside a drag, and a setState per event would re-render
    // the mirror sixty times a second for a caret that has not moved.
    setAt((prev) => (prev === next ? prev : next));
  }, [area]);

  /** Lay the mirror out against the box's own metrics and read the marker. */
  const measure = useCallback(() => {
    const el = area.current;
    const mirror = mirrorRef.current;
    const marker = markerRef.current;
    const ink = inkRef.current;
    if (!el || !mirror || !marker || !ink || at === null) {
      setBox((prev) => (prev === null ? prev : null));
      return;
    }
    const last = seen.current;
    // Keep a visible caret through a resize that lands after the key's reveal.
    // A changed scroll offset belongs to the user or engine, not this correction.
    if (last?.visible && last.at === at && last.value === value
      && last.left === el.scrollLeft && last.top === el.scrollTop
      && (last.width !== el.clientWidth || last.height !== el.clientHeight)) {
      pendingReveal.current = true;
      setRevealTick((tick) => tick + 1);
    }
    seen.current = {
      visible: false, at, value, width: el.clientWidth, height: el.clientHeight, left: el.scrollLeft, top: el.scrollTop,
    };
    const style = window.getComputedStyle(el);
    for (const key of MIRRORED) {
      mirror.style[key] = style[key];
    }
    const px = (v: string): number => {
      const n = Number.parseFloat(v);
      return Number.isFinite(n) ? n : 0;
    };
    const padLeft = px(style.paddingLeft);
    const padTop = px(style.paddingTop);
    /* THE MIRROR IS EXACTLY AS WIDE AS THE TEXT IS. `clientWidth` is the content
     * box plus its padding and excludes the border and any scrollbar, so this is
     * the width the box actually wraps at - measured, rather than read out of a
     * `width` declaration that resolves differently per engine. */
    const viewWidth = el.clientWidth - padLeft - px(style.paddingRight);
    const viewHeight = el.clientHeight - padTop - px(style.paddingBottom);
    mirror.style.width = `${Math.max(0, viewWidth)}px`;
    const next = caretBox({
      markerLeft: marker.offsetLeft,
      markerTop: marker.offsetTop,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
      // From the FIELD box's edge to the first character cell: the box's border
      // and its padding, which the mirror deliberately does not carry.
      padLeft: px(style.borderLeftWidth) + padLeft,
      padTop: px(style.borderTopWidth) + padTop,
      viewWidth,
      viewHeight,
      lineHeight: lineHeightOf(style),
      inkHeight: ink.offsetHeight,
    });
    seen.current.visible = next !== null;
    setBox((prev) => {
      if (prev === next) return prev;
      if (prev && next && prev.left === next.left && prev.top === next.top
        && prev.width === next.width && prev.height === next.height) return prev;
      return next;
    });
  }, [area, at, value]);

  /* THE TYPING REVEAL - see `BlockCaretHandle` for who calls it and when.
   *
   * THE END OF THE DRAFT IS EXACT WITHOUT THE MIRROR, and it is the register
   * the complaint lives in: a composer's caret is nearly always at the end,
   * and dictation's always is. Assigning `scrollHeight` lets the engine clamp
   * to the true bottom, which shows the last line box AND the padding under
   * it - the 3px of clipped descenders Chromium measured on 2026-08-22 were
   * exactly the difference between the engine's bar-deep reveal and this.
   *
   * A MID-DRAFT CARET USES THE MIRROR, through `revealScroll`'s minimal-move
   * arithmetic. The mirror is only trusted when its rendered index agrees with
   * the element's live selection: the dock's effect and this component commit
   * together on a keystroke, so they agree there, and a measurement taken
   * against a stale index refuses rather than scrolling to yesterday's caret -
   * the next edit re-arms it.
   *
   * THE REFUSALS ARE `caretShows`'s OWN, read live off the element: no
   * keyboard, a range selection, a disabled box. Each is a state with no
   * typing in it, and a reveal without typing is the yank this function's one
   * caller exists to prevent. */
  const reveal = useCallback(() => {
    const el = area.current;
    if (!el) return;
    const shows = caretShows({
      focused: document.activeElement === el,
      disabled: el.disabled,
      selectionStart: el.selectionStart,
      selectionEnd: el.selectionEnd,
    });
    if (!shows) { pendingReveal.current = false; return; }
    const caret = el.selectionEnd ?? 0;
    if (at !== caret || value !== el.value) {
      pendingReveal.current = true;
      return;
    }
    // Crossing the cap can add a scrollbar and change the mirror's wrapping.
    measure();
    pendingReveal.current = false;
    if (caret === el.value.length) {
      el.scrollTop = el.scrollHeight;
      syncOverlay.current?.();
      return;
    }
    const marker = markerRef.current;
    if (!marker || at !== caret) return;
    const style = window.getComputedStyle(el);
    const px = (v: string): number => {
      const n = Number.parseFloat(v);
      return Number.isFinite(n) ? n : 0;
    };
    const next = revealScroll({
      markerTop: marker.offsetTop,
      lineHeight: lineHeightOf(style),
      inkHeight: inkRef.current?.offsetHeight ?? 0,
      // The scroll window is the padding box, so the border stays out of this
      // offset - see `RevealGeometry`.
      padTop: px(style.paddingTop),
      scrollTop: el.scrollTop,
      clientHeight: el.clientHeight,
    });
    if (next !== null) el.scrollTop = next;
    syncOverlay.current?.();
  }, [area, at, value, measure]);

  const settle = useCallback(() => {
    const el = area.current;
    const last = seen.current;
    if (el && last && last.at === at && last.value === value && last.width === el.clientWidth
      && last.height === el.clientHeight && last.left === el.scrollLeft && last.top === el.scrollTop) return;
    measure();
  }, [area, at, value, measure]);

  useImperativeHandle(handle, () => ({ reveal, settle, remeasure: measure }), [reveal, settle, measure]);

  /* Every gesture that can move a caret, and nothing that cannot.
   *
   * `selectionchange` is the one that catches everything the others miss -
   * arrow keys, a drag, an undo, a programmatic set - and it is on the DOCUMENT
   * because that is the only place it fires. The element listeners are what make
   * the caret exact rather than a frame late on the two gestures the operator
   * makes constantly: typing and scrolling. */
  useEffect(() => {
    const el = area.current;
    if (!el) return undefined;
    const onSelect = () => readState();
    const onEdit = () => { pendingReveal.current = true; readState(); };
    const onKey = () => { onEdit(); setRevealTick((tick) => tick + 1); };
    const onScroll = () => measure();
    el.addEventListener('focus', onSelect);
    el.addEventListener('blur', onSelect);
    el.addEventListener('input', onEdit);
    el.addEventListener('keyup', onKey);
    el.addEventListener('mouseup', onSelect);
    el.addEventListener('scroll', onScroll);
    document.addEventListener('selectionchange', onSelect);
    // A window resize rewraps the draft, which moves the caret without any
    // event of its own reaching the element.
    window.addEventListener('resize', onScroll);
    readState();
    return () => {
      el.removeEventListener('focus', onSelect);
      el.removeEventListener('blur', onSelect);
      el.removeEventListener('input', onEdit);
      el.removeEventListener('keyup', onKey);
      el.removeEventListener('mouseup', onSelect);
      el.removeEventListener('scroll', onScroll);
      document.removeEventListener('selectionchange', onSelect);
      window.removeEventListener('resize', onScroll);
    };
  }, [area, readState, measure]);

  /* Measured after the mirror has rendered with this draft and this index, and
   * BEFORE paint - a caret that lands one frame after the character it belongs
   * to is a caret that visibly lags typing. */
  useLayoutEffect(() => {
    measure();
    // A stale mirror must not consume an edit's reveal. Finish after its index commits.
    if (pendingReveal.current) { reveal(); measure(); }
  }, [measure, reveal, value, at, revealTick]);

  /* THE BLINK RESTARTS ON EVERY MOVE, which is the same rule `paintCaret` keeps
   * in TerminalPane: a keystroke must never land in the dark half of the cycle,
   * because a caret that is invisible at the moment it moves reads as a caret
   * that did not move. Assigning `animation` and forcing a reflow between is the
   * only way to restart a CSS animation. */
  useLayoutEffect(() => {
    const el = blockRef.current;
    if (!el) return;
    /* The animation list restarts by seeking to its start: no style write and no forced reflow. NOT cancel and play:
     * a script play() takes the play state away from the stylesheet, and the away rule (html[data-window-away]
     * pauses the block) would stop applying. Seeking leaves the stylesheet in charge. An engine without the list
     * (jsdom) keeps the old restart. */
    if (typeof el.getAnimations === 'function') {
      for (const animation of el.getAnimations()) animation.currentTime = 0;
      return;
    }
    el.style.animation = 'none';
    void el.offsetHeight;
    el.style.animation = '';
  }, [box?.left, box?.top]);

  return (
    <>
      {/* The mirror. `visibility: hidden` rather than `display: none` because it
          has to LAY OUT to be measured at all, and rather than `opacity: 0`
          because the contrast audit walks visible text: a hidden subtree is
          skipped, an opacity-0 one is not. `aria-hidden` keeps the duplicated
          draft out of the accessibility tree, where it would otherwise be read
          as a second copy of what the operator just typed. */}
      <span ref={mirrorRef} className={css.mirror} aria-hidden="true" data-dmux-caret="mirror">
        {at === null ? '' : value.slice(0, at)}
        {/* The tail lives INSIDE the marker, which is what makes the wrapping
            honest: the marker's own position is then decided by the same line
            breaking the textarea did, rather than by a zero-width box the layout
            can put on either side of a wrap.

            AN EMPTY TAIL STANDS IN AS U+2060 AND NOT AS A GLYPH, because the
            engine shapes ACROSS this boundary: a stand-in with an outline gets
            kerned against the last real character and drags the marker with it.
            It read `.` until 2026-08-16, and the caret at the end of a draft -
            which is where a composer's caret nearly always is - was drawn left
            of true by the size of that kern pair. See the measurement in the
            file header. WORD JOINER has no outline, no advance and no kern
            pairs, and unlike U+200B it is not a line-break opportunity, so the
            marker cannot be broken onto the next line either. */}
        <span ref={markerRef}>{(at === null ? '' : value.slice(at)) || WORD_JOINER}</span>
        {/* One cell, measured in the box's own face rather than assumed. The
            block is this wide everywhere, so the caret is the same shape at the
            end of a word as it is over an `i` - a console cell, which is the
            half of the hybrid a proportional face cannot supply by itself.
            THE NESTED SPAN IS THE SECOND MEASUREMENT and it is the one that
            stops the caret sitting two pixels low: the outer span is positioned,
            so it takes a whole line box, while the inner one is INLINE and takes
            the font's content area. The difference is the leading, and half of
            it is the gap between the marker's `offsetTop` and the top of the
            line the caret is actually on. See `CaretGeometry.inkHeight`. */}
        <span className={css.cell}><span ref={inkRef}>0</span></span>
      </span>

      {box && (
        <span
          ref={blockRef}
          className={css.block}
          style={{
            left: `${box.left}px`,
            top: `${box.top}px`,
            width: `${box.width}px`,
            height: `${box.height}px`,
          }}
          aria-hidden="true"
          data-dmux-caret="block"
        />
      )}
    </>
  );
});

export default BlockCaret;
