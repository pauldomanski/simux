


import { ESTATE_BUILD } from './edition';
import { isFileOnlyMessage } from './chatPaths';

/** One send record of the lane, as the host read answers it. */
export interface SendProof {
  /** When the server filed it (its file name's UTC stamp), ms since the epoch, or null when the name carried none. */
  at: number | null;
  /** The exact text the message box typed. */
  text: string;
   
  origin: string | null;
}

 
export interface HeardProof {
  /** When the pane hook heard it (server UTC), ms since the epoch. */
  at: number;
  /** The prompt on one line, at most 400 characters (the hook's own cut). */
  words: string;
  /** pane, inbox or nudge. */
  channel: string;
}

/** What the host read gave for one lane. */
export interface ChatProofs {
  sends: readonly SendProof[];
  heard: readonly HeardProof[];
  /** Rows written at or after this moment are judged by the records; earlier ones by their shape. */
  since: number;
}

/** How a row came to be his. */
export type HisBy = 'reply' | 'phone' | 'echo' | 'send' | 'heard';

/** A send record proves a row written from a little before it (clocks, the type itself) to a day after (a queued send
 *  the lane took in hours later). The record is filed BEFORE the type, so a row much older than it is not that send. */
export const SEND_WINDOW_MS = { before: 2 * 60_000, after: 24 * 3600_000 } as const;
/** The hook hears a prompt as the CLI submits it, the moment its row is written; a send the CLI held in its queue is
 *  stamped when queued, so the line may come later than the row. */
export const HEARD_WINDOW_MS = { before: 10 * 60_000, after: 6 * 3600_000 } as const;

/** The one quiet line an unproven unknown row is drawn as, and the name the Now card gives its sender. A seat move draws nothing. */
export const MACHINE_WORDS = {
  system: 'A message from the system',
  /** Who the Now card's Next list names for a waiting message no record proves. */
  who: 'the system',
} as const;

/** The CLI's paste wrapper in every spelling a transcript holds: `<pasted_content id="x">` and its close, and the
 *  escaped pair a paste inside a paste is written with (`<\pasted_content id="x">`, `<\/pasted_content id="x">`, the
 *  pipit row of 23 Oct 10:35:59Z). */
