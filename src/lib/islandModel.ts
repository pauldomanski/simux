

import {
  answerDelivers, answerQuestion, rowAnswerHeadline, rowAnswerSubheadline, rowCategory, rowEvalForm, rowLeadSentence,
  rowOptions, rowQaQuestion, rowType, typeAsksHim, groupNotice,
  type AnswerGroup, type AnswerMarks, type AnswerRowRead, type AnswersFeed, type Delivery,
} from './answers';
import {
  BG_STUCK_WORD, BG_WAITING_NOW, BG_WAITING_ON, BG_WAITING_UNBOUND, type BgModel, type BgRow,
} from './backgroundTypes';
import { BG_KIND_SENTENCES, displaySentence } from './backgroundStates';
import { pillSentence, pillSpanWords } from '../components/composer/BackgroundPill';
import type { HubPillRead } from './hubPill';
import { laneJobWords, type LaneJobsPillRead } from './laneJobsPill';
import type { LaneWorkExtras } from './laneWork';
import { inlineSourceText } from './markdown';
import { laneInboxListed } from './laneInboxList';
import { seatForAddress, type LaneAddress } from './laneMap';
import { primaryAction, primaryDeliveryIndex } from './primaryAction';
import { ownedBy, queueRow, type QueueKind } from './requestsQueue';
import type { RequestView } from './requestsTypes';
import type { AnswerSnoozes } from './inboxSnooze';
import type { WaitingItem } from './inboxWaiting';
import type { DialogChoice } from './chrome';
import type { Project } from '../types/estate';
import { laneNamer, type LaneNamer } from './laneNames';
import { laneWaitShown, laneWaitWords } from './waitingOnLane';

/* ------------------------------------------------------------------------------------------------
 * THE WORDS, said once
 * --------------------------------------------------------------------------------------------- */

export const ISLAND_WORDS = {
  making: 'Being made now',
  helpersOnly: 'Helpers are working for this agent',
  decision: 'Pick one',
  question: 'A question for you',
  terminal: 'In the terminal',
  ready: 'Ready to open',
  open: 'Open it',
  tick: 'Put it away',
  quietTitle: 'All quiet',
  quiet: 'Nothing needs you here right now.',
  asked: 'What you asked for',
  go: 'Go',
} as const;

/** The words a decision card shows once he has answered: "You answered: Search field, to find a note". */
export function answeredWords(option: string): string {
  return `You answered: ${option}`;
}

/** At most this many asks under "What you asked for". */
export const ISLAND_ASKS_MAX = 6;

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'] as const;

/** "one question", "two questions", "12 questions". */
export function questionCount(n: number): string {
  const word = n >= 0 && n < NUMBER_WORDS.length ? NUMBER_WORDS[n] : String(n);
  return `${word} ${n === 1 ? 'question' : 'questions'}`;
}

/** The other lane card's sentence, "The Scribe needs you: one question". */
export function otherLaneWords(name: string, count: number): string {
  return `${name} needs you: ${questionCount(count)}`;
}

/* ------------------------------------------------------------------------------------------------
 * THE CARDS
 * --------------------------------------------------------------------------------------------- */

/** Full size for the one thing on top; small for everything under it. The other lane card is always small. */
export type IslandSize = 'full' | 'small';

/** One helper under the card it works for: a sub-agent, a workflow, a Codex round, a hub test or a job. */
export interface IslandHelper {
  key: string;
  /** The pill's own sentence (BackgroundPill's `pillSentence` reading). */
  words: string;
  /** The small tag on the right: its run time ("12 min"), a workflow's "2 of 4", or its state word. */
  tag: string;
  /** Working now, drawn live. */
  live: boolean;
  /** Stopped and needs him. */
  stuck: boolean;
  /** The bar pill's own accessible name, for the long jobs and the hub rows: the row's name and its hover tip. */
  label?: string;
}

/** One of his asks, as the quiet block lists it. */
export interface IslandAsk {
  key: string;
  title: string;
  /** The Queue's own State word ("Needs you", "Building", "Done"). */
  state: string;
  kind: QueueKind;
  /** Moving or waiting on him, drawn in the accent. */
  live: boolean;
}

interface CardBase {
  key: string;
  size: IslandSize;
}

/** Another lane has an open question for him. */
export interface OtherCard extends CardBase {
  kind: 'other';
  agentId: string;
  name: string;
  count: number;
  /** "one question". */
  what: string;
  /** The whole sentence, "The Scribe needs you: one question". */
  words: string;
}

