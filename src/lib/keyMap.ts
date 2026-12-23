


/* ---------------------------------------------------------------------------------------------------------------------
 * THE PREDICATES
 * ------------------------------------------------------------------------------------------------------------------- */

/** The parts of a key press the predicates read. A DOM KeyboardEvent, a React keyboard event's native event, and a plain
 *  object in a test all satisfy it. */
export interface KeyPress {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  /** The legacy code. 229 means the input method is handling the press. */
  keyCode?: number;
}

/** The legacy key code every engine gives a press its input method is handling. */
export const IME_KEY_CODE = 229;

/**
 * IS THIS PRESS THE INPUT METHOD'S? Then no handler acts on it: no Enter sends, no Escape goes home, no digit picks.
 *
 * TWO SHAPES, because the engines differ. Chromium marks every press inside a composition `isComposing`. Safari's
 * WebKit, the engine of his app's window, is known to end the composition FIRST and only then send the Enter that
 * committed it, with `isComposing` false and the key code 229, so a handler that reads `isComposing` alone would send
 * the half written line the moment a Japanese or Chinese writer accepts a word. Both shapes are the input method's.
 * (That WKWebView on his Mac sends the second shape is UNPROVEN here: the matrix dispatches both shapes in both
 * engines; a hub press with a Japanese input source proves it.)
 */
export function isComposingKey(e: KeyPress): boolean {
  return e.isComposing === true || e.keyCode === IME_KEY_CODE;
}

/** Any of Command, Control, Option or Shift held. */
function chorded(e: KeyPress): boolean {
  return e.metaKey === true || e.ctrlKey === true || e.altKey === true || e.shiftKey === true;
}

/** A plain press of Escape: no chord, not a held key, not the input method's. */
export function plainEscape(e: KeyPress): boolean {
  return e.key === 'Escape' && !chorded(e) && e.repeat !== true && !isComposingKey(e);
}

/** A plain press of Enter, the one that sends from a reply box: no chord (Shift with it makes a new line), not the
 *  input method's. A held Enter still counts here; a handler that must not repeat reads `repeat` itself. */
export function plainEnter(e: KeyPress): boolean {
  return e.key === 'Enter' && !chorded(e) && !isComposingKey(e);
}

/** The send chord, Command (or Control) with Enter, as an eval sends with it. Never the input method's. */
export function sendChord(e: KeyPress): boolean {
  return e.key === 'Enter' && (e.metaKey === true || e.ctrlKey === true) && e.altKey !== true && !isComposingKey(e);
}

/** The digit that picks the numbered choice it names, 1 to 9 with no Command, Control or Option, or null. Never the
 *  input method's. Shift is allowed: a layout that types its digits with Shift (French, for one) still picks, as the
 *  inbox's keys always have. */
export function pickDigit(e: KeyPress): number | null {
  if (e.metaKey === true || e.ctrlKey === true || e.altKey === true || isComposingKey(e)) return null;
  return /^[1-9]$/.test(e.key) ? Number(e.key) : null;
}

/* ---------------------------------------------------------------------------------------------------------------------
 * THE CHORDS A FEATURE TAKES HERE
 *
 * A new chord is read against this table and lib/shortcuts (`readChord`, `MENU_SHORTCUTS`), which hold every Command
 * chord the app answers today, and registered here, so the next feature sees it taken. Command F stays the browser
 * tab's own (and a lane chat's find, when it comes), and Escape stays the stage's.
 * ------------------------------------------------------------------------------------------------------------------- */

/** One chord a feature took, in the words a menu would print it, and the feature. */
export interface TakenChord { chord: string; feature: string }

/**
 * FIND WHAT YOU SAID ACROSS EVERY LANE (pitch 81, ask 270243): Command Shift F, the Mac's own "find in every file" chord
 * beside Command F's "find here". Free: no menu item, no Command handler in the app, and not one of the chords a web
 * page keeps (`dmux_webtab::PAGE_CHORDS`). Not a menu item, so a page that holds the keyboard keeps it; the app's own
 * keydown answers it everywhere else.
 */
export const FIND_SAID_CHORD: TakenChord = { chord: 'Cmd+Shift+F', feature: 'Find what you said across every lane' };

/**
 * QUOTE A LINE BACK (pitch 84, ask 5a986a): Command Shift Period, read in lib/shortcuts `readChord` by the physical key
 * or the shifted character. Registered here at the features join (21 Oct 2026) so the table names every chord a feature
 * took; the reading is unchanged.
 */
