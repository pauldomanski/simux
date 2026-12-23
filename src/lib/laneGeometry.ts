/* The lane's remote size acknowledgement (FW1, size ownership, 2026-08-18).
 *
 * THE INVARIANT THIS MODULE GUARDS is T = G: the shared tmux window (T) stands
 * at the same size as this pane's grid (G). When another client outvotes DMUX,
 * tmux keeps the window at the bigger size and shows the smaller DMUX client a
 * cursor-following viewport; the rows below it, the accounts bar among them,
 * never reach xterm's buffer, so no scanner change can recover them. The scan
 * stays honest; the geometry lies. The cure has two halves: the attach owns
 * the size (`online --own-size`, the estate wrapper's opt in voter mode), and
 * this module is the acknowledgement that the ownership actually held.
 *
 * THE READ IS A DEDICATED, LOW RATE CONTROL READING, never a capture-pane
 * poll: one ssh runs `tmux display-message` for the window's size and lists
 * the clients (`dmux_pty::lane_geometry`). It runs after a resize settles and
 * on a slow tick, because the renderer resizes optimistically and whether tmux
 * ADOPTED the size is a fact only the lane host holds.
 *
 * WHAT A MISMATCH DRIVES is the dock's own named state, one plain sentence in
 * the statusline slot (ComposerDock), never a silent wrong screen. It clips
 * nothing and resizes nothing: the veil already fails open on an unproven
 * tail, and the PTY is re-told its size by the pane's own resize path.
 *
 * TerminalPane is the only writer (it owns the grid and the resize events);
 * the dock is the reader. Same one-channel-and-a-version shape as lib/veil,
 * for the same stated reason: two readers of one fact with two copies of the
 * rules is how surfaces come to disagree.
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './pty';
import { noteBoot } from './bootJournal';
import { noteReclaimAnswer } from './linkHealth';
import { backgroundAllows, onBackgroundEnd } from './backgroundCadence';
import {
  driveAnswered, driveAsked, forgetOwnership, noteOwnership, paneOwnership,
  readSettled, resetOwnershipForTest, statusRows, windowFitRows, windowStandsAtGrid,
  type DriveAnswer, type GridSize, type WindowOwnership, type WindowStand,
} from './paneGeometry';

/** The pane's grid, re-exported from lib/paneGeometry where WINDOWOWNED moved
 *  it. It moved because the ownership rules are the LEAF of the two modules and
 *  the transport is the branch: paneGeometry may not import this file. Every
 *  caller that predates the move imports the type from exactly where it did. */
export type { GridSize } from './paneGeometry';

/** One attached client as tmux lists it, relayed for the mismatch tip. */
export interface LaneClientRead {
  width: number;
  height: number;
  /** tmux's own comma-joined flags string, `attached,focused,ignore-size` and
   *  friends. Possibly empty; relayed, never interpreted. */
  flags: string;
}

/** The transport's answer, read field by field. An absence is a first-class
 *  answer with the reason named, exactly as lib/laneIntel treats its files. */
export type GeometryFetch =
  | { kind: 'absent'; detail: string }
  | {
    kind: 'read';
    width: number;
    height: number;
    /** tmux's own word for the window local `window-size` option: `latest`,
     *  `largest`, `smallest` or `manual`. The only field on this read that says
     *  what the window will do NEXT rather than what it is doing now, and the
     *  one that lets `reclaimWanted` see a pin BEFORE it bites. Empty when the
     *  host did not answer it, which is no evidence. */
    windowSize: string;
    /** tmux's own id for the window this reading is about, `@N`, empty when the
     *  host did not answer it. The read targets the SESSION's current window and
     *  the estate's `system` lane has ten, so a later write that means this
     *  window has to name it rather than the session (WINDOWREPAIR, B2). */
    windowId: string;
    /** The session's `status` option in tmux's own word: `off`, `on`, or a row
     *  count. It is how many rows every window on this session is SHORTER than
     *  the client showing it, and without it a healthy window reads as a
     *  permanent mismatch. See `statusRows` in lib/paneGeometry. */
    status: string;
    /** This app's own mark on a window IT pinned, the window local `@dmux-pin`
     *  user option, empty on every window this app has not pinned. It is the one
     *  thing that tells this app's pin from a hand `resize-window` at the same
     *  size, which no client flag, no option and no number can. */
    pin: string;
    clients: LaneClientRead[];
  };

/** The wire shape `lane_geometry` answers (dmux_pty::LaneGeometry, serde). */
interface RawGeometry {
  kind?: string;
  detail?: string;
  width?: unknown;
  height?: unknown;
  windowSize?: unknown;
  windowId?: unknown;
  status?: unknown;
  pin?: unknown;
  window?: unknown;
  stand?: unknown;
  clients?: unknown;
}

/** A cell count off the wire: a positive integer or nothing. The refusal to
 *  coerce is the point; a zero-sized window is a claim this side must not
 *  mint out of a parse. */
function cells(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
}

/**
 * Ask the lane host what size the shared window stands at.
 *
 * NEVER THROWS, the same rule and the same reason as `fetchLaneIntel`: the
 * callers are fire-and-forget schedulers with nowhere to put a catch, and a
 * throw would surface as an unhandled rejection instead of a named absence.
 */
export async function fetchLaneGeometry(host: string, lane: string): Promise<GeometryFetch> {
  if (!isTauri()) return { kind: 'absent', detail: 'no estate link in the browser harness' };
  if (!lane) return { kind: 'absent', detail: 'no lane is selected' };
  let raw: RawGeometry;
  try {
    raw = await invoke<RawGeometry>('lane_geometry', { host, lane });
  } catch (err) {
    return { kind: 'absent', detail: err instanceof Error ? err.message : String(err) };
  }
  if (!raw || typeof raw !== 'object') {
    return { kind: 'absent', detail: 'the lane host answered in a shape this app cannot read' };
  }
  if (raw.kind === 'transportMissing') {
    return {
      kind: 'absent',
      detail: 'ssh is not installed on this Mac, so the lane host cannot be reached',
    };
  }
  if (raw.kind !== 'read') {
    return { kind: 'absent', detail: raw.detail ?? 'the lane host said nothing' };
  }
  const width = cells(raw.width);
  const height = cells(raw.height);
  if (width === null || height === null) {
    return { kind: 'absent', detail: 'the lane host answered a size this app cannot read' };
  }
  /* THE CLIENT LIST IS READ AS STRICTLY AS THE CRATE READS THE WIRE: a client
   * this side cannot read refuses the whole reading rather than shipping half
   * of one, because the list is the evidence for WHO holds the size and
   * evidence with silent holes is worse than a named absence. */
  /* AND THE CONTAINER IS READ AS STRICTLY AS ITS ITEMS. `Array.isArray(...) ?
   * ... : []` used to stand here, which turned a missing or non-array client
   * list into a HEALTHY READ WITH ZERO CLIENTS: the one shape that says "this
   * lane has no voters at all" is exactly the shape a malformed wire would
   * mint, and the sentence above promises a named absence instead. */
  if (!Array.isArray(raw.clients)) {
    return { kind: 'absent', detail: 'the lane host answered a client list this app cannot read' };
  }
  const clients: LaneClientRead[] = [];
  for (const item of raw.clients) {
    const c = item as { width?: unknown; height?: unknown; flags?: unknown };
    const cw = cells(c?.width);
    const ch = cells(c?.height);
    if (cw === null || ch === null) {
      return { kind: 'absent', detail: 'the lane host answered a client this app cannot read' };
    }
    clients.push({ width: cw, height: ch, flags: typeof c.flags === 'string' ? c.flags : '' });
  }
  /* THE OPTION IS THE ONE FIELD AN ABSENCE DOES NOT REFUSE, and the crate's
   * own reader says why in the same words: every other field here is a claim
   * about the lane that a parse may not mint, while this one is a claim about
   * what the window will do next, and an empty string says plainly that nobody
   * answered it. Refusing on it would throw away a good size reading because a
   * host did not carry a field that only ever ADDS a cure. */
  const windowSize = typeof raw.windowSize === 'string' ? raw.windowSize.trim() : '';
  /* THE SAME RULE FOR THE THREE WINDOWREPAIR FIELDS, and for the same reason.
   * The id says where a later write should aim, the status word says how many
   * rows the window can never have, and the mark says whose pin a pin is. All
   * three are about what to do NEXT, all three are read as an empty string when
   * absent, and every reader below treats empty as no evidence: an absent id
   * aims no release, an absent status narrows the fit rule to exact equality,
   * and an absent mark never matches, so a pinned window is driven again. */
  const windowId = typeof raw.windowId === 'string' ? raw.windowId.trim() : '';
  const status = typeof raw.status === 'string' ? raw.status.trim() : '';
  const pin = typeof raw.pin === 'string' ? raw.pin.trim() : '';
  return { kind: 'read', width, height, windowSize, windowId, status, pin, clients };
}

