/* The task marker line: what a lane says back, and how DMUX reads it.
 *
 * TASKS.md section 6: "An acknowledgment is anything the far side emits that
 * names the task id. Progress arrives the same way." That sentence is the
 * intent; this file is the part that has to survive a terminal.
 *
 * THE PROBLEM WITH THE LITERAL READING, and it is why this file exists: the
 * packet DMUX sends CONTAINS the task id, and a TUI echoes what it was
 * given. A reader that acknowledged on the first sighting of the id would
 * acknowledge DMUX's own paste, every time, on every lane, and the
 * `acknowledged` state would mean nothing at all. That is the exact failure
 * the three states were separated to prevent, arriving through the back
 * door.
 *
 * SO THE READING IS ANCHORED, twice over:
 *
 *   1. A marker counts only at the START of a line, after nothing but
 *      whitespace and the box drawing a TUI puts in its gutter.
 *   2. The packet NEVER puts a marker at the start of one of its own lines:
 *      `renderPacket` writes the instruction as a sentence with the marker
 *      inside it. So the echo of the packet cannot satisfy rule 1.
 *
 * Rule 2 is a property of a different file, which is exactly the kind of
 * pairing that rots, so `tests/tasks.test.ts` feeds the rendered packet
 * through `markerSignals` and asserts it produces NOTHING. A reader that
 * reports zero may be blind, so the same block feeds it lines it MUST read
 * and asserts every one.
 *
 * THE VOCABULARY, which the packet teaches the worker:
 *
 *   DMUX-TASK <id> ack
 *   DMUX-TASK <id> progress <what happened>
 *   DMUX-TASK <id> blocked <why>
 *   DMUX-TASK <id> done <files, commit or PR>
 *   DMUX-TASK <id> failed <why>
 */

import type { TaskSignal, TaskSignalFacts } from '../../types/tasks';
import { mintSignal, type EvidenceTarget } from './evidence';

/** The word every marker starts with. Deliberately not a word a lane emits
 *  by accident, and deliberately not this app's name alone. */
export const MARKER = 'DMUX-TASK';

/** What a TUI may put in front of a line and still mean the line: a box
 *  drawing gutter, a prompt caret, a bullet, and whitespace. */
const GUTTER = /^[\s>|│┃┊▎•*]*/;

/* Walk r11 measured a tmux client stream where a line feed cleared the tracked
 * row before an absolute H move separated painted marker text from its next
 * row. Every vertical paint ends the rendered row, and H also ends one after
 * text or a tracked row change while a same-row move before text stays silent. */
