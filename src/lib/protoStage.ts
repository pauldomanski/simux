

import { doorServesPath, findLivePage } from './livePage';
import { mediaDoorReading } from './mediaDoor';
import { weighPage } from './pageWeight';
import { foldOf } from '../components/kinds/fold';
import { handedPageAwaits, handedPageRead, handedPageReadFailed, readPageAhead, useHandedPageRead } from '../components/kinds/page/pageDoc';
import { useEffect, useSyncExternalStore } from 'react';
import { useStore } from '../store/useStore';
import { noteRowOf, rowHeadText, rowHost, type AnswerRowRead } from './answers';
import { answerKind } from './answerFields';
import type { AskItem } from './ask';
import { deliveryTarget } from './artifactDelivery';
import { stagePresentation } from './stageMedia';
import { useStageNote, type StageNote } from './stageNote';
import { stageAddressDoor, stagePageDoor, type StagePageDoor } from './stagePage';

/** Every word the prototype stage puts on screen. */
export const PROTO_STAGE_WORDS = {
  back: 'Back to chat',
  backTip: 'Back to the chat (Esc)',
} as const;

/** How long the way out plays before the page leaves the stage, in ms: the stage's own exit length (tokens.css
 *  --dur-lane-stage-out, which the leaving sheet and chat ride). */
export const PROTO_LEAVE_MS = 180;

/** One opening of a note on a stage, as the read only memory names it: its box, lane and file, and when it went up. */
export function protoNoteKey(note: Pick<StageNote, 'host' | 'lane' | 'file' | 'at'>): string {
  return `${note.host}\u0000${note.lane}\u0000${note.file}\u0000${note.at}`;
}

/** WHETHER A NOTE SAYS IT IS A PROTOTYPE, in its own front matter (`kind: prototype`; presentation law 8, and the
 *  steward's ruling of 6 Nov 2026 that every url door on a live prototype port rides such a note, which
 *  ~/.dmux/estate/prototype-door.conf and answers-shape-check.py enforce at filing). Read off the note itself, never off
 *  that file at run time, so it holds in the public build and on every Mac. */
export function noteSaysPrototype(row: AnswerRowRead | null): boolean {
  if (row === null) return false;
  const head = rowHeadText(row);
  return head !== null && answerKind(head) === 'prototype';
}

/** The door the stage would ask for a card's page, read exactly as the page's own window reads it, or null. */
function noteStageDoor(row: AnswerRowRead, note: Pick<StageNote, 'lane' | 'file'>): StagePageDoor | null {
  const presented = stagePresentation(row);
  if (presented.look !== 'page' || presented.delivery === null) return null;
  const host = rowHost(row);
  const target = deliveryTarget(presented.delivery, '~', host);
  if (target === null) return null;
  return stagePageDoor(presented.delivery, target, host, { lane: note.lane, file: note.file });
}



export function pageNoteAsksDoor(row: AnswerRowRead | null, note: Pick<StageNote, 'lane' | 'file'>): boolean {
  if (stageAddressDoor(row) !== null) return true;
  if (row === null) return false;
  if (noteSaysPrototype(row)) return noteStageDoor(row, note) !== null;
  /* ONLY A PROTOTYPE TAKES THE DESIGN STAGE (the folding inbox, 13 Nov 2026; components/kinds/fold, fold 3): a document
   * stands in the reader and a report on its own page, each on the right as itself, never with a chat beside it. */
  if (foldOf(row, handedPageRead(row)).opens !== 'chat') return false;
  /* NOT WHILE A DETAILS PAGE'S BYTES ARE UNREAD (handedPageAwaits: only a page under inbox-details/, the report until its
   * word says the lane made it). A page anywhere else is never held here: the stage goes up for it at once, and only its
   * prototype controls, its chat among them, wait for its word (task 848, ask 52dbd4; kinds/page/pageDoc
   * `prototypeControlsShown`).
   * NOTHING IS READ HERE: a read started or told from a draw updated other components while one was rendering (the
   * flicker check of 18 Nov 2026). The press reads the page, and `useProtoNote`'s effect starts the one read of a page
   * never read (components/kinds/page/pageDoc, the one freshness rule); the word, once in, redraws every reader of
   * {@link useProtoNote}. */
  if (handedPageAwaits(row)) return false;
  /* A PAGE THAT COULD NOT BE READ stands as the reader's plain words, as on the stage (components/terminal/StageNote), never
   * as a prototype on the door's word alone. */
  if (handedPageReadFailed(row)) return false;
  const door = noteStageDoor(row, note);
  /* AT ONCE, AS ON c9bc5d01f (task 848, in place of audit F18's "never on a guess" of 17 Nov 2026, which waited for the
   * door's yes): the design stage stands from the press's own frame for a page the door may serve, and the page goes up
   * in it the moment the door says so (components/terminal/StageNote). A page the door has already said it does not serve
   * stays the note's own reading; one whose first ask the door answers 404 leaves the stage for its reading then, as on
   * c9bc5d01f, with none of the prototype's own controls drawn meanwhile unless its word is already 'page'. */
  return door !== null && doorServesPath(door.media) !== false;
}