/* ---------- giving the window back (STALECOLS, punchlist item 18) ---------- */

/** WHAT AN AGENT INSTANCE ANSWERS A CALLER THAT ASKED IT TO SIZE A WINDOW, the
 *  same sentence the crate's own `AGENT_NO_SIZE_CLAIM` carries. It is only ever
 *  read by a human: every branch here matches on the KIND. */
export const AGENT_NO_SIZE_CLAIM =
  "this DMUX is an agent instance and never claims a tmux window's size";

/** What the lane host did when asked to drive the window to this pane's grid.
 *  The same named-absence rule the read above follows: a refusal says why. */
export type ReclaimOutcome =
  | { kind: 'absent'; detail: string }
  | { kind: 'noClient'; detail: string }
  /** THIS DMUX IS AN AGENT INSTANCE AND NEVER CLAIMS A WINDOW'S SIZE (row 236).
   *  A kind of its own rather than an `absent`, because the two ask opposite
   *  things of this file: an absence is worth asking again in a minute, and this
   *  is worth saying once and never asking again for the life of the process.
   *  The crate refuses before it resolves a transport, so no ssh was spent. */
  | { kind: 'agentInstance'; detail: string }
  /** The drive ran. `width`/`height` is the window AFTER it, and `stand` is the
   *  lane host's own word for how the window came to stand there. A drive that
   *  moved nothing answers here too, with `stuck` and the real numbers.
   *
   *  `window` is the window the drive actually touched and `pin` is the mark it
   *  left, empty unless the drive pinned. The pane keeps both so it can give the
   *  pin back later, to the same window, and can tell its own pin from a hand
   *  one (WINDOWREPAIR, B2). */
  | {
    kind: 'drove';
    width: number;
    height: number;
    stand: WindowStand;
    window: string;
    pin: string;
  };



function stand(v: unknown): WindowStand | null {
  return v === 'followed' || v === 'pinned' || v === 'unfit' || v === 'stuck' ? v : null;
}

/** What the lane host did when asked to give a pinned window back to its voter.
 *  `absent` covers the two harmless refusals as well as the failures: no such
 *  session, and a window that no longer carries this app's mark. */
export type ReleaseOutcome =
  | { kind: 'absent'; detail: string }
  /** The same refusal the drive answers, and for the same reason: setting a
   *  window's size option is a size claim however kindly meant. An agent
   *  instance never holds a pin, so nothing is ever owed back. */
  | { kind: 'agentInstance'; detail: string }
  | { kind: 'released'; windowSize: string };

/**
 * Give back a window this app pinned.
 *
 * NEVER THROWS, for the reason `fetchLaneGeometry` states: every caller is a
 * teardown or a scheduler with nowhere to put a catch.
 */
export async function releaseLaneWindow(
  host: string,
  lane: string,
  window: string,
  pin: string,
): Promise<ReleaseOutcome> {
  /* ROW 236: `set-option -w ... window-size latest` IS A SIZE CLAIM, so once
   * this process has been told it is an agent instance it sends none, and the
   * ssh is never spent. It can never owe one either: its drive is a no-op, so
   * it holds no pin that is owed back. The crate refuses this call too; this is
   * the near side of the same gate, put on the EXPORTED seam rather than on
   * `releasePin` so a test can reach it. */
  if (noSizeClaim) return { kind: 'agentInstance', detail: AGENT_NO_SIZE_CLAIM };
  if (!isTauri()) return { kind: 'absent', detail: 'no estate link in the browser harness' };
  if (!lane || !window || !pin) {
    return { kind: 'absent', detail: 'this app holds no pin on that window' };
  }
  let raw: RawGeometry;
  try {
    raw = await invoke<RawGeometry>('lane_release_window', { host, lane, window, pin });
  } catch (err) {
    return { kind: 'absent', detail: err instanceof Error ? err.message : String(err) };
  }
  if (raw && typeof raw === 'object' && raw.kind === 'agentInstance') {
    return {
      kind: 'agentInstance',
      detail: raw.detail ?? AGENT_NO_SIZE_CLAIM,
    };
  }
  if (!raw || typeof raw !== 'object' || raw.kind !== 'released') {
    return {
      kind: 'absent',
      detail: (raw && typeof raw === 'object' && raw.detail) || 'the lane host said nothing',
    };
  }
  return {
    kind: 'released',
    windowSize: typeof raw.windowSize === 'string' ? raw.windowSize.trim() : '',
  };
}

/**
 * Ask the lane host to drive the shared window to this pane's grid.
 *
 * NEVER THROWS, for the reason `fetchLaneGeometry` states: the caller is a
 * scheduler with nowhere to put a catch.
 */
