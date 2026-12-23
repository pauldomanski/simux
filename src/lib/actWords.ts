


/** The one Finder verb, and every sentence built on it. */
export const FINDER_WORDS = {
  /** The door, the key and the menu row. */
  door: 'Show in Finder',
  /** A key whose press saves a copy first and then shows it. */
  saveThenShow: 'Save it to Downloads and show it in Finder',
  /** What a door that cannot show a kind of file says to do instead. */
  useDoor: 'Use Show in Finder.',
  /** The working word while Finder is asked. */
  working: 'Asking Finder',
  /** Said after the save sentence once Finder shows the copy it made. */
  showsIt: 'Finder shows it.',
} as const;

/** The tip of a key that shows one path in Finder. */
export function showPathInFinder(path: string): string {
  return `Show ${path} in Finder`;
}

/** What a Finder door says once Finder has the file in front. */
export function finderShows(name: string): string {
  return `Finder shows ${name}.`;
}

/** What a Finder door says when Finder would not show it. */
export function finderCouldNotShow(name: string): string {
  return `Finder could not show ${name}.`;
}

/** THE ONE SAVE SENTENCE: the file's name, never its path. */
export function savedSentence(name: string): string {
  return `Saved ${name} to Downloads.`;
}

/** The working line while a download runs, in the same shape as the sentence it ends in. */
export function savingSentence(name: string): string {
  return `Saving ${name} to Downloads.`;
}

/** The one line a save that failed gets: what stopped it, in a plain sentence. */
export function saveFailedSentence(reason: string): string {
  return `That file could not be saved: ${reason}.`;
}

/** Said after the save sentence when a folder came as one packed file. */
export const PACKED_WORDS = 'The folder is packed as one file.';

/** The working line while a note's Download runs before its name is known. */
export const SAVING_WORDS = 'Saving to Downloads';

/** OPENED, SAID ONLY ONCE THE THING IS IN FRONT (fix 6; ask 418f48, 16 Nov 2026: "It said Opened in SIMUX. Nothing
 *  opened in SIMUX"). A caller asks lib/inFront before it says any of these. */
export const OPENED_WORDS = {
  short: 'Opened.',
  inSimux: 'Opened in SIMUX.',
  inItsTab: 'Opened in its tab.',
  inNewTab: 'Opened in a new tab.',
  onThisMac: 'Opened on this Mac.',
  /** What is said instead while Assistant's chat stands over the place it opened in. */
  covered: "Open behind Assistant's chat. Close her chat to see it.",
} as const;
