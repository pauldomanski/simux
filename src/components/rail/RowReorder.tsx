


import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

/** How far the pointer must travel with the button held before the row lifts.
 *  Strictly greater-than, so a hand that wobbles exactly this much still
 *  clicks. */
export const LIFT_PX = 6;

/** How long a cancelled row takes to settle home. The CSS transition is
 *  --dur-glide (0.12s, tokens.css); this timer runs a shade past it so the dress never drops mid
 *  glide. Under reduced motion the timer is not used at all. */
export const SETTLE_MS = 140;

interface Bounds {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

type Phase =
  /** A press that has not yet travelled LIFT_PX. Releasing here is a click. */
  | {
      kind: 'armed';
      id: string;
      x: number;
      y: number;
      pointerId: number;
    }
  /** The drag proper: the row in the air, its origin index, the pointer's
   *  vertical travel, the gap under it (null while the pointer is outside
   *  this list), and the geometry snapshotted at lift. */
  | {
      kind: 'lifted';
      id: string;
      from: number;
      x: number;
      y: number;
      pointerId: number;
      dy: number;
      gap: number | null;
      step: number;
      mids: number[];
      bounds: Bounds;
    }
  /** A cancelled row gliding home. Nothing places from here. */
  | { kind: 'settling'; id: string };

/** The three classes a caller's own stylesheet gives the gesture. Passed in
 *  rather than imported here because the dress is not shared: a seat lifts on
 *  its 9px radius and a project module on its 13px one. */
export interface RowDress {
  /** The row in the air. */
  lift: string;
  /** Every other row while a drag is live. */
  part: string;
  /** Worn WITH `lift` by a cancelled row gliding home. */
  glide: string;
}

/** What the WRAPPER around the row at one index wears. The wrapper is the
 *  gesture's own element, so the row itself keeps its dress and its handlers
 *  exactly as every other mount of it has them. */
export interface RowHold {
  /** Present on the wrapper of the row in the air. */
  'data-lift'?: 'true';
  ref: (el: HTMLDivElement | null) => void;
  className?: string;
  style?: CSSProperties;
}

/** What the element the operator PRESSES wears. Spread onto the wrapper for a
 *  list whose rows are their own grip, and onto one child for a list whose rows
 *  contain other gestures. */
export interface RowGrip {
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  onClickCapture: (e: ReactMouseEvent<HTMLElement>) => void;
}

export interface RowReorder {
  /** Wrapper props for the row with this id at this index. */
  hold: (id: string, index: number) => RowHold;
  /** Press props for that row's grip. */
  grip: (id: string) => RowGrip;
  /** What the LIST wears: its ref, for the bounds the gap lives inside, and
   *  the gap's index as a data attribute while one is open. */
  list: {
    ref: (el: HTMLDivElement | null) => void;
    'data-drag-gap'?: number;
  };
}

export interface ReorderSpec {
  /** The ids AS RENDERED, in render order. The search gate is what guarantees
   *  that whenever a drag can arm this is the full array, so an index into it
   *  is an index into the estate. */
  ids: string[];
  /** The list's own flex gap. A parted row steps by the lifted row's height
   *  plus this, so the opened slot is exactly one row deep. */
  gapPx: number;
  

