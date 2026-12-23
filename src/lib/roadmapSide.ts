


import { nowCard, type LaneChatModel, type NowState } from './laneChat';
import { NEXT_ASK_WORDS, type NextAskDoor, type NextAskState, type NextAsks, type NextAsksSide } from './nextAsks';
import { queueDay, queueMoment, sastClock } from './requestsQueue';

/** Every word the side draws, written once. */
export const ROADMAP_WORDS = {
  /** The side's spoken name. */
  side: 'The live roadmap',
  head: 'Roadmap',
  /** Every time on the side is in the Mac's own zone, said once at the head. */
  zone: 'Times in your Mac\'s time zone',
  wait: 'Waits on you',
  work: 'Working',
  next: 'Next',
  done: 'Done',
  noDate: 'No date yet',
  by: 'By',
  /** The block made of the lane's task list. */
  tasks: 'Tasks',
  /** That block for a lane that is working and keeps no task list: the one thing it is doing. */
  workingNow: 'Working now',
  noTasks: 'No tasks yet',
  nothingWaiting: 'Nothing waiting',
  question: 'A question for you in the chat',
  asked: (when: string) => `You asked ${when}`,
  earlier: (n: number) => `${n} earlier`,
  fewer: 'Show fewer',
  later: 'Later, scroll down',
  opensQuestion: 'Goes to the question in the chat',
  opensDoor: 'Opens on the stage',
  running: 'Running',
  waiting: 'Waiting',
  /** A wait on another lane, by the name the estate draws for it. */
  waitingOn: (lane: string) => `Waiting on ${lane}`,
  /** A message another lane sent that the lane has not taken in yet. */
  fromLane: (lane: string, text: string) => `From ${lane}: ${text}`,
  /** A message the lane holds until it can take it in, with why it waits. */
  held: (cause: string) => `Queued. ${cause}`,
  toCome: 'To come',
  ranFor: (minutes: string) => `running for ${minutes}`,
} as const;

/** The four words a block can carry (the spec, "The side"). */
export type RoadmapState = 'wait' | 'work' | 'next' | 'done';

/** The state word of a block. */
export function roadmapStateWord(state: RoadmapState): string {
  return ROADMAP_WORDS[state];
}

/** One task of the open block. A task the lane holds as a wait on another lane ("Waiting on <lane>: <what>") is in
 *  progress on its record but nothing runs, so it draws still. */
export interface RoadmapTask {
  key: string;
  words: string;
  state: 'done' | 'running' | 'waiting' | 'todo';
  /** Running: when it started, or null when the record holds no time. */
  since: number | null;
  /** Waiting: the lane it waits on, by the name the estate draws for it, and what for (may be empty). */
  wait?: { on: string; what: string };
  /** In progress by the record in a lane that is not working (its turn is done, or it waits): the task keeps its place
   *  and its state, and draws no moving circle and no clock, because nothing is running. */
  still?: true;
}

/** A lane's name as the estate draws it ("system" reads "Operations"), handed in by the chat. */
export type RoadmapLaneName = (lane: string) => string;

/** What a press on a block that waits on him opens. */
export type RoadmapDoor = NextAskDoor | { kind: 'question' };

export interface RoadmapBlock {
  key: string;
  /** What the block is made of: the lane's task list, one request of his, the question the lane asked in the chat, or
   *  a message the lane holds until it can take it in (his own, or another lane's), as the top card's Next listed it. */
  kind: 'tasks' | 'ask' | 'question' | 'held';
  /** A held message: whose it is. */
  held?: 'you' | 'lane';
  state: RoadmapState;
  title: string;
  /** The one plain line under the title, or null. */
  line: string | null;
  /** The time promised, as the record holds it, or null: "No date yet". */
  dueAtMs: number | null;
  /** The tasks of the block, in the order they are listed: finished, running, waiting, to come. Null for a request. */
  tasks: RoadmapTask[] | null;
  /** A request's own state, as the record of asks words it; null for the other kinds. */
  ask: NextAskState | null;
  /** What a press opens when the block waits on him and names something; null opens the block in place. */
  door: RoadmapDoor | null;
}

