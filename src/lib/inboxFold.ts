

import { useSyncExternalStore } from 'react';

/** Why the panel stands folded: the stage wants the room, nothing is in it, or his own press. */
export type FoldWhy = 'room' | 'empty' | 'hand';

/** What the stage of the seat in front holds, as the fold reads it. */
export type StageHolds =
  /** The chat, a card beside it, or a note that does not want the room. */
  | 'free'
  /** A thing he works in that wants the stage's whole width. */
  | 'room'
  /** A note's page running, the design stage with its chat on the left (lib/protoStage). */
  | 'page-chat';

/** THE TYPES OF MESSAGE THAT WANT THE STAGE'S WHOLE WIDTH (components/kinds/slug): what he looks at or works in, where
 *  every point of width is the thing itself. The rest read at a column's width and leave the inbox beside them, so he
 *  can go from note to note. */
export const ROOM_KINDS: ReadonlySet<string> = new Set(['page', 'film', 'gallery', 'picture', 'pair']);

/** What the inbox holds in the scope it shows, read off the panel itself so it is exactly what he would see. */
export interface InboxHolds {
  /** The inbox has read its notes at least once. Before that nothing is known, and nothing folds for being empty. */
  read: boolean;
  /** Nothing waits on him and nothing was delivered: both sections would draw their empty line. */
  empty: boolean;
  /** How many notes wait on him: the count the rail shows. */
  waiting: number;
}

/** The stage of the seat in front, from the note on it (lib/stageNote) and the piece on it (lib/laneStage). */
export function stageHolds(
  note: { kind: 'card' | 'eval' | 'page'; slug: string | null; sheet?: boolean } | null,
  piece: { state: 'side' | 'flip'; kind?: string } | null,
): StageHolds {
  if (note !== null && note.kind === 'page') return 'page-chat';
  /* A BROWSER WANTS THE STAGE'S WHOLE WIDTH AT EITHER SIZE (the browser beside the chat, 15 Nov 2026, ask ef3981): beside
   * the chat it shares the stage with the chat, and the split needs the room a flipped page had (lib/laneStageSplit). */
  if (piece !== null && (piece.state === 'flip' || piece.kind === 'web')) return 'room';
  if (note !== null && note.slug !== null && ROOM_KINDS.has(note.slug)) return 'room';
  /* `sheet`: the note is one sheet that holds the stage whole, whatever its type (an email to send, rule 2). */
  if (note !== null && note.sheet === true) return 'room';
  return 'free';
}

/** WHERE THE RULE PUTS THE PANEL AT A TURN: folded and why, or open (null). `inHand`: his pointer or his keys are in
 *  the panel, so it is never folded for being empty under them. */
export function foldAtTurn(stage: StageHolds, holds: InboxHolds, inHand: boolean): FoldWhy | null {
  if (stage === 'page-chat' || stage === 'room') return 'room';
  if (holds.read && holds.empty && !inHand) return 'empty';
  return null;
}



export function columnFoldAtTurn(_stage: StageHolds): FoldWhy | null {
  return null;
}

/** WHERE HIS OWN FOLD OF THE COLUMN IS KEPT, across a restart: the same storage the app keeps a thread's artifacts fold in
 *  (lib/artifactFold), present only while he has folded the column away. */
export const COLUMN_FOLD_KEY = 'dmux.inbox.columnFolded';

/** Whether he folded the column away and has not brought it back: kept across turns and launches. Storage that refuses
 *  reads as open. */
export function columnFoldKept(): boolean {
  try {
    return window.localStorage.getItem(COLUMN_FOLD_KEY) === '1';
  } catch {
    return false;
  }
}

function keepColumnFold(folded: boolean): void {
  try {
    if (folded) window.localStorage.setItem(COLUMN_FOLD_KEY, '1');
    else window.localStorage.removeItem(COLUMN_FOLD_KEY);
  } catch {
    /* Storage refused: the fold still moves for this window. */
  }
}

/** THE PANEL EMPTIED UNDER HIM: it stood open over something and now holds nothing. Folds it, keeping the turn it was
 *  decided at so the next turn decides as ever. `blocked`: a note is open on the stage, an eval's pick stands in the
 *  panel, or he is typing in it. A panel he opened by hand on an empty scope never emptied, so it stays. */
