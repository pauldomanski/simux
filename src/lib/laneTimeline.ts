

import {
  firstSubstance, nowCard, sayText, type ChatSay, type ChatTask, type LaneChatModel,
} from './laneChat';
import type { NextAsks } from './nextAsks';
import { queueDay, sastClock } from './requestsQueue';
import { roadmapOf, type RoadmapDoor } from './roadmapSide';

/** The band's states: reading the chat, at rest, at work, waiting on him, waiting on another lane, a run finished. */
export type TimelineState = 'loading' | 'idle' | 'working' | 'waits' | 'waiting' | 'done';

/** How a step is drawn on the track: done (2 pt in the done tone), the step now (clay, filling), the step now while the
 *  run waits on his answer (clay, its fill stopped), and a step to come (1 pt). */
export type TimelineMark = 'done' | 'now' | 'wait' | 'next';

/** One segment of the track: one step, with the words a hover names it by. */
export interface TimelineStep {
  key: string;
  words: string;
  mark: TimelineMark;
}

/** Everything the band draws, decided. */
export interface LaneTimeline {
  state: TimelineState;
  /** The line's first words: the step now (also while it waits on his answer), "Waiting on Lead", "Done", "Idle", or
   *  the reading line. */
  lead: string;
  /** What it is doing, in mono after the hairline separator: the live action, "Waiting on your answer", the wait's own
   *  words, his request, or the last thing done. Null draws no separator and no words. */
  action: string | null;
  /** The words at the right end: the minutes worked so far, "Worked 28 min", "since 10:02". */
  side: string | null;
  /** The right end is the live clock (clay), or a quiet word. */
  sideLive: boolean;
  /** One per step, in order. An idle or reading lane has none: its track is one plain hairline. */
  steps: TimelineStep[];
  /** The step now's own key, so the band starts its fill again when the step now changes. Null with none. */
  nowKey: string | null;
  /** When the step now began, ms since the epoch, so the fill can stand where the step has got to. Null with none. */
  nowSince: number | null;
}

/** Every word the band says, written once. No dash in any of them. */
export const TIMELINE_WORDS = {
  reading: 'Reading the chat',
  idle: 'Idle',
  done: 'Done',
  waitingOnAnswer: 'Waiting on your answer',
  /** The end dot's spoken name. */
  waitsOnYou: 'Something waits on you',
  waitingOn: (lane: string) => `Waiting on ${lane}`,
  nothingYet: 'Nothing done here yet',
  lastDone: (at: string, what: string) => `Last done at ${at}: ${what}`,
  since: (at: string) => `since ${at}`,
  worked: (words: string) => `Worked ${words}`,
  /** The band's name for a screen reader, with the state it reads in. */
  name: 'What this lane is busy with',
} as const;

/** How the band says a span of work: whole minutes, at least one ("1 min", "28 min"), then hours ("1 h 3 min"), as
 *  the Hairline way draws it. */