/** The openings the door was asked about on behalf of the stage ({@link protoNoteKey} and the page): once an opening, so a
 *  door that cannot be reached is never asked on every draw, and a return to the same opening asks nothing. */
const doorAsked = new Set<string>();

/** ASK THE DOOR FOR A PAGE NOW, so the stage's guess is replaced by its word: every reader of {@link useProtoNote} draws
 *  again the moment the door has answered, yes or no (or could not be reached, which is no). From an effect only. */
function askDoorForStage(opening: string, media: string): void {
  const key = `${opening}\u0000${media}`;
  if (doorAsked.has(key) || doorServesPath(media) !== null) return;
  doorAsked.add(key);
  void (async (): Promise<void> => {
    const origin = await mediaDoorReading();
    /* THE WEIGH STARTS THE MOMENT THE DOOR NAMES THE PAGE'S VERSION, as the stage's own ask starts it (lib/stagePage
     * `openPageDoor`), so a page that goes up from this answer waits on no weigh of its own. */
    if (origin !== null) await findLivePage(media, origin, 'page', (heard) => { if (heard !== null) void weighPage(origin, heard.sha); });
  })().catch(() => undefined).finally(() => {
    stamp += 1;
    for (const listen of [...listeners]) listen();
  });
}

/** THE PREDICATE: the note on a stage is a page running there, a page note whose door is still being asked and has
 *  not said read only, or a note held on the design stage on purpose ({@link holdDesignStage}), while notes open on the
 *  stage at all. `row` is the note's inbox row, for a card. */
export function protoNoteOf(note: StageNote | null, openOnStage: boolean, row: AnswerRowRead | null = null): StageNote | null {
  if (!openOnStage || note === null) return null;
  if (memory.design.has(protoNoteKey(note))) return note;
  if (note.kind === 'page') return note.page !== undefined ? note : null;
  if (note.kind !== 'card' || memory.readOnly.has(protoNoteKey(note))) return null;
  return pageNoteAsksDoor(row, note) ? note : null;
}

/** The page on the stage of the seat in front, running or being asked for, or a note held there, or null: the design
 *  stage, kept current. Only in the app's own stage (lib/stageProto b and c, its default), where the console lays the
 *  chat, the stage and the bar as one; the old look keeps a page in the lane's own sheet. */
