

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  nowCard, type ChatEvent, type ChatLaneNote, type ChatPlanItem, type ChatStep, type ChatTurn, type ChatWaiting,
  type LaneChatModel, type NowCard as NowCardFacts,
} from '../../lib/laneChat';
import { dayTime, runWords, waitWords, workedWords } from './chatTime';
import { NEXT_ASK_WORDS, nextAskWord, type NextAsk, type NextAsks } from '../../lib/nextAsks';
import { queueMoment } from '../../lib/requestsQueue';
import { WaitMark } from '../projectChat/WaitMark';
import css from './LaneChat.module.css';

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}

/** Every word the Now card and the turn chips draw, written once. */
export const NOW_WORDS = {
  now: 'Now',
  working: 'Working',
  waitingOn: (lane: string) => `Waiting on ${lane}`,
  waitingFor: 'Waiting for',
  needsYou: 'Needs you',
  waitingForYou: 'Waiting for you',
  done: 'Done',
  idle: 'Idle',
  took: (ms: number) => `Took ${workedWords(ms)}`,
  answer: 'Answer',
  next: 'Next',
  nothingWaiting: 'Nothing waiting',
  you: 'You',
  /** "2 from you, 1 from System": his first, then each lane in the order it first waits. */
  counts: (waiting: readonly ChatWaiting[], name: (lane: string) => string): string => {
    const order: string[] = [];
    const count = new Map<string, number>();
    for (const w of waiting) {
      if (!count.has(w.who)) order.push(w.who);
      count.set(w.who, (count.get(w.who) ?? 0) + 1);
    }
    order.sort((a, b) => (a === 'you' ? -1 : b === 'you' ? 1 : 0));
    return order.map((who) => `${count.get(who)} from ${who === 'you' ? 'you' : name(who)}`).join(', ');
  },
  /** The first message's cause as a sentence: "The first goes in when this step ends". */
  firstCause: (cause: string, many: boolean) => `${many ? 'The first' : 'It'} ${cause.charAt(0).toLowerCase()}${cause.slice(1)}`,
  after: (lane: string) => `After ${lane}`,
  worked: (ms: number) => (ms < 60_000 ? 'Worked under a minute' : `Worked ${workedWords(ms)}`),
  steps: (n: number) => plural(n, 'step', 'steps'),
  laneMessages: (n: number) => plural(n, 'lane message', 'lane messages'),
  events: (n: number) => plural(n, 'event', 'events'),
  fromLane: (lane: string, at: number | null, title: string) => (at === null ? `From ${lane}: ${title}` : `From ${lane}, ${dayTime(at)}: ${title}`),
  event: (at: number | null, summary: string) => (at === null ? `Event: ${summary}` : `Event, ${dayTime(at)}: ${summary}`),
  showTraffic: 'Show what happened in this turn',
  showWaiting: 'Show what is waiting',
} as const;

/** A lane's name as the estate draws it, given by the chat; its own word with a capital when the estate has none. */
export type LaneName = (lane: string) => string;

export function plainLaneName(lane: string): string {
  return lane === '' ? lane : `${lane.charAt(0).toUpperCase()}${lane.slice(1)}`;
}

/* ------------------------------------------------------------------------------------------------
 * MARKS
 * --------------------------------------------------------------------------------------------- */

export function TickIcon(): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 6.3l2.3 2.3 4.7-5" />
    </svg>
  );
}

function OpenIcon({ open }: { open: boolean }): JSX.Element {
  return (
    <span className={cx(css.chev, open && css.chevOpen)} aria-hidden="true">
      <svg width="9" height="10" viewBox="0 0 9 10" fill="none" stroke="currentColor" strokeWidth="1.5"
        strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 1.5l3.5 3.5L3 8.5" />
      </svg>
    </span>
  );
}

function ClockIcon(): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="6" cy="6" r="4.8" />
      <path d="M6 3.4V6l1.8 1.2" />
    </svg>
  );
}

function StepsIcon(): JSX.Element {
  return (
    <svg width="12" height="11" viewBox="0 0 12 11" fill="none" stroke="currentColor" strokeWidth="1.3"
      strokeLinecap="round" aria-hidden="true">
      <path d="M4 2h7M4 5.5h7M4 9h7M1 2h.6M1 5.5h.6M1 9h.6" />
    </svg>
  );
}