export function bandMinutes(ms: number): string {
  const min = Math.max(1, Math.floor(Math.max(0, ms) / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** A time of day on this Mac's own clock, as "10:02". */
function clock(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const WAIT_TASK = /^Waiting on ([^:]+):\s*(.*)$/i;

/** A lane's name as the estate draws it; its own word when the caller has no namer. */
export type TimelineLaneName = (lane: string) => string;

/** The task list in the roadmap's order (lib/roadmapSide `tasksBlock`): finished oldest first by the time the record
 *  holds, running, waiting on a lane, to come. */
function ordered(tasks: readonly ChatTask[]): { task: ChatTask; wait: boolean }[] {
  const listed = tasks.map((task, order) => ({ task, order }));
  const done = listed.filter(({ task }) => task.state === 'done')
    .sort((a, b) => (a.task.at !== null && b.task.at !== null && a.task.at !== b.task.at ? a.task.at - b.task.at : a.order - b.order));
  const doing = listed.filter(({ task }) => task.state === 'doing');
  const running = doing.filter(({ task }) => !WAIT_TASK.test(task.words));
  const waiting = doing.filter(({ task }) => WAIT_TASK.test(task.words));
  const todo = listed.filter(({ task }) => task.state === 'open');
  return [
    ...done.map(({ task }) => ({ task, wait: false })),
    ...running.map(({ task }) => ({ task, wait: false })),
    ...waiting.map(({ task }) => ({ task, wait: true })),
    ...todo.map(({ task }) => ({ task, wait: false })),
  ];
}

/** A task's words as the band names it: a wait on another lane by the lane's own name. */
function stepWords(task: ChatTask, name: TimelineLaneName): string {
  const m = WAIT_TASK.exec(task.words);
  if (m === null) return task.words;
  const what = m[2].trim();
  return what === '' ? TIMELINE_WORDS.waitingOn(name(m[1].trim())) : `${TIMELINE_WORDS.waitingOn(name(m[1].trim()))}: ${what}`;
}

/** The last thing the lane said in a turn that ended, and when it ended, for the idle line. Null with none. */
export function lastDoneOf(model: LaneChatModel): { at: number; words: string } | null {
  if (model.finished !== null) return { at: model.finished.at, words: model.finished.result };
  for (let i = model.turns.length - 1; i >= 0; i -= 1) {
    const turn = model.turns[i]!;
    if (turn.endedAt === null) continue;
    const says = turn.rows.filter((row): row is ChatSay => row.kind === 'say');
    const last = says[says.length - 1];
    const words = last === undefined ? '' : firstSubstance(sayText(last));
    if (words !== '') return { at: turn.endedAt, words };
  }
  return null;
}

 
function requestOf(model: LaneChatModel): string | null {
  for (let i = model.turns.length - 1; i >= 0; i -= 1) {
    const you = model.turns[i]!.you;
    if (you !== null) {
      const line = you.text.replace(/\s+/g, ' ').trim();
      return line === '' ? null : line;
    }
  }
  return null;
}

/**
 * THE BAND'S READING OF ONE LANE. `model` is the chat's model, null while it loads; `helpersLive` keeps the lane
 * working as it keeps the roadmap; `now` is the clock the minutes are counted to; `name` gives a lane's name as the
 * estate draws it.
 */
export function laneTimeline(
  model: LaneChatModel | null, helpersLive: number, now: number, name: TimelineLaneName = (lane) => lane,
): LaneTimeline {
  const none = { steps: [] as TimelineStep[], nowKey: null, nowSince: null };
  if (model === null) {
    return { state: 'loading', lead: TIMELINE_WORDS.reading, action: null, side: null, sideLive: false, ...none };
  }
  const card = nowCard(model, helpersLive);
  const list = ordered(model.tasks);
  const atWork = card.state === 'working' || card.state === 'needs' || card.state === 'waiting';

  /* THE STEPS. At work, the first running task is the step now; finished ones before it are done and the rest come
   * next. Working with no task running, what it is doing now is the running step, after the finished ones. A finished
   * run is every step done. */
  let steps: TimelineStep[] = [];
  let nowKey: string | null = null;
  let nowSince: number | null = null;
  let nowWords: string | null = null;
  if (card.state === 'done') {
    steps = list.map(({ task }) => ({ key: task.key, words: stepWords(task, name), mark: 'done' }));
  } else if (atWork) {
    const nowAt = list.findIndex(({ task, wait }) => task.state === 'doing' && !wait);
    const marked: TimelineStep[] = list.map(({ task }, i): TimelineStep => ({
      key: task.key, words: stepWords(task, name), mark: task.state === 'done' ? 'done' : i === nowAt ? 'now' : 'next',
    }));
    if (nowAt === -1) {
      const live: TimelineStep = { key: 'now', words: model.activity, mark: 'now' };
      const doneCount = marked.filter((s) => s.mark === 'done').length;
      marked.splice(doneCount, 0, live);
      nowSince = card.since;
    } else {
      nowSince = list[nowAt]!.task.at ?? card.since;
    }
    steps = marked;
    const step = steps.find((s) => s.mark === 'now')!;
    nowKey = step.key;
    nowWords = step.words;
    if (card.state === 'needs') step.mark = 'wait';
  }

  switch (card.state) {
    case 'needs':
      /* The step keeps its name; the words after it say what the run waits for, and the minutes stay, quiet. */
      return {
        state: 'waits', lead: nowWords !== null && nowWords !== '' ? nowWords : model.activity,
        action: TIMELINE_WORDS.waitingOnAnswer,
        side: model.since === null ? null : bandMinutes(now - model.since), sideLive: false, steps, nowKey, nowSince,
      };
    case 'waiting': {
      const wait = model.waitOn!;
      return {
        state: 'waiting', lead: TIMELINE_WORDS.waitingOn(name(wait.lane)), action: wait.what === '' ? null : wait.what,
        side: wait.since === null ? null : bandMinutes(now - wait.since), sideLive: false, steps, nowKey, nowSince,
      };
    }
    case 'working': {
      /* The step now names itself; what it is doing is the open turn's present words, said once: a running step that
       * is already those words has nothing after the separator. */
      const action = model.activity !== '' && model.activity !== nowWords ? model.activity : null;
      const lead = nowWords !== null && nowWords !== '' ? nowWords : model.activity;
      return {
        state: 'working', lead, action, side: card.since === null ? null : bandMinutes(now - card.since), sideLive: true,
        steps, nowKey, nowSince,
      };
    }
    case 'done': {
      const finished = card.finished!;
      return {
        state: 'done', lead: TIMELINE_WORDS.done, action: requestOf(model) ?? finished.result,
        side: finished.tookMs === null ? null : TIMELINE_WORDS.worked(bandMinutes(finished.tookMs)), sideLive: false,
        steps, nowKey: null, nowSince: null,
      };
    }
    default: {
      const last = lastDoneOf(model);
      return {
        state: 'idle', lead: TIMELINE_WORDS.idle,
        action: last === null ? TIMELINE_WORDS.nothingYet : TIMELINE_WORDS.lastDone(clock(last.at), last.words),
        side: last === null ? null : TIMELINE_WORDS.since(clock(last.at)), sideLive: false, ...none,
      };
    }
  }
}

/** His open asks to a lane, as the roadmap reads them (lib/nextAsks): only their keys and whether each waits on him. */
export interface TimelineAsks {
  kind: string;
  asks?: ReadonlyArray<{ key: string; state: string }>;
}

/**
 * EVERYTHING IN THIS LANE THAT WAITS ON HIM, as the keys the band's gold end dot is lit by (the design, "The hairline at
 * rest": "One quiet mark at its right end, his gold dot (6 pt), while anything in this lane waits on him. One dot, never
 * a count."): the lane's own question in the chat, a request the lane holds on its screen (the request card's), and his
 * asks to the lane that wait on him (the roadmap's own rule, lib/roadmapSide). The band pings the dot once for a key it
 * has not seen while the lane was on screen.
 */
export function waitsOnHim(model: LaneChatModel | null, asks: TimelineAsks | undefined, asking: boolean): string[] {
  const out: string[] = [];
  if (model?.ask != null) out.push(model.ask.key);
  if (asking) out.push('request');
  if (asks?.kind === 'read') for (const ask of asks.asks ?? []) if (ask.state === 'you') out.push(`ask:${ask.key}`);
  return out;
}




/** The groups of the day, in the order they are drawn, parted by space and never labelled. */
export type DayGroup = 'wait' | 'done' | 'now' | 'next' | 'later' | 'nodate';

/** One step of the run under the now row: done with its time, the step now with what it is doing, or one to come. */
export interface DayStep {
  key: string;
  words: string;
  mark: TimelineMark;
  /** A done step's time, "10:02", when the record holds one. */
  at: string | null;
  /** The step now's action ("Waiting on your answer" while the run waits on him), else null. */
  action: string | null;
}

/** One line of the day. */
export interface DayItem {
  key: string;
  group: DayGroup;
  /** The time column, in mono: "17:00" in his zone, "Tomorrow", "No date", "now", or empty. */
  when: string;
  title: string;
  /** The mark: his gold dot for what waits on him, a quiet tick for done, the ring for the run at work, a hollow ring
   *  for what is to come and for a run at rest. */
  mark: 'gold' | 'tick' | 'ring' | 'hollow';
  /** The now row's minutes, else null. */
  minutes: string | null;
  /** The now row's steps; empty for every other row. */
  steps: DayStep[];
  /** The note a press opens in place under the row, or null when the row has none. */
  note: string | null;
  /** What a press opens instead of a note: the lane's question in the chat, a note of his inbox or a file. */
  door: RoadmapDoor | null;
}

/** The words the longer view says, written once. No dash in any of them. */
export const DAY_WORDS = {
  /** The view's spoken name. */
  name: 'The lane\'s day',
  now: 'now',
  noDate: 'No date',
  /** The note under the lane's own question. */
  question: (who: string, at: string | null) => (at === null ? `${who} asks you this in the chat.` : `${who} asks you this at ${at}, in the chat.`),
  toQuestion: 'Go to the question',
  /** The band's spoken hint while it is a button. */
  opens: 'Press to open the lane\'s day',
  closes: 'Press to close the lane\'s day',
} as const;

const isToday = (at: number, now: number): boolean => queueDay(at, now) === 'Today';

/**
 * THE LANE'S DAY (laneDay), fed by the same readings the roadmap side reads (lib/roadmapSide `roadmapOf`: its blocks,
 * their days, waits and times) and the run the band draws (`laneTimeline`). In order: what waits on him (the lane's own
 * question first, then his asks that wait on him); done today; now (the run's name and minutes, its steps under it);
 * next today by its time; later by its day; no date. Nothing dated before today is drawn unless it waits on him.
 * `who` is the lane's name as the estate draws it.
 */
export function laneDay(
  model: LaneChatModel | null, asks: NextAsks | undefined, helpersLive: number, now: number,
  name: TimelineLaneName = (lane) => lane, who = 'The lane',
): DayItem[] {
  const out: DayItem[] = [];
  const roadmap = roadmapOf(model, asks, helpersLive, now, name);
  const timeline = laneTimeline(model, helpersLive, now, name);
  const item = (it: Omit<DayItem, 'minutes' | 'steps'> & Partial<Pick<DayItem, 'minutes' | 'steps'>>): DayItem => (
    { minutes: null, steps: [], ...it });

  /* WHAT WAITS ON HIM, whatever its date. */
  for (const block of roadmap.blocks) {
    if (block.state !== 'wait') continue;
    if (block.kind === 'question') {
      const at = model?.ask?.at ?? null;
      out.push(item({
        key: block.key, group: 'wait', when: at === null ? '' : sastClock(at), title: block.title, mark: 'gold',
        note: DAY_WORDS.question(who, at === null ? null : sastClock(at)), door: block.door,
      }));
    } else {
      out.push(item({
        key: block.key, group: 'wait', when: block.dueAtMs === null ? '' : blockWhenShort(block.dueAtMs, now), title: block.title,
        mark: 'gold', note: block.line, door: block.door,
      }));
    }
  }

  /* DONE TODAY: while the run is at work its finished steps stand under now; at rest, the tasks finished today. */
  const atWork = timeline.state === 'working' || timeline.state === 'waits' || timeline.state === 'waiting';
  const tasks = model?.tasks ?? [];
  if (!atWork) {
    for (const task of tasks) {
      if (task.state !== 'done' || (task.at !== null && !isToday(task.at, now))) continue;
      out.push(item({
        key: `done:${task.key}`, group: 'done', when: task.at === null ? '' : sastClock(task.at), title: stepWords(task, name),
        mark: 'tick', note: null, door: null,
      }));
    }
  }

  /* NOW: the run's name and its minutes, with its steps; at rest, the band's own words. */
  if (atWork) {
    const doneAt = new Map<string, string>(tasks.filter((t) => t.state === 'done' && t.at !== null)
      .map((t): [string, string] => [t.key, sastClock(t.at as number)]));
    const runName = model === null ? timeline.lead : (requestOf(model) ?? timeline.lead);
    out.push(item({
      key: 'now', group: 'now', when: DAY_WORDS.now, title: runName, mark: timeline.state === 'working' ? 'ring' : 'hollow',
      minutes: timeline.side, note: null, door: null,
      steps: timeline.steps.map((step): DayStep => ({
        key: step.key, words: step.words, mark: step.mark,
        at: step.mark === 'done' ? doneAt.get(step.key) ?? null : null,
        action: step.mark === 'wait' ? TIMELINE_WORDS.waitingOnAnswer
          : step.mark === 'now' ? nowAction(timeline.state === 'waiting' ? timeline.action : model?.activity ?? null, step.words) : null,
      })),
    }));
  } else {
    out.push(item({
      key: 'now', group: 'now', when: DAY_WORDS.now, title: timeline.lead, mark: timeline.state === 'done' ? 'tick' : 'hollow',
      minutes: timeline.side, note: null, door: null,
    }));
  }

  /* WHAT IS TO COME: today's by its time, then later by its day, then no date. A dated block before today is left out. */
  const next: DayItem[] = [];
  const later: DayItem[] = [];
  const nodate: DayItem[] = [];
  for (const block of roadmap.blocks) {
    if (block.state === 'wait' || block.kind === 'tasks' || block.kind === 'question') continue;
    const base = { key: block.key, title: block.title, mark: 'hollow' as const, note: block.line, door: null };
    if (block.dueAtMs === null) {
      if (block.kind === 'held') next.push(item({ ...base, group: 'next', when: '' }));
      else nodate.push(item({ ...base, group: 'nodate', when: DAY_WORDS.noDate }));
    } else if (isToday(block.dueAtMs, now)) {
      next.push(item({ ...base, group: 'next', when: sastClock(block.dueAtMs) }));
    } else if (block.dueAtMs > now) {
      later.push(item({ ...base, group: 'later', when: queueDay(block.dueAtMs, now) }));
    }
  }
  return [...out, ...next, ...later, ...nodate];
}

/** What the step now is doing, said once: nothing when it is the step's own words. */
function nowAction(action: string | null, words: string): string | null {
  return action === null || action === '' || action === words ? null : action;
}

/** A promised time in the time column: its clock today, else its day ("Tomorrow", "Thu 16 Oct"). */
function blockWhenShort(due: number, now: number): string {
  return isToday(due, now) ? sastClock(due) : queueDay(due, now);
}
