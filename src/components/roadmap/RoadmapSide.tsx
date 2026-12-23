

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LaneChatModel } from '../../lib/laneChat';
import type { NextAsks } from '../../lib/nextAsks';
import {
  DONE_SHOWN, ROADMAP_AT_REST, ROADMAP_WORDS, asksNoteWords, blockClock, blockDay, blockName, blockWhen, openKeyOf,
  pressBlock, roadmapOf, roadmapStateWord, taskName,
  type RoadmapBlock, type RoadmapDoor, type RoadmapLaneName, type RoadmapOpen, type RoadmapTask,
} from '../../lib/roadmapSide';
import { waitWords } from '../simple/chatTime';
import css from './RoadmapSide.module.css';

function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}

function TickMark(): JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 6.4l2.3 2.3L9.6 3.6" />
    </svg>
  );
}

function Chevron({ up }: { up: boolean }): JSX.Element {
  return (
    <svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={up ? 'M3 7.5l3-3 3 3' : 'M3 4.5l3 3 3-3'} />
    </svg>
  );
}

/** THE SMALL MOVING CIRCLE: 10 points across, a hairline track, a quarter of the ring in clay, once round every 1.6
 *  seconds at an even speed (the sheet's own numbers). The turn is the sheet's (RoadmapSide.module.css). */
function Circle(): JSX.Element {
  return (
    <svg className={css.spin} width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" data-roadmap-circle="">
      <circle className={css.spinTrack} cx="5" cy="5" r="4.25" fill="none" strokeWidth="1.5" />
      <g transform="rotate(-90 5 5)">
        <circle className={css.spinArc} cx="5" cy="5" r="4.25" fill="none" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="6.68 20.04" />
      </g>
    </svg>
  );
}

/** The wall clock, read four times a minute while a running row is on screen: whole minutes need no more. */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** IS THE WINDOW IN FRONT: it holds the keyboard and is on screen. Read on its own focus and blur and when the page is
 *  hidden or shown. A page that cannot say reads as in front. */
function useWindowFront(): boolean {
  const read = () => typeof document === 'undefined' || typeof document.hasFocus !== 'function' || (document.hasFocus() && !document.hidden);
  const [front, setFront] = useState(read);
  useEffect(() => {
    const hear = () => setFront(read());
    hear();
    window.addEventListener('focus', hear);
    window.addEventListener('blur', hear);
    document.addEventListener('visibilitychange', hear);
    return () => {
      window.removeEventListener('focus', hear);
      window.removeEventListener('blur', hear);
      document.removeEventListener('visibilitychange', hear);
    };
  }, []);
  return front;
}

/** THE RUNNING TASK: the circle, its words, and how long it has run in whole minutes, as the top card's "Working" and
 *  its timer read. Its clock is its own, so nothing else is drawn again for it. */
function RunningRow({ task }: { task: RoadmapTask }): JSX.Element {
  const now = useMinuteClock();
  const ran = task.since === null ? null : waitWords(now - task.since);
  return (
    <li className={cx(css.task, css.task_running)} data-roadmap-task="running" aria-label={taskName(task, ran)}>
      <span className={css.taskMark}><Circle /></span>
      <span className={css.taskWords}>{task.words}</span>
      {/* A space between the words and the minutes, so the row reads right as plain text; the row's grid draws none. */}
      {ran !== null && ' '}
      {ran !== null && <span className={css.ran} data-lane-chat-clock="" data-roadmap-ran="">{ran}</span>}
    </li>
  );
}

function TaskRow({ task }: { task: RoadmapTask }): JSX.Element {
  /* A task in progress in a lane that is not working stands still: the ring of a task to come, no circle, no clock. */
  if (task.state === 'running' && task.still !== true) return <RunningRow task={task} />;
  return (
    <li className={cx(css.task, css[`task_${task.state}`])} data-roadmap-task={task.state} aria-label={taskName(task, null)}>
      <span className={css.taskMark}>{task.state === 'done' ? <TickMark /> : <i className={css.taskRing} />}</span>
      {task.wait === undefined
        ? <span className={css.taskWords}>{task.words}</span>
        : (
          <span className={css.taskWords}>
            <span data-roadmap-wait-on="">{ROADMAP_WORDS.waitingOn(task.wait.on)}</span>
            {task.wait.what === '' ? '' : `: ${task.wait.what}`}
          </span>
        )}
    </li>
  );
}