export async function reclaimLaneWindow(
  host: string,
  lane: string,
  grid: GridSize,
): Promise<ReclaimOutcome> {
  if (!isTauri()) return { kind: 'absent', detail: 'no estate link in the browser harness' };
  if (!lane) return { kind: 'absent', detail: 'no lane is selected' };
  let raw: RawGeometry;
  try {
    raw = await invoke<RawGeometry>('lane_reclaim_size', {
      host, lane, cols: grid.cols, rows: grid.rows,
    });
  } catch (err) {
    return { kind: 'absent', detail: err instanceof Error ? err.message : String(err) };
  }
  if (!raw || typeof raw !== 'object') {
    return { kind: 'absent', detail: 'the lane host answered in a shape this app cannot read' };
  }
  if (raw.kind === 'agentInstance') {
    return {
      kind: 'agentInstance',
      detail: raw.detail ?? AGENT_NO_SIZE_CLAIM,
    };
  }
  if (raw.kind === 'noClient') {
    return { kind: 'noClient', detail: raw.detail ?? 'no client stands at this pane grid' };
  }
  if (raw.kind !== 'drove') {
    return { kind: 'absent', detail: raw.detail ?? 'the lane host said nothing' };
  }
  const width = cells(raw.width);
  const height = cells(raw.height);
  if (width === null || height === null) {
    return { kind: 'absent', detail: 'the lane host answered a size this app cannot read' };
  }
  const how = stand(raw.stand);
  if (how === null) {
    return { kind: 'absent', detail: 'the lane host answered a stand this app cannot read' };
  }
  /* THE WINDOW AND THE MARK ARE READ SOFTLY, the same rule the crate's own
   * reader applies to the same two fields: both say what a LATER command should
   * do rather than what happened, and a drive that reported a true stand and
   * true numbers is worth having even from a host that carries neither. Empty
   * simply means no release can be aimed. */
  const window = typeof raw.window === 'string' ? raw.window.trim() : '';
  const pin = typeof raw.pin === 'string' ? raw.pin.trim() : '';
  return { kind: 'drove', width, height, stand: how, window, pin };
}

/**
 * WILL THIS WINDOW FOLLOW ITS VOTER AT ALL?
 *
 * MEASURED on a scratch tmux 3.4 server, 2026-08-25: a window whose window
 * local `window-size` reads `manual` follows no client however that client is
 * flagged, so the size vote this app has held since FW1 is a no-op against it.
 * `largest` and `smallest` follow the extreme of every voting client rather
 * than THIS pane's, which is not ownership either. `latest` is the one value
 * under which the one-voter sweep means what it says.
 *
 * AN EMPTY STRING IS NO EVIDENCE AND ANSWERS FALSE, the same rule
 * `laneHasNoVoter` applies to an empty client list. A host that did not answer
 * the option has not told this app the window is pinned.
 */
export function windowWillNotFollow(windowSize: string): boolean {
  return windowSize !== '' && windowSize !== 'latest';
}

/**
 * The first mismatch shape a reclaim answers: the shared window is SHORT of
 * this pane's grid on an axis.
 *
 * MEASURED, and it is why the reclaim exists rather than a redraw. On a real
 * tmux 3.4 client stream, 2026-08-23: when the window is narrower than the
 * attached client, tmux paints the columns it does not own with a light
 * vertical and a run of middle dots, on every row, and then goes quiet. That
 * is punchlist item 18's strip, and it is a live rendering of a region no
 * window covers, not a cell anybody forgot to clear, so `refresh-client` on the
 * same bench left all 1845 of those cells standing. The columns only come back
 * when the window covers them again.
 *
 * THE ROW FLOOR IS THE FIT AND NOT THE GRID (WINDOWREPAIR, 2026-08-25). A tmux
 * status line takes rows off every window on its session, so a window standing
 * at the grid's height less the session's status rows is FOLLOWING its client as
 * hard as tmux allows, and calling that short is what sent the drive down to its
 * second repair and pinned a window taller than the screen showing it. The
 * caller passes the fit; a caller that has no status reading passes the grid's
 * own height, which is the old rule exactly.
 */
export function windowIsShortOfTheGrid(
  grid: GridSize,
  remote: GridSize,
  fitRows: number = grid.rows,
): boolean {
  return remote.cols < grid.cols || remote.rows < fitRows;
}

/**
 * The second mismatch shape, and the other half of FW1 (SIZEHOLD, punchlist
 * item 20): the shared window is BIGGER than this pane's grid on an axis.
 *
 * WHAT IT LOOKS LIKE ON HIS SCREEN. tmux keeps the window at the bigger size
 * and shows the smaller client a cursor-following viewport: the accounts bar
 * lives below the bottom edge, the strip used to deny the visible bar, and the
 * viewport jumps as the cursor moves, so a keypress lands at the CLI's cursor
 * and not at the cell DMUX painted. His 15:36 recording on 2026-08-23 is that
 * shape: a four line draft cut at the bottom edge, then typing that landed mid
 * text as "This, yThe whole o".
 *
 * HOW IT ARISES. The estate's one-voter sweep (`online --own-size`) makes the
 * NEWEST own-size attach the voter and demotes the rest. After the estate death
 * of 13:16Z that day the lanes were rebuilt by autoattach, a second own-size
 * attach on the system lane demoted the client he was looking at, and the
 * window followed a client he was not. The dock named the mismatch and nothing
 * acted on it. Now the same reclaim that gives a short window back gives a tall
 * one back too, off the same predicate family and the same floor; see `check`
 * for the one extra gate this direction carries.
 */
export function windowExceedsTheGrid(
  grid: GridSize,
  remote: GridSize,
  

  fitRows: number = grid.rows,
): boolean {
  return remote.cols > grid.cols || remote.rows > fitRows;
}

/** Does tmux say this client has been told to stop voting on the window size?
 *  `client_flags` is a comma-joined list and `ignore-size` is one token in it,
 *  matched whole so a future `ignore-size-something` cannot answer for it. The
 *  same reading TerminalPane's `remoteGridFloor` makes of the same string. */
function ignoresSize(flags: string): boolean {
  return flags.split(',').some((f) => f.trim() === 'ignore-size');
}

/**
 * Is every attached client of this lane muted, so that nobody votes on the
 * window at all?
 *
 * BY EVIDENCE: an empty list is no evidence and answers false, the same rule
 * `remoteGridFloor` applies. This is the state punchlist 20 describes for the
 * dmux lane: its only client was a TRANSIENT attach, which never votes by
 * design, and the window followed nobody until the estate's client-detached
 * hook happened to promote it. When the pane on screen reads this, it asserts
 * its own client as the voter rather than waiting on that hook.
 */
export function laneHasNoVoter(clients: LaneClientRead[]): boolean {
  return clients.length > 0 && clients.every((c) => ignoresSize(c.flags));
}



export const RECLAIM_FLOOR_MS = 60_000;

/**
 * THE ABSOLUTE MINIMUM BETWEEN TWO DRIVES, whatever the grid is doing.
 *
 * WHAT IT BOUNDS, said plainly, because keying the floor to the grid gave one
 * hazard back. A pane's grid moves for reasons other than the operator: the
 * overgrow damper grows a row when the remote's furniture needs one and gives it
 * back when it does not, and a pane oscillating between two grids would drive
 * once per oscillation with no limit but the settle. This holds it, and it holds
 * a pane whose grid is being dragged continuously as well.
 *
 * WHERE THE NUMBER COMES FROM. It has to clear `GEOMETRY_SETTLE_MS` plus one
 * drive's own round trip, or an ordinary toggle would be refused by the rule
 * meant for a flap; the reclaim's ssh is bounded at 10 seconds by the crate but
 * a healthy one is well under a second. Five seconds is above the settle by a
 * factor of two and a half and twelve times cheaper than the minute it stands
 * beside. THE PRICE: a toggle taken within five seconds of the last drive waits
 * out the remainder, so a very fast double toggle can leave one panned frame on
 * screen for a few seconds. What stands in that window is the veil's own hold
 * with the composer cap under it, which is a card with his composer on it.
 */