/** What the side says of his requests when it has no block to show for them, or beside the ones it shows. */
export type RoadmapAsksNote =
  | { kind: 'none' }
  | { kind: 'reading' }
  | { kind: 'unknown' }
  | { kind: 'partial'; side: NextAsksSide };

export interface Roadmap {
  /** The lane's state, as the top card named it (lib/laneChat `nowCard`), or null while the chat loads. */
  now: NowState | null;
  /** Every block, in the order the side draws them: what waits on him, the task list, then what is to come by date,
   *  what has no date last. */
  blocks: RoadmapBlock[];
  /** The block that is open by default and comes back when he folds another: the task list's. Null with no task list. */
  home: string | null;
  /** The lane keeps no task list and is not working: the side says so in plain words. */
  noTasks: boolean;
  /** A line about his requests, or null when the blocks say it all. */
  asksNote: RoadmapAsksNote | null;
}

const WAIT_TASK = /^Waiting on ([^:]+):\s*(.*)$/i;

/** How many finished tasks stand above the running one before the line that opens the rest (the lane's ruling b). */
export const DONE_SHOWN = 3;

/** "4 done, 1 running, 2 to come": the task list's own line, a part at zero left out. */
export function tasksLine(tasks: readonly RoadmapTask[]): string | null {
  const count = (state: RoadmapTask['state']) => tasks.filter((task) => task.state === state).length;
  const parts = [
    [count('done'), 'done'], [count('running'), 'running'], [count('waiting'), 'waiting'], [count('todo'), 'to come'],
  ].filter(([n]) => (n as number) > 0).map(([n, word]) => `${n} ${word}`);
  return parts.length === 0 ? null : parts.join(', ');
}

/** The task list's block, or null for a lane with no task list that is not working. */
function tasksBlock(model: LaneChatModel, now: NowState, since: number | null, name: RoadmapLaneName): RoadmapBlock | null {
  const working = now === 'working';
  if (model.tasks.length === 0) {
    if (!working) return null;
    /* A lane that is working and keeps no list: the one thing it is doing, with the turn's own clock, as the top
     * card's line read it. */
    return {
      key: 'tasks', kind: 'tasks', state: 'work', title: ROADMAP_WORDS.workingNow, line: null, dueAtMs: null,
      tasks: [{ key: 'now', words: model.activity, state: 'running', since }], ask: null, door: null,
    };
  }
  /* A wait on another lane reads by the name the estate draws for that lane, never by its address, whatever its state. */
  const said = (words: string): { words: string; wait?: { on: string; what: string } } => {
    const m = WAIT_TASK.exec(words);
    if (m === null) return { words };
    const wait = { on: name(m[1].trim()), what: m[2].trim() };
    const on = ROADMAP_WORDS.waitingOn(wait.on);
    return { words: wait.what === '' ? on : `${on}: ${wait.what}`, wait };
  };
  const listed = model.tasks.map((task, order) => ({ task: { ...task, words: said(task.words).words }, raw: task.words, order }));
  /* Finished ones oldest first by the time the record holds; one with no time keeps its place in the list. */
  const done = listed.filter(({ task }) => task.state === 'done')
    .sort((a, b) => (a.task.at !== null && b.task.at !== null && a.task.at !== b.task.at ? a.task.at - b.task.at : a.order - b.order))
    .map(({ task }): RoadmapTask => ({ key: task.key, words: task.words, state: 'done', since: null }));
  const doing = listed.filter(({ task }) => task.state === 'doing');
  const running = doing.filter(({ raw }) => !WAIT_TASK.test(raw))
    /* The turn's own start stands in for a running task whose record holds no time: it is what the top card counted.
     * A lane that is not working runs nothing, whatever its list still marks in progress: such a task stands still,
     * with no circle and no clock, so the side is at rest once the turn is done. */
    .map(({ task }): RoadmapTask => (working
      ? { key: task.key, words: task.words, state: 'running', since: task.at ?? since }
      : { key: task.key, words: task.words, state: 'running', since: null, still: true }));
  const waiting = doing.filter(({ raw }) => WAIT_TASK.test(raw))
    .map(({ task, raw }): RoadmapTask => ({ key: task.key, words: task.words, state: 'waiting', since: null, wait: said(raw).wait }));
  const todo = listed.filter(({ task }) => task.state === 'open')
    .map(({ task }): RoadmapTask => ({ key: task.key, words: task.words, state: 'todo', since: null }));
  /* Working with no task marked in progress: what it is doing now is the running line, so the circle is never absent
   * from a lane that works. */
  if (working && running.length === 0) running.push({ key: 'now', words: model.activity, state: 'running', since });
  const tasks = [...done, ...running, ...waiting, ...todo];
  const state: RoadmapState = running.length > 0 ? 'work' : waiting.length > 0 || todo.length > 0 ? 'next' : 'done';
  /* The block's promised time is the latest its open tasks are promised by, only when their own records hold one. */
  const promised = model.tasks.filter((task) => task.state !== 'done' && task.by !== null).map((task) => task.by as number);
  return {
    key: 'tasks', kind: 'tasks', state, title: ROADMAP_WORDS.tasks, line: tasksLine(tasks),
    dueAtMs: promised.length === 0 ? null : Math.max(...promised), tasks, ask: null, door: null,
  };
}

