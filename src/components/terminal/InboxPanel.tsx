

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../store/useStore';
import { stageNoteOf, takeNoteOffStage, useStageNote, type StageNote } from '../../lib/stageNote';
import { focusComposer } from '../../lib/composer';
import { useLaneStage } from '../../lib/laneStage';
import { ANSWERS_LIMIT, feedRows, isCleared, rowHost, rowId } from '../../lib/answers';
import { dropGonePins, isNotePinned, movePin, notePinQuestions, pinKey, pinnedNotes, usePinnedNotes } from '../../lib/notePin';
import { newerVersions } from '../../lib/notePinFollow';
import { keepPageChatDraft, pageChatFold, pageChatKey, usePageChatFold } from '../../lib/pageChatFold';
import { hqChosen } from '../../lib/hq';
import { bringBackNoteChat, keptNoteChat } from '../../lib/noteChatKeep';
import { rawAnswers, setPinnedThreadsInSight, setThreadInSight, threadKey } from '../../lib/noteThread';
import { answerAsk } from '../../lib/ask';
import { panelPickOf } from '../kinds/gallery/lightTableParts.ts';
import { lendPickPlace } from '../kinds/gallery/pickPlace';
import {
  FOLD_WORDS, columnFoldAtTurn, columnFoldKept, foldAtTurn, inboxFold, foldWhenEmptied, nextFold, openWhenFilled, pressInboxFold,
  setInboxAway, setInboxColumn, settleInboxFold, stageHolds, turnOf, useInboxFold, type InboxHolds,
} from '../../lib/inboxFold';
import { laneAddressKey, normalizeLaneAddress } from '../../lib/laneMap';
import {
  COLUMN_W, COLUMN_WORDS, columnOwnWidth, columnWidthKept, columnWidthMost, columnWidthWithin, keepColumnWidth, useColumnWidth,
} from '../../lib/inboxColumn';
import { kindSlugOf } from '../kinds/slug';
import { sendsEmailNote } from '../kinds/placement';
import { RegionBoundary } from '../ErrorBoundary';
import { InboxColumnLook, InboxPanelLook } from '../../lib/inboxPanelLook';
import SetGlyph from '../avatar/SetGlyph';
import AnswersPane from './AnswersPane';
import PageChat, { NoteThreadWatch } from './PageChat';
import RowChats, { chatsUnderRow, rowIn, type RowChatAt } from './RowChat';
import { prototypeControlsShown, useHandedPageRead } from '../kinds/page/pageDoc';
import { InboxHandle } from './InboxHandle';
import { useInboxSplit, useWaitingList } from '../../lib/inboxSharesLive';
import { useLaneNames } from '../../lib/laneNames';
import { useRosterProjects } from '../../lib/rosterKey';
import { scopeWaiting, type WaitingScope } from '../../lib/inboxShares';
import { useProtoLeaving, useProtoNote, useProtoSheetUp } from '../../lib/protoStage';
import css from './InboxPanel.module.css';
import { useTip } from '../../lib/tips';

/** The panel stands in no pane of any tab: its index names none, so it never takes a pane's focus. */
const NO_PANE = -1;

const NOT_READ: InboxHolds = Object.freeze({ read: false, empty: false, waiting: 0 });

const NO_PINNED_CHATS: readonly RowChatAt[] = [];

/** WHAT THE INBOX HOLDS, read off the panel's own sections (AnswersPane `inPanelSections`), so the fold and the rail's
 *  count are exactly what he would see: a section's notes are its children but its head, its empty line and a row on
 *  its way out. A filed row leaves as a departing ghost (lib/departures: `data-departing`, aria hidden, inert), drawn
 *  one commit after the row itself left, and its state has already changed; read as a note, it opened the panel the
 *  last note's Done had just folded and folded it again when it went, so one Done made three moves (lib/inboxFold,
 *  ONE DONE, ONE FOLD). */
export function readInboxHolds(panel: HTMLElement | null): InboxHolds {
  if (panel === null) return NOT_READ;
  const waiting = panel.querySelector(':scope > section [data-inbox-panel-section="waiting"]');
  const delivered = panel.querySelector(':scope > section [data-inbox-panel-section="delivered"]');
  /* THE PINNED NOTES (lib/notePin, ask 83673e) stand in a section of their own above, and count as what the inbox holds:
   * a panel with only pinned notes in it is never empty, and a pinned note that waits on him still counts as waiting. */
  const pinned = panel.querySelector(':scope > section [data-inbox-panel-section="pinned"]');
  if (waiting === null && delivered === null) return NOT_READ;
  /* UNDER UNREAD ONLY a section says how many of its notes the key hides (`data-inbox-panel-hides`, AnswersPane), and they
   * count here as drawn, so the key never folds the panel, nor moves its count: what it holds is what it holds. */
  const notes = (section: Element | null): number => (section === null
    ? 0
    : [...section.children].filter((el) => el.tagName !== 'H3' && !el.hasAttribute('data-inbox-panel-empty')
      && !el.hasAttribute('data-departing')).length + (Number(section.getAttribute('data-inbox-panel-hides')) || 0));
  const pinnedWaits = pinned === null ? 0 : [...pinned.children].filter((el) => !el.hasAttribute('data-departing')
    && el.querySelector('[data-answer-wait]') !== null).length;
  const waits = notes(waiting) + pinnedWaits;
  const searching = panel.querySelector(':scope > section [data-inbox-panel-search]') !== null;
  return { read: true, empty: !searching && waits === 0 && notes(delivered) === 0 && notes(pinned) === 0, waiting: waits };
}

