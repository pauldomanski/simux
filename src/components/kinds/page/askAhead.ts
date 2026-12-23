

import { rowHost, type AnswerRowRead } from '../../../lib/answers';
import { findLivePage } from '../../../lib/livePage';
import { mediaDoorReading } from '../../../lib/mediaDoor';
import { stagePageDoor } from '../../../lib/stagePage';
import { useStore } from '../../../store/useStore';
import { kindSlugOf } from '../slug';
import { PAGE_DOOR_WAIT_MS } from './index';
import { handedPageAwaits, handedPageRead, pageHandedOf, readPageAhead } from './pageDoc';
import { holdPageAsk, notePageReadOnly, pageNoteAsking, pageNoteReadOnly, type PageNoteOf } from './readOnly';

/** The notes whose page the door has said it serves, this session: never asked again. */
const served = new Set<string>();

function keyOf(of: PageNoteOf): string {
  return `${of.host}\u0000${of.lane}\u0000${of.file}`;
}

/** ASK THE DOOR FOR THIS NOTE'S PAGE NOW, ahead of his press, unless its answer is known or on its way. */
export function askPageDoorAhead(row: AnswerRowRead): void {
  /* THE PAGE IS READ AHEAD TOO, so the rule's word is known by his press and the first frame drawn is the right one (a
   * page that runs asks its door once the word says so; a book never does). */
  if (handedPageAwaits(row)) {
    /* ONLY ONCE THE WORD IS IN: a read that failed says no word (page/pageDoc), and asking again at once would only read
     * again, round and round. Pointing at a row is not a press: this is only the one read of a page never read here
     * (page/pageDoc, the one freshness rule), never a second read of a page held or ended. */
    const going = readPageAhead(row);
    if (going !== null) void going.then(() => { if (handedPageRead(row) !== undefined) askPageDoorAhead(row); }, () => undefined);
    return;
  }
  if (!useStore.getState().stageProto.openOnStage || kindSlugOf(row, handedPageRead(row)) !== 'page') return;
  const of = { host: rowHost(row), lane: row.lane, file: row.file };
  if (pageNoteReadOnly(of) || served.has(keyOf(of)) || pageNoteAsking(of) !== null) return;
  /* The page the note hands him, and its door, read exactly as its window reads them. A note that hands him no page
   * draws what SIMUX draws today, and the window never moves it. */
  const handed = pageHandedOf(row);
  if (handed === null) return;
  const door = stagePageDoor(handed.delivery, handed.target, of.host, { lane: of.lane, file: of.file });
  if (door === null) {
    notePageReadOnly(of);
    return;
  }
  const ask = (async (): Promise<void> => {
    const origin = await mediaDoorReading();
    if (origin === null) return;
    const found = await findLivePage(door.media, origin);
    if (found === null) notePageReadOnly(of);
    else served.add(keyOf(of));
  })().catch(() => undefined);
  holdPageAsk(of, ask, PAGE_DOOR_WAIT_MS);
}

/** Every answer this file holds forgotten, for a test. */
export function resetPageAsksForTest(): void {
  served.clear();
}