export const RECLAIM_MIN_MS = 5_000;

/** Is this drive about the grid the last one was about? A pane that has never
 *  driven has no such grid and answers false, so its first drive is never held
 *  by a floor stamped for nothing. */
function sameQuestion(watch: Watch, grid: GridSize): boolean {
  return watch.floorGrid !== null
    && watch.floorGrid.cols === grid.cols && watch.floorGrid.rows === grid.rows;
}

/** Is this pane inside the rate limit for the drive it wants to send? The
 *  minute binds a repeat of the same question; the minimum binds every drive. */
function reclaimHeld(watch: Watch, grid: GridSize, now: number): boolean {
  const since = now - watch.floorAt;
  if (watch.floorAt === 0) return false;
  return since < RECLAIM_MIN_MS || (since < RECLAIM_FLOOR_MS && sameQuestion(watch, grid));
}



let noSizeClaim = false;
/** And the reason is journaled ONCE, the say/state.said discipline
 *  `src-tauri/src/deskwatch.rs` states for a refusal a watcher would otherwise
 *  repeat every thirty seconds. */
let noSizeClaimSaid = false;

/** Has this process been told it is an agent instance? Tests and the surface
 *  read it; only an answer from the crate sets it. */
export function laneSizeClaimRefused(): boolean {
  return noSizeClaim;
}

/** The one writer, so the latch and the sentence can never drift apart. */
function noteNoSizeClaim(ptyId: string, detail: string): void {
  noSizeClaim = true;
  bump();
  if (noSizeClaimSaid) return;
  noSizeClaimSaid = true;
  noteBoot(ptyId, `size claim refused: ${detail}`);
}

const reclaims = new Map<string, { at: number; outcome: ReclaimOutcome }>();

/** The last reclaim this pane asked for, so a surface can say it. */
export function paneReclaim(ptyId: string): { at: number; outcome: ReclaimOutcome } | null {
  return (ptyId && reclaims.get(ptyId)) || null;
}

/* ---------- the per-pane state the dock reads ---------- */

/** What is known about one pane's remote geometry. `unread` is "nothing has
 *  asked yet", which is not the same claim as any of the others. */
export type PaneGeometry =
  | { kind: 'unread' }
  /** The read could not answer; the reason is named. The dock draws nothing
   *  off this: an absence proves no mismatch. */
  | { kind: 'absent'; detail: string }
  /** The remote adopted the grid: T = G at the moment of the read. */
  | { kind: 'match'; remote: GridSize }
  /** The remote disagrees with the grid: rows below the pane's bottom exist on
   *  the far side and cannot reach this screen. The dock names this. */
  | { kind: 'mismatch'; grid: GridSize; remote: GridSize; clients: LaneClientRead[] };

/**
 * One reading against one grid, pure. The comparison is exact equality on both
 * axes: a window WIDER than the grid crops columns and a TALLER one hides the
 * chrome tail below the viewport, and either way the screen is not the window.
 */
export function compareGeometry(grid: GridSize, fetch: GeometryFetch): PaneGeometry {
  if (fetch.kind === 'absent') return { kind: 'absent', detail: fetch.detail };
  const remote: GridSize = { cols: fetch.width, rows: fetch.height };
  /* THE ONE ALLOWANCE, AND IT IS THE STATUS LINE'S (WINDOWREPAIR, 2026-08-25).
   * The comparison was exact on both axes, which called a healthy window on any
   * status-on lane a permanent mismatch: the dock drew the mismatch sentence for
   * ever, the drive ran every minute the floor allowed, and its second repair
   * pinned the window a row taller than the terminal showing it. See
   * `statusRows` in lib/paneGeometry for the bench that measured the row. */
  if (windowStandsAtGrid(grid, remote, statusRows(fetch.status))) {
    return { kind: 'match', remote };
  }
  return { kind: 'mismatch', grid, remote, clients: fetch.clients };
}

/** After a resize is sent, how long the remote gets to adopt it before the
 *  acknowledgement asks. Under the settle a disagreement is a resize in
 *  flight, not a fault, so asking earlier would name mismatches that heal
 *  themselves in the next frame. */
export const GEOMETRY_SETTLE_MS = 2_000;

/** The slow tick. A demotion regression (a new observer client outvoting the
 *  owner) is the only thing that moves T without a local resize, so the
 *  steady-state rate stays far below the scan's four a second: one ssh every
 *  45 seconds, the same order as the dock's 20s intel refresh. */
export const GEOMETRY_TICK_MS = 45_000;

const states = new Map<string, PaneGeometry>();
const subs = new Set<() => void>();
let version = 0;

function bump(): void {
  version += 1;
  subs.forEach((cb) => cb());
}

/** The dock's read. `unread` before any reading lands, and after teardown. */
export function paneGeometry(ptyId: string): PaneGeometry {
  return (ptyId && states.get(ptyId)) || { kind: 'unread' };
}

/** Use the existing no-claim policy, not grid equality, to identify a viewer.
 * A transient pane alone can still claim normally. A matching agent grid is
 * still a viewer and must keep its full-width fit on the next acknowledgement.
 */
export function laneViewerWidth(ptyId: string): number | null {
  const watch = watches.get(ptyId);
  const read = paneGeometry(ptyId);
  const passive = noSizeClaim || (watch?.transient && watch.hasVoter
    && primaryOnScreen(ptyId, watch));
  return passive && (read.kind === 'match' || read.kind === 'mismatch')
    ? read.remote.cols : null;
}

export function onGeometryChange(cb: () => void): () => void {
  subs.add(cb);
  return () => subs.delete(cb);
}

export function geometryVersion(): number {
  return version;
}

/** Publish only when the answer moved: the dock re-renders on every bump, and
 *  a 45s tick answering "still matched" is not news. */
function publish(ptyId: string, next: PaneGeometry): void {
  const prev = states.get(ptyId);
  if (prev && JSON.stringify(prev) === JSON.stringify(next)) return;
  states.set(ptyId, next);
  bump();
}

/** What the arming pane says about its own attach, beyond host, lane and grid.
 *  Both optional, both default to the plainest reading, so every caller that
 *  predates SIZEHOLD arms exactly as it did. */
export interface GeometryArm {
  /** Hold claims until a scaled viewer has restored its ordinary PTY grid. */
  canClaim?: () => boolean;
  /** This attach was opened with `ignore-size` by design: the second pane of
   *  a lane (`spawnSpecFor` ignoreSize, the crate's `transient_launch`). It
   *  defers to a primary pane of its lane that is also on screen while some
   *  client votes; alone on screen, or on a lane where nobody votes, it asks
   *  like any other. See `reclaimWanted`. */
  transient?: boolean;
  /** Re-send this pane's size to its PTY after the window was given back, so
   *  the attach line's own resize runs once more over a window that now
   *  follows it. Called with the grid the reclaim was for. */
  resend?: (grid: GridSize) => void;
  

  repaint?: () => void;
}

