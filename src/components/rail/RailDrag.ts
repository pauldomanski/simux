


import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { LIFT_PX, SETTLE_MS, type RowDress } from './RowReorder';

export type { RowDress };

/** One row the gesture knows: a project (top level or inside a folder) or a folder. */
export interface RailRow {
  /** "p:<project id>" or "f:<folder id>". */
  key: string;
  /** The folder id a project sits in, or null on the top level. A folder is always null. */
  container: string | null;
  kind: 'project' | 'folder';
  /** A folder that is folded draws no body. */
  folded?: boolean;
}

/** Where a release would put the thing in the air. */
export type RailDrop =
  | { kind: 'project-into'; folder: string; before: string | null }
  | { kind: 'project-top'; before: string | null }
  | { kind: 'folder-top'; before: string | null };

/** What the rail draws while a thing is in the air. */
export interface RailAim {
  drop: RailDrop;
  /** The folder whose line wears the selection ring: a release now goes inside it. */
  ring: string | null;
  /** The 1.5 px clay line, in viewport coordinates: where a release now lands. */
  line: { y: number; x: number; w: number } | null;
  /** The top level's gap index, RowReorder's reading (the list as it stood before the row left it), or null when the
   *  release is aimed into a folder. */
  gap: number | null;
}

export interface RailSnapRow extends RailRow {
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** A folder's own line (without its body), when it has one. */
  lineTop?: number;
  lineBottom?: number;
}

export interface RailSnapshot {
  rows: RailSnapRow[];
  bounds: { top: number; bottom: number; left: number; right: number };
}

/** The share of a folder's line that is "in front of" or "after" it rather than "into" it. */
const EDGE = 0.25;

/**
 * The target for a pointer position, or null when the pointer is outside the list. Pure.
 *
 * `drag` is the key in the air. The top level is read as RowReorder reads a list: the first row whose midpoint lies past
 * the pointer names the gap in front of it, past every midpoint is the end. The dragged row stays in that reading (it
 * holds its own slot), and a drop in front of itself is where it already stands. What is new is only a PROJECT over an
 * open or folded FOLDER: the middle of the folder's line is "into" it, and the body of an open folder reads its own rows.
 */
export function aimAt(x: number, y: number, snap: RailSnapshot, drag: { key: string; kind: 'project' | 'folder' }): RailAim | null {
  const { bounds } = snap;
  if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;

  const allTop = snap.rows.filter((r) => r.container === null);
  const topDrop = (before: string | null): RailDrop => (drag.kind === 'folder'
    ? { kind: 'folder-top', before } : { kind: 'project-top', before });
  const wide = (r: RailSnapRow, inset: number) => ({ x: r.left + 4 + inset, w: Math.max(0, r.right - r.left - 8 - inset) });
  if (allTop.length === 0) return { drop: topDrop(null), ring: null, line: null, gap: null };

  if (drag.kind === 'project') {
    /* The top level entry under the pointer, other than the one in the air. */
    const under = allTop.find((r) => r.key !== drag.key && y < r.bottom);
    if (under && under.kind === 'folder') {
      const lt = under.lineTop ?? under.top;
      const lb = under.lineBottom ?? Math.min(under.bottom, under.top + 22);
      const id = under.key.slice(2);
      if (y >= lt && y <= lb) {
        const t = (y - lt) / Math.max(1, lb - lt);
        const edge = t < EDGE || (t > 1 - EDGE && under.folded === true);
        if (!edge) return { drop: { kind: 'project-into', folder: id, before: null }, ring: id, line: null, gap: null };
      } else if (y > lb) {
        /* Inside the open folder's body: between its rows, or at its end. */
        const inner = snap.rows.filter((c) => c.container === id && c.key !== drag.key);
        const j = inner.findIndex((c) => y < (c.top + c.bottom) / 2);
        const yy = j === -1
          ? (inner.length > 0 ? inner[inner.length - 1].bottom + 1 : lb + 1)
          : inner[j].top - 1;
        const ref = inner[Math.max(0, j === -1 ? inner.length - 1 : j)] ?? under;
        return {
          drop: { kind: 'project-into', folder: id, before: j === -1 ? null : inner[j].key.slice(2) },
          ring: null,
          line: { y: yy, ...wide(ref, ref === under ? 20 : 0) },
          gap: null,
        };
      }
    }
  }

  /* The top level, RowReorder's reading: the first midpoint past the pointer names the gap. */
  let g = allTop.findIndex((r) => y < (r.top + r.bottom) / 2);
  if (g === -1) g = allTop.length;
  const ref = allTop[Math.min(g, allTop.length - 1)];
  const lineY = g === 0 ? allTop[0].top - 1
    : g >= allTop.length ? allTop[allTop.length - 1].bottom + 1
      : (allTop[g - 1].bottom + allTop[g].top) / 2;
  return { drop: topDrop(allTop[g]?.key ?? null), ring: null, line: { y: lineY, ...wide(ref, 0) }, gap: g };
}

