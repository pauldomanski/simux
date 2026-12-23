

import {
  useCallback, useEffect, useLayoutEffect, useRef, useState,
  type AnimationEvent, type KeyboardEvent, type ReactNode, type RefObject,
} from 'react';
import SetGlyph from '../avatar/SetGlyph';
import { focusComposer } from '../../lib/composer';
import { markEscapeSpent } from '../../lib/escapeLayer';
import { useTip } from '../../lib/tips';
import type { KeepSpec } from '../../lib/laneSaved';
import { LANE_SPLIT_MIN } from '../../lib/laneStageSplit';
import css from './LaneStage.module.css';

/** What stands beside the chat, or null for the chat alone. */
export interface StageSide {
  /** The piece's identity (`StagePiece.paneId`). A new key plays the move in; the same key never replays it. */
  key: string;
  /** The small mark in the head's tile, at its left end: the join passes the glyph set's own mark for a document. */
  mark: ReactNode;
  /** The head's first line. */
  name: string;
  /** The head's second line, in plain words: the lane as its header reads it, for example "Quarry Labs, Sales". */
  source: string;
  /** THE ONE SHEET'S ADDRESS (the Hairline way, 14 Oct 2026): the piece's path, which the sheet over the chat card draws
   *  in mono after its name. Absent draws none. */
  address?: string;
  /** The piece's body. It is handed the head's doors slot (null until the head has mounted) and may portal its own
   *  doors into it, and the card's motion (`StageMotion`), which a body that is a native view reads to stay hidden for
   *  the whole of a move. The body fills the card under the head. The one sheet over the chat card (LaneSheet, 14 Oct
   *  2026) hands no motion: absent reads at rest. */
  body: (doorsSlot: HTMLElement | null, motion?: StageMotion) => ReactNode;
  /** The close mark, and, with no `onEscape`, Escape while the keyboard is on the card outside a frame. */
  onClose: () => void;
  /** Escape while the keyboard is on the card outside a frame: the whole way back to the chat (lib/chatHome
   *  `returnToChat`, 12 Oct 2026), which folds the piece and whatever else stands over the chat. Absent: `onClose`. */
  onEscape?: () => void;
  /** A note that cannot be drawn (lib/stageNoteListed): the one plain line the sheet says instead of a body, drawn slim
   *  over a live chat. Absent for everything that draws. */
  gone?: string;
  /** The piece's own state. Absent reads 'side'. On a stage too narrow for the side card the card is drawn flipped
   *  whatever this says, and this is never changed by the stage. */
  state?: 'side' | 'flip';
  /** The size control on the head asks for the other state. Absent draws no size control. Never called by the stage
   *  itself: a narrow stage, a move and a lane switch do not call it. Since 1 Dec 2026 a project's chat also calls it, with
   *  'flip', when he presses for its side card while a web page stands beside it (components/simple/LaneChat, THE NEWEST
   *  PRESS WINS); that is his press, never the stage's. */
  onSize?: (to: 'side' | 'flip') => void;
  /** The chat strip, drawn at the stage bar's left end for as long as the card is drawn flipped. Absent draws none. */
  strip?: ReactNode;
  /** The piece is drawn flipped on every stage, whatever `state` says, and draws no size control. A web piece said so
   *  from browser build 1 until 15 Nov 2026, when it learned to stand beside the chat (`split`); nothing says it now. */
  flipOnly?: boolean;
  

