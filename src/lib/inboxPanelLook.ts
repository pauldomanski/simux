

import { createContext, useContext } from 'react';
import { answerAsk } from './ask';
import {
  readOncePerRow, rowAnswerHeadline, rowAnswerSubheadline, rowCategory, rowOptions, rowQaQuestion, rowQuestionLine, type AnswerRowRead,
} from './answers';

/** True inside the inbox panel on the right of the stage, and only there. */
export const InboxPanelLook = createContext(false);

/** Whether the piece drawing now stands in the inbox panel. */
export function useInboxPanelLook(): boolean {
  return useContext(InboxPanelLook);
}



export const InboxColumnLook = createContext(false);

/** Whether the inbox drawing now stands as the second column. */
export function useInboxColumnLook(): boolean {
  return useContext(InboxColumnLook);
}

/** A NOTE THAT WAITS ON HIM: one that asks him something, by the category the app already reads off the note (an eval
 *  to judge, a question or an action to answer, a decision to take). Everything else he has been told or handed is
 *  Delivered. The same set the note kinds name as asking him (lib/noteKind `kindAsksHim`: eval, decision, question,
 *  action), so the kind mark and the section never disagree. */
export function rowWaitsOnHim(row: AnswerRowRead): boolean {
  const category = rowCategory(row);
  return category === 'QUESTION' || category === 'DECISION' || category === 'EVAL';
}



export const rowTitleAsks = readOncePerRow((row: AnswerRowRead): boolean => {
  if (rowQuestionLine(row) === null) return false;
  const decision = rowCategory(row) === 'DECISION' && rowOptions(row).length > 0;
  const ask = typeof row.body === 'string' && answerAsk(row.body) !== null;
  return rowQaQuestion(row) !== null || decision || ask || rowWaitsOnHim(row);
});

/** WHAT A NOTE IS CALLED: the bold title its inbox row leads with, and the name the stage sheet's head gives it when it
 *  opens there (components/simple/PaneChat), so the note he pressed is called the same thing in both places. */
export function rowTitle(row: AnswerRowRead): string {
  const headline = rowAnswerHeadline(row);
  if (!rowTitleAsks(row)) return headline;
  const subheadline = rowAnswerSubheadline(row);
  return subheadline !== '' ? subheadline : headline;
}

const CLOCK = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const DATE_KEY = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' });

/** THE TIME ON THE RIGHT OF A ROW, as the first prototype draws it: the clock time in his own zone for a note of today
 *  ("09:30"), the day and month for an older one ("15 Oct"), and nothing for a stamp that does not read. */
export function panelRowTime(at: number | null, now: number): string | null {
  if (at === null || !Number.isFinite(at)) return null;
  const when = new Date(at);
  return DATE_KEY.format(when) === DATE_KEY.format(new Date(now)) ? CLOCK.format(when) : DAY.format(when);
}

/** The panel's words, in his own register. The two empty lines are the first prototype's own. */
export const PANEL_WORDS = {
  title: 'Inbox',
  /** The notes he pinned open, at the top of the column (lib/notePin, ask 83673e). */
  pinned: 'Pinned',
  waiting: 'Waiting on you',
  delivered: 'To read',
  done: 'Done',
  search: 'Search',
  searchLabel: 'Search this inbox',
  nothingWaitsLane: 'Nothing from this lane waits on you.',
  nothingWaits: 'Nothing waits on you.',
  nothingDeliveredLane: 'Nothing to read from this lane today.',
  nothingDelivered: 'Nothing to read today.',
  nothingDone: 'Nothing put away yet.',
  /** The one calm line of an inbox with nothing in it, opened by his own hand (it folds away by itself otherwise). */
  nothingLane: 'Nothing from this lane right now.',
  nothingAll: 'Nothing in your inbox right now.',
  

  everyone: 'Inbox',
  

  unread: 'Unread',
  unreadLabel: 'Only unread notes',
  unreadOnly: 'Show only the notes you have not read',
  unreadAll: 'Show every note again',
  nothingUnreadLane: 'Nothing unread from this lane.',
  nothingUnread: 'Nothing unread right now.',
} as const;