export const QUOTE_BACK_CHORD: TakenChord = { chord: 'Cmd+Shift+.', feature: 'Quote the words selected in the chat' };

/** Every chord a feature took here, newest last. Command F, find in this chat, is in {@link CHORDS} below. */
export const TAKEN_CHORDS: readonly TakenChord[] = [FIND_SAID_CHORD, QUOTE_BACK_CHORD];

/** Command with Shift and F, no Control (the shell's) and no Option, never the input method's. */
export function findSaidChord(e: KeyPress): boolean {
  return e.metaKey === true && e.ctrlKey !== true && e.shiftKey === true && e.altKey !== true
    && e.key.toLowerCase() === 'f' && !isComposingKey(e);
}

/* ---------------------------------------------------------------------------------------------------------------------
 * THE TABLE
 * ------------------------------------------------------------------------------------------------------------------- */

/** Every place the table covers: the silk brief's matrix, place for place. */
export const PLACES = [
  'chat', 'message-box', 'inline-note', 'page-sealed', 'page-scripted', 'eval', 'picture', 'pdf', 'film', 'settings',
  'inbox-panel',
] as const;
export type Place = (typeof PLACES)[number];

/** Every press the table covers. `Done` is a press of a note's Done control; `Digit` is the keys 1 to 9. */
export const KEYS = ['Escape', 'Enter', 'Cmd+Enter', 'Done', 'Digit'] as const;
export type KeyName = (typeof KEYS)[number];

/**
 * WHAT A PRESS DOES. Each act is something the matrix can see happen, or see not happen:
 *   home   back to the lane's chat in one press: nothing stands over it, it is drawn, the keyboard is in the message box.
 *   fold   the note folds under its row; the keyboard stays in the inbox; the chat is drawn.
 *   close  the layer closes (a dialog), and the keyboard goes back where it was before the layer opened.
 *   lane   the lane's own key: the press goes to the lane (the one Escape cell that does: his 12 Oct pick).
 *   send   what the field holds is sent, and the field empties; a press mid composition sends nothing.
 *   open   the selected row's note opens.
 *   pick   the numbered choice is picked and held, with its Undo; a digit past the last choice does nothing.
 *   done   the note's Done is pressed: its acknowledgement draws at once and holds, with its Undo.
 *   own    the press is the page's own: its handler runs inside it, and nothing outside it moves.
 *   type   the character is typed into the field that holds the keyboard, and nowhere else.
 *   none   nothing moves, nothing is typed anywhere, and nothing reaches a lane.
 */
export type Act = 'home' | 'fold' | 'close' | 'lane' | 'send' | 'open' | 'pick' | 'done' | 'own' | 'type' | 'none';

/** One cell: the act, and the sentence that says it. */
export interface Cell { act: Act; says: string }

/** One place: where the keyboard is while its keys are pressed, where it goes after Escape, and the five cells. */
export interface PlaceKeys {
  /** The active input: the one thing that owns the keyboard in this place. */
  input: string;
  /** Where the keyboard goes after this place's Escape. */
  after: string;
  keys: Record<KeyName, Cell>;
}

const NEVER_LANE = 'nothing reaches a lane';
const NOT_IN_BOX = 'never typed into the message box';