/**
 * THE PIN ONE PANE'S OWN DRIVE LEFT ON THE FAR SIDE: which window, the mark it
 * was stamped with, and the size it was pinned AT.
 *
 * THE SIZE IS THE THIRD REPAIR'S ADDITION (2026-08-25), and it is what keeps
 * this record a claim about the world rather than a memory. MEASURED on a
 * scratch tmux 3.4 server that day: a hand `resize-window` on a window this app
 * had pinned left `@dmux-pin` exactly as this app wrote it, at 90 by 30, a size
 * this app never asked for. So the mark alone answers "somebody stamped this
 * window" and not "this window is where this app left it", and `reclaimWanted`
 * read the second off the first and excused itself from driving a hand pin.
 * Mark AND size, or it is not this app's pin any more.
 */
export interface PinHold {
  window: string;
  pin: string;
  size: GridSize;
}

/** The per-pane scheduler handles, so a resize can find its pane's debounce. */
interface Watch {
  canClaim: (() => boolean) | null;
  hasVoter: boolean;
  host: string;
  lane: string;
  grid: () => GridSize | null;
  transient: boolean;
  resend: ((grid: GridSize) => void) | null;
  /** Re-run the pane's own veil paint when its ownership moved, so a held crop
   *  and a held grid end the moment the window follows instead of waiting on
   *  the next render. Null on a pane that armed none. */
  repaint: (() => void) | null;
  /** THE PIN THIS PANE'S OWN DRIVE LEFT ON THE FAR SIDE, or null when it holds
   *  none. It is what `reclaimWanted` compares against the window's own mark and
   *  size, and what the release aims at; both need the window id because a
   *  session target is whichever window the session happens to be showing
   *  (WINDOWREPAIR, B2). See `PinHold` for why the size rides along. */
  pinned: PinHold | null;
  

  floorAt: number;
  /** THE GRID THAT DRIVE WAS ABOUT, or null when this pane has never driven.
   *  The floor is a rule about repeating the SAME question; see
   *  `RECLAIM_FLOOR_MS` and `RECLAIM_MIN_MS`. */
  floorGrid: GridSize | null;
  /** HAS THIS PANE ALREADY SPENT ITS ONE EARLY RETRY for the question it is
   *  asking now? A `noClient` refusal is usually a mosh client that has not
   *  caught up with a PTY resize yet, which heals in a second and not in the
   *  45 seconds the tick would otherwise cost. One retry, then the tick. */
  retried: boolean;
  epoch: number;
  /** THE SERIAL OF THE NEWEST QUESTION ASKED ABOUT THIS PANE, and the only
   *  thing that decides whether an answer still gets to speak. `epoch` counts
   *  RE-ARMS, so it cannot tell two answers of one arm apart, and that is the
   *  hole this closes: a resize mid-flight left the old answer authoritative
   *  and it published a match for a grid the pane had already left. Every
   *  question takes the next serial; a resize burns one; an answer whose serial
   *  is no longer the newest is dropped unread. */
  ask: number;
  settleTimer: number;
  tickTimer: number;
  /** When the slow tick (or the return from background) last asked, so a background tick waits a minute. */
  tickAt: number;
}

const watches = new Map<string, Watch>();

/* ---------- which panes are on his screen ---------- */

/** The PTY ids whose pane frame is mounted in the active tab of the selected
 *  seat, which is the only place a terminal is ever drawn (PaneStage). Written
 *  by the frame, read by `check`. Kept apart from the watches because the frame
 *  mounts before the spawn lands and outlives a re-arm; a pane that is on
 *  screen is on screen whichever terminal it is currently hosting. */
const onScreen = new Set<string>();

/**
 * The frame says whether this pane stands on his screen.
 *
 * THIS IS THE GATE ON THE BIGGER DIRECTION (SIZEHOLD). The invariant is that the
 * window follows the pane he is looking at, so a pane he is NOT looking at has
 * no claim on a shared window: a warm-attached lane parked behind the rail, a
 * tab he left, a seat he is not on. "Looking at" is read as "mounted in the
 * active tab of the selected seat" and not as keyboard focus, on purpose: when
 * the answers split holds the keyboard the lane pane beside it is still the
 * pane on his screen, and it would be absurd for the window to stop following
 * it because he clicked a different card.
 *
 * Coming ON screen asks the acknowledgement on the settle, so a lane whose
 * window was taken while it was parked is given back the moment he looks, and
 * not a tick later.
 */
export function noteGeometryOnScreen(ptyId: string, shown: boolean): void {
  if (!ptyId) return;
  const was = onScreen.has(ptyId);
  if (shown) onScreen.add(ptyId); else onScreen.delete(ptyId);
  

  if (shown && !was) scheduleSettle(ptyId);
  if (shown !== was) bump();
}

/* THE RETURN FROM BACKGROUND asks for every watched pane on his screen at once. Heard once for the module. */
let stopGeometryReturn: (() => void) | null = null;
function hearGeometryReturn(): void {
  if (stopGeometryReturn) return;
  stopGeometryReturn = onBackgroundEnd(() => {
    for (const [ptyId, watch] of watches) {
      if (!onScreen.has(ptyId)) continue;
      watch.tickAt = Date.now();
      void check(ptyId);
    }
  });
}

/** Tests and surfaces: is this pane on his screen by the frame's own word. */
export function paneIsOnScreen(ptyId: string): boolean {
  return onScreen.has(ptyId);
}

/**
 * Which way, if any, the window has to be given back to this pane.
 *
 * BOTH MISMATCH DIRECTIONS RECLAIM, off the same command and the same floor.
 * SHORT is STALECOLS: tmux paints the released band with a rule and a fill,
 * and only the vote clears it. BIGGER is SIZEHOLD, punchlist 20: tmux pans a
 * cursor-following viewport, the status bar lives below the bottom edge, and
 * typing lands on cells this pane never painted. The dock names both; naming
 * was not a cure.
 *
 * ONLY A PANE ON HIS SCREEN ASKS. The invariant is that the window follows the
 * pane he is looking at, so a pane he is NOT looking at has no claim: with
 * autoattach every lane holds a warm attach, and a parked 239 column pane that
 * reclaimed against the 194 column console he IS reading from would hand that
 * console the strip.
 *
 * A TRANSIENT DEFERS, WHILE THE PANE IT WAS OPENED BESIDE IS ON SCREEN AND
 * SOMEBODY VOTES. The transient is the second view of a lane (`spawnSpecFor`
 * ignoreSize); it was opened muted so the window keeps following the primary,
 * and the two views are rarely the same size, so a transient that could
 * reclaim would trade the vote with its own primary once a minute forever.
 * The deferral ends the moment either premise does: a transient that is the
 * only lane pane on his screen (the answers split of punchlist 14) IS the
 * pane he is looking at and asks like any other, and a lane where nobody
 * votes at all is the state punchlist 20 found the dmux lane in, where the
 * app asserts the transient itself rather than waiting on the estate hook.
 *
 * A LANE WITH NO VOTER asks on a match too. The window happens to stand at the
 * grid, but it will follow nobody on the next resize, and the pane on his
 * screen is the pane that should hold the vote.
 *
 * Pure, so a test can hold every row of this table without a scheduler.
 */