const WRAPPER = /<\\?\/?pasted_content\b[^>]*>/g;
/** The CLI's own stand ins: a picture's mark, and a paste it kept folded. */
const STAND_INS = /\[(?:Image #\d+|Pasted text #\d+(?: \+\d+ lines?)?)\][ \t]*/g;


const PHONE_TAG = ESTATE_BUILD ? /^\(Operator, phone app-[0-9A-Za-z]{10,40}\)[ \t]*/ : /(?!)/;
/** The frame line an inbox reply is typed behind (lib/replyGrammar `replyFrame`). */
const REPLY_FRAME = /^Answering your note(?: "(?:.*)")? at (?:\S+):[ \t]*(?:\n|$)/;
/** A seat move or resume tag, as the capacity actor and the seat mover write it. */
const RESUME_TAG = /[ \t]*\[resume:[^\]\s]*\]/g;
/** A seat move line at the head of a row: the capacity actor's ("Moved from claude-sampleb982067 (limit dialog) to
 *  claude-sampleb617bc9 by the capacity actor; ..."), the seat mover's ("Moved from the old seat to claude-x after the seat
 *  neared its cap; ..."), or any first line that carries a resume tag. */
const MOVE_LINE = /^Moved from \S.* to \S+ (?:by the capacity actor|after the seat neared its cap)\b/;
/** The hub's header on a cross-lane message, on a line of its own anywhere in the row. */
const CROSS_HEADER_LINE = /^\[cross-lane message from [A-Za-z0-9][\w.-]* at \d{4}-\d\d-\d\d[ T]\d\d:\d\d(?::\d\d)?Z\]$/;

/** A row's words with the CLI's envelope taken off and nothing else changed: the paste wrappers in every spelling, the
 *  picture and paste stand ins, CR line ends. */
export function proofWords(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(WRAPPER, '').replace(STAND_INS, '').replace(/\n{3,}/g, '\n\n').trim();
}

const PATH_ALONE = /^\s*(?:~\/|\/)\S+\s*$/;
const PATH_INSIDE = /(^|[\s("'\u201c\u2018])((?:~\/|\/)[^\s/]+(?:\/[^\s/]+)+\/?)/g;

/**
 * THE WORDS A ROW AND ITS RECORD SHARE: the envelope, the phone tag and an inbox frame off, the picture paths the
 * message box adds on lines of their own off (the CLI turns them into pictures), a path inside the words cut to its
 * file name, all space as one.
 */
export function proofKey(text: string): string {
  let words = proofWords(text).replace(PHONE_TAG, '');
  const frame = REPLY_FRAME.exec(words);
  if (frame !== null) words = words.slice(frame[0].length);
  return messageTextKey(words);
}

/** Keep the full path when it identifies the send. Paths after a caption still match on the caption. */
export function messageTextKey(words: string): string {
  if (isFileOnlyMessage(words)) return words;
  const lines = words.split('\n');
  let end = lines.length;
  while (end > 0 && (PATH_ALONE.test(lines[end - 1]) || lines[end - 1].trim() === '')) end -= 1;
  return lines.slice(0, end).join('\n')
    .replace(PATH_INSIDE, (_all, lead: string, path: string) => `${lead}${path.replace(/\/+$/, '').split('/').pop()}`)
    .replace(/\s+/g, ' ')
    .trim();
}

/** The mark his routes write in the row itself, or null. */
export function hisMark(text: string): 'reply' | 'phone' | null {
  const words = proofWords(text);
  if (PHONE_TAG.test(words)) return 'phone';
  if (REPLY_FRAME.test(words)) return 'reply';
  return null;
}

/** The heard line's words cut by the hook at 400 characters: a line that long is compared by its head only, short of
 *  any wrapper or word the cut may have split. */
const HEARD_CUT = 400;
const HEARD_SLACK = 40;

function heardMatches(row: string, key: string, rawLength: number): boolean {
  if (key === '') return false;
  if (isFileOnlyMessage(row) || isFileOnlyMessage(key)) return row === key;
  if (rawLength < HEARD_CUT - 5) return key === row || (key.length >= 24 && row.startsWith(key));
  const head = key.slice(0, Math.max(0, key.length - HEARD_SLACK));
  return head.length >= 24 && row.startsWith(head);
}

/** Each record's own key, made once for one read of the records (a busy lane holds up to 1,500 heard lines, and the
 *  chat asks about every turn on every beat). */
const KEYS = new WeakMap<ChatProofs, { sends: string[]; heard: string[] }>();

function keysOf(proofs: ChatProofs): { sends: string[]; heard: string[] } {
  let keys = KEYS.get(proofs);
  if (keys === undefined) {
    keys = { sends: proofs.sends.map((send) => proofKey(send.text)), heard: proofs.heard.map((line) => proofKey(line.words)) };
    KEYS.set(proofs, keys);
  }
  return keys;
}

function within(at: number, from: number, window: { before: number; after: number }): boolean {
  return at >= from - window.before && at <= from + window.after;
}

/**
 * WHICH RECORD OF HIS PROVES THIS ROW, or null when none does. `at` is the row's own stamp; `echoes` are the sends the
 * app still holds, already as {@link proofKey}s.
 */
export function provedBy(
  text: string, at: number | null, proofs: ChatProofs | null, echoes: readonly string[] = [],
): HisBy | null {
  const mark = hisMark(text);
  if (mark !== null) return mark;
  const key = proofKey(text);
  if (key === '') return null;
  if (echoes.includes(key)) return 'echo';
  if (proofs === null || at === null) return null;
  const keys = keysOf(proofs);
  if (proofs.sends.some((send, i) => send.origin !== 'hub' && send.at !== null && within(at, send.at, SEND_WINDOW_MS)
    && keys.sends[i] === key)) return 'send';
  if (proofs.heard.some((line, i) => within(line.at, at, HEARD_WINDOW_MS) && heardMatches(key, keys.heard[i], line.words.length))) {
    return 'heard';
  }
  return null;
}

/** What a row that may not be his holds of a machine's: a seat move line at its head, and the text of a cross-lane
 *  message found anywhere in it (from its header on), or null for each it does not hold. */
export interface MachineReading {
  move: boolean;
  cross: string | null;
}

export function machineReading(text: string): MachineReading {
  const lines = proofWords(text).split('\n');
  const first = lines.find((line) => line.trim() !== '')?.trim() ?? '';
  const move = MOVE_LINE.test(first) || /\[resume:[^\]\s]*\]\s*$/.test(first);
  const at = lines.findIndex((line) => CROSS_HEADER_LINE.test(line.trim()));
  return { move, cross: at === -1 ? null : lines.slice(at).join('\n').trim() };
}

/** A machine's row as its quiet line opens to it: the envelope, the resume tags and the stand ins off. */
export function machineText(text: string): string {
  return proofWords(text).replace(RESUME_TAG, '').replace(/[ \t]+\n/g, '\n').trim();
}



export type RowVerdict =
  | { side: 'his'; by: HisBy | 'shape'; joined?: { head: string; cross: string } }
  | { side: 'machine'; move: boolean; cross: string | null; strict: boolean };

/** The words of a row before the line a cross-lane header stands on, the envelope off. */
function headBefore(text: string): string {
  const lines = proofWords(text).split('\n');
  const at = lines.findIndex((line) => CROSS_HEADER_LINE.test(line.trim()));
  return at <= 0 ? '' : lines.slice(0, at).join('\n').trim();
}

/**
 * THE ONE RULE. A proof makes the row his (a heard line alone never outweighs a machine's shape in the row). With no
 * proof, a row the records can judge (written at or after `proofs.since`) is a machine's; one they cannot judge (older,
 * or no records at all) is his unless it holds a machine's shape.
 */
export function rowVerdict(
  text: string, at: number | null, proofs: ChatProofs | null, echoes: readonly string[] = [],
): RowVerdict {
  const by = provedBy(text, at, proofs, echoes);
  const reading = machineReading(text);
  const shaped = reading.move || reading.cross !== null;
  if (by !== null && (by !== 'heard' || !shaped)) return { side: 'his', by };
  const strict = proofs !== null && at !== null && at >= proofs.since;
  

  const head = reading.cross !== null && !reading.move ? headBefore(text) : '';
  if (head !== '' && reading.cross !== null) {
    const headBy = provedBy(head, at, proofs, echoes);
    if (headBy !== null && headBy !== 'heard') return { side: 'his', by: headBy, joined: { head, cross: reading.cross } };
    if (!strict) return { side: 'his', by: 'shape', joined: { head, cross: reading.cross } };
  }
  if (!strict && !shaped) return { side: 'his', by: 'shape' };
  return { side: 'machine', move: reading.move, cross: reading.cross, strict };
}
