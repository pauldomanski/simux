


/** The pane's grid, in the pane's own words: the geometry the PTY was last
 *  told. Defined here rather than in lib/laneGeometry because this module is
 *  the leaf of the two; laneGeometry re-exports it, so every caller that
 *  predates WINDOWOWNED imports it from exactly where it always did. */
export interface GridSize {
  cols: number;
  rows: number;
}

/** How the window came to stand where it stands, in the lane host's own word.
 *  `followed` is the vote plus the option, `pinned` is the explicit resize this
 *  app falls back to, `unfit` is that resize REFUSED because it could not be
 *  proven to fit the client that votes, and `stuck` is none of them working. */
export type WindowStand = 'followed' | 'pinned' | 'unfit' | 'stuck';



export function statusRows(status: string): number | null {
  const word = status.trim();
  if (word === 'off') return 0;
  if (word === 'on') return 1;
  if (!/^[0-9]{1,2}$/.test(word)) return null;
  const n = Number(word);
  return n <= 8 ? n : null;
}

/**
 * THE TALLEST WINDOW THIS PANE'S CLIENT CAN BE SHOWN, in rows.
 *
 * ONE DEFINITION, because three surfaces ask the question and a fit that meant
 * two things on two of them is how a healthy window and a panned one come to
 * read alike. The grid's height less the session's status rows; a null status is
 * nobody having answered the option, and it narrows the fit back to the grid,
 * which is the rule that stood before any of this.
 *
 * FLOORED AT ONE, because a window of no rows is not a window. A status option
 * taller than the pane's own grid is the degenerate case, and answering 0 there
 * would ask the drive to resize a window to nothing.
 */
export function windowFitRows(grid: GridSize, status: number | null): number {
  return status === null ? grid.rows : Math.max(1, grid.rows - status);
}



export function windowStandsAtGrid(
  grid: GridSize,
  remote: GridSize,
  status: number | null,
): boolean {
  return remote.cols === grid.cols && remote.rows === windowFitRows(grid, status);
}

/** What the lane host answered one drive with, read down to the fields this
 *  module rules on. The transport shape lives in lib/laneGeometry; this is the
 *  narrow reading, so the rules below can be driven from a test table. */
export type DriveAnswer =
  | { kind: 'drove'; width: number; height: number; stand: WindowStand }
  /** The drive could not run or could not be read. A named absence, and it is
   *  NOT a claim that the window will not follow: the transport failed, and a
   *  transport failure says nothing about tmux. */
  | { kind: 'refused'; detail: string };

/** Where one pane's ownership of its window stands. */
export type WindowOwnership =
  /** No drive has been asked for this pane. Every pane starts here and a healthy
   *  pane whose window already stands at its grid stays here for its life. */
  | { kind: 'unasked' }
  /** A drive is out, or has landed and the window has not come to the grid yet.
   *  THIS IS NOT A FAULT: it is the ordinary state between asking and following,
   *  and the damper is told about it so that a chrome refusal taken inside it
   *  cannot be read as evidence about the chrome. */
  | { kind: 'driving'; since: number; grid: GridSize; remote: GridSize }
  /** T = G, with the word for how it got there. */
  | { kind: 'owned'; grid: GridSize; stand: 'followed' | 'pinned' }
  /** The drive could not be run or could not be read. Says nothing about the
   *  window; the previous reading is simply the newest thing known. */
  | { kind: 'refused'; grid: GridSize; detail: string }
  /** The window will not follow AND THIS APP REFUSED TO PIN IT, because it
   *  could not prove the pin would fit the client that votes (WINDOWREPAIR,
   *  2026-08-25). It is a different claim from `stuck`: nothing is broken on
   *  the far side, this app has simply run out of moves it is willing to make,
   *  and the tip has to say that rather than describe a resize that never ran. */
  | { kind: 'unfit'; grid: GridSize; remote: GridSize }
  /** Everything was tried and the window still does not stand at the grid. */
  | { kind: 'stuck'; grid: GridSize; remote: GridSize };



