


import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { Agent } from '../../types/estate';
import { useStore } from '../../store/useStore';
import { useRowReorder } from './RowReorder';
import css from './SeatReorder.module.css';

/** The seat list's own flex gap, ProjectModule.module.css `.list`. */
const LIST_GAP_PX = 4;

/** Everything the WRAPPER around the row at one index wears. The wrapper is
 *  the gesture's own element, so the row itself keeps its dress and its
 *  handlers exactly as every other mount of AgentRow has them. */
export interface SeatRowHold {
  /** Wrapper identity, for the DOM and the tests. */
  'data-seat-hold': string;
  /** Present on the wrapper of the seat in the air. */
  'data-lift'?: 'true';
  ref: (el: HTMLDivElement | null) => void;
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onClickCapture: (e: ReactMouseEvent<HTMLDivElement>) => void;
  className?: string;
  style?: CSSProperties;
}

export interface SeatReorder {
  /** Wrapper props for the row at `index`. */
  row: (agent: Agent, index: number) => SeatRowHold;
  /** What the seat LIST wears: its ref, for the bounds the gap lives inside,
   *  and the gap's index as a data attribute while one is open. */
  list: {
    ref: (el: HTMLDivElement | null) => void;
    'data-drag-gap'?: number;
  };
}

/**
 * The gesture for ONE project's seat list.
 *
 * `agents` is the list as rendered. The search gate is what guarantees that
 * whenever a drag can arm this is the project's full array, so an index into
 * it is an index into the estate.
 */
/**
 * WHERE A DROP AMONG THE DRAWN ROWS LANDS IN THE WHOLE PROJECT (slim line 2: hidden lanes are not drawn). The drop
 * names an index among the rows on screen; the seat it lands on, read off those rows, is the place in the project's
 * full order, because a seat moved past a drawn neighbour takes that neighbour's place whichever way it moved. With
 * nothing hidden the two orders are one and the index is returned as it came.
 */
export function flowIndex(drawn: readonly Agent[], flow: readonly Agent[], to: number): number {
  if (drawn.length === flow.length && drawn.every((a, i) => flow[i]?.id === a.id)) return to;
  const target = drawn[Math.max(0, Math.min(drawn.length - 1, to))];
  if (!target) return to;
  const at = flow.findIndex((a) => a.id === target.id);
  return at === -1 ? to : at;
}

export function useSeatReorder(projectId: string, agents: Agent[], flow: Agent[] = agents): SeatReorder {
  const query = useStore((s) => s.query);
  const moveAgent = useStore((s) => s.moveAgent);
  const reorder = useRowReorder({
    ids: agents.map((a) => a.id),
    gapPx: LIST_GAP_PX,
    /* THE SEARCH GATE. `EstateRail` filters with the same trimmed test. */
    enabled: query.trim() === '',
    /* Named one by one rather than handed the whole module: a CSS module is an
       index signature, so a typo in one of these three would type as `string`
       and dress the row in nothing. */
    dress: { lift: css.lift, part: css.part, glide: css.glide },
    place: (id, to) => moveAgent(projectId, id, flowIndex(agents, flow, to)),
  });

  /* Hold and grip land on the SAME element here: a seat row has nothing
   * smaller inside it that drags, so pressing anywhere on the row is the
   * gesture. A project module is the other case, and it splits them. */
  const row = (agent: Agent, index: number): SeatRowHold => ({
    'data-seat-hold': agent.id,
    ...reorder.hold(agent.id, index),
    ...reorder.grip(agent.id),
  });

  return { row, list: reorder.list };
}