type Phase =
  | { kind: 'armed'; key: string; x: number; y: number; pointerId: number }
  | {
      kind: 'lifted';
      key: string;
      x: number;
      y: number;
      pointerId: number;
      dy: number;
      aim: RailAim | null;
      snap: RailSnapshot;
    }
  | { kind: 'settling'; key: string };

export interface RailDragSpec {
  /** The rows as rendered, in render order. */
  rows: RailRow[];
  /** False while anything makes the rows on screen a subset of the estate (a search). Nothing arms. */
  enabled: boolean;
  dress: RowDress;
  /** The release: the key in the air and where it goes. Called only for a release inside the list. */
  onDrop: (key: string, drop: RailDrop) => void;
}

export interface RailHold {
  'data-lift'?: 'true';
  ref: (el: HTMLDivElement | null) => void;
  className?: string;
  style?: CSSProperties;
}

export interface RailGrip {
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  onClickCapture: (e: ReactMouseEvent<HTMLElement>) => void;
}

export interface RailDrag {
  hold: (key: string) => RailHold;
  grip: (key: string) => RailGrip;
  list: { ref: (el: HTMLDivElement | null) => void };
  /** What to draw while a thing is in the air; null otherwise. */
  aim: RailAim | null;
  /** The key in the air, or null. */
  lifted: string | null;
}

