

import { freshTranscriptScan, isCodeCall, scanTranscriptLines, type TranscriptScanState } from '../services/chat/SessionTranscript';
import {
  beginReplBurst, endReplBurst, freshReplTrack, noteModelSpoke, noteReplCall, noteReplEvent, noteReplResult,
  type ReplTrack,
} from '../services/chat/replBursts';
import { flowActivity, flowSteps, RECEIPT_WORDS } from './turnFlow';
import { doingOf, fileName, plainSentence } from './plainWords';
import { heldEchoWords } from './chatEcho';
import { isFileOnlyMessage } from './chatPaths';
import { isImagePath } from './pastedPill';
import { laneWakeTypedWords } from './laneWake';
import { MACHINE_WORDS, machineText, messageTextKey, proofKey, provedBy, rowVerdict, type ChatProofs, type RowVerdict } from './chatProvenance';
import type { ChatContentBlock, FlowIcon } from '../types/chat';

export { RECEIPT_WORDS };

/* ------------------------------------------------------------------------------------------------
 * THE ROWS
 * --------------------------------------------------------------------------------------------- */



export interface ChatPicture {
  key: string;
  /** The picture's bytes as a data address, or empty when only its file is named (a picture in the agent's reply). */
  src: string;
  /**
   * THE FILE IT CAME FROM, on the lane's host, when the transcript names one: the CLI's own companion row after his
   * message ("[Image: source: <path>]"), or the path of a picture in the agent's reply. The CLI keeps a smaller copy of
   * a large picture in the row (measured on the dmux lane, 6 Oct 2026: 414,595 bytes in the row for 799,900 in the
   * file), so a press opens the file itself, full size, through the document read (lib/doc `loadDoc`).
   */
  path?: string;
  /** What the picture is of, in the agent's own words; none for his. */
  alt?: string;
}

 
export interface ChatYou {
  kind: 'you';
  key: string;
  text: string;
  /** When the CLI wrote it, ms since the epoch; null when the row carried no stamp. */
  at: number | null;
  /** The pictures in his row, in the order he sent them; empty for words alone. */
  images: ChatPicture[];
  /** A reply from his inbox: the note's own line, drawn as a small caption ("Reply to: ..."); null otherwise. */
  replyTo: string | null;
  /** A reply from his inbox: the note's file name, so the asks list can say it was taken in; null otherwise. */
  note: string | null;
}



export interface ChatQueued {
  key: string;
  text: string;
  /** When the CLI queued it, ms since the epoch, or null with no stamp. */
  at: number | null;
  replyTo: string | null;
  /** A reply from his inbox: the note's file name; null otherwise. */
  note: string | null;
  /** Its words as the chat compares them (lib/laneChat `sayKey`). */
  match: string;
   
  taken: boolean;
}

/** One message of his the transcript carries, as the chat's echoes look for their own row. */
export interface ChatHeard {
  key: string;
  match: string;
  at: number | null;
}

/** One piece of what the agent said: a sentence or a paragraph of markdown, or a code block that stays folded. */
export type ChatSayPart =
  | { kind: 'words'; text: string }
  | { kind: 'code'; text: string };

/** The agent's own words, as large calm sentences: the first sentence leads when it is short, the rest follows. */
export interface ChatSay {
  kind: 'say';
  key: string;
  /** The lead sentence, or null when the reply does not open with a short one. */
  lead: string | null;
  /** The lead's own paragraph runs on after it (no line break followed it), so a calm view may set them as one. */
  leadRunsOn: boolean;
  parts: ChatSayPart[];
  /** When the CLI wrote its first words, ms since the epoch, or null when the row carried no stamp (Look C: the
   *  eyebrow over a reply in a turn still at work reads this, and the Now card's line says it beside its time). */
  at: number | null;
}

/** One plain line of what the agent did. */
export interface ChatStep {
  key: string;
  words: string;
  failed: boolean;
  /** When the step began (the CLI's row for its call), ms since the epoch, or null when the row carried no stamp. */
  at: number | null;
  /** The same step said in the present, for while it is the one under way ("Reading LaneChat.tsx"), or null when
   *  its own words already read that way (a command's description). */
  doing: string | null;
}

/** A run of steps between two things the agent said. */
export interface ChatSteps {
  kind: 'steps';
  key: string;
  steps: ChatStep[];
}

/** A question the agent put to him in the chat's own words (AskUserQuestion), still unanswered. */
export interface ChatAsk {
  kind: 'ask';
  key: string;
  question: string;
  options: string[];
  /** When the agent put it, ms since the epoch, or null with no stamp. */
  at: number | null;
}

/**
 * A QUESTION HE HAS ANSWERED (Look C, state 5: "the chosen row clay edged with a tick, the others dimmed, 'You answered
 * 1 at 13:21.'"). Kept on the turn it was put in, so the card stays where he answered it.
 */
export interface ChatAnswered {
  kind: 'answered';
  key: string;
  question: string;
  options: string[];
  /** The option he chose, counted from 1, or null when his answer named none of them (he typed his own). */
  chosen: number | null;
  /** When the agent put it, and when his answer came back, ms since the epoch, or null with no stamp. */
  askedAt: number | null;
  at: number | null;
}

/**
 * A MESSAGE FROM ANOTHER LANE OR SESSION THIS TURN TOOK IN (the chat panel receipt, section 4): the hub's cross lane
 * mail, a message another session sent this one (its from-name), or a teammate's. Never his, never a row of the
 * thread: it is counted on the turn and listed one line each when the turn's traffic is opened.
 */
export interface ChatLaneNote {
  key: string;
  /** Who sent it, as the message names itself (a lane, or a session's from-name), or the words that name a sender the
   *  estate has no lane for ("THE LEAD", "the estate") when {@link ChatLaneNote.named} is set. */
  from: string;
  /** `from` is already the words to show, never a lane the chat names through the rail. */
  named: boolean;
  at: number | null;
  /** Its headline, or its first line when it has none. */
  title: string;
  body: string;
  

  text: string;
}

/** A monitor event (a task notification) this turn took in: counted, and its summary listed when opened. */
export interface ChatEvent {
  key: string;
  at: number | null;
  summary: string;
}

/** Who opened a turn: his message, a message from another lane or session, or the lane itself (an event, a timer, the
 *  estate's relay line). */
export type ChatOpener = 'you' | 'lane' | 'self';



export interface ChatMachine {
  kind: 'system';
  /** The one quiet line, in plain words. */
  line: string;
  /** What the line opens to: the row's words without the envelope. Empty for a seat move. */
  text: string;
  at: number | null;
}

export type ChatRow = ChatYou | ChatSay | ChatSteps;



export interface ChatCross {
  key: string;
  /** The lane that sent it, from the hub's header. */
  from: string;
  /** The lane it was sent to, from the headline's own "<lane> to <lane>:", or null when the headline does not say. */
  to: string | null;
  /** When the hub delivered it (the header's own stamp), else the row's, ms since the epoch; null with neither. */
  at: number | null;
  /** The headline, without its "<lane> to <lane>:" lead. */
  title: string;
  /** Everything under the headline, as markdown. */
  body: string;
  /** `from` is already the words to show (see {@link ChatLaneNote.named}). */
  named: boolean;
  /** The whole message without its envelope, as markdown (see {@link ChatLaneNote.text}). */
  text: string;
}

/** One turn: his message (or none, for work the agent started on its own) and everything after it. */
export interface ChatTurn {
  key: string;
  you: ChatYou | null;
  /** The message from another lane this turn answers, drawn in its own box on the agent's side; null otherwise. */
  cross: ChatCross | null;
  rows: ChatRow[];
  

  endedAt: number | null;
  /** How long the agent worked on this turn by the CLI's own count (its turn duration row), or null without one. A turn
   *  taken in mid run has none: the CLI's count is the whole run's, which began before his message came in. */
  workedMs: number | null;
  /** His turn is immediately followed by an estate restart line. */
  restartClosed?: boolean;
  /** A row the CLI marked as his that no record of his proves (lib/chatProvenance): drawn as one quiet line, never as
   *  his bubble. Absent or null on every other turn. */
  machine?: ChatMachine | null;
  /** When the turn began, ms since the epoch, or null with no stamp. */
  startedAt: number | null;
  opener: ChatOpener;
  /** Messages from other lanes and sessions this turn took in, the one that opened it first, each once. */
  lanes: ChatLaneNote[];
  /** Monitor events this turn took in, each once. */
  events: ChatEvent[];
  /** The questions put in this turn that he has answered, in order. */
  answered: ChatAnswered[];
  

  update?: boolean;
  

  run?: boolean;
  

  also?: ChatYou[];
  

  refused?: ChatRefusal | null;
}



export type ChatRefusalCause =
  | 'account' | 'signin' | 'weekly' | 'session' | 'limit' | 'overloaded' | 'connection' | 'safeguards' | 'model' | 'error';

export interface ChatRefusal {
  cause: ChatRefusalCause;
  at: number | null;
  /** The agent had already worked or written in this run before the refusal, so his message reached it. */
  reached: boolean;
}

/** One message waiting in the CLI's queue, his or another lane's, as the Now card's Next list draws it. */
export interface ChatWaiting {
  key: string;
  /** 'you' for his own, else the lane or session that sent it. */
  who: string;
  /** Its words on one line: his message, or the other lane's headline. */
  text: string;
  at: number | null;
  /** Why it waits, true by the CLI's own rows: "Goes in when this step ends", "Waits for the terminal", "After 2". */
  cause: string;
}

/** One task of the plan the Now card draws as its step track. */
export interface ChatPlanItem {
  key: string;
  /** The task's own words (its subject), as the track names it. */
  words: string;
  /** The same task said in the present (its activeForm), or null when it carried none. */
  doing: string | null;
  state: 'done' | 'live' | 'later';
}

/**
 * ONE STEP OF THE DOT LINE (chat frame 1b, "The dot line", passed 9 Oct 2026 04:15Z): every task of the plan, whatever
 * its count, with the time the record holds for it. A done step carries when it was completed, the live step when it
 * went in progress, a later step the time it is promised by, and each of them null when the record carries no time:
 * nothing on the line is a guess (the full look's data rule).
 */
export interface ChatDotStep {
  key: string;
  words: string;
  state: 'done' | 'live' | 'later';
  /** Done: when it was completed. Live: when it went in progress. Null when the record carries no time. */
  at: number | null;
  /** Later: the time it is promised by, only when the task's own record holds one (its `metadata.by`). */
  by: number | null;
}

/** What the open turn is doing (the chat panel receipt, section 4): the goal, the plan, the step words, the start. */
export interface ChatWorking {
  goal: string;
  plan: ChatPlanItem[] | null;
  /** "Step 4 of 5, Testing both looks" with a plan, else the live step's present words. */
  step: string;
  since: number | null;
}

/** The lane's latest plain sentence and when it was said. */
export interface ChatSaid {
  at: number | null;
  text: string;
}

/** A wait on another lane, read from the lane's own in progress task "Waiting on <lane>: <what>". */
export interface ChatLaneWait {
  lane: string;
  what: string;
  /** When that task moved to in progress, ms since the epoch, or null with no stamp. */
  since: number | null;
}

/** A plan carried to its end: the turn ended and every task of its plan is completed. */
export interface ChatFinished {
  at: number;
  /** The final reply's first sentence of substance. */
  result: string;
  /** From the plan's first task being made to the turn's end, or null with no stamp. */
  tookMs: number | null;
}

/** One entry of the lane's task list, as the terminal shows it. */
export interface ChatTask {
  key: string;
  words: string;
  state: 'done' | 'doing' | 'open';
  /** THE TIME THE RECORD HOLDS FOR IT, for the live roadmap beside the chat (13 Oct 2026): a task in progress carries
   *  when it went in progress, a finished one when it was completed, and null when the record carries no time. An open
   *  task carries none. Nothing here is a guess. */
  at: number | null;
  /** The time an open task is promised by, only when its own record holds one (its `metadata.by`); else null. */
  by: number | null;
  /** When it went in progress, kept once it is done, or null when the record carries no time: the summary line over a
   *  turn's folded steps names the task in progress for them (lib/turnSteps). */
  since?: number | null;
  /** The task's own present-tense words (its activeForm), trimmed, or null when it carries none: the live line's feed
   *  (lib/liveLine) says them while the task is in progress. */
  doing?: string | null;
}



export interface ChatLive {
  words: string;
  /** When the turn began, for the line's one clock, or null with no stamp. */
  since: number | null;
}

 
export const THINKING = 'Thinking';

export interface LaneChatModel {
  turns: ChatTurn[];
  /** The one live line of the open turn, or null when no turn is open. */
  live: ChatLive | null;
  /** The latest turn has not ended: no end of turn since the last thing that started work. */
  open: boolean;
  /** The CLI's own last word was a synthetic row (a usage limit, an API error) and nothing real came after it. It orders
   *  the waiting list only: it is never a reason to say the terminal holds the lane ({@link waitingInTerminal}). */
  stalled: boolean;
  /** An AskUserQuestion still waiting on him, or null. */
  ask: ChatAsk | null;
  /** When his latest message was written, or null. */
  lastYouAt: number | null;
  /** When the open turn started (his message, or the first work of a turn the agent began itself), or null. */
  since: number | null;
  /** What the open turn is doing right now, in the present ("Running a command"), plain words only. */
  activity: string;
  /** The lane's task list as this transcript last set it (TaskCreate and TaskUpdate, or TodoWrite), oldest first. */
  tasks: ChatTask[];
  /** His messages the CLI holds in its queue, oldest first. */
  queued: ChatQueued[];
  /** Everything the CLI holds in its queue that the Now card lists, his and other lanes', oldest first, with its cause.
   *  Task notifications and timer prompts are never in it. */
  waiting: ChatWaiting[];
  /** The open turn's work, or null when no turn is open. */
  working: ChatWorking | null;
  /** What the lane is working toward, never empty while it has a turn (see {@link laneChatModel}). */
  goal: string;
  /** The plan of the latest turn that made one (2 to 8 tasks), else null. */
  plan: ChatPlanItem[] | null;
  /** THE DOT LINE: every task of that same plan, any count, with its times; null when no turn made a plan. */
  steps: ChatDotStep[] | null;
  /** The latest turn's latest plain sentence, or null when it has said nothing yet. */
  said: ChatSaid | null;
  /** The lane's own wait on another lane, or null. */
  waitOn: ChatLaneWait | null;
  /** The plan carried to its end, or null. */
  finished: ChatFinished | null;
  /** When the newest turn began, so live helpers can keep its clock running after it ends. */
  turnSince: number | null;
  /** His messages this read has carried, oldest first, the last {@link HEARD_KEPT}, whatever turns are kept. */
  heard: ChatHeard[];
  /** The one quiet line above the oldest turn drawn: "Show earlier" while more is held or can still be read, the
   *  terminal line once the reading budget or the drawn cap is spent, none at the start of the conversation. */
  earlier: ChatEarlier;
  /** The newest row the records judged a machine's for want of any proof (lib/chatProvenance), or null. */
  unprovedAt?: number | null;
}

/** What lies before the oldest turn drawn (see {@link LaneChatModel.earlier}). */
export type ChatEarlier = 'show' | 'terminal' | null;

/**
 * HOW FAR BACK THE READ REACHES, as the follower knows it (lib/laneChatFollow): `start` when the scan holds the
 * transcript from its first byte, `more` when earlier bytes exist and the reading budget can still take them, `spent`
 * when earlier bytes exist and will not be read.
 */
export type ChatHistory = 'start' | 'more' | 'spent';

/** How many of his turns the chat keeps; the agent's own turns after the oldest kept one stay with it. "Show earlier"
 *  asks for this many more each press. */
export const CHAT_TURNS_KEPT = 5;


export const DRAWN_TURNS_CAP = 50;
/** His messages remembered for the echoes to find, newest last. */
const HEARD_KEPT = 40;
/** Blocks one turn keeps, newest last, so a turn of a thousand steps does not grow without end. */
const TURN_BLOCKS_KEPT = 400;
/** How many turns the scan holds at all before it lets the oldest go: the drawn cap and one more press of his. */
const TURNS_HELD = DRAWN_TURNS_CAP + CHAT_TURNS_KEPT * 2;