/** SOMETHING UNREAD WAITS IN THE INBOX'S SCOPE, read off the panel's own rows as `readInboxHolds` reads its notes: a row he
 *  has not read, or one that waits on him (AnswersPane `data-answer-unread`, `data-answer-wait`), not on its way out. The
 *  handle's gold dot (./InboxHandle). */
export function readInboxUnread(panel: HTMLElement | null): boolean {
  if (panel === null) return false;
  return [...panel.querySelectorAll(':scope > section [data-answer-unread], :scope > section [data-answer-wait]')]
    .some((dot) => dot.closest('[data-departing]') === null);
}

function sameHolds(a: InboxHolds, b: InboxHolds): boolean {
  return a.read === b.read && a.empty === b.empty && a.waiting === b.waiting;
}

/** His keys are in a field of the panel (`el`): the panel never folds for being empty under what he is typing. */
function typingIn(panel: HTMLElement | null, el: Element | null): boolean {
  return panel !== null && el !== null && panel.contains(el)
    && (el.matches('input, textarea, select') || (el as HTMLElement).isContentEditable);
}

/** `inside`: the panel stands inside the console, with the dock running under it (change b without c), so it keeps the
 *  dock's band clear at its foot as a pane does. `column`: it stands as the second column, between the left side and the
 *  stage (his edition, App.tsx). `always`: the column's window is wide enough for it to stay (lib/inboxFold). */
/** Where he stands, for the note chat that comes back (ask 9e1d48): the lane in front, and whether HQ is chosen. */
function placeOf(s: { agent: string; inboxChosen: boolean; answersLane: unknown; inboxProject: string | null }): { agent: string; hq: boolean } {
  return { agent: s.agent, hq: hqChosen(s) };
}

