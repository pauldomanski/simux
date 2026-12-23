/**
 * ONE SEAT'S SHELF, gathered from what the app can actually reach.
 *
 * `lib/locker` knows how to read a record into a {@link LockerItem}, how to
 * fold repeated references to one target into a {@link LockerRow}, and what a
 * surface may draw about one. It does not know where the records live. This
 * file is that seam and nothing else: it hands the readers the store's own
 * feeds, filters to the seat, folds, and answers the shelf the toolbar asked
 * for.
 *
 * WHAT IT READS TODAY, and this list is the contract rather than a summary.
 * `lib/locker` ships four readers. Exactly one of them has a source the store
 * can hand it today:
 *
 *  - DELIVERIES, `lockerItemsFromDeliveries`. Read. The notes feed carries
 *    every filed note with its body, and a note's `delivers:` rows are the
 *    files a lane put in his inbox.
 *  - THE GALLERY, `lockerItemsFromGallery`. NOT READ YET, and the reason is
 *    NOT the one this file gave when it was written. That said the form and
 *    the memory are loaded by the pane that draws a gallery; measured
 *    2026-09-10 16:5xZ, that is wrong on both counts. The FORM comes from
 *    `answerAsk(row.body)`, off a note this seam already holds. The MEMORY is
 *    `askMemory.recallAsk`, a module level map any caller can read.
 *
 *    THE REAL BLOCKER IS THAT THE MEMORY IS A PER SESSION CACHE. `held` in
 *    lib/askMemory starts EMPTY on every app start and fills only as he opens
 *    gallery cards, and nothing anywhere persists a verdict. A shelf reading it
 *    would show no verdicts after a restart and would then grow them as he
 *    browsed, so its answer to "what have I judged" would depend on what he had
 *    happened to look at. That is worse than drawing none, and it is why this
 *    stays unwired rather than being switched on because it compiles.
 *
 *    WHAT THIS COSTS THE SURFACE TODAY, said plainly: the Verdict column is
 *    always empty and the Reviewed filter always finds nothing. The overlay's
 *    empty line says which of those it is looking at rather than letting a
 *    blank read as "he has judged nothing". A durable verdict record is the
 *    real fix and it is a slice of its own.
 *  - CHAT ARTIFACTS, `lockerItemsFromChatArtifacts`. NOT READ YET, and it is
 *    the one with a stated blocker: a `ChatThread` carries a project id and no
 *    agent id, so `proof` has to answer which seat a thread belongs to before
 *    a single artifact can be placed. That proof does not exist yet.
 *  - AN OPEN, `lockerItemFromOpen`. NOT READ YET. An open is an event rather
 *    than a record: something has to have kept it, and nothing does.
 *
 * SAYING THAT HERE IS THE POINT. A shelf that quietly draws one source of four
 * looks exactly like a shelf whose seat has one kind of file, and the reader of
 * this code is the only person who can tell the difference. When a source is
 * wired, delete its line from this list rather than adding a new one somewhere
 * else.
 */

import type { AnswersFeed } from './answers';
import { feedRows } from './answers';
import type { LaneMapFeed } from './laneMap';
import {
  DEFAULT_LOCKER_SORT,
  groupLocker,
  itemsForAgent,
  lockerFaults,
  lockerItemsFromDeliveries,
  lockerOwnerForLane,
  queryLocker,
  type LockerFaultCount,
  type LockerFilter,
  type LockerRow,
  type LockerSort,
} from './locker';
import type { Project } from '../types/estate';

/** The feeds this seam reads, named so a caller cannot hand it the wrong three
 *  in the right order. Each is the store's own field, unchanged. */
export interface LockerSources {
  /** `useStore.answers`: every filed note the app has read. */
  answers: AnswersFeed;
  /** `useStore.projects`: the estate's seats, which is how a lane address
   *  becomes an owner. */
  projects: readonly Project[];
  /** `useStore.laneMap`: the lane to seat mapping the estate publishes. */
  laneMap: LaneMapFeed;
}

/** What the toolbar asks for. The three the design draws; the two other
 *  {@link LockerSort} arms have no control in Design B and are reachable only
 *  by a caller that names them. */
export interface LockerQuery {
  filter?: LockerFilter;
  search?: string;
  sort?: LockerSort;
}

/** One seat's shelf, ready to draw. */
export interface LockerShelf {
  /** The rows, filtered, searched and sorted as asked. */
  rows: LockerRow[];
  /** HOW MANY RECORDS REACHED NO SHELF AT ALL, under each closed reason.
   *
   *  THIS IS NOT THIS SEAT'S FAULT COUNT AND MUST NEVER BE DRAWN AS ONE. An
   *  exclusion is a record the reader could not place, and the commonest
   *  reason it could not place one is `no-owner`: nothing on the record said
   *  which seat it belongs to. A count of records with no seat cannot be
   *  attributed to a seat without inventing the very fact that was missing.
   *
   *  So a surface may say how many records the app could not read, and may not
   *  say they were his. The distinction is the whole reason this field is
   *  named `unplaceable` rather than `faults`. */
  unplaceable: LockerFaultCount[];
  /** The count behind `unplaceable`, so a surface can ask "is there anything
   *  to say" without summing. */
  unplaceableCount: number;
}

/**
 * GATHER, FILTER TO THE SEAT, FOLD, THEN ANSWER THE TOOLBAR.
 *
 * The order matters and it is the readers' own. Items are read with an owner
 * resolver rather than from a pre-filtered set of notes, because the note that
 * carries a file is filed by the lane that SENT it, and the shelf a file
 * belongs on is the one the resolver names. Filtering the notes by lane first
 * would drop a file delivered on one lane and owned by another, and would do it
 * silently.
 *
 * `lockerOwnerForLane` answers null for an address it cannot walk to one seat,
 * and null EXCLUDES rather than guessing. That refusal is the reader's and this
 * seam does not soften it.
 */
export function lockerShelf(
  sources: LockerSources,
  agentId: string,
  query: LockerQuery = {},
): LockerShelf {
  const read = lockerItemsFromDeliveries(
    feedRows(sources.answers),
    (address) => lockerOwnerForLane(sources.projects, sources.laneMap, address),
  );
  const rows = queryLocker(groupLocker(itemsForAgent(read.items, agentId)), {
    filter: query.filter ?? 'all',
    search: query.search ?? '',
    sort: query.sort ?? DEFAULT_LOCKER_SORT,
  });
  const unplaceable = lockerFaults(read.excluded);
  return {
    rows,
    unplaceable,
    unplaceableCount: unplaceable.reduce((sum, one) => sum + one.count, 0),
  };
}



export function lockerEstateShelf(
  sources: LockerSources,
  query: LockerQuery = {},
): LockerShelf {
  const read = lockerItemsFromDeliveries(
    feedRows(sources.answers),
    (address) => lockerOwnerForLane(sources.projects, sources.laneMap, address),
  );
  const rows = queryLocker(groupLocker(read.items), {
    filter: query.filter ?? 'all',
    search: query.search ?? '',
    sort: query.sort ?? DEFAULT_LOCKER_SORT,
  });
  const unplaceable = lockerFaults(read.excluded);
  return {
    rows,
    unplaceable,
    unplaceableCount: unplaceable.reduce((sum, one) => sum + one.count, 0),
  };
}

/** WHICH SEAT A ROW BELONGS TO, off the head's own owner and nothing else.
 *  The explorer groups by this at home; an owner is the only fact that places
 *  a row, and it is already resolved by the time a row exists. */
export function lockerRowAgent(row: LockerRow): string {
  return row.head.owner.agentId;
}