export function foldWhenEmptied(
  was: FoldState,
  holds: { was: InboxHolds; now: InboxHolds },
  blocked: boolean,
): FoldState {
  if (was.folded || blocked) return was;
  if (!holds.was.read || holds.was.empty || !holds.now.read || !holds.now.empty) return was;
  return { ...was, folded: true, why: 'empty' };
}

/** The panel's fold, and the turn and the door ask it was last decided at. */
export interface FoldState {
  folded: boolean;
  why: FoldWhy | null;
  /** The turn it was decided at (see {@link turnOf}). */
  turn: string;
  /** The count of door asks it has answered. */
  asks: number;
}

/** WHAT MOVES THE PANEL BY ITSELF: a door ask opens it, whatever else changed in the same moment; a turn hands it to
 *  the rule and lets his press go; anything else leaves it exactly where it is. */
export function nextFold(was: FoldState, now: { turn: string; asks: number; rule: FoldWhy | null }): FoldState {
  if (now.asks !== was.asks) return { folded: false, why: null, turn: now.turn, asks: now.asks };
  if (now.turn !== was.turn) return { folded: now.rule !== null, why: now.rule, turn: now.turn, asks: was.asks };
  return was;
}

/** His own press: the rail opens it, the key in its head folds it. Held until the next turn. */
export function foldByHand(was: FoldState, folded: boolean): FoldState {
  return { ...was, folded, why: folded ? 'hand' : null };
}

/** A NOTE CAME INTO A PANEL FOLDED FOR BEING EMPTY: what it holds went from nothing to something, so it opens, keeping
 *  the turn it was decided at so the next turn decides as ever. Folded for the room or by his hand, it stays folded. A
 *  first reading is the turn's to decide, never an arrival. */
export function openWhenFilled(was: FoldState, holds: { was: InboxHolds; now: InboxHolds }): FoldState {
  if (!was.folded || was.why !== 'empty') return was;
  if (!holds.was.read || !holds.was.empty || !holds.now.read || holds.now.empty) return was;
  return { ...was, folded: false, why: null };
}

/** THE TURN, as one string: the seat in front, what stands on its stage, and whether the inbox has read yet. */
export function turnOf(seat: string, stage: string, read: boolean): string {
  return `${seat}\u0000${stage}\u0000${read ? 'read' : 'unread'}`;
}

/** The rail's words: what it opens, and what waits, said in full for a screen reader and its tip. */
export const FOLD_WORDS = {
  rail: 'Inbox',
  open: 'Open the inbox',
  fold: 'Fold the inbox away',
  waiting: (n: number): string => (n === 1 ? '1 waits on you' : `${n} wait on you`),
} as const;

/* ---- THE ONE MEMORY: the panel's fold, for the window's life, never persisted ------------------------------------- */

/** Where his keys go after a press: onto the rail (it folded under them) or into the inbox (it opened for them). */
export type FoldKeys = 'rail' | 'inbox' | null;

interface Memory {
  state: FoldState;
  /** Door asks so far: each one opens the panel. */
  asks: number;
  /** A one shot request for where the keys go, with its own count so the same request twice is two. */
  keys: FoldKeys;
  keysSeq: number;
  /** Where the inbox stands: not as the column, as the column that stays (a window wide enough for it, InboxPanel
   *  `always`), or as the column that keeps the panel's rules (a narrower window). */
  column: ColumnMode;
  /** THE COLUMN STANDS AWAY BY ITSELF: the lane he chose has nothing for him, so its chat takes the column's place and
   *  the right side together (InboxPanel, A LANE WITH NOTHING FOR HIM IS JUST ITS CHAT). Never his fold, never kept. */
  away: boolean;
}

/** Where the inbox stands, as its column says (InboxPanel). */
export type ColumnMode = 'none' | 'stays' | 'folds';

const OPEN: FoldState = Object.freeze({ folded: false, why: null, turn: '', asks: 0 });
let memory: Memory = { state: OPEN, asks: 0, keys: null, keysSeq: 0, column: 'none', away: false };
const listeners = new Set<() => void>();

function told(next: Memory): void {
  memory = next;
  for (const listen of listeners) listen();
}

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