/** The terminal itself is asking (the attention banner's reading), with the choices it drew. */
export interface TerminalCard extends CardBase {
  kind: 'terminal';
  ptyId: string;
  lane: string;
  eyebrow: string;
  title: string;
  choices: readonly DialogChoice[];
}

/** A note asking him: a decision with its options, or a question with a reply box. */
export interface QuestionCard extends CardBase {
  kind: 'decision' | 'question';
  group: AnswerGroup;
  row: AnswerRowRead;
  eyebrow: string;
  title: string;
  sub: string;
  /** The row's own headline, which the reply frames on (AnswersPane's `headline`). */
  headline: string;
  /** A decision's options, in the note's order; empty for a question. */
  options: readonly string[];
}

/** A note that handed him a page, a file or a folder. */
export interface ReadyCard extends CardBase {
  kind: 'ready';
  group: AnswerGroup;
  row: AnswerRowRead;
  eyebrow: string;
  title: string;
  /** The one press's words ("View brief"). */
  action: string;
}

/** What the agent is making now, with its helpers hanging under it. */
export interface MakingCard extends CardBase {
  kind: 'making';
  eyebrow: string;
  title: string;
  helpers: readonly IslandHelper[];
}

/** Nothing needs him and nothing is being made. */
export interface QuietCard extends CardBase {
  kind: 'quiet';
  title: string;
  words: string;
  heading: string;
  asks: readonly IslandAsk[];
}

export type IslandCard = OtherCard | TerminalCard | QuestionCard | ReadyCard | MakingCard | QuietCard;

export interface IslandModel {
  cards: readonly IslandCard[];
  /** A question is open on this lane: the island's edge is the accent. */
  asking: boolean;
  /** The card the number keys 1 to 4 press: the first question card that has options, else null. */
  keyed: string | null;
}

/** The terminal's own question, as the attention banner reads it. */
export interface IslandTerminalAsk {
  ptyId: string;
  /** `askSentence(marker)`. */
  sentence: string;
  /** The choices the scanner read, already filtered to the pressable ones. */
  choices: readonly DialogChoice[];
}

export interface IslandInputs {
  /** The open lane. */
  address: LaneAddress;
  agentId: string;
  answers: AnswersFeed;
  marks: AnswerMarks;
  snoozes: AnswerSnoozes;
  /** The snooze clock the inbox's own count reads (store `snoozeClock`). */
  snoozeClock: number;
  projects: readonly Project[];
  /** The model the dock published for this lane, or null. */
  work: BgModel | null;
  /** What the bar draws beside the model (the long jobs pill and the hub pills), as the dock published it, or null. */
  extras?: LaneWorkExtras | null;
  /** Every judged ask (the Queue's view); filtered to this lane here. */
  asks: readonly RequestView[];
  /** Every note waiting on him across the estate (`waitingNotes`), this lane's included. */
  waiting: readonly WaitingItem[];
  terminal: IslandTerminalAsk | null;
  now: number;
}

/* ------------------------------------------------------------------------------------------------
 * THE READINGS
 * --------------------------------------------------------------------------------------------- */

/** Does this note ask him something? The waiting list's own need (blocked, a decision, a form) or a `qa` note, the
 *  type whose question is its headline. An eval is reviewed in its own tab, so it is not a card here. */
export function asksHim(group: AnswerGroup): boolean {
  const head = group.head;
  if (rowEvalForm(head) !== null) return false;
  if (typeAsksHim(rowType(head))) return true;
  if (groupNotice(group) === 'blocked') return true;
  return rowCategory(head) === 'DECISION';
}

/** The same reading for a waiting item of another lane. */
function itemAsksHim(item: WaitingItem): boolean {
  if (rowEvalForm(item.row) !== null) return false;
  return item.need !== 'read' || typeAsksHim(rowType(item.row));
}

/** The note's one delivery press, the card face's own reading (inboxWaiting's `primaryOf`): the first delivery that
 *  opens a file, and its words. Null for a note with no body (a note over the preload ceiling carries no delivers
 *  list here) and for an eval. */
export function readyPress(row: AnswerRowRead): { item: Delivery; action: string } | null {
  if (typeof row.body !== 'string' || rowEvalForm(row) !== null) return null;
  const delivers = answerDelivers(row.body);
  const index = primaryDeliveryIndex(delivers);
  if (index < 0) return null;
  const item = delivers[index];
  return { item, action: primaryAction(item)?.word ?? ISLAND_WORDS.open };
}



