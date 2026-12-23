

import type { JSX } from 'react';
import { rowHost, type AnswerRowRead } from '../../lib/answers';
import { seatForAddress } from '../../lib/laneMap';
import { useStore } from '../../store/useStore';
import Plate from '../avatar/Plate';
import NoteKindMark, { markLineSize, NOTE_KIND_MARK_SIZE } from './NoteKindMark';
import { rowKind } from '../../lib/noteKind';

/** The square's side, the first prototype's 22 points. */
export const NOTE_ROW_GLYPH_PX = 22;

/** THE LANE'S OWN MARK FOR A NOTE: the seat that holds the note's lane draws the mark the left side draws for it; a lane
 *  no seat holds draws the set's face for its address, as the inbox always has. */
export function LaneRowMark({ row }: { row: AnswerRowRead }): JSX.Element {
  const seat = useStore((s) => seatForAddress(s.projects, { host: rowHost(row), lane: row.lane })?.id ?? null);
  return seat !== null
    ? <Plate kind="agent" id={seat} size={NOTE_ROW_GLYPH_PX} />
    : <Plate kind="lane" id={row.lane} size={NOTE_ROW_GLYPH_PX} />;
}

export default function NoteRowGlyph({ row }: { row: AnswerRowRead }): JSX.Element {
  /* THE SLOT: the one line that draws the square. */
  

  return <NoteKindMark kind={rowKind(row)} size={markLineSize(NOTE_KIND_MARK_SIZE)} ground={false} />;
}