/** The tasks of an open block: the last three finished above the running one, one line that opens the rest in place,
 *  what is to come under it. */
function Tasks({ tasks }: { tasks: readonly RoadmapTask[] }): JSX.Element {
  const [all, setAll] = useState(false);
  const done = tasks.filter((task) => task.state === 'done');
  const rest = tasks.filter((task) => task.state !== 'done');
  const hidden = Math.max(0, done.length - DONE_SHOWN);
  const shown = all ? done : done.slice(hidden);
  return (
    <div className={css.tasks} data-roadmap-tasks={String(tasks.length)}>
      {hidden > 0 && (
        <button
          type="button"
          className={css.earlier}
          data-roadmap-earlier={String(hidden)}
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
        >
          <Chevron up={!all} />
          {all ? ROADMAP_WORDS.fewer : ROADMAP_WORDS.earlier(hidden)}
        </button>
      )}
      <ul className={css.taskList}>
        {shown.map((task) => <TaskRow key={task.key} task={task} />)}
        {rest.map((task) => <TaskRow key={task.key} task={task} />)}
      </ul>
    </div>
  );
}

/** The mark a block wears on the line. A block with no written date and nothing running wears the dashed ring. */
function Mark({ block }: { block: RoadmapBlock }): JSX.Element {
  if (block.state === 'wait') return <i className={cx(css.mark, css.mark_wait)} data-roadmap-mark="wait" />;
  if (block.state === 'work') return <i className={cx(css.mark, css.mark_work)} data-roadmap-mark="work" />;
  if (block.state === 'done') return <span className={cx(css.mark, css.mark_done)} data-roadmap-mark="done"><TickMark /></span>;
  if (block.dueAtMs === null) {
    return (
      <span className={cx(css.mark, css.mark_nodate)} data-roadmap-mark="nodate">
        <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true">
          <circle cx="5.5" cy="5.5" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.25" strokeDasharray="2 1.7" />
        </svg>
      </span>
    );
  }
  return <i className={cx(css.mark, css.mark_next)} data-roadmap-mark="next" />;
}

function Block({ block, open, at, onPress }: {
  block: RoadmapBlock; open: boolean; at: number; onPress: (block: RoadmapBlock) => void;
}): JSX.Element {
  const clock = blockClock(block);
  /* A block that waits on him and names something opens it; every other block opens in place. */
  const door = block.door !== null;
  return (
    <div
      className={cx(css.block, css[`block_${block.state}`], open && css.blockOpen)}
      data-roadmap-block={block.state}
      data-roadmap-kind={block.kind}
      data-roadmap-key={block.key}
      data-roadmap-open={open ? '' : undefined}
      data-lane-chat-ask={block.ask ?? undefined}
      data-lane-chat-waiting={block.held ?? undefined}
    >
      {open && <i className={css.fill} aria-hidden="true" />}
      <button
        type="button"
        className={css.blockHead}
        data-roadmap-press={door ? 'door' : 'fold'}
        aria-expanded={door ? undefined : open}
        aria-label={blockName(block, at)}
        onClick={() => onPress(block)}
      >
        <span className={css.when} data-roadmap-when="" data-lane-chat-ask-due={block.kind === 'ask' && clock !== null ? '' : undefined}>
          {clock !== null && <small className={css.whenBy}>{ROADMAP_WORDS.by}</small>}
          {clock}
        </span>
        <span className={css.markBox} aria-hidden="true"><Mark block={block} /></span>
        <span className={css.words}>
          <span className={cx(css.state, css[`state_${block.state}`])} data-roadmap-state="">{roadmapStateWord(block.state)}</span>
          <span className={css.title} data-roadmap-title="">{block.title}</span>
          {block.line !== null && <span className={css.line} data-roadmap-line="">{block.line}</span>}
        </span>
      </button>
      {open && (
        <div className={css.inside} data-roadmap-inside="">
          {block.tasks !== null
            ? <Tasks tasks={block.tasks} />
            : <p className={css.promise} data-roadmap-promise="">{blockWhen(block, at)}</p>}
        </div>
      )}
    </div>
  );
}

