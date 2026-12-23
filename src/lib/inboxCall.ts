

import { answerKind } from './answerFields';
import {
  groupFilings, groupNotice, rowHeadText, rowImportant, type AnswerGroup, type AnswerRowRead,
} from './answers';
import { rowWaitsOnHim } from './inboxPanelLook';
import { rowKind } from './noteKind';

/** The stated kinds that ask him for something (the presentation laws' kinds: a question, a decision, a judgement, steps
 *  he takes). */
const ASKING_KINDS = new Set(['question', 'decision', 'judge', 'looks', 'steps']);

/** The stated kinds that hand him something he asked for (a prototype, a document, a page, words, a film or a sound):
 *  when they answer him, a job he asked for has landed. */
const HANDED_KINDS = new Set(['done', 'prototype', 'document', 'media', 'website', 'words', 'sound']);

/** The kind a note states at column zero, or null. */
function statedKind(row: AnswerRowRead): string | null {
  const head = rowHeadText(row);
  return head === null ? null : answerKind(head);
}

/** Does one filing call him on its own? */
function filingCalls(row: AnswerRowRead, notifies: boolean): boolean {
  if (rowWaitsOnHim(row) || rowImportant(row)) return true;
  /* A NOTE WHOSE BYTES DID NOT TRAVEL (one over the listing's size ceiling) cannot be judged here, so it stays as loud as
   * it was: the direction that cannot lose him a call (lib/answers, the notice rule's own fail direction). */
  if (rowHeadText(row) === null) return notifies;
  const kind = statedKind(row);
  if (kind !== null) {
    if (ASKING_KINDS.has(kind)) return true;
    /* A JOB HE ASKED FOR THAT HAS LANDED: the kind done, or a thing handed to him, on a note that answers him (not a
     * report on his own order). Progress and reports never call. */
    return HANDED_KINDS.has(kind) && notifies;
  }
  /* No stated kind: something handed to him to open, answering him, has landed; an update (status, progress) has not. */
  if (!notifies) return false;
  const shape = rowKind(row);
  return shape === 'delivery' || shape === 'file';
}

/** MAY THIS ANSWER'S ARRIVAL CALL HIM: the one rule every arrival call reads. */
export function callsHim(group: AnswerGroup): boolean {
  const notice = groupNotice(group);
  if (notice === 'blocked') return true;
  const notifies = notice !== 'report';
  return groupFilings(group).some((row) => filingCalls(row, notifies));
}