export const FOLLOW_WAIT_MS = 12_000;

/**
 * A drive has been asked for, or the answer has landed and the window has not
 * come to the grid yet.
 *
 * THE CLOCK IS NOT RESTARTED BY A SECOND DRIVE ABOUT THE SAME GRID, which is
 * the difference between a bounded wait and no wait at all. The reclaim floor
 * lets one drive a minute out, so a window that never follows would take a
 * fresh 12 seconds of grace every minute forever and never once be called
 * stuck. The clock restarts only when the GRID moves, because a new grid is a
 * new question and the window has honestly not had a chance at it yet.
 */
export function driveAsked(
  prev: WindowOwnership,
  grid: GridSize,
  remote: GridSize,
  now: number,
): WindowOwnership {
  const sameGrid = prev.kind === 'driving'
    && prev.grid.cols === grid.cols && prev.grid.rows === grid.rows;
  return { kind: 'driving', since: sameGrid ? prev.since : now, grid, remote };
}

/**
 * One drive's answer, read into the state the surfaces stand on.
 *
 * THE NUMBERS OUTRANK THE WORD. A host that says `followed` and then reports a
 * window at some other size has contradicted itself, and this side believes the
 * numbers: the pane is drawing against the window's size, not against the
 * host's opinion of its own success. That is the same rule lib/laneGeometry
 * applies to every field it reads off this wire, and it is what stops a wire
 * change quietly turning a fault into a green.
 */
export function driveAnswered(
  prev: WindowOwnership,
  grid: GridSize,
  answer: DriveAnswer,
  now: number,
  /** The lane's status rows, or null when nobody answered the option. The same
   *  allowance `windowStandsAtGrid` states, applied to the drive's own read
   *  back: a window one status row short of the grid HAS followed. */
  status: number | null = null,
): WindowOwnership {
  if (answer.kind === 'refused') {
    return { kind: 'refused', grid, detail: answer.detail };
  }
  const remote: GridSize = { cols: answer.width, rows: answer.height };
  if (windowStandsAtGrid(grid, remote, status)) {
    /* A `stuck` word with standing numbers is the harmless half of the
     * contradiction above: the window IS where the grid needs it, so nothing is
     * wrong to say, and the stand is recorded as the pin because that is the
     * last thing the remote line tried. */
    return { kind: 'owned', grid, stand: answer.stand === 'followed' ? 'followed' : 'pinned' };
  }
  if (answer.stand === 'stuck') return { kind: 'stuck', grid, remote };
  

  if (answer.stand === 'unfit') return { kind: 'unfit', grid, remote };
  /* THE HOST CLAIMED A STAND AND THE NUMBERS SAY OTHERWISE. Treated as a window
   * that has not followed YET rather than as a fault, and the bounded wait then
   * decides: the settle inside the remote line is 0.3s and a busy tmux may take
   * longer, so one disagreeing read back is not proof of a stuck window. */
  return driveAsked(prev, grid, remote, now);
}



export function readSettled(
  prev: WindowOwnership,
  grid: GridSize,
  remote: GridSize,
  /** Will this window follow its voter at all? tmux's own `window-size` option,
   *  read by the caller. A window standing at the grid on a PIN is owned, and
   *  the word for it is the honest one: it is not following anything. */
  willFollow: boolean,
  /** The lane's status rows, or null when nobody answered the option. Without
   *  it every status-on lane reads as out of step for ever, which is a veil
   *  that never lets go: see `statusRows`. */
  status: number | null = null,
): WindowOwnership {
  if (!windowStandsAtGrid(grid, remote, status)) return prev;
  return { kind: 'owned', grid, stand: willFollow ? 'followed' : 'pinned' };
}

/**
 * IS THIS PANE'S WINDOW STILL WITHIN ITS GRACE?
 *
 * The damper reads this one. A chrome refusal taken while the window has not
 * followed yet is not evidence about the chrome, and treating it as evidence is
 * how the grid gets SHORTER at the exact moment it needs to be taller.
 */
