

import { useSyncExternalStore } from 'react';
import type { AskItem } from './ask';
import { heldMediaDoorOrigin } from './mediaDoor';
import { mirrorPagePoints, onPagePointsChange, pagePoints, type PagePoints } from './pagePoint';
import type { StageNote } from './stageNote';

/** How the page was sent: full screen on the other display (his pick), or, with one screen, a window of its own here. */
export type SendHow = 'other' | 'pop';

/** Every word this puts on screen. */
export const SECOND_SCREEN_WORDS = {
  toOther: 'To other screen',
  toOtherTip: 'Put the page full screen on your other screen',
  oneScreen: 'Only one screen is connected.',
  popOutInstead: 'Pop out instead',
  popOutInsteadTip: 'Open the page in a window of its own instead',
  away: 'On your other screen',
  awayHere: 'In its own window',
  opening: 'Opening on your other screen',
  bringBack: 'Bring back',
  bringBackTip: 'Bring the page back here (Esc)',
  noWindow: 'The other window did not open, so the page is back here.',
  closed: 'The page window closed, so the page is back here.',
  screenGone: 'Your other screen went away, so the page is back here.',
  movedHome: 'The page window moved to this screen, so the page is back here.',
  waiting: 'Waiting for SIMUX on your main screen',
  backHome: 'The page is back on your main screen.',
  windowLabel: (page: string): string => `${page}, on your other screen`,
} as const;

/** How long a window that was asked for may take to say it is up before the page comes back, in ms. A page window boots
 *  the whole app: the real app's in a moment, the prototype's over his link in up to a minute (its first load took 69 s
 *  in SIMUX's tab on 16 Oct). Bring back stands in the head the whole time. */
export const SECOND_SCREEN_OPEN_WAIT_MS = 75_000;

/** How long a plain line about the page coming back stands in the stage's head, in ms. */
export const SECOND_SCREEN_LINE_MS = 6_000;

/* ---- THE DOOR --------------------------------------------------------------------------------------------------------- */

/** One message between this window and the page's window. Plain data, so it crosses any channel. */
export type SecondScreenMessage =
  /** The page's window is up and waiting to be told what to show. */
  | { t: 'hello' }
  /** What to show: the note, its page, how it was sent, the page's name, and the media door this window found, so the
   *  page's window reads the same door and opens no forward of its own (lib/mediaDoorForward is the main window's). */
  | { t: 'show'; note: StageNote; item: AskItem; how: SendHow; title: string; door: string | null }
  /** One page's points, as the window that wrote them holds them now. */
  | { t: 'points'; key: string; state: PagePoints }
  /** A new point was made over there: the box here takes the keyboard. */
  | { t: 'pointed'; key: string }
  /** A letter typed over there, for the box here. */
  | { t: 'type'; key: string; letter: string }
  /** Bring the page back. From the page's window, `why` says why it went: his key (none), its window closing, or its
   *  screen going away. From here, it tells the page's window to close. */
  | { t: 'back'; from: 'main' | 'page'; why?: BackWhy };

/** Why the page came back on its own: its window closed, its window never came up, its screen went away, or its window
 *  was moved onto the main window's display. */
export type BackWhy = 'closed' | 'failed' | 'screen' | 'moved';

/** The plain line each reason says here. */
export const BACK_WORDS: Readonly<Record<BackWhy, string>> = {
  closed: SECOND_SCREEN_WORDS.closed,
  failed: SECOND_SCREEN_WORDS.noWindow,
  screen: SECOND_SCREEN_WORDS.screenGone,
  moved: SECOND_SCREEN_WORDS.movedHome,
};

/** What the machine says about its screens, read at the moment of the send. */
export interface ScreensRead {
  /** How many displays are connected now. */
  count: number;
}

/** WHOEVER CAN MAKE A WINDOW. Opening is synchronous, inside his press, because a browser takes a window asked for later
 *  for a popup; a door that must ask the machine first (the real app's) answers at once and does the rest itself. */
export interface SecondScreenDoor {
  /** The displays now: at once where the door can tell at once (the prototype, inside his press), or once the machine
   *  has answered (the real app reads availableMonitors and currentMonitor at the press). */
  screens(): ScreensRead | Promise<ScreensRead>;
  /** Open the page's window, named `title`. False when refused. */
  open(how: SendHow, title: string): boolean;
  /** Close the page's window: from the main window, the one it opened; from the page's window, itself. */
  close(): void;
  /** Bring this window to the front, so the box here takes the keyboard (the real app's main window; a browser page
   *  cannot take the focus from another window, so the prototype's does what a page may). */
  focusHere?(): void;
  /** Say something to the other window. */
  post(message: SecondScreenMessage): void;
  /** Hear the other window. */
  listen(hear: (message: SecondScreenMessage) => void): () => void;
}

/* ---- THE ONE MEMORY --------------------------------------------------------------------------------------------------- */

