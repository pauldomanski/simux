

import { filingStampTime } from './answers';
import { sayText, THINKING, type ChatRow, type ChatSay } from './laneChat';

 
export const NO_REPLY_WORDS = 'No reply in words';
export const RESTART_CLOSED_WORDS = 'Restarted before it answered';

/** How long after a turn ends a note it filed may carry its stamp: the lane files as it ends, and the stamp is the
 *  filing's own, to the minute. */
export const NOTE_SLACK_MS = 60_000;

/** One finished row of the block. */
export interface StepRow {
  key: string;
  /** A step the lane took, or a passing remark in its own words. */
  kind: 'step' | 'remark';
  /** Its words as the list says them once it is done. */
  words: string;
  /** A step said in the present while it is the one under way ("Reading the install log"), or null. */
  doing: string | null;
  /** When it began, ms since the epoch, or null with no stamp. */
  at: number | null;
  /** How long a step took, from its start to the start of what came next; null for a remark, for the row under way,
   *  and wherever either end carries no stamp. */
  took: number | null;
}

/** The row under way, the turn's one working line: the newest step, or Thinking when the lane's last act was its own
 *  words, or nothing yet. */
export interface StepLive {
  key: string;
  kind: 'step' | 'thinking';
  /** Said in the present. */
  words: string;
  /** When the turn began, for the line's one clock, or null. */
  since: number | null;
}

/** The one line a finished turn's rows become: how long it worked, and how many. */
export interface StepFold {
  /** How long the turn worked ({@link workedLine}), or {@link NO_REPLY_WORDS} over a finished turn that wrote no words;
   *  never a step's or a remark's own words. */
  words: string;
  /** How many rows are behind it; 0 only for a finished turn that took no step and wrote no words, whose line has
   *  nothing to open. */
  count: number;
  /** Beside {@link NO_REPLY_WORDS}: how long the turn worked; null when the words already say the time. */
  ms: number | null;
}

export interface StepBlock {
  /** A finished turn's one line; null while the turn works. */
  summary: StepFold | null;
  /** A finished turn's rows behind its one line, oldest first; none while the turn works. */
  folded: StepRow[];
  /** While the turn works, its one working line; null once it ends, and while it waits on him. */
  live: StepLive | null;
  /** Every text row the lane wrote in this turn, in order: under the summary line once ended, over the working line
   *  while at work. The same rows draw in both states. */
  answer: ChatSay[];
}

export interface StepFacts {
  /** The turn's own key, so the Thinking row has one of its own. */
  key: string;
  /** The turn's rows in the order they happened (lib/laneChat `ChatTurn.rows`). */
  rows: readonly ChatRow[];
  /** The turn is at work and drawn live. */
  live: boolean;
  /** The turn at work is held on something that is not work: a question waiting on him, or the terminal holding the
   *  lane. Nothing is under way then; every row is finished. */
  held?: boolean;
  /** When a question waiting on him was put, which ends the row before it. */
  heldAt?: number | null;
  startedAt: number | null;
  endedAt: number | null;
  /** How long the turn worked by the CLI's own count (lib/laneChat `ChatTurn.workedMs`), or null without one: what the
   *  finished turn's one line says. */
  workedMs?: number | null;
  /** The turn put a question to him (answered or waiting): its card is its reply, so a turn with no words of its own
   *  still reads the worked time. */
  asked?: boolean;
  /** His turn is followed by an estate restart, as the chat model already knows. */
  restartClosed?: boolean;
  /** The CLI refused this run: its one plain line (lib/laneChat `refusalLine`), which the finished turn's line says in
   *  place of "No reply in words" or its worked time. Null or absent for every other turn. */
  refusedLine?: string | null;
  /** The run at work has had no new row for this long (lib/laneChat `stillWorkingFor`), or null or absent: the working
   *  line then says it is still at it ({@link stillWorking}). */
  quietMs?: number | null;
}



export function stillWorking(words: string, quietMs: number): string {
  const minutes = Math.max(1, Math.floor(quietMs / 60_000));
  const doing = /^[A-Z][a-z]+ing\b/.test(words)
    ? `Still ${/^[A-Z][a-z]/.test(words) ? words.charAt(0).toLowerCase() + words.slice(1) : words}`
    : 'Still working';
  return `${doing}, no new step for ${minutes} min`;
}



export function workedLine(ms: number | null): string {
  return ms === null ? 'Worked' : `Worked ${stepClock(ms)}`;
}

function isSay(row: ChatRow): row is ChatSay {
  return row.kind === 'say';
}

/** The first stamp in a run of rows, or null. */
function firstAt(rows: ReadonlyArray<{ at: number | null }>): number | null {
  for (const row of rows) if (row.at !== null) return row.at;
  return null;
}

/**
 * THE BLOCK A TURN DRAWS. While it works: its words so far and the ONE working line ({@link liveBlock}). Once it ends:
 * its steps folded into one line, and all its words as the answer.
 */