/**
 * THE SIDE'S BLOCKS. `model` is the chat's model (null while it loads); `asks` is his open asks to the lane (undefined
 * in the public edition, which keeps no record); `helpersLive` keeps the lane working as it kept the top card; `at` is
 * the clock the words "Today" and "Tomorrow" are read against.
 *
 * ORDER (the spec and the designers' build note): what waits on him first (the lane's question in the chat, then his
 * requests that wait on him); then the task list's block, the one that is open by default; then the messages the lane
 * holds until it can take them in; then his other requests, the dated ones by their time and the undated ones last,
 * those in progress before those queued. `name` gives a lane's name as the estate draws it.
 */
export function roadmapOf(
  model: LaneChatModel | null, asks: NextAsks | undefined, helpersLive: number, at: number, name: RoadmapLaneName = (lane) => lane,
): Roadmap {
  const card = model === null ? null : nowCard(model, helpersLive);
  const blocks: RoadmapBlock[] = [];
  if (model !== null && model.ask !== null) {
    blocks.push({
      key: `question:${model.ask.key}`, kind: 'question', state: 'wait', title: model.ask.question, line: ROADMAP_WORDS.question,
      dueAtMs: null, tasks: null, ask: null, door: { kind: 'question' },
    });
  }
  const open = asks?.kind === 'read' ? asks.asks : [];
  const askBlock = (ask: (typeof open)[number]): RoadmapBlock => ({
    key: `ask:${ask.key}`, kind: 'ask', state: ask.state === 'you' ? 'wait' : ask.state === 'building' ? 'work' : 'next',
    title: ask.title, line: ROADMAP_WORDS.asked(queueMoment(ask.askedAtMs, at)), dueAtMs: ask.dueAtMs, tasks: null,
    ask: ask.state, door: ask.state === 'you' ? ask.door ?? null : null,
  });
  for (const ask of open) if (ask.state === 'you') blocks.push(askBlock(ask));
  const list = model === null || card === null ? null : tasksBlock(model, card.state, card.since, name);
  if (list !== null) blocks.push(list);
  

  for (const w of model?.waiting ?? []) {
    blocks.push({
      key: `held:${w.key}`, kind: 'held', state: 'next', title: w.who === 'you' ? w.text : ROADMAP_WORDS.fromLane(name(w.who), w.text),
      line: ROADMAP_WORDS.held(w.cause), dueAtMs: null, tasks: null, ask: null, door: null, held: w.who === 'you' ? 'you' : 'lane',
    });
  }
  const rest = open.filter((ask) => ask.state !== 'you').map((ask, order) => ({ ask, order }));
  const dated = rest.filter(({ ask }) => ask.dueAtMs !== null).sort((a, b) => (a.ask.dueAtMs as number) - (b.ask.dueAtMs as number) || a.order - b.order);
  const undated = rest.filter(({ ask }) => ask.dueAtMs === null)
    .sort((a, b) => Number(b.ask.state === 'building') - Number(a.ask.state === 'building') || a.order - b.order);
  for (const { ask } of [...dated, ...undated]) blocks.push(askBlock(ask));

  let asksNote: RoadmapAsksNote | null = null;
  if (asks !== undefined) {
    if (asks.kind === 'reading' || asks.kind === 'unknown') asksNote = { kind: asks.kind };
    else if (asks.partial !== undefined) asksNote = { kind: 'partial', side: asks.partial };
    else if (asks.asks.length === 0) asksNote = { kind: 'none' };
  }
  return {
    now: card === null ? null : card.state,
    blocks,
    home: list === null ? null : list.key,
    noTasks: model !== null && list === null,
    asksNote,
  };
}