export function liveHelpers(work: BgModel, now: number, drawnElsewhere: ReadonlySet<string> = new Set()): IslandHelper[] {
  return work.pills
    .filter((row) => row.state !== 'done' && row.state !== 'paused')
    .filter((row) => (row.kind !== 'shell' && row.kind !== 'monitor') || row.state === 'stuck')
    .filter((row) => !drawnElsewhere.has(row.key))
    .filter((row) => now < (work.heldUnopened?.get(row.key) ?? Infinity))
    .map((row) => helperOf(row, now));
}

/** THE LONG JOBS ROW, in the bar pill's own words: "Running" (or "2 running") with the longest job's time, and the
 *  pill's accessible name on hover. The face is built as the lead, then " · " and the time, so the time comes off it. */
export function runningHelper(running: LaneJobsPillRead): IslandHelper {
  const tail = running.span === null ? '' : ` · ${running.span}`;
  const lead = tail !== '' && running.face.endsWith(tail) ? running.face.slice(0, -tail.length) : running.face;
  return {
    key: running.key, words: lead, tag: running.span ?? 'working', live: true, stuck: false, label: running.label,
  };
}

/** A JOB ON THE HUB AS A ROW: the computer and the job's own words as the bar pill's accessible name opens
 *  ("Computer 1: Test the split pane"), the time the pill's face carries ("17 min", "waiting", the stuck word), and the
 *  pill's whole name on hover. Null for a job in its done minute: the island hangs only live work under the card. */
export function hubHelper(hub: HubPillRead): IslandHelper | null {
  if (hub.state === 'done' || hub.state === 'paused') return null;
  const stuck = hub.state === 'stuck';
  const tag = stuck ? BG_STUCK_WORD : hub.stateWords !== '' ? hub.stateWords : 'working';
  return {
    key: hub.key, words: `${hub.words}: ${hub.title.replace(/\.+$/u, '')}`, tag,
    live: hub.state === 'working', stuck, label: hub.label,
  };
}

/** Every helper under the card, in the bar's order: what has stopped first, then the hub, then the long jobs, then the
 *  rest of the model's live work. */
export function helpersOf(work: BgModel | null, extras: LaneWorkExtras | null, now: number): IslandHelper[] {
  const hub = extras?.hub ?? [];
  const onHub = new Set(hub.flatMap((pill) => (pill.row !== null ? [pill.row.key] : [])));
  const model = work === null ? [] : liveHelpers(work, now, onHub);
  const fromHub = hub.flatMap((pill) => {
    const helper = hubHelper(pill);
    return helper === null ? [] : [helper];
  });
  const running = extras?.running ? [runningHelper(extras.running)] : [];
  return [
    ...model.filter((helper) => helper.stuck),
    ...fromHub,
    ...running,
    ...model.filter((helper) => !helper.stuck),
  ];
}

/** THE CARD'S TITLE WHEN NO TASK IS CURRENT BUT WORK RUNS: the long job's own words (the longest running one), else
 *  the hub job's own words, so the open lane never looks idle while work runs. Null when neither runs.
 *  The job's words are the jobs list's and the pill's own (`laneJobWords`, human words fix round 7, 5 Oct 2026, check
 *  Y2): a label the plain sentence judge refuses ("Desk round A3e for the Acme invoices", a whole path) reads as the
 *  kind sentence there, and the kind sentence is no title, so the card falls to the hub job's words, else to none. */
export function extrasTitle(extras: LaneWorkExtras | null): string | null {
  const job = extras?.running?.jobs[0];
  if (job !== undefined) {
    const said = laneJobWords(job);
    if (said !== '' && said !== displaySentence(BG_KIND_SENTENCES.job)) return said;
  }
  const hub = extras?.hub.find((pill) => pill.state !== 'done' && pill.state !== 'paused');
  if (hub !== undefined) {
    const said = displaySentence(hub.title);
    if (said !== '') return said;
  }
  return null;
}

function helperOf(row: BgRow, now: number): IslandHelper {
  return {
    key: row.key,
    /* The bar's own words for this piece of work (BackgroundPill's `pillSentence`), so the island and the bar say one
     * thing; the island has the room for the whole sentence, so it is not cut to the pill's four words. */
    words: pillSentence(row),
    tag: helperTag(row, now),
    live: row.state === 'working',
    stuck: row.state === 'stuck',
  };
}

