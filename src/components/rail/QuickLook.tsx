

import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Agent, Project } from '../../types/estate';
import { armEscapeLayer } from '../../lib/escapeLayer';
import { runningWork } from '../../lib/glance';
import { useLaneChat } from '../../lib/laneChatFollow';
import { heldLaneTranscript, laneTranscriptsBefore, useLaneWorkExtras } from '../../lib/laneWork';
import { liveLine, WORKING_ON_IT } from '../../lib/liveLine';
import { macZone } from '../../lib/macClock';
import {
  closePeek, isSpaceKey, openPeek, peekLaneOf, peekNow, peekOpen, peekPlace, peekReply, peekTarget, peekWhen,
  PEEK_NO_REPLY, PEEK_READING, PEEK_ROW, PEEK_TICK_MS, usePeekOpen,
} from '../../lib/quickLook';
import { dialogHeld, useStore } from '../../store/useStore';
import { OneDot } from './RailMarks';
import css from './QuickLook.module.css';

/** One lane as the left side reads it now, for its card. */
export interface PeekLane {
  seat: Agent;
  project: Project;
  /** The project's host, as the lane's row is addressed. */
  host: string;
  /** The lane's name as the left side shows it (the lane name table). */
  name: string;
  /** Its row reads working (the one rule every surface uses, lib/seatReading). */
  working: boolean;
  /** It is asking him something on its screen. */
  asking: boolean;
}

interface Props {
  /** The left side, whose rows the peek is held on. */
  railRef: RefObject<HTMLElement | null>;
  /** A lane by its id as the left side reads it now, or null when it holds no such lane. */
  laneOf: (id: string) => PeekLane | null;
}

/** The row a lane stands on in the left side, matched by reading the attribute (an id is data, never a selector). */
function rowFor(rail: HTMLElement | null, lane: string): Element | null {
  if (rail === null) return null;
  return Array.from(rail.querySelectorAll(PEEK_ROW)).find((el) => peekLaneOf(el) === lane) ?? null;
}

function QuickLook({ railRef, laneOf }: Props): JSX.Element | null {
  const open = usePeekOpen();
  /* The row the peek was opened on, so the card stands beside the row he pointed at. */
  const heldRow = useRef<Element | null>(null);
  const laneOfNow = useRef(laneOf);
  laneOfNow.current = laneOf;

  useEffect(() => {
    const rail = railRef.current;
    if (rail === null) return undefined;
    /* The row under the pointer, kept as the pointer moves over the left side, and where the pointer is. */
    let pointed: Element | null = null;
    let at: { x: number; y: number } | null = null;
    /* This press of Space is the peek's, from its press to its release: every repeat and the release are spent here. */
    let held = false;
    const onOver = (e: MouseEvent): void => {
      const row = e.target instanceof Element ? e.target.closest(PEEK_ROW) : null;
      pointed = row !== null && rail.contains(row) ? row : null;
      at = { x: e.clientX, y: e.clientY };
    };
    const onMove = (e: MouseEvent): void => { at = { x: e.clientX, y: e.clientY }; };
    const onLeave = (): void => { pointed = null; at = null; };
    /** The row under the pointer, unless something now stands over it (a menu's backdrop, a dialog, a sheet). */
    const underPointer = (): Element | null => {
      if (pointed === null || !pointed.isConnected) return null;
      if (at !== null && typeof document.elementFromPoint === 'function') {
        const top = document.elementFromPoint(at.x, at.y);
        if (top !== null && !pointed.contains(top)) return null;
      }
      return pointed;
    };
    const spend = (e: KeyboardEvent): void => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!isSpaceKey(e)) return;
      if (held || peekOpen() !== null) {
        spend(e);
        return;
      }
      if (e.repeat || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      /* A dialog, the palette, a pop up or a name being typed over holds the keyboard: Space is theirs. */
      const s = useStore.getState();
      if (dialogHeld(s) || s.palette || s.files || s.glance || s.usage || s.renaming !== null) return;
      const active = document.activeElement instanceof Element ? document.activeElement : null;
      const row = peekTarget(underPointer(), active, rail);
      const lane = peekLaneOf(row);
      if (row === null || lane === null || laneOfNow.current(lane) === null) return;
      spend(e);
      held = true;
      heldRow.current = row;
      openPeek(lane);
    };
    const onKeyUp = (e: KeyboardEvent): void => {
      if (!isSpaceKey(e) || (!held && peekOpen() === null)) return;
      spend(e);
      held = false;
      closePeek();
    };
    const onAway = (): void => {
      held = false;
      closePeek();
    };
    const onScroll = (e: Event): void => {
      if (peekOpen() !== null && e.target instanceof Node && rail.contains(e.target)) closePeek();
    };
    rail.addEventListener('mouseover', onOver);
    rail.addEventListener('mousemove', onMove, { passive: true });
    rail.addEventListener('mouseleave', onLeave);
    rail.addEventListener('scroll', onScroll, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onAway);
    window.addEventListener('resize', onAway);
    return () => {
      rail.removeEventListener('mouseover', onOver);
      rail.removeEventListener('mousemove', onMove);
      rail.removeEventListener('mouseleave', onLeave);
      rail.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onAway);
      window.removeEventListener('resize', onAway);
      closePeek();
    };
  }, [railRef]);

  /* ESCAPE CLOSES IT, as the top layer (lib/escapeLayer): the one Escape is spent on the peek and reaches nothing else. */
  useEffect(() => (open === null ? undefined : armEscapeLayer(() => closePeek())), [open]);

  /* WHILE IT STANDS, IT READS THE LANE AGAIN EACH SECOND, so a lane that starts or stops work while he looks says so: the
   * rail's own reading of it, through the same door. Nothing ticks while no peek is open. */
  const [, setTick] = useState(0);
  useEffect(() => {
    if (open === null) return undefined;
    const timer = window.setInterval(() => setTick((n) => n + 1), PEEK_TICK_MS);
    return () => window.clearInterval(timer);
  }, [open]);

  if (open === null) return null;
  const lane = laneOf(open);
  const row = heldRow.current !== null && heldRow.current.isConnected && peekLaneOf(heldRow.current) === open
    ? heldRow.current
    : rowFor(railRef.current, open);
  if (lane === null || row === null) return null;
  return createPortal(<PeekCard lane={lane} row={row} />, document.body);
}

