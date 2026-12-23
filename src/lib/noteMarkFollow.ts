

import {
  answerId, dispositionOf, markCleared, markRead, rowHost, rowId, unclear,
  type AnswerDisposition, type AnswerMarks, type AnswerRowRead,
} from './answers';
import { inboxMarkDigest, NO_DIGEST } from './inboxMarks';

/** What he did to each note, by {@link noteMarkKey}. A missing key is no mark; only `read` and `cleared` are kept. */
export type AnswerNoteMarks = Record<string, 'read' | 'cleared'>;

/** How many notes are kept, newest filing first: weeks of his marks at the estate's rate, more than the listing's own
 *  fourteen day window, which is the span in which a renamed note can come back. */
export const ANSWER_NOTE_MARKS_MAX = 5_000;

/** The note's key, `<host>::<file>#<digest>` (no host word for the estate), or null for a note with no digest. */
export function noteMarkKey(row: AnswerRowRead): string | null {
  const digest = inboxMarkDigest(row).trim();
  if (digest === '' || digest === NO_DIGEST) return null;
  const host = rowHost(row);
  return `${host === '' ? '' : `${host}::`}${row.file}#${digest}`;
}

/** A note's mark, prototype safe: anything but the two kept values reads as none. */
function noted(notes: AnswerNoteMarks, key: string): AnswerDisposition {
  if (!Object.prototype.hasOwnProperty.call(notes, key)) return 'unread';
  const d = notes[key];
  return d === 'read' || d === 'cleared' ? d : 'unread';
}

/** The file stamp a key leads with, for the bound: the part after the host word. */
function keyStamp(key: string): string {
  const at = key.lastIndexOf('::');
  return at < 0 ? key : key.slice(at + 2);
}

/** One note set to one disposition, bounded; the same map when it already stands there. */
function setNote(notes: AnswerNoteMarks, key: string, to: AnswerDisposition): AnswerNoteMarks {
  if (noted(notes, key) === to) return notes;
  const next = { ...notes };
  if (to === 'unread') {
    delete next[key];
    return next;
  }
  next[key] = to;
  const keys = Object.keys(next);
  if (keys.length <= ANSWER_NOTE_MARKS_MAX) return next;
  /* THE NEWEST FILINGS SURVIVE, and the mark just made always does (lib/answers `boundMarks`' own rule). */
  const rest = keys.filter((k) => k !== key).sort((a, b) => keyStamp(b).localeCompare(keyStamp(a)));
  const kept: AnswerNoteMarks = { [key]: to };
  for (const k of rest.slice(0, ANSWER_NOTE_MARKS_MAX - 1)) kept[k] = next[k];
  return kept;
}

/** One row's own id raised or lowered to a disposition through the bounded mutators of lib/answers. */
function setRow(marks: AnswerMarks, id: string, to: AnswerDisposition): AnswerMarks {
  const was = dispositionOf(marks, id);
  if (was === to) return marks;
  if (to === 'cleared') return markCleared(marks, id);
  if (to === 'read') return was === 'cleared' ? unclear(marks, id) : markRead(marks, id);
  const next = { ...marks };
  delete next[id];
  return next;
}

/** Read the map off estate.json: a mangled entry costs only itself. */
export function readNoteMarks(value: unknown): AnswerNoteMarks {
  const out: AnswerNoteMarks = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out;
  for (const [key, d] of Object.entries(value as Record<string, unknown>)) {
    if (key !== '' && (d === 'read' || d === 'cleared')) out[key] = d;
  }
  return out;
}

/**
 * After a mark on one row: its note takes the row's disposition, unread included (the fold's unread toggle drops
 * both). A row the listing does not hold has no digest to name, so nothing changes.
 */
export function recordNoteMark(
  notes: AnswerNoteMarks, marks: AnswerMarks, rows: readonly AnswerRowRead[], lane: string, file: string, host: string,
): AnswerNoteMarks {
  const named = host.trim();
  const row = rows.find((r) => r.lane === lane && r.file === file && rowHost(r) === named);
  const key = row === undefined ? null : noteMarkKey(row);
  return key === null ? notes : setNote(notes, key, dispositionOf(marks, answerId(lane, file, named)));
}

/**
 * On every reading. A row's own mark wins and is written to its note; a row with none takes its note's mark, which is
 * how a note listed under a renamed lane keeps what he did to it.
 */
export function followNoteMarks(
  marks: AnswerMarks, notes: AnswerNoteMarks, rows: readonly AnswerRowRead[],
): { marks: AnswerMarks; notes: AnswerNoteMarks } {
  let nextMarks = marks;
  let nextNotes = notes;
  for (const row of rows) {
    const key = noteMarkKey(row);
    if (key === null) continue;
    const id = rowId(row);
    const own = dispositionOf(nextMarks, id);
    const its = noted(nextNotes, key);
    if (own === its) continue;
    if (own === 'unread') nextMarks = setRow(nextMarks, id, its);
    else nextNotes = setNote(nextNotes, key, own);
  }
  return { marks: nextMarks, notes: nextNotes };
}