export function reclaimWanted(
  watch: { transient: boolean },
  shown: boolean,
  /** Is a NON-transient pane of the same lane on his screen too? The scheduler
   *  answers it from its own watches; see `primaryOnScreen`. */
  besidePrimary: boolean,
  grid: GridSize,
  fetch: GeometryFetch,
  /** The pin this pane's own last drive left on the window, or null when this
   *  pane holds none. See the pin rule below. */
  held: PinHold | null = null,
): 'short' | 'bigger' | 'noVoter' | 'pinned' | null {
  if (!shown || fetch.kind !== 'read') return null;
  const remote: GridSize = { cols: fetch.width, rows: fetch.height };
  const noVoter = laneHasNoVoter(fetch.clients);
  if (watch.transient && besidePrimary && !noVoter) return null;
  /* THE STATUS LINE'S ROWS ARE NOT THE PANE'S TO HAVE (WINDOWREPAIR). A window
   * standing at the grid's height less them is the tallest tmux will show this
   * client, so it is not short of anything. An unreadable status word narrows
   * the floor back to the grid, which is the old rule and the safe direction.
   *
   * AND THE FIT BOUNDS BOTH DIRECTIONS (the third repair, 2026-08-25). It bound
   * only the floor, so a window standing at the pane's FULL height on a
   * status-on lane was neither short nor bigger and this table answered null:
   * measured, that is the window tmux pans, with the pane's own bottom row under
   * the edge, and it is the exact shape the drive's own second repair used to
   * manufacture. One fit, read once, and both predicates take it. */
  const fitRows = windowFitRows(grid, statusRows(fetch.status));
  if (windowIsShortOfTheGrid(grid, remote, fitRows)) return 'short';
  if (windowExceedsTheGrid(grid, remote, fitRows)) return 'bigger';
  if (noVoter) return 'noVoter';
  

  const ourPin = held !== null && held.pin !== '' && held.pin === fetch.pin
    && remote.cols === held.size.cols && remote.rows === held.size.rows;
  if (windowWillNotFollow(fetch.windowSize) && !ourPin) return 'pinned';
  return null;
}

/** Is a NON-transient pane of this lane on his screen, besides this one? The
 *  transient's deferral rests on it: deferring to a PARKED primary's client
 *  would leave the one lane pane he is looking at reading a window sized for
 *  a pane he is not. */
function primaryOnScreen(ptyId: string, watch: Watch): boolean {
  for (const [id, other] of watches) {
    if (id === ptyId || other.transient) continue;
    if (other.host === watch.host && other.lane === watch.lane && onScreen.has(id)) return true;
  }
  return false;
}

/** One acknowledgement read for one pane, guarded against every way the world
 *  can move while the ssh is in flight: teardown, a re-arm, an unmeasured
 *  grid. The grid is read BEFORE the fetch so the comparison is against the
 *  size that was standing when the question left. */
async function check(ptyId: string): Promise<void> {
  const watch = watches.get(ptyId);
  if (!watch) return;
  const grid = watch.grid();
  if (!grid || !(grid.cols > 0) || !(grid.rows > 0)) return;
  const epoch = watch.epoch;
  /* THIS QUESTION'S SERIAL, taken before the await and checked after it. Two
   * things can make an answer stale while the ssh is in flight: a resize (which
   * burns a serial, because the grid this answer is about is no longer the
   * grid) and a later question (whose answer is simply newer). Both are the
   * same test. Dropping is safe rather than lossy: a resize schedules its own
   * settle check, so a fresher answer is always already on its way. */
  const ask = watch.ask + 1;
  watch.ask = ask;
  const fetch = await fetchLaneGeometry(watch.host, watch.lane);
  const still = watches.get(ptyId);
  if (!still || still.epoch !== epoch) return;
  if (still.ask !== ask) return;
  const hadVoter = still.hasVoter;
  still.hasVoter = fetch.kind === 'read' && !laneHasNoVoter(fetch.clients);
  const state = compareGeometry(grid, fetch);
  publish(ptyId, state);
  if (hadVoter !== still.hasVoter) bump();
  /* AND A PIN THIS APP NO LONGER HOLDS IS FORGOTTEN WITH NO REMOTE WORK
   * (WINDOWREPAIR, B2). Ownership can settle another way: something else set
   * `latest` back, or an operator pinned the same window with their own hand and
   * the mark no longer matches. Keeping a stale record would aim a release at a
   * window this app has no claim on, and would go on excusing the drive from
   * ever asking about that window again. */
  /* AND THE MARK IS ONLY EVIDENCE ABOUT THE WINDOW IT WAS READ FROM (the third
   * repair, 2026-08-25). This read targets `"={lane}:"`, the session's CURRENT
   * window, and the estate's `system` lane has ten. MEASURED on a scratch tmux
   * 3.4 server that day: with this app's mark on `@0` and the session showing
   * `@1`, the session-targeted read answers an empty mark while `@0` still
   * carries it. Read as "the pin changed hands", that emptiness dropped the
   * record for a pin that was still standing, and a dropped record is a lane
   * left at `manual` for ever: nothing is left in this process that knows which
   * window to give back. An absent window id is no evidence either way, and the
   * record is kept, because the release names its own window and the far side
   * compares the mark again before it writes. */
  if (
    fetch.kind === 'read'
    && still.pinned
    && fetch.windowId !== ''
    && fetch.windowId === still.pinned.window
    && fetch.pin !== still.pinned.pin
  ) {
    still.pinned = null;
  }
  

  if (fetch.kind === 'read') {
    const settled = readSettled(
      paneOwnership(ptyId),
      grid,
      { cols: fetch.width, rows: fetch.height },
      !windowWillNotFollow(fetch.windowSize),
      statusRows(fetch.status),
    );
    if (noteOwnership(ptyId, settled)) still.repaint?.();
  }
  /* ON SCREEN IS READ AFTER THE AWAIT, not before: the question is whether he
   * is looking at this pane NOW that the answer is in, and a pane he left while
   * the ssh was out has no claim on the window it was asking about. */
  if (still.canClaim && !still.canClaim()) return;
  const wanted = reclaimWanted(
    still, onScreen.has(ptyId), primaryOnScreen(ptyId, still), grid, fetch,
    still.pinned,
  );
  if (wanted) {
    /* THE RATE LIMIT IS READ BEFORE THE STATE IS WRITTEN, not inside the ssh
     * that never went out (WINDOWREPAIR, B3). `driving` means "a drive is out",
     * and the damper and the veil both act on it; writing it and then finding
     * the floor held claimed a drive that was never sent, and left the pane
     * saying it for the twelve seconds of the grace and then saying WINDOW WILL
     * NOT FOLLOW about a window nobody had asked to move. */
    if (reclaimHeld(still, grid, Date.now())) return;
    

    if (fetch.kind === 'read') {
      noteOwnership(ptyId, driveAsked(
        paneOwnership(ptyId), grid, { cols: fetch.width, rows: fetch.height }, Date.now(),
      ));
      still.repaint?.();
    }
    await reclaim(ptyId, still, grid, epoch, ask, statusRows(
      fetch.kind === 'read' ? fetch.status : '',
    ));
  }
}

/** Ask once more, on the settle a resize uses, without burning a serial. A
 *  resize burns one because the GRID moved; these callers are re-asking the
 *  same question about the same grid, and burning a serial there would drop the
 *  very answer they are waiting for. */
