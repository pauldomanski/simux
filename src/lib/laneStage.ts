

import { useSyncExternalStore } from 'react';
import { documentKey, type ReadableLocation } from '../types/estate';
import { focusComposer } from './composer';
import { rememberStageChoice } from './laneStageChoice';
import { docKind } from './openTarget';



export type StagePieceKind = 'html' | 'doc' | 'web';
/** The two sizes of a piece: in a card beside the chat, or filling the stage with the chat folded to one line. */
export type StageState = 'side' | 'flip';
/** What the size rule called a document: short reads at the side, wide wants the whole stage. */
export type StageFit = 'short' | 'wide';

/** The one piece on a lane's stage. */
export interface StagePiece {
  /** The held pane's own id (`Pane.id`), never a tab or pane index: the document's for an 'html' or a 'doc' piece, the
   *  web tab's for a 'web' piece (the id lib/webTab names its view by: since browser build 1 the view name of a
   *  project's browser record, lib/browserPage `browserViewName`, which is no pane of any seat's tab). */
  paneId: string;
  kind: StagePieceKind;
  state: StageState;
  /** The document, exactly as `openDoc` was handed it. Present on an 'html' or a 'doc' piece and absent on a 'web' one,
   *  which is a page at an address that the held pane keeps, not a file. */
  location?: ReadableLocation;
  /** The project a 'web' piece's browser belongs to, so the page keeps the store of its own project. NULL IS GENERAL
   *  (browser build 1, 14 Oct 2026): a lane in no project uses General's browser, which keeps the sign ins every tab
   *  used before. Absent on an 'html' or a 'doc' piece. */
  projectId?: string | null;
  /** WHERE THE LINK THAT OPENED THIS BROWSER CAME FROM (browser build 1, step A5, 14 Oct 2026): the id of the project
   *  whose link it was, or null for a link from outside SIMUX (General's). Present only on a 'web' piece a link opened
   *  in a browser that is not the lane's own; the sheet's link line reads it and offers the lane's own browser. Absent
   *  on a browser the header's key opened, and on every other kind of piece. */
  cameFrom?: string | null;
  /** What the card's head calls it: the held tab's label, which is the file's name or the web tab's title. */
  name: string;
  /** Known once the page has been read. Absent reads as not yet known. */
  fit?: StageFit;
}

/** What the view tells the memory about the stage's room: whether it is too narrow for a side card, and how wide the
 *  side card is at this stage, in points. Since 15 Nov 2026 also whether it is too narrow for a web page beside the chat
 *  (`splitNarrow`, under 772 points, lib/laneStageSplit `LANE_SPLIT_MIN`); absent reads as `narrow`. */
export interface StageRoom { narrow: boolean; side: number; splitNarrow?: boolean }

/** Is this room too narrow for this kind of piece to stand at the side? A web page reads its own line, 772 points
 *  (lib/laneStageSplit); a document keeps the side card's 960. */
export function roomNarrowFor(kind: StagePieceKind, room: StageRoom): boolean {
  return kind === 'web' ? room.splitNarrow ?? room.narrow : room.narrow;
}

/** The room until the view has said otherwise: space for a side card, at the passed frame's 477 points. */
const ROOM_AT_REST: StageRoom = Object.freeze({ narrow: false, side: 477 });

let pieces: ReadonlyMap<string, StagePiece> = new Map();
/** The piece each seat last folded, for the window's life. */
const folded = new Map<string, StagePiece>();
const rooms = new Map<string, StageRoom>();
/** One count for every fold in this window, and the count each seat's last fold took: see `stageFoldMark`. */
let foldSeq = 0;
let foldFloor = 0;
const foldMarks = new Map<string, number>();
/** The seats he left with a piece up (`stageLeave`), each until the piece is put away or he next leaves the seat. */
let leftOpen: ReadonlySet<string> = new Set();
const subs = new Set<() => void>();

function wake(): void {
  subs.forEach((cb) => cb());
}



let dropView: ((view: string) => void) | null = null;

/** lib/webTab's act that hides a view at once. Null takes it away (a test). */
export function setStageViewDrop(drop: ((view: string) => void) | null): void {
  dropView = drop;
}

/** The piece `was` has left the stage: a web piece's view is hidden at once. */
function dropped(was: StagePiece | undefined): void {
  if (was !== undefined && was.kind === 'web' && dropView !== null) dropView(was.paneId);
}