export function useProtoNote(): StageNote | null {
  const seat = useStore((s) => s.agent);
  const on = useStore((s) => s.stageProto.openOnStage && s.stageProto.inboxPanel && s.stageProto.dockUnderStage);
  const note = useStageNote(seat);
  const row = useStore((s): AnswerRowRead | null => (note === null || note.kind !== 'card' ? null : noteRowOf(s.answers, note) ?? null));
  useSyncExternalStore(subscribe, () => stamp, () => stamp);
  

  useHandedPageRead(row);
  /* THE ONE READ OF A PAGE NEVER READ, from an effect and never from the draw (components/kinds/page/pageDoc, the one
   * freshness rule; a read told from a draw updated other components while one was rendering). */
  const awaits = handedPageAwaits(row);
  useEffect(() => { if (awaits) readPageAhead(row); }, [awaits, row]);
  /* THE DOOR IS ASKED FROM HERE, once an opening, never from the draw, so the stage learns its answer: a no takes the
   * guessed design stage down for the note's own reading ({@link pageNoteAsksDoor}; task 848 put the stage up from the
   * press again, as on c9bc5d01f).
   *
   * WHILE ITS BYTES ARE STILL BEING READ TOO (pages wave 5, 18 Nov 2026: a book's first open in WebKit went from 857 ms on
   * c9bc5d01f to 1511 ms, because since ask 52dbd4 the door was asked only once the read was in, one trip after the
   * other). The door is asked beside the read; nothing goes up on its answer while the word is out
   * ({@link pageNoteAsksDoor} still waits for the word), so a report saved outside inbox-details/ never shows the
   * prototype, and once the word makes it a page the door's answer is already held and the page goes up at once
   * (components/terminal/StageNote `openHeldPageDoor`). */
  const opening = note === null || note.kind !== 'card' ? null : protoNoteKey(note);
  const askMedia = opening === null || row === null || noteSaysPrototype(row) || stageAddressDoor(row) !== null
    ? null : noteStageDoor(row, note!)?.media ?? null;
  useEffect(() => { if (opening !== null && askMedia !== null) askDoorForStage(opening, askMedia); }, [opening, askMedia]);
  return protoNoteOf(note, on, row);
}

/* ---- THE ONE MEMORY ------------------------------------------------------------------------------------------------- */

interface ProtoMemory {
  /** Where the page's sheet draws itself: the console's cover, while it stands. */
  sheetSlot: HTMLElement | null;
  /** Where the bar stands while the stage is up: under the page's chat, while the chat stands open. */
  footerSlot: HTMLElement | null;
  /** The page's sheet has drawn itself in its place, so the cover may show. */
  sheetUp: boolean;
  /** The way out is playing. */
  leaving: boolean;
  /** The openings of page notes whose door said read only ({@link protoNoteKey}): each stands as the lane's own sheet. */
  readOnly: ReadonlySet<string>;
  /** The openings held on the design stage on purpose ({@link holdDesignStage}), each with what its chat talks about. */
  design: ReadonlyMap<string, AskItem>;
}

const FIRST: ProtoMemory = {
  sheetSlot: null, footerSlot: null, sheetUp: false, leaving: false, readOnly: new Set(), design: new Map(),
};

let memory: ProtoMemory = FIRST;
let stamp = 0;
const listeners = new Set<() => void>();

function write(next: Partial<ProtoMemory>): void {
  const merged = { ...memory, ...next };
  if (merged.sheetSlot === memory.sheetSlot && merged.footerSlot === memory.footerSlot
    && merged.sheetUp === memory.sheetUp && merged.leaving === memory.leaving && merged.readOnly === memory.readOnly
    && merged.design === memory.design) return;
  memory = merged;
  stamp += 1;
  for (const listen of listeners) listen();
}

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

function useMemory<T>(read: (m: ProtoMemory) => T): T {
  useSyncExternalStore(subscribe, () => stamp, () => stamp);
  return read(memory);
}

/** The console lends the place the page's sheet draws itself in, the stage on the right (a ref callback: null when it
 *  goes). */
export function lendProtoSheetSlot(el: HTMLElement | null): void {
  write({ sheetSlot: el });
}

/** The place the page's sheet draws itself in, or null while the console lends none. */
export function useProtoSheetSlot(): HTMLElement | null {
  return useMemory((m) => m.sheetSlot);
}

/** The console lends the place the bar stands in, the stage's foot under the chat and the page (a ref callback: null
 *  when it goes). */
export function lendProtoFooterSlot(el: HTMLElement | null): void {
  write({ footerSlot: el });
}

/** The place the bar stands in at the stage's foot, or null while no stage stands. */
export function useProtoFooterSlot(): HTMLElement | null {
  return useMemory((m) => m.footerSlot);
}

/** The page's sheet says it stands in its place (true) or has gone (false). */
export function noteProtoSheetUp(up: boolean): void {
  write({ sheetUp: up });
}

/** The page's sheet stands in the console's cover. */
export function useProtoSheetUp(): boolean {
  return useMemory((m) => m.sheetUp);
}

