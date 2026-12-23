

import {
  useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode,
} from 'react';
import {
  keepSplitWidth, LANE_SPLIT, LANE_SPLIT_WORDS, splitMost, splitWidthKept, splitWithin, useSplitWidthKept,
} from '../../lib/laneStageSplit';
import { markEscapeSpent } from '../../lib/escapeLayer';
import { plainEscape } from '../../lib/keyMap';
import { useTip } from '../../lib/tips';
import css from './LaneSplit.module.css';

/** How far his pointer travels from the press, in points, before the press is a drag: under it a click and a double
 *  click move nothing and hide nothing. */
export const LANE_SPLIT_MOVE_LEAST = 2;
/** The most a drag waits for the page's picture before the page's place follows him anyway, in milliseconds. The piece's
 *  own wait is shorter (lib/browserStill `STAGE_WEB_STILL_WAIT_MS`); this one covers an ask that never settles. */
export const LANE_SPLIT_ASK_CAP_MS = 300;

export interface LaneSplitProps {
  /** The seat whose page stands beside its chat: the width he leaves is kept for it (lib/laneStageSplit). */
  seat: string;
  /** The piece's one sheet. */
  children: ReactNode;
  /** Asked once his drag starts moving, before the page's place moves (./LaneStage `StageSide.beforeSize`). */
  beforeSize?: () => Promise<unknown>;
  /** His drag is moving the page's place (true), or has ended (false). */
  onSizing?: (sizing: boolean) => void;
  /** Escape on the divider: the way back to the chat the sheet's own Escape takes. Absent: Escape is not taken here. */
  onEscape?: () => void;
}

/** The page's width now and the room it shares with the chat (the two widths together), read from the boxes themselves:
 *  the box and the chat's column beside it in the same row. Null while either is not laid out. */
function measureSplit(side: HTMLElement | null): { side: HTMLElement; width: number; room: number } | null {
  const chat = side?.parentElement?.querySelector<HTMLElement>(':scope > [data-lane-chat-column]') ?? null;
  if (side === null || chat === null) return null;
  const width = side.getBoundingClientRect().width;
  const room = width + chat.getBoundingClientRect().width;
  return width > 0 && room > 0 ? { side, width, room } : null;
}

/** One paint a frame, or the next task where the window has no frame clock (a test's). */
function nextFrame(cb: () => void): number {
  return typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame(cb) : window.setTimeout(cb, 16);
}

