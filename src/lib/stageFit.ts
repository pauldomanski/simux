


/** The least height a frame is ever given, so a tiny pane still shows a picture
 *  rather than a sliver. Below this the pane scrolls, which is honest. */
export const STAGE_MIN_HEIGHT = 160;

/** Breathing room between the stage and the pane's edges, in pixels. */
export const STAGE_GUTTER = 16;

export interface StageFitInput {
  /** The pane's visible height: the scrolling ancestor's clientHeight. */
  pane: number;
  /** Everything that must be visible together with the frame, frame excluded. */
  furniture: number;
  /** The width the frame may use. */
  width: number;
  /** The media's own width over height. */
  ratio: number;
}

export interface StageFit {
  width: number;
  height: number;
}

/** The frame's box, or null when the layout has not been measured (no layout
 *  engine, or a pane with no height yet). */
export function fitStage({ pane, furniture, width, ratio }: StageFitInput): StageFit | null {
  if (!(pane > 0) || !(width > 0) || !(ratio > 0) || !Number.isFinite(ratio)) return null;
  const tallest = Math.max(STAGE_MIN_HEIGHT, Math.floor(pane - furniture - STAGE_GUTTER));
  const w = Math.min(width, tallest * ratio);
  return { width: Math.floor(w), height: Math.floor(w / ratio) };
}

/** The nearest ancestor that scrolls, which is the pane the stage must fit. */
export function scrollingPane(node: HTMLElement | null): HTMLElement | null {
  let at = node?.parentElement ?? null;
  while (at !== null) {
    if (at.hasAttribute('data-stage-pane')) return at;
    const style = typeof getComputedStyle === 'function' ? getComputedStyle(at) : null;
    const overflow = style?.overflowY ?? '';
    if (overflow === 'auto' || overflow === 'scroll') return at;
    at = at.parentElement;
  }
  return null;
}

/** The four boxes the card measure reads, as getBoundingClientRect reports them. */
export interface StageBoxes {
  /** The whole card, header to send. */
  card: Pick<DOMRect, 'height'>;
  /** The stage: the frame's row and whatever stands with it. */
  stage: Pick<DOMRect, 'height'>;
  /** The row the frame stands in, which is the frame's own height. */
  row: Pick<DOMRect, 'top' | 'bottom' | 'height'>;
  /** The caption and keys when they are the row's sibling, or null when they
   *  stand inside the row (the tab). */
  side: Pick<DOMRect, 'top'> | null;
  /** THE COLUMN BESIDE THE FRAME, top of its caption to the foot of its strip,
   *  when it stands beside the frame. Absent where nothing measured it. */
  column?: Pick<DOMRect, 'height'> | null;
}

/**
 * EVERYTHING ON THE CARD THAT IS NOT THE FRAME (2026-09-25).
 *
 * The card outside the stage is always paid for. Inside the stage, what stands
 * UNDER the frame (caption, keys, strip) is paid for too; what stands BESIDE it
 * (a wide card, where the verdict sits at the frame's side as it does in a tab)
 * costs no height at all. Paying for a column beside the frame as if it were
 * under it would shrink the frame on every measure until it hit the floor, so
 * "beside" is read off the real boxes: the side begins above the frame's
 * bottom edge.
 */
export function stageFurniture({ card, stage, row, side, column }: StageBoxes): number {
  const outside = card.height - stage.height;
  const beside = side !== null && side.top < row.bottom - 1;
  if (!beside) return outside + stage.height - row.height;
  /* BESIDE, WHAT STANDS UNDER BOTH (the tally) is still paid: the stage less
   * the taller of the frame and its column. */
  const tall = Math.max(row.height, column?.height ?? stage.height);
  return outside + Math.max(0, stage.height - tall);
}

/**
 * HOW FAR THE COLUMN BESIDE THE FRAME RUNS PAST THE ROOM (2026-09-25).
 *
 * A column beside the frame costs no height only while it is no taller than
 * the room the frame is given. The hub press of the Initech card at 16:4xZ
 * measured the other case: the frame had shrunk, and the column (caption, size
 * line, three doors, Pass and Fail, and a strip wrapped to two rows with a
 * Finder and a Save under every thumbnail) still set the card's height, 289
 * points past his pane. Shrinking the frame cannot pay for that, so this
 * reports it, and the stage folds the column's doors away while it is over.
 * Zero when the column fits.
 */
export function columnOverrun({ pane, furniture, column }: { pane: number; furniture: number; column: number }): number {
  if (!(pane > 0) || !(column > 0)) return 0;
  return Math.max(0, Math.ceil(column - (pane - furniture - STAGE_GUTTER)));
}