export const KEY_TABLE: Record<Place, PlaceKeys> = {
  chat: {
    input: 'the chat itself, after a press on its words: nothing stands over it, the message box is not focused',
    after: 'the message box, the chat unchanged',
    keys: {
      Escape: { act: 'none', says: `stays at the chat, and the keyboard comes to the message box (lib/escapeHome, 17 Nov 2026); ${NEVER_LANE} (the lane's own Escape is the empty message box's)` },
      Enter: { act: 'none', says: `does nothing; ${NEVER_LANE}` },
      'Cmd+Enter': { act: 'none', says: 'does nothing' },
      Done: { act: 'none', says: 'the chat offers no Done' },
      Digit: { act: 'none', says: `does nothing; ${NOT_IN_BOX}` },
    },
  },
  'message-box': {
    input: 'the message box of the lane in front, the chat alone on screen',
    after: 'the message box: the lane was sent its Escape (an empty box), or nothing happened (a box with words)',
    keys: {
      Escape: { act: 'lane', says: 'an empty box sends the lane its Escape, its interrupt (his 12 Oct pick); a box with words keeps them and sends nothing' },
      Enter: { act: 'send', says: 'sends the words to the lane and empties the box; mid composition it sends nothing' },
      'Cmd+Enter': { act: 'send', says: 'sends the words, as Enter does; mid composition it sends nothing' },
      Done: { act: 'none', says: 'the message box offers no Done' },
      Digit: { act: 'type', says: 'types the digit into the box' },
    },
  },
  'inline-note': {
    input: 'the note open under its row in the inbox: its answer box as it opens',
    after: 'the inbox, on the note\'s row; the chat stays drawn beside it',
    keys: {
      Escape: { act: 'fold', says: `folds the note under its row; the keyboard stays in the inbox; ${NEVER_LANE}` },
      Enter: { act: 'send', says: 'sends his answer from the answer box; an empty box sends nothing; mid composition it sends nothing' },
      'Cmd+Enter': { act: 'send', says: 'sends his answer, as Enter does; mid composition it sends nothing' },
      Done: { act: 'done', says: 'an action note\'s Done draws its acknowledgement at once and holds it, with its Undo' },
      Digit: { act: 'type', says: `types the digit into the answer box; ${NOT_IN_BOX}` },
    },
  },
  'page-sealed': {
    input: 'the sheet that holds the page: a page drawn without its scripts never holds the keyboard, and a press inside it hands the keyboard to the sheet',
    after: 'the message box, the chat alone on screen',
    keys: {
      Escape: { act: 'home', says: `back to the chat in one press, after a press inside the page; ${NEVER_LANE}` },
      Enter: { act: 'none', says: `does nothing; ${NEVER_LANE}` },
      'Cmd+Enter': { act: 'none', says: 'does nothing' },
      Done: { act: 'none', says: 'a page offers no Done' },
      Digit: { act: 'type', says: 'a character typed over what stands on the sheet brings the message box back with it, the keyboard after it: he starts typing to the lane (lib/oneBox)' },
    },
  },
  'page-scripted': {
    input: 'the page, after a press inside it: its own buttons and fields take the keys',
    after: 'the message box, the chat alone on screen',
    keys: {
      Escape: { act: 'home', says: `the page has it first; a press it leaves alone comes back to SIMUX and goes to the chat; ${NEVER_LANE}` },
      Enter: { act: 'own', says: 'the page\'s own: its focused button or field answers it' },
      'Cmd+Enter': { act: 'own', says: 'the page\'s own' },
      Done: { act: 'none', says: 'the page\'s stage offers no Done: the note\'s Done stands under its row in the inbox (the inline note\'s cell)' },
      Digit: { act: 'own', says: `the page's own: typed into its field, if it has one; ${NOT_IN_BOX}` },
    },
  },
  eval: {
    input: 'the eval on the stage, after a press on it: its own keys (P, F, N, the arrows, the zoom keys, the send chord)',
    after: 'the message box, the chat alone on screen',
    keys: {
      Escape: { act: 'home', says: `back to the chat in one press; ${NEVER_LANE}` },
      Enter: { act: 'none', says: `does nothing; ${NOT_IN_BOX}` },
      'Cmd+Enter': { act: 'none', says: 'the send chord of an eval whose Send stands on the stage (the film, below); a gallery whose pick stands in the inbox sends by that pick, so here it does nothing' },
      Done: { act: 'none', says: 'an eval offers its Send, not a Done' },
      Digit: { act: 'none', says: `1 shows a picture at its actual size and the rest do nothing; ${NOT_IN_BOX}` },
    },
  },
  picture: {
    input: 'the picture on the stage, after a press on it',
    after: 'the message box, the chat alone on screen',
    keys: {
      Escape: { act: 'home', says: `back to the chat; a picture his press zoomed comes back whole first (its own Escape), then the next press goes home; ${NEVER_LANE}` },
      Enter: { act: 'none', says: `does nothing; ${NOT_IN_BOX}` },
      'Cmd+Enter': { act: 'none', says: 'does nothing' },
      Done: { act: 'none', says: 'the picture\'s stage offers no Done: the note\'s Done stands under its row in the inbox (the inline note\'s cell)' },
      Digit: { act: 'type', says: 'a key the picture does not answer itself (its zoom keys are its own): a character typed over what stands on the sheet brings the message box back with it, the keyboard after it: he starts typing to the lane (lib/oneBox)' },
    },
  },
  pdf: {
    input: 'the PDF on the stage, after a press on it',
    after: 'the message box, the chat alone on screen',
    keys: {
      Escape: { act: 'home', says: `back to the chat in one press; ${NEVER_LANE}` },
      Enter: { act: 'none', says: `does nothing; ${NOT_IN_BOX}` },
      'Cmd+Enter': { act: 'none', says: 'does nothing' },
      Done: { act: 'none', says: 'the PDF reader offers no Done (law 9, asks b00973 and 75573e): the note\'s Done stands under its row in the inbox (the inline note\'s cell)' },
      Digit: { act: 'type', says: 'a character typed over what stands on the sheet brings the message box back with it, the keyboard after it: he starts typing to the lane (lib/oneBox)' },
    },
  },
  film: {
    input: 'a film to judge on the stage, after a press on the film',
    after: 'the message box, the chat alone on screen',
    keys: {
      Escape: { act: 'home', says: `back to the chat in one press; ${NEVER_LANE}` },
      Enter: { act: 'none', says: `does nothing; ${NOT_IN_BOX}` },
      'Cmd+Enter': { act: 'send', says: 'the send chord of the eval the film is part of: its verdicts go' },
      Done: { act: 'none', says: 'a film offers no Done' },
      Digit: { act: 'none', says: `does nothing; ${NOT_IN_BOX}` },
    },
  },
  settings: {
    input: 'the Settings dialog, its first control as it opens',
    after: 'where the keyboard was before Settings opened: the message box',
    keys: {
      Escape: { act: 'close', says: `closes Settings and the chat is in front again; ${NEVER_LANE}` },
      Enter: { act: 'own', says: 'presses the focused control of the dialog, as a dialog does' },
      'Cmd+Enter': { act: 'none', says: 'does nothing' },
      Done: { act: 'close', says: 'Settings\' own Done closes it, as Escape does, and the keyboard goes back where it was' },
      Digit: { act: 'none', says: `types only into a field of the dialog; ${NOT_IN_BOX}` },
    },
  },
  'inbox-panel': {
    input: 'the inbox panel, a row of its list after a press on it',
    after: 'the message box, the chat alone on screen',
    keys: {
      Escape: { act: 'home', says: `back to the chat; ${NEVER_LANE}` },
      Enter: { act: 'open', says: 'opens the selected row\'s note' },
      'Cmd+Enter': { act: 'none', says: 'does nothing' },
      Done: { act: 'none', says: 'the list offers no Done of its own: an action row\'s Done is in its note, open under the row' },
      Digit: { act: 'pick', says: `on a decision row picks the choice it names, held with its Undo; past the last choice nothing; ${NOT_IN_BOX}` },
    },
  },
};