function cancelFrame(id: number): void {
  if (typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(id);
  else window.clearTimeout(id);
}

export default function LaneSplit({ seat, children, beforeSize, onSizing, onEscape }: LaneSplitProps): JSX.Element {
  const tip = useTip();
  const kept = useSplitWidthKept(seat);
  const sideRef = useRef<HTMLDivElement>(null);
  const edgeRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  /* The drag in hand, as what ends it; the latest asks and tells, read at the moment they are used. */
  const stopDrag = useRef<(() => void) | null>(null);
  const ask = useRef(beforeSize);
  ask.current = beforeSize;
  const tell = useRef(onSizing);
  tell.current = onSizing;
  /* The box goes (Escape, a narrower stage, another lane): a drag in hand ends where it stood. */
  useEffect(() => () => { stopDrag.current?.(); }, []);

  /* WHAT THE DIVIDER SAYS TO A SCREEN READER: the page's width, and its most in this room. Written on the node itself as
   * the box changes size, so a drag that moves it once a frame draws nothing again. */
  useLayoutEffect(() => {
    const side = sideRef.current;
    const edge = edgeRef.current;
    if (side === null || edge === null) return undefined;
    const say = (): void => {
      const now = measureSplit(side);
      if (now === null) return;
      edge.setAttribute('aria-valuenow', String(Math.round(now.width)));
      edge.setAttribute('aria-valuemax', String(splitMost(now.room)));
    };
    say();
    const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(say) : null;
    watch?.observe(side);
    window.addEventListener('resize', say);
    return () => { watch?.disconnect(); window.removeEventListener('resize', say); };
  }, [kept]);

  const onEdgeDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || stopDrag.current !== null) return;
    const start = measureSplit(sideRef.current);
    if (start === null) return;
    event.preventDefault();
    const { side, room } = start;
    const startWidth = Math.round(start.width);
    const handle = event.currentTarget;
    const pointer = event.pointerId;
    const from = event.clientX;
    let now = startWidth;
    let frame = 0;
    let live = true;
    /* 'pressed': no move yet; 'asking': the page's picture is on its way; 'moving': the page's place follows him. */
    let phase: 'pressed' | 'asking' | 'moving' = 'pressed';
    const paint = (): void => {
      frame = 0;
      side.style.setProperty('--lane-split-w', `${now}px`);
    };
    const soon = (): void => { if (frame === 0) frame = nextFrame(paint); };
    /* The width the box shows when nothing is painted by hand: his kept one, or half and half. */
    const showKept = (): void => {
      const was = splitWidthKept(seat);
      if (was === null) side.style.removeProperty('--lane-split-w');
      else side.style.setProperty('--lane-split-w', `${was}px`);
    };
    const end = (keep: boolean): void => {
      if (!live) return;
      live = false;
      stopDrag.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      handle.removeEventListener('lostpointercapture', onLost);
      if (frame !== 0) cancelFrame(frame);
      frame = 0;
      try { handle.releasePointerCapture?.(pointer); } catch { /* a pointer the page no longer holds */ }
      document.documentElement.removeAttribute('data-lane-split-resizing');
      /* A press that never moved keeps what was kept, so a click never fixes half and half in place. */
      if (keep && phase !== 'pressed' && now !== startWidth) {
        side.style.setProperty('--lane-split-w', `${now}px`);
        keepSplitWidth(seat, now);
      } else {
        showKept();
      }
      if (phase === 'moving') tell.current?.(false);
      setDragging(false);
    };
    /* Dragged left, the page widens: its width is where he started less how far right he has gone, inside the limits. */
    const follow = (x: number): void => { now = splitWithin(startWidth - (x - from), room); };
    const begin = (): void => {
      phase = 'asking';
      const go = (): void => {
        if (!live || phase !== 'asking') return;
        phase = 'moving';
        tell.current?.(true);
        soon();
      };
      let asked: Promise<unknown> | undefined;
      try {
        asked = ask.current?.();
      } catch {
        asked = undefined;
      }
      if (asked === undefined) {
        go();
        return;
      }
      const cap = window.setTimeout(go, LANE_SPLIT_ASK_CAP_MS);
      void Promise.resolve(asked).then(() => undefined, () => undefined).then(() => { window.clearTimeout(cap); go(); });
    };
    const onMove = (e: globalThis.PointerEvent): void => {
      if (e.pointerId !== pointer) return;
      /* Let go outside the window: the move after it carries no button, and the drag ends where it stood. */
      if ((e.buttons & 1) === 0) { end(true); return; }
      follow(e.clientX);
      if (phase === 'pressed') {
        if (Math.abs(e.clientX - from) < LANE_SPLIT_MOVE_LEAST) return;
        begin();
        return;
      }
      if (phase === 'moving') soon();
    };
    const onUp = (e: globalThis.PointerEvent): void => {
      if (e.pointerId !== pointer) return;
      follow(e.clientX);
      end(true);
    };
    const onCancel = (e: globalThis.PointerEvent): void => { if (e.pointerId === pointer) end(false); };
    const onLost = (): void => { end(true); };
    stopDrag.current = () => { end(false); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    try { handle.setPointerCapture?.(pointer); } catch { /* the window listeners still carry the gesture */ }
    handle.addEventListener('lostpointercapture', onLost);
    document.documentElement.setAttribute('data-lane-split-resizing', '');
    setDragging(true);
  };

  /* THE KEYS ON THE DIVIDER: an arrow moves it a step the way it points (left widens the page), Home takes the page to its
   * narrowest and End to its widest; each is kept as a drag is. Escape is the way back to the chat. */
  const onEdgeKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (onEscape !== undefined && plainEscape(event.nativeEvent) && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      markEscapeSpent();
      onEscape();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const step = event.key === 'ArrowLeft' ? LANE_SPLIT.step : event.key === 'ArrowRight' ? -LANE_SPLIT.step : 0;
    if (step === 0 && event.key !== 'Home' && event.key !== 'End') return;
    const now = measureSplit(sideRef.current);
    if (now === null) return;
    event.preventDefault();
    keepSplitWidth(seat, event.key === 'Home' ? LANE_SPLIT.pageLeast
      : event.key === 'End' ? splitMost(now.room)
        : splitWithin(now.width + step, now.room));
  };

  const width = kept === null ? undefined : ({ '--lane-split-w': `${kept}px` } as CSSProperties);
  return (
    <div ref={sideRef} className={css.side} data-lane-split-side="" style={width}>
      <div
        ref={edgeRef}
        className={css.edge}
        data-lane-split-edge={dragging ? 'dragging' : ''}
        role="separator"
        aria-orientation="vertical"
        aria-label={LANE_SPLIT_WORDS.edge}
        aria-valuemin={LANE_SPLIT.pageLeast}
        tabIndex={0}
        data-tip={tip(LANE_SPLIT_WORDS.edgeTip)}
        onPointerDown={onEdgeDown}
        onDoubleClick={() => { keepSplitWidth(seat, null); }}
        onKeyDown={onEdgeKey}
      />
      {children}
    </div>
  );
}
