

import {
  answerDelivers, answerFirstBullet, answerKind, rowHeadText, STATED_KINDS, type AnswerRowRead, type StatedKind,
} from '../../lib/answers';
import { answerAsk, type AskForm } from '../../lib/ask';
import { deliveryPath } from '../../lib/artifactDelivery';
import { isEvalForm, reviewItems } from '../../lib/evalReview';
import { primaryDeliveryIndex } from '../../lib/primaryAction';
import { soundSetOf } from './sound/soundSet';
import { kindSlugOf, readsAsPage, type KindSlug } from './slug';

/** The fourteen kinds, in the laws' order (law 14 of SIMUX-PRESENTATION-LAWS.md): the same words a note may state, here
 *  read by SIMUX off the note itself. */
export const OPEN_KINDS: readonly StatedKind[] = STATED_KINDS;

/** One of the fourteen kinds, as SIMUX reads it. */
export type OpenKind = StatedKind;



export type NoteKeep =
  | 'scroll' | 'face' | 'words' | 'pick' | 'verdicts' | 'tile' | 'steps' | 'page' | 'chat' | 'place' | 'second' | 'address';

/** Where an opened kind stands. */
export type FoldOpens =
  /** Fold 1: under its own row in the column; the right side stays. */
  | 'row'
  /** Fold 1: its lane, its chat in front, where the work shows. */
  | 'lane'
  /** Fold 2: the note in its own form on the right. */
  | 'note'
  /** Fold 2: the eval flow on the right. */
  | 'eval'
  /** Fold 2: the reader on the right, keeping his page. */
  | 'reader'
  /** Fold 2: the film or the picture on the right. */
  | 'film'
  /** Fold 2: SIMUX's browser on the right, signed in. */
  | 'browser'
  /** Fold 3: the column becomes the note's chat with its lane; the live prototype runs on the right. */
  | 'chat';

export interface FoldRule {
  fold: 1 | 2 | 3;
  opens: FoldOpens;
  /** The kind's word in an opened note's head, after the kind's mark. */
  word: string;
  keeps: readonly NoteKeep[];
}

/* ---- THE ONE TABLE: EACH KIND TO ITS FOLD --------------------------------------------------------------------------
 * Read off the page and its note (DESIGN.md, "Three folds, and which kind takes which"). One line per kind. */
export const FOLDS: Readonly<Record<OpenKind, FoldRule>> = {
  done: { fold: 2, opens: 'note', word: 'Done', keeps: ['scroll'] },
  report: { fold: 2, opens: 'note', word: 'Report', keeps: ['face', 'scroll', 'words'] },
  question: { fold: 2, opens: 'note', word: 'Question', keeps: ['words'] },
  decision: { fold: 2, opens: 'note', word: 'Decision', keeps: ['pick', 'words'] },
  looks: { fold: 2, opens: 'eval', word: 'Eval', keeps: ['verdicts', 'words', 'tile'] },
  judge: { fold: 2, opens: 'eval', word: 'Eval', keeps: ['verdicts', 'words', 'tile'] },
  steps: { fold: 2, opens: 'note', word: 'Steps', keeps: ['steps', 'words'] },
  prototype: { fold: 3, opens: 'chat', word: 'Prototype', keeps: ['page', 'chat', 'words'] },
  document: { fold: 2, opens: 'reader', word: 'Document', keeps: ['place'] },
  media: { fold: 2, opens: 'film', word: 'Film', keeps: ['second'] },
  website: { fold: 2, opens: 'browser', word: 'Website', keeps: ['address'] },
  words: { fold: 2, opens: 'note', word: 'Words', keeps: ['words'] },
  progress: { fold: 1, opens: 'lane', word: 'Progress', keeps: [] },
  sound: { fold: 1, opens: 'row', word: 'Sound', keeps: ['second'] },
};

/* ---- THE TIES: THE ONLY PLACES A NOTE'S OWN WORD IS READ -------------------------------------------------------------
 * Where the structure leaves the kind open, the words a note may state to name which member it is. The first member is
 * SIMUX's own choice for a note that states none of them, but where a tie says otherwise. A word outside the tie is never
 * read. `where` names the reader that settles it. */
export type KindTie = 'judged' | 'answered' | 'status' | 'address' | 'unread' | 'pictures';

