

import { useSyncExternalStore } from 'react';
import { useStore } from '../store/useStore';
import { feedRows, rowAnswerHeadline, rowHost } from './answers';
import type { AskForm, AskItem, AskQuestion } from './ask';
import { reviewItems } from './evalReview';
import { laneAddressKey, type LaneAddress } from './laneMap';
import { livePageState, pageWordsText } from './livePage';
import { openPageChat, pageChatFold, pageChatKey } from './pageChatFold';
import { lanePane, sendReply } from './reply';
import { beginReplyAttempt } from './replyRetry';
import { openPageOnStage } from './stagePage';
import { stageNoteOf, type StageNote } from './stageNote';

/** Every word the key puts on screen. */
export const PROTOTYPE_WORDS = {
  key: 'Prototype this',
  /** A pair's two keys, each naming its side. */
  side: (letter: string): string => `Prototype ${letter}`,
  tip: 'Open this in the design chat and iterate on it',
  sideTip: (letter: string): string => `Open ${letter} in the design chat and iterate on it`,
} as const;

/** One option, ready for one press: the note it belongs to, the file the stage draws, his first line and its name. */
export interface PrototypeOption {
  /** The note it came from, which the chat talks about and the line is filed on. */
  host: string;
  lane: string;
  file: string;
  /** The option itself, as the door serves it. Its `alt` is the caption the lane reads with his line. */
  item: AskItem;
   
  line: string;
  /** The option's name in the design stage's head. */
  title: string;
}

/** The note an option belongs to: its box, lane and file. */
export type OptionNote = Pick<StageNote, 'host' | 'lane' | 'file'>;

 

const COUNTED = /^(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)\s+(.+)$/i;
const JOINS = /^(?:for|of|to|in|on|from|that|which|with|about|at|by|and|so|each|drawn)$/i;

/** THE ONE THING A TITLE COUNTS, singular: "Three posters for the launch post" is a poster, "Two cuts of the film" a
 *  cut. Null for a title that counts nothing. */
export function countedNoun(title: string): string | null {
  const counted = COUNTED.exec(title.trim());
  if (counted === null) return null;
  const words = counted[1]!.split(/\s+/);
  const stop = words.findIndex((word) => JOINS.test(word));
  const last = (stop === -1 ? words : words.slice(0, stop)).pop();
  const word = (last ?? '').replace(/[^A-Za-z]/g, '').toLowerCase();
  if (word.length < 3 || !word.endsWith('s') || word.endsWith('ss')) return null;
  return word.endsWith('ies') ? `${word.slice(0, -3)}y` : word.slice(0, -1);
}

/** AN OPTION'S OWN NAME, read off its caption: the words before its colon ("Warm: clay light" is Warm), a lettered one's
 *  letter apart ("A, Three things: ..." is A, Three things), else the caption itself, its end stop off. */
export function optionName(caption: string): { letter: string | null; name: string } {
  const text = caption.trim();
  const colon = text.indexOf(': ');
  const before = colon > 0 ? text.slice(0, colon) : '';
  const head = (before !== '' && words(before) <= 8 ? before : text).replace(/[\s.;:,]+$/, '');
  const lettered = /^([A-Z]),\s+(.+)$/.exec(head);
  return lettered === null ? { letter: null, name: head } : { letter: lettered[1]!, name: lettered[2]! };
}

function words(text: string): number {
  return text.trim() === '' ? 0 : text.trim().split(/\s+/).length;
}

/** A name read inside his sentence: a leading article or his own "Your" in lower case ("the SIMUX icon", "your reply"),
 *  every other word as written. */
export function inSentence(text: string): string {
  return text.trim().replace(/^(A|An|The|Your|Our|My|This|These|Those)\b/, (word) => word.toLowerCase());
}

/** HIS LINE FOR ONE OPTION OF A ROUND: "Prototype option 1, the Warm poster", "Prototype option A, Three things", or
 *  "Prototype option 2" when its caption is a sentence rather than a name. `ordinal` counts from 1 within its question;
 *  `titles` are the note's and the question's words, read for what they count. */
