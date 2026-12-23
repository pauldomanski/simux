


/**
 * WHICH CODE PATH ASKED. A frozen table rather than free text: a cause is
 * written at a dozen call sites and read by arithmetic, so a mistyped one has
 * to fail the typecheck rather than quietly become its own category.
 */
export const RESIZE_CAUSE = {
  /** The first fit after this pane's own PTY answered the spawn. */
  firstAttach: 'firstAttach',
  /** A fit on binding a terminal that already existed: a tab switch, or any
   *  remount that hands a parked terminal back to a frame. */
  rebind: 'rebind',
  /** The frame's own box moved and the ResizeObserver said so. In a real
   *  window that is a drag, a split, a close or a dock that changed height;
   *  {@link LayoutIntent} carries which of those it was. */
  frameObserver: 'frameObserver',
  /** The operator changed the terminal type size. */
  fontScale: 'fontScale',
  /** The mono face finished loading and the pane refit onto real cell metrics. */
  fontSettle: 'fontSettle',
  /** The composer dock published a new top edge. */
  dockChange: 'dockChange',
  /** A scan of this pane's own grid ran the overgrow damper. */
  veilScan: 'veilScan',
  /** The global veil setting or another pane's scan bumped the veil version. */
  veilChange: 'veilChange',
  /** The pane lock's wake-up timer landed a decision it was holding. */
  lockWake: 'lockWake',
  /** The lane's tmux window is taller than this grid and no client can shrink
   *  it, so the grid is raised to it. See `remoteGridFloor`. */
  windowDemand: 'windowDemand',
  /** The operator revealed a Codex transcript, which repaints the pane. */
  transcriptReveal: 'transcriptReveal',
  /** A caller that has not been given a cause. Every one of these is a hole in
   *  the instrument, so the report names them rather than hiding them. */
  unattributed: 'unattributed',
} as const;

export type ResizeCause = (typeof RESIZE_CAUSE)[keyof typeof RESIZE_CAUSE];

/**
 * WHAT THE OPERATOR DID, when the app knows. The observer cannot tell a split
 * from a drag by itself: both reach it as one box that moved. The actions that
 * DO know say so here, and the next asks carry it.
 */
export const LAYOUT_INTENT = {
  none: 'none',
  windowResize: 'windowResize',
  paneSplit: 'paneSplit',
  paneClose: 'paneClose',
  tabSwitch: 'tabSwitch',
  tabOpen: 'tabOpen',
  dockHeight: 'dockHeight',
} as const;

export type LayoutIntent = (typeof LAYOUT_INTENT)[keyof typeof LAYOUT_INTENT];

/** One ask, whether or not it reached the child. */
export interface ResizeAsk {
  /** Monotonic milliseconds since the page loaded, so two asks can be ordered
   *  and their gap measured without a wall clock that can step. */
  at: number;
  ptyId: string;
  cause: ResizeCause;
  intent: LayoutIntent;
  /** The geometry the child was last TOLD. 0 before it has been told any. */
  fromCols: number;
  fromRows: number;
  /** The geometry this ask wanted. */
  toCols: number;
  toRows: number;
  /** Did it reach the child? False means the choke point refused it. */
  sent: boolean;
}

let armed = false;
let intent: LayoutIntent = LAYOUT_INTENT.none;
let asks: ResizeAsk[] = [];

/** A run of a few thousand keystrokes must not grow the heap without bound.
 *  Oldest first, the same bargain scrollback makes. */
const LIMIT = 20_000;

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Arm the ledger and throw away whatever the last run recorded. */
export function startResizeLog(): void {
  asks = [];
  intent = LAYOUT_INTENT.none;
  armed = true;
}

export function stopResizeLog(): void {
  armed = false;
}

export function resizeLogArmed(): boolean {
  return armed;
}

/** Everything recorded since the last {@link startResizeLog}. */
export function resizeLog(): readonly ResizeAsk[] {
  return asks;
}

/**
 * The operator act the next asks belong to. It stays in force until something
 * else replaces it, because a layout settle can take several frames and every
 * ask inside it belongs to the same act.
 */
export function noteLayoutIntent(next: LayoutIntent): void {
  if (!armed) return;
  intent = next;
}

/**
 * ONE ASK. Positional arguments on purpose: an options object would allocate
 * at the call site on every fit whether or not anything is listening, and this
 * call stands beside the app's only PTY resize.
 */
export function recordResizeAsk(
  ptyId: string,
  cause: ResizeCause,
  fromCols: number,
  fromRows: number,
  toCols: number,
  toRows: number,
  sent: boolean,
): void {
  if (!armed) return;
  asks.push({ at: now(), ptyId, cause, intent, fromCols, fromRows, toCols, toRows, sent });
  if (asks.length > LIMIT) asks.shift();
}

/** Asks whose wanted size is the size the child already had. Pure waste: every
 *  one of them would make a remote TUI repaint for no change. */
export function noopAsks(log: readonly ResizeAsk[] = asks): readonly ResizeAsk[] {
  return log.filter((a) => a.toCols === a.fromCols && a.toRows === a.fromRows);
}

/** How many asks each cause accounts for, sent and refused counted apart. */
export function byCause(
  log: readonly ResizeAsk[] = asks,
): Record<string, { sent: number; refused: number }> {
  const out: Record<string, { sent: number; refused: number }> = {};
  for (const a of log) {
    const slot = out[a.cause] ?? { sent: 0, refused: 0 };
    if (a.sent) slot.sent += 1;
    else slot.refused += 1;
    out[a.cause] = slot;
  }
  return out;
}

/* The devtools handle. One property assignment at module load and nothing
 * else; the ledger itself stays off until something calls start. */
if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).dmuxResizeLog = {
    start: startResizeLog,
    stop: stopResizeLog,
    take: resizeLog,
    noops: noopAsks,
    byCause,
  };
  try {
    if (window.localStorage?.getItem('dmux.resizeLog') === '1') startResizeLog();
  } catch {
    // A window that refuses storage is a window that does not want the ledger.
  }
}