function LanesIcon(): JSX.Element {
  return (
    <svg width="13" height="11" viewBox="0 0 13 11" fill="none" stroke="currentColor" strokeWidth="1.3"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1.5 3.2h9.5M8.6 1l2.4 2.2-2.4 2.2M11.5 7.8H2M4.4 5.6L2 7.8 4.4 10" />
    </svg>
  );
}

function EventIcon(): JSX.Element {
  return (
    <svg width="13" height="11" viewBox="0 0 13 11" fill="none" stroke="currentColor" strokeWidth="1.3"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 6h2.4l1.6-4.5 2.4 8 1.7-5 .9 1.5H12" />
    </svg>
  );
}

function DownIcon(): JSX.Element {
  return (
    <svg width="10" height="12" viewBox="0 0 10 12" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 1.5v9M1.5 7l3.5 3.5L8.5 7" />
    </svg>
  );
}

/** The wall clock, read once a second while the card is on screen. */
function useNow(live: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [live]);
  return now;
}

/* ------------------------------------------------------------------------------------------------
 * A TURN'S TRAFFIC: its steps, the other lanes' messages and the events, behind one chip group
 * --------------------------------------------------------------------------------------------- */

/** One line of a turn's traffic, opened in time order. */
export interface TrafficLine {
  key: string;
  kind: 'step' | 'lane' | 'event';
  words: string;
  at: number | null;
}

/** A turn's steps, as the chips count them. */
export function turnSteps(turn: ChatTurn): ChatStep[] {
  return turn.rows.flatMap((row) => (row.kind === 'steps' ? row.steps : []));
}

/** A turn's traffic in time order: a step as its plain line, a lane message as "From System, 12:30: <headline>", an
 *  event as "Event, 12:48: <summary>". A line with no time keeps its place among the steps. */
export function turnTraffic(turn: ChatTurn, name: LaneName): TrafficLine[] {
  const lines: TrafficLine[] = [
    ...turnSteps(turn).map((step): TrafficLine => ({ key: step.key, kind: 'step', words: step.words, at: step.at })),
    ...turn.lanes.map((note: ChatLaneNote): TrafficLine => ({
      key: `lane:${note.key}`, kind: 'lane', words: NOW_WORDS.fromLane(note.named ? note.from : name(note.from), note.at, note.title), at: note.at,
    })),
    ...turn.events.map((event: ChatEvent): TrafficLine => ({
      key: `event:${event.key}`, kind: 'event', words: NOW_WORDS.event(event.at, event.summary), at: event.at,
    })),
  ];
  return lines
    .map((line, i) => ({ line, i }))
    .sort((a, b) => (a.line.at !== null && b.line.at !== null && a.line.at !== b.line.at ? a.line.at - b.line.at : a.i - b.i))
    .map(({ line }) => line);
}

/**
 * THE CHIP GROUP: "◷ WORKED 7 MIN | ≡ 12 STEPS | ⇄ 2 LANE MESSAGES | ⌁ 4 EVENTS ›", a part at zero left out, and the
 * chevron opens the turn's traffic in place. Nothing at all when every part is zero.
 */
