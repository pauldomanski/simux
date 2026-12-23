


import { feedRows, groupIds, laneRows, notifyCount, type AnswerMarks, type AnswersFeed } from './answers';
import { anyUnseen, type InboxSeen } from './inboxSeen';
import type { AnswerSnoozes } from './inboxSnooze';
import { laneInboxNewsGroups } from './laneInboxList';
import { laneAddressArchived, type LaneAddress, type LaneMapFeed } from './laneMap';
import type { SweptLanes } from './laneAdoptRecord';
import type { Project } from '../types/estate';



export function seatMailCount(
  answers: AnswersFeed,
  marks: AnswerMarks,
  projects: readonly Project[],
  laneMap: LaneMapFeed,
  address: LaneAddress,
  swept: SweptLanes,
): number {
  if (laneAddressArchived(projects, laneMap, address, swept)) return 0;
  return notifyCount(laneRows(feedRows(answers), address), marks);
}

/** The head's number: the literal sum of {@link seatMailCount} over the rows
 *  the module draws, in the order it draws them, no deduplication. */
export function headMailCount(
  answers: AnswersFeed,
  marks: AnswerMarks,
  projects: readonly Project[],
  laneMap: LaneMapFeed,
  addresses: readonly LaneAddress[],
  swept: SweptLanes,
): number {
  let n = 0;
  for (const address of addresses) n += seatMailCount(answers, marks, projects, laneMap, address, swept);
  return n;
}



export function seatNewCount(
  answers: AnswersFeed,
  marks: AnswerMarks,
  alertMarks: AnswerMarks,
  snoozes: AnswerSnoozes,
  now: number,
  seen: InboxSeen,
  projects: readonly Project[],
  laneMap: LaneMapFeed,
  address: LaneAddress,
  swept: SweptLanes,
): number {
  if (laneAddressArchived(projects, laneMap, address, swept)) return 0;
  return laneInboxNewsGroups(answers, marks, alertMarks, snoozes, now, address)
    .filter((group) => anyUnseen(seen, groupIds([group]))).length;
}

/** The head's number: the literal sum of {@link seatNewCount} over its rows. */
export function headNewCount(
  answers: AnswersFeed,
  marks: AnswerMarks,
  alertMarks: AnswerMarks,
  snoozes: AnswerSnoozes,
  now: number,
  seen: InboxSeen,
  projects: readonly Project[],
  laneMap: LaneMapFeed,
  addresses: readonly LaneAddress[],
  swept: SweptLanes,
): number {
  let n = 0;
  for (const address of addresses) {
    n += seatNewCount(answers, marks, alertMarks, snoozes, now, seen, projects, laneMap, address, swept);
  }
  return n;
}