export function windowLagging(state: WindowOwnership, now: number): boolean {
  return state.kind === 'driving' && now - state.since < FOLLOW_WAIT_MS;
}



export function windowUnfollowed(state: WindowOwnership, grid?: GridSize): boolean {
  if (state.kind === 'driving' || state.kind === 'stuck' || state.kind === 'unfit') return true;
  return state.kind === 'owned' && grid !== undefined
    && (state.grid.cols !== grid.cols || state.grid.rows !== grid.rows);
}

/** When the grace runs out, so a pane can arm one wake for it and no timer at
 *  all otherwise. 0 is "nothing is waiting". */
export function followDeadline(state: WindowOwnership): number {
  return state.kind === 'driving' ? state.since + FOLLOW_WAIT_MS : 0;
}

/* ---------- what the dock says, in sentences ---------- */

/** tmux's own word for the two axes, in the shape both surfaces print. */
function say(size: GridSize): string {
  return `${size.cols}x${size.rows}`;
}





export const GEOMETRY_SLOT_MAX_CHARS = 52;

export function geometrySlot(
  grid: GridSize,
  remote: GridSize,
  state: WindowOwnership,
  now: number,
): string {
  const numbers = `TMUX ${say(remote)} · PANE ${say(grid)}`;
  if (state.kind === 'stuck' || state.kind === 'unfit') {
    return `WINDOW WILL NOT FOLLOW · ${numbers}`;
  }
  if (windowLagging(state, now)) return `WINDOW CATCHING UP · ${numbers}`;
  if (state.kind === 'driving') return `WINDOW WILL NOT FOLLOW · ${numbers}`;
  

  if (state.kind === 'refused') return `COULD NOT ASK THE HOST · ${numbers}`;
  /* NOTHING HAS BEEN DRIVEN FOR THIS PANE YET, which on a mismatch means the
   * read landed ahead of the drive it is about to cause. It is a true sentence
   * for the frame or two that state lasts, and it is not the fault sentence. */
  return `WINDOW NOT DRIVEN YET · ${numbers}`;
}



export function geometryTip(
  grid: GridSize,
  remote: GridSize,
  clients: number,
  state: WindowOwnership,
  now: number,
): string {
  const shape = `The lane's tmux window stands at ${say(remote)} while this pane's grid is `
    + `${say(grid)}, so tmux is showing this pane a viewport into a window it does not own and `
    + 'the rows below it, the accounts bar among them, cannot reach this screen. '
    + `${clients} client${clients === 1 ? ' is' : 's are'} attached to the lane.`;
  

  const cost = clients > 1
    ? ' Driving the window makes this pane\'s client the lane\'s only size voter, so every other '
      + 'terminal attached to this lane stops voting on the window size and is shown this pane\'s '
      + 'window inside its own. Resizing that terminal gives its vote back.'
    : '';
  if (state.kind === 'stuck') {
    return `${shape}${cost} This app set the window to follow its own client, made that client the `
      + 'lane\'s only size voter, and then resized the window outright, and the window still '
      + `stands at ${say(remote)}. Until it follows, the bar keeps showing the last readings the `
      + 'scanner proved rather than the raw rows underneath, so treat them as possibly stale.';
  }
  

  if (state.kind === 'unfit') {
    return `${shape}${cost} This app set the window to follow its own client and made that client `
      + 'the lane\'s only size voter, and the window did not move. It did NOT resize the window: '
      + 'it could not read how many rows the lane\'s tmux status line takes, and a window taller '
      + 'than the terminal showing it makes tmux scroll this pane and puts the lane\'s own bottom '
      + 'rows under the edge. Until the window follows, the bar keeps showing the last readings '
      + 'the scanner proved rather than the raw rows underneath, so treat them as possibly stale.';
  }
  if (windowLagging(state, now)) {
    return `${shape}${cost} This app has set the window to follow its own client and made that `
      + 'client the lane\'s only size voter, and is waiting for tmux to bring the window to the '
      + 'grid. The bar holds the last readings the scanner proved while it waits.';
  }
  /* PAST THE GRACE AND STILL DRIVING, and this is blocker B3 (WINDOWREPAIR).
   * This is the LONGEST HELD state on the whole path: `stuck` needs a drive to
   * answer `stuck`, and an answer is dropped whenever the grid moved under it,
   * so a drive that lands mid grow leaves the pane here with nothing to clear
   * it. The slot above has said WINDOW WILL NOT FOLLOW since the grace ran out,
   * and this sentence used to end on "it asks again on the next reading" with no
   * word at all about the readings above it, which by then are a held crop of a
   * frame that may be minutes old. It carries the same staleness sentence
   * `stuck` carries, because the pane is in the same place. */
  if (state.kind === 'driving') {
    return `${shape}${cost} This app set the window to follow its own client, made that client the `
      + 'lane\'s only size voter, and the window has not come to the grid. It asks again on the '
      + 'next reading. Until it follows, the bar keeps showing the last readings the scanner '
      + 'proved rather than the raw rows underneath, so treat them as possibly stale.';
  }
  if (state.kind === 'refused') {
    return `${shape} This app could not ask the lane host to move the window: ${state.detail}. `
      + 'Nothing here is a claim about tmux, only about the link to it.';
  }
  return `${shape}${cost} This app is about to drive the window to this pane's grid: it sets the `
    + 'window to follow its own client, makes that client the lane\'s only size voter, and reads '
    + 'the window back to prove it moved.';
}