function helperTag(row: BgRow, now: number): string {
  if (row.state === 'stuck') return 'stuck';
  if (row.kind === 'workflow' && row.workflow !== null && row.workflow.started > 0) {
    return `${row.workflow.done} of ${row.workflow.started}`;
  }
  if (row.state === 'waiting') return row.kind === 'monitor' ? 'watching' : 'waiting';
  if (row.startedAt === null) return 'working';
  return pillSpanWords(now - row.startedAt);
}

/** The card's title off the published waiting line: the in progress task's words when it reads as current work
 *  ("Now: ..."), the line itself when the lane is waiting on something, else null. */
export function makingTitle(work: BgModel, namer: LaneNamer = laneNamer()): string | null {
  const waiting = work.waiting;
  if (waiting === null || waiting.rule === 'unbound' || waiting.text === BG_WAITING_UNBOUND) return null;
  const text = waiting.rule === 'now' && waiting.text.startsWith(BG_WAITING_NOW)
    ? waiting.text.slice(BG_WAITING_NOW.length)
    : waiting.text;
  const said = displaySentence(text);
  if (said === '') return null;
  /* A LANE'S OWN "Waiting on <address>: <what for>" LINE is drawn with the lane's name where the address stood. The
   * task's own text is never edited, and a line the wait pattern does not count, or whose lane the table does not name,
   * is drawn as written. */
  const wait = laneWaitWords(said);
  if (wait === null) return said;
  const shown = laneWaitShown(wait.lane, [], namer);
  return shown === wait.lane ? said : `${BG_WAITING_ON}${shown}:${said.slice(said.indexOf(':') + 1)}`;
}

/* ------------------------------------------------------------------------------------------------
 * THE MODEL
 * --------------------------------------------------------------------------------------------- */

function sameAddress(a: LaneAddress, b: LaneAddress): boolean {
  return a.host === b.host && a.lane === b.lane;
}

/** The oldest open question another lane holds, as one small card, or null. */
function otherCard(inputs: IslandInputs, namer: LaneNamer): OtherCard | null {
  type Lane = { agentId: string; name: string; count: number; oldest: number; order: number };
  const lanes = new Map<string, Lane>();
  inputs.waiting.forEach((item, order) => {
    if (sameAddress(item.address, inputs.address) || !itemAsksHim(item)) return;
    const seat = seatForAddress(inputs.projects, item.address);
    if (seat === null || seat.id === inputs.agentId) return;
    const at = item.askedAt ?? Number.POSITIVE_INFINITY;
    const id = `${item.address.host}\u0000${item.address.lane}`;
    const was = lanes.get(id);
    if (was === undefined) {
      lanes.set(id, { agentId: seat.id, name: namer.name(item.address.lane, seat.name, item.address.host), count: 1, oldest: at, order });
    } else {
      was.count += 1;
      if (at < was.oldest) was.oldest = at;
    }
  });
  let pick: Lane | null = null;
  for (const lane of lanes.values()) {
    if (pick === null || lane.oldest < pick.oldest || (lane.oldest === pick.oldest && lane.order > pick.order)) pick = lane;
  }
  if (pick === null) return null;
  return {
    kind: 'other', key: `other:${pick.agentId}`, size: 'small',
    agentId: pick.agentId, name: pick.name, count: pick.count, what: questionCount(pick.count),
    words: otherLaneWords(pick.name, pick.count),
  };
}

/** The question a decision puts to him, in the note's own words: its `question:` line as the note wrote it, else the
 *  one the listing carries, with an inline link read as its label. Empty when the note asks nothing in words. */
export function decisionQuestion(row: AnswerRowRead): string {
  const own = typeof row.body === 'string' ? answerQuestion(row.body) : null;
  const said = (own ?? row.question).trim();
  return said === '' ? '' : inlineSourceText(said).trim();
}