export function stepBlock(facts: StepFacts): StepBlock {
  const rows = facts.rows.filter((row) => row.kind === 'say' || row.kind === 'steps');
  if (facts.live) return liveBlock(facts, rows);
  let lastSteps = -1;
  rows.forEach((row, i) => { if (row.kind === 'steps') lastSteps = i; });
  const cut = lastSteps + 1;
  /* Every assistant text row belongs to the reply, even when a closing line follows the last step. */
  const answer = rows.filter(isSay);
  /* Keep the existing step timing boundaries, including intervening words when a closing reply follows the steps. */
  const closing = rows.slice(cut).filter(isSay);
  const timed: StepRow[] = [];
  for (const row of rows.slice(0, cut)) {
    if (row.kind === 'steps') {
      for (const step of row.steps) {
        timed.push({ key: step.key, kind: 'step', words: step.words, doing: step.doing, at: step.at, took: null });
      }
    } else if (row.kind === 'say' && closing.length > 0) {
      const words = sayText(row);
      if (words !== '') timed.push({ key: row.key, kind: 'remark', words, doing: null, at: row.at, took: null });
    }
  }
  /* The last step still ends at the closing words, or at the turn's end when no words follow it. */
  const end = firstAt(closing) ?? facts.endedAt;
  timed.forEach((item, i) => {
    if (item.kind !== 'step' || item.at === null) return;
    const next = firstAt(timed.slice(i + 1)) ?? end;
    item.took = next === null ? null : Math.max(0, next - item.at);
  });
  const folded = timed.filter((item) => item.kind === 'step');

  const silent = answer.length === 0 && facts.asked !== true;
  const silentWords = facts.restartClosed === true ? RESTART_CLOSED_WORDS : NO_REPLY_WORDS;
  let summary: StepFold | null = null;
  const refused = facts.refusedLine ?? null;
  if (refused !== null) {
    

    const from = firstAt(timed);
    const span = from === null || end === null ? null : Math.max(0, end - from);
    summary = { words: refused, count: folded.length, ms: folded.length > 0 ? workedOf(facts) ?? span : null };
  } else if (folded.length > 0) {
    const from = firstAt(timed);
    const span = from === null || end === null ? null : Math.max(0, end - from);
    

    summary = silent
      ? { words: silentWords, count: folded.length, ms: workedOf(facts) ?? span }
      : { words: workedLine(workedOf(facts) ?? span), count: folded.length, ms: null };
  } else if (silent) {
    summary = { words: silentWords, count: 0, ms: null };
  }
  return { summary, folded, live: null, answer };
}



function liveBlock(facts: StepFacts, rows: readonly ChatRow[]): StepBlock {
  const answer = rows.filter(isSay);
  if (facts.held === true) return { summary: null, folded: [], live: null, answer };
  const last = rows[rows.length - 1];
  const step = last !== undefined && last.kind === 'steps' ? last.steps[last.steps.length - 1] : undefined;
  /* With no start on record, the newest stamp the turn holds, as the row under way read it before. */
  const since = facts.startedAt ?? step?.at ?? [...answer].reverse().find((say) => say.at !== null)?.at ?? null;
  const quiet = facts.quietMs ?? null;
  const said = (words: string): string => (quiet === null ? words : stillWorking(words, quiet));
  const live: StepLive = step !== undefined
    ? { key: step.key, kind: 'step', words: said(step.doing ?? step.words), since }
    : { key: `${facts.key}:thinking`, kind: 'thinking', words: said(THINKING), since };
  return { summary: null, folded: [], live, answer };
}

/** How long a finished turn worked: the CLI's own count, else from its start to its end, else null. */
function workedOf(facts: StepFacts): number | null {
  if (facts.workedMs !== undefined && facts.workedMs !== null) return facts.workedMs;
  return facts.startedAt !== null && facts.endedAt !== null ? Math.max(0, facts.endedAt - facts.startedAt) : null;
}

/** A time as the list says it: minutes and seconds ("0:07", "2:41"), and hours past sixty minutes ("1:02:05"). */
export function stepClock(ms: number): string {
  const whole = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/**
 * THE NOTE EACH FINISHED TURN FILED, by the turn's key: of the lane's own notes, the newest one stamped between the
 * minute its turn began and a minute after it ended (a lane files its note as it ends its turn, and the stamp is to the
 * minute). A turn that is still at work has none yet, and `skip` names a note drawn elsewhere in the chat already (the
 * one he opened there), so it never stands twice. Where two turns could hold a note, the later one does, as the chat
 * stands an opened note after the last turn that began before it (lib/chatNote `chatNoteSlot`).
 */
export function turnNotes<T extends { file: string; asked?: string }>(
  turns: ReadonlyArray<{ key: string; startedAt: number | null; endedAt: number | null }>,
  rows: readonly T[],
  skip: string | null = null,
): Map<string, T> {
  const found = new Map<string, { row: T; at: number }>();
  for (const row of rows) {
    if (row.file === skip) continue;
    const at = filingStampTime(row.asked ?? '');
    if (at === null) continue;
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      const turn = turns[i]!;
      if (turn.startedAt === null || turn.endedAt === null) continue;
      if (Math.floor(turn.startedAt / 60_000) * 60_000 > at || at > turn.endedAt + NOTE_SLACK_MS) continue;
      const was = found.get(turn.key);
      if (was === undefined || at > was.at || (at === was.at && row.file > was.row.file)) found.set(turn.key, { row, at });
      break;
    }
  }
  return new Map([...found].map(([key, { row }]) => [key, row]));
}
