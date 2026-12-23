/** The protocol grid can exceed the visible card, but must match the PTY. */
export const MIN_ATTACH_COLS = 20;
export const MIN_ATTACH_ROWS = 20;

/**
 * THE FEWEST ROWS THIS APP EVER VOTES FOR A LANE'S WINDOW: thirty, the rows every lane attach is born at
 * (`SPAWN_ROWS` in lib/pty; tests/laneVoteFloor.test.tsx holds the two numbers together).
 *
 * WHAT IT CLOSES, measured on the server on 9 and 10 Oct 2026 (the system steward's mail 1791583078 and 1791583105).
 * The app's attach is the lane's size voter, and the window follows it. One seat stood in a tab of three short tiles,
 * so its three attaches voted 163x20, 77x20 and 77x23, and the lane's window followed them down to 20 rows. At 20 rows
 * the lane's task list pushed its own input line off the bottom of the screen, the estate's mail paster could not see
 * what it had pasted, and mail to that lane stalled 10 to 16 minutes, three times. A resize from the server was undone
 * within a minute, because the window follows the app by design. So the app is the only place this can be held.
 *
 * WHY THIRTY AND NOT A NUMBER OFF A TILE. It is the height every lane already stands at before any tile has measured
 * it, the height the hub's own app holds every lane at, and the height the estate's own tools were written against.
 * A lane that is never opened keeps it for good. So this floor never asks a lane for a row it does not already hold
 * somewhere; it only stops a short tile taking rows away.
 *
 * WHAT HE SEES IN A SHORT TILE. The grid hangs from the bottom line of its box (`.xtermHost > .xterm` in
 * TerminalPane.module.css), so a grid taller than the tile loses rows off the TOP, never the bottom: the newest rows
 * and the input stay where they were.
 *
 * ONLY A LANE. A shell on his Mac or on the server shares its size with nobody and prints from the top of an empty
 * screen, so a floor there would hide a fresh prompt above a short tile. The caller says which pane is a lane's.
 */
export const LANE_VOTE_ROWS = 30;

export function gridBelowAttachFloor(cols: number, rows: number): boolean {
  if (!Number.isFinite(cols) || !Number.isFinite(rows)) return false;
  if (!(cols > 0) || !(rows > 0)) return false;
  return cols < MIN_ATTACH_COLS || rows < MIN_ATTACH_ROWS;
}

/** Keep the viewport measurement separate from this decoder/transport size. `voteRows` is the lane's own floor
 *  (`LANE_VOTE_ROWS` on a lane's attach, nothing on any other terminal): it only ever raises the rows. */
export function protocolGrid(cols: number, rows: number, voteRows = 0): { cols: number; rows: number } {
  const vote = Number.isFinite(voteRows) && voteRows > 0 ? Math.floor(voteRows) : 0;
  return {
    cols: Math.max(MIN_ATTACH_COLS, Math.floor(cols)),
    rows: Math.max(MIN_ATTACH_ROWS, vote, Math.floor(rows)),
  };
}