function questionCard(group: AnswerGroup): QuestionCard {
  const row = group.head;
  const options = rowCategory(row) === 'DECISION' ? rowOptions(row) : [];
  const headline = rowAnswerHeadline(row);
  if (options.length > 0) {
    /* A DECISION LEADS WITH THE QUESTION HE ANSWERS (fix round one, the walk's frame 2: "Search field or Queue count?"
     * on top), and the note's headline sits under it. The reply still frames on the headline, as the inbox's does. */
    const asked = decisionQuestion(row);
    const title = asked !== '' ? asked : headline;
    const sub = asked !== '' ? (headline.trim() !== asked ? headline : '') : rowAnswerSubheadline(row);
    return {
      kind: 'decision', key: `decision:${group.key}`, size: 'small', group, row,
      eyebrow: ISLAND_WORDS.decision, title, sub, headline, options,
    };
  }
  /* A QUESTION LEADS WITH ITS QUESTION ("a qa note draws its question"), and the note's lead sentence goes under it
   * when it says something else. */
  const asked = rowQaQuestion(row);
  const lead = rowLeadSentence(row);
  const title = asked ?? headline;
  const sub = asked !== null ? (lead !== null && lead !== asked ? lead : '') : rowAnswerSubheadline(row);
  return {
    kind: 'question', key: `question:${group.key}`, size: 'small', group, row,
    eyebrow: ISLAND_WORDS.question, title, sub, headline, options: [],
  };
}

function askRows(inputs: IslandInputs): IslandAsk[] {
  const seat = seatForAddress(inputs.projects, inputs.address);
  return inputs.asks
    .filter((ask) => ownedBy(ask, inputs.address, seat?.id ?? null))
    .map((ask) => queueRow(ask, inputs.now))
    .filter((row) => row.kind !== 'removed')
    .sort((a, b) => b.ask.askedAtMs - a.ask.askedAtMs || a.ask.key.localeCompare(b.ask.key))
    .slice(0, ISLAND_ASKS_MAX)
    .map((row) => ({
      key: row.ask.key, title: row.title, state: row.state, kind: row.kind,
      live: row.kind === 'moving' || row.kind === 'needs',
    }));
}

/** Every card the island draws, in order: another lane, then questions, then ready to open, then what is being made
 *  with its helpers, then the quiet block. The first card under the other lane's is full size; the rest are small. */
export function islandModel(inputs: IslandInputs, namer: LaneNamer = laneNamer()): IslandModel {
  const { listed } = laneInboxListed(inputs.answers, inputs.marks, inputs.snoozes, inputs.snoozeClock, inputs.address);
  const own: IslandCard[] = [];

  if (inputs.terminal !== null && inputs.terminal.choices.length > 0) {
    own.push({
      kind: 'terminal', key: `terminal:${inputs.terminal.ptyId}`, size: 'small', ptyId: inputs.terminal.ptyId,
      lane: inputs.address.lane, eyebrow: ISLAND_WORDS.terminal, title: inputs.terminal.sentence,
      choices: inputs.terminal.choices,
    });
  }
  const asking = listed.filter(asksHim);
  for (const group of asking) own.push(questionCard(group));
  for (const group of listed) {
    if (asking.includes(group)) continue;
    const press = readyPress(group.head);
    if (press === null) continue;
    own.push({
      kind: 'ready', key: `ready:${group.key}`, size: 'small', group, row: group.head,
      eyebrow: ISLAND_WORDS.ready, title: rowAnswerHeadline(group.head), action: press.action,
    });
  }
  const extras = inputs.extras ?? null;
  if (inputs.work !== null || extras !== null) {
    const helpers = helpersOf(inputs.work, extras, inputs.now);
    const title = (inputs.work === null ? null : makingTitle(inputs.work, namer)) ?? extrasTitle(extras);
    if (title !== null || helpers.length > 0) {
      own.push({
        kind: 'making', key: 'making', size: 'small', eyebrow: ISLAND_WORDS.making,
        title: title ?? ISLAND_WORDS.helpersOnly, helpers,
      });
    }
  }
  if (own.length === 0) {
    own.push({
      kind: 'quiet', key: 'quiet', size: 'small', title: ISLAND_WORDS.quietTitle, words: ISLAND_WORDS.quiet,
      heading: ISLAND_WORDS.asked, asks: askRows(inputs),
    });
  }
  const sized = own.map((card, index): IslandCard => ({ ...card, size: index === 0 ? 'full' : 'small' }));
  const other = otherCard(inputs, namer);
  const cards = other === null ? sized : [other, ...sized];
  const keyed = sized.find((card) => card.kind === 'terminal' || (card.kind === 'decision' && card.options.length > 0));
  return {
    cards,
    asking: sized.some((card) => card.kind === 'terminal' || card.kind === 'decision' || card.kind === 'question'),
    keyed: keyed?.key ?? null,
  };
}