export interface RoadmapSideProps {
  /** The chat's model, or null while the chat loads. */
  model: LaneChatModel | null;
  /** His open asks to this lane from the record of asks; undefined in the public edition, which keeps no record. */
  asks?: NextAsks;
  /** Live helpers of the lane: above 0 the lane reads working, as the top card read it. */
  helpersLive?: number;
  /** The lane on screen: another lane starts at rest, its working block open. */
  scope: string;
  /** A lane's name as the estate draws it, for a wait on another lane and a message another lane sent. */
  name: RoadmapLaneName;
  /** The stage holds a piece over the side: it is kept as it stands, hidden and inert, and comes back as he left it. */
  away?: boolean;
  /** A press on a block that waits on him and names something to open. */
  onOpen: (door: RoadmapDoor) => void;
}

function RoadmapSide({ model, asks, helpersLive = 0, scope, name, away = false, onOpen }: RoadmapSideProps): JSX.Element {
  /* The clock the day words are read against: at every draw, and once a minute so "Today" rolls over by itself. No
   * block opens, folds or moves by it. */
  const [at, setAt] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setAt(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const roadmap = useMemo(() => roadmapOf(model, asks, helpersLive, at, name), [model, asks, helpersLive, at, name]);

  /* WHICH BLOCK IS OPEN, by his own presses alone (ruling a), kept per lane. */
  const [held, setHeld] = useState<{ scope: string; open: RoadmapOpen }>({ scope, open: ROADMAP_AT_REST });
  const open = held.scope === scope ? held.open : ROADMAP_AT_REST;
  const openKey = openKeyOf(roadmap, open);
  const onPress = useCallback((block: RoadmapBlock) => {
    if (block.door !== null) {
      onOpen(block.door);
      return;
    }
    setHeld((was) => ({ scope, open: pressBlock(roadmap, was.scope === scope ? was.open : ROADMAP_AT_REST, block.key) }));
  }, [onOpen, roadmap, scope]);

  const front = useWindowFront();

  /* MORE WAITS BELOW: the foot says so while the list runs past its box. */
  const scrollRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setMore(el.scrollHeight - el.clientHeight - el.scrollTop > 1);
  }, []);
  useLayoutEffect(() => { measure(); });
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver !== 'function') return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [measure]);

  /* Under a piece on the stage nothing of the side takes a key or a press. Set on the node itself: React 18 has no word
   * for the attribute. */
  const sideRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const side = sideRef.current;
    if (!side || !away) return undefined;
    side.setAttribute('inert', '');
    return () => { side.removeAttribute('inert'); };
  }, [away]);

  let day: string | null = null;
  return (
    <aside
      ref={sideRef}
      className={css.side}
      data-roadmap-side=""
      /* The lane's state, as the top card named it, so every reader of that state reads the side. */
      data-lane-chat-now={roadmap.now ?? undefined}
      data-roadmap-still={front ? undefined : ''}
      aria-label={ROADMAP_WORDS.side}
      aria-hidden={away ? true : undefined}
    >
      <header className={css.head}>
        <span className={css.headWord}>{ROADMAP_WORDS.head}</span>
        {/* A space between the two, so the header reads right as plain text; the header's row draws none. */}
        {' '}
        <span className={css.headZone} data-roadmap-zone="">{ROADMAP_WORDS.zone}</span>
      </header>
      <div className={css.list}>
        <div className={css.scroll} ref={scrollRef} onScroll={measure} data-roadmap-scroll="">
          {roadmap.blocks.map((block) => {
            const label = blockDay(block, at);
            const first = label !== day;
            day = label;
            return (
              <div key={block.key} className={css.group}>
                {first && <div className={css.day} data-roadmap-day="">{label}</div>}
                <Block block={block} open={block.key === openKey} at={at} onPress={onPress} />
              </div>
            );
          })}
          {roadmap.noTasks && <p className={css.note} data-roadmap-note="tasks">{ROADMAP_WORDS.noTasks}</p>}
          {roadmap.asksNote !== null && (
            <p
              className={css.note}
              data-roadmap-note="asks"
              data-lane-chat-next={roadmap.asksNote.kind === 'partial' && roadmap.blocks.some((block) => block.kind === 'ask') ? undefined : roadmap.asksNote.kind}
              data-lane-chat-asks-partial={roadmap.asksNote.kind === 'partial' ? roadmap.asksNote.side : undefined}
            >
              {asksNoteWords(roadmap.asksNote)}
            </p>
          )}
          <i className={css.tail} aria-hidden="true" />
        </div>
        {more && (
          <div className={css.more} data-roadmap-more="">
            <Chevron up={false} />
            {ROADMAP_WORDS.later}
          </div>
        )}
      </div>
    </aside>
  );
}

export default memo(RoadmapSide);