export function optionLine(caption: string, ordinal: number, titles: readonly string[] = []): string {
  const { letter, name } = optionName(caption);
  const short = name !== '' && words(name) <= 6 ? name : null;
  if (letter !== null) return short === null ? `Prototype option ${letter}` : `Prototype option ${letter}, ${short}`;
  if (short === null) return `Prototype option ${ordinal}`;
  const noun = titles.map(countedNoun).find((found): found is string => found !== null) ?? null;
  return noun !== null && words(short) <= 2 ? `Prototype option ${ordinal}, the ${short} ${noun}` : `Prototype option ${ordinal}, ${short}`;
}

/** A pair's task, as his sentence carries it: its number off and its first word read in the sentence. */
function pairTask(question: Pick<AskQuestion, 'text'>): string {
  return inSentence(question.text.trim().replace(/^\d+[.)]\s*/, ''));
}

/* ---- THE OPTIONS, BUILT ------------------------------------------------------------------------------------------------ */

/** Files the design stage can follow: a picture, a page or a piece of writing the door serves, by its path and sha. */
export function canPrototype(item: Pick<AskItem, 'kind' | 'media' | 'sha256' | 'refusal'>): boolean {
  return (item.kind === 'image' || item.kind === 'page' || item.kind === 'text')
    && item.refusal === null && item.media.trim() !== '' && /^[0-9a-f]{64}$/.test(item.sha256);
}

/** ONE PICTURE OR PAGE OF A ROUND, by its key in the round (lib/evalReview `reviewItems`: `<question>/<item>`), or null
 *  for a key that names no option the stage can follow. */
export function roundOption(note: OptionNote, form: Pick<AskForm, 'title' | 'questions'>, key: string): PrototypeOption | null {
  const review = reviewItems(form).find((one) => one.key === key);
  const item = review?.item ?? null;
  if (review === undefined || item === null || !canPrototype(item)) return null;
  const items = review.question.items.filter((one) => one.refusal === null);
  const ordinal = items.indexOf(item) + 1;
  const caption = item.alt.trim() === '' ? item.id : item.alt.trim();
  return {
    host: note.host, lane: note.lane, file: note.file,
    item,
    line: optionLine(caption, ordinal, [form.title, review.question.text]),
    title: caption,
  };
}

/** ONE SIDE OF A PAIR, by the pair's question id. Its caption names the task and the side, never who wrote it: the round
 *  is blind. */
export function pairOption(note: OptionNote, form: Pick<AskForm, 'questions'>, questionId: string, letter: 'A' | 'B'): PrototypeOption | null {
  const question = form.questions.find((one) => one.id === questionId && one.kind === 'pair') ?? null;
  const side = question === null ? null : letter === 'A' ? question.pair?.a ?? null : question.pair?.b ?? null;
  if (question === null || side === null || !canPrototype(side)) return null;
  const task = question.text.trim().replace(/^\d+[.)]\s*/, '');
  const title = `${task}, ${letter}`;
  return {
    host: note.host, lane: note.lane, file: note.file,
    item: { ...side, id: `${question.id}-${letter.toLowerCase()}`, alt: title },
    line: `Prototype ${letter} for ${pairTask(question)}`,
    title,
  };
}

/** A PICTURE A LANE HANDED HIM, once the door has said what it serves at its path (lib/livePage `findLivePage`). */
export function pictureOption(
  note: OptionNote,
  picture: { media: string; sha: string; w: number; h: number; caption: string },
): PrototypeOption | null {
  const item: AskItem = {
    id: 'picture', media: picture.media, sha256: picture.sha, thumbSha256: '', posterSha256: null, w: picture.w, h: picture.h,
    kind: 'image', duration: null, alt: picture.caption.trim(), compare: null, compareSha256: null, checks: [], refusal: null,
  };
  if (!canPrototype(item)) return null;
  const name = picture.caption.trim().replace(/[\s.;:,]+$/, '');
  return {
    host: note.host, lane: note.lane, file: note.file,
    item,
    line: name !== '' && words(name) <= 10 ? `Prototype ${inSentence(name)}` : 'Prototype this picture',
    title: name === '' ? PROTOTYPE_WORDS.key : name,
  };
}

