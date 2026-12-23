

import { useSyncExternalStore } from 'react';
import { useStore } from '../store/useStore';
import { sendsEmailNote } from '../components/kinds/placement';
import { noteRowOf } from './answers';
import { useTerminalShown } from './chatView';
import { stageBlank, stagePiece, useLaneStage, useStageBlank } from './laneStage';
import { useSplitDrawn } from './laneStageSplit';
import { useProtoLeaving, useProtoNote, useProtoSheetUp } from './protoStage';
import { stageNoteOf, useStageNote } from './stageNote';
import { isComposingKey } from './keyMap';

/** Why the lane's message box is gone, or null while it is the one box. */
export type BoxAway = 'design-chat' | 'sheet' | 'eval' | 'stage';

/** WHAT THE RULE READS, each fact as the window stands it for the seat in front. */
export interface BoxReads {
  /** The design stage stands in front ('up'), is easing out ('leaving'), or stands nowhere (null). */
  design: 'up' | 'leaving' | null;
  /** The lane's chat is what the stage draws in front (Chat view on, its terminal not shown), so whatever stands on
   *  that stage stands over it. With the terminal in front, nothing on the stage is drawn. */
  chatDrawn: boolean;
  /** The note on the stage, or null. */
  note: { kind: 'card' | 'eval' | 'page' } | null;
  /** That note is an email to send. */
  sheet: boolean;
  /** A page or a file the lane opened stands over its chat, or the blank sheet does. A page that stands BESIDE the chat
   *  (the browser beside the chat, 15 Nov 2026, lib/laneStageSplit) stands over nothing: the chat is in front, so the box
   *  stays. */
  piece: boolean;
  /** He started typing to the lane while what stands there now stood. */
  summoned: boolean;
}

/** THE RULE: why the message box is gone, or null while it stands. */
export function boxAwayFor(r: BoxReads): BoxAway | null {
  if (r.design === 'up') return 'design-chat';
  /* The design stage easing out gives the lane's view back: the box eases in under it. */
  if (r.design === 'leaving') return null;
  if (!r.chatDrawn) return null;
  if (r.note !== null) {
    if (r.sheet) return 'sheet';
    if (r.note.kind === 'eval') return 'eval';
    return r.summoned ? null : 'stage';
  }
  if (r.piece) return r.summoned ? null : 'stage';
  return null;
}

/* ---- THE SUMMONS: he started typing to the lane over something that needs no typing -------------------------------- */

let summoned: { seat: string; turn: string } | null = null;
let version = 0;
const listeners = new Set<() => void>();

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

/** WHAT STANDS OVER THE SEAT'S CHAT NOW, as one string: the note on its stage (its opening), else the piece the lane
 *  opened, else the blank sheet, else nothing (''). A summons holds while this stays the same. */
export function stageTurn(
  note: { host: string; lane: string; file: string; at: number } | null,
  piece: { paneId: string } | null,
  blank: boolean,
): string {
  if (note !== null) return `note:${note.host}\u0000${note.lane}\u0000${note.file}\u0000${note.at}`;
  if (piece !== null) return `piece:${piece.paneId}`;
  return blank ? 'blank' : '';
}

/** BRING THE MESSAGE BOX BACK over what stands on the seat's stage now: he has started typing to the lane. It stays
 *  until something else stands there. */
export function summonBox(seat: string): void {
  const turn = stageTurn(stageNoteOf(seat), stagePiece(seat), stageBlank(seat));
  if (turn === '' || (summoned !== null && summoned.seat === seat && summoned.turn === turn)) return;
  summoned = { seat, turn };
  version += 1;
  for (const listen of listeners) listen();
}

/** Back to the window's first state, for a test. */
export function resetBoxSummonsForTest(): void {
  summoned = null;
  version += 1;
  for (const listen of listeners) listen();
}

/* ---- THE READ ------------------------------------------------------------------------------------------------------- */

/** WHY THE MESSAGE BOX OF `seat` IS GONE NOW, kept current, or null while it is the one box. */
export function useBoxAway(seat: string | null): BoxAway | null {
  const id = seat ?? '';
  const notesOnStage = useStore((s) => s.stageProto.openOnStage);
  const chatView = useStore((s) => s.simpleMode);
  const terminalShown = useTerminalShown(id);
  const note = useStageNote(id);
  const piece = useLaneStage(id);
  const blank = useStageBlank(id);
  const beside = useSplitDrawn(id);
  /* The design stage reads the seat in front, which is the seat the dock writes to. */
  const proto = useProtoNote();
  const sheetUp = useProtoSheetUp();
  const leaving = useProtoLeaving();
  useSyncExternalStore(subscribe, () => version, () => version);
  const shown = notesOnStage && seat !== null ? note : null;
  const sheet = useStore((s) => {
    if (shown === null || shown.kind === 'page') return false;
    const row = noteRowOf(s.answers, shown);
    return row !== undefined && sendsEmailNote(row);
  });
  const turn = stageTurn(shown, piece, blank);
  return boxAwayFor({
    design: seat === null || proto === null || !sheetUp ? null : leaving ? 'leaving' : 'up',
    chatDrawn: seat !== null && chatView && !terminalShown,
    note: shown,
    sheet,
    piece: (piece !== null && !beside) || blank,
    summoned: summoned !== null && summoned.seat === id && summoned.turn === turn && turn !== '',
  });
}

/* ---- TYPING TO THE LANE ----------------------------------------------------------------------------------------------- */

/** A key that types one character into a box: no chord, not Space, not mid composition, not a held key. Mid composition
 *  is the key table's reading, both engines' shapes (lib/keyMap `isComposingKey`; silk build S11): a press with the key
 *  code 229 is the input method's, whatever its key reads. */
export function typesToTheLane(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'isComposing' | 'repeat'> & { keyCode?: number }): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey || isComposingKey(event) || event.repeat) return false;
  return [...event.key].length === 1 && event.key.trim() !== '';
}

/** Where a key is never taken for the lane: a field of his own, or a page running in its frame. */
const OWN_KEYS = 'input, textarea, select, iframe, [contenteditable=""], [contenteditable="true"], [role="textbox"]';

/** WHETHER A KEY TYPED HERE IS HIM TYPING TO THE LANE: the keyboard on nothing, or on what stands over the lane's chat
 *  (its one sheet), never in a field of his own, never in the inbox or a menu. */
export function typedToTheLane(target: EventTarget | null): boolean {
  if (typeof document === 'undefined') return false;
  if (target === null || target === document.body || target === document.documentElement) return true;
  if (!(target instanceof Element)) return false;
  if (target.closest(OWN_KEYS) !== null) return false;
  return target.closest('[data-lane-sheet]') !== null;
}