/** The card itself: read from the lane's own chat, the one the app reads when the lane is opened, while it stands. */
function PeekCard({ lane, row }: { lane: PeekLane; row: Element }): JSX.Element {
  const { host, seat } = lane;
  const extras = useLaneWorkExtras(host, seat.workspace);
  const named = extras?.transcript ?? heldLaneTranscript(host, seat.workspace);
  const ref = seat.runtime === 'Claude Code' ? named : null;
  const before = ref === null ? null : laneTranscriptsBefore(host, seat.workspace).filter((b) => b.transcript !== ref.transcript);
  const read = useLaneChat(host, ref, before);
  const model = read?.kind === 'ready' ? read.model : null;
  const feed = useStore((s) => s.subagentsFeed);
  const helper = lane.working ? runningWork(feed, host, seat.workspace, Date.now())?.label ?? null : null;
  const step = liveLine(lane.working, model, helper)?.words ?? null;
  const reply = model === null ? null : peekReply(model.turns);
  const replyWords = reply !== null ? reply.words : read !== null && read.kind === 'reading' ? PEEK_READING : PEEK_NO_REPLY;
  const when = reply !== null && reply.at !== null ? peekWhen(reply.at, Date.now(), macZone()) : null;
  const now = peekNow({ working: lane.working, asking: lane.asking, step: step === WORKING_ON_IT ? null : step });

  /* BESIDE THE ROW, NEVER OVER IT, INSIDE THE WINDOW (lib/quickLook `peekPlace`), placed before the first paint and
   * again whenever its words change its size. */
  const cardRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (card === null) return;
    const r = row.getBoundingClientRect();
    /* Clear of the left side's own edge too, so the card stands over the stage and never over the list it peeks into. */
    const side = row.closest('aside')?.getBoundingClientRect().right ?? r.right;
    const next = peekPlace(
      { left: r.left, top: r.top, width: Math.max(r.right, side) - r.left, height: r.height },
      { width: card.offsetWidth, height: card.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    setPlace((was) => (was !== null && was.left === next.left && was.top === next.top ? was : next));
  });

  return (
    <div
      ref={cardRef}
      className={css.card}
      role="tooltip"
      aria-label={`${lane.name}, ${lane.project.name}. ${replyWords}${when === null ? '' : ` ${when}`}. ${now}`}
      data-quick-look={seat.id}
      style={place === null ? { visibility: 'hidden', left: 0, top: 0 } : { left: place.left, top: place.top }}
      /* A press on the card does nothing at all, and never takes the keyboard. */
      onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onClick={(e) => { e.stopPropagation(); }}
    >
      <div className={css.head}>
        <span className={css.name}>{lane.name}</span>
        <span className={css.project}>{lane.project.name}</span>
      </div>
      <p className={reply === null ? `${css.reply} ${css.replyQuiet}` : css.reply} data-quick-look-reply="">{replyWords}</p>
      {when !== null && <div className={css.when} data-quick-look-when="">{when}</div>}
      <div className={css.now} data-quick-look-now={lane.asking ? 'asking' : lane.working ? 'working' : 'idle'}>
        {lane.working && !lane.asking && <span className={css.dot}><OneDot tone="working" /></span>}
        <span>{now}</span>
      </div>
    </div>
  );
}

export default memo(QuickLook);
