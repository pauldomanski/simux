/* WHAT EVERY TYPE'S PRESENTER IS GIVEN (the kinds seam, components/kinds/registry). One shape for the stage and for the
 * dropdown under a row in the inbox, so a type's designer draws both places from the same facts. */
import type { ReactNode } from 'react';
import type { AnswerRowRead } from '../../lib/answers';
import type { StageNote } from '../../lib/stageNote';
import type { KindSlug } from './slug';



export type Placement = 'stage' | 'inline' | 'chat';

export interface KindProps {
  /** The type being drawn. */
  slug: KindSlug;
  /** Where it is drawn: on the stage, in the dropdown under its row, or in the lane's chat. In the chat a presenter
   *  draws its compact form, the one it draws under its row: the chat note stands in a reply scope of the note's own
   *  above it and draws the note's head (its title and line, as the open row does), but no row stands around it. */
  where: Placement;
  /** The note's inbox row. Null only on the stage, when the note was opened before the list held its row. */
  row: AnswerRowRead | null;
  /** The note as it stands on the stage (lib/stageNote): its box, lane and file, and how the stage opened it. Null in
   *  the dropdown and in the chat. */
  note: StageNote | null;
  /** Take it away: off the stage and back to the chat, the dropdown folded with the keys back on its row, or out of
   *  the chat with the keys back in the message box. */
  onClose: () => void;
  /** The stage sheet head's doors slot, where a page, a PDF or a picture puts its doors. Null in the dropdown and in
   *  the chat, and on the stage until the head has mounted. */
  doorsSlot: HTMLElement | null;
  /** WHAT SIMUX DRAWS FOR THIS NOTE IN THIS PLACE TODAY, ready to render. A presenter not yet designed draws exactly
   *  this, so the seam changes nothing he sees; a designed one draws its own and may still use it for a part. */
  today: ReactNode;
}