/* ---------- the per-pane store ---------- */

const stands = new Map<string, WindowOwnership>();
const subs = new Set<() => void>();
let version = 0;

const UNASKED: WindowOwnership = { kind: 'unasked' };

/** Where this pane's ownership stands. `unasked` before anything has driven,
 *  and after teardown, so a torn-down pane reads no memory. */
export function paneOwnership(ptyId: string): WindowOwnership {
  return (ptyId && stands.get(ptyId)) || UNASKED;
}

/**
 * WRITE ONE PANE'S OWNERSHIP. lib/laneGeometry is the only production writer,
 * the same one-writer shape lib/veil and lib/laneGeometry both keep: two
 * writers of one fact with two copies of the rules is how surfaces come to
 * disagree.
 *
 * Publishes only when the answer MOVED, because the readers re-render on every
 * bump and a settled pane re-asserting the same state 45 seconds later is not
 * news.
 */
export function noteOwnership(ptyId: string, next: WindowOwnership): boolean {
  if (!ptyId) return false;
  const prev = stands.get(ptyId);
  if (prev && JSON.stringify(prev) === JSON.stringify(next)) return false;
  stands.set(ptyId, next);
  version += 1;
  subs.forEach((cb) => cb());
  return true;
}

/** Drop a pane's ownership on teardown. */
export function forgetOwnership(ptyId: string): void {
  if (stands.delete(ptyId)) {
    version += 1;
    subs.forEach((cb) => cb());
  }
}

export function onOwnershipChange(cb: () => void): () => void {
  subs.add(cb);
  return () => subs.delete(cb);
}

export function ownershipVersion(): number {
  return version;
}

/** The damper's read, by pane. */
export function paneWindowLagging(ptyId: string, now: number): boolean {
  return windowLagging(paneOwnership(ptyId), now);
}

/** The veil's read, by pane. `grid` is the geometry the pane is drawing at; an
 *  ownership record proven at another one is not evidence about it. */
export function paneWindowUnfollowed(ptyId: string, grid?: GridSize): boolean {
  return windowUnfollowed(paneOwnership(ptyId), grid);
}

/** The one wake a driving pane arms, by pane. 0 is "arm nothing". */
export function paneFollowDeadline(ptyId: string): number {
  return followDeadline(paneOwnership(ptyId));
}

/** Tests only, the same courtesy lib/veil and lib/laneGeometry extend. */
export function resetOwnershipForTest(): void {
  stands.clear();
  version = 0;
}