export function useRailDrag(spec: RailDragSpec): RailDrag {
  const { dress, enabled } = spec;
  const [phase, setPhase] = useState<Phase | null>(null);
  const phaseRef = useRef<Phase | null>(null);
  phaseRef.current = phase;
  const rowsRef = useRef(spec.rows);
  rowsRef.current = spec.rows;
  const dropRef = useRef(spec.onDrop);
  dropRef.current = spec.onDrop;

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
      try {
        holds.current.get(p.key)?.releasePointerCapture?.(p.pointerId);
      } catch {
        /* Nothing to release (jsdom, or a pointer the browser already let go). */
      }
    };

    const settle = (p: Extract<Phase, { kind: 'lifted' }>) => {
      release(p);
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        setPhase(null);
        return;
      }
      setPhase({ kind: 'settling', key: p.key });
      settleTimer.current = window.setTimeout(() => {
        settleTimer.current = undefined;
        setPhase(null);
      }, SETTLE_MS);
    };

    const kindOf = (key: string): 'project' | 'folder' => (key.startsWith('f:') ? 'folder' : 'project');

    const lift = (p: Extract<Phase, { kind: 'armed' }>, x: number, y: number) => {
      const el = holds.current.get(p.key);
      const list = listEl.current;
      if (!el || !list) {
        setPhase(null);
        return;
      }
      try {
        el.setPointerCapture?.(p.pointerId);
      } catch {
        /* The window listeners still carry the gesture. */
      }
      const rows: RailSnapRow[] = [];
      for (const row of rowsRef.current) {
        const w = holds.current.get(row.key);
        if (!w) continue;
        /* A folder in the air takes its body with it: its projects are not targets for it. */
        if (kindOf(p.key) === 'folder' && row.container === p.key.slice(2)) continue;
        const r = w.getBoundingClientRect();
        const snapRow: RailSnapRow = { ...row, top: r.top, bottom: r.bottom, left: r.left, right: r.right };
        if (row.kind === 'folder') {
          const line = w.querySelector<HTMLElement>('[data-folder-line]');
          if (line) {
            const lr = line.getBoundingClientRect();
            snapRow.lineTop = lr.top;
            snapRow.lineBottom = lr.bottom;
          }
        }
        rows.push(snapRow);
      }
      const lr = list.getBoundingClientRect();
      const snap: RailSnapshot = { rows, bounds: { top: lr.top, bottom: lr.bottom, left: lr.left, right: lr.right } };
      dragged.current = true;
      setPhase({
        kind: 'lifted',
        key: p.key,
        x: p.x,
        y: p.y,
        pointerId: p.pointerId,
        dy: y - p.y,
        aim: aimAt(x, y, snap, { key: p.key, kind: kindOf(p.key) }),
        snap,
      });
    };

    const onMove = (e: PointerEvent) => {
      const p = phaseRef.current;
      if (!p || p.kind === 'settling' || e.pointerId !== p.pointerId) return;
      if (p.kind === 'armed') {
        /* The button must still be held: a press that armed below the threshold and released outside the app is a
         * click, not a lift (RowReorder, Codex gate round). */
        if ((e.buttons & 1) === 0) {
          setPhase(null);
          return;
        }
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= LIFT_PX) return;
        lift(p, e.clientX, e.clientY);
        return;
      }
      if ((e.buttons & 1) === 0) {
        settle(p);
        return;
      }
      setPhase({
        ...p,
        dy: e.clientY - p.y,
        aim: aimAt(e.clientX, e.clientY, p.snap, { key: p.key, kind: kindOf(p.key) }),
      });
    };

    const onUp = (e: PointerEvent) => {
      const p = phaseRef.current;
      if (!p || p.kind === 'settling' || e.pointerId !== p.pointerId) return;
      if (p.kind === 'armed') {
        setPhase(null);
        return;
      }
      /* THE RELEASE POINT DECIDES, never a cached aim. */
      const aim = aimAt(e.clientX, e.clientY, p.snap, { key: p.key, kind: kindOf(p.key) });
      if (aim === null) {
        settle(p);
        return;
      }
      dropRef.current(p.key, aim.drop);
      release(p);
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
  }, [active]);

  const hold = (key: string): RailHold => {
    const out: RailHold = {
      ref: (el) => {
        if (el) holds.current.set(key, el);
        else holds.current.delete(key);
      },
    };
    if (phase && phase.kind === 'lifted' && phase.key === key) {
      out['data-lift'] = 'true';
      out.className = dress.lift;
      out.style = { transform: `translateY(${phase.dy}px)` };
    } else if (phase && phase.kind === 'settling' && phase.key === key) {
      out['data-lift'] = 'true';
      out.className = `${dress.lift} ${dress.glide}`;
      out.style = { transform: 'translateY(0px)' };
    }
    return out;
  };

  const grip = (key: string): RailGrip => ({
    onPointerDown: (e) => {
      dragged.current = false;
      if (!enabled) return;
      if (e.button !== 0) return;
      const p = phaseRef.current;
      if (p !== null && p.kind !== 'settling') return;
      clearSettleTimer();
      setPhase({ kind: 'armed', key, x: e.clientX, y: e.clientY, pointerId: e.pointerId });
    },
    onClickCapture: (e) => {
      if (!dragged.current) return;
      dragged.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  });

  return {
    hold,
    grip,
    list: {
      ref: (el) => {
        listEl.current = el;
      },
    },
    aim: phase && phase.kind === 'lifted' ? phase.aim : null,
    lifted: phase && phase.kind !== 'armed' ? phase.key : null,
  };
}
