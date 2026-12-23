/* THE DOOR'S NAME, spelt once.
 *
 * Every control on a document bar wears `sidePaneDoor`, drawn in
 * ./SidePane.css, and the close mark on such a bar wears `sidePaneDoorMark`.
 * The TSX writes the global name rather than a module's `composes` of it,
 * because jsdom never resolves `composes` and the guard in
 * tests/barDoors.test.tsx has to see the same class on every door of every
 * bar. Read the sheet for why the door looks the way it does. */
export const DOOR = 'sidePaneDoor';
export const DOOR_MARK = 'sidePaneDoorMark';
