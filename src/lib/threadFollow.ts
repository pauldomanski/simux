

import { feedRows, type AnswersFetch } from './answers';
import { replaceKeptNotes, keptNotes } from './noteChatKeep';
import { pinKey } from './notePin';
import { newerVersions } from './notePinFollow';
import { keepPageChatDraft, pageChatFold, pageChatKey } from './pageChatFold';
import { notesOnStages, replaceNotesOnStages, type StageNote } from './stageNote';
import { threadFollowed } from './noteThread';

/** Move every open or remembered card note to its newest version. `cleared` says whether he has ticked or answered a note.
 *  A stand in for a reading proves nothing about newer notes, so it moves nothing. */
export function followThreadNotes(feed: AnswersFetch, cleared: (note: Pick<StageNote, 'host' | 'lane' | 'file'>) => boolean): void {
  if (feed.kind !== 'read' || feed.lastRead !== undefined) return;
  const open = [...notesOnStages(), ...keptNotes()].filter((note) => note.kind === 'card');
  if (open.length === 0) return;
  const rows = feedRows(feed);
  if (rows.length === 0) return;
  const newer = newerVersions(rows, open);
  if (newer.size === 0) return;
  const moved = new Set<string>();
  const next = (note: StageNote): StageNote | null => {
    if (note.kind !== 'card') return null;
    const to = newer.get(pinKey(note));
    if (to === undefined || cleared(note) || cleared(to)) return null;
    if (!moved.has(pinKey(note))) {
      moved.add(pinKey(note));
      const words = pageChatFold(pageChatKey(note)).draft;
      if (words !== '' && pageChatFold(pageChatKey(to)).draft === '') keepPageChatDraft(pageChatKey(to), words);
      threadFollowed(note, to);
    }
    return { ...note, host: to.host, lane: to.lane, file: to.file, was: [...(note.was ?? []), note.file] };
  };
  replaceNotesOnStages(next);
  replaceKeptNotes(next);
}