const PAINTED_BOUNDARY = /\r\n?|\n|\u001b[DME]|\u001b\[[0-9]*[ABEFSTd]|\u001b\[[0-9]*;[0-9]*f|\u001b\[([0-9]+);[0-9]+H/g;

/* Walk r9 also measured a charset designation between the bullet and the
 * marker. Strip complete terminal controls by family before the gutter is
 * removed, including strings whose payload must disappear with the control.
 * The final alternative is the terminal ESC grammar: intermediates followed
 * by a final byte. It covers charset designations and single-byte controls
 * without leaving less common designations standing in front of a marker. */
const TERMINAL_ESCAPE = /\u001b\](?:[^\u0007\u001b]|\u001b(?!\\))*(?:\u0007|\u001b\\)|\u001b[PX_^](?:[^\u001b]|\u001b(?!\\))*\u001b\\|\u001b\[[0-?]*[ -/]*[@-~]|\u001b[ -/]*[0-~]/g;

/* A control string may contain CR or LF that the terminal ignores. Remove the
 * payload before looking for painted rows, or hidden marker words can become
 * an anchored line. The tail tokens carry an unterminated string across the
 * same arbitrary PTY chunks TaskWatch carries without exposing its payload. */
const OSC_TAIL = '\u0000DMUX-OSC-TAIL\u0000';
const ST_TAIL = '\u0000DMUX-ST-TAIL\u0000';

function withoutTerminalStrings(text: string): string {
  let out = '';
  let string: 'osc' | 'st' | null = null;
  for (let at = 0; at < text.length;) {
    if (string === null && text.startsWith(OSC_TAIL, at)) {
      string = 'osc';
      at += OSC_TAIL.length;
      continue;
    }
    if (string === null && text.startsWith(ST_TAIL, at)) {
      string = 'st';
      at += ST_TAIL.length;
      continue;
    }
    if (string !== null) {
      if (text[at] === '\u001b' && text[at + 1] === undefined) {
        return `${out}${string === 'osc' ? OSC_TAIL : ST_TAIL}\u001b`;
      }
      if (string === 'osc' && text[at] === '\u0007') {
        string = null;
        at += 1;
        continue;
      }
      if (text[at] === '\u001b' && text[at + 1] === '\\') {
        string = null;
        at += 2;
        continue;
      }
      at += 1;
      continue;
    }
    if (text[at] === '\u001b' && text[at + 1] === ']') {
      string = 'osc';
      at += 2;
      continue;
    }
    if (text[at] === '\u001b' && text[at + 1] !== undefined && 'PX_^'.includes(text[at + 1])) {
      string = 'st';
      at += 2;
      continue;
    }
    out += text[at];
    at += 1;
  }
  if (string === 'osc') out += OSC_TAIL;
  if (string === 'st') out += ST_TAIL;
  return out;
}

export function paintedLineBreaks(text: string): string {
  const terminalText = withoutTerminalStrings(text);
  let row: number | null = null;
  let boundaryEnd = 0;
  let hasPaintedText = false;
  return terminalText.replace(PAINTED_BOUNDARY, (
    sequence: string,
    absoluteRow: string | undefined,
    offset: number,
  ) => {
    hasPaintedText ||= terminalText.slice(boundaryEnd, offset).replace(TERMINAL_ESCAPE, '').length > 0;
    boundaryEnd = offset + sequence.length;
    if (sequence === '\n' || sequence.startsWith('\r')) {
      if (sequence === '\n') row = null;
      hasPaintedText = false;
      return '\n';
    }
    if (absoluteRow !== undefined) {
      const next = Number(absoluteRow);
      const changed = hasPaintedText || (row !== null && row !== next);
      row = next;
      if (changed) hasPaintedText = false;
      return `${changed ? '\n' : ''}${sequence}`;
    }
    row = null;
    hasPaintedText = false;
    return '\n';
  });
}

/** Strip the terminal's own decoration from one line, then the gutter. What
 *  is left is what the far side wrote. */
export function bareLine(line: string): string {
  /* ANCHORED ON THE ESCAPE BYTE, never on a bare bracket: a pattern that
   * ate any `[...]` would eat `[1]` out of a lane's own prose, which is
   * text rather than decoration. */
  const bare = line.replace(TERMINAL_ESCAPE, '').replace(/\r/g, '');
  return bare.replace(GUTTER, '').trimEnd();
}

/**
 * Every marker this text carries for `target`, in the order it carried
 * them. Text from any number of PTY chunks may be handed in; the caller
 * keeps the unterminated tail.
 *
 * A marker for a DIFFERENT task id is not this task's business and is not
 * returned. A marker word this build does not know is not returned either:
 * a lane inventing a verb is not evidence of anything.
 *
 * THE SIGNAL IS MINTED FOR THE TASK WHOSE ID IT MATCHED. Round 19's version
 * dropped that fact on the floor: what came back carried a kind, an instant,
 * a detail and the raw line, and nothing about who it was for, so a signal
 * read off task A's lane completed task B when somebody handed it over.
 * `target` is the address, it is what the id below is matched against, and
 * `noteSignal` will spend the signal at that address and nowhere else.
 */
export interface AddressedTaskSignal {
  readonly target: EvidenceTarget;
  readonly signal: TaskSignal;
}

function signalFacts(verb: string, detail: string, line: string, at: string): TaskSignalFacts | null {
  switch (verb) {
    case 'ack':
      return { kind: 'ack', at, raw: line };
    case 'progress':
      return { kind: 'progress', at, detail, raw: line };
    case 'blocked':
      return { kind: 'blocked', at, detail, raw: line };
    case 'done':
      return { kind: 'done', at, detail, raw: line };
    case 'failed':
      return { kind: 'failed', at, detail, raw: line };
    default:
      return null;
  }
}

/** Read each completed line once and address every accepted marker to the
 *  watched task whose exact id it names. */
export function markerSignalsForTargets(
  text: string,
  targets: readonly EvidenceTarget[],
  at: string,
): AddressedTaskSignal[] {
  const byTask = new Map<string, EvidenceTarget[]>();
  for (const target of targets) {
    const held = byTask.get(target.taskId) ?? [];
    held.push(target);
    byTask.set(target.taskId, held);
  }
  const out: AddressedTaskSignal[] = [];
  for (const raw of paintedLineBreaks(text).split('\n')) {
    const line = bareLine(raw);
    if (!line.startsWith(MARKER)) continue;
    const rest = line.slice(MARKER.length).trim();
    const boundary = rest.search(/\s/);
    const taskId = boundary === -1 ? rest : rest.slice(0, boundary);
    const addressed = byTask.get(taskId);
    if (!addressed) continue;
    const tail = rest.slice(taskId.length).trim();
    const space = tail.indexOf(' ');
    const verb = (space === -1 ? tail : tail.slice(0, space)).toLowerCase();
    const detail = space === -1 ? '' : tail.slice(space + 1).trim();
    const facts = signalFacts(verb, detail, line, at);
    if (!facts) continue;
    for (const target of addressed) out.push({ target, signal: mintSignal(facts, target) });
  }
  return out;
}

export function markerSignals(text: string, target: EvidenceTarget, at: string): TaskSignal[] {
  return markerSignalsForTargets(text, [target], at).map(({ signal }) => signal);
}

/** The sentence the packet uses to teach the vocabulary. It is written as
 *  prose ON PURPOSE, so that no line of it begins with the marker and the
 *  echo of the packet can never be read as the lane answering. */
export function markerInstructions(taskId: string): string[] {
  return [
    `Report progress by printing a line that starts with ${MARKER} followed by ${taskId} and one word.`,
    `The words are: ack when you have read this, progress with what you did, blocked with the reason,`,
    `done with the files, commit or pull request you produced, and failed with the reason.`,
    `Nothing else is read as a report, and a done with no result named is treated as work to review.`,
  ];
}