/** The words of a line about his requests. */
export function asksNoteWords(note: RoadmapAsksNote): string {
  if (note.kind === 'none') return ROADMAP_WORDS.nothingWaiting;
  if (note.kind === 'partial') return NEXT_ASK_WORDS.partial[note.side];
  return NEXT_ASK_WORDS[note.kind];
}

/** The day a block hangs under on the line: "Today", "Tomorrow", "Wed 14 Oct", or "No date yet". */
export function blockDay(block: Pick<RoadmapBlock, 'dueAtMs'>, at: number): string {
  return block.dueAtMs === null ? ROADMAP_WORDS.noDate : queueDay(block.dueAtMs, at);
}

/** The clock left of the line, "17:00" in his zone (the head says the zone once), or null with no promised time. */
export function blockClock(block: Pick<RoadmapBlock, 'dueAtMs'>): string | null {
  return block.dueAtMs === null ? null : sastClock(block.dueAtMs);
}

/** When a block is promised, in whole words with the zone: "By Today 17:00 (SAST)", or "No date yet". */
export function blockWhen(block: Pick<RoadmapBlock, 'dueAtMs'>, at: number): string {
  return block.dueAtMs === null ? ROADMAP_WORDS.noDate : `${ROADMAP_WORDS.by} ${queueMoment(block.dueAtMs, at)}`;
}

/** A block's spoken name: its state, its title and when it is promised. */
export function blockName(block: RoadmapBlock, at: number): string {
  const opens = block.door === null ? '' : `. ${block.door.kind === 'question' ? ROADMAP_WORDS.opensQuestion : ROADMAP_WORDS.opensDoor}`;
  return `${roadmapStateWord(block.state)}: ${block.title}. ${blockWhen(block, at)}${opens}`;
}

/** A task's spoken name: its state and its words, and how long a running one has run when the record says. */
export function taskName(task: RoadmapTask, ran: string | null): string {
  if (task.state === 'done') return `${ROADMAP_WORDS.done}: ${task.words}`;
  if (task.state === 'waiting') return `${ROADMAP_WORDS.waiting}: ${task.words}`;
  if (task.state === 'todo') return `${ROADMAP_WORDS.toCome}: ${task.words}`;
  return ran === null ? `${ROADMAP_WORDS.running}: ${task.words}` : `${ROADMAP_WORDS.running}: ${task.words}, ${ROADMAP_WORDS.ranFor(ran)}`;
}

/**
 * WHICH BLOCK IS OPEN (the lane's ruling a: one block open at a time; the working block comes back the moment he folds
 * the other block, never by a clock). `other` is the block he opened himself, `homeFolded` says he folded the home
 * block. A block he opened that is no longer drawn counts as folded.
 */
export interface RoadmapOpen {
  other: string | null;
  homeFolded: boolean;
}

export const ROADMAP_AT_REST: RoadmapOpen = { other: null, homeFolded: false };

export function openKeyOf(roadmap: Pick<Roadmap, 'blocks' | 'home'>, open: RoadmapOpen): string | null {
  if (open.other !== null && open.other !== roadmap.home && roadmap.blocks.some((block) => block.key === open.other)) return open.other;
  return open.homeFolded ? null : roadmap.home;
}

/** His press on a block that opens in place: the open one folds (and the home block comes back when it was another),
 *  any other opens and folds the one that was open. */
export function pressBlock(roadmap: Pick<Roadmap, 'blocks' | 'home'>, open: RoadmapOpen, key: string): RoadmapOpen {
  const openNow = openKeyOf(roadmap, open);
  if (key === openNow) return key === roadmap.home ? { other: null, homeFolded: true } : ROADMAP_AT_REST;
  return key === roadmap.home ? ROADMAP_AT_REST : { other: key, homeFolded: open.homeFolded };
}
