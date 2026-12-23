

import { answerBody, rowCategory, rowHeadText, type AnswerRowRead } from '../../lib/answers';
import { noteFacts } from '../../lib/noteKind';
import { stepsOpenOnStage } from '../../lib/noteSteps';
import { sendsEmail } from './action/email';
import { soundSetOf } from './sound/soundSet';
import { kindSlugOf, type KindSlug } from './slug';
import type { Placement } from './types';

/* ---- PLACEMENT: ONE LINE PER TYPE --------------------------------------------------------------------------------------
 * The reason for each is in the comment above its line. The blank line between each two keeps two edits apart, so
 * branches that each change one line join with no conflict. */
export const PLACEMENT: Record<KindSlug, Placement> = {
  /* A picture handed to him expands under its row; its View puts it on the stage at its own pixels. A picture to judge
   * is a gallery. */
  picture: 'inline',

  /* Pictures to judge: one large, a strip, Pass and Fail, on the eval's own stage. */
  gallery: 'stage',

  /* A film handed to him expands under its row and its View plays it on the stage; films to judge are an eval, which
   * takes the stage by its row whatever this line says. */
  film: 'inline',

  /* A sound is heard, not looked at: the board judges in the panel, and his lane and his stage stay as they are. */
  sound: 'inline',

  /* A page handed to him expands under its row as its page card; its View runs it on the stage, or reads it there when
   * no live prototype stands behind it. A round of pages to judge is an eval and takes the stage. */
  page: 'inline',

  /* A PDF handed to him expands under its row; its View stands its pages on the stage. */
  document: 'inline',

  /* Writing to judge reads at a reading measure, tile by tile, on the eval's own stage. */
  writing: 'stage',

  /* Two things side by side, judged on the stage. */
  pair: 'stage',

  /* Words he answers the lane with, in the reply box under the row (18 Oct 08:57Z). */
  question: 'inline',

  /* Two to four options, a default and a deadline: a few lines and one press, under the row. */
  decision: 'inline',

  /* A step he takes, then Done or Could not, under the row, an email to send included (below). */
  action: 'inline',

  /* Status bullets: the lane's news, read and ticked off under its row. */
  update: 'inline',

  /* A status note with a file in hand: what the lane did, its file's tile, doors and first lines. Read it all takes
   * the stage, by its own press. */
  file: 'inline',

  /* A status line with one address ("Your post went up at 16:15"); the address opens in SIMUX's browser. */
  link: 'inline',
};

/** Where a type opens, read at the moment of the press, so a placement changed in a test or a hot reload holds at once. */
export function placementOf(slug: KindSlug): Placement {
  return PLACEMENT[slug];
}



export function sendsEmailNote(row: AnswerRowRead): boolean {
  return kindSlugOf(row) === 'action' && typeof row.body === 'string' && sendsEmail(row.body);
}



export function notePlacement(row: AnswerRowRead, column = false): Placement {
  const slug = kindSlugOf(row);
  if (column && slug !== 'sound' && !isLeadOnlyNote(row)) return 'stage';
  if (slug === 'action' && stepsOpenOnStage(row.body)) return 'stage';
  return placementOf(slug);
}



export function isLeadOnlyNote(row: AnswerRowRead): boolean {
  if (typeof row.body !== 'string' || kindSlugOf(row) !== 'update') return false;
  const head = rowHeadText(row);
  if (head === null) return false;
  const facts = noteFacts(head, rowCategory(row));
  if (facts.ask !== null || facts.delivers.length > 0 || (facts.steps ?? 0) > 0 || (facts.options ?? 0) > 0) return false;
  const lines = answerBody(row.body).split('\n').map((l) => l.trim()).filter((l) => l !== '');
  return lines.length === 1 && !/^([-*+•]|\d+[.)]|#|>|\|)\s?/.test(lines[0]!);
}

/** WHERE A TYPE OPENS IN THE INBOX AS IT WAS BEFORE THE STAGE (lib/stageProto switched off, the app's old look, which a
 *  test or the prototype's `?flags=off` still draws): the inbox's own card unfolds under every row, and only the sound
 *  board opened as its own dropdown there. The table above is the stage's. */
export function placementBeforeStage(slug: KindSlug): Placement {
  return slug === 'sound' ? 'inline' : 'stage';
}



export function evalPlacement(row: AnswerRowRead): Placement {
  return kindSlugOf(row) === 'sound' ? 'inline' : 'stage';
}



export function evalDoorPlacement(row: AnswerRowRead): Placement {
  const place = evalPlacement(row);
  return place === 'inline' && soundSetOf(row) === null ? 'stage' : place;
}