  split?: boolean;
  /** Asked when he starts to drag the divider, before the page's place moves: a web piece asks for the still picture of
   *  its page here, as for a fold (`beforeLeave`), because its native view is hidden while he drags and the picture
   *  stands in. The drag waits for it at most as long as the picture's own wait (lib/browserStill). Absent: nothing. */
  beforeSize?: () => Promise<unknown>;
  /** Asked once when the piece is taken away, BEFORE the card's first frame of leaving: the card stays at rest, its body
   *  still shown, until the promise settles, and only then does the move play. A web piece asks for the still picture of
   *  its page here, because a hidden native view cannot be pictured (browser build 1, step A2). The body owns the wait
   *  (lib/browserStill, 120 ms); the stage adds `LANE_STAGE_LEAVE_HOLD_CAP_MS` in case it never settles. A document asks
   *  for nothing and its card leaves at once. */
  beforeLeave?: () => Promise<unknown>;
  /** The key of the document on the stage (`documentKey` of the piece's location, src/types/estate.ts). A file door in
   *  the chat whose own target has this key reads as open for as long as the card is drawn. Absent: no door does. */
  documentKey?: string;
  /** KEEP (ask eac10a, lib/laneSaved): the piece as the lane's folder keeps it, for the one sheet's Keep control. Absent:
   *  the head draws no Keep. */
  keep?: KeepSpec;
  /** THE OPENED HEAD AS THE FOLDING INBOX PAGE DRAWS IT (./LaneSheet `SheetHead`): the lane's picture and name, the kind's
   *  small mark, then its word and time. Absent: the head draws its mark and name as before. */
  head?: SheetHead;
}

/** WHAT AN OPENED NOTE'S HEAD SAYS (the folding inbox page, 13 Nov 2026: "Should be the lane icon on the left, then the
 *  smaller category or type icon next to the Report type"): the lane's own picture, its name as he knows it, the kind's
 *  small mark, and the kind's word with the note's time ("Report · 21:14"), or for a page its own name. */
export interface SheetHead {
  lane: ReactNode;
  laneName: string;
  glyph: ReactNode;
  what: string;
}

/** The card's motion, as a body may read it: the move that is playing (null at rest) and whether the card is on its way
 *  out. A body that is a native view is hidden whenever the move is not null or the card is leaving, and shown only at
 *  rest. */
export interface StageMotion {
  move: LaneStageMove | null;
  leaving: boolean;
  /** The stage has not yet decided what a piece it was just handed does (it reads that in a layout effect, after the
   *  first commit of the new piece): a move may be about to begin, so a native view is not shown yet. Absent reads
   *  false. This is the stage telling the body by its own order what the body would otherwise have to guess from a
   *  timer (browser build 1, step A2). */
  settling?: boolean;
  /** HIS DRAG OF THE DIVIDER IS UNDER WAY (the browser beside the chat, 15 Nov 2026): the page's place follows his
   *  pointer, so a native view is hidden and its still picture stands in, as for any move, and the view is shown once,
   *  at the place he lets go at. Absent reads false. */
  sizing?: boolean;
}

/** How a card is drawn: beside the chat, or over the whole stage. */
export type LaneStageSize = 'side' | 'flip';
/** How the stage is drawn: the chat alone, a card beside it, or the card flipped with the chat folded into the strip. */
export type LaneStageDrawn = 'chat' | LaneStageSize;

/** A move of the card (STAGE-SPEC.md section 5): M1 in and M2 out for a side card, M3 up and M4 down for a flipped
 *  one, M5 grow and M6 shrink between the two sizes. */
export type LaneStageMove = 'in' | 'out' | 'up' | 'down' | 'grow' | 'shrink';

export const LANE_STAGE_WORDS = {
  /** The close mark's name and its tip: what one press does. */
  close: 'Close this and go back to the chat',
  /** The size control at the side, and its tip: what one press does. */
  grow: 'Fill the stage',
  /** The size control on a flipped card, and its tip. */
  shrink: 'Put it back beside the chat',
} as const;

/** The side card needs the chat at 560 points and itself at 400: under this stage width there is room for one
 *  (STAGE-SPEC.md section 7, a narrow window). The sheets hold the same line as a container query. */
export const LANE_STAGE_SIDE_MIN = 960;

/** The most a card is held at rest for its `beforeLeave`, in milliseconds, whatever the piece's own wait says. */
export const LANE_STAGE_LEAVE_HOLD_CAP_MS = 300;

/** How long each move runs (tokens.css --dur-lane-stage-in, -out, -up, -down, -grow and -shrink), for the clock that
 *  ends a move the browser never reports as ended. */
export const LANE_STAGE_MOVE_MS: Record<LaneStageMove, number> = { in: 240, out: 180, up: 360, down: 240, grow: 320, shrink: 260 };
/** How long past a move's own length that clock waits before it ends the move itself. */
export const LANE_STAGE_MOVE_GRACE_MS = 120;