/* ---------------------------------------------------------------------------------------------------------------------
 * THE APP'S OWN CHORDS
 * ------------------------------------------------------------------------------------------------------------------- */

/**
 * A COMMAND CHORD SIMUX TAKES FROM ONE PLACE ONLY, and where it is left alone. The places above are judged by the five
 * presses every place answers; a chord here is answered in one place, and everywhere else it is not SIMUX's: no handler
 * prevents it, so it goes on to whatever holds the keyboard. A new chord is registered here, once, under the spelling
 * the native menu would use, so two features never take the same chord (the wave after polish, 21 Oct 2026).
 */
export interface Chord {
  /** Where SIMUX answers the chord. */
  place: string;
  /** What the press does there. */
  does: string;
  /** Where the chord is never SIMUX's, and goes on as it would without SIMUX. */
  leaves: string;
}



export const CHORDS = {
  'Cmd+F': {
    place: 'the lane\'s chat, with the keyboard in its words or in its message box and nothing standing over it',
    does: 'opens the find bar at the top of the chat, the keyboard in its field; pressed again, takes the keyboard back to the field with its words selected',
    leaves: 'a browser tab or a page on the stage, a terminal, the inbox, a dialog, and every place a sheet stands over the chat',
  },
} as const satisfies Record<string, Chord>;

/** Command F alone: no Control, Option or Shift, not mid composition. The find chord ({@link CHORDS}). */
export function findChord(e: KeyPress): boolean {
  return e.key.toLowerCase() === 'f' && e.metaKey === true && e.ctrlKey !== true && e.altKey !== true
    && e.shiftKey !== true && !isComposingKey(e);
}

/** The act of one cell. */
export function actOf(place: Place, key: KeyName): Act {
  return KEY_TABLE[place].keys[key].act;
}

/** Does any press in this place send a lane its Escape? Only the message box, empty, at the chat alone. */
export function escapeReachesLane(place: Place): boolean {
  return actOf(place, 'Escape') === 'lane';
}