/** The way out is playing. */
export function useProtoLeaving(): boolean {
  return useMemory((m) => m.leaving);
}

/** True while the way out is playing, read outside React. */
export function protoLeaving(): boolean {
  return memory.leaving;
}

/** READ ONLY, SAID ONCE: the page's window found the door does not serve this opening's page, so the note stands as the
 *  lane's own sheet, SIMUX's reader in it, with the lane's box and bar under the stage (components/kinds/page). */
export function noteProtoReadOnly(key: string): void {
  if (memory.readOnly.has(key)) return;
  const next = new Set(memory.readOnly);
  next.add(key);
  /* A bound on memory only: the oldest openings go first. */
  while (next.size > 40) {
    const oldest = next.values().next().value;
    if (oldest === undefined) break;
    next.delete(oldest);
  }
  write({ readOnly: next });
}

/** This opening's page was found read only. */
export function protoReadOnly(key: string): boolean {
  return memory.readOnly.has(key);
}

/* ---- HELD ON THE DESIGN STAGE ------------------------------------------------------------------------------------------ */



export function holdDesignStage(note: Pick<StageNote, 'host' | 'lane' | 'file' | 'at'>, item: AskItem): void {
  const key = protoNoteKey(note);
  if (memory.design.get(key) === item) return;
  const next = new Map(memory.design);
  next.delete(key);
  next.set(key, item);
  /* A bound on memory only: the oldest openings go first. */
  while (next.size > 40) {
    const oldest = next.keys().next().value;
    if (oldest === undefined) break;
    next.delete(oldest);
  }
  write({ design: next });
}

/** WHAT THE DESIGN STAGE'S CHAT TALKS ABOUT: a running page's own page, or the item an opening was held with, or null
 *  while a page note's door is still being asked. */
export function designItemOf(note: StageNote): AskItem | null {
  if (note.kind === 'page' && note.page !== undefined) return note.page;
  return memory.design.get(protoNoteKey(note)) ?? null;
}

/** {@link designItemOf}, kept current. */
export function useDesignItem(note: StageNote | null): AskItem | null {
  useSyncExternalStore(subscribe, () => stamp, () => stamp);
  return note === null ? null : designItemOf(note);
}

/* ---- THE BAR, AWAY --------------------------------------------------------------------------------------------------- */

let away = false;

/** The console says the bar stands at the design stage's foot (true) or back under the lane's chat (false). */
export function holdDockAway(next: boolean): void {
  away = next;
}

/** THE BAR IS AWAY: it stands at the design stage's foot, so the dock publishes no height and no top for it
 *  (components/composer/ComposerDock `publishDock`); the cards under the stage keep the room they had. */
export function dockIsAway(): boolean {
  return away;
}

/* ---- THE WAY OUT ----------------------------------------------------------------------------------------------------- */

let leaveTimer: ReturnType<typeof setTimeout> | null = null;

/** True when he has asked the system for less motion: the way out then takes no time. */
function stillMotion(): boolean {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * BACK TO THE CHAT, CALMLY: the chat and the page ease out (the console's stage reads {@link useProtoLeaving}) while
 * the status bar holds still, and when the exit has played, `done` takes the page off the stage and hands the keyboard
 * to the lane's box. A second ask while it plays is the same ask. Under Reduce Motion, and when no stage stands in the
 * console to ease out, `done` runs at once.
 */
export function leaveProtoStage(done: () => void): void {
  if (memory.leaving) return;
  if (!memory.sheetUp || stillMotion()) {
    done();
    return;
  }
  write({ leaving: true });
  leaveTimer = setTimeout(() => {
    leaveTimer = null;
    /* The page leaves first, then the flag: a frame with the stage up and the exit undone never draws. */
    try {
      done();
    } finally {
      write({ leaving: false });
    }
  }, PROTO_LEAVE_MS);
}

/** Back to the module's first state, for a test. */
export function resetProtoStageForTest(): void {
  if (leaveTimer !== null) clearTimeout(leaveTimer);
  leaveTimer = null;
  away = false;
  doorAsked.clear();
  memory = FIRST;
  stamp += 1;
  for (const listen of listeners) listen();
}
