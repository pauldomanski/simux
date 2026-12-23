

import {
  answerGroups, feedRows, groupFinished, noteRowOf, rowHost, struckAnswers, type AnswerMarks, type AnswersFeed,
} from './answers';
import type { StageNote } from './stageNote';

/** How long a note stays on the stage after it has left the inbox, so "Sent." is seen before the chat comes back. */
export const STAGE_NOTE_SENT_MS = 1_500;

/** The two lines a note that cannot be drawn says, instead of an empty frame. */
export const STAGE_NOTE_GONE_WORDS = {
  gone: 'This note is no longer here.',
  failed: 'This could not be opened. Try again.',
} as const;

/** Where a note on the stage stands against his list: in it, filed (ticked, answered, struck), gone from a fresh
 *  listing, or unknown because the inbox has no fresh reading. */
export type StageNoteStanding = 'listed' | 'finished' | 'absent' | 'unknown';

/** Where this note stands, from the feed and his marks as the inbox reads them (lib/laneInboxList `listedByDefault`'s
 *  finished rule: one group per answer, the struck set read off the whole listing). */
export function stageNoteStanding(
  note: Pick<StageNote, 'host' | 'lane' | 'file'>,
  feed: AnswersFeed,
  marks: AnswerMarks,
): StageNoteStanding {
  if (feed.kind !== 'read') return 'unknown';
  const rows = feedRows(feed);
  const row = rows.find((r) => r.lane === note.lane && r.file === note.file && rowHost(r) === note.host);
  /* A stand in is an older reading: a row missing from it is not a row gone. A note only a lane's own read brought
   * (lib/laneRead, ask 0635e2) was never in his list, so no listing can say it left: it stands as listed. */
  if (row === undefined) {
    if (noteRowOf(feed, note) !== undefined) return 'listed';
    return feed.lastRead !== undefined ? 'unknown' : 'absent';
  }
  const lane = rows.filter((r) => r.lane === note.lane && rowHost(r) === note.host);
  const group = answerGroups(lane).find((g) => g.head === row || g.repeats.includes(row));
  if (group === undefined) return 'listed';
  return groupFinished(marks, group, struckAnswers(rows)) ? 'finished' : 'listed';
}

/* THE NOTES SEEN IN HIS LIST WHILE ON A STAGE, by the note's identity and the moment it was put up, so a note put up
 * again starts afresh and nothing here outlives a note's own stay by more than a handful of keys. */
const LISTED_MOST = 64;
const listed = new Set<string>();

function listedKey(note: Pick<StageNote, 'host' | 'lane' | 'file' | 'at'>): string {
  return `${note.host}\u0000${note.lane}\u0000${note.file}\u0000${note.at}`;
}

/** This note was seen in his list while it stood on the stage. */
export function noteStageNoteListed(note: Pick<StageNote, 'host' | 'lane' | 'file' | 'at'>): void {
  const key = listedKey(note);
  if (listed.has(key)) return;
  if (listed.size >= LISTED_MOST) {
    const oldest = listed.values().next().value;
    if (oldest !== undefined) listed.delete(oldest);
  }
  listed.add(key);
}

/** Was this note seen in his list while it stood on the stage? */
export function stageNoteWasListed(note: Pick<StageNote, 'host' | 'lane' | 'file' | 'at'>): boolean {
  return listed.has(listedKey(note));
}

/** Has this note left his list, so its frame should close? Only a note seen in the list, and only on a fresh reading. */
export function stageNoteLeftList(standing: StageNoteStanding, wasListed: boolean): boolean {
  return wasListed && (standing === 'finished' || standing === 'absent');
}

/** The line a note that cannot be drawn says: gone when it stood in his list and a fresh listing no longer holds it,
 *  else that it could not be opened. */
export function stageNoteGoneLine(standing: StageNoteStanding, wasListed: boolean): string {
  return wasListed && standing === 'absent' ? STAGE_NOTE_GONE_WORDS.gone : STAGE_NOTE_GONE_WORDS.failed;
}

/** Every note forgotten, for a test. */
export function resetStageNoteListedForTest(): void {
  listed.clear();
}