  axis?: 'x' | 'y';
  /** False while anything makes an index into `ids` untrustworthy. Nothing
   *  arms. */
  enabled: boolean;
  dress: RowDress;
  /** Put the row with this id at this FINAL index. The store clamps and
   *  refuses on its own account. */
  place: (id: string, to: number) => void;
}

/** The insertion index for a pointer position, or null when the pointer is
 *  outside the list. First row midpoint past the pointer along the list's own
 *  axis names the gap; past every midpoint is the end. The ends clamp for
 *  free. */
function gapAt(
  x: number,
  y: number,
  mids: number[],
  bounds: Bounds,
  axis: 'x' | 'y',
): number | null {
  if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
  const along = axis === 'x' ? x : y;
  for (let i = 0; i < mids.length; i += 1) {
    if (along < mids[i]) return i;
  }
  return mids.length;
}

/** How far the row at `index` steps aside for a lifted row travelling from
 *  `from` toward `gap`. Rows between the origin and the gap shift one slot
 *  toward the origin; everything else, including the whole list whenever the
 *  gap is the origin's own slot, holds still.
 *
 *  ONE step for every parted row, and it is the LIFTED row's own height plus
 *  the gap, which is exactly right even when the rows are different heights:
 *  what the intervening rows are absorbing is the slot the lifted row vacates,
 *  and that slot is the lifted row's. A project module is as tall as the seats
 *  it holds, so this is load-bearing there and merely true for seats. */
function shiftFor(index: number, from: number, gap: number | null, step: number): number {
  if (gap === null) return 0;
  if (index > from && index < gap) return -step;
  if (index < from && index >= gap) return step;
  return 0;
}

/**
 * The whole gesture for ONE list.
 */
export function useRowReorder(spec: ReorderSpec): RowReorder {
  const { dress, enabled, gapPx } = spec;
  /* The list's axis, constant for a caller like its gap is. `dy` and the
   * transforms below run along it: the field keeps its name because it is
   * the travel along the DRAG axis, whichever that is. */
  const axis = spec.axis ?? 'y';
  const [phase, setPhase] = useState<Phase | null>(null);

  /* The window handlers read through refs so one subscription per gesture
   * phase sees every render's truth without re-attaching per move. */
  const phaseRef = useRef<Phase | null>(null);
  phaseRef.current = phase;
  const idsRef = useRef(spec.ids);
  idsRef.current = spec.ids;
  /* The placement, through a ref for the same reason and one more: an inline
   * arrow from the caller is a new function every render, and depending on it
   * would tear down and re-attach the window listeners on every pointermove. */
  const placeRef = useRef(spec.place);
  placeRef.current = spec.place;

  /* Wrapper elements by ROW ID, not index: indices shift the moment a place
   * lands, ids never do. */
  const holds = useRef(new Map<string, HTMLDivElement>());
  const listEl = useRef<HTMLDivElement | null>(null);

  

  const dragged = useRef(false);

  const settleTimer = useRef<number | undefined>(undefined);
  const clearSettleTimer = () => {
    if (settleTimer.current !== undefined) {
      window.clearTimeout(settleTimer.current);
      settleTimer.current = undefined;
    }
  };
  useEffect(() => clearSettleTimer, []);

  const active = phase !== null && phase.kind !== 'settling';

  useEffect(() => {
    if (!active) return undefined;

    const release = (p: Extract<Phase, { kind: 'lifted' }>) => {
      /* Guarded twice over: jsdom has no pointer capture, and a pointer the
       * browser already released throws on a second release. Neither refusal
       * matters; the window listeners are the delivery path. */
      try {
        holds.current.get(p.id)?.releasePointerCapture?.(p.pointerId);
      } catch {
        /* Nothing to release. */
      }
    };

    const settle = (p: Extract<Phase, { kind: 'lifted' }>) => {
      release(p);
      /* The caret blink law, TerminalPane: reduced motion drops the glide,
       * not the outcome. The row is home either way; only the 0.12s of
       * travel is skipped. */
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (still) {
        setPhase(null);
        return;
      }
      setPhase({ kind: 'settling', id: p.id });
      settleTimer.current = window.setTimeout(() => {
        settleTimer.current = undefined;
        setPhase(null);
      }, SETTLE_MS);
    };

    const lift = (p: Extract<Phase, { kind: 'armed' }>, x: number, y: number) => {
      const el = holds.current.get(p.id);
      const list = listEl.current;
      const from = idsRef.current.indexOf(p.id);
      if (!el || !list || from === -1) {
        setPhase(null);
        return;
      }
      try {
        el.setPointerCapture?.(p.pointerId);
      } catch {
        /* jsdom, or a synthetic pointer id the browser never issued. The
         * window listeners still carry the gesture; capture only adds the
         * guarantee that a pointer dragged out of the window keeps
         * reporting. */
      }
      /* The geometry snapshot: every row's midpoint and the list's bounds,
       * measured once while nothing has moved. */
      const mids: number[] = [];
      for (const id of idsRef.current) {
        const w = holds.current.get(id);
        if (!w) {
          setPhase(null);
          return;
        }
        const r = w.getBoundingClientRect();
        mids.push(axis === 'x' ? r.left + r.width / 2 : r.top + r.height / 2);
      }
      const lr = list.getBoundingClientRect();
      const bounds = { top: lr.top, bottom: lr.bottom, left: lr.left, right: lr.right };
      const lifted = el.getBoundingClientRect();
      const step = (axis === 'x' ? lifted.width : lifted.height) + gapPx;
      dragged.current = true;
      setPhase({
        kind: 'lifted',
        id: p.id,
        from,
        x: p.x,
        y: p.y,
        pointerId: p.pointerId,
        dy: axis === 'x' ? x - p.x : y - p.y,
        gap: gapAt(x, y, mids, bounds, axis),
        step,
        mids,
        bounds,
      });
    };

    const onMove = (e: PointerEvent) => {
      const p = phaseRef.current;
      if (!p || p.kind === 'settling' || e.pointerId !== p.pointerId) return;
      if (p.kind === 'armed') {
        /* THE BUTTON MUST STILL BE HELD, and the distance alone cannot prove
         * it: a press can arm below the threshold, release outside the app
         * before any capture exists, and re-enter with no button down; the
         * next drift past 6px then lifted a row nothing could ever settle,
         * and a later click PLACED the stale lift (Codex gate round, P1-1).
         * A buttonless move while armed is that exact ghost, so it disarms
         * rather than lifts, and the press reads as the click it was. */
        if ((e.buttons & 1) === 0) {
          setPhase(null);
          return;
        }
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= LIFT_PX) return;
        lift(p, e.clientX, e.clientY);
        return;
      }
      /* THE SAME BUTTON LAW AFTER THE LIFT (gate round 2, P1): a lifted drag
       * whose primary button is gone is a drag whose pointerup was LOST (a
       * release outside the window, a lost capture), and every event that
       * arrives after it belongs to some other gesture. Holding the lift
       * open let a later unrelated click PLACE the stale row; settling home
       * is the only honest end a lost release leaves. */
      if ((e.buttons & 1) === 0) {
        settle(p);
        return;
      }
      setPhase({
        ...p,
        dy: axis === 'x' ? e.clientX - p.x : e.clientY - p.y,
        gap: gapAt(e.clientX, e.clientY, p.mids, p.bounds, axis),
      });
    };

    const onUp = (e: PointerEvent) => {
      const p = phaseRef.current;
      if (!p || p.kind === 'settling' || e.pointerId !== p.pointerId) return;
      if (p.kind === 'armed') {
        /* A click. Nothing was captured and nothing prevented, so the row's
         * own handler fires exactly as it always has. */
        setPhase(null);
        return;
      }
      /* THE RELEASE POINT DECIDES, never a cached gap: the last pointermove
       * before a release is not guaranteed (a release outside the list can
       * arrive with no final outside move, and an inside release can follow
       * a stale outside gap), so the gap is recomputed from the release's
       * own coordinates (Codex gate round, P1-2). */
      const gap = gapAt(e.clientX, e.clientY, p.mids, p.bounds, axis);
      if (gap === null) {
        /* Released outside the list: places NOTHING. */
        settle(p);
        return;
      }
      const from = idsRef.current.indexOf(p.id);
      /* `from` can only miss if the estate moved under the drag, in which
       * case there is nothing honest to do with the release. */
      if (from !== -1) placeRef.current(p.id, gap > from ? gap - 1 : gap);
      setPhase(null);
    };

    const onCancel = (e: PointerEvent) => {
      const p = phaseRef.current;
      if (!p || p.kind === 'settling' || e.pointerId !== p.pointerId) return;
      if (p.kind === 'armed') {
        setPhase(null);
        return;
      }
      settle(p);
    };

    /* ESCAPE CANCELS THE DRAG AND NOTHING ELSE (17 Nov 2026, ask 2828c8): taken in the capture phase and spent, so the
     * same press never also goes home (lib/escapeHome) and puts away a note he has open. */
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const p = phaseRef.current;
      if (!p || p.kind === 'settling') return;
      e.preventDefault();
      e.stopPropagation();
      if (p.kind === 'armed') {
        setPhase(null);
        return;
      }
      settle(p);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
    };
    /* `gapPx` and `axis` are constants of the caller and the refs carry
     * everything that is not. One subscription per gesture, attached at the
     * press and gone with the release. */
  }, [active, gapPx, axis]);

  const hold = (id: string, index: number): RowHold => {
    const out: RowHold = {
      ref: (el) => {
        if (el) holds.current.set(id, el);
        else holds.current.delete(id);
      },
    };
    const p = phase;
    const move = axis === 'x' ? 'translateX' : 'translateY';
    if (p && p.kind === 'lifted') {
      if (p.id === id) {
        out['data-lift'] = 'true';
        out.className = dress.lift;
        out.style = { transform: `${move}(${p.dy}px)` };
      } else {
        out.className = dress.part;
        out.style = { transform: `${move}(${shiftFor(index, p.from, p.gap, p.step)}px)` };
      }
    } else if (p && p.kind === 'settling') {
      if (p.id === id) {
        out['data-lift'] = 'true';
        out.className = `${dress.lift} ${dress.glide}`;
        out.style = { transform: `${move}(0px)` };
      } else {
        out.className = dress.part;
        out.style = { transform: `${move}(0px)` };
      }
    }
    return out;
  };

  const grip = (id: string): RowGrip => ({
    onPointerDown: (e) => {
      /* Every fresh press clears the click-eater before the gate can
       * refuse, so a stale flag from a drag whose click never arrived
       * cannot eat an honest click later. */
      dragged.current = false;
      if (!enabled) return;
      if (e.button !== 0) return;
      const p = phaseRef.current;
      if (p !== null && p.kind !== 'settling') return;
      clearSettleTimer();
      setPhase({
        kind: 'armed',
        id,
        x: e.clientX,
        y: e.clientY,
        pointerId: e.pointerId,
      });
    },
    onClickCapture: (e) => {
      if (!dragged.current) return;
      dragged.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  });

  const list: RowReorder['list'] = {
    ref: (el) => {
      listEl.current = el;
    },
  };
  if (phase && phase.kind === 'lifted' && phase.gap !== null) list['data-drag-gap'] = phase.gap;

  return { hold, grip, list };
}