/** The page standing on his other screen, seen from this window. */
export interface AwayPage {
  /** The stage's note, and the page it runs. */
  note: StageNote;
  item: AskItem;
  /** The page's name as the stage's head says it. */
  title: string;
  /** The note's chat (lib/pageChatFold `pageChatKey`) and the page's points (lib/pagePoint `pagePointKey`). */
  chatKey: string;
  pointKey: string;
  how: SendHow;
  /** Asked for and not yet up, or up. */
  phase: 'opening' | 'open';
}

interface State {
  door: SecondScreenDoor | null;
  away: AwayPage | null;
  /** One plain line about the page coming back, and when it was said. */
  line: { words: string; at: number } | null;
  /** He asked for the other screen with only one connected: the key says so and offers Pop out instead. */
  oneScreen: boolean;
}

let state: State = { door: null, away: null, line: null, oneScreen: false };
let stamp = 0;
const listeners = new Set<() => void>();

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

function set(next: Partial<State>): void {
  state = { ...state, ...next };
  stamp += 1;
  for (const listen of [...listeners]) listen();
}

function useSecondScreenState(): State {
  useSyncExternalStore(subscribe, () => stamp, () => stamp);
  return state;
}

/** True while a door can make the page's window, so the stage offers the key; false is today's stage. */
export function useSecondScreenOn(): boolean {
  return useSecondScreenState().door !== null;
}

/** The door set now, or null. */
export function secondScreenDoor(): SecondScreenDoor | null {
  return state.door;
}

/** SET THE DOOR (the real app's window maker in main.tsx, or the prototype's boot). Null takes it away. */
export function setSecondScreenDoor(door: SecondScreenDoor | null): void {
  if (state.door === door) return;
  unhear?.();
  unhear = null;
  set({ door });
  if (door !== null) unhear = door.listen(hear);
}

/** The page on the other screen now, or null. */
export function awayPage(): AwayPage | null {
  return state.away;
}

/** {@link awayPage} for one stage's chat, kept current: null when the page on the other screen is another's. */
export function useAwayPage(chatKey: string | null): AwayPage | null {
  const now = useSecondScreenState();
  return chatKey !== null && now.away?.chatKey === chatKey ? now.away : null;
}

/** The line about the page coming back, while it stands, or null. */
export function secondScreenLine(): string | null {
  return state.line === null ? null : state.line.words;
}

/** {@link secondScreenLine}, kept current. */
export function useSecondScreenLine(): string | null {
  const now = useSecondScreenState();
  return now.line === null ? null : now.line.words;
}

/** ONLY ONE SCREEN: the key that asked says so in plain words, and offers Pop out instead, until he answers it, presses
 *  Escape or {@link SECOND_SCREEN_LINE_MS} goes by. */
export function sayOneScreen(on: boolean): void {
  if (state.oneScreen !== on) set({ oneScreen: on });
}

/** {@link sayOneScreen}, kept current. */
export function useOneScreen(): boolean {
  return useSecondScreenState().oneScreen;
}

/** The door, kept current: the page's window hears the main window on it. */
export function useSecondScreenDoor(): SecondScreenDoor | null {
  return useSecondScreenState().door;
}

/** The plain line, for {@link SECOND_SCREEN_LINE_MS}. */
function say(words: string): void {
  const at = Date.now();
  set({ line: { words, at } });
  window.setTimeout(() => {
    if (state.line?.at === at) set({ line: null });
  }, SECOND_SCREEN_LINE_MS);
}

/* ---- SENDING AND BRINGING BACK ---------------------------------------------------------------------------------------- */

let openTimer: number | null = null;
let unhear: (() => void) | null = null;
let unwatchPoints: (() => void) | null = null;
/** Hooks the main window answers a point and a letter from over there with: the chat opens, the box takes the keyboard. */
let onPointed: ((chatKey: string, letter: string) => void) | null = null;

/** WHAT THE CHAT DOES WHEN A POINT OR A LETTER COMES FROM THE OTHER SCREEN (lib/pageChatFold `openPageChat`), set by the
 *  stage. Kept as a hook so this file needs nothing of the chat. */
export function setSecondScreenPointed(handler: ((chatKey: string, letter: string) => void) | null): void {
  onPointed = handler;
}

/** A count of displays as a door said it; one when it cannot tell. */
function countOf(read: ScreensRead | null | undefined): number {
  const count = read?.count;
  return typeof count === 'number' && Number.isFinite(count) && count >= 1 ? Math.floor(count) : 1;
}

/** How many displays the door sees now: a number at once where the door can tell at once, so the browser's window is
 *  still opened inside his press, or a promise where the machine must be asked. One when it cannot tell. */
export function screensNow(): number | Promise<number> {
  const door = state.door;
  if (door === null) return 1;
  try {
    const read = door.screens();
    if (read instanceof Promise) return read.then(countOf, () => 1);
    return countOf(read);
  } catch {
    return 1;
  }
}

/** HIS PRESS OF THE KEY: with two screens or more the page goes over (`send`), with one the key says so and offers Pop
 *  out instead. */