/* ---- THE ONE PRESS ----------------------------------------------------------------------------------------------------- */

/** PROTOTYPE THIS: the option on the design stage, and his line to the lane. True when the option is up. */
export function prototypeThis(option: PrototypeOption): boolean {
  if (!openOption(option)) return false;
  sendLine(option);
  return true;
}

/** THE OPTION AGAIN, with nothing sent: the lane's icon brings back what he prototyped last. True when it is up. */
export function reopenPrototype(option: PrototypeOption): boolean {
  return openOption(option);
}

function openOption(option: PrototypeOption): boolean {
  if (!openPageOnStage({ host: option.host, lane: option.lane, file: option.file }, option.item)) return false;
  remember(option);
  return true;
}

/** HIS LINE, BY THE DESIGN CHAT'S OWN ROAD (components/media/LivePage `LiveWords`): the option named in plain words and
 *  its version, then his line, filed and typed aside from any answer to the note. The chat draws it at once from the
 *  send's own echo. A line that did not go is put back in the chat's empty box. */
function sendLine(option: PrototypeOption): void {
  const s = useStore.getState();
  const row = feedRows(s.answers).find(
    (one) => one.lane === option.lane && one.file === option.file && rowHost(one) === option.host,
  ) ?? null;
  const caption = option.item.alt.trim() === '' ? option.item.id : option.item.alt;
  const text = pageWordsText(caption, livePageState(option.item).sha, option.line);
  const target = { host: option.host, lane: option.lane, note: option.file };
  const started = beginReplyAttempt(target, { aside: true });
  void sendReply({
    ...target,
    ptyId: lanePane(s.projects, s.sessions, { host: option.host, lane: option.lane }),
    headline: row === null ? caption : rowAnswerHeadline(row),
    text,
    attemptId: started.attemptId,
  }, { notice: () => undefined }).then((out) => {
    if (out.state === 'failed') giveBack(option);
  }, () => { giveBack(option); });
}

/** The line back in the chat's box, when the option still stands and the box is empty. */
function giveBack(option: PrototypeOption): void {
  const seat = useStore.getState().agent;
  const up = stageNoteOf(seat);
  if (up === null || prototypedOn(up) !== option) return;
  const key = pageChatKey(up);
  if (pageChatFold(key).draft.trim() === '') openPageChat(key, option.line);
}

/* ---- WHAT HE PROTOTYPED, EACH LANE'S NEWEST ---------------------------------------------------------------------------- */

/** An option he prototyped, and when. */
export interface Prototyped {
  option: PrototypeOption;
  at: number;
}

let byLane = new Map<string, Prototyped>();
let stamp = 0;
const listeners = new Set<() => void>();

function remember(option: PrototypeOption): void {
  const next = new Map(byLane);
  next.set(laneAddressKey({ host: option.host, lane: option.lane }), { option, at: Date.now() });
  byLane = next;
  stamp += 1;
  for (const listen of [...listeners]) listen();
}

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

/** The option he prototyped last in a lane, or null. */
export function prototypedOf(address: LaneAddress): Prototyped | null {
  return byLane.get(laneAddressKey(address)) ?? null;
}

/** {@link prototypedOf}, kept current. */
export function usePrototyped(address: LaneAddress | null): Prototyped | null {
  useSyncExternalStore(subscribe, () => stamp, () => stamp);
  return address === null ? null : prototypedOf(address);
}

/** THE OPTION A STAGE NOTE STANDS FOR, when Prototype this put it there: same note, same file on the stage. */
export function prototypedOn(note: Pick<StageNote, 'host' | 'lane' | 'file' | 'kind' | 'page'>): PrototypeOption | null {
  if (note.kind !== 'page' || note.page === undefined) return null;
  const held = prototypedOf({ host: note.host, lane: note.lane });
  if (held === null) return null;
  const { option } = held;
  return option.file === note.file && option.item.media === note.page.media && option.item.id === note.page.id ? option : null;
}

/** Back to the window's first state, for a test. */
export function resetPrototypeThisForTest(): void {
  byLane = new Map();
  stamp += 1;
  for (const listen of [...listeners]) listen();
}
