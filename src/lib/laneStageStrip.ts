

import type { ChatEcho } from './chatEcho';
import type { ChatSay, ChatTurn } from './laneChat';
import { inlineText, parseMarkdown, type Block } from './markdown';

/** The newest thing said in a chat, as the strip draws it. */
export interface StripNewest {
  /** One plain line: no line break, no run of spaces, no marks. Never empty. */
  text: string;
  /** When it was said, ms since the epoch, or null when the record gave no time. */
  at: number | null;
   
  mine: boolean;
}

/** Runs of space made one space, and none at either end. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** The first line that is not empty of words that are plain already (his own), as one line. */
function firstLine(text: string): string {
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const words = oneLine(line);
    if (words !== '') return words;
  }
  return '';
}

/** The first words a person reads in these blocks, as one line, or '' when they hold none. Code and a rule are not
 *  words; a list is read by its first item that holds any, a quote by what it quotes, a table by its head. */
function blockWords(blocks: readonly Block[]): string {
  for (const block of blocks) {
    let words = '';
    switch (block.t) {
      case 'heading':
      case 'para':
        words = oneLine(inlineText(block.body));
        break;
      case 'list':
        for (const item of block.items) {
          words = oneLine(inlineText(item.body)) || blockWords(item.children);
          if (words !== '') break;
        }
        break;
      case 'quote':
        words = blockWords(block.body);
        break;
      case 'table':
        words = oneLine(block.head.map((cell) => inlineText(cell)).join(' '));
        break;
      default:
        break;
    }
    if (words !== '') return words;
  }
  return '';
}

/** The first block of these that holds words, or null. */
function firstWordsBlock(blocks: readonly Block[]): Block | null {
  return blocks.find((block) => blockWords([block]) !== '') ?? null;
}

/** How many lines into a reply the first line is looked for one line at a time; past it the first paragraph stands. */
const LINES_WALKED = 200;

/**
 * THE FIRST LINE A PERSON READS IN A RUN OF A REPLY'S WORDS, as one plain line, or '' when it holds none (it is all
 * code). The chat's reader joins the lines of a paragraph, so a paragraph alone cannot say where its first line ends.
 * So the same reader is asked about the source one line longer each time, and the first answer that holds words is
 * the first line: a fence it has not seen close is still code to it, and a line inside one is never read as prose.
 */
function firstWordsLine(source: string): string {
  const whole = parseMarkdown(source);
  const first = firstWordsBlock(whole);
  if (first === null) return '';
  /* A table is known only by its second line, so it is read whole, by its head. */
  if (first.t === 'table') return blockWords([first]);
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const upTo = Math.min(lines.length, LINES_WALKED);
  for (let end = 1; end <= upTo; end += 1) {
    if (lines[end - 1].trim() === '') continue;
    const words = blockWords(parseMarkdown(lines.slice(0, end).join('\n')));
    if (words !== '') return words;
  }
  return blockWords([first]);
}

/**
 * ONE REPLY OF THE LANE'S AS THE STRIP'S LINE, or '' when it holds no words (a reply that is only code). Its parts are
 * put together as the chat's own `Say` puts them: the lead as the start of the words it runs on into, or as a
 * paragraph of its own; then each part in order, a code part passed over.
 */
function sayLine(say: ChatSay): string {
  const first = say.parts[0];
  const runsOn = say.lead !== null && say.leadRunsOn && first?.kind === 'words';
  if (say.lead !== null && !runsOn) {
    /* A lead that stands alone is drawn as it is written: the model keeps none that carries a mark. */
    const lead = firstLine(say.lead);
    if (lead !== '') return lead;
  }
  for (const [i, part] of say.parts.entries()) {
    if (part.kind !== 'words') continue;
    const words = firstWordsLine(i === 0 && runsOn ? `${say.lead} ${part.text}` : part.text);
    if (words !== '') return words;
  }
  return '';
}

/** The newest thing the transcript holds, his or the lane's: turns newest first, and in a turn its rows newest first,
 *  then the message of his that opened it. */
function newestInTranscript(turns: readonly ChatTurn[]): StripNewest | null {
  for (let t = turns.length - 1; t >= 0; t -= 1) {
    const turn = turns[t];
    for (let r = turn.rows.length - 1; r >= 0; r -= 1) {
      const row = turn.rows[r];
      /* A run of steps is a tool's work, never words. */
      if (row.kind === 'steps') continue;
      const text = row.kind === 'say' ? sayLine(row) : firstLine(row.text);
      if (text !== '') return { text, at: row.at, mine: row.kind === 'you' };
    }
    /* His newest message of the turn first: one that joined his open run (lib/laneChat `ChatTurn.also`), then its opener. */
    for (const you of [...(turn.you === null ? [] : turn.also ?? []), turn.you].reverse()) {
      if (you === null) continue;
      const text = firstLine(you.text);
      if (text !== '') return { text, at: you.at, mine: true };
    }
  }
  return null;
}

/** The newest thing said in this chat, his or the lane's, as one plain line. Null for a chat with nothing in it. */
export function stripNewest(turns: readonly ChatTurn[], echoes: readonly ChatEcho[]): StripNewest | null {
  try {
    let newest = newestInTranscript(turns);
    /* His sends the transcript has not caught up with, oldest first: each wins when it is no older than what stands. */
    for (const echo of echoes) {
      const text = firstLine(echo.words);
      if (text === '') continue;
      if (newest === null || newest.at === null || echo.at >= newest.at) newest = { text, at: echo.at, mine: true };
    }
    return newest;
  } catch {
    /* A row of a shape this file does not know draws no line; the strip still stands, with its dot and its word. */
    return null;
  }
}