function scheduleSettle(ptyId: string): void {
  const watch = watches.get(ptyId);
  if (!watch || typeof window === 'undefined') return;
  if (watch.settleTimer) window.clearTimeout(watch.settleTimer);
  watch.settleTimer = window.setTimeout(() => {
    watch.settleTimer = 0;
    void check(ptyId);
  }, GEOMETRY_SETTLE_MS);
}



function releasePin(ptyId: string): void {
  const watch = watches.get(ptyId);
  const held = watch?.pinned;
  if (!watch || !held) return;
  watch.pinned = null;
  /* Journaled beside the pane's attach and exit lines (2026-09-07, ops's
   * hypothesis on the 244 walk): a reader can now see whether a release or a
   * reclaim sat inside the minute in which a warm client vanished. */
  noteBoot(ptyId, `pin released window=${held.window}`);
  void releaseLaneWindow(watch.host, watch.lane, held.window, held.pin);
}

/**
 * One reclaim for one pane, guarded exactly as `check` is and rate limited on
 * top of that.
 *
 * WHY THE SERIAL IS CHECKED AGAIN AFTER THE WRITE. The reclaim is a second ssh
 * behind the read that decided to send it, so the pane can be torn down, or
 * re-armed, or resized to a grid this reclaim was never about, while it is in
 * flight. An answer that outlived its question is dropped unread, the same rule
 * and the same reason the read has: a stale answer that re-published would name
 * a size the pane has already left.
 */
async function reclaim(
  ptyId: string,
  watch: Watch,
  grid: GridSize,
  epoch: number,
  ask: number,
  /** The lane's status rows off the read that decided to drive, or null when
   *  nobody answered the option. The drive's read back gets the same allowance
   *  every other comparison here gets; without it a window one status row short
   *  of the grid reads as a drive that did not land. */
  status: number | null,
): Promise<void> {
  const now = Date.now();
  /* ROW 236, AND IT IS THE WHOLE POINT OF THE LATCH. An agent instance's drive
   * is refused by the crate before a transport is even resolved, so asking
   * again buys nothing and costs a line in the journal on every tick, for every
   * pane. The first refusal is recorded below; from then on this call returns
   * here and the pane simply lives with whatever size the window stands at,
   * which is exactly what row 236 asks of an agent instance. */
  if (noSizeClaim) return;
  if (reclaimHeld(watch, grid, now)) return;
  /* Stamped BEFORE the ssh, so a slow or a hung link cannot let a second
   * reclaim through underneath the first. The GRID is stamped with it, because
   * the minute is a rule about repeating this question and not about this pane. */
  watch.floorAt = now;
  watch.floorGrid = grid;
  reclaims.set(ptyId, { at: now, outcome: { kind: 'absent', detail: 'asked, no answer yet' } });
  noteBoot(ptyId, `reclaim sent ${grid.cols}x${grid.rows}`);
  const outcome = await reclaimLaneWindow(watch.host, watch.lane, grid);
  noteBoot(ptyId, `reclaim ${outcome.kind}${outcome.kind === 'drove' ? ` ${outcome.width}x${outcome.height}` : ''}`);
  const still = watches.get(ptyId);
  if (!still || still.epoch !== epoch) return;
  if (still.ask !== ask) {
    

    still.floorAt = 0;
    still.floorGrid = null;
    reclaims.set(ptyId, { at: now, outcome });
    scheduleSettle(ptyId);
    return;
  }
  reclaims.set(ptyId, { at: now, outcome });
  /* A LONG RUN OF "NO CLIENT" IS A DEAD LINK (link reconnect, 14 Oct 2026). One noClient is a client still catching up
   * with a resize and keeps its one early retry below; lib/linkHealth marks the pty dead only after a run of them with
   * no drive between, and lib/autoAttach then rebuilds the pane's attach. */
  noteReclaimAnswer(ptyId, outcome.kind, Date.now());
  /* THE PROCESS HAS BEEN TOLD IT MAY NOT SIZE A WINDOW. Latch it, say it once,
   * and leave the pane's ownership alone: this refusal is a fact about THIS app
   * and not a claim about the lane's window, so filing it as a drive answer
   * would put a fault sentence on a bar about a window that is perfectly
   * healthy. The stamp is given back too, because no drive was spent. */
  if (outcome.kind === 'agentInstance') {
    still.floorAt = 0;
    still.floorGrid = null;
    noteNoSizeClaim(ptyId, outcome.detail);
    still.repaint?.();
    return;
  }
  /* WHAT THE DRIVE PROVED, into the one store the damper, the veil and the dock
   * all read. A refusal is filed as a refusal and never as a stuck window: the
   * link failed, and a failed link says nothing at all about tmux. */
  const answer: DriveAnswer = outcome.kind === 'drove'
    ? { kind: 'drove', width: outcome.width, height: outcome.height, stand: outcome.stand }
    : { kind: 'refused', detail: outcome.detail };
  const next: WindowOwnership = driveAnswered(
    paneOwnership(ptyId), grid, answer, Date.now(), status,
  );
  noteOwnership(ptyId, next);
  /* THE PIN THIS DRIVE MADE, or the release of one it no longer holds. A drive
   * that came back FOLLOWED unset the mark on the far side as its first act, so
   * the record here goes with it and no release ssh is owed. */
  if (outcome.kind === 'drove') {
    /* THE SIZE THE PIN WAS MADE AT rides with it, because the mark alone cannot
     * say the window is still where this drive left it: a hand `resize-window`
     * keeps the mark, measured. See `PinHold`. */
    const made: PinHold | null =
      outcome.stand === 'pinned' && outcome.window !== '' && outcome.pin !== ''
        ? {
          window: outcome.window,
          pin: outcome.pin,
          size: { cols: outcome.width, rows: outcome.height },
        }
        : null;
    const held = still.pinned;
    /* AND A DROVE ANSWER IS ONLY EVIDENCE ABOUT THE WINDOW IT WAS ABOUT (the
     * fourth repair, 2026-08-25), which is the sentence the read's own gate one
     * screen above already says about the mark. The drive rides that ordinary
     * read, so it names the session's CURRENT window, and this pane's pin can be
     * on another of the lane's windows: the estate's `system` lane has ten. This
     * line cleared the record off ANY drove answer, so a pane holding `@42` that
     * then read and drove `@7` forgot `@42` without releasing it, and `@42` was
     * left at `manual` wearing this app's own `@dmux-pin`, which is the one
     * state no size vote can move and so the fault this round exists to end. */
    if (made) {
      /* A PIN ON A SECOND WINDOW GIVES THE FIRST ONE BACK FIRST. One pane holds
       * one record, so writing the new pin over the old one would strand the old
       * window exactly the way forgetting it did. `releasePin` clears the record
       * before its ssh, so it cannot undo the write below. */
      if (held && held.window !== made.window) releasePin(ptyId);
      still.pinned = made;
    } else if (held && outcome.window === held.window) {
      /* THE DRIVE THIS PANE'S OWN PIN WAS ABOUT came back without one, so the
       * far side unset the mark as its first act and there is nothing owed. A
       * drove answer about any OTHER window leaves the record alone, so the
       * teardown and the resize still know which window to give back. */
      still.pinned = null;
    }
  }
  still.repaint?.();
  /* ONE EARLY RETRY FOR A CLIENT THAT HAS NOT CAUGHT UP. `noClient` means no
   * attached client stands at exactly this pane's grid, and the ordinary cause
   * is a mosh client still carrying the size it had before this pane's last PTY
   * resize. That heals in about a second; the tick is 45 of them, and the rate
   * limit is 60. One retry on the settle, once per question, then the tick. */
  if (outcome.kind === 'noClient' && !still.retried) {
    still.retried = true;
    still.floorAt = 0;
    still.floorGrid = null;
    scheduleSettle(ptyId);
    return;
  }
  if (outcome.kind !== 'drove') return;
  /* THE SIZE IS SENT AGAIN, once, now that the window follows this client. The
   * promotion itself moves the window to the client's size, and the crate's
   * command refreshes the promoted client, so this is belt on top: the attach
   * line's own SIGWINCH runs over the new window and the TUI redraws at the
   * size this pane painted, which is the thing his recording shows disagreeing
   * (the CLI's cursor in one place, DMUX's cell in another). A pane that armed
   * no re-send gets none. */
  still.resend?.(grid);
  /* The WINDOW moved, so the acknowledgement's own answer is out of date. Ask
   * again on the same settle a resize uses rather than waiting out the tick.
   *
   * AND IT IS `scheduleSettle` AND NOT `noteGeometryResize` (WINDOWREPAIR).
   * That call means the PANE'S GRID moved, and since this round it gives back
   * any pin this pane holds, which here would be the pin the drive on the line
   * above had just made: the window would be released the instant it was pinned,
   * the next read would find it unpinned and drive again, and the lane would
   * flap between following and pinned once a minute for ever. Nothing has moved
   * but the far side, so nothing here is stale but the reading. */
  scheduleSettle(ptyId);
}

