

import { answerBody, filingStampTime, rowAnswerHeadline, type AnswerRowRead } from './answers';
import { wordsAlone, type ChatEcho } from './chatEcho';
import { THINKING, type ChatPicture, type ChatSay, type ChatTurn, type ChatYou, type LaneChatModel } from './laneChat';
import { pageWordsOf } from './livePage';
import { pointsOf } from './pagePoint';
import { NO_SUMMARY_LINE } from './replyGrammar';

/** The chat's own words. */
export const PAGE_CHAT_WORDS = {
  /** The chat's name, for a screen reader: the lane it talks to. */
  label: (lane: string): string => `Chat with ${lane}`,
  /** One new version, at its time on this Mac's clock. */
  updated: (time: string): string => `Updated, ${time}`,
} as const;

/**
 * THE NOTE ITSELF, AS THE LANE'S FIRST WORDS ABOUT THE PAGE, drawn as the lane's replies are: the note's body (its front
 * matter and its delivers rows taken off, so its lead sentence comes first, as the inbox draws it), at the time it was
 * filed. A note with no body says its headline; a note with neither says the page's own name, `caption`.
 */
export function noteSay(row: AnswerRowRead | null, caption: string): ChatSay {
  const body = row !== null && typeof row.body === 'string' ? answerBody(row.body).trim() : '';
  const headline = row === null ? '' : rowAnswerHeadline(row).trim();
  const text = body !== '' ? body : headline !== '' && headline !== NO_SUMMARY_LINE ? headline : caption.trim();
  return {
    kind: 'say',
    key: `note:${row?.file ?? caption}`,
    lead: null,
    leadRunsOn: false,
    parts: [{ kind: 'words', text }],
    at: row === null ? null : filingStampTime(row.asked),
  };
}

/** One new version of the page: its sha, and when its sidecar was written (else when it was seen). */
export interface PageVersion {
  sha: string;
  at: number;
}

export type PageChatLine =
  

  | {
    kind: 'you'; key: string; text: string; at: number | null; echo: boolean; images?: readonly ChatPicture[];
    points?: readonly number[];
  }
  /** The lane's words, drawn by the chat's own reply. */
  | { kind: 'say'; key: string; row: ChatSay; at: number | null }
  /** One new version of the page. */
  | { kind: 'update'; key: string; sha: string; at: number };



export function hisPageWords(text: string): string {
  return hisPageSay(text).words;
}

/** {@link hisPageWords}, and the numbers of the points on the page that went with them. */
export function hisPageSay(text: string): { words: string; points: number[] } {
  const said = pageWordsOf(text);
  return said === null ? { words: text.trim(), points: [] } : pointsOf(wordsAlone(said.words));
}

/** Words compared for an echo that the transcript has caught up with: their spaces folded. */
function sameWords(a: string, b: string): boolean {
  return a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();
}

/** An echo is late by its own send at most this much behind the row that carries it, by the two clocks. */
const ECHO_SLACK_MS = 60_000;