export const KIND_TIES: Readonly<Record<KindTie, { kinds: readonly OpenKind[]; where: string; why: string }>> = {
  /* Both open the eval flow; the word names the round. Unstated: several tiles or a pair is looks, one tile is judge. */
  judged: { kinds: ['looks', 'judge'], where: 'openKindOf', why: 'a form to judge: a choice between several, or one thing to pass or fail' },
  /* Both open the same reply box; the word names what he answers with. */
  answered: { kinds: ['question', 'words'], where: 'openKindOf', why: 'a reply box: a question, or lines he answers with his own' },
  /* A note that asks nothing and hands nothing but its own details page, or a file that opens in its own app. Unstated:
   * a report, or done for a file. Progress, stated, is fold 1 and its press opens the lane, but only for the one line of
   * law 13: see `statusKind`. */
  status: { kinds: ['report', 'done', 'progress'], where: 'openKindOf', why: 'nothing asked and no thing of its own to open' },
  /* An address on the estate's own host on a port outside the prototype list: a website, unless the note says it is the
   * lane's prototype (the live path for a new port). A listed port is the prototype whatever the note says. */
  address: { kinds: ['website', 'prototype'], where: 'lib/protoPort prototypeAddress', why: 'a page on the estate host off the prototype ports' },
  

  unread: { kinds: ['report', 'prototype'], where: './slug readSlug', why: 'a details page before its bytes are read' },
  /* Two or more pictures and another thing to open (a page, a PDF or office file, a web address), no form: pictures to
   * judge, unless the note names the other thing as the thing handed. Pictures alone are judged whatever it says. */
  pictures: { kinds: ['looks', 'prototype', 'document', 'website'], where: 'lib/impliedGallery impliedGalleryForm', why: 'pictures beside another thing to open' },
};

/** The member a tie takes: the stated word when the tie holds it, else `unstated`. */
function settle(tie: KindTie, stated: StatedKind | null, unstated: OpenKind): OpenKind {
  return stated !== null && KIND_TIES[tie].kinds.includes(stated) ? stated : unstated;
}

/** A form to judge: several things (more than one tile, or a pair) are looks, one is judge, unless the note's word names
 *  the round. */
function judgedKind(ask: Pick<AskForm, 'questions'> | null, stated: StatedKind | null): OpenKind {
  const several = ask !== null && (ask.questions.some((q) => q.kind === 'pair') || reviewItems(ask).length > 1);
  return settle('judged', stated, several ? 'looks' : 'judge');
}



function statusKind(row: AnswerRowRead, head: string | null, stated: StatedKind | null, unstated: OpenKind): OpenKind {
  const kind = settle('status', stated, unstated);
  if (kind !== 'progress' || head === null) return kind;
  const oneLine = answerDelivers(head).length === 0 && typeof row.body === 'string' && answerFirstBullet(row.body) === null;
  return oneLine ? kind : unstated;
}

/** The file a note's main door names, when it names one. */
function mainPath(head: string): string | null {
  const delivers = answerDelivers(head);
  const delivery = delivers[primaryDeliveryIndex(delivers)];
  return delivery === undefined ? null : deliveryPath(delivery);
}



export function openKindOf(row: AnswerRowRead, reads?: 'document' | 'page'): OpenKind {
  const slug: KindSlug = kindSlugOf(row, reads);
  const head = rowHeadText(row);
  const stated = head === null ? null : answerKind(head);
  const ask = head === null ? null : answerAsk(head);
  switch (slug) {
    case 'gallery':
    case 'writing':
    case 'pair':
      return judgedKind(ask, stated);
    case 'film':
    case 'picture':
      return isEvalForm(ask) ? judgedKind(ask, stated) : 'media';
    case 'page':
      return isEvalForm(ask) ? judgedKind(ask, stated) : 'prototype';
    case 'sound':
      /* A set the sound board answers whole is heard under its row; any other sound round is the eval flow. */
      return isEvalForm(ask) && soundSetOf(row) === null ? judgedKind(ask, stated) : 'sound';
    case 'action':
      return 'steps';
    case 'decision':
      return 'decision';
    case 'question':
      return settle('answered', stated, 'question');
    case 'document':
      return 'document';
    case 'link':
      return 'website';
    case 'file': {
      const path = head === null ? null : mainPath(head);
      return path !== null && readsAsPage(path) ? 'document' : statusKind(row, head, stated, 'done');
    }
    case 'update':
      return statusKind(row, head, stated, 'report');
  }
}

/** How a listed note opens: its kind's line in the table. */
export function foldOf(row: AnswerRowRead, reads?: 'document' | 'page'): FoldRule {
  return FOLDS[openKindOf(row, reads)];
}

/** The word a picture's head says. The table's one line for a picture and a film says Film, and a picture is not one. */
export const PICTURE_WORD = 'Picture';



export function openWordOf(row: AnswerRowRead, reads?: 'document' | 'page'): string {
  const kind = openKindOf(row, reads);
  return kind === 'media' && kindSlugOf(row, reads) === 'picture' ? PICTURE_WORD : FOLDS[kind].word;
}