export default function InboxPanel({ inside = false, column = false, always = false }: {
  inside?: boolean;
  column?: boolean;
  always?: boolean;
}): JSX.Element {
  /* THE COLUMN STAYS only as the column, and only while its window is wide enough. */
  const stays = column && always;
  const tip = useTip();
  /* The note on the stage of the seat in front, when one stands there (lib/stageNote). */
  const seat = useStore((s) => s.agent);
  const notesOnStage = useStore((s) => s.stageProto.openOnStage);
  const note = useStageNote(seat);

  /* WHAT STANDS ON THE STAGE, for the fold (lib/inboxFold `stageHolds`): the note and its type, or the piece. */
  const piece = useLaneStage(seat);
  const shownNote = notesOnStage ? note : null;
  const noteSlug = useStore((s) => {
    if (shownNote === null) return null;
    const row = feedRows(s.answers).find(
      (r) => r.lane === shownNote.lane && r.file === shownNote.file && rowHost(r) === shownNote.host,
    );
    return row === undefined ? null : kindSlugOf(row);
  });
  /* An email to send stands on the stage as one sheet, and the inbox folds away while it is open (rule 2). */
  const noteSheet = useStore((s) => {
    if (shownNote === null) return false;
    const row = feedRows(s.answers).find(
      (r) => r.lane === shownNote.lane && r.file === shownNote.file && rowHost(r) === shownNote.host,
    );
    return row !== undefined && sendsEmailNote(row);
  });
  

  const stageRow = useStore((s) => (shownNote === null ? null : feedRows(s.answers).find(
    (r) => r.lane === shownNote.lane && r.file === shownNote.file && rowHost(r) === shownNote.host,
  ) ?? null));
  /* Only while the eval itself stands on the stage: an option of it he chose to prototype stands there as a page under
   * the same note (lib/prototypeThis), on the design stage, where the inbox folds to its rail as for any page. */
  const evalOnStage = shownNote !== null && shownNote.kind === 'eval';
  const pickId = useMemo(() => {
    if (!evalOnStage) return null;
    if (stageRow === null || typeof stageRow.body !== 'string' || kindSlugOf(stageRow) !== 'gallery') return null;
    return panelPickOf(answerAsk(stageRow.body)) === null ? null : rowId(stageRow);
  }, [stageRow, evalOnStage]);
  const stage = pickId !== null
    ? 'free' as const
    : stageHolds(shownNote === null ? null : { kind: shownNote.kind, slug: noteSlug, sheet: noteSheet }, piece);
  /* A note's type read after it went up (its row came later) is a turn of its own, so the stage is part of the turn. */
  const stageId = `${stage}:${shownNote !== null
    ? `note:${shownNote.kind}:${shownNote.host}:${shownNote.lane}:${shownNote.file}`
    : piece !== null ? `piece:${piece.paneId}:${piece.state}` : 'chat'}`;

  const panel = useRef<HTMLElement | null>(null);
  const rail = useRef<HTMLButtonElement | null>(null);
  const reopen = useRef<HTMLButtonElement | null>(null);
  const pointed = useRef(false);

  /* WHAT THE INBOX HOLDS, kept current as its rows come and go. */
  const [holds, setHolds] = useState<InboxHolds>(NOT_READ);
  useLayoutEffect(() => {
    const node = panel.current;
    if (node === null) return undefined;
    const read = (): void => {
      const now = readInboxHolds(node);
      setHolds((was) => (sameHolds(was, now) ? was : now));
    };
    read();
    const watch = new MutationObserver(read);
    /* A section's hidden count can move with no row coming or going (a hidden note filed), so it is watched too, and a
     * row read or unread moves only its dot's marks. */
    watch.observe(node, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ['data-inbox-panel-hides', 'data-answer-unread', 'data-answer-wait'],
    });
    return () => { watch.disconnect(); };
  }, []);

  /* THE FOLD, decided at a turn or a door ask (lib/inboxFold `nextFold`), before the frame is drawn. */
  const fold = useInboxFold();
  /* WHERE THE COLUMN STANDS, said to the doors that open a note and to the left side (lib/inboxFold `setInboxColumn`):
   * while it stays a note goes to the right side, and while it stands at all the left side wears its plain dress. Said
   * before the frame is drawn, and taken back when the panel leaves. */
  useLayoutEffect(() => {
    setInboxColumn(!column ? 'none' : stays ? 'stays' : 'folds');
    return () => { setInboxColumn('none'); };
  }, [column, stays]);
  /* THE COLUMN SLIDES only once its first frame is drawn, so a launch with it folded away shows it folded, unmoving. */
  const [slides, setSlides] = useState(false);
  useEffect(() => {
    if (!column) return undefined;
    const frame = window.requestAnimationFrame(() => { setSlides(true); });
    return () => { window.cancelAnimationFrame(frame); };
  }, [column]);
  /* WHOSE NOTES THE INBOX SHOWS is part of the turn. On This lane the scope follows the lane in front one render after
   * the seat moves (InboxScope's effect; the store's selectAgentPatch moves it only for an inbox pane), so the seat's own
   * turn reads the sections of the lane he left; the scope catching up is the turn that reads the lane he came to. */
  const scopeKey = useStore((s) => {
    const scope = normalizeLaneAddress(s.answersLane);
    return scope === null ? '*' : laneAddressKey(scope);
  });
  /* The inbox of everyone (no lane and no project scope), for the handle's resting words. */
  const everyone = useStore((s) => s.answersLane === null && s.inboxProject === null);
  /* THE HANDLE READS THE ONE WAITING LIST for its scope (lib/inboxShares `scopeWaiting`, polish audit F7), the list every
   * other mark reads, never the rows the column has drawn (which leave out a hidden section and a row on its way in). */
  const waitingList = useWaitingList();
  const waitingSplit = useInboxSplit();
  const rosterProjects = useRosterProjects();
  const laneNamesNow = useLaneNames();
  const answersLane = useStore((s) => s.answersLane);
  const inboxProject = useStore((s) => s.inboxProject);
  const handleRead = useMemo(() => {
    const lane = normalizeLaneAddress(answersLane);
    const scope: WaitingScope = lane !== null ? { kind: 'lane', address: lane }
      : inboxProject !== null ? { kind: 'project', projectId: inboxProject } : { kind: 'everyone' };
    return scopeWaiting(waitingList, waitingSplit, scope, rosterProjects);
  }, [waitingList, waitingSplit, answersLane, inboxProject, rosterProjects, laneNamesNow]);
  /* The column crossing its width is a turn of its own: the rules it stays or folds by change there. */
  const turn = turnOf(seat, `${stageId}\u0000${scopeKey}\u0000${stays ? 'column' : 'panel'}`, holds.read);
  const lastScope = useRef(scopeKey);
  useLayoutEffect(() => {
    const node = panel.current;
    /* His hand counts only inside the scope it was in at the last turn: a lane pressed on the rail is decided by what
     * that lane holds, whatever a stale pointer flag or keys left in the panel say. */
    const sameScope = lastScope.current === scopeKey;
    lastScope.current = scopeKey;
    const inHand = sameScope && (pointed.current || (node !== null && node.contains(document.activeElement)));
    /* An eval whose pick stands in the inbox keeps it open at its turn: its own row is in it, whatever the inbox's
     * sections read in the frame the lane in front changed. */
    const holdsNow = readInboxHolds(node);
    /* What it holds now, said before the frame is drawn, so a lane with nothing for him never shows its empty column for
     * one frame before its chat takes the place (A LANE WITH NOTHING FOR HIM, below). */
    setHolds((was) => (sameHolds(was, holdsNow) ? was : holdsNow));
    /* HIS OWN FOLD OF THE COLUMN IS KEPT across turns and launches (lib/inboxFold `columnFoldKept`); else the column that
     * stays folds by itself for the design stage alone (`columnFoldAtTurn`), and the narrower column by the panel's rules. */
    const kept = column && columnFoldKept();
    let rule = kept ? 'hand' as const
      : pickId !== null ? null : stays ? columnFoldAtTurn(stage) : foldAtTurn(stage, holdsNow, inHand);
    /* A panel already folded over an empty scope stays folded when the rule abstains. */
    if (!stays && rule === null && pickId === null && holdsNow.read && holdsNow.empty && fold.state.folded) rule = 'empty';
    settleInboxFold(nextFold(fold.state, { turn, asks: fold.asks, rule }));
  }, [turn, fold.asks, fold.state, stage, pickId, stays, column]);
  /* THE LAST NOTE TICKED OFF folds the open panel at once (lib/inboxFold `foldWhenEmptied`), not at the next turn. Read
   * off what the panel holds, so it covers a tick, an answer, an archive, a snooze and a sweep alike. It folds the
   * moment the row is filed: the row's departing ghost is not read as a note (`readInboxHolds`), so its exit plays out
   * inside the folded panel and never opens it again. */
  const heldBefore = useRef<InboxHolds>(NOT_READ);
  /* The panel emptied while a note, an eval's pick or his typing held it open: the fold is owed, and paid the moment
   * nothing holds it any more and the scope is still empty. The blocked pass must not use the transition up (the card
   * closes by itself 1.5 s after the tick, an eval by its own rule), and the turn rule alone cannot pay it, since it
   * refuses to fold an empty panel while his pointer is in it. The debt is the count of door asks it fell due at, and
   * it is cancelled the moment the panel stands folded, by any route, or a door asks for the inbox: HIS PRESS ALWAYS
   * WINS, so the panel he or a door opens again after that is never folded straight back for the old tick. */
  const owed = useRef<number | null>(null);
  /* His keys leaving the field that held the fold end his typing, so an owed fold is paid then, not at the next change
   * of what the panel holds or of the stage: he is never left before the empty panel once his keys are out of it. */
  const [keysLeft, setKeysLeft] = useState(0);
  useLayoutEffect(() => {
    const was = heldBefore.current;
    heldBefore.current = holds;
    const blocked = shownNote !== null || pickId !== null || typingIn(panel.current, document.activeElement);
    /* The memory itself, not this render's copy: the turn effect above may have just settled a newer turn. */
    const { state: now, asks } = inboxFold();
    /* THE COLUMN THAT STAYS never folds for being emptied: it says so in its one calm line. */
    if (stays) { owed.current = null; return; }
    if (!holds.read || !holds.empty || now.folded || (owed.current !== null && owed.current !== asks)) owed.current = null;
    else if (blocked && was.read && !was.empty) owed.current = asks;
    const hold = owed.current !== null ? { was: { ...holds, empty: false }, now: holds } : { was, now: holds };
    const next = foldWhenEmptied(now, hold, blocked);
    if (next !== now) { owed.current = null; settleInboxFold(next); }
  }, [holds, fold.state, shownNote, pickId, keysLeft, stays]);
  const folded = fold.state.folded;

  

  const away = stays && !folded && shownNote === null && holds.read && holds.empty;
  useLayoutEffect(() => {
    setInboxAway(away);
  }, [away]);
  useLayoutEffect(() => () => { setInboxAway(false); }, []);
  /* IT GOES AND COMES WITH THE LANE, NEVER SLIDING ("Just be responsive"): standing away for a lane with nothing for him,
   * and back for one that has, is the lane changing, not his fold, so the frame that changes it draws the column at its
   * new width with no slide, and the slide is back for his own fold from the next frame. Slid over 0.32 s, the column
   * handed its width to the chat over a score of frames, the chat's lines rewrapped at every one, and a lane he came back
   * to scrolled up could settle one line off where he left it (journey J2 at 1728 by 1084: 26 points, Pine after Quill). */
  const [awayDrawn, setAwayDrawn] = useState(away);
  const awayTurning = awayDrawn !== away;
  useEffect(() => {
    if (!awayTurning) return undefined;
    const frame = window.requestAnimationFrame(() => { setAwayDrawn(away); });
    return () => { window.cancelAnimationFrame(frame); };
  }, [away, awayTurning]);
  /* AND SO DOES THE NARROWER COLUMN'S FOLD FOR AN EMPTY LANE (the same words): in a window too narrow for the column that
   * stays, a lane pressed with nothing for him folds the column by the empty rule at the turn, and one with notes opens
   * it again. That too is the lane changing, not his fold, so the frame of that turn draws the column at its new width
   * with no slide. Slid, the chat's band beside it took the width over a score of frames and walked its rungs at every
   * one (tests/bandRungFramesEngines at 900 px: the band's room went 234 to 573 over ten frames). Only the empty rule
   * at a turn: his own fold, a door's ask, the last note ticked off and a fold for the room still slide. */
  const foldNow = fold.state;
  const [foldDrawn, setFoldDrawn] = useState(foldNow);
  const emptyTurning = foldDrawn.turn !== foldNow.turn && foldDrawn.folded !== foldNow.folded
    && (foldNow.folded ? foldNow.why === 'empty' : foldDrawn.why === 'empty');
  useEffect(() => {
    if (foldDrawn === foldNow) return undefined;
    const frame = window.requestAnimationFrame(() => { setFoldDrawn(foldNow); });
    return () => { window.cancelAnimationFrame(frame); };
  }, [foldNow, foldDrawn]);
  /* SHUT: folded by a rule or his hand, or standing away for a lane with nothing for him. Drawn alike. */
  const shut = folded || away;
  

  const protoNote = useProtoNote();
  const sheetUp = useProtoSheetUp();
  const leaving = useProtoLeaving();
  const protoHere = stays && protoNote !== null ? protoNote : null;
  const protoRow = protoHere !== null && stageRow !== null ? rowId(stageRow) : null;
  /* IS ITS ROW IN THE LIST NOW, read off the panel's own rows before the frame is drawn and kept current as they come
   * and go: a scope, a search or Unread only can leave it out, or a door can put up a page whose note is not listed. */
  const [protoRowRead, setProtoRowRead] = useState<{ id: string; drawn: boolean } | null>(null);
  useLayoutEffect(() => {
    const node = panel.current;
    if (node === null || protoRow === null) { setProtoRowRead(null); return undefined; }
    const read = (): void => {
      const drawn = rowIn(node, protoRow) !== null;
      setProtoRowRead((was) => (was !== null && was.id === protoRow && was.drawn === drawn ? was : { id: protoRow, drawn }));
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(node, { childList: true, subtree: true });
    return () => { watch.disconnect(); };
  }, [protoRow]);
  const protoRead = protoRow !== null && protoRowRead !== null && protoRowRead.id === protoRow ? protoRowRead.drawn : null;
  /* ONLY WHEN ITS ROW IS NOT IN THE LIST does the column still wear the page's chat as its face (./PageChat, the note
   * first, then the talk, its box at its foot), the list kept under it, hidden and inert, so the page always has its one
   * box. Undecided for the one draw before its row is read, so neither form shows for a frame and goes.
   * NOT AS THE COLUMN'S FACE WHILE THE PAGE MAY STILL BE THE ESTATE'S REPORT (task 848, ask 52dbd4; kinds/page/pageDoc
   * `prototypeControlsShown`): that chat asks what to change, one of the prototype's own controls, so it comes the moment
   * the page's word says 'page'. The chat under its row asks what he thinks, as every note's chat under its row does, and
   * stands at once. */
  const pageRead = useHandedPageRead(stageRow);
  const chatFace = protoHere !== null && prototypeControlsShown(stageRow) && (protoRow === null || protoRead === false) ? protoHere : null;
  const protoUnderRow = protoHere !== null && protoRead === true;
  /* THE ASKS FOR THE PAGE BOX'S KEYBOARD (the page going up, a letter typed or a point pressed on the page): one after his
   * fold of the chat under the row brings it out again, so the page's one box is never out of reach. */
  const protoKeys = usePageChatFold(protoHere === null ? null : pageChatKey(protoHere)).keys;
  /* Under the chat the list is inert and unseen, never taken down: it is the face again exactly as it was. */
  useLayoutEffect(() => {
    const node = panel.current;
    if (node === null || chatFace === null) return undefined;
    const list = [...node.children].filter((el) => !el.hasAttribute('data-inbox-rail') && !el.hasAttribute('data-inbox-face'));
    const was = list.map((el) => el.hasAttribute('inert'));
    list.forEach((el) => { el.setAttribute('inert', ''); el.setAttribute('data-inbox-under-face', ''); });
    return () => {
      list.forEach((el, i) => {
        el.removeAttribute('data-inbox-under-face');
        if (!was[i]) el.removeAttribute('inert');
      });
    };
  }, [chatFace]);

  

  /* The pinned notes whose chats he folded by their titles, by pin (lib/notePin `pinKey`); in memory, so a restart opens
   * every pinned chat again. */
  const [pinFolds, setPinFolds] = useState<ReadonlySet<string>>(() => new Set());
  const unfoldPinned = useCallback((at: RowChatAt): void => {
    const key = pinKey(at.note);
    setPinFolds((was) => {
      if (!was.has(key)) return was;
      const next = new Set(was);
      next.delete(key);
      return next;
    });
  }, []);
  /* A PINNED NOTE'S PAGE ON THE DESIGN STAGE: its chat under its row is the page's one box, so each ask for that box's
   * keyboard (the page going up, a letter typed or a point pressed on it) opens his fold of it by its title, as it does
   * an unpinned note's. */
  useLayoutEffect(() => {
    if (protoHere === null || protoKeys === 0) return;
    const key = pinKey(protoHere);
    setPinFolds((was) => {
      if (!was.has(key)) return was;
      const next = new Set(was);
      next.delete(key);
      return next;
    });
  }, [protoHere, protoKeys]);
  const [chatFolds, setChatFolds] = useState<ReadonlyMap<string, { row: string; note: StageNote; keys: number }>>(() => new Map());
  const chatFolded = chatFolds.get(seat) ?? null;
  const foldRowChat = useCallback((at: RowChatAt): void => {
    

    if (isNotePinned(at.note)) {
      const key = pinKey(at.note);
      setPinFolds((was) => (was.has(key) ? was : new Set(was).add(key)));
      return;
    }
    setChatFolds((was) => new Map(was).set(seat, { row: at.row, note: at.note, keys: pageChatFold(pageChatKey(at.note)).keys }));
  }, [seat]);
  

  const closeRowNote = useCallback((at: RowChatAt): void => {
    const seatNow = useStore.getState().agent;
    if (stageNoteOf(seatNow) !== at.note || isNotePinned(at.note)) return;
    takeNoteOffStage(seatNow);
    focusComposer();
  }, []);
  const rowChat = useMemo<RowChatAt | null>(() => {
    if (!column || shut || chatFace !== null || shownNote === null || stageRow === null) return null;
    /* A PAGE ON THE DESIGN STAGE, ITS ROW IN THE LIST: the page's own chat under its row, whatever the note's kind. His
     * fold of it lasts until the next ask for its box's keyboard. */
    if (protoHere !== null) {
      if (!protoUnderRow || protoRow === null) return null;
      if (chatFolded !== null && chatFolded.row === protoRow && chatFolded.note === protoHere && chatFolded.keys === protoKeys) return null;
      return { note: protoHere, row: protoRow, page: true };
    }
    if (shownNote.kind !== 'card') return null;
    /* A NOTE THE THREAD FOLLOWED (lib/threadFollow): the talk about the notes it replaced stays under its row. On a kind
     * with its own reply on the right the talk is words to read, with no box. */
    const earlier = shownNote.was === undefined || shownNote.was.length === 0 ? undefined : shownNote.was;
    const row = rowId(stageRow);
    /* HIS PRESS ON ITS TITLE FOLDS THE READ ONLY TALK TOO, as it folds the chat with a box. */
    if (chatFolded !== null && chatFolded.row === row && chatFolded.note === shownNote) return null;
    if (!chatsUnderRow(stageRow, pageRead)) return earlier === undefined ? null : { note: shownNote, row, earlier, readOnly: true };
    return { note: shownNote, row, ...(earlier === undefined ? {} : { earlier }) };
  }, [column, shut, chatFace, shownNote, stageRow, pageRead, chatFolded, protoHere, protoUnderRow, protoRow, protoKeys]);

  

  const pins = usePinnedNotes();
  const answersNow = useStore((s) => s.answers);
  const dispositions = useStore((s) => s.answerDispositions);
  const pinNotes = useRef(new Map<string, StageNote>());
  const pinnedChats = useMemo<readonly RowChatAt[]>(() => {
    if (!column || shut || chatFace !== null || pins.length === 0) return NO_PINNED_CHATS;
    const rows = feedRows(answersNow);
    const kept = new Map<string, StageNote>();
    const out: RowChatAt[] = [];
    for (const pin of pins) {
      const row = rows.find((r) => r.lane === pin.lane && r.file === pin.file && rowHost(r) === pin.host);
      if (row === undefined || isCleared(dispositions, row)) continue;
      const key = threadKey(pin);
      const note = pinNotes.current.get(key) ?? { host: pin.host, lane: pin.lane, file: pin.file, kind: 'card' as const, at: pin.at };
      kept.set(key, note);
      out.push({ note, row: rowId(row), ...(pin.was === undefined ? {} : { earlier: pin.was }), ...(pinFolds.has(key) ? { folded: true } : {}) });
    }
    pinNotes.current = kept;
    return out.length === 0 ? NO_PINNED_CHATS : out;
  }, [column, shut, chatFace, pins, answersNow, dispositions, pinFolds]);
  /* A PIN WHOSE NOTE'S FILE IS GONE IS DROPPED QUIETLY, read only off a listing that is whole for its box: the read as it
   * came (lib/noteThread `rawAnswers`, before any stop note is folded out of it), fresh, nothing refused, and fewer rows
   * than the newest the core always lists (ANSWERS_LIMIT), so every file of that box is in it. A failed read or a full
   * listing says nothing about a file, and a pinned note past it keeps its pin, undrawn until it is listed again. */
  useEffect(() => {
    /* A PIN FOLLOWS ITS NOTE'S NEWEST VERSION first (lib/notePinFollow; the SIMUX lead's ruling of 17 Nov 2026), so a
     * living brief filed again is never taken for a gone file: the pin moves in place, and his unsent words go with it.
     * Read again when the pins change as well as the listing, so a note's question line is kept on its pin the moment he
     * pins it, before any later listing can come without its old file. */
    const rows = feedRows(answersNow);
    if (pinnedNotes().length > 0 && rows.length > 0) {
      const questions = new Map<string, string>();
      for (const pin of pinnedNotes()) {
        const row = rows.find((r) => r.lane === pin.lane && r.file === pin.file && rowHost(r) === pin.host);
        if (row !== undefined) questions.set(pinKey(pin), row.question);
      }
      notePinQuestions(questions);
      const newer = newerVersions(rows, pinnedNotes());
      for (const pin of pinnedNotes()) {
        const to = newer.get(pinKey(pin));
        if (to === undefined) continue;
        const words = pageChatFold(pageChatKey(pin)).draft;
        if (words !== '' && pageChatFold(pageChatKey(to)).draft === '') keepPageChatDraft(pageChatKey(to), words);
        movePin(pin, to);
      }
    }
    const read = rawAnswers() ?? answersNow;
    if (read.kind !== 'read' || read.lastRead !== undefined || read.refused.length > 0 || read.refusedMore === true) return;
    const counts = new Map<string, number>();
    for (const row of read.rows) counts.set(rowHost(row), (counts.get(rowHost(row)) ?? 0) + 1);
    const whole = new Set([...counts].filter(([, n]) => n < ANSWERS_LIMIT).map(([host]) => host));
    dropGonePins(read.rows.map((row) => ({ host: rowHost(row), lane: row.lane, file: row.file })), whole);
  }, [answersNow, pins]);
  useLayoutEffect(() => {
    setPinnedThreadsInSight(pinnedChats.filter((one) => one.folded !== true).map((one) => threadKey(one.note)));
  }, [pinnedChats]);
  useLayoutEffect(() => () => { setPinnedThreadsInSight([]); }, []);

  

  useLayoutEffect(() => {
    setThreadInSight(rowChat === null ? null : threadKey(rowChat.note));
  }, [seat, rowChat]);
  useLayoutEffect(() => () => {
    setThreadInSight(null);
  }, [seat]);
  /* AND THE LANE IN FRONT AGAIN BRINGS ITS NOTE BACK UP (asks 9e1d48 and aed790): when the lane in front changes, or HQ
   * lets it go, the very note its seat remembers goes back up, its chat open or folded as he left it, unless something
   * newer stands on that stage now or the note has left his list. */
  useEffect(() => {
    let was = placeOf(useStore.getState());
    return useStore.subscribe((s) => {
      const now = placeOf(s);
      if (now.agent === was.agent && now.hq === was.hq) return;
      const back = !now.hq && (now.agent !== was.agent || was.hq);
      was = now;
      if (!back || keptNoteChat(now.agent) === null) return;
      bringBackNoteChat(now.agent, (kept) => {
        const row = feedRows(s.answers).find((r) => r.lane === kept.lane && r.file === kept.file && rowHost(r) === kept.host);
        return row !== undefined && !isCleared(s.answerDispositions, row);
      });
    });
  }, []);

  /* The inbox's own nodes (its section, and a document it holds in its place), made inert while the panel is folded,
   * set on the nodes themselves so React's own props and jsdom both leave them alone, and taken off the moment the
   * panel opens. The rail is never made inert. */
  useLayoutEffect(() => {
    const inbox = [...(panel.current?.children ?? [])].filter((el) => !el.hasAttribute('data-inbox-rail'));
    if (!shut) return undefined;
    inbox.forEach((el) => { el.setAttribute('inert', ''); });
    return () => { inbox.forEach((el) => { el.removeAttribute('inert'); }); };
  }, [shut]);

  

  const heldWas = useRef<InboxHolds>(NOT_READ);
  useLayoutEffect(() => {
    const was = heldWas.current;
    heldWas.current = holds;
    const state = inboxFold().state;
    const next = openWhenFilled(state, { was, now: holds });
    if (next !== state) settleInboxFold(next);
  }, [holds]);

  /* WHERE HIS KEYS GO after a press from the keyboard: onto the rail when the inbox folded under them, into the inbox
   * when it opened for them, so the keys he was using are never left on nothing. */
  /* Each request is answered once, in the first frame the panel stands as it asked (a door's ask opens it a frame
   * after the ask itself). */
  const keysDone = useRef(fold.keysSeq);
  useLayoutEffect(() => {
    if (keysDone.current === fold.keysSeq) return;
    if (fold.keys === 'rail' && folded) {
      keysDone.current = fold.keysSeq;
      /* As the column, the keys go to its handle, folded at the left side's edge; else to the strip. */
      (column ? reopen.current : rail.current)?.focus({ preventScroll: true });
    } else if (fold.keys === 'inbox' && !folded) {
      keysDone.current = fold.keysSeq;
      panel.current?.querySelector<HTMLElement>(':scope > section[data-closed-card]')?.focus({ preventScroll: true });
    }
  }, [fold.keysSeq, fold.keys, folded, column]);

  /* THE PICK'S PLACE: one node of the panel's own, kept as the last child of the eval's row (never between the row's
   * own children, never moving them), followed if the inbox draws the row again, and taken back when the note leaves
   * the stage. The light table draws into it through a portal (components/kinds/gallery/pickPlace). */
  const pickNode = useRef<HTMLDivElement | null>(null);
  /* Folded by his hand, the inbox holds no place: the pick goes back to the stage, after the pictures. */
  const pickHere = shut ? null : pickId;
  useLayoutEffect(() => {
    const node = panel.current;
    const id = pickHere;
    if (node === null || id === null) return undefined;
    const slot = pickNode.current ?? document.createElement('div');
    pickNode.current = slot;
    slot.setAttribute('data-eval-pick-place', '');
    let lent = false;
    const follow = (): void => {
      const row = Array.from(node.querySelectorAll<HTMLElement>('[data-answer-row]'))
        .find((el) => el.getAttribute('data-answer-row') === id) ?? null;
      if (row === null) {
        if (lent) { lendPickPlace(null); lent = false; }
        if (slot.parentElement !== null) slot.remove();
        return;
      }
      if (slot.parentElement !== row || row.lastElementChild !== slot) row.appendChild(slot);
      if (!lent) { lendPickPlace({ id, node: slot }); lent = true; }
    };
    follow();
    const watch = new MutationObserver(follow);
    watch.observe(node, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
      lendPickPlace(null);
      slot.remove();
    };
  }, [pickHere]);

  

  const widthKept = useColumnWidth();
  const [sizing, setSizing] = useState(false);
  const stopSizing = useRef<(() => void) | null>(null);
  useEffect(() => () => { stopSizing.current?.(); }, []);
  /* Folded under his drag (a key, a door), the drag ends where it stood. */
  useEffect(() => { if (shut) stopSizing.current?.(); }, [shut]);
  /** The column's width now and the most it may take, read once, at his press: the window's own width, the left side
   *  before the column and the Inspector beside the right side, as the band's rule reads them (App.module.css). */
  const sizeNow = (): { band: HTMLElement; width: number; most: number } | null => {
    const node = panel.current;
    const band = node?.parentElement ?? null;
    if (node === null || band === null) return null;
    const box = node.getBoundingClientRect();
    const inspector = band.querySelector<HTMLElement>(':scope > aside[aria-label="Agent inspector"]');
    const most = columnWidthMost({
      window: window.innerWidth,
      rail: Math.max(0, box.left - band.getBoundingClientRect().left),
      inspector: inspector?.getBoundingClientRect().width ?? 0,
    });
    const width = box.width > 0 ? box.width : (columnWidthKept() ?? columnOwnWidth(window.innerWidth));
    return { band, width: columnWidthWithin(width, most), most };
  };
  /** The band shows the width that is kept again, or the column's own width when none is. */
  const showKept = (band: HTMLElement): void => {
    const kept = columnWidthKept();
    if (kept === null) band.style.removeProperty('--inbox-col-w');
    else band.style.setProperty('--inbox-col-w', `${kept}px`);
  };
  const onEdgeDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || stopSizing.current !== null) return;
    const start = sizeNow();
    if (start === null) return;
    event.preventDefault();
    const { band } = start;
    const handle = event.currentTarget;
    const pointer = event.pointerId;
    const from = event.clientX;
    let now = start.width;
    let frame = 0;
    let live = true;
    const paint = (): void => {
      frame = 0;
      band.style.setProperty('--inbox-col-w', `${now}px`);
    };
    const end = (keep: boolean): void => {
      if (!live) return;
      live = false;
      stopSizing.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      handle.removeEventListener('lostpointercapture', onLost);
      if (frame !== 0) window.cancelAnimationFrame(frame);
      frame = 0;
      try { handle.releasePointerCapture?.(pointer); } catch { /* a pointer the page no longer holds */ }
      document.documentElement.removeAttribute('data-inbox-resizing');
      /* A press that never moved keeps what was kept, so a click never fixes the column's own width in place. */
      if (keep && now !== start.width) {
        band.style.setProperty('--inbox-col-w', `${now}px`);
        keepColumnWidth(now);
      } else {
        showKept(band);
      }
      setSizing(false);
    };
    const follow = (x: number): void => { now = columnWidthWithin(start.width + x - from, start.most); };
    const onMove = (e: PointerEvent): void => {
      if (e.pointerId !== pointer) return;
      /* Let go outside the window: the move after it carries no button, and the drag ends where it stood. */
      if ((e.buttons & 1) === 0) { end(true); return; }
      follow(e.clientX);
      if (frame === 0) frame = window.requestAnimationFrame(paint);
    };
    const onUp = (e: PointerEvent): void => {
      if (e.pointerId !== pointer) return;
      follow(e.clientX);
      end(true);
    };
    const onCancel = (e: PointerEvent): void => { if (e.pointerId === pointer) end(false); };
    const onLost = (): void => { end(true); };
    stopSizing.current = () => { end(false); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    try { handle.setPointerCapture?.(pointer); } catch { /* the window listeners still carry the gesture */ }
    handle.addEventListener('lostpointercapture', onLost);
    document.documentElement.setAttribute('data-inbox-resizing', '');
    setSizing(true);
  };
  /* THE KEYS ON THE EDGE: an arrow moves the column a step, Home to its narrowest and End to its widest. */
  const onEdgeKey = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const step = event.key === 'ArrowLeft' ? -COLUMN_W.step : event.key === 'ArrowRight' ? COLUMN_W.step : 0;
    if (step === 0 && event.key !== 'Home' && event.key !== 'End') return;
    const start = sizeNow();
    if (start === null) return;
    event.preventDefault();
    keepColumnWidth(event.key === 'Home' ? COLUMN_W.least
      : event.key === 'End' ? Math.max(COLUMN_W.least, start.most)
        : columnWidthWithin(start.width + step, start.most));
  };

  const waitWords = holds.waiting > 0 ? FOLD_WORDS.waiting(holds.waiting) : null;

  return (
    <>
    <aside
      ref={panel}
      className={`${css.panel} ${inside ? css.inside : ''} ${column ? css.column : ''} ${column && slides && !awayTurning && !emptyTurning ? css.slides : ''} ${shut ? css.folded : ''}`}
      data-inbox-panel={inside ? 'inside' : 'beside'}
      data-inbox-column={column ? (stays ? 'stays' : 'folds') : undefined}
      data-inbox-fold={folded ? fold.state.why ?? 'hand' : 'open'}
      data-inbox-away={away ? 'auto' : undefined}
      data-inbox-shut={column && shut ? '' : undefined}
      data-inbox-column-face={chatFace !== null ? 'chat' : undefined}
      aria-label={chatFace !== null ? 'Chat about the prototype' : 'Inbox'}
      onPointerEnter={() => { pointed.current = true; }}
      onPointerLeave={() => { pointed.current = false; }}
      onBlur={(event) => {
        const to = event.relatedTarget instanceof Element ? event.relatedTarget : null;
        if (owed.current !== null && !typingIn(panel.current, to)) setKeysLeft((n) => n + 1);
      }}
    >
      <RegionBoundary region="inbox-pane">
        <InboxPanelLook.Provider value>
          <InboxColumnLook.Provider value={column}>
            <AnswersPane paneIndex={NO_PANE} multi={false} focused={false} span={false} />
          </InboxColumnLook.Provider>
        </InboxPanelLook.Provider>
      </RegionBoundary>
      {/* THE CHAT UNDER THE CHOSEN ROW (./RowChat): drawn into the row's own place, never here. */}
      <RowChats panel={panel} at={rowChat} pinned={pinnedChats} onFold={foldRowChat} onUnfold={unfoldPinned} onClose={closeRowNote} />
      {/* THE THREADS HE HAS SPOKEN IN, watched while he is elsewhere (./PageChat `NoteThreadWatch`; asks 1bc262, b15517). */}
      {column && <NoteThreadWatch />}
      {/* THE CHAT'S FACE, over the list (fold 3): the prototype's chat with its lane, in the column's own place. */}
      {chatFace !== null && (
        <div
          className={css.face}
          data-inbox-face="chat"
          data-proto-stage={leaving ? 'leaving' : sheetUp ? 'up' : 'coming'}
        >
          <RegionBoundary region="page-chat">
            <PageChat note={chatFace} inColumn />
          </RegionBoundary>
        </div>
      )}
      {/* THE RAIL: the one way back, from the right (as the column, from beside the left side), the whole strip one press.
          A press from the keys (Enter or Space, a click with no pointer) takes the keys into the inbox with it. */}
      <button
        ref={rail}
        type="button"
        className={css.rail}
        data-inbox-rail=""
        data-inbox-rail-waiting={holds.waiting > 0 ? String(holds.waiting) : undefined}
        hidden={!folded || column}
        aria-label={waitWords === null ? FOLD_WORDS.open : `${FOLD_WORDS.open}. ${waitWords}`}
        data-tip={tip(waitWords === null ? `${FOLD_WORDS.open}  ⌘M` : `${waitWords}. ${FOLD_WORDS.open}  ⌘M`)}
        onClick={(event) => { pressInboxFold(false, event.detail === 0 ? 'inbox' : null); }}
      >
        {
}
        <span className={css.railHead}>
          <span className={css.railMarkWrap}>
            <SetGlyph name="top-inbox" size={18} className={css.railMark} />
            {holds.waiting > 0 && <span className={css.railDot} data-inbox-rail-dot="" aria-hidden="true" />}
          </span>
        </span>
      </button>
    </aside>
    {
}
    {column && (
      <InboxHandle
        ref={reopen}
        state={!shut ? 'open' : holds.read && holds.empty ? 'rest' : 'folded'}
        gold={handleRead.gold}
        waiting={handleRead.waiting}
        everyone={everyone}
        slides={slides}
        overStage
        onPress={(event) => {
          const open = !shut;
          pressInboxFold(open, event.detail === 0 ? (open ? 'rail' : 'inbox') : null);
        }}
      />
    )}
    {
}
    {column && !shut && (
      <div
        className={css.edge}
        data-inbox-edge={sizing ? 'dragging' : ''}
        role="separator"
        aria-orientation="vertical"
        aria-label={COLUMN_WORDS.edge}
        aria-valuemin={COLUMN_W.least}
        aria-valuemax={COLUMN_W.most}
        aria-valuenow={widthKept ?? Math.round(columnOwnWidth(window.innerWidth))}
        tabIndex={0}
        data-tip={tip(COLUMN_WORDS.edgeTip)}
        onPointerDown={onEdgeDown}
        onDoubleClick={() => { keepColumnWidth(null); }}
        onKeyDown={onEdgeKey}
      />
    )}
    </>
  );
}