/** A message he typed himself in the box, never a reply his inbox typed in for him behind its frame line. */
export function typedByHim(you: Pick<ChatYou, 'replyTo' | 'note'>): boolean {
  return you.replyTo === null && you.note === null;
}

/** A turn that is his own: typed in the box or sent from his inbox. Both are drawn. */
export function hisOwn(you: Pick<ChatYou, 'replyTo' | 'note'> | null): boolean {
  return you !== null;
}

/** What the chat draws of one turn: the whole turn, his message and the lane's reply; only the question it holds for
 *  him; or nothing at all. */
export type ChatShown = 'turn' | 'run' | 'question' | 'line' | null;

/**
 * THE RULE. `asking` says the turn holds the lane's question still waiting on him (only the newest turn can): a turn the
 * lane began itself then draws that question card and nothing else of it.
 */
export function chatShows(
  turn: { you: Pick<ChatYou, 'replyTo' | 'note'> | null; update?: boolean; run?: boolean; machine?: ChatMachine | null },
  asking = false,
): ChatShown {
  if (hisOwn(turn.you) || turn.update === true) return 'turn';
  if (asking) return 'question';
  

  if (turn.run === true) return 'run';
  /* A seat move or resume row draws nothing, as the rule above says. Only an unknown row that came with his marks and
   * that no record proves (lib/chatProvenance) is one quiet collapsed line where his bubble would have been, so a real
   * message of his is never lost silently: the brief of 23 Oct 2026 (ask 123805) amends the 18 Oct "no stub" rule for
   * that safety net alone. */
  return turn.machine != null ? 'line' : null;
}

/* ------------------------------------------------------------------------------------------------
 * READING ONE ROW
 * --------------------------------------------------------------------------------------------- */

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function stamp(row: Record<string, unknown>): number | null {
  if (typeof row.timestamp !== 'string') return null;
  const at = Date.parse(row.timestamp);
  return Number.isFinite(at) ? at : null;
}

/** The words of a user row's content, text blocks joined; empty for a tool result. */
function userWords(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((item) => {
    const block = object(item);
    return block?.type === 'text' && typeof block.text === 'string' ? block.text : '';
  }).join('\n');
}

/** The picture types a pasted image arrives as, and the most base64 one may carry (the paste cap is 12 MiB of bytes,
 *  which is 16 MiB of base64). Anything else is not drawn. */
const PICTURE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const PICTURE_MAX_CHARS = 16 * 1024 * 1024 + 4;

/** The pictures in a user row's content: its base64 image blocks of a known type, as data addresses. */
export function userPictures(content: unknown, key: string): ChatPicture[] {
  if (!Array.isArray(content)) return [];
  const out: ChatPicture[] = [];
  for (const item of content) {
    const block = object(item);
    if (block?.type !== 'image') continue;
    const source = object(block.source);
    if (source?.type !== 'base64' || typeof source.media_type !== 'string' || typeof source.data !== 'string') continue;
    const type = source.media_type.toLowerCase();
    const data = source.data;
    if (!PICTURE_TYPES.has(type) || data.length === 0 || data.length > PICTURE_MAX_CHARS) continue;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) continue;
    out.push({ key: `${key}:i${out.length}`, src: `data:${type};base64,${data}` });
  }
  return out;
}

/** The CLI's companion row after a message with pictures: one "[Image: source: <path>]" per picture, in order. */
const PICTURE_SOURCE = /\[Image: source: ([^\]\n]+)\]/g;

/** The files his pictures came from, read from the companion row, set on the pictures of his message in order: his
 *  newest message of the turn, the one the companion row follows. */
function notePictureSources(turn: TurnScan, text: string, heard: ChatHeard[]): void {
  const joined = turn.also.length > 0 ? turn.also[turn.also.length - 1] : null;
  const you = joined !== null ? joined.you : turn.you;
  if (you === null || you.images.length === 0) return;
  const paths = [...text.matchAll(PICTURE_SOURCE)]
    .map((m) => m[1].trim())
    .filter((path) => path.startsWith('/') || path.startsWith('~/'));
  if (paths.length === 0) return;
  let next = 0;
  const images = you.images.map((picture) => (
    picture.path === undefined && next < paths.length ? { ...picture, path: paths[next++] } : picture));
  // The CLI can replace the whole path with a picture. Its companion names the file it took.
  const last = heard[heard.length - 1];
  if (last?.key === you.key && last.match === '' && images.length === 1 && images[0].path) {
    heard[heard.length - 1] = { ...last, match: images[0].path };
  }
  if (joined !== null) joined.you = { ...you, images };
  else turn.you = { ...you, images };
}

function hasToolResult(content: unknown): boolean {
  return Array.isArray(content) && content.some((item) => object(item)?.type === 'tool_result');
}