export function pageChatLines(o: {
  turns: readonly ChatTurn[];
  echoes: readonly ChatEcho[];
  versions: readonly PageVersion[];
  since: number;
  note: string;
  opener?: ChatSay | null;
  aboutOnly?: boolean;
  /** Earlier versions of the same note whose talk counts as its own (a pinned note's pin followed it; lib/notePinFollow). */
  also?: readonly string[];
}): PageChatLine[] {
  const only = o.aboutOnly === true;
  const own = (file: string | null | undefined): boolean => file === o.note || (file != null && o.also !== undefined && o.also.includes(file));
  const about = (you: Pick<ChatYou, 'note'>): boolean => own(you.note);
  const began = (turn: ChatTurn): number | null => turn.startedAt ?? turn.you?.at ?? null;
  const from = o.turns.findIndex((turn) => (turn.you !== null && about(turn.you))
    || turn.rows.some((row) => row.kind === 'you' && about(row))
    || (!only && (began(turn) ?? Number.NEGATIVE_INFINITY) >= o.since));
  const lines: PageChatLine[] = [];
  if (o.opener) lines.push({ kind: 'say', key: o.opener.key, row: o.opener, at: o.opener.at });
  const heard: Array<{ text: string; at: number | null }> = [];
  const his = (you: ChatYou): void => {
    const { words: text, points } = hisPageSay(you.text);
    heard.push({ text: you.text, at: you.at });
    if (text !== '' || you.images.length > 0 || points.length > 0) {
      lines.push({ kind: 'you', key: `you:${you.key}`, text, at: you.at, echo: false, images: you.images, ...(points.length > 0 ? { points } : {}) });
    }
  };
   
  const counts = (you: ChatYou): boolean => !only || about(you);
  for (const turn of from === -1 ? [] : o.turns.slice(from)) {
    /* The lane's words count from his first message in the turn: all of a turn he opened, the rest after his. */
    let heardHim = turn.opener === 'you' && turn.you !== null && counts(turn.you);
    if (turn.you !== null && heardHim) {
      his(turn.you);
       
      for (const joined of turn.also ?? []) if (counts(joined)) his(joined);
    }
    for (const row of turn.rows) {
      if (row.kind === 'you') {
        if (!counts(row)) { if (only) heardHim = false; continue; }
        heardHim = true;
        his(row);
        continue;
      }
      if (row.kind === 'say' && heardHim) lines.push({ kind: 'say', key: `say:${row.key}`, row, at: row.at });
    }
  }
  /* His sends the transcript has not caught up with: each, unless a row of his already carries its words. */
  for (const echo of o.echoes) {
    if (only ? !own(echo.note) : echo.at < o.since && !own(echo.note)) continue;
    const caught = heard.some((row) => sameWords(row.text, echo.words) && (row.at === null || row.at >= echo.at - ECHO_SLACK_MS));
    const { words: text, points } = hisPageSay(echo.words);
    if (!caught && (text !== '' || echo.images.length > 0 || points.length > 0)) {
      lines.push({ kind: 'you', key: `echo:${echo.id}`, text, at: echo.at, echo: true, images: echo.images, ...(points.length > 0 ? { points } : {}) });
    }
  }
  for (const version of o.versions) lines.push({ kind: 'update', key: `update:${version.sha}`, sha: version.sha, at: version.at });
  /* IN TIME ORDER, and a line with no time keeps its place after the line before it. */
  let last = Number.NEGATIVE_INFINITY;
  const timed = lines.map((line, i) => {
    if (line.at !== null) last = Math.max(last, line.at);
    return { line, at: line.at ?? last, i };
  });
  timed.sort((a, b) => (a.at === b.at ? a.i - b.i : a.at - b.at));
  return timed.map((t) => t.line);
}



export type PageChatFoot =
  | { kind: 'live'; words: string; since: number | null }
  | { kind: 'waiting'; question: boolean };

export function pageChatFoot(o: {
  lines: readonly PageChatLine[];
  /** The lane chat's model, or null while the lane's transcript has not been read. */
  model: Pick<LaneChatModel, 'turns' | 'open' | 'live' | 'ask'> | null;
  /** The lane chat's own reading that the terminal holds the lane (lib/laneChat `waitingInTerminal`). */
  waiting: boolean;
  now: number;
  /** How long Thinking stands under a send the transcript has not carried, with the lane not at work. */
  aheadMs: number;
}): PageChatFoot | null {
  let mine: Extract<PageChatLine, { kind: 'you' }> | null = null;
  for (let i = o.lines.length - 1; i >= 0 && mine === null; i -= 1) {
    const line = o.lines[i]!;
    if (line.kind === 'you') mine = line;
  }
  if (mine === null) return null;
  const model = o.model;
  const busy = model !== null && model.open;
  let foot: { words: string; since: number | null } | null = null;
  if (mine.echo) {
    const young = mine.at === null || o.now - mine.at < o.aheadMs;
    if (busy) foot = { words: model.live?.words ?? THINKING, since: mine.at };
    else if (young) foot = { words: THINKING, since: mine.at };
  } else if (model !== null) {
    const latest = model.turns[model.turns.length - 1];
    const key = mine.key.slice('you:'.length);
    const holds = latest !== undefined && (latest.you?.key === key || latest.rows.some((row) => row.kind === 'you' && row.key === key));
    if (holds && latest.endedAt === null && model.open) {
      foot = { words: model.live?.words ?? THINKING, since: model.live?.since ?? latest.startedAt ?? mine.at };
    }
  }
  if (foot === null) return null;
  if (o.waiting) return { kind: 'waiting', question: model?.ask != null };
  return { kind: 'live', ...foot };
}

/** Versions kept for each note at most: a bound on memory only. */
const VERSIONS_KEPT = 50;

/** For each note: the last version seen, and the new versions seen since the first. */
const seen = new Map<string, { last: string; versions: PageVersion[] }>();

/**
 * THE VERSION THE STAGE RUNS NOW, for the note `key`: the first one seen is the version the window opened on, and
 * draws no line; each one after it that differs is a new version, at `at`. Answers the new versions seen so far.
 */
export function notePageVersion(key: string, sha: string, at: number): readonly PageVersion[] {
  const was = seen.get(key);
  if (was === undefined) {
    seen.set(key, { last: sha, versions: [] });
    return [];
  }
  if (sha === '' || sha === was.last) return was.versions;
  const now = { last: sha, versions: [...was.versions, { sha, at }].slice(-VERSIONS_KEPT) };
  seen.set(key, now);
  return now.versions;
}

/** For tests: forget every version seen. */
export function resetPageChatForTest(): void {
  seen.clear();
}