/** The places a move that turns round starts from, written on the stage box for the sheet's keyframes: the slide's
 *  three, then the flip's (where the rising card stands and how strong it and its two parts are, where the growing
 *  plate's edge stands, how far the chat has folded, and where the strip's place stands and how strong it is). */
const FROM_VARS = [
  '--lane-stage-card-from', '--lane-stage-seam-from', '--lane-stage-part-from',
  '--lane-stage-rise-from', '--lane-stage-rise-fade-from', '--lane-stage-body-from',
  '--lane-stage-plate-from', '--lane-stage-fold-from', '--lane-stage-fold-fade-from',
  '--lane-stage-strip-from', '--lane-stage-strip-fade-from',
] as const;

/** The transform the browser reports for an element, as the six numbers of its matrix, or null when it gives none. */
function matrixOf(el: Element | null): [number, number, number, number, number, number] | null {
  if (el === null || typeof window.getComputedStyle !== 'function') return null;
  const matrix = /^matrix(3d)?\(([^)]+)\)$/.exec(window.getComputedStyle(el).transform ?? '');
  if (matrix === null) return null;
  const parts = matrix[2].split(',').map((n) => Number(n.trim()));
  const six = matrix[1] === '3d'
    ? [parts[0], parts[1], parts[4], parts[5], parts[12], parts[13]]
    : parts.slice(0, 6);
  if (six.length !== 6 || six.some((n) => typeof n !== 'number' || !Number.isFinite(n))) return null;
  return six as [number, number, number, number, number, number];
}

/** How far along x a transform has carried an element, in CSS pixels, or null when the browser gives no matrix. */
function travelOf(el: Element | null): number | null {
  const matrix = matrixOf(el);
  return matrix === null ? null : matrix[4];
}

/** How strong the browser draws an element, 0 to 1, or null when it cannot say. */
function strengthOf(el: Element | null): number | null {
  if (el === null || typeof window.getComputedStyle !== 'function') return null;
  const read = Number(window.getComputedStyle(el).opacity);
  return Number.isFinite(read) ? read : null;
}

/** The two moves of one pair: each turns the other round. */
const PAIR: Record<LaneStageMove, LaneStageMove> = { in: 'out', out: 'in', up: 'down', down: 'up', grow: 'shrink', shrink: 'grow' };

/**
 * WHERE THE MOVE IN FLIGHT HAS GOT TO, written on the stage box so the move that turns it round starts from that frame
 * and not from its own first one (STAGE-SPEC.md section 5: "a new move starts from the frame the current one has
 * reached"). CSS cannot hand one keyframe animation the place another stopped, so the card's and the travelling
 * ground's own transforms and the content's opacity are read here, before the attribute changes, and the opposite
 * move's `from` keyframe reads them. A browser that reports no transform (jsdom, or a card at rest) leaves them unset,
 * and the move starts from its own first frame.
 */
function holdReached(box: HTMLElement, flying: LaneStageMove): void {
  /* Read first: the move in flight may itself be reading a place an earlier turn left here. */
  const cardEl = box.querySelector('[data-lane-stage-card]');
  const card = matrixOf(cardEl);
  const cardStrength = strengthOf(cardEl);
  const seam = travelOf(box.querySelector('[data-lane-stage-seam] > *'));
  const plate = travelOf(box.querySelector('[data-lane-stage-plate] > *'));
  const head = strengthOf(box.querySelector('[data-lane-stage-head]'));
  const body = strengthOf(box.querySelector('[data-lane-stage-body]'));
  const threadEl = box.querySelector('[data-lane-chat-thread-card]');
  const fold = matrixOf(threadEl);
  const foldStrength = strengthOf(threadEl);
  const stripEl = box.querySelector('[data-lane-stage-strip]');
  const stripAt = matrixOf(stripEl);
  const strip = strengthOf(stripEl);
  letGo(box);
  const put = (name: (typeof FROM_VARS)[number], value: string) => box.style.setProperty(name, value);
  if (flying === 'in' || flying === 'out') {
    if (card !== null) put('--lane-stage-card-from', `${card[4]}px`);
    if (seam !== null) put('--lane-stage-seam-from', `${seam}px`);
    if (card !== null && head !== null) put('--lane-stage-part-from', String(head));
    return;
  }
  /* THE FLIP'S MOVES. The rising card is scaled as well as moved, so its whole matrix is handed on; the chat's fold
   * is a lift and a strength; the plate's edge is one length. A part the browser reports nothing for keeps the next
   * move's own first frame. */
  if (flying === 'up' || flying === 'down') {
    if (card !== null) put('--lane-stage-rise-from', `matrix(${card.join(', ')})`);
    if (card !== null && cardStrength !== null) put('--lane-stage-rise-fade-from', String(cardStrength));
    if (card !== null && head !== null) put('--lane-stage-part-from', String(head));
    if (card !== null && body !== null) put('--lane-stage-body-from', String(body));
  } else if (plate !== null) {
    put('--lane-stage-plate-from', `${plate}px`);
  }
  if (fold !== null) put('--lane-stage-fold-from', `${fold[5]}px`);
  if (fold !== null && foldStrength !== null) put('--lane-stage-fold-fade-from', String(foldStrength));
  if (stripAt !== null) put('--lane-stage-strip-from', `${stripAt[5]}px`);
  if (stripAt !== null && strip !== null) put('--lane-stage-strip-fade-from', String(strip));
}