/** The fold as it stands. */
export function inboxFold(): Memory {
  return memory;
}

/** The fold, kept current. */
export function useInboxFold(): Memory {
  return useSyncExternalStore(subscribe, inboxFold, inboxFold);
}

/** The panel writes the state it decided (a turn, a door ask). The same state again tells nobody. */
export function settleInboxFold(state: FoldState): void {
  if (state === memory.state) return;
  told({ ...memory, state });
}

/** His own press on the rail or the head's key. `keys` says where the keyboard goes when the press came from it. */
export function pressInboxFold(folded: boolean, keys: FoldKeys = null): void {
  /* As the column, his choice is kept for the next turn and the next launch. */
  if (memory.column !== 'none') keepColumnFold(folded);
  if (folded === memory.state.folded && keys === null) return;
  told({ ...memory, state: foldByHand(memory.state, folded), keys, keysSeq: memory.keysSeq + (keys === null ? 0 : 1) });
}

/** A DOOR ASKS FOR THE INBOX (the store's openLaneInbox): open it, and put the keys in it. As the column it stays open.
 *  `keys: false`: a pointer's press (the Inbox row above the projects) opens it and leaves the keys where they were, so
 *  no row of the list is marked as the keys' own. */
export function askInboxOpen(keys = true): void {
  if (memory.column !== 'none') keepColumnFold(false);
  told({ ...memory, asks: memory.asks + 1, keys: keys ? 'inbox' : null, keysSeq: memory.keysSeq + (keys ? 1 : 0) });
}

/** The column says where it stands (InboxPanel, as it is drawn). The same answer tells nobody. */
export function setInboxColumn(mode: ColumnMode): void {
  if (mode === memory.column) return;
  told({ ...memory, column: mode });
}

/** WHETHER THE INBOX STANDS AS THE SECOND COLUMN, wide enough to stay: then a note its row or a door opens goes to the
 *  right side (components/kinds/placement `notePlacement`), the sound board excepted. */
export function inboxColumnOn(): boolean {
  return memory.column === 'stays';
}

/** The same, kept current, for a row that draws by it. */
export function useInboxColumn(): boolean {
  return useSyncExternalStore(subscribe, inboxColumnOn, inboxColumnOn);
}

/** Whether the inbox stands as the second column, open, now. */
export function columnOpenNow(): boolean {
  return memory.column !== 'none' && !memory.state.folded;
}

/** WHETHER THE COLUMN STANDS OPEN BESIDE THE STAGE: the column, not folded and not standing away. A boolean read, so a
 *  turn that moves nothing else (every lane press settles a new turn) renders nobody who draws by it. */
export function columnOpenBesideNow(): boolean {
  return memory.column !== 'none' && !memory.state.folded && !memory.away;
}

/** The same, kept current (the Agents panel, the head's Agents key, the design stage's chat). */
export function useColumnOpenBeside(): boolean {
  return useSyncExternalStore(subscribe, columnOpenBesideNow, columnOpenBesideNow);
}

/** Whether the inbox is folded now, kept current as a boolean for the same reason. */
export function useInboxFolded(): boolean {
  const folded = (): boolean => memory.state.folded;
  return useSyncExternalStore(subscribe, folded, folded);
}

/** Whether the inbox stands as the second column at all, folded or open: the left side then wears its plain dress, one
 *  quiet fill for what is chosen (components/rail/EstateRail), and the column's own keys stand at its foot. */
export function useColumnBeside(): boolean {
  const beside = (): boolean => memory.column !== 'none';
  return useSyncExternalStore(subscribe, beside, beside);
}

/** The column says whether it stands away by itself (InboxPanel, as it is drawn). The same answer tells nobody. */
export function setInboxAway(away: boolean): void {
  if (away === memory.away) return;
  told({ ...memory, away });
}

/** Whether the column stands away by itself now, for a door that should bring the inbox back rather than open an empty
 *  lane's (the lane inbox chord, lib/shortcuts; the left side's edge, InboxPanel). */
export function inboxAwayNow(): boolean {
  return memory.column !== 'none' && memory.away;
}

/** Back to the window's first state, for a test. */
export function resetInboxFoldForTest(): void {
  told({ state: OPEN, asks: 0, keys: null, keysSeq: 0, column: 'none', away: false });
}