function subscribe(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** 'html' for a location the stage holds in wave one (a .html or .htm file), else null. The answer is lib/openTarget's
 *  own reading of the path, the one every document door already asks, so the stage and the doc pane cannot disagree
 *  about what an HTML document is. */
export function stageKindOf(location: ReadableLocation): 'html' | null {
  return docKind(location.path) === 'html' ? 'html' : null;
}



export function sheetKindOf(location: ReadableLocation): Exclude<StagePieceKind, 'web'> | null {
  const kind = docKind(location.path);
  return kind === 'html' ? 'html' : kind === null ? null : 'doc';
}

/** The piece on this seat's stage, or null for the chat alone. */
export function stagePiece(agentId: string): StagePiece | null {
  return pieces.get(agentId) ?? null;
}

/** React reader of the same, for one seat. The snapshot is the piece itself, the same object for as long as it is up,
 *  so a reader repaints only when its own seat's piece changes and never for another seat's. */
export function useLaneStage(agentId: string): StagePiece | null {
  return useSyncExternalStore(subscribe, () => stagePiece(agentId), () => stagePiece(agentId));
}

/** IS A PAGE ON ANY OF THESE SEATS' STAGES, OR WAS ONE UP WHEN HE LEFT IT? One boolean for a reader of several seats
 *  at once (the left side's open Dot, rail/openWork.ts, 14 Oct 2026), so it repaints only when the answer flips. Since
 *  a lane he leaves has its piece folded (`stageLeave`, 15 Oct 2026), the page he left up is read from `leftOpen`, so
 *  the Dot still says he left it. An empty list answers false. */
export function useAnyLaneStage(agentIds: readonly string[]): boolean {
  const key = agentIds.join('\n');
  const read = (): boolean => key !== '' && key.split('\n').some((id) => pieces.has(id) || leftOpen.has(id));
  return useSyncExternalStore(subscribe, read, read);
}

/** The document's own key, or the empty key of a piece that names no file. */
function locationKey(piece: StagePiece): string {
  return piece.location === undefined ? '' : documentKey(piece.location);
}

function samePiece(a: StagePiece, b: StagePiece): boolean {
  return a.paneId === b.paneId && a.kind === b.kind && a.state === b.state && a.name === b.name && a.fit === b.fit
    && a.projectId === b.projectId && a.cameFrom === b.cameFrom && locationKey(a) === locationKey(b);
}



let blanks: ReadonlySet<string> = new Set();
const pages = new Map<string, StagePiece>();

function put(agentId: string, piece: StagePiece): void {
  const was = pieces.get(agentId);
  if (was !== undefined && was.paneId !== piece.paneId) dropped(was);
  const next = new Map(pieces);
  next.set(agentId, piece);
  pieces = next;
  if (piece.kind !== 'doc') pages.set(agentId, piece);
  if (blanks.has(agentId)) {
    const rest = new Set(blanks);
    rest.delete(agentId);
    blanks = rest;
  }
  wake();
}

/** Is the blank sheet up on this seat? */
export function stageBlank(agentId: string): boolean {
  return blanks.has(agentId);
}

/** React reader of the same, for one seat. */
export function useStageBlank(agentId: string): boolean {
  return useSyncExternalStore(subscribe, () => blanks.has(agentId), () => blanks.has(agentId));
}

/** Put the blank sheet up on this seat: whatever piece was up folds away first (one thing at a time), and stays held. */
export function stageOpenBlank(agentId: string): void {
  if (blanks.has(agentId)) return;
  const was = pieces.get(agentId);
  if (was !== undefined) {
    folded.set(agentId, was);
    const next = new Map(pieces);
    next.delete(agentId);
    pieces = next;
    dropped(was);
  }
  blanks = new Set([...blanks, agentId]);
  wake();
}

/** The last page (an HTML page or a live web page) that went up on this seat in this window, or null: what the
 *  browser key brings back. */
export function lastPage(agentId: string): StagePiece | null {
  return pages.get(agentId) ?? null;
}

/** React reader of the same, for one seat: the same object for as long as it is the last page. */
export function useLastPage(agentId: string): StagePiece | null {
  return useSyncExternalStore(subscribe, () => pages.get(agentId) ?? null, () => pages.get(agentId) ?? null);
}

/** Put a piece on the stage. The same piece again changes nothing. Another piece takes its place: one piece is on a
 *  stage at a time, and the one it replaces stays held by the seat. */
export function stageOpen(agentId: string, piece: StagePiece): void {
  /* A WEB PIECE KEEPS THE SIZE IT IS HANDED (15 Nov 2026, ask ef3981). Until that day it was forced to the flip, since
   * nothing could stand beside a native view; now the page stands beside the chat with nothing drawn over it
   * (lib/laneStageSplit). */
  const was = pieces.get(agentId);
  if (was !== undefined && samePiece(was, piece)) return;
  put(agentId, piece);
}

/**
 * HIS OWN SIZE CHANGE for the piece that is up: the size control on the card's head, or a chord. False when no piece
 * is up or it is already at that size.
 *
 * IT WRITES HIS CHOICE for the piece's kind and fit (lib/laneStageChoice), and it is the only thing that ever does:
 * the rule, the door, a narrow window, a lane switch and a piece coming back never write one. With the fit not yet
 * known (the page has not been read, or could not be) it writes none, because a choice kept under the wrong sort of
 * page would open the next page of the other sort wrong.
 *
 * IT MOVES NO KEYBOARD (STAGE-SPEC.md section 6: only a page that arrives takes the keyboard, and only a page put away
 * returns it). A chord from the middle of his own reading must not take his caret.
 */
export function stageSize(agentId: string, to: StageState): boolean {
  const was = pieces.get(agentId);
  /* A web piece has two sizes since 15 Nov 2026 (ask ef3981): beside the chat, or over it. It has no fit, so no choice is
   * written for it below: the browser's door brings it back at the size it last stood at on this seat instead
   * (lib/laneStageDoor `openBrowserOnStage`). */
  if (was === undefined || was.state === to) return false;
  put(agentId, { ...was, state: to });
  if (was.fit !== undefined) rememberStageChoice(was.kind, was.fit, to);
  return true;
}

/**
 * Fold the piece away: the stage is the chat alone again and the document stays held. True when a piece was up.
 *
 * AFTER ANY FOLD THE KEYBOARD IS IN THE MESSAGE BOX, the app's steady state (STAGE-SPEC.md section 6: "Closing or
 * folding any piece returns focus to the message box"). It is done HERE, in the one fold, so the header's terminal key,
 * Cmd+Period, the View menu's Back to chat, a document's own way back and the card's close mark cannot drift: each
 * of them ends in this function. A fold of nothing moves no keyboard.
 */
export function stageFold(agentId: string): boolean {
  /* Marked before anything else, so a fold with nothing up still overtakes a page that was on its way. */
  foldSeq += 1;
  foldMarks.set(agentId, foldSeq);
  /* A page he left up and has now put away is no longer left open. */
  if (leftOpen.has(agentId)) {
    const rest = new Set(leftOpen);
    rest.delete(agentId);
    leftOpen = rest;
  }
  /* The blank sheet is put away by the same one fold, and the keyboard goes back to the message box as it does for a
   * piece. */
  if (blanks.has(agentId)) {
    const rest = new Set(blanks);
    rest.delete(agentId);
    blanks = rest;
    if (!pieces.has(agentId)) {
      wake();
      focusComposer();
      return true;
    }
  }
  const was = pieces.get(agentId);
  if (was === undefined) return false;
  folded.set(agentId, was);
  const next = new Map(pieces);
  next.delete(agentId);
  pieces = next;
  dropped(was);
  wake();
  focusComposer();
  return true;
}

/**
 * HE LEFT THE LANE: the lane on screen in this window is now another, or another surface (the store calls this; the
 * rule is the header's, CHANGED ON PURPOSE 15 Oct 2026). The piece and the blank sheet fold as `stageFold` folds them,
 * so the lane he comes back to opens on its chat: the piece is the seat's last folded and stays its last page, so the
 * chat's own door for it, the browser key and the command palette bring it back in one press, and the fold mark moves,
 * so a page still on its way does not go up behind him.
 *
 * IT MOVES NO KEYBOARD, unlike `stageFold`: the lane is no longer on screen, and the message box in front is another
 * lane's or none.
 *
 * A PIECE THAT WAS UP IS LEFT OPEN (`leftOpen`), so the left side's Dot still says he left work in the lane
 * (rail/openWork.ts). It stays so until the piece is put away or he next leaves the lane with nothing up.
 */
export function stageLeave(agentId: string): void {
  foldSeq += 1;
  foldMarks.set(agentId, foldSeq);
  const was = pieces.get(agentId);
  const blank = blanks.has(agentId);
  if (was === undefined && !blank && !leftOpen.has(agentId)) return;
  if (blank) {
    const rest = new Set(blanks);
    rest.delete(agentId);
    blanks = rest;
  }
  const left = new Set(leftOpen);
  if (was !== undefined) {
    folded.set(agentId, was);
    const next = new Map(pieces);
    next.delete(agentId);
    pieces = next;
    left.add(agentId);
    dropped(was);
  } else {
    left.delete(agentId);
  }
  leftOpen = left;
  wake();
}

/**
 * A BROWSER EMPTIED (the browser audit's fix 2, 16 Nov 2026: he closed its last tab): its page is put away on every seat
 * that has it up, as the one fold puts it away, and it is no seat's last page, last folded piece or page left open any
 * more, so the browser key's mark goes and the key opens the browser empty. The view itself is released by its owner
 * (lib/browserClose `emptyProjectBrowser`).
 */
export function stageForgetView(view: string): void {
  for (const [agentId, piece] of [...pieces]) {
    if (piece.kind === 'web' && piece.paneId === view) stageFold(agentId);
  }
  let changed = false;
  for (const [agentId, piece] of [...pages]) {
    if (piece.kind === 'web' && piece.paneId === view) { pages.delete(agentId); changed = true; }
  }
  for (const [agentId, piece] of [...folded]) {
    if (piece.kind !== 'web' || piece.paneId !== view) continue;
    folded.delete(agentId);
    changed = true;
    if (leftOpen.has(agentId)) {
      const rest = new Set(leftOpen);
      rest.delete(agentId);
      leftOpen = rest;
    }
  }
  if (changed) wake();
}

/**
 * A MARK THAT MOVES AT EVERY FOLD OF THIS SEAT, a fold of nothing included. The stage's door (lib/laneStageDoor) reads
 * it when a page starts to open and again when the page is ready: a mark that moved in between means he went back to
 * the chat while the page was on its way, so the page does not go up. This module cannot tell the door (the door
 * imports it), so the door asks. The numbers are never reused.
 */
export function stageFoldMark(agentId: string): number {
  return Math.max(foldMarks.get(agentId) ?? 0, foldFloor);
}

/** The piece last folded on this seat in this window, or null. */
export function lastFolded(agentId: string): StagePiece | null {
  return folded.get(agentId) ?? null;
}

/** The view says what room this seat's stage has. Nothing on the stage changes for it. The web page's line is kept only
 *  when the view says it. */
export function noteStageRoom(agentId: string, room: StageRoom): void {
  rooms.set(agentId, room.splitNarrow === undefined
    ? { narrow: room.narrow, side: room.side }
    : { narrow: room.narrow, side: room.side, splitNarrow: room.splitNarrow });
}

/** The room of this seat's stage: `{ narrow: false, side: 477 }` until the view has said otherwise. */
export function stageRoom(agentId: string): StageRoom {
  return rooms.get(agentId) ?? ROOM_AT_REST;
}

/**
 * ONE STEP BIGGER (STAGE-SPEC.md section 6, BIGGER AND SMALLER: "chip to SIDE to FLIP UP"). False when nothing
 * changed.
 *
 *   - Nothing up: the piece last folded on this seat comes back as he left it, at the size and with the fit it had.
 *     Until chips exist, the page last put away is the only honest "which". The caller with the session at hand (the
 *     chord's handler) first checks that the piece's pane is still held and the seat's chat is in front.
 *   - A side piece: it takes the whole stage, by `stageSize`, so his choice is kept. On a stage too narrow for a side
 *     card the piece is already drawn flipped, so nothing changes and no choice is written. Too narrow is the piece's
 *     own line (`roomNarrowFor`): 960 points for a document, 772 for a web page beside the chat.
 *   - A flip piece: nothing.
 */
export function stageGrow(agentId: string): boolean {
  const up = pieces.get(agentId);
  if (up === undefined) {
    const back = folded.get(agentId);
    if (back === undefined) return false;
    put(agentId, back);
    return true;
  }
  /* Narrow for this kind of piece: a web page beside the chat reads its own 772 line (15 Nov 2026). */
  if (up.state === 'flip' || roomNarrowFor(up.kind, stageRoom(agentId))) return false;
  return stageSize(agentId, 'flip');
}

/**
 * ONE STEP SMALLER ("FLIP UP to SIDE to chip"). False when nothing changed.
 *
 *   - A flip piece: back beside the chat, by `stageSize`. On a stage with no room for the side card there is no side
 *     to shrink to, so it folds, and no choice is written.
 *   - A side piece: it folds (`stageFold`). Its row in the command palette is the chip until the held row lands.
 *   - Nothing up: nothing.
 */
export function stageShrink(agentId: string): boolean {
  const up = pieces.get(agentId);
  if (up === undefined) return false;
  /* A web piece's one step smaller is still the way back, as it was while it had one size: the chord folds the browser,
   * and the head's size control is what puts it beside the chat (15 Nov 2026). Written when a project's chat kept its
   * side for its agents; since 1 Dec 2026 it draws the page beside the chat too (components/simple/LaneChat), and the
   * chord still folds, so one chord means one thing in every chat. */
  if (up.kind !== 'web' && up.state === 'flip' && !stageRoom(agentId).narrow) return stageSize(agentId, 'side');
  return stageFold(agentId);
}

export function resetLaneStageForTest(): void {
  pieces = new Map();
  folded.clear();
  blanks = new Set();
  pages.clear();
  rooms.clear();
  leftOpen = new Set();
  /* Every mark moves, so a page that was on its way when a test ended never goes up in the next one. */
  foldSeq += 1;
  foldFloor = foldSeq;
  foldMarks.clear();
  wake();
}