/**
 * A resize was SENT to this pane's PTY. The acknowledgement asks once the
 * settle passes; a burst of resizes keeps pushing the ask out, so the question
 * is asked about where the grid CAME TO REST. A pane nobody armed is a no-op,
 * which is what makes this safe to call from the resize path unconditionally.
 */
export function noteGeometryResize(ptyId: string): void {
  const watch = watches.get(ptyId);
  if (!watch || typeof window === 'undefined') return;
  /* THE GRID MOVED, so every answer already in flight is about a grid that is
   * gone. Burning a serial here is what stops one of them landing later and
   * publishing a match for a size the pane has left, or re-latching a mismatch
   * a newer answer had already healed. */
  watch.ask += 1;
  watch.retried = false;
  /* AND THE PIN IS GIVEN BACK, not merely forgotten (WINDOWREPAIR, blocker B2).
   * A pin answers "this window is held at the size the pane was standing at",
   * and the pane has just left that size, so the pin is now holding the window
   * at the WRONG one and holding it against every future vote. Forgetting the
   * record alone would leave the far side pinned until something else happened
   * to drive it, which on a lane whose grid keeps moving is the state that
   * caused all of this. One ssh, fire and forget, aimed at the window this pane
   * pinned and refused on the far side if the mark has changed hands. */
  releasePin(ptyId);
  scheduleSettle(ptyId);
}

/**
 * Watch one pane's remote geometry. The opening read rides the same settle as
 * a resize, because an attach IS a resize from the remote's point of view: the
 * mosh client is still negotiating when the pane opens, and asking at once
 * would file the handshake as a mismatch.
 *
 * Returns the teardown; it cancels both timers and drops the pane's state, so
 * a torn-down pane reads `unread` rather than a memory.
 */
export function armLaneGeometry(
  ptyId: string,
  host: string,
  lane: string,
  grid: () => GridSize | null,
  arm: GeometryArm = {},
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const prior = watches.get(ptyId);
  const watch: Watch = {
    hasVoter: false,
    host,
    lane,
    grid,
    transient: arm.transient === true,
    canClaim: arm.canClaim ?? null,
    resend: arm.resend ?? null,
    repaint: arm.repaint ?? null,
    /* THE PIN SURVIVES A RE-ARM, because the window on the far side does. A
     * re-arm is this pane getting a new terminal, not the lane getting a new
     * window, and dropping the record here would strand the pin exactly the way
     * the teardown used to. */
    pinned: prior?.pinned ?? null,
    floorAt: prior?.floorAt ?? 0,
    floorGrid: prior?.floorGrid ?? null,
    retried: false,
    epoch: (prior?.epoch ?? 0) + 1,
    ask: prior?.ask ?? 0,
    settleTimer: 0,
    tickTimer: 0,
    tickAt: Date.now(),
  };
  watches.set(ptyId, watch);
  noteGeometryResize(ptyId);
  /* A PANE HE IS NOT SHOWN ASKS NOTHING ON THE TICK, in the foreground too (speed pass S2, 14 Oct 2026; until then in
   * background only, lib/backgroundCadence). Its window does not follow it (`reclaimWanted` answers null off screen,
   * so the size reclaim never drives for it), and coming on screen asks on the settle (`noteGeometryOnScreen`), so the
   * slow tick of a parked pane only spent the link nobody was looking at: with every lane attached it was 50 of the
   * app's 84 host commands in 45 s at rest, on the one held connection his sends and presence share
   * (~/scratch/dmux/speed-pass-20261014/FINDINGS.md). The pane on screen asks at most once a minute in background
   * (the lead's ruling of 7 Oct), on the same 45 second clock, and the return from background asks for it at once.
   * Only the tick is gated: an attach, a resize or a settle still asks when it happens. */
  watch.tickTimer = window.setInterval(() => {
    if (!onScreen.has(ptyId)) return;
    if (!backgroundAllows(watch.tickAt, GEOMETRY_TICK_MS)) return;
    watch.tickAt = Date.now();
    void check(ptyId);
  }, GEOMETRY_TICK_MS);
  hearGeometryReturn();
  return () => {
    const still = watches.get(ptyId);
    if (still !== watch) return;
    if (watch.settleTimer) window.clearTimeout(watch.settleTimer);
    if (watch.tickTimer) window.clearInterval(watch.tickTimer);
    

    releasePin(ptyId);
    watches.delete(ptyId);
    reclaims.delete(ptyId);
    forgetOwnership(ptyId);
    if (states.delete(ptyId)) bump();
  };
}

/** Tests only, the same courtesy lib/veil extends. */
export function resetGeometryForTest(): void {
  reclaims.clear();
  watches.forEach((watch) => {
    if (typeof window !== 'undefined') {
      if (watch.settleTimer) window.clearTimeout(watch.settleTimer);
      if (watch.tickTimer) window.clearInterval(watch.tickTimer);
    }
  });
  watches.clear();
  states.clear();
  onScreen.clear();
  version = 0;
  noSizeClaim = false;
  noSizeClaimSaid = false;
  resetOwnershipForTest();
}

/** Tests and the dock's tip: publish a state by hand. Production writers go
 *  through `armLaneGeometry`; this exists so the dock's own suite can drive
 *  the mismatch state without an ssh, the way `publishScan` is driven. */
export function publishGeometryForTest(ptyId: string, state: PaneGeometry): void {
  publish(ptyId, state);
}