export function sendToOtherScreen(send: () => void): void {
  const decide = (count: number): void => {
    if (count < 2) sayOneScreen(true);
    else send();
  };
  const read = screensNow();
  if (typeof read === 'number') decide(read);
  else void read.then(decide);
}

/**
 * SEND THE PAGE TO THE OTHER SCREEN, from his press (synchronous, so the window is opened inside it). This screen folds
 * at once, and the page comes back with a plain line if its window does not say it is up in time. True when the window
 * was asked for.
 */
export function sendPageAway(o: { note: StageNote; item: AskItem; title: string; chatKey: string; pointKey: string; how: SendHow }): boolean {
  const door = state.door;
  if (door === null || state.away !== null) return false;
  set({
    away: { note: o.note, item: o.item, title: o.title, chatKey: o.chatKey, pointKey: o.pointKey, how: o.how, phase: 'opening' },
    line: null,
    oneScreen: false,
  });
  /* A WINDOW THE BROWSER REFUSED MAY STILL COME UP (a SIMUX browser tab hands a refused window on as a link, which opens
   * as a tab beside), so what the door answers decides nothing here: the page waits for its window to say it is up
   * either way, and comes back with a plain line if it never does. */
  try {
    door.open(o.how, o.title);
  } catch {
    /* A door that throws is a window that never says it is up: the wait below brings the page back. */
  }
  watchPoints(o.pointKey);
  if (openTimer !== null) window.clearTimeout(openTimer);
  openTimer = window.setTimeout(() => {
    openTimer = null;
    if (state.away?.phase === 'opening') bringPageBack({ words: SECOND_SCREEN_WORDS.noWindow, tell: true });
  }, SECOND_SCREEN_OPEN_WAIT_MS);
  return true;
}

/** BRING THE PAGE BACK to the stage: from either screen's key, Escape on either, its window closing or its screen going.
 *  `words` is the plain line to say here; `tell` closes the page's window. */
export function bringPageBack(o: { words?: string; tell?: boolean } = {}): void {
  const was = state.away;
  if (was === null) return;
  if (openTimer !== null) {
    window.clearTimeout(openTimer);
    openTimer = null;
  }
  unwatchPoints?.();
  unwatchPoints = null;
  set({ away: null });
  if (o.tell !== false) {
    try {
      state.door?.post({ t: 'back', from: 'main' });
      state.door?.close();
    } catch {
      /* A window already gone has nothing to close. */
    }
  }
  if (o.words !== undefined) say(o.words);
}

/** THE POINTS GO OVER as he makes and clears them here (a chip's x in the box, a send), so the markers there agree. */
function watchPoints(pointKey: string): void {
  unwatchPoints?.();
  unwatchPoints = onPagePointsChange((key, mirrored) => {
    if (key !== pointKey || mirrored) return;
    state.door?.post({ t: 'points', key, state: pagePoints(key) });
  });
}

/** TYPING STAYS ON THIS SCREEN: this window takes the keyboard, by the door where it can raise a window (the real
 *  app's), else as a page may. */
function focusHere(): void {
  try {
    if (state.door?.focusHere !== undefined) state.door.focusHere();
    else window.focus();
  } catch {
    /* A window that may not take the focus keeps the box ready: his next letter over there is sent on. */
  }
}

/** WHAT THE MAIN WINDOW HEARS from the page's window. */
function hear(message: SecondScreenMessage): void {
  const away = state.away;
  if (away === null) return;
  switch (message.t) {
    case 'hello':
      if (openTimer !== null) {
        window.clearTimeout(openTimer);
        openTimer = null;
      }
      if (away.phase !== 'open') set({ away: { ...away, phase: 'open' } });
      state.door?.post({ t: 'show', note: away.note, item: away.item, how: away.how, title: away.title, door: heldMediaDoorOrigin() });
      state.door?.post({ t: 'points', key: away.pointKey, state: pagePoints(away.pointKey) });
      return;
    case 'points':
      if (message.key === away.pointKey) mirrorPagePoints(message.key, message.state);
      return;
    case 'pointed':
      if (message.key !== away.pointKey) return;
      onPointed?.(away.chatKey, '');
      focusHere();
      return;
    case 'type':
      if (message.key !== away.pointKey) return;
      onPointed?.(away.chatKey, message.letter);
      focusHere();
      return;
    case 'back':
      if (message.from !== 'page') return;
      /* A window that is gone, or on the wrong screen, is closed from here too: closing is safe twice. */
      bringPageBack({
        tell: message.why === 'screen' || message.why === 'moved',
        ...(message.why === undefined ? {} : { words: BACK_WORDS[message.why] }),
      });
      return;
    case 'show':
      return;
  }
}

/** Back to the first state, for a test. */
export function resetSecondScreenForTest(): void {
  if (openTimer !== null) window.clearTimeout(openTimer);
  openTimer = null;
  unhear?.();
  unhear = null;
  unwatchPoints?.();
  unwatchPoints = null;
  onPointed = null;
  state = { door: null, away: null, line: null, oneScreen: false };
  stamp += 1;
  for (const listen of [...listeners]) listen();
}