export function cleanYouWords(text: string): string {
  return text
    /* Every spelling of the paste wrapper, the escaped pair of a paste inside a paste included (pipit, 23 Oct). */
    .replace(/<\\?\/?pasted_content\b[^>]*>/g, '')
    .replace(/\[(?:Image #\d+|Pasted text #\d+(?: \+\d+ lines?)?)\][ \t]*/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The frame line an inbox reply is typed behind (lib/replyGrammar `replyFrame`): the note's line, then its path. */
const REPLY_FRAME = /^Answering your note(?: "(.*)")? at (\S+):$/;



export function hisMessage(raw: string): { text: string; replyTo: string | null; note: string | null } {
  const clean = cleanYouWords(raw);
  const nl = clean.indexOf('\n');
  const frame = REPLY_FRAME.exec(nl === -1 ? clean : clean.slice(0, nl));
  if (frame === null) return { text: clean, replyTo: null, note: null };
  const name = frame[2].split('/').pop() ?? '';
  return {
    text: nl === -1 ? '' : clean.slice(nl + 1).trim(),
    replyTo: frame[1] !== undefined && frame[1].trim() !== '' ? frame[1].trim() : null,
    note: name === '' ? null : name,
  };
}

/** One option of an eval he answered from his inbox: its name, his Pass or Fail, and any words he wrote under it. */
export interface ChatEvalRow {
  id: string;
  name: string;
  verdict: 'Pass' | 'Fail';
  note: string;
}

 
export interface ChatEvalAnswer {
  rows: ChatEvalRow[];
  words: string;
}

/** A verdict line as lib/ask `galleryLines` writes it: "<item>: Pass" or "<item>: Fail". */
const EVAL_VERDICT_LINE = /^([^\s:][^:]*):[ \t]*(Pass|Fail)[ \t]*$/;
/** Any other answer line lib/ask `composeAskReply` writes: "<question id>: <his answer>". */
const EVAL_OTHER_LINE = /^([A-Za-z0-9_-]+):[ \t]?(.*)$/;

/** An option's id as a name he reads: "warm-iris" reads "Warm iris". */
function evalName(id: string): string {
  const words = id.replace(/[-_]+/g, ' ').trim();
  return words === '' ? id : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/**
 * HIS EVAL ANSWER, AS CHAT FRAME 1B DRAWS "FACES FOR ASSISTANT" (passed 9 Oct 2026 04:15Z): the words of an inbox reply (the
 * frame line already taken off by {@link hisMessage}) read back by the grammar his inbox wrote them in (lib/ask
 * `composeAskReply` and `galleryLines`): one "<item>: Pass" or "<item>: Fail" line per option he judged, a note under a
 * verdict indented two spaces, and any other answer as "<question>: <words>". Null when no line is a verdict, so an
 * ordinary reply stays his bubble. Nothing is guessed: an option he did not judge is not drawn.
 */
export function evalAnswer(text: string): ChatEvalAnswer | null {
  const rows: ChatEvalRow[] = [];
  const words: string[] = [];
  let open: ChatEvalRow | null = null;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (open !== null && line.startsWith('  ') && line.trim() !== '') {
      open.note = open.note === '' ? line.trim() : `${open.note}\n${line.trim()}`;
      continue;
    }
    open = null;
    const verdict = EVAL_VERDICT_LINE.exec(line);
    if (verdict !== null) {
      open = { id: verdict[1].trim(), name: evalName(verdict[1].trim()), verdict: verdict[2] as 'Pass' | 'Fail', note: '' };
      rows.push(open);
      continue;
    }
    if (line.trim() === '') continue;
    const other = EVAL_OTHER_LINE.exec(line);
    words.push(other !== null ? other[2].trim() : line.trim());
  }
  if (rows.length === 0) return null;
  return { rows, words: words.filter((w) => w !== '').join('\n') };
}



export function sayKey(text: string): string {
  return messageTextKey(hisMessage(text).text.replace(/\r\n?/g, '\n'));
}

/**
 * THE WORDS OF A MESSAGE THAT MAY NOT BE HIS, every wrapper the CLI puts round it taken off: its paste wrapper
 * (<pasted_content id="...">, closed with the same tag and its id), and the reminder it renders round a message taken in
 * while the agent works ("<system-reminder>\nThe user sent a new message while you were working:\n ... </system-reminder>",
 * the queued_command attachment's own rendered text on CLI 2.1.294, 8 Oct 2026), with that reminder's closing advice.
 */
const MID_TURN_PREFACE = /^<system-reminder>\s*The user sent a new message while you were working:[ \t]*\n/;
const MID_TURN_ADVICE = /\n\s*(?:This is how Claude Code surfaces messages|IMPORTANT: After completing your current task)[\s\S]*$/;

function otherWords(text: string): string {
  let clean = text.replace(/\r\n?/g, '\n').trimStart();
  const preface = MID_TURN_PREFACE.exec(clean);
  if (preface !== null) {
    clean = clean.slice(preface[0].length).replace(/<\/system-reminder>\s*$/, '').replace(MID_TURN_ADVICE, '');
  }
  return cleanYouWords(clean);
}

/** Text the CLI queues that is not his: a task's own notice, the CLI's own markup, or a message from anyone else
 *  ({@link notHisMessage}: another lane through the hub, another session, a teammate, the box's handoff watch, the
 *  estate's own seed). A busy lane takes one of those every half minute (woodcock, 7 Oct 2026), and each was drawn as a
 *  message of his. */
/** A code run's own report (Code Mode, Claude Code 2.1.327): an event element of kind repl-eval. */
const REPL_EVENT = /^<event\b[^>]*\bkind="repl-eval"/;

function notHis(text: string): boolean {
  const clean = otherWords(text);
  /* A sub-agent's message to the lane it works for (<agent-message from="...">, the dmux lane's transcript f92330d,
   * 8 Oct 2026 20:30Z) is enqueued and then written only as a meta row of peer origin, never removed: read as his, it
   * would stand as his Queued bubble for ever. */
  return /^<(?:task-notification|command-|local-command|cross-session-|teammate-message|agent-message)/.test(clean)
    /* A code run's own report (Code Mode): <event nonce="..." kind="repl-eval" ...>, queued when the code settles. */
    || REPL_EVENT.test(clean)
    || clean.startsWith('[cross-lane message') || LEAD_PROMPT.test(clean) || estateLine(clean);
}

/**
 * ONE QUEUED MESSAGE, AS ITS ENQUEUE AND ITS REMOVE ROW BOTH SPELL IT. The CLI writes a message another session sent
 * with a hop-chain="..." attribute on its enqueue row and without it on the remove row that takes it in mid turn
 * (measured on woodcock, 7 Oct 2026: 8 of 43 removes), so a plain text match left each one queued for ever, and every
 * later dequeue then shifted the wrong message. Everything else is compared exactly, as before.
 */
function queueText(content: string): string {
  return content.replace(/ hop-chain="[^"]*"/g, '');
}

/** The hub's header line on a cross lane message, and the note's own headline under it. */
const CROSS_HEADER = /^\[cross-lane message from ([A-Za-z0-9][\w.-]*) at (\d{4}-\d\d-\d\d)[ T](\d\d:\d\d(?::\d\d)?)Z\]$/;
const CROSS_HEADLINE = /^#\s+(.+)$/;
const CROSS_LANES = /^([A-Za-z0-9][\w.-]*) to ([A-Za-z0-9][\w.-]*):\s+(.+)$/;



export function crossLaneMessage(text: string, key: string, rowAt: number | null): ChatCross | null {
  const lines = otherWords(text).split('\n');
  const header = CROSS_HEADER.exec(lines[0]?.trim() ?? '');
  if (header === null) return null;
  let i = 1;
  while (i < lines.length && lines[i].trim() === '') i += 1;
  const headline = CROSS_HEADLINE.exec(lines[i]?.trim() ?? '');
  const lanes = headline === null ? null : CROSS_LANES.exec(headline[1].trim());
  const stamped = Date.parse(`${header[2]}T${header[3]}Z`);
  return {
    key,
    from: header[1],
    to: lanes !== null ? lanes[2] : null,
    at: Number.isFinite(stamped) ? stamped : rowAt,
    title: headline === null ? (lines[i] ?? '').trim() : (lanes !== null ? lanes[3] : headline[1]).trim(),
    body: lines.slice(i + 1).join('\n').trim(),
    named: false,
    text: lines.slice(i).join('\n').trim(),
  };
}

/** One attribute of a tag's opening, by its name, or null. */
function attribute(attrs: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs);
  return m === null || m[1].trim() === '' ? null : m[1].trim();
}

/** A tagged message's first line as its headline and the rest as its body. */
function headlineOf(text: string): { title: string; body: string } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length && lines[i].trim() === '') i += 1;
  return { title: (lines[i] ?? '').trim().replace(/^#\s+/, ''), body: lines.slice(i + 1).join('\n').trim() };
}

const SESSION_MESSAGE = /^<cross-session-message\b([^>]*)>([\s\S]*?)(?:<\/cross-session-message>[\s\S]*)?$/;
const TEAMMATE_MESSAGE = /^<teammate-message\b([^>]*)>([\s\S]*?)(?:<\/teammate-message>[\s\S]*)?$/;

/**
 * A MESSAGE ANOTHER SESSION SENT THIS ONE (<cross-session-message from-name="..."> on woodcock, 7 Oct 2026): who sent it,
 * by its from-name, and its words. The socket, the hop chain and the mode are never kept. Null for anything else.
 */
export function crossSessionMessage(text: string): { from: string; body: string } | null {
  const m = SESSION_MESSAGE.exec(otherWords(text));
  if (m === null) return null;
  return { from: attribute(m[1], 'from-name') ?? 'Another session', body: m[2].trim() };
}

/** A teammate's message, named by its own attribute, or null. */
function teammateMessage(text: string): { from: string; body: string } | null {
  const m = TEAMMATE_MESSAGE.exec(otherWords(text));
  if (m === null) return null;
  const from = attribute(m[1], 'from-name') ?? attribute(m[1], 'teammate_id') ?? attribute(m[1], 'teammate-id')
    ?? attribute(m[1], 'name') ?? attribute(m[1], 'from') ?? 'A teammate';
  return { from, body: m[2].trim() };
}



const LEAD_PROMPT = /^THE LEAD \([^)\n]*\bthe handoff watch\b[^)\n]*\):[ \t]*/;


export const LEAD_NAME = 'THE LEAD';
export const ESTATE_NAME = 'the estate';

/** A line of a message cut to its first sentence when it runs long, for the one line lists that name it. */
function firstWords(text: string): string {
  const first = text.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? '';
  if (first.length <= 160) return first;
  const stop = /[.!?](?=\s)/.exec(first.slice(40));
  return stop === null ? first : first.slice(0, 40 + stop.index + 1);
}



export function notHisMessage(text: string, key: string, rowAt: number | null): ChatLaneNote | null {
  const cross = crossLaneMessage(text, key, rowAt);
  if (cross !== null) {
    return { key, from: cross.from, named: false, at: cross.at, title: cross.title, body: cross.body, text: cross.text };
  }
  const other = crossSessionMessage(text) ?? teammateMessage(text);
  if (other !== null) {
    const said = headlineOf(other.body);
    return { key, from: other.from, named: false, at: rowAt, title: said.title, body: said.body, text: other.body };
  }
  const words = otherWords(text);
  const lead = LEAD_PROMPT.exec(words);
  if (lead !== null) {
    const rest = words.slice(lead[0].length).trim();
    const said = rest === '' ? '' : `${rest.charAt(0).toUpperCase()}${rest.slice(1)}`;
    return { key, from: LEAD_NAME, named: true, at: rowAt, title: firstWords(said), body: '', text: said };
  }
  if (estateLine(words)) {
    return { key, from: ESTATE_NAME, named: true, at: rowAt, title: firstWords(words), body: '', text: words };
  }
  return null;
}



export const START_BAR = 1200;

/**
 * A SEED OF ANY LENGTH (task 393, ask 37518c). The start prompt a lane moved to Codex boots with is about 430 characters,
 * under the bar, so a first row there is told by when it came. A Codex session's first row carries when the session began
 * (`sessionBegan`, crates/dmux-pty doccache/codex_rollout.rs). Words that come with the boot are the booter's: on real
 * sessions they came 1.2 to 2.1 seconds after it, and nobody reads a new prompt and types into it inside this bound. No
 * wording is named, so a public build's lane is judged the same way, and a send of his the app holds still stands.
 */
export const SEED_WITHIN_MS = 5_000;

function comesWithBoot(row: Record<string, unknown>): boolean {
  if (typeof row.sessionBegan !== 'string') return false;
  const began = Date.parse(row.sessionBegan);
  const at = stamp(row);
  return Number.isFinite(began) && at !== null && at - began <= SEED_WITHIN_MS;
}

export function estateStart(row: Record<string, unknown>, words: string): boolean {
  if (row.type !== 'user' || row.parentUuid !== null || row.isCompactSummary === true) return false;
  const clean = words.trim();
  if (clean.length <= START_BAR && !comesWithBoot(row)) return false;
  const key = sayKey(clean);
  return !heldEchoWords().some((sent) => sayKey(sent) === key);
}

/** The words the waker pasted from a sleeping pane, when they are a message of his this app still holds (lib/chatEcho);
 *  null for every other row. */
export function wokeHisWords(row: Record<string, unknown>): string | null {
  if (row.type !== 'user' || row.isMeta === true || row.isSidechain === true) return null;
  const content = object(row.message)?.content;
  if (hasToolResult(content)) return null;
  const typed = laneWakeTypedWords(userWords(content));
  if (typed === null) return null;
  const key = sayKey(typed);
  return key !== '' && heldEchoWords().some((sent) => sayKey(sent) === key) ? typed : null;
}

/** ANY MESSAGE FROM ANOTHER LANE OR SESSION, in the one shape the chat counts and lists; null for anything else. */
export function laneNote(text: string, key: string, rowAt: number | null): ChatLaneNote | null {
  return notHisMessage(text, key, rowAt);
}

/**
 * A MONITOR EVENT'S OWN WORDS: the <summary> of a task notification, and only that (never its ids, paths or tags).
 * Null when the text is not a task notification; its plain fallback when it carries no summary.
 */
export function taskNotice(text: string): string | null {
  const clean = cleanYouWords(text);
  if (!clean.startsWith('<task-notification')) return null;
  const summary = /<summary>([\s\S]*?)<\/summary>/.exec(clean)?.[1].replace(/\s+/g, ' ').trim() ?? '';
  return summary !== '' ? summary : EVENT_PLAIN;
}

/** What an event says when it carries no summary of its own. */
const EVENT_PLAIN = 'A background task reported';

/**
 * THE ESTATE'S OWN RELAY LINES (the chat panel receipt, section 4): the launcher types them into a fresh session with a
 * human origin, so their shape is the only mark. They start a turn the lane started itself, never one of his.
 */
export function estateLine(text: string): boolean {
  const clean = text.trimStart();
  return clean.startsWith('You are the successor session after ')
    || /^Session resumed for lane \S+ on \S+ at /.test(clean)
    /* Two more of the estate's own, drawn as his bubbles on 9 Oct 2026 (chat his messages): the restart seed of a lane
     * steward ("You are the successor sales lane steward after an unplanned restart. Read ...") and the seat move's
     * resume line ("Moved from the old seat to claude-x after the seat neared its cap; this conversation continues
     * here. [resume:...]"). */
    || /^You are the successor \S+ lane steward after /.test(clean)
    || /^Moved from the old seat to \S+ after the seat neared its cap; this conversation continues here\./.test(clean);
}

/**
 * IS THIS ATTACHMENT ROW HIS MESSAGE, TAKEN IN WHILE THE AGENT WORKED? The CLI writes it as a `queued_command` in prompt
 * mode with a human origin (DMUX-T 1255, 6 Oct 2026); a task notification taken in the same way is in its own mode.
 */
function hisAttachment(row: Record<string, unknown>): Record<string, unknown> | null {
  if (row.type !== 'attachment' || row.isSidechain === true) return null;
  const attachment = object(row.attachment);
  if (attachment?.type !== 'queued_command' || attachment.commandMode !== 'prompt') return null;
  const origin = object(attachment.origin);
  if (origin ? origin.kind !== 'human' : attachment.humanTurn !== true) return null;
  const prompt = attachment.prompt;
  if (typeof prompt !== 'string' && !Array.isArray(prompt)) return null;
  return notHis(userWords(prompt)) ? null : attachment;
}

/** The words of a `queued_command` attachment that is not his (another lane's message, a monitor event), or null. */
function otherAttachment(row: Record<string, unknown>): string | null {
  if (row.type !== 'attachment' || row.isSidechain === true) return null;
  const attachment = object(row.attachment);
  if (attachment?.type !== 'queued_command') return null;
  const words = userWords(attachment.prompt);
  return words.trim() !== '' && notHis(words) ? words : null;
}

/**
 * IS THIS USER ROW HIS OWN MESSAGE? The CLI marks a typed or queued message `promptSource` typed or queued and its
 * origin human (measured on this estate's transcripts, 5 Oct 2026: 15 typed, 1 queued, 103 task notifications marked
 * system). An older CLI wrote neither field, so without them a row is his when it is not meta, carries words, and does
 * not open with the CLI's own markup (`<task-notification>`, `<command-name>`, a local command's output).
 */
export function isHumanRow(row: Record<string, unknown>): boolean {
  if (row.type !== 'user' || row.isMeta === true || row.isSidechain === true) return false;
  /* The CLI's own summary of a conversation it compacted ("This session is being continued from a previous
   * conversation that ran out of context ..."), written as a user row with neither mark: never his (petrel,
   * 9 Oct 2026, drawn as his bubble). */
  if (row.isCompactSummary === true) return false;
  const message = object(row.message);
  if (!message || hasToolResult(message.content)) return false;
  const words = userWords(message.content).trim();
  if (words === '' && Array.isArray(message.content) && message.content.some((item) => object(item)?.type === 'image')) {
    /* A picture sent with no words: his only by the CLI's own marks, never by shape. */
    const origin = object(row.origin);
    return origin?.kind === 'human' || row.promptSource === 'typed' || row.promptSource === 'queued';
  }
  if (words === '' || words.startsWith('[Request interrupted')) return false;
  

  if (notHisMessage(words, '', null) !== null || estateStart(row, words)) return false;
  const origin = object(row.origin);
  if (origin && typeof origin.kind === 'string') return origin.kind === 'human';
  if (typeof row.promptSource === 'string') return row.promptSource === 'typed' || row.promptSource === 'queued';
  if (typeof row.turnOrigin === 'string') return row.turnOrigin === 'human';
  return !words.startsWith('<') && !words.startsWith('Caveat:');
}

/** The question an AskUserQuestion call puts, read from its own input; null when the input is not one. */
function askFrom(input: unknown): { question: string; options: string[] } | null {
  const fields = object(input);
  const questions = Array.isArray(fields?.questions) ? fields!.questions as unknown[] : [];
  const first = object(questions[0]);
  if (!first || typeof first.question !== 'string' || first.question.trim() === '') return null;
  const options = (Array.isArray(first.options) ? first.options as unknown[] : [])
    .map((option) => {
      const o = object(option);
      return typeof o?.label === 'string' ? o.label.trim() : typeof option === 'string' ? option.trim() : '';
    })
    .filter((label) => label !== '');
  return { question: first.question.trim(), options };
}

/* ------------------------------------------------------------------------------------------------
 * THE SCAN, line by line
 * --------------------------------------------------------------------------------------------- */

interface TurnScan {
  key: string;
  you: ChatYou | null;
  /** The message from another lane that opened this turn, or null. */
  cross: ChatCross | null;
  /** The next turn's opener, kept past the retention cap; undefined until that turn has been read. */
  nextCross?: ChatCross | null;
  /** What the scanner emitted for this turn so far (it empties its own state at each end of a run). */
  done: ChatContentBlock[];
  scan: TranscriptScanState;
  /** AskUserQuestion calls in this turn with no result yet, by tool id. */
  asks: Map<string, { question: string; options: string[]; at: number | null }>;
  /** The questions of this turn he has answered, in order. */
  answered: ChatAnswered[];
  opener: ChatOpener;
  /** Other lanes' messages and monitor events this turn took in, and the words of each, so each counts once. */
  lanes: ChatLaneNote[];
  events: ChatEvent[];
  noted: Set<string>;
  startedAt: number | null;
  endedAt: number | null;
  workedMs: number | null;
  /** Where in `done` a new run began inside this turn (a task notification the agent answered on its own), so the
   *  reply of one run never runs on into the next. */
  breaks: number[];
  /** The scan's line count when the line that opened this turn was read, so a reader can tell which of the lines it
   *  fed came before the first turn of his (lib/laneChatFollow keeps those to join an earlier read to). */
  openSeq: number;
  /** When each block of `[...done, ...scan.content]` first appeared, by its place in that order, so a step knows when
   *  it began. The scanner only ever appends, replaces in place, or moves its pending blocks onto `done` in order. */
  times: Array<number | null>;
  /** His message was taken in while the lane worked (the CLI's queued_command row), so the run it belongs to began
   *  before it, and the CLI's count of that run's length is not this turn's. */
  midRun: boolean;
  /** The words and stamp of the row that opened a turn of his, as the CLI wrote them: what {@link laneChatModel} asks
   *  the records about (lib/chatProvenance). */
  raw?: { words: string; at: number | null };
  /** Set only on the copy {@link resolvedTurns} makes of a turn no record of his proves. */
  machine?: ChatMachine | null;
  /** The turn was opened by a resume or handoff prompt (the estate's successor and seed lines, the box's handoff watch) or
   *  by a timer's fire: a turn that never counts as a latest update ({@link updateWorthy}). */
  quiet: boolean;
  /** His further messages taken in while this run was at work ({@link ChatTurn.also}), with the words and stamp of each
   *  row as the CLI wrote them, for the records to judge one by one. */
  also: Array<{ you: ChatYou; raw: { words: string; at: number | null }; seq: number }>;
  /** The CLI's own error row that ended this run ({@link ChatTurn.refused}), or null. */
  refused: ChatRefusal | null;
  /** The CLI's own count of the run that ended in this turn, whoever opened it, or null ({@link joinRuns}). */
  runMs: number | null;
}

export interface ChatScanState {
  turns: TurnScan[];
  /** The REPL calls whose own step stands in until the calls their code made arrive, each with the turn it was made in,
   *  and the burst being read now (Code Mode: the inner calls are written afterwards, in a burst that names its own
   *  REPL call, and belong to that call's turn whatever came between). */
  repl: ReplTrack<TurnScan>;
  /** The last real stop: true after an end of turn, false once anything starts work again. */
  ended: boolean;
  /** The last assistant row was the CLI's own synthetic one. */
  synthetic: boolean;
  /** Lines read, so a key stays unique across the whole read. */
  seq: number;
  /** The task list by its own ids, in the order the tasks were made. */
  tasks: Map<string, TaskNote>;
  /** TaskCreate calls waiting for the result that names their id. */
  creating: Map<string, { words: string; doing: string | null; at: number | null; turn: string; by?: number | null }>;
  

  queue: QueueEntry[];
  /** The entry of his the last dequeue marked taken, until the next prompt row says whether it was his. */
  dequeued: QueueEntry | null;
  /** The words of the lane's own scheduled prompts (CronCreate, a timer's fire), so their enqueue is never his. */
  scheduled: Set<string>;
  /** His messages read so far, newest last, at most {@link HEARD_KEPT}. */
  heard: ChatHeard[];
  /** The messages the agent took in between two steps and when each was taken in, by their words, so a turn of his
   *  starts when his message was taken in. The CLI takes in several at one step's end (his and a watch's events, the
   *  steward's transcript of 18 Oct 2026, rows 941 to 951), so each is held by its own words. */
  absorbed: Map<string, number | null>;
  /** Put before a key made from the line count, so the turns of an earlier read joined to this one never share one. */
  keyBase: string;
  /** The scan let its oldest turns go ({@link TURNS_HELD}), so what it holds no longer runs on from what lies before. */
  trimmed: boolean;
}

/** One entry of the CLI's queue as its rows said it. */
interface QueueEntry {
  content: string;
  his: boolean;
  at: number | null;
  seq: number;
  taken: boolean;
  /** What took it in: the remove of a take between two steps, or the dequeue at a turn's end. */
  by?: 'remove' | 'dequeue';
}

/** One task as the transcript set it, with the facts the Now card reads: its present words, when it was made and in
 *  which turn, and when it moved to in progress and to completed. */
interface TaskNote {
  words: string;
  status: string;
  doing: string | null;
  createdAt: number | null;
  turn: string;
  doingAt: number | null;
  doneAt: number | null;
  /** The time the task is promised by, from its own `metadata.by` (an ISO stamp or ms), or null when it names none. */
  by?: number | null;
}

/** A task's promised time, from the call's own `metadata.by`: an ISO stamp or ms since the epoch, else null. */
function promisedBy(input: Record<string, unknown>): number | null {
  const meta = object(input.metadata);
  const by = meta?.by;
  if (typeof by === 'number' && Number.isFinite(by) && by > 0) return by;
  if (typeof by === 'string' && by.trim() !== '') {
    const at = Date.parse(by.trim());
    return Number.isFinite(at) ? at : null;
  }
  return null;
}

function newTurn(
  key: string, you: ChatYou | null, at: number | null, seq: number, cross: ChatCross | null = null,
): TurnScan {
  /* The estate's own seed or resume brief starts a run the lane makes itself, as it always did; it is drawn as its line. */
  const estate = cross !== null && cross.named && cross.from === ESTATE_NAME;
  const opener: ChatOpener = you !== null ? 'you' : cross !== null && !estate ? 'lane' : 'self';
  const lanes: ChatLaneNote[] = cross === null ? [] : [{
    key: cross.key, from: cross.from, named: cross.named, at: cross.at, title: cross.title, body: cross.body, text: cross.text,
  }];
  return {
    key, you, cross, done: [], scan: chatScan(), asks: new Map(), answered: [], opener, lanes, events: [],
    noted: new Set(), startedAt: you?.at ?? at, endedAt: null, workedMs: null, breaks: [], times: [], openSeq: seq,
    midRun: false, also: [], refused: null, runMs: null,
    /* OPENER TEST (a), resume or handoff: the prompt is one the estate or the box's handoff watch typed, which
     * notHisMessage reads as a NAMED cross note (ESTATE_NAME via estateLine / estateStart, LEAD_NAME via LEAD_PROMPT);
     * another lane's mail is never named, so mail stays eligible. */
    quiet: cross !== null && cross.named,
  };
}



function openTurn(state: ChatScanState, turn: TurnScan): void {
  const before = state.turns[state.turns.length - 1];
  if (before !== undefined) before.nextCross = turn.cross;
  if (before !== undefined && before.endedAt === null && turn.startedAt !== null) before.endedAt = turn.startedAt;
  state.turns.push(turn);
  holdTurns(state);
}

/** Count another lane's message or a monitor event on this turn, once by its words. */
function noteTraffic(turn: TurnScan, text: string, key: string, at: number | null): void {
  const once = sayKey(queueText(text));
  if (once === '' || turn.noted.has(once)) return;
  const event = taskNotice(text);
  if (event !== null) {
    turn.noted.add(once);
    turn.events.push({ key, at, summary: event });
    return;
  }
  const note = laneNote(queueText(text), key, at);
  if (note === null) return;
  turn.noted.add(once);
  if (turn.lanes.some((n) => n.from === note.from && n.title === note.title && n.body === note.body)) return;
  turn.lanes.push(note);
}

export function freshChatScan(keyBase = ''): ChatScanState {
  return {
    turns: [], repl: freshReplTrack<TurnScan>(), ended: true, synthetic: false, seq: 0, tasks: new Map(), creating: new Map(), queue: [], dequeued: null,
    scheduled: new Set(), heard: [], absorbed: new Map(), keyBase, trimmed: false,
  };
}

function current(state: ChatScanState, at: number | null): TurnScan {
  const last = state.turns[state.turns.length - 1];
  if (last) return last;
  const turn = newTurn(`t${state.keyBase}${state.seq}`, null, at, state.seq);
  state.turns.push(turn);
  return turn;
}



function holdTurns(state: ChatScanState): void {
  if (state.turns.length <= TURNS_HELD) return;
  /* A history join can supply a next opener that openTurn never saw. Keep it before any turn is dropped. */
  state.turns.forEach((turn, i) => {
    if (turn.nextCross === undefined && i + 1 < state.turns.length) turn.nextCross = state.turns[i + 1].cross;
  });
  state.turns = dropNotHis(state.turns, state.turns.length - TURNS_HELD);
  if (state.turns.length <= TURNS_HELD) return;
  state.turns.splice(0, state.turns.length - TURNS_HELD);
  state.trimmed = true;
}

/** Up to `over` of the turns with no message of his taken out, oldest first, never the newest turn. */
function dropNotHis<T extends { you: unknown }>(turns: T[], over: number): T[] {
  const last = turns.length - 1;
  let left = over;
  return turns.filter((turn, i) => {
    if (left > 0 && i < last && turn.you === null) {
      left -= 1;
      return false;
    }
    return true;
  });
}

/** A turn of his, or a message from another lane: the turns a read back counts from. */
function opensTurn(turn: TurnScan): boolean {
  return turn.you !== null || turn.cross !== null;
}

/** How many turns of his the scan holds that the chat draws ({@link chatShows}), so a read back goes on until the chat
 *  holds as many as it shows. */
export function hisTurnsHeld(state: ChatScanState): number {
  return state.turns.reduce((n, turn) => n + (chatShows(turn) === 'turn' ? 1 : 0), 0);
}

/**
 * WHERE THE FIRST TURN OF HIS (or another lane's message) OPENED among the lines fed since the scan's line count was
 * `seq0`: its index in those lines, or null when none of them opened one. The lines before it are the tail of a turn
 * whose start this read does not hold.
 */
export function firstTurnLine(state: ChatScanState, seq0: number): number | null {
  const turn = state.turns.find((t) => opensTurn(t) && t.openSeq > seq0);
  return turn === undefined ? null : turn.openSeq - seq0 - 1;
}

/**
 * JOIN AN EARLIER READ BEFORE THIS SCAN (history on open, 6 Oct 2026). `earlier` was fed the bytes before this scan's
 * first whole line and then the lines of this scan that came before its first turn of his, so its last turn runs on
 * exactly into that turn: the earlier turns take the place of this scan's opening part turn. Everything else this scan
 * knows (the task list and the CLI's queue) is the later read's and stays. The run state follows the newest opener
 * only when the recovered bytes belong to the live transcript, never an earlier session.
 */
export function joinEarlier(state: ChatScanState, earlier: ChatScanState, liveTranscript = false): void {
  const first = state.turns.findIndex(opensTurn);
  /* Evals' K32 hub check of 2 Nov 2026 20:34Z: CLI 2.1.316's api-request-shape line can fill the 64 KB tail before
   * any reply. The walk recovers his row, but the tail alone still has the empty scan's default ended state. With no
   * later opener, earlier has replayed through the tail, so its run state belongs to the recovered turn too. */
  if (liveTranscript && first === -1) {
    state.ended = earlier.ended;
  }
  state.turns = joinRuns(earlier.turns, earlier.ended, first === -1 ? [] : state.turns.slice(first));
  if (earlier.trimmed) state.trimmed = true;
  holdTurns(state);
  state.heard = [...earlier.heard, ...state.heard];
  if (state.heard.length > HEARD_KEPT) state.heard.splice(0, state.heard.length - HEARD_KEPT);
}



export function joinBefore(state: ChatScanState, earlier: ChatScanState): void {
  /* Unread bytes lie between the two, so a run cannot be proved to run on across them: never joined here. */
  state.turns = [...earlier.turns, ...state.turns];
  if (earlier.trimmed) state.trimmed = true;
  holdTurns(state);
  state.heard = [...earlier.heard, ...state.heard];
  if (state.heard.length > HEARD_KEPT) state.heard.splice(0, state.heard.length - HEARD_KEPT);
}



function joinRuns(earlier: TurnScan[], earlierEnded: boolean, later: TurnScan[]): TurnScan[] {
  const open = earlier[earlier.length - 1];
  const next = later[0];
  if (open === undefined || next === undefined || earlierEnded || open.you === null || open.endedAt !== null
    || next.you === null || !next.midRun) return [...earlier, ...later];
  const offset = open.done.length + open.scan.content.length;
  open.done.push(...open.scan.content, ...next.done);
  open.scan = next.scan;
  open.breaks.push(...next.breaks.map((at) => at + offset));
  const head = open.times.slice(0, offset);
  while (head.length < offset) head.push(null);
  open.times = [...head, ...next.times];
  open.also.push({ you: next.you, raw: next.raw ?? { words: next.you.text, at: next.you.at }, seq: next.openSeq }, ...next.also);
  next.asks.forEach((ask, id) => open.asks.set(id, ask));
  open.answered.push(...next.answered);
  open.lanes.push(...next.lanes.filter((note) => !open.lanes.some((n) => n.key === note.key)));
  open.events.push(...next.events);
  open.endedAt = next.endedAt;
  /* The CLI's count of the run is this ask's when his message opened the run (as one read keeps it). */
  open.workedMs = open.midRun ? null : next.runMs;
  open.runMs = next.runMs;
  open.refused = next.refused;
  open.nextCross = next.nextCross;
  trim(open);
  return [...earlier, ...later.slice(1)];
}

function trim(turn: TurnScan): void {
  if (turn.done.length > TURN_BLOCKS_KEPT) {
    const cut = turn.done.length - TURN_BLOCKS_KEPT;
    turn.done = turn.done.slice(cut);
    turn.breaks = turn.breaks.map((at) => at - cut).filter((at) => at > 0);
    turn.times.splice(0, cut);
  }
  if (turn.scan.content.length > TURN_BLOCKS_KEPT) {
    const cut = turn.scan.content.length - TURN_BLOCKS_KEPT;
    turn.scan.content = turn.scan.content.slice(cut);
    turn.times.splice(turn.done.length, cut);
  }
}

/** Stamp every block that appeared with this line with the line's own time, and forget the times of any the scanner
 *  dropped (a loop's own control turn, which it hides whole). */
function noteTimes(turn: TurnScan, at: number | null): void {
  const total = turn.done.length + turn.scan.content.length;
  if (turn.times.length > total) turn.times.length = total;
  while (turn.times.length < total) turn.times.push(at);
}

/* THE TASK LIST, as the terminal draws it under the prompt. TaskCreate names a task and its result names its id
 * ("Task #3 created successfully"); TaskUpdate moves one by id; TodoWrite, the older tool, writes the whole list at
 * once. A transcript opened part way through a session holds only what it saw, so the list may be short; it is never
 * guessed at. */
const TASK_CREATED = /Task #(\w+) created/;

/** A task's present words (activeForm), trimmed, or null. */
function activeForm(input: Record<string, unknown>): string | null {
  return typeof input.activeForm === 'string' && input.activeForm.trim() !== '' ? input.activeForm.trim() : null;
}

/** A task moved to a status at a time: the moment it went in progress and the moment it was completed are kept. */
function moved(task: TaskNote, status: string, at: number | null): TaskNote {
  return {
    ...task,
    status,
    doingAt: status === 'in_progress' && task.status !== 'in_progress' ? at : task.doingAt,
    doneAt: status === 'completed' && task.status !== 'completed' ? at : task.doneAt,
  };
}

function noteTaskCall(state: ChatScanState, block: Record<string, unknown>, at: number | null, turn: string): void {
  const input = object(block.input);
  if (!input) return;
  if (block.name === 'TaskCreate' && typeof block.id === 'string' && typeof input.subject === 'string') {
    state.creating.set(block.id, { words: input.subject.trim(), doing: activeForm(input), at, turn, by: promisedBy(input) });
  } else if (block.name === 'TaskUpdate' && (typeof input.taskId === 'string' || typeof input.taskId === 'number')) {
    const id = String(input.taskId);
    const task = state.tasks.get(id);
    if (input.status === 'deleted') {
      state.tasks.delete(id);
      return;
    }
    const words = typeof input.subject === 'string' && input.subject.trim() !== '' ? input.subject.trim() : task?.words;
    if (words === undefined) return;
    const base: TaskNote = task ?? { words, status: 'pending', doing: null, createdAt: at, turn, doingAt: null, doneAt: null };
    const next = moved({ ...base, words, doing: activeForm(input) ?? base.doing, by: promisedBy(input) ?? base.by ?? null }, typeof input.status === 'string' ? input.status : base.status, at);
    state.tasks.set(id, next);
  } else if (block.name === 'TodoWrite' && Array.isArray(input.todos)) {
    /* The older tool writes the whole list at once: a task it listed before keeps when it was made and moved. */
    const before = new Map([...state.tasks.values()].map((task) => [task.words, task]));
    state.tasks = new Map();
    (input.todos as unknown[]).forEach((item, i) => {
      const todo = object(item);
      if (todo && typeof todo.content === 'string' && todo.content.trim() !== '') {
        const words = todo.content.trim();
        const was = before.get(words) ?? { words, status: 'pending', doing: null, createdAt: at, turn, doingAt: null, doneAt: null };
        const status = typeof todo.status === 'string' ? todo.status : 'pending';
        state.tasks.set(`todo${i}`, moved({ ...was, doing: activeForm(todo) ?? was.doing }, status, at));
      }
    });
  }
}

/** A turn's own transcript scan; the chat keeps the REPL steps itself, across the scans a turn goes through. */
function chatScan(): TranscriptScanState {
  const scan = freshTranscriptScan(true);
  scan.trackRepl = false;
  return scan;
}

/** Take the step a REPL call stood in with out of its turn, whether the scan still holds it or it moved into done. */
function dropReplStep(turn: TurnScan, id: string): void {
  const gone = (block: ChatContentBlock): boolean => block.kind === 'step' && block.toolId === id;
  turn.scan.content = turn.scan.content.filter((block) => !gone(block));
  for (let i = turn.done.length - 1; i >= 0; i--) {
    if (!gone(turn.done[i])) continue;
    turn.done.splice(i, 1);
    turn.breaks = turn.breaks.map((b) => (b > i ? b - 1 : b));
  }
}

/**
 * WHAT A RESULT SAYS WHEN THE ROW'S OWN CONTENT IS EMPTY. A call made from code is answered by a companion row whose
 * tool_result content is "" and whose real result sits only in the row's toolUseResult (a task's id, an answer).
 */
function resultWords(content: unknown, row: Record<string, unknown>): unknown {
  const text = typeof content === 'string' ? content : userWords(content);
  if (text.trim() !== '') return content;
  const result = row.toolUseResult;
  if (typeof result === 'string') return result;
  const made = object(result);
  if (made === null) return content;
  const task = object(made.task);
  if (task !== null && (typeof task.id === 'string' || typeof task.id === 'number')) return `Task #${task.id} created successfully`;
  const answers = object(made.answers);
  if (answers !== null) {
    return Object.entries(answers).map(([question, label]) => `"${question}"="${typeof label === 'string' ? label : ''}"`).join(', ');
  }
  return content;
}

function noteTaskResult(state: ChatScanState, toolUseId: string, content: unknown): void {
  const made = state.creating.get(toolUseId);
  if (made === undefined) return;
  state.creating.delete(toolUseId);
  const text = typeof content === 'string' ? content : userWords(content);
  const id = TASK_CREATED.exec(text)?.[1];
  if (id !== undefined) {
    state.tasks.set(id, {
      words: made.words, status: 'pending', doing: made.doing, createdAt: made.at, turn: made.turn, doingAt: null, doneAt: null,
      by: made.by ?? null,
    });
  }
}

/** The option an answer names, counted from 1: the CLI records it as "<question>"="<label>". Null when none. */
function chosenOption(options: readonly string[], content: unknown): number | null {
  const text = typeof content === 'string' ? content : userWords(content);
  const exact = options.findIndex((label) => text.includes(`="${label}"`));
  if (exact !== -1) return exact + 1;
  const loose = options.findIndex((label) => label !== '' && text.includes(label));
  return loose === -1 ? null : loose + 1;
}

/**
 * READ WHOLE JSONL LINES INTO THE SCAN. A malformed line costs only itself. His message opens a new turn; everything
 * else goes to the scanner for the turn it belongs to, and the few facts the scanner does not keep are noted beside it.
 */
export function feedChatLines(state: ChatScanState, lines: readonly string[]): void {
  for (const line of lines) {
    state.seq += 1;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const row = object(parsed);
    if (!row) continue;
    const at = stamp(row);
    const rowKey = typeof row.uuid === 'string' ? row.uuid : `${state.keyBase}${state.seq}`;

    if (row.type === 'queue-operation') noteQueue(state, row, at);
    /* A code run's settled event (its queued row, its poll_events row) names the REPL call the next burst belongs to. */
    noteReplEvent(state.repl, row);

    /* A MESSAGE FROM ANOTHER LANE OR SESSION opens the agent's next run as his message would, but it is not his: it
     * opens a turn with no "you", is counted on that turn, and is never among the messages his sends look for. */
    

    const woke = wokeHisWords(row);
    if (woke === null && row.type === 'user' && row.isMeta !== true && row.isSidechain !== true) {
      const content = object(row.message)?.content;
      if (!hasToolResult(content)) {
        const words = userWords(content);
        let cross = laneCross(words, `x${rowKey}`, at);
        if (cross === null && estateStart(row, words)) {
          const said = words.trim();
          cross = { key: `x${rowKey}`, from: ESTATE_NAME, to: null, at, title: firstWords(said), body: '', named: true, text: said };
        }
        if (cross !== null) {
          notHisPrompt(state, words);
          const opened = newTurn(cross.key, null, at, state.seq, cross);
          opened.noted.add(sayKey(queueText(words)));
          openTurn(state, opened);
          state.ended = false;
          state.synthetic = false;
          continue;
        }
      }
    }

    const absorbed = woke === null ? hisAttachment(row) : null;
    if (woke !== null || isHumanRow(row) || absorbed !== null) {
      /* His message: a "user" row, or the attachment row of one taken in while the agent worked, which holds the same
       * words and pictures in its prompt and is stamped with the time it was queued (flow audit, build item 1). */
      const content = woke ?? (absorbed !== null ? absorbed.prompt : object(row.message)?.content);
      const said = hisMessage(userWords(content));
      const key = `u${rowKey}`;
      const images = userPictures(content, key);
      const match = sayKey(userWords(content));
      const you: ChatYou = { kind: 'you', key, text: said.text, at, images, replyTo: said.replyTo, note: said.note };
      

      const open = state.turns[state.turns.length - 1];
      if (absorbed !== null && !state.ended && open !== undefined && open.you !== null && open.endedAt === null) {
        open.also.push({ you, raw: { words: userWords(content), at }, seq: state.seq });
        state.absorbed.delete(match);
        takeOut(state, match);
        state.heard.push({ key, match, at });
        if (state.heard.length > HEARD_KEPT) state.heard.splice(0, state.heard.length - HEARD_KEPT);
        state.synthetic = false;
        continue;
      }
      const turn = newTurn(key, you, at, state.seq);
      turn.raw = { words: userWords(content), at };
      /* TAKEN IN MID RUN: his row carries the time he sent it, and his turn starts when the lane took it in (its remove
       * row, read before it), the row where the lane's reply to it can first begin. */
      if (absorbed !== null) {
        turn.midRun = true;
        const takenAt = state.absorbed.get(match);
        if (takenAt !== undefined && takenAt !== null) turn.startedAt = takenAt;
      }
      state.absorbed.delete(match);
      openTurn(state, turn);
       
      takeOut(state, match);
      state.heard.push({ key, match, at });
      if (state.heard.length > HEARD_KEPT) state.heard.splice(0, state.heard.length - HEARD_KEPT);
      state.ended = false;
      state.synthetic = false;
      continue;
    }

    let turn = current(state, at);
    /* A CALL MADE FROM CODE belongs to the turn of its REPL call, whatever rows came between (his message, a task
     * notice). The first row of a burst takes away the stand in step of the REPL call the burst names, and only that
     * one's; a burst no link names takes nothing away and draws in the turn it lands in. */
    const fromCodeRow = isCodeCall(row);
    if (fromCodeRow || (row.type === 'user' && row.turnCompanion === true)) {
      if (fromCodeRow && state.repl.burst === null) {
        const own = beginReplBurst(state.repl, row, turn);
        if (own !== null) dropReplStep(own.where, own.id);
      }
      const into = state.repl.burst?.where;
      if (into !== undefined && state.turns.includes(into)) turn = into;
    } else if (row.type === 'assistant') {
      /* The model spoke: a code run that settled with no burst keeps its REPL step. The CLI's own notice only ends a burst. */
      if (object(row.message)?.model === '<synthetic>') endReplBurst(state.repl); else noteModelSpoke(state.repl);
    } else if (row.type === 'user' || row.type === 'system') {
      endReplBurst(state.repl);
    }
    /* ANOTHER LANE'S MESSAGE OR A MONITOR EVENT TAKEN IN MID TURN: counted on the turn, never drawn as a row. */
    const other = otherAttachment(row);
    if (other !== null) noteTraffic(turn, other, `n${rowKey}`, at);

    /* A RUN THE LANE STARTS ITSELF once its last one ended (an event, a timer, the estate's relay line) is a turn of its
     * own, so its reply never stands in for the answer he was given; within an open turn it only breaks the run. */
    const selfTurn = (): void => {
      if (!state.ended || !hasContent(turn)) return;
      turn = newTurn(`s${rowKey}`, null, at, state.seq);
      openTurn(state, turn);
    };
    /* OPENER TEST (a), timer: a scheduled_task_fire row, or a prompt whose words the lane scheduled itself (CronCreate's
     * prompt or a timer's meta prompt, state.scheduled), opens a quiet turn. */
    const quietTurn = (): void => {
      const before = turn;
      selfTurn();
      if (turn !== before) turn.quiet = true;
    };

    if (row.type === 'assistant') {
      const message = object(row.message);
      /* A CALL MADE FROM CODE (Code Mode) is written as a virtual "<synthetic>" row: it is the lane's own real call. */
      const fromCode = isCodeCall(row);
      if (message?.model === '<synthetic>' && !fromCode) {
        state.synthetic = true;
        

        const cause = refusalOf(row, message);
        if (cause !== null) {
          turn.refused = { cause, at, reached: turn.done.length + turn.scan.content.length > 0 };
          state.ended = true;
          if (at !== null) turn.endedAt = at;
        }
        continue;
      }
      state.synthetic = false;
      /* A real row after an error row: the run went on, so the error did not end it. */
      if (turn.refused !== null) turn.refused = null;
      if (turn.startedAt === null) turn.startedAt = at;
      answered(state);
      for (const value of Array.isArray(message?.content) ? message!.content as unknown[] : []) {
        const block = object(value);
        if (block?.type === 'tool_use' && block.name === 'CronCreate') scheduledPrompt(state, object(block.input)?.prompt);
        if (block?.type === 'tool_use' && block.name === 'AskUserQuestion' && typeof block.id === 'string') {
          const ask = askFrom(block.input);
          if (ask) turn.asks.set(block.id, { ...ask, at });
        }
        if (block?.type === 'tool_use' && block.name === 'REPL' && typeof block.id === 'string') noteReplCall(state.repl, block.id, turn);
        if (block?.type === 'tool_use') noteTaskCall(state, block, at, turn.key);
      }
      const stop = message?.stop_reason;
      /* A THINKING ROW IS NOT THE END (Claude Code 2.1.317, found 3 Nov 2026): the CLI writes each content block as its
       * own row and stamps stop_reason end_turn on the thinking row too, before the reply's text row follows. Taken as
       * the end, the chat drew "No reply in words" for about 3 s ahead of every reply. So a row whose blocks are all
       * thinking never ends the turn; the text or tool row after it does. */
      const blocks = Array.isArray(message?.content) ? message!.content as unknown[] : [];
      const onlyThinking = blocks.length > 0 && blocks.every((value) => {
        const type = object(value)?.type;
        return type === 'thinking' || type === 'redacted_thinking';
      });
      /* A VIRTUAL ROW'S stop_sequence IS NOT THE END OF THE RUN: the CLI stamps it on every call it writes for code, in a
       * burst after the REPL row, and the run goes on. It leaves the open or ended state as it found it. */
      if (!fromCode) {
        state.ended = (stop === 'end_turn' || stop === 'stop_sequence') && !onlyThinking;
        if (state.ended) turn.endedAt = at;
      }
    } else if (row.type === 'user') {
      const message = object(row.message);
      if (hasToolResult(message?.content)) {
        for (const value of message!.content as unknown[]) {
          const block = object(value);
          if (block?.type === 'tool_result' && typeof block.tool_use_id === 'string') {
            noteReplResult(state.repl, block.tool_use_id, block.content, row);
            const ask = turn.asks.get(block.tool_use_id);
            if (ask !== undefined) {
              turn.answered.push({
                kind: 'answered', key: `answered:${block.tool_use_id}`, question: ask.question, options: ask.options,
                chosen: chosenOption(ask.options, resultWords(block.content, row)), askedAt: ask.at, at,
              });
            }
            turn.asks.delete(block.tool_use_id);
            noteTaskResult(state, block.tool_use_id, resultWords(block.content, row));
          }
        }
        /* The answer to a call made from code is written beside the burst and says nothing of the run's state. */
        if (row.turnCompanion !== true) state.ended = false;
      } else if (row.isMeta === true) {
        notePictureSources(turn, userWords(message?.content), state.heard);
        /* A timer's own prompt, written meta when it fires (with its task's id, or the very words the last dequeue
         * took): whatever the queue held of it is out, and those words are never his. */
        const meta = userWords(message?.content);
        if (typeof row.scheduledTaskId === 'string'
          || (state.dequeued !== null && sayKey(state.dequeued.content) === sayKey(meta))) {
          scheduledPrompt(state, meta);
          /* The dequeue took the timer's prompt, not one of his: his is queued again. */
          notHisPrompt(state, meta);
        }
      } else {
        const words = userWords(message?.content).trim();
        /* An interrupt ends the run; a task notification or any other prompt the CLI made starts one, and what the
         * last run said is closed off from what this one will say. */
        const interrupt = words.startsWith('[Request interrupted');
        if (!interrupt) {
          notHisPrompt(state, words);
          if (state.ended && hasContent(turn)) {
            if (state.scheduled.has(sayKey(words))) quietTurn(); else selfTurn();
          } else {
            if (turn.startedAt === null) turn.startedAt = at;
            turn.done.push(...turn.scan.content);
            turn.scan = chatScan();
            if (turn.done.length > 0 && turn.breaks[turn.breaks.length - 1] !== turn.done.length) turn.breaks.push(turn.done.length);
          }
          noteTraffic(turn, words, `n${rowKey}`, at);
        }
        state.ended = interrupt;
      }
    } else if (row.type === 'system' && row.subtype === 'turn_duration') {
      state.ended = true;
      if (at !== null) turn.endedAt = at;
      if (typeof row.durationMs === 'number' && Number.isFinite(row.durationMs)) {
        turn.runMs = row.durationMs;
        if (!turn.midRun) turn.workedMs = row.durationMs;
      }
    } else if (row.type === 'system' && row.subtype === 'scheduled_task_fire') {
      /* A TIMER FIRES: the lane starts a run of its own. Its prompt row is meta and its queue rows cancel out, so it is
       * never his message and never in the queue: the fire names its prompt, which leaves the queue here and is never
       * read as his again. */
      scheduledPrompt(state, row.prompt);
      quietTurn();
      state.ended = false;
    }
    turn.done.push(...scanTranscriptLines([line], turn.scan).flatMap((emitted) => emitted.content));
    if (row.type === 'assistant') noteWatches(turn, row);
    noteTimes(turn, at);
    trim(turn);
  }
}

/** An error row's words as an older CLI wrote them with no fields: its usage limit, its sign in and its API errors. */
const ERROR_WORDS = /^(?:API Error\b|Please run \/login\b|Login (?:expired|reached its time limit)\b|You've hit your \w+ limit\b|Claude AI usage limit reached\b)/;

/**
 * WHY THE CLI'S OWN ROW ENDED THE RUN ({@link ChatRefusalCause}), or null when the synthetic row is not an error. The
 * row's own fields decide; its words decide only for an older CLI that wrote none. Never a raw word of the row is kept.
 */
export function refusalOf(row: Record<string, unknown>, message: Record<string, unknown> | null): ChatRefusalCause | null {
  const text = userWords(message?.content).trim();
  if (row.isApiErrorMessage !== true && !ERROR_WORDS.test(text)) return null;
  const error = typeof row.error === 'string' ? row.error : '';
  const coded = /API Error: (\d{3})\b/.exec(text);
  const status = typeof row.apiErrorStatus === 'number' ? row.apiErrorStatus : coded !== null ? Number(coded[1]) : null;
  if (message?.stop_reason === 'refusal' || /\bsafeguards\b/i.test(text)) return 'safeguards';
  if (error === 'authentication_failed' || status === 401 || status === 403 || /\/login\b/.test(text)) {
    return status === 401 || /\b(?:expired|time limit)\b/i.test(text) ? 'signin' : 'account';
  }
  if (error === 'rate_limit' || status === 429 || /\busage limit\b|\bhit your \w+ limit\b/i.test(text)) {
    return /\bweekly\b/i.test(text) ? 'weekly' : /\bsession\b/i.test(text) ? 'session' : 'limit';
  }
  if (error === 'overloaded' || status === 529 || /\boverloaded\b/i.test(text)) return 'overloaded';
  if (/\bconnection\b/i.test(text)) return 'connection';
  if (error === 'model_not_found' || status === 404) return 'model';
  return 'error';
}

 
export const REFUSAL_WORDS: Record<ChatRefusalCause, string> = {
  account: "Claude refused this agent's account.",
  signin: "This agent's Claude sign in has expired.",
  weekly: "This agent's account has used its weekly limit.",
  session: "This agent's account has used its session limit.",
  limit: "This agent's account has reached a usage limit.",
  overloaded: 'Claude was overloaded.',
  connection: 'The connection to Claude dropped mid reply.',
  safeguards: "Claude's safeguards stopped this session.",
  model: "This agent's model is not open to its account.",
  error: 'Claude answered with an error.',
};



export function refusalLine(turn: Pick<ChatTurn, 'refused' | 'you' | 'also'>): string | null {
  const refused = turn.refused ?? null;
  if (refused === null) return null;
  const why = REFUSAL_WORDS[refused.cause] ?? REFUSAL_WORDS.error;
  if (refused.reached) return `Stopped: ${why}`;
  if (turn.you === null) return `Not delivered: ${why}`;
  const many = (turn.also?.length ?? 0) > 0;
  return `Not delivered: ${why} ${many ? 'Your messages are kept.' : 'Your message is kept.'}`;
}

/** A turn that holds anything: his message, another lane's, or the agent's own blocks. */
function hasContent(turn: TurnScan): boolean {
  return turn.you !== null || turn.cross !== null || turn.done.length + turn.scan.content.length > 0;
}

/**
 * A MESSAGE THAT IS NOT HIS AS A ROW THAT OPENS A TURN: another lane's mail through the hub, with or without its headline
 * and whatever marks the CLI gave the row (it types it with his human origin), a message another session or a teammate
 * sent, the box's handoff watch prompt, the estate's own seed. Null for anything else.
 */
function laneCross(words: string, key: string, at: number | null): ChatCross | null {
  const note = notHisMessage(words, key, at);
  if (note === null) return null;
  const hub = crossLaneMessage(words, key, at);
  return {
    key, from: note.from, to: hub?.to ?? null, at: note.at, title: note.title, body: note.body, named: note.named, text: note.text,
  };
}

/**
 * THE CLI'S QUEUE, AS ITS OWN ROWS SAY IT (CLI 2.1.291, read on this estate's transcripts 6 Oct 2026): `enqueue` adds a
 * message with its words; `remove` takes out the one with those words (taken in between two steps, or handed to the
 * agent); `dequeue` takes out the oldest and carries no words; `popAll` empties it. The scanner still reads every one of
 * these rows for its own loop control, after this.
 */
function noteQueue(state: ChatScanState, row: Record<string, unknown>, at: number | null): void {
  const content = typeof row.content === 'string' ? row.content : '';
  const his = (text: string): boolean => !notHis(text) && !state.scheduled.has(sayKey(text));
  switch (row.operation) {
    case 'enqueue':
      if (content.trim() !== '') state.queue.push({ content, his: his(content), at, seq: state.seq, taken: false });
      break;
    case 'remove': {
      const absorbed = row.reason === 'absorbed_mid_turn';
      let i = state.queue.findIndex((q) => !q.taken && q.content === content);
      if (i === -1) i = state.queue.findIndex((q) => !q.taken && queueText(q.content) === queueText(content));
      

      if (i !== -1 && absorbed && state.queue[i].his) state.queue[i] = { ...state.queue[i], taken: true, by: 'remove' };
      else if (i !== -1) state.queue.splice(i, 1);
      else if (absorbed && content.trim() !== '' && his(content)
        && !state.queue.some((q) => q.taken && queueText(q.content) === queueText(content))) {
        state.queue.push({ content, his: true, at, seq: state.seq, taken: true, by: 'remove' });
      }
      if (absorbed) state.absorbed.set(sayKey(content), at);
      break;
    }
    case 'dequeue': {
      /* A POLL TAKES THE CODE RUN EVENT JUST QUEUED (Code Mode, measured 18 Nov 2026): the CLI queues a code run's event
       * and its Poll call takes it with a dequeue on the very next row (the Poll's result holds that event), so one of
       * his queued before it is not the one taken. */
      const newest = state.queue[state.queue.length - 1];
      if (newest !== undefined && !newest.taken && !newest.his && newest.seq === state.seq - 1
        && REPL_EVENT.test(newest.content.trimStart())) {
        state.queue.pop();
        break;
      }
      /* The CLI's dequeue names nothing and takes its oldest (3,418 of 3,578 read on 8 Oct). One of his stays, taken,
       * until his row comes, so the wait between the take and his row (the hooks run there) never hides it; the next
       * prompt row says whether it was truly his ({@link notHisPrompt}). */
      const i = state.queue.findIndex((q) => !q.taken);
      if (i === -1) break;
      if (state.queue[i].his) {
        state.queue[i] = { ...state.queue[i], taken: true, by: 'dequeue' };
        state.dequeued = state.queue[i];
      } else {
        state.queue.splice(i, 1);
      }
      break;
    }
    case 'popAll':
      state.queue = state.queue.filter((q) => q.taken);
      break;
    default:
      break;
  }
}

/** A row that holds the whole of a long message of his can carry it joined to another (lib/chatEcho, twite 6 Oct). */
const JOINED_MIN = 24;

/** A filename can contain another message. Match file paths in full on both sides. */
export function joinedMessage(row: string, key: string): boolean {
  return key.length >= JOINED_MIN && row.includes(key) && !isFileOnlyMessage(row) && !isFileOnlyMessage(key);
}



function takeOut(state: ChatScanState, match: string): void {
  const exact = state.queue.findIndex((q) => q.his && sayKey(q.content) === match);
  const out = new Set<QueueEntry>(exact === -1 ? [] : [state.queue[exact]]);
  for (const q of state.queue) {
    const key = sayKey(q.content);
    if (q.his && key !== match && joinedMessage(match, key)) out.add(q);
  }
  if (out.size === 0) {
    const oldest = state.queue.find((q) => q.his && q.taken);
    if (oldest !== undefined) {
      const key = sayKey(oldest.content);
      if (!isFileOnlyMessage(key) || (match === '' && isImagePath(key))) out.add(oldest);
    }
  }
  state.queue = state.queue.filter((q) => !out.has(q));
  state.dequeued = null;
}

/**
 * A PROMPT ROW THAT IS NOT HIS (a task notification, another lane's mail). Its own entry leaves the queue; and when the
 * last dequeue had marked one of his taken, the CLI took this one instead, so his is queued again.
 */
function notHisPrompt(state: ChatScanState, words: string): void {
  const marked = state.dequeued;
  state.dequeued = null;
  if (marked === null) return;
  const back = state.queue.indexOf(marked);
  if (back === -1) return;
  state.queue[back] = { ...marked, taken: false, by: undefined };
  const key = sayKey(queueText(words));
  const own = state.queue.findIndex((q) => !q.his && !q.taken && sayKey(queueText(q.content)) === key);
  if (own !== -1) state.queue.splice(own, 1);
}

/** A PROMPT THE LANE SCHEDULED ITSELF (CronCreate's prompt, a timer's fire): never his; its queue entries leave. */
function scheduledPrompt(state: ChatScanState, prompt: unknown): void {
  if (typeof prompt !== 'string' || prompt.trim() === '') return;
  const key = sayKey(prompt);
  state.scheduled.add(key);
  state.queue = state.queue.filter((q) => sayKey(q.content) !== key);
  if (state.dequeued !== null && !state.queue.includes(state.dequeued)) state.dequeued = null;
}

/** THE AGENT ANSWERED: whatever of his it had taken in between two steps has had its row by now (163 of 163 takes on
 *  7 and 8 Oct wrote his row before the agent's next row), so a taken entry left over is let go rather than drawn for
 *  ever. A dequeue's take is not: the CLI writes the dequeue BEFORE the last turn's own closing rows (sales fd170721,
 *  7 Oct, lines 2251 to 2257: the dequeue, two assistant rows of the turn that was ending, then the queued row), so it
 *  waits for the next prompt row, which is his ({@link takeOut}) or puts it back ({@link notHisPrompt}). */
function answered(state: ChatScanState): void {
  if (state.queue.some((q) => q.taken && q.by === 'remove')) state.queue = state.queue.filter((q) => !(q.taken && q.by === 'remove'));
  state.absorbed.clear();
}

/**
 * A WATCH THE AGENT SET UP (Monitor) IS A STEP, in words (deep dive, 6 Oct 2026: a fifth of all its calls drew nothing
 * at all). The seat adapter has no sentence for it, so it is noted here beside the scanner: the call's own description
 * when it is a plain sentence ("Set up a watch on the chat tests"), else the plain true thing, "Set up a watch".
 */
function noteWatches(turn: TurnScan, row: Record<string, unknown>): void {
  const message = object(row.message);
  for (const value of Array.isArray(message?.content) ? message!.content as unknown[] : []) {
    const block = object(value);
    if (block?.type !== 'tool_use' || block.name !== 'Monitor') continue;
    const input = object(block.input);
    /* A description that opens on the watch itself ("Watch the new install for done or fail") says what is watched
     * after it, so the verb goes: never "Set up a watch on watch the new install" (17 Oct 2026). */
    const described = typeof input?.description === 'string' ? input.description.replace(/^\s*watch(?:es|ing)?\s+/i, '') : null;
    const said = plainSentence(described);
    turn.scan.content.push({
      kind: 'step',
      icon: 'command',
      text: said === null ? WATCH : `${WATCH} on ${lowerFirst(said)}`,
    });
  }
}

/* ------------------------------------------------------------------------------------------------
 * THE WORDS
 * --------------------------------------------------------------------------------------------- */

/** A Monitor call, said plainly. */
const WATCH = 'Set up a watch';

/** What a step says when its own words cannot be shown: the plain true thing, claiming no detail. */
const PLAIN: Record<FlowIcon, string> = {
  command: 'Ran a command',
  skill: 'Used a skill',
  search: 'Searched the files',
  tasks: 'Updated the task list',
  agents: 'Started a helper',
  file: 'Read a file',
  page: 'Read a page',
  failure: 'A step did not finish',
  thought: 'Thought it through',
};

/** One step's words, held to the plain sentence rule: anything with a path, an id, a flag or a symbol in it falls
 *  back to the plain verb for its kind. */
function plainStep(icon: FlowIcon, text: string): string {
  if (/\b(?:Read|Reading|Saving|Saved|Wrote|Changed)\s+\S+\.\w{1,6}\b/.test(text)) return PLAIN.file;
  return plainSentence(text) ?? PLAIN[icon];
}

/**
 * A FILE'S OWN SHORT NAME, OR NOTHING (the lane lead's ruling of 26 Aug 2026, pinned in tests/drawnWordsLaw.test.ts and
 * confirmed for this chat on 6 Oct 2026: "Reading LaneChat.module.css" is allowed, a base name, never a long path). The
 * name is the last part of the path with any upload stamp or hash taken off (lib/plainWords `fileName`), held to the
 * characters a file name is made of; anything else, a name past 60 characters, or no name at all, answers null.
 */
export function shortFileName(path: string): string | null {
  const name = fileName(path);
  if (name === '' || name.length > 60) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(name) || /[\u2013\u2014]/.test(name)) return null;
  return name;
}

/** The live line for reading or saving a file, by its short name, or null when the line is not one. */
function fileActivity(doing: string): string | null {
  const m = /^(Reading|Saving) (.+)$/.exec(doing);
  if (!m) return null;
  const name = shortFileName(m[2]);
  return name === null || name !== m[2] ? null : `${m[1]} ${name}`;
}

function lowerFirst(text: string): string {
  return text.length > 1 && /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

type StepDraft = Omit<ChatStep, 'key'> & { read?: boolean };

/** One block as a step, or null when it is not one. A file read names the file by its short name. */
function blockStep(block: ChatContentBlock, seen: Set<string>, at: number | null): StepDraft | null {
  /* EVERY STEP CARRIES ITS PRESENT (17 Oct 2026): the one live line under the lane's words says the step under way as
   * it happens, "Reading the install log", from the lane's own "Read the install log" (lib/plainWords `doingOf`). */
  const plain = (words: string, failed = false): StepDraft => {
    const doing = doingOf(words);
    return { words, failed, at, doing: doing === words ? null : doing };
  };
  switch (block.kind) {
    case 'agent': {
      if (seen.has(block.agentId)) return null;
      seen.add(block.agentId);
      const task = plainSentence(block.task);
      return plain(task === null || task === 'A worker' ? PLAIN.agents : `Started a helper to ${lowerFirst(task)}`);
    }
    case 'wrote':
      return plain(block.created ? 'Wrote a new file' : 'Changed a file');
    case 'read': {
      const name = shortFileName(block.path);
      return name === null
        ? { ...plain(PLAIN.file), read: true }
        : { words: `Read ${name}`, failed: false, at, doing: `Reading ${name}`, read: true };
    }
    case 'page':
      return plain(PLAIN.page);
    case 'tool-outcome': {
      /* A file call still under way carries its file as a receipt: said as the finished call will be. */
      const receipt = block.outcome.status === 'pending' ? block.receipt : undefined;
      if (receipt?.kind === 'read') return blockStep({ kind: 'read', path: receipt.path }, seen, at);
      if (receipt?.kind === 'wrote') return plain(receipt.created ? 'Wrote a new file' : 'Changed a file');
      const step = flowSteps([block])[0];
      if (!step) return null;
      const words = plainStep(step.icon, step.text);
      return { ...plain(words, step.state === 'failed' || step.state === 'denied'), ...(words === PLAIN.file ? { read: true } : {}) };
    }
    case 'tool-denial':
      return plain('A step was not allowed', true);
    case 'thinking':
      return null;
    default: {
      const step = flowSteps([block])[0];
      if (!step) return null;
      const words = plainStep(step.icon, step.text);
      return { ...plain(words, step.state === 'failed' || step.state === 'denied'), ...(words === PLAIN.file ? { read: true } : {}) };
    }
  }
}

/** `Read a file` four times reads as `Read 4 files`, and so do reads of different files in a row (the newest one's
 *  name stays for the live line); any other line said again in a row reads once with its count. A run keeps the time
 *  its first step began. */
function collapse(steps: StepDraft[]): Array<Omit<ChatStep, 'key'>> {
  const out: Array<StepDraft & { n: number; watch: boolean }> = [];
  for (const step of steps) {
    const last = out[out.length - 1];
    const watch = step.words.startsWith(WATCH);
    const same = last && last.failed === step.failed
      && (last.words === step.words || (last.read && step.read) || (last.watch && watch));
    if (last && same) {
      last.n += 1;
      if (step.read || watch) last.doing = step.doing;
    } else out.push({ ...step, n: 1, watch });
  }
  return out.map(({ n, read, watch, ...step }) => {
    if (n === 1) return step;
    if (read) return { ...step, words: `Read ${n} files` };
    /* Watches set up in a row are one line: "Set up 7 watches" (17 Oct 2026: seven rows of "Set up a watch on ..."). */
    if (watch) return { ...step, words: `Set up ${n} watches` };
    const many: Record<string, string> = {
      [PLAIN.command]: `Ran ${n} commands`,
      'Changed a file': `Changed ${n} files`,
      'Wrote a new file': `Wrote ${n} new files`,
      [PLAIN.page]: `Read ${n} pages`,
    };
    return { ...step, words: many[step.words] ?? `${step.words}, ${n} times` };
  });
}

/** The lead: the first sentence of a reply, when it is short and plain enough to stand as a heading. */
function leadOf(text: string): { lead: string | null; rest: string; runsOn: boolean } {
  const trimmed = text.trim();
  if (/^(?:[#>*|`-]|\d+[.)]\s)/.test(trimmed)) return { lead: null, rest: trimmed, runsOn: false };
  const firstLine = trimmed.split('\n')[0];
  const sentence = /^(.+?[.!?])(?:\s|$)/.exec(firstLine);
  const lead = (sentence ? sentence[1] : firstLine).trim();
  if (lead.length === 0 || lead.length > 120 || /[`*_[\]]/.test(lead)) return { lead: null, rest: trimmed, runsOn: false };
  const after = trimmed.slice(trimmed.indexOf(lead) + lead.length);
  return { lead, rest: after.trim(), runsOn: after.trim() !== '' && !/^[ \t]*\n/.test(after) };
}

/** The blocks of one turn as the rows the chat draws, in the order they happened. */
function rowsOf(turn: TurnScan): ChatRow[] {
  const blocks = [...turn.done, ...turn.scan.content];
  const rows: ChatRow[] = [];
  const seen = new Set<string>();
  let words: string[] = [];
  let parts: ChatSayPart[] = [];
  let steps: StepDraft[] = [];
  let sayAt: number | null | undefined;
  let n = 0;
  const flushWords = (): void => {
    if (words.length > 0) {
      const text = words.join('\n\n').trim();
      if (text !== '') parts.push({ kind: 'words', text });
      words = [];
    }
  };
  const flushSay = (): void => {
    flushWords();
    if (parts.length === 0) return;
    let lead: string | null = null;
    let leadRunsOn = false;
    const first = parts[0];
    if (first.kind === 'words') {
      const split = leadOf(first.text);
      lead = split.lead;
      leadRunsOn = split.lead !== null && split.runsOn;
      parts = split.rest === '' ? parts.slice(1) : [{ kind: 'words', text: split.rest }, ...parts.slice(1)];
    }
    rows.push({ kind: 'say', key: `${turn.key}:s${n += 1}`, lead, leadRunsOn, parts, at: sayAt ?? null });
    parts = [];
    sayAt = undefined;
  };
  const flushSteps = (): void => {
    if (steps.length === 0) return;
    const key = `${turn.key}:p${n += 1}`;
    rows.push({ kind: 'steps', key, steps: collapse(steps).map((step, i) => ({ ...step, key: `${key}:${i}` })) });
    steps = [];
  };
  const breaks = new Set(turn.breaks);
  blocks.forEach((block, index) => {
    if (breaks.has(index)) {
      flushSay();
      flushSteps();
    }
    take(block, turn.times[index] ?? null);
  });
  flushSay();
  flushSteps();
  return rows;

  function take(block: ChatContentBlock, at: number | null): void {
    if (block.kind === 'text') {
      flushSteps();
      if (sayAt === undefined) sayAt = at;
      words.push(block.text);
      return;
    }
    if (block.kind === 'delivered') {
      flushSteps();
      if (sayAt === undefined) sayAt = at;
      flushWords();
      if (typeof block.body === 'string' && block.body.trim() !== '') parts.push({ kind: 'code', text: block.body });
      return;
    }
    const step = blockStep(block, seen, at);
    if (step === null) return;
    flushSay();
    steps.push(step);
  }
}

/** What the turn is doing at this moment (see {@link ChatLive}): its newest block that draws anything, said as it
 *  happens. A tool that draws nothing (a task update, a tool search) never moves the line. */
function nowWords(turn: TurnScan): string {
  const blocks = [...turn.done, ...turn.scan.content];
  const seen = new Set<string>();
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i];
    if (block.kind === 'thinking' || block.kind === 'text' || block.kind === 'delivered') return THINKING;
    const step = blockStep(block, seen, null);
    if (step !== null) return step.doing ?? step.words;
  }
  return THINKING;
}

/** A turn that is not the newest never changes again (every line goes to the newest), so its rows are worked out once. */
const ROWS_OF_PAST = new WeakMap<TurnScan, ChatRow[]>();

function rowsKept(turn: TurnScan, newest: boolean): ChatRow[] {
  if (newest) return rowsOf(turn);
  let rows = ROWS_OF_PAST.get(turn);
  if (rows === undefined) {
    rows = rowsOf(turn);
    ROWS_OF_PAST.set(turn, rows);
  }
  return rows;
}

/** A turn that is not the newest never changes again, so the turn the chat draws of it is made once and handed back
 *  by identity on every beat: a reader that compares turns by identity redraws only the turn that moved. */
const TURN_OF_PAST = new WeakMap<TurnScan, ChatTurn>();

function turnOf(turn: TurnScan, newest: boolean, restartClosed: boolean): ChatTurn {
  return {
    key: turn.key, you: turn.you, cross: turn.cross, rows: rowsKept(turn, newest), endedAt: turn.endedAt,
    workedMs: turn.workedMs, startedAt: turn.startedAt, opener: turn.opener, lanes: [...turn.lanes], events: [...turn.events],
    answered: [...turn.answered], restartClosed, ...(turn.machine != null ? { machine: turn.machine } : {}),
    ...(turn.also.length > 0 ? { also: turn.also.map((joined) => joined.you) } : {}),
    ...(turn.refused !== null ? { refused: turn.refused } : {}),
  };
}




/** The copy made of a past turn no record proves, kept while the verdict on it stands, so a reader that compares turns
 *  by identity still redraws only the turn that moved. */
const RESOLVED = new WeakMap<TurnScan, { sig: string; turn: TurnScan }>();

/** The sends the app still holds, as the records compare them. */
function echoKeys(): string[] {
  return heldEchoWords().map(proofKey).filter((key) => key !== '');
}

/**
 * ONE TURN AS THE RECORDS SEE IT. A turn opened by a row the CLI marked as his stays as it is when a record of his
 * proves the row (or, where the records cannot judge it, when it holds no machine's shape). Otherwise it is a machine's:
 * a cross-lane message found anywhere in it becomes the turn's other lane message (drawn as one is today), a seat move
 * line draws nothing, and anything else (no proof, no known machine shape) one quiet collapsed line that opens to its
 * words.
 */
/** The verdict on a turn's opening row, kept while the records and the held sends it was judged by stand: a row never
 *  changes, so only a new read of the records or a new send of his can change it. */
const VERDICTS = new WeakMap<TurnScan, { proofs: ChatProofs | null; echoes: string; verdict: RowVerdict }>();

function verdictOf(turn: TurnScan, raw: { words: string; at: number | null }, proofs: ChatProofs | null, echoes: readonly string[]): RowVerdict {
  const sig = echoes.join('\u0000');
  const was = VERDICTS.get(turn);
  if (was !== undefined && was.proofs === proofs && was.echoes === sig) return was.verdict;
  const verdict = rowVerdict(raw.words, raw.at, proofs, echoes);
  VERDICTS.set(turn, { proofs, echoes: sig, verdict });
  return verdict;
}

function resolvedTurn(turn: TurnScan, proofs: ChatProofs | null, echoes: readonly string[], newest: boolean): TurnScan {
  if (turn.you === null || turn.raw === undefined) return turn;
  

  if (turn.you.images.length > 0 && proofKey(turn.raw.words) === '') return turn;
  const verdict = verdictOf(turn, turn.raw, proofs, echoes);
  if (verdict.side === 'his' && verdict.joined === undefined) return turn;
  if (verdict.side === 'his') return joinedTurn(turn, verdict.joined!, newest);
  const sig = `${verdict.move ? 'm' : ''}${verdict.cross === null ? '' : 'x'}${verdict.strict ? 's' : ''}`;
  const was = newest ? undefined : RESOLVED.get(turn);
  if (was !== undefined && was.sig === sig) return was.turn;
  const at = turn.raw.at;
  const cross = verdict.cross === null ? null : laneCross(verdict.cross, `x${turn.key}`, at);
  

  const machine: ChatMachine | null = verdict.move || cross !== null
    ? null : { kind: 'system', line: MACHINE_WORDS.system, text: machineText(turn.raw.words), at };
  const lanes = cross === null ? turn.lanes : [{
    key: cross.key, from: cross.from, named: cross.named, at: cross.at, title: cross.title, body: cross.body, text: cross.text,
  }, ...turn.lanes];
  const copy: TurnScan = {
    ...turn, you: null, cross, machine, lanes, opener: cross !== null && machine === null ? 'lane' : 'self',
    /* OPENER TEST (a), seat move: a turn a seat move or resume line opened is the lane setting itself up after the move,
     * never a latest update or a run to follow ({@link runWorthy}). */
    quiet: turn.quiet || verdict.move,
  };
  if (!newest) RESOLVED.set(turn, { sig, turn: copy });
  return copy;
}



function joinedTurn(turn: TurnScan, joined: { head: string; cross: string }, newest: boolean): TurnScan {
  const was = newest ? undefined : RESOLVED.get(turn);
  if (was !== undefined && was.sig === 'j') return was.turn;
  const at = turn.raw?.at ?? null;
  const cross = laneCross(joined.cross, `x${turn.key}`, at);
  const said = hisMessage(joined.head);
  const copy: TurnScan = {
    ...turn,
    you: turn.you === null ? null : { ...turn.you, text: said.text, replyTo: said.replyTo ?? turn.you.replyTo, note: said.note ?? turn.you.note },
    lanes: cross === null ? turn.lanes : [{
      key: cross.key, from: cross.from, named: cross.named, at: cross.at, title: cross.title, body: cross.body, text: cross.text,
    }, ...turn.lanes],
  };
  if (!newest) RESOLVED.set(turn, { sig: 'j', turn: copy });
  return copy;
}

/** The verdict on one joined message's row, kept while the records and the held sends it was judged by stand. */
const ALSO_VERDICTS = new WeakMap<object, { proofs: ChatProofs | null; echoes: string; verdict: RowVerdict }>();
/** The copy made of a turn whose joined messages the records changed, kept while their verdicts stand. */
const ALSO_RESOLVED = new WeakMap<TurnScan, { base: TurnScan; sig: string; turn: TurnScan }>();



function resolvedAlso(scan: TurnScan, turn: TurnScan, proofs: ChatProofs | null, echoes: readonly string[], newest: boolean): TurnScan {
  if (scan.also.length === 0) return turn;
  const sig = echoes.join('\u0000');
  const kept: TurnScan['also'] = [];
  const lanes: ChatLaneNote[] = [];
  let changed = false;
  for (const joined of scan.also) {
    const was = ALSO_VERDICTS.get(joined);
    const verdict = was !== undefined && was.proofs === proofs && was.echoes === sig
      ? was.verdict : rowVerdict(joined.raw.words, joined.raw.at, proofs, echoes);
    ALSO_VERDICTS.set(joined, { proofs, echoes: sig, verdict });
    const cross = verdict.side === 'his'
      ? (verdict.joined === undefined ? null : laneCross(verdict.joined.cross, `x${joined.you.key}`, joined.raw.at))
      : (verdict.cross === null ? null : laneCross(verdict.cross, `x${joined.you.key}`, joined.raw.at));
    if (cross !== null) {
      lanes.push({ key: cross.key, from: cross.from, named: cross.named, at: cross.at, title: cross.title, body: cross.body, text: cross.text });
    }
    if (verdict.side !== 'his') { changed = true; continue; }
    if (verdict.joined !== undefined) {
      const said = hisMessage(verdict.joined.head);
      kept.push({ ...joined, you: { ...joined.you, text: said.text, replyTo: said.replyTo ?? joined.you.replyTo, note: said.note ?? joined.you.note } });
      changed = true;
    } else kept.push(joined);
  }
  const promote = turn.you === null && kept.length > 0;
  if (!changed && !promote) return turn;
  const key = `${changed ? kept.map((j) => j.you.key).join(',') : ''}|${promote ? 'p' : ''}|${lanes.length}`;
  const cached = newest ? undefined : ALSO_RESOLVED.get(scan);
  if (cached !== undefined && cached.base === turn && cached.sig === key) return cached.turn;
  const copy: TurnScan = promote
    ? { ...turn, you: kept[0].you, machine: null, opener: 'you', also: kept.slice(1), lanes: [...turn.lanes, ...lanes] }
    : { ...turn, also: kept, lanes: lanes.length === 0 ? turn.lanes : [...turn.lanes, ...lanes] };
  if (!newest) ALSO_RESOLVED.set(scan, { base: turn, sig: key, turn: copy });
  return copy;
}

/** Every turn of the scan as the records see it ({@link resolvedTurn}, {@link resolvedAlso}). */
function resolvedTurns(turns: readonly TurnScan[], proofs: ChatProofs | null): TurnScan[] {
  const echoes = echoKeys();
  const newest = turns[turns.length - 1];
  return turns.map((turn) => resolvedAlso(turn, resolvedTurn(turn, proofs, echoes, turn === newest), proofs, echoes, turn === newest));
}

/** Is a message the CLI holds in its queue his by the records? While they cannot judge it, as before; else only by a
 *  proof (a queued send of his is proved by its send record, filed before the type, or by the app's own echo). */
function queuedHis(q: QueueEntry, proofs: ChatProofs | null, echoes: readonly string[]): boolean {
  if (!q.his) return false;
  if (proofs === null || q.at === null || q.at < proofs.since) return true;
  return provedBy(q.content, q.at, proofs, echoes) !== null;
}

function turnKept(turn: TurnScan, newest: boolean, restartClosed: boolean): ChatTurn {
  if (newest) return turnOf(turn, true, restartClosed);
  let kept = TURN_OF_PAST.get(turn);
  if (kept === undefined) {
    kept = turnOf(turn, false, restartClosed);
    TURN_OF_PAST.set(turn, kept);
  }
  return kept;
}

/**
 * A finished turn the lane began itself that did work and has words of its own: a candidate for the latest update.
 * OPENER TEST (a): not opened by a resume or handoff prompt nor a timer ({@link TurnScan.quiet}); OPENER TEST (b): at
 * least one tool step in the turn (a `steps` row), so a turn answered in words alone (a handoff reply, a one line answer
 * to a watcher tick) is none. Mail, a helper's completion and a watcher event that led to work qualify.
 */
function updateWorthy(turn: TurnScan, newest: boolean): boolean {
  if (turn.you !== null || turn.endedAt === null || turn.quiet) return false;
  const rows = rowsKept(turn, newest);
  return rows.some((row) => row.kind === 'steps') && rows.some((row) => row.kind === 'say');
}



function latestUpdateOf(turns: readonly TurnScan[], held: ReadonlySet<TurnScan>): TurnScan | null {
  const newest = turns[turns.length - 1];
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    if (!updateWorthy(turns[i], turns[i] === newest)) continue;
    /* It follows an exchange of his, and at most one of his turns has come since (a new message of his leaves it where it
     * fell, and his message and its reply follow it); older than that it is history, not the state of things. */
    const before = turns.slice(0, i).some(hisTurn);
    const since = turns.slice(i + 1).filter(hisTurn).length;
    return before && since <= 1 && held.has(turns[i]) ? turns[i] : null;
  }
  return null;
}

const hisTurn = (turn: TurnScan): boolean => chatShows(turn) === 'turn';

/** The turn marked as the update, made once for one turn the chat holds (a past turn is the same object on every beat). */
const UPDATE_OF = new WeakMap<ChatTurn, ChatTurn>();

function updateKept(turn: ChatTurn): ChatTurn {
  let marked = UPDATE_OF.get(turn);
  if (marked === undefined) {
    marked = { ...turn, update: true };
    UPDATE_OF.set(turn, marked);
  }
  return marked;
}

/** The turn marked as one of the lane's own runs, made once for one turn the chat holds. */
const RUN_OF = new WeakMap<ChatTurn, ChatTurn>();

function runKept(turn: ChatTurn): ChatTurn {
  let marked = RUN_OF.get(turn);
  if (marked === undefined) {
    marked = { ...turn, run: true };
    RUN_OF.set(turn, marked);
  }
  return marked;
}

/** A turn the lane began itself that did work and said so: at least one step taken and words of its own, and no row of a
 *  machine's in his place. A turn answered in words alone (a one line answer to a watcher's tick) did no work and stays
 *  undrawn, a turn of steps alone left him nothing to read and stays undrawn, and so does a turn a
 *  resume, a handoff or a timer opened ({@link TurnScan.quiet}): the lane setting itself up after a restart is not the
 *  work he asked to follow. */
function runWorthy(scan: TurnScan, turn: ChatTurn): boolean {
  if (scan.quiet || turn.you !== null || turn.machine != null || turn.update === true) return false;
  

  if (turn.endedAt === null) return false;
  /* HOUSEKEEPING IS NOT WORK: a run whose every step set a watch back up or touched its task list (a monitor's re-arm
   * after each expiry) stays undrawn, or a busy lane's chat would fill with them (his 18 Oct "weird lines"). */
  const worked = turn.rows.some((row) => row.kind === 'steps' && row.steps.some((step) => !housekeeping(step.words)));
  /* AND IT LEFT HIM WORDS (the one working line's acceptance 2): a run that ended in silence draws nothing, never a lone
   * "No reply in words". */
  return worked && turn.rows.some((row) => row.kind === 'say');
}

/** A step that keeps a lane running rather than does its work: a watch set up ("Set up a watch on ..."), the task list
 *  updated. */
function housekeeping(words: string): boolean {
  return words.startsWith(WATCH) || words === PLAIN.tasks;
}

/** What the chat draws of the scan: how many of his turns he asked for, and how far back the read reaches. */
export interface ChatView {
  /** His turns to draw, the newest last: {@link CHAT_TURNS_KEPT}, and more for each "Show earlier". */
  show?: number;
  history?: ChatHistory;
  /** The lane's records of his sends (lib/chatProofs), or null while they could not be read: then every row is judged
   *  by its shape, as before (lib/chatProvenance). */
  proofs?: ChatProofs | null;
}

/**
 * The chat as it stands: the last few of his turns (as many as he asked for), with everything the agent did and said
 * after each, never more than {@link DRAWN_TURNS_CAP} turns, and what lies before the oldest one drawn.
 */
export function laneChatModel(scan: ChatScanState, view: ChatView = {}): LaneChatModel {
  /* HIS BY PROOF: every turn a row with his marks opened is read against his records first, so nothing below ever takes
   * a machine's row for his (lib/chatProvenance). */
  const proofs = view.proofs ?? null;
  const state: ChatScanState = { ...scan, turns: resolvedTurns(scan.turns, proofs) };
  const echoes = echoKeys();
  const show = Math.max(CHAT_TURNS_KEPT, view.show ?? CHAT_TURNS_KEPT);
  

  const shown = (turn: TurnScan): boolean => chatShows(turn) === 'turn';
  const restartClosed = new Set<TurnScan>();
  const withYou = state.turns.map((turn, i) => {
    const next = turn.nextCross === undefined ? state.turns[i + 1]?.cross : turn.nextCross;
    if (hisOwn(turn.you) && next?.named && next.from === ESTATE_NAME && estateLine(next.text)) restartClosed.add(turn);
    return shown(turn) ? i : -1;
  }).filter((i) => i >= 0);
  const from = withYou.length > show ? withYou[withYou.length - show] : 0;
  /* Past the drawn cap the turns with no message of his go first, oldest first, so his last few stay in view however
   * many monitor events the lane took between them (chat his messages, 9 Oct 2026); then the ones the chat does not
   * draw; then, if need be, the oldest of the rest. */
  let kept = state.turns.slice(from);
  if (kept.length > DRAWN_TURNS_CAP) kept = dropNotHis(kept, kept.length - DRAWN_TURNS_CAP);
  if (kept.length > DRAWN_TURNS_CAP) {
    let left = kept.length - DRAWN_TURNS_CAP;
    kept = kept.filter((turn, i) => {
      if (left > 0 && i < kept.length - 1 && !shown(turn)) { left -= 1; return false; }
      return true;
    });
  }
  if (kept.length > DRAWN_TURNS_CAP) kept = kept.slice(kept.length - DRAWN_TURNS_CAP);
  const held = new Set(kept);
  const cut = state.turns.slice(from).some((turn) => !held.has(turn) && shown(turn));
  const full = cut || kept.filter(shown).length >= DRAWN_TURNS_CAP;
  const olderHeld = cut || state.turns.slice(0, from).some(shown);
  /* A scan that let turns go no longer runs on from what lies before it: the rest is the terminal's. */
  const history: ChatHistory = state.trimmed ? 'spent' : view.history ?? 'start';
  const earlier: ChatEarlier = olderHeld || history === 'more' ? (full ? 'terminal' : 'show')
    : history === 'spent' ? 'terminal' : null;
  const newest = state.turns[state.turns.length - 1];
  const update = latestUpdateOf(state.turns, held);
  const turns = kept.map((turn) => {
    const closed = restartClosed.has(turn);
    const drawn = turn === update ? updateKept(turnKept(turn, turn === newest, closed)) : turnKept(turn, turn === newest, closed);
    return runWorthy(turn, drawn) ? runKept(drawn) : drawn;
  })
    .filter((turn) => turn.you !== null || turn.cross !== null || turn.machine != null || turn.rows.length > 0);
  const last = state.turns[state.turns.length - 1] ?? null;
  const pending = last ? [...last.asks.entries()].pop() : undefined;
  /* His newest message: the last that joined his newest turn's run, else the one that opened it. */
  const lastTurnOfHis = [...state.turns].reverse().find((turn) => turn.you !== null) ?? null;
  const lastYou = lastTurnOfHis === null ? null
    : lastTurnOfHis.also.length > 0 ? lastTurnOfHis.also[lastTurnOfHis.also.length - 1].you : lastTurnOfHis.you;
  const open = last !== null && !state.ended;
  const doing = last === null ? '' : flowActivity([...last.done, ...last.scan.content]);
  const activity = plainSentence(doing) ?? fileActivity(doing) ?? 'Working';
  const since = open ? last.startedAt : null;

  /* THE NOW CARD'S FACTS (Look C, SPEC-LC.md "The Now card"). */
  const planned = planOf(state);
  const plan = planned?.items ?? null;
  const live = plan?.findIndex((item) => item.state === 'live') ?? -1;
  const goal = goalOf(state, planned, activity);
  const lastRows = last === null ? [] : turns.find((turn) => turn.key === last.key)?.rows ?? [];
  const lastSay = [...lastRows].reverse().find((row): row is ChatSay => row.kind === 'say') ?? null;
  const said = lastSay === null ? null : { at: lastSay.at, text: sayText(lastSay) };
  const step = plan !== null && live !== -1
    ? `Step ${live + 1} of ${plan.length}, ${plan[live].doing ?? plan[live].words}`
    : activity;
  const stalled = state.synthetic;
  return {
    turns,
    live: open && last !== null ? { words: nowWords(last), since: last.startedAt } : null,
    open,
    stalled,
    ask: pending
      ? { kind: 'ask', key: `ask:${pending[0]}`, question: pending[1].question, options: pending[1].options, at: pending[1].at }
      : null,
    lastYouAt: lastYou?.at ?? null,
    since,
    activity,
    tasks: [...state.tasks.entries()].map(([id, task]) => ({
      key: `task:${id}`,
      /* A wait on another lane keeps the words the lane wrote, with their colon: a plain sentence opens the colon into
       * a space, and then no reader of this list could tell the lane it waits on from what it waits for (the live
       * roadmap beside the chat reads both, lib/roadmapSide). */
      words: WAIT_TASK.test(task.words.trim()) ? task.words.trim() : plainSentence(task.words) ?? task.words,
      state: task.status === 'completed' ? 'done' : task.status === 'in_progress' ? 'doing' : 'open',
      at: task.status === 'completed' ? task.doneAt : task.status === 'in_progress' ? task.doingAt : null,
      by: task.status === 'completed' ? null : task.by ?? null,
      since: task.doingAt,
      doing: task.doing,
    })),
    queued: state.queue.filter((q) => queuedHis(q, proofs, echoes)).map((q) => {
      const said = hisMessage(q.content);
      return {
        key: `q${q.seq}`, text: said.text, at: q.at, replyTo: said.replyTo, note: said.note, match: sayKey(q.content),
        taken: q.taken,
      };
    }),
    waiting: waitingOf(state, open, stalled, proofs, echoes),
    unprovedAt: unprovedAt(state.turns),
    working: open ? { goal, plan, step, since } : null,
    goal,
    plan,
    steps: stepsOf(dotPlanOf(state)),
    said,
    waitOn: laneWaitOf(state),
    finished: open ? null : finishedOf(planned, newest),
    turnSince: last?.startedAt ?? null,
    heard: [...state.heard],
    earlier,
  };
}




/** A task that names a wait on another lane (rule 5 of the estate: "Waiting on <lane>: <what for>"). */
const WAIT_TASK = /^Waiting on ([^:]+):\s*(.*)$/i;

/** The fewest and the most tasks a plan draws as a track; outside these there is no track. */
export const PLAN_MIN = 2;
export const PLAN_MAX = 8;

interface Planned {
  turn: TurnScan;
  tasks: TaskNote[];
  items: ChatPlanItem[] | null;
}

/**
 * THE PLAN: the tasks made (or listed) in the latest turn that made any, looking no further back than the latest turn
 * he or another lane opened, a wait on another lane never one of them. 2 to 8 draw a track; any other number draws none
 * (15 tasks is no bar, never "Step 14 of 17").
 */
function planOf(state: ChatScanState): Planned | null {
  for (let i = state.turns.length - 1; i >= 0; i -= 1) {
    const turn = state.turns[i];
    const tasks = [...state.tasks.values()].filter((task) => task.turn === turn.key && !WAIT_TASK.test(task.words));
    if (tasks.length > 0) {
      if (tasks.length < PLAN_MIN || tasks.length > PLAN_MAX) return { turn, tasks, items: null };
      const doing = tasks.findIndex((task) => task.status === 'in_progress');
      const live = doing !== -1 ? doing : tasks.findIndex((task) => task.status !== 'completed');
      const items = tasks.map((task, n): ChatPlanItem => ({
        key: `plan:${turn.key}:${n}`,
        words: plainSentence(task.words) ?? task.words,
        doing: task.doing === null ? null : plainSentence(task.doing) ?? task.doing,
        state: task.status === 'completed' ? 'done' : n === live ? 'live' : 'later',
      }));
      return { turn, tasks, items };
    }
    if (turn.opener !== 'self') break;
  }
  return null;
}



function dotPlanOf(state: ChatScanState): Planned | null {
  let crossed = false;
  for (let i = state.turns.length - 1; i >= 0; i -= 1) {
    const turn = state.turns[i];
    const tasks = [...state.tasks.values()].filter((task) => task.turn === turn.key && !WAIT_TASK.test(task.words));
    if (tasks.length > 0) {
      return !crossed || tasks.some((task) => task.status !== 'completed') ? { turn, tasks, items: null } : null;
    }
    if (turn.opener !== 'self') crossed = true;
  }
  return null;
}

/**
 * THE DOT LINE'S STEPS (chat frame 1b, passed 9 Oct 2026 04:15Z): every task of the plan's turn, any count, in the order
 * they were made, the live one the task in progress (else the first not completed), each with the time its record holds.
 * The line draws a window of them round the live one and its count opens them all, so a long plan is never cut away.
 */
function stepsOf(planned: Planned | null): ChatDotStep[] | null {
  if (planned === null || planned.tasks.length === 0) return null;
  const tasks = planned.tasks;
  const doing = tasks.findIndex((task) => task.status === 'in_progress');
  const live = doing !== -1 ? doing : tasks.findIndex((task) => task.status !== 'completed');
  return tasks.map((task, n): ChatDotStep => {
    const state = task.status === 'completed' ? 'done' : n === live ? 'live' : 'later';
    return {
      key: `step:${planned.turn.key}:${n}`,
      words: plainSentence(task.words) ?? task.words,
      state,
      at: state === 'done' ? task.doneAt : state === 'live' ? task.doingAt : null,
      by: state === 'later' ? task.by ?? null : null,
    };
  });
}

/** The latest of some tasks by when they moved to in progress; one never moved counts as the oldest. */
function latestMoved(tasks: readonly TaskNote[]): TaskNote | null {
  let best: TaskNote | null = null;
  for (const task of tasks) {
    if (best === null || (task.doingAt ?? -Infinity) >= (best.doingAt ?? -Infinity)) best = task;
  }
  return best;
}

/**
 * THE GOAL, never empty: the in progress task outside this turn's plan, moved most recently, by its present words else
 * its subject (once the plan is carried through, the one completed in its turn); else the plan's live item; else what
 * the lane is doing right now.
 */
function goalOf(state: ChatScanState, planned: Planned | null, activity: string): string {
  const inPlan = new Set(planned?.tasks ?? []);
  const outside = [...state.tasks.values()].filter((task) => !inPlan.has(task) && !WAIT_TASK.test(task.words));
  const from = planned?.turn.startedAt ?? null;
  const pick = latestMoved(outside.filter((task) => task.status === 'in_progress'))
    ?? latestMoved(outside.filter((task) => task.status === 'completed' && from !== null && task.doneAt !== null && task.doneAt >= from));
  const words = pick !== null ? pick.doing ?? pick.words : null;
  if (words !== null) return plainSentence(words) ?? words;
  const live = planned?.items?.find((item) => item.state === 'live');
  if (live) return live.doing ?? live.words;
  return activity;
}

/** The lane's own wait on another lane: its in progress "Waiting on <lane>: <what>" task, the one moved last. */
function laneWaitOf(state: ChatScanState): ChatLaneWait | null {
  const task = latestMoved([...state.tasks.values()].filter((t) => t.status === 'in_progress' && WAIT_TASK.test(t.words)));
  if (task === null) return null;
  const m = WAIT_TASK.exec(task.words)!;
  return { lane: m[1].trim(), what: m[2].trim(), since: task.doingAt };
}

/** The plan carried through: its turn ended and every task is completed. */
function finishedOf(planned: Planned | null, newest: TurnScan | undefined): ChatFinished | null {
  if (planned === null || planned.items === null || planned.turn.endedAt === null) return null;
  if (planned.items.some((item) => item.state !== 'done')) return null;
  const final = [...rowsKept(planned.turn, planned.turn === newest)].reverse().find((row): row is ChatSay => row.kind === 'say');
  const made = planned.tasks.map((task) => task.createdAt).filter((at): at is number => at !== null);
  return {
    at: planned.turn.endedAt,
    result: final === undefined ? '' : firstSubstance(sayText(final)),
    tookMs: made.length === 0 ? null : planned.turn.endedAt - Math.min(...made),
  };
}

/** A reply's first paragraph as one plain line: its lead and the words it runs on into, the marks taken off. */
export function sayText(say: ChatSay): string {
  const first = say.parts[0];
  const words = first?.kind === 'words' ? first.text.split(/\n\s*\n/)[0] : '';
  const text = say.lead === null ? words : say.leadRunsOn && words !== '' ? `${say.lead} ${words}` : say.lead;
  return text
    .replace(/[*_`]+/g, '')
    .replace(/^\s*(?:#+|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A line split into its sentences. */
export function sentencesOf(text: string): string[] {
  return (text.match(/[^.!?]+(?:[.!?]+|$)/g) ?? []).map((s) => s.trim()).filter((s) => s !== '');
}

/** The first sentence with some substance: a short opener ("Done.", "Yes.") is passed over when more follows. */
export function firstSubstance(text: string): string {
  const all = sentencesOf(text);
  return all.find((s) => s.split(/\s+/).length >= 4) ?? all[0] ?? text;
}

/** WHO SENT A MESSAGE THE CLI HOLDS, or null when it is not one the Next list draws (an event, the CLI's own markup). */
function waitingWho(content: string, key: string, at: number | null): { who: string; text: string } | null {
  if (taskNotice(content) !== null) return null;
  const note = laneNote(queueText(content), key, at);
  return note === null ? null : { who: note.from, text: note.title };
}

/**
 * EVERYTHING WAITING, IN TRUE ORDER, WITH ITS TRUE CAUSE (the chat panel receipt, section 4). The CLI takes a prompt
 * between two steps of an open turn (its `absorbed_mid_turn` remove), so the first goes in when this step ends; when the
 * CLI's own last word was a synthetic row the lane cannot take anything until the terminal is seen to; every later
 * one waits for those before it. Task notifications and timer prompts are never listed.
 */
function waitingOf(
  state: ChatScanState, open: boolean, stalled: boolean, proofs: ChatProofs | null = null, echoes: readonly string[] = [],
): ChatWaiting[] {
  const out: ChatWaiting[] = [];
  for (const q of state.queue) {
    /* Taken in: no longer waiting, though its row has not come yet. */
    if (q.taken) continue;
    const key = `w${q.seq}`;
    /* HIS BY PROOF (lib/chatProvenance): a message his records do not prove is the system's, never "you". */
    const machine = q.his && !queuedHis(q, proofs, echoes);
    const from = machine ? { who: MACHINE_WORDS.who, text: machineText(q.content).split('\n')[0].trim() || MACHINE_WORDS.system }
      : q.his ? { who: 'you', text: hisMessage(q.content).text.split('\n')[0].trim() } : waitingWho(q.content, key, q.at);
    if (from === null) continue;
    const cause = out.length > 0 ? `After ${out.length}`
      : stalled ? WAIT_CAUSE.terminal : open ? WAIT_CAUSE.step : WAIT_CAUSE.next;
    out.push({ key, who: from.who, text: from.text, at: q.at, cause });
  }
  return out;
}

/** The newest row the records judged a machine's for want of any proof, or null: the follower reads the records again
 *  once for it, since a send of his may have been filed after they were read (lib/chatProofs). */
function unprovedAt(turns: readonly TurnScan[]): number | null {
  let newest: number | null = null;
  for (const turn of turns) {
    if (turn.machine?.kind === 'system' && turn.machine.at !== null && (newest === null || turn.machine.at > newest)) {
      newest = turn.machine.at;
    }
  }
  return newest;
}

/** The first waiting message's cause, by where the lane stands. */
export const WAIT_CAUSE = {
  step: 'Goes in when this step ends',
  terminal: 'Waits for the terminal',
  next: 'Goes in next',
} as const;

/** The Now card's state: working, waiting on another lane, waiting on him, done, or idle. */
export type NowState = 'working' | 'waiting' | 'needs' | 'done' | 'idle';

export interface NowCard {
  state: NowState;
  goal: string;
  /** The line under the goal: the lane's latest plain sentence (the question's lead while it needs him). */
  said: ChatSaid | null;
  plan: ChatPlanItem[] | null;
  /** What the clock counts from: the turn's start while working, the wait's start while waiting, the question's
   *  while it needs him. */
  since: number | null;
  /** The lane it waits on, as the task names it. */
  lane: string | null;
  finished: ChatFinished | null;
}

/**
 * WHICH CARD THE CHAT DRAWS (SPEC-LC.md, The Now card and Helpers). A question he has not answered outranks everything;
 * a wait on another lane comes next; then work: an open turn, or any live helper of the lane (a sub-agent, a Codex
 * round, a labelled job), which keeps the card working with its clock running from the turn that started them, so a
 * lane with live helpers never reads idle or done; then a plan carried through; else idle.
 */
export function nowCard(model: LaneChatModel, helpersLive = 0): NowCard {
  const base = { goal: model.goal, said: model.said, plan: model.plan, lane: null, finished: null };
  if (model.ask !== null) {
    const lead = model.said === null ? null : sentencesOf(model.said.text).pop() ?? model.said.text;
    return {
      ...base, state: 'needs', since: model.ask.at,
      said: lead === null ? { at: model.ask.at, text: model.ask.question } : { at: model.said!.at, text: lead },
    };
  }
  if (model.waitOn !== null) return { ...base, state: 'waiting', since: model.waitOn.since, lane: model.waitOn.lane };
  if (model.open) return { ...base, state: 'working', since: model.since };
  if (helpersLive > 0) return { ...base, state: 'working', since: model.turnSince };
  if (model.finished !== null) return { ...base, state: 'done', since: null, finished: model.finished };
  return { ...base, state: 'idle', since: null };
}

/** Lines to the model in one call, for a fixture or a test. */
export function chatFromLines(lines: readonly string[], view: ChatView = {}): LaneChatModel {
  const state = freshChatScan();
  feedChatLines(state, lines);
  return laneChatModel(state, view);
}

/* ------------------------------------------------------------------------------------------------
 * WHEN THE CHAT CANNOT DRAW WHAT THE TERMINAL SHOWS
 * --------------------------------------------------------------------------------------------- */



export const STILL_WORKING_AFTER_MS = 60_000;

export interface WaitFacts {
  /** The pane's own reading proves a question a human must answer (lib/attention `agentAsking`). */
  asking: boolean;
  /** The chat can press that question's answers itself (`paneChoices` proved a numbered chooser). */
  pressable: boolean;
  /** The seat's classified word (lib/status), `working` while the terminal is drawing. */
  status: string;
  model: LaneChatModel;
  /** When the follower last read a new line, ms since the epoch, or null before the first. */
  lastLineAt: number | null;
  now: number;
}



export function waitingInTerminal(f: WaitFacts): boolean {
  if (f.asking && !f.pressable) return true;
  return f.model.ask !== null && !f.pressable;
}

/**
 * HOW LONG AN OPEN RUN HAS BEEN QUIET, once that is long enough to say so, else null (working, slow and dead are three
 * words): the run is open, the terminal is not drawing, and no row has come for {@link STILL_WORKING_AFTER_MS}. A seat
 * that reads `waiting` sits at its prompt: that is rest, not a slow run, and the message mark says it (lib/noAnswerYet).
 */
export function stillWorkingFor(f: Pick<WaitFacts, 'status' | 'model' | 'lastLineAt' | 'now'>): number | null {
  if (!f.model.open || f.status === 'working' || f.status === 'waiting') return null;
  const quietSince = Math.max(f.lastLineAt ?? 0, f.model.lastYouAt ?? 0, f.model.since ?? 0);
  if (quietSince <= 0) return null;
  const quiet = f.now - quietSince;
  return quiet >= STILL_WORKING_AFTER_MS ? Math.floor(quiet / 60_000) * 60_000 : null;
}