export function TrafficChips({ turn, worked, name, where }: {
  turn: ChatTurn; worked: number | null; name: LaneName; where: 'now' | 'turn';
}): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const steps = turnSteps(turn).length;
  const lanes = turn.lanes.length;
  const events = turn.events.length;
  const lines = useMemo(() => (open ? turnTraffic(turn, name) : []), [open, turn, name]);
  if (worked === null && steps === 0 && lanes === 0 && events === 0) return null;
  const parts: ReactNode[] = [];
  if (worked !== null) parts.push(<span key="w" className={css.chip} data-lane-chat-chip="worked"><ClockIcon />{NOW_WORDS.worked(worked)}</span>);
  if (steps > 0) parts.push(<span key="s" className={css.chip} data-lane-chat-chip="steps"><StepsIcon />{NOW_WORDS.steps(steps)}</span>);
  if (lanes > 0) parts.push(<span key="l" className={css.chip} data-lane-chat-chip="lanes"><LanesIcon />{NOW_WORDS.laneMessages(lanes)}</span>);
  if (events > 0) parts.push(<span key="e" className={css.chip} data-lane-chat-chip="events"><EventIcon />{NOW_WORDS.events(events)}</span>);
  return (
    <div className={cx(css.chipsWrap, where === 'now' && css.chipsNow)}>
      <button
        type="button"
        className={cx(css.label, css.chips)}
        data-lane-chat-chips={where}
        aria-expanded={open}
        aria-label={NOW_WORDS.showTraffic}
        onClick={() => setOpen((v) => !v)}
      >
        {parts}
        <OpenIcon open={open} />
      </button>
      {open && (
        <ol className={css.traffic} data-lane-chat-traffic={String(lines.length)}>
          {lines.map((line) => (
            <li key={line.key} className={cx(css.trafficLine, line.kind !== 'step' && css.trafficNote)} data-lane-chat-traffic-line={line.kind}>
              {line.words}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * THE STEP TRACK AND THE NEXT ROW
 * --------------------------------------------------------------------------------------------- */

function Track({ plan, card, name }: { plan: readonly ChatPlanItem[]; card: NowCardFacts; name: LaneName }): JSX.Element {
  return (
    <ol className={css.track} style={{ gridTemplateColumns: `repeat(${plan.length}, minmax(0, 1fr))` }} data-lane-chat-track={String(plan.length)}>
      {plan.map((item) => {
        const done = card.state === 'done' || item.state === 'done';
        const live = !done && item.state === 'live';
        const held = live && card.state === 'waiting';
        const asked = live && card.state === 'needs';
        const segment = done ? 'done' : held ? 'held' : asked ? 'ask' : live ? 'live' : 'later';
        return (
          <li
            key={item.key}
            className={cx(css.segment, css[`segment_${segment}`])}
            data-lane-chat-segment={segment}
          >
            <i className={css.segmentBar} aria-hidden="true" />
            <span className={css.segmentName}>
              {done && <TickIcon />}
              <span className={css.segmentWords}>{item.words}</span>
              {held && card.lane !== null && <span className={cx(css.label, css.segmentTag)}>{NOW_WORDS.after(name(card.lane))}</span>}
              {asked && <span className={cx(css.label, css.segmentTag, css.segmentTagAsk)}>{NOW_WORDS.needsYou}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** How many of his asks the Next row lists before "Show all". */
export const NEXT_ASKS_SHOWN = 3;

/** "Due Today 17:00 (SAST)": an ask's promised time in his own zone, or null when the record carries none. */
export function nextAskDue(ask: Pick<NextAsk, 'dueAtMs'>, now: number): string | null {
  return ask.dueAtMs === null ? null : `Due ${queueMoment(ask.dueAtMs, now)}`;
}



function AskList({ asks, now }: { asks: readonly NextAsk[]; now: number }): JSX.Element | null {
  const [all, setAll] = useState(false);
  if (asks.length === 0) return null;
  const shown = all ? asks : asks.slice(0, NEXT_ASKS_SHOWN);
  return (
    <ol className={css.nextList} data-lane-chat-asks={String(asks.length)}>
      {shown.map((ask) => {
        const due = nextAskDue(ask, now);
        return (
          <li key={ask.key} className={css.nextItem} data-lane-chat-ask={ask.state}>
            <span className={css.nextItemWho}>{nextAskWord(ask.state)}</span>
            <span className={css.nextItemWords}>{ask.title}</span>
            {due !== null && <span className={cx(css.label, css.nextItemAt)} data-lane-chat-ask-due="">{due}</span>}
          </li>
        );
      })}
      {asks.length > NEXT_ASKS_SHOWN && (
        <li className={css.nextItem}>
          <button type="button" className={css.nextKey} data-lane-chat-asks-all="" aria-expanded={all} onClick={() => setAll((v) => !v)}>
            <span className={css.nextWhy}>{all ? NEXT_ASK_WORDS.fewer : NEXT_ASK_WORDS.all(asks.length)}</span>
            <OpenIcon open={all} />
          </button>
        </li>
      )}
    </ol>
  );
}

/**
 * THE NEXT ROW: his unsent messages and the other lanes' (one key that opens them), then his open asks to this lane.
 * "Nothing waiting" only when there are none of either and the record of asks was read; a record that could not be read
 * says so (`asks` undefined is the public edition, which keeps no record and draws Next as it always did).
 */
function NextRow({ waiting, name, asks, now }: {
  waiting: readonly ChatWaiting[]; name: LaneName; asks?: NextAsks; now: number;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const askList = asks?.kind === 'read' ? asks.asks : [];
  const askLine = asks === undefined || asks.kind === 'read' ? null : asks.kind;
  /* A box lane whose one record of two could not be read: what was read shows, and one short line says the rest. */
  const partial = asks?.kind === 'read' && asks.partial !== undefined ? asks.partial : null;
  return (
    <div className={css.next}>
      <div className={css.nextLine}>
        <span className={cx(css.label, css.nextLabel)}>{NOW_WORDS.next}</span>
        {waiting.length === 0 && askList.length === 0 && askLine === null && partial === null && (
          <span className={css.nextNone} data-lane-chat-next="none">{NOW_WORDS.nothingWaiting}</span>
        )}
        {waiting.length === 0 && askList.length === 0 && partial !== null && (
          <span className={css.nextNone} data-lane-chat-next="partial">{NEXT_ASK_WORDS.partial[partial]}</span>
        )}
        {waiting.length === 0 && askList.length > 0 && (
          <span className={css.nextWho} data-lane-chat-next="asks">{NEXT_ASK_WORDS.asks(askList.length)}</span>
        )}
        {waiting.length === 0 && askList.length === 0 && askLine !== null && (
          <span className={css.nextNone} data-lane-chat-next={askLine}>{NEXT_ASK_WORDS[askLine]}</span>
        )}
        {waiting.length > 0 && (
          <button
            type="button"
            className={css.nextKey}
            data-lane-chat-next={String(waiting.length)}
            aria-expanded={open}
            aria-label={`${NOW_WORDS.showWaiting}: ${NOW_WORDS.counts(waiting, name)}`}
            onClick={() => setOpen((v) => !v)}
          >
            <span className={css.nextWho}>{NOW_WORDS.counts(waiting, name)}</span>
            <span className={css.nextWhy}>{NOW_WORDS.firstCause(waiting[0].cause, waiting.length > 1)}</span>
            <OpenIcon open={open} />
          </button>
        )}
      </div>
      {open && waiting.length > 0 && (
        <ol className={css.nextList} data-lane-chat-next-list={String(waiting.length)}>
          {waiting.map((w) => (
            <li key={w.key} className={css.nextItem} data-lane-chat-waiting={w.who === 'you' ? 'you' : 'lane'}>
              <span className={css.nextItemWho}>{w.who === 'you' ? NOW_WORDS.you : name(w.who)}</span>
              <span className={css.nextItemWords}>{w.text}</span>
              {w.at !== null && <span className={cx(css.label, css.nextItemAt)}>{dayTime(w.at)}</span>}
              <span className={css.nextItemWhy}>{w.cause}</span>
            </li>
          ))}
        </ol>
      )}
      {waiting.length > 0 && askLine === 'unknown' && (
        <ol className={css.nextList}>
          <li className={css.nextItem} data-lane-chat-next-asks={askLine}>
            <span className={css.nextItemWords}>{NEXT_ASK_WORDS.unknown}</span>
          </li>
        </ol>
      )}
      <AskList asks={askList} now={now} />
      {partial !== null && (waiting.length > 0 || askList.length > 0) && (
        <ol className={css.nextList}>
          <li className={css.nextItem} data-lane-chat-asks-partial={partial}>
            <span className={css.nextItemWords}>{NEXT_ASK_WORDS.partial[partial]}</span>
          </li>
        </ol>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * THE CARD
 * --------------------------------------------------------------------------------------------- */

export interface NowCardProps {
  model: LaneChatModel;
  /** Live helpers of the lane (sub-agents, Codex rounds, labelled jobs): above 0 the card is never idle or done. */
  helpersLive?: number;
  name: LaneName;
  /** The terminal holds the lane on something the chat does not draw: the first waiting message waits for it. */
  held?: boolean;
  /** Takes him to the open question in the thread and puts the keyboard on it. */
  onAnswer?: () => void;
  /** His open asks to this lane from the record of asks (lib/nextAsks); undefined in the public edition. */
  asks?: NextAsks;
}

export default function NowCard({ model, helpersLive = 0, name, held = false, onAnswer, asks }: NowCardProps): JSX.Element {
  const card = nowCard(model, helpersLive);
  const ticking = card.state === 'working' || card.state === 'waiting' || card.state === 'needs';
  const now = useNow(ticking && card.since !== null);
  const turn = model.turns.length > 0 ? model.turns[model.turns.length - 1] : null;
  const waiting = held && model.waiting.length > 0
    ? [{ ...model.waiting[0], cause: 'Waits for the terminal' }, ...model.waiting.slice(1)]
    : model.waiting;
  const rest = card.state === 'done' || card.state === 'idle';
  const openAsks = asks?.kind === 'read' ? asks.asks.length : 0;
  const lane = card.lane === null ? '' : name(card.lane);

  let eyebrow: ReactNode;
  let clock: ReactNode = null;
  if (card.state === 'working') {
    eyebrow = <><i className={css.nowDot} aria-hidden="true" /><span className={cx(css.label, css.nowWord)}>{NOW_WORDS.now}</span></>;
    if (card.since !== null) {
      clock = (
        <span className={css.nowClock} data-lane-chat-now-clock="run">
          <span className={cx(css.label, css.nowClockWord)}>{NOW_WORDS.working}</span>
          <span className={css.nowClockTime} data-lane-chat-clock="">{runWords(now - card.since)}</span>
        </span>
      );
    }
  } else if (card.state === 'waiting') {
    eyebrow = <><span className={css.nowGlass}><WaitMark /></span><span className={cx(css.label, css.nowWord, css.nowWordCalm)}>{NOW_WORDS.waitingOn(lane)}</span></>;
    if (card.since !== null) {
      clock = (
        <span className={cx(css.nowClock, css.nowClockCalm)} data-lane-chat-now-clock="minutes">
          <span className={cx(css.label, css.nowClockWord)}>{NOW_WORDS.waitingFor}</span>
          <span className={css.nowClockTime}>{waitWords(now - card.since)}</span>
        </span>
      );
    }
  } else if (card.state === 'needs') {
    eyebrow = <><i className={cx(css.nowDot, css.nowDotAsk)} aria-hidden="true" /><span className={cx(css.label, css.nowWord, css.nowWordAsk)}>{NOW_WORDS.needsYou}</span></>;
    if (card.since !== null) {
      clock = (
        <span className={cx(css.nowClock, css.nowClockAsk)} data-lane-chat-now-clock="minutes">
          <span className={cx(css.label, css.nowClockWord)}>{NOW_WORDS.waitingForYou}</span>
          <span className={css.nowClockTime}>{waitWords(now - card.since)}</span>
        </span>
      );
    }
  } else {
    eyebrow = (
      <>
        {card.state === 'done' && <span className={css.nowTick}><TickIcon /></span>}
        <span className={cx(css.label, css.nowWord, css.nowWordCalm)}>{card.state === 'done' ? NOW_WORDS.done : NOW_WORDS.idle}</span>
        <span className={css.nowGoalSmall} data-lane-chat-now-goal="">{card.goal}</span>
      </>
    );
    if (card.finished !== null) {
      clock = (
        <span className={cx(css.label, css.nowTook)} data-lane-chat-now-took="">
          {dayTime(card.finished.at)}
          <span className={css.markSep} aria-hidden="true">·</span>
          {card.finished.tookMs !== null ? NOW_WORDS.took(card.finished.tookMs) : null}
        </span>
      );
    }
  }

  const finishedResult = card.state === 'done' && card.finished !== null && card.finished.result !== '' ? card.finished.result : null;
  return (
    <section
      className={cx(css.now, rest && css.nowRest)}
      data-lane-chat-now={card.state}
      aria-label={card.state === 'done' ? `${NOW_WORDS.done}: ${card.goal}` : card.goal}
    >
      <div className={css.nowTop}>
        {eyebrow}
        {clock}
      </div>
      {!rest && <h2 className={css.nowGoal} data-lane-chat-now-goal="">{card.goal}</h2>}
      {finishedResult !== null && <p className={css.nowResult} data-lane-chat-now-result="">{finishedResult}</p>}
      {card.state !== 'done' && card.said !== null && (
        <p className={cx(css.nowSay, card.state === 'needs' && css.nowSayAsk)} data-lane-chat-now-said="">
          {card.said.at !== null && <span className={cx(css.label, css.nowSayAt)}>{dayTime(card.said.at)}</span>}
          <span className={css.nowSayWords}>{card.said.text}</span>
          {card.state === 'needs' && onAnswer && (
            <button type="button" className={css.nowAnswer} data-lane-chat-answer="" onClick={onAnswer}>
              {NOW_WORDS.answer}
              <DownIcon />
            </button>
          )}
        </p>
      )}
      {card.plan !== null && <Track plan={card.plan} card={card} name={name} />}
      {card.state !== 'done' && (!rest || waiting.length > 0 || openAsks > 0) && (
        <div className={css.nowFoot}>
          <NextRow waiting={waiting} name={name} asks={asks} now={now} />
          {!rest && turn !== null && <TrafficChips turn={turn} worked={null} name={name} where="now" />}
        </div>
      )}
    </section>
  );
}