function letGo(box: HTMLElement | null): void {
  if (box === null) return;
  for (const name of FROM_VARS) box.style.removeProperty(name);
}

interface Held {
  /** The lane the stage was last drawn for: a lane switch never plays a move. */
  scope: string;
  /** The key of the piece the stage last settled on, or null for the chat alone. */
  key: string | null;
  /** The size the card is drawn at: the settled piece's, or the leaving one's till it has gone. Null with no card. */
  size: LaneStageSize | null;
  move: LaneStageMove | null;
  /** The piece still drawn while it leaves. */
  leaving: StageSide | null;
  /** The stage's width was known when this was settled. A width that becomes known settles the stage with no move. */
  measured: boolean;
}

/** How wide the stage is, as the stage reads it (`useLaneStageRoom`). */
export interface LaneStageRoom {
  /** Under 960 points: no room for the chat and a card side by side. */
  narrow: boolean;
  /** Under 772 points (lib/laneStageSplit `LANE_SPLIT_MIN`, the follow up of 15 Nov 2026): no room for the chat's least,
   *  the divider and a web page's least side by side, so a web page lies over the chat card; from 772 it may stand
   *  beside the chat, while a document keeps the 960 line above. Absent reads as `narrow`. */
  splitNarrow?: boolean;
  /** The width has been read from a stage that is laid out. False for a stage that is not on screen yet. */
  measured: boolean;
}

export interface LaneStageSideState {
  /** The piece the card draws: the one handed in, or the one still leaving. Null draws no card. */
  drawn: StageSide | null;
  /** How the stage is drawn: 'chat' with no card, else the card's size. */
  shape: LaneStageDrawn;
  /** The move that is playing, or null at rest. */
  move: LaneStageMove | null;
  /** The card is on its way out: it takes no press. */
  leaving: boolean;
  /** A piece has just been handed in and the stage has not yet decided its move (see `StageMotion.settling`). */
  settling: boolean;
  /** What the strip's place holds: the piece's strip while the card is drawn flipped, and till it has faded when the
   *  card shrinks. Null leaves the place empty. */
  strip: ReactNode;
  /** The card's own move has run to its end. */
  onMoveEnd: () => void;
}

/** A stage nobody has measured: wide, until its width is read. */
const WIDE: LaneStageRoom = { narrow: false, splitNarrow: false, measured: false };

/** The size a piece is drawn at on this stage: flipped when it says so, and whenever there is no room for the side. */
export function sizeOf(side: StageSide | null, narrow: boolean): LaneStageSize | null {
  if (side === null) return null;
  return narrow || side.flipOnly === true || side.state === 'flip' ? 'flip' : 'side';
}

