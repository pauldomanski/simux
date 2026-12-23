/* A STABLE ELEMENT ID FOR AN INBOX ROW AND FOR AN OVERNIGHT FOLD, so a desk round on a Mac can find one named note.
 *
 * WebKit hands an element's `id` attribute to Accessibility as its DOM identifier, on every macOS SIMUX supports, so a
 * round that knows only a lane and a note's file name can find its row without the spoken name (which carries the
 * question and the lead sentence). The id is drawn nowhere and changes no accessible name, role or tab order.
 *
 *   row:   simux-note-<surface>--<lane>--<name>     e.g. simux-note-panel--ops-scribe--20261111t0705z-site-words
 *   fold:  simux-overnight-<surface>--<lane>        e.g. simux-overnight-panel--ops-scribe
 *
 * <surface> is a fixed word for where the row is drawn ('panel' or 'tray'), <lane> is the note's lane field, <name> is
 * the note's file name without its `.md`. Every character outside a to z, 0 to 9 and hyphen becomes a hyphen, one for
 * one, after lowercasing. ALL MACS: plain string work, no browser feature, nothing read from the machine. */

export type NoteRouteSurface = 'panel' | 'tray';

/** Lowercase, and every character outside a to z, 0 to 9 and hyphen becomes one hyphen. */
export function routePart(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9-]/gu, '-');
}

/** The id of an inbox row's expand control. `file` is the note's file name; a trailing `.md` is dropped first. */
export function noteRowId(surface: NoteRouteSurface, lane: string, file: string): string {
  return `simux-note-${surface}--${routePart(lane)}--${routePart(file.replace(/\.md$/iu, ''))}`;
}

/** The id of an overnight fold's show/hide control. */
export function overnightFoldId(surface: NoteRouteSurface, lane: string): string {
  return `simux-overnight-${surface}--${routePart(lane)}`;
}