/**
 * WHICH MOVE PLAYS, AND WHEN IT ENDS. `scope` names the lane on screen; `boxRef` is the stage box; `room` is the
 * stage's width as `useLaneStageRoom` reads it (absent: a wide stage that was never measured).
 *
 * A piece that arrives while the same lane stays on screen plays the move in (M1 at the side, M3 flipped) and takes the
 * keyboard into its body box (STAGE-SPEC.md section 6). A piece taken away plays the move out (M2 or M4), stays drawn
 * till that ends, and gives the keyboard back to the message box if it held it. A card that changes size, by his own
 * choice or because the stage crossed the 960 point line, plays M5 or M6 and moves no keyboard. A piece that is already
 * up when the lane comes on screen, a new piece of the same size in a card that is up, and a stage whose width has only
 * just become known play nothing. A move that is interrupted turns round from the frame it had reached.
 *
 * The change is taken in a layout effect, before the browser paints, because the place a move in flight has reached
 * must be read from the page before the attribute that starts the other move is written.
 */
export function useLaneStageSide(
  side: StageSide | null, scope: string, boxRef: RefObject<HTMLElement | null>, room: LaneStageRoom = WIDE,
): LaneStageSideState {
  const key = side === null ? null : side.key;
  const want = sizeOf(side, room.narrow);
  const { measured } = room;
  const [held, setHeld] = useState<Held>(() => ({ scope, key, size: want, move: null, leaving: null, measured }));
  /* The last piece handed in, kept so the card can go on drawing it while it leaves. */
  const last = useRef<StageSide | null>(side);
  /* The last strip handed in, kept so it can fade out with a card that shrinks. */
  const lastStrip = useRef<ReactNode>(side?.strip ?? null);
  const sameLane = held.scope === scope;
  /* THE HOLD BEFORE A PIECE LEAVES. `released` is the key of the piece whose `beforeLeave` has settled; `hold` numbers the
   * asks so an answer that comes after another act (a lane switch, the piece put back) is ignored. */
  const [released, setReleased] = useState<string | null>(null);
  const hold = useRef(0);
  const holds = sameLane && held.key !== null && key === null
    && last.current?.beforeLeave !== undefined && released !== held.key;

  useLayoutEffect(() => {
    const box = boxRef.current;
    /* A move that starts while its own pair is in flight starts from the frame that one reached. */
    const turn = (next: LaneStageMove) => {
      if (box !== null && held.move !== null && PAIR[held.move] === next) holdReached(box, held.move); else letGo(box);
    };
    const leaveAsk = last.current?.beforeLeave;
    /* Any act that keeps or puts a piece back, or changes the lane, ends a hold that was waiting. */
    if (key !== null || !sameLane) {
      hold.current += 1;
      setReleased(null);
    }
    if (!sameLane || (measured && !held.measured)) {
      /* Another lane, or a stage whose width has only now become known: drawn at rest, as it stands. */
      letGo(box);
      setHeld({ scope, key, size: want, move: null, leaving: null, measured });
    } else if (held.key !== null && key === null && leaveAsk !== undefined && released !== held.key) {
      /* THE PIECE IS TAKEN AWAY and asks to be waited on first: the card stays at rest, its body shown, and the ask is made
       * HERE, in this layout effect, before the browser paints a frame of leaving. The move below plays when it settles
       * (or at the cap), by `released` changing and this effect running again. */
      const run = hold.current += 1;
      const heldKey = held.key;
      const release = () => { if (hold.current === run) setReleased(heldKey); };
      const cap = window.setTimeout(release, LANE_STAGE_LEAVE_HOLD_CAP_MS);
      let asked: Promise<unknown>;
      try {
        asked = Promise.resolve(leaveAsk());
      } catch {
        asked = Promise.resolve();
      }
      void asked.then(() => undefined, () => undefined).then(() => { window.clearTimeout(cap); release(); });
    } else if (held.key === null && key !== null && want !== null) {
      /* A piece arrives: M1 at the side, M3 flipped, turned round from wherever a card that was leaving had got to. */
      const move: LaneStageMove = want === 'flip' ? 'up' : 'in';
      turn(move);
      setHeld({ scope, key, size: want, move, leaving: null, measured });
      box?.querySelector<HTMLElement>('[data-lane-stage-body]')?.focus({ preventScroll: true });
    } else if (held.key !== null && key === null) {
      /* The piece is taken away: M2 or M4, from wherever a card that was arriving had got to. */
      const move: LaneStageMove = held.size === 'flip' ? 'down' : 'out';
      turn(move);
      const card = box?.querySelector('[data-lane-stage-card]') ?? null;
      const hadKeyboard = card !== null && card.contains(document.activeElement);
      setHeld({ scope, key, size: held.size, move, leaving: last.current, measured });
      setReleased(null);
      /* Closing a piece returns the keyboard to the message box, the app's steady state (STAGE-SPEC.md section 6). */
      if (hadKeyboard && !focusComposer() && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    } else if (key !== null && want !== null && held.size !== null && held.size !== want) {
      /* The card changes size: M5 or M6. His own choice, a new piece of the other size, or the stage crossing the
       * line; none of them moves the keyboard. */
      const move: LaneStageMove = want === 'flip' ? 'grow' : 'shrink';
      turn(move);
      setHeld({ scope, key, size: want, move, leaving: null, measured });
    } else if (held.key !== key || held.measured !== measured) {
      /* A new piece of the same size while a card is up: the content changes in place and the card does not move. */
      setHeld({ ...held, key, measured });
    }
    if (side !== null) last.current = side;
    /* `held` is read as this commit drew it; the effect answers a change of the lane, of the piece's key, of the size
     * it is drawn at, or of whether the stage's width is known. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, key, want, measured, released]);
  useLayoutEffect(() => {
    if (side !== null) last.current = side;
    if (side !== null && side.strip !== undefined && side.strip !== null) lastStrip.current = side.strip;
  });

  const move = sameLane ? held.move : null;
  const end = useCallback((which: LaneStageMove) => {
    setHeld((was) => (was.move === which
      ? { ...was, move: null, leaving: null, size: was.key === null ? null : was.size }
      : was));
  }, []);
  /* The attribute is gone at rest, and so is where an interrupted move had got to. */
  useLayoutEffect(() => { if (move === null) letGo(boxRef.current); }, [move, boxRef]);
  /* A MOVE ALWAYS ENDS. The browser says so with the card's own animationend; a card that is not being drawn (a hidden
   * pane, a window in the background) may never hear it, so a clock a little longer than the move ends it as well. */
  useEffect(() => {
    if (move === null) return undefined;
    const timer = window.setTimeout(() => end(move), LANE_STAGE_MOVE_MS[move] + LANE_STAGE_MOVE_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, [move, end]);
  const onMoveEnd = useCallback(() => { if (move !== null) end(move); }, [move, end]);

  /* Until the effect above has answered a change, the card goes on drawing what it drew: the piece handed in, or the
   * one the stage has not let go of yet, at the size it was drawn. That one commit is never painted, and the place a
   * move in flight has reached is read from it. */
  const drawn = side ?? (!sameLane ? null : held.key !== null ? last.current : held.leaving);
  const size: LaneStageSize | null = drawn === null ? null : (sameLane ? held.size : null) ?? want ?? sizeOf(drawn, room.narrow) ?? 'side';
  const shape: LaneStageDrawn = size ?? 'chat';
  const strip: ReactNode = size === 'flip' || move === 'shrink' ? (drawn?.strip ?? lastStrip.current) : null;
  /* A piece handed in that the stage has not yet caught up with has no move decided; a card held at rest for its
   * `beforeLeave` is not leaving yet. */
  const settling = sameLane && key !== null && held.key !== key;
  return { drawn, shape, move, leaving: side === null && drawn !== null && !holds, settling, strip, onMoveEnd };
}

/** The side card's width on a stage this wide, in whole points: a third of the stage and never under 400. */
export function laneStageSideWidth(stageWidth: number): number {
  return Math.round(Math.max(400, stageWidth / 3));
}

/**
 * HOW WIDE THE STAGE IS. Read from the stage box's own width, and again whenever it changes: is it too narrow for the
 * chat and a card side by side (under 960 points), and how wide the side card is there. `tell` hears the reading once
 * when the stage is first measured and again whenever either value changes, and never otherwise; it is the memory's
 * way to know the room (the size rule asks whether a page is wider than the side card). A stage that is not laid out
 * (a pane that is not on screen) reads as not measured and keeps the last word on narrow.
 *
 * AND WHETHER IT IS TOO NARROW FOR A WEB PAGE BESIDE THE CHAT (under 772 points, `splitNarrow`; the follow up of 15 Nov
 * 2026, lib/laneStageSplit `LANE_SPLIT_MIN`), read from the same width and told with the rest, so a web page may stand
 * beside the chat from 772 while a document keeps its 960 line.
 *
 * Only `narrow`, `splitNarrow` and `measured` are state: the side card's width moves with every point of a dragged window
 * edge, and the chat is not drawn again for it.
 */
export function useLaneStageRoom(
  boxRef: RefObject<HTMLElement | null>, tell?: (room: { narrow: boolean; side: number; splitNarrow: boolean }) => void,
  scope = '',
): LaneStageRoom {
  const [room, setRoom] = useState<LaneStageRoom>(WIDE);
  const told = useRef<{ scope: string; narrow: boolean; side: number; splitNarrow: boolean } | null>(null);
  const hear = useRef(tell);
  useLayoutEffect(() => { hear.current = tell; });
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (box === null) return undefined;
    const read = () => {
      const width = box.getBoundingClientRect().width;
      if (!(width > 0)) {
        setRoom((was) => (was.measured ? { narrow: was.narrow, splitNarrow: was.splitNarrow, measured: false } : was));
        return;
      }
      const narrow = width < LANE_STAGE_SIDE_MIN;
      const splitNarrow = width < LANE_SPLIT_MIN;
      const side = laneStageSideWidth(width);
      const was = told.current;
      if (was === null || was.scope !== scope || was.narrow !== narrow || was.side !== side || was.splitNarrow !== splitNarrow) {
        told.current = { scope, narrow, side, splitNarrow };
        hear.current?.({ narrow, side, splitNarrow });
      }
      setRoom((had) => (had.measured && had.narrow === narrow && had.splitNarrow === splitNarrow
        ? had
        : { narrow, splitNarrow, measured: true }));
    };
    read();
    if (typeof ResizeObserver !== 'function') return undefined;
    const watch = new ResizeObserver(read);
    watch.observe(box);
    return () => watch.disconnect();
    /* `scope` is the lane on screen: another lane's memory is told the room it stands in as well. */
  }, [boxRef, scope]);
  return room;
}

/**
 * IS THE STAGE TOO NARROW FOR BOTH (under 960 points)? Wave one's reading, kept for its callers: `useLaneStageRoom`
 * is the whole of it.
 */
export function useLaneStageNarrow(boxRef: RefObject<HTMLElement | null>): boolean {
  return useLaneStageRoom(boxRef).narrow;
}

/** The chat card's ground while a card travels: put away at rest, drawn only under a move (LaneStage.module.css). */
export function LaneStageSeam(): JSX.Element {
  return (
    <div className={css.seam} data-lane-stage-seam="" aria-hidden="true">
      <i className={css.seamGround} />
    </div>
  );
}

/**
 * THE CARD'S GROUND WHILE IT GROWS OR SHRINKS (M5 and M6): put away at rest, drawn only under those two moves
 * (LaneStage.module.css). The card itself is laid out at its final box on the first frame; this ground, as wide as the
 * stage and clipped to the card's right corners, travels by a transform alone, so its left edge is the card's left
 * edge on its way and no corner is ever squashed.
 */
export function LaneStagePlate(): JSX.Element {
  return (
    <div className={css.plate} data-lane-stage-plate="" aria-hidden="true">
      <i className={css.plateGround} />
    </div>
  );
}

export interface LaneStageCardProps {
  side: StageSide;
  /** The size the card is drawn at. Absent reads the side. */
  size?: LaneStageSize;
  /** The stage has no room for the side card: the card is drawn flipped and its head shows no size control. */
  narrow?: boolean;
  /** The card is on its way out: it takes no press and no key. */
  leaving?: boolean;
  /** The card's own move has run to its end. */
  onMoveEnd?: () => void;
  /** The move that is playing, handed on to the body (`StageMotion`). Absent reads at rest. */
  move?: LaneStageMove | null;
  /** The stage has not yet decided the move of a piece just handed in, handed on to the body (`StageMotion`). */
  settling?: boolean;
}

/**
 * THE CARD, AT EITHER SIZE: the head, and the piece's body under it. The card's node, its head and its body box are the
 * same nodes whatever piece they hold and whichever size they are drawn at, so a new piece replaces the content in
 * place and a change of size never mounts the body again: its frame keeps its page and its scroll.
 */
export function LaneStageCard({ side, size = 'side', narrow = false, leaving = false, onMoveEnd, move = null, settling = false }: LaneStageCardProps): JSX.Element {
  const tip = useTip();
  /* The doors slot, handed to the body once the head has mounted, so the body can portal its own doors into it. */
  const [doors, setDoors] = useState<HTMLElement | null>(null);
  const { onClose, onSize } = side;
  const onEscape = side.onEscape ?? onClose;
  /* THE SIZE CONTROL asks for the other size; the stage never does (STAGE-SPEC.md section 7: on a narrow stage there
   * is one size, so the control is not drawn). The same node at either size, so a press leaves the keyboard on it. */
  const other: LaneStageSize = size === 'side' ? 'flip' : 'side';
  const sizeWords = size === 'side' ? LANE_STAGE_WORDS.grow : LANE_STAGE_WORDS.shrink;
  const onSizePress = useCallback(() => { onSize?.(other); }, [onSize, other]);
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    /* ESCAPE WHILE THE KEYBOARD IS ON THE CARD closes the piece and goes no further. A press inside a frame never comes
     * here (a frame keeps its own keys), and an open menu of the piece's takes the press first, in the capture phase
     * (lib/escapeLayer), so it never comes here either. A chord, a held key and a composing press are not this key. */
    if (event.key !== 'Escape' || leaving) return;
    if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    /* The press is spent, as a press that closes any panel is: a second Escape just after, now in the message box, must
     * not interrupt the lane behind what the first one closed (lib/boxKeys, ESCAPE_SETTLE_MS). */
    markEscapeSpent();
    onEscape();
  }, [leaving, onEscape]);
  const onAnimationEnd = useCallback((event: AnimationEvent<HTMLElement>) => {
    /* The card's own move, never the fade of a part inside it. */
    if (event.target === event.currentTarget) onMoveEnd?.();
  }, [onMoveEnd]);
  /* THE CARD ITSELF CAN HOLD THE KEYBOARD (tabIndex -1: by a press or by script, never by Tab). Its head is plain
   * words, and an engine lands the keyboard of a click on the nearest thing round the pointer that can hold it, or,
   * with none, takes it off whatever held it and hands it to the document, where the next Escape would never reach
   * the handler above and the card would stay. So a click anywhere on the head lands the keyboard here, on the node
   * that answers Escape. A click in the body still lands on the body box, which is nearer, and a page that arrives
   * is still handed the body box. */
  return (
    <section
      className={css.card}
      data-lane-stage-card=""
      data-lane-stage-card-key={side.key}
      aria-label={side.name}
      aria-hidden={leaving ? true : undefined}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onAnimationEnd={onAnimationEnd}
    >
      <header className={css.head} data-lane-stage-head="">
        <span className={css.tile} aria-hidden="true">{side.mark}</span>
        <span className={css.words}>
          <span className={css.name} data-lane-stage-name="">{side.name}</span>
          <span className={css.source} data-lane-stage-source="">{side.source}</span>
        </span>
        <span className={css.keys}>
          <span className={css.doors} data-lane-stage-doors="" ref={setDoors} />
          {onSize !== undefined && !narrow && (
            <button
              type="button"
              className={css.size}
              data-lane-stage-size={size === 'side' ? 'grow' : 'shrink'}
              aria-label={sizeWords}
              data-tip={tip(sizeWords)}
              disabled={leaving}
              onClick={onSizePress}
            >
              <SetGlyph name={size === 'side' ? 'ctl-expand' : 'ctl-shrink'} size={15} />
            </button>
          )}
          <button
            type="button"
            className={css.close}
            data-lane-stage-close=""
            aria-label={LANE_STAGE_WORDS.close}
            data-tip={tip(LANE_STAGE_WORDS.close)}
            disabled={leaving}
            onClick={onClose}
          >
            <SetGlyph name="ctl-close" size={14} />
          </button>
        </span>
      </header>
      <div className={css.body} data-lane-stage-body="" tabIndex={-1}>
        {side.body(doors, { move, leaving, settling })}
      </div>
    </section>
  );
}
