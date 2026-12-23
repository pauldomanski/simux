


import {
  answerGroups, feedRows, groupFilings, laneRows, groupFinished, groupReadForCount, isRead, notifies, rowHost, rowId,
  struckAnswers, type AnswerGroup, type AnswerMarks, type AnswerRowRead, type AnswersFeed,
} from './answers';
import { snoozeOf, type AnswerSnoozes } from './inboxSnooze';
import { laneAddressKey, type LaneAddress } from './laneMap';
import { agentAddresses } from './laneNames';

/* ONE PASS OVER THE FEED, KEPT FOR AS LONG AS THE FEED STANDS (speed wave 2, the rail fix). The rail counts every
 * lane's notes on each press of a note, and each lane's count used to re-read the whole feed: the struck set over
 * every row, then the lane's own rows and groups. At 41 lanes and 321 notes that was the rail's whole share of the
 * freeze. The feed's rows array is replaced when the feed changes and never edited, so everything below hangs off
 * its identity: the struck set once, each lane's rows grouped once, and each group's "may interrupt him" once.
 * Marks, snoozes and the clock are NOT part of the key: they are applied on top, per lane, in the callers. */
interface FeedIndex {
  struck: ReadonlySet<string>;
  /** This lane's groups, newest first, as `answerGroups(laneRows(rows, address))` makes them. */
  groupsOf: (address: LaneAddress) => readonly AnswerGroup[];
}

const NO_GROUPS: readonly AnswerGroup[] = [];
const FEED_INDEX = new WeakMap<readonly AnswerRowRead[], FeedIndex>();

function feedIndex(rows: readonly AnswerRowRead[]): FeedIndex {
  const held = FEED_INDEX.get(rows);
  if (held) return held;
  const byLane = new Map<string, AnswerRowRead[]>();
  for (const row of rows) {
    const key = laneAddressKey({ host: rowHost(row), lane: row.lane });
    const lane = byLane.get(key);
    if (lane) lane.push(row); else byLane.set(key, [row]);
  }
  const grouped = new Map<string, readonly AnswerGroup[]>();
  const index: FeedIndex = {
    struck: struckAnswers(rows),
    groupsOf: (address) => {
      /* A RENAMED AGENT'S NOTES ARE ITS NOTES UNDER EVERY ADDRESS (lib/laneNames `agentAddresses`, 10 Nov 2026), so its
       * live row counts the notes filed under its new address too. The addresses join the key, so a new names table
       * groups again. One address reads its own rows as before; several read the feed's rows in feed order. */
      const names = agentAddresses(address.lane, address.host);
      const key = names.length > 1 ? `${laneAddressKey(address)}\u0000${names.join('\u0000')}` : laneAddressKey(address);
      let groups = grouped.get(key);
      if (!groups) {
        const laneOnly = names.length > 1 ? laneRows(rows, address) : byLane.get(key);
        groups = laneOnly && laneOnly.length > 0 ? answerGroups(laneOnly) : NO_GROUPS;
        grouped.set(key, groups);
      }
      return groups;
    },
  };
  FEED_INDEX.set(rows, index);
  return index;
}

const NOTIFIES = new WeakMap<AnswerGroup, boolean>();
/** `notifies(group)`, read once per group object. */
function notifiesOnce(group: AnswerGroup): boolean {
  let held = NOTIFIES.get(group);
  if (held === undefined) { held = notifies(group); NOTIFIES.set(group, held); }
  return held;
}

/** Is this answer on the list with every drawer shut and no search? */
export function listedByDefault(
  group: AnswerGroup,
  marks: AnswerMarks,
  struck: ReadonlySet<string>,
  snoozes: AnswerSnoozes,
  now: number,
): boolean {
  if (snoozeOf(snoozes, group, now) === 'snoozed') return false;
  if (groupFinished(marks, group, struck)) return false;
  return notifiesOnce(group);
}

/** The answers this lane's inbox list draws as open, read or not, in its order.
 *  The struck set is read off the whole listing, as the list reads it. */
export function laneInboxListed(
  answers: AnswersFeed,
  marks: AnswerMarks,
  snoozes: AnswerSnoozes,
  now: number,
  address: LaneAddress,
): { listed: AnswerGroup[]; struck: ReadonlySet<string> } {
  const { struck, groupsOf } = feedIndex(feedRows(answers));
  const listed = groupsOf(address).filter((group) => listedByDefault(group, marks, struck, snoozes, now));
  return { listed, struck };
}

/** How many answers this lane's inbox list draws as open, read or not. */
/** HOW MANY OF THIS LANE'S NOTES ARE FILED: ticked, answered or struck by a later note, which is what the lane's
 *  archive shows (the Done key beside Inbox, tile 4 of the nine screens). The same finished rule the list and the count
 *  keep (`groupFinished`), so the two numbers never share a note. */
export function laneInboxDone(answers: AnswersFeed, marks: AnswerMarks, address: LaneAddress): number {
  const { struck, groupsOf } = feedIndex(feedRows(answers));
  return groupsOf(address).filter((group) => groupFinished(marks, group, struck)).length;
}

export function laneInboxCount(
  answers: AnswersFeed,
  marks: AnswerMarks,
  snoozes: AnswerSnoozes,
  now: number,
  address: LaneAddress,
): number {
  return laneInboxListed(answers, marks, snoozes, now, address).listed.length;
}



export function laneInboxUnread(
  answers: AnswersFeed,
  marks: AnswerMarks,
  snoozes: AnswerSnoozes,
  now: number,
  address: LaneAddress,
): number {
  return laneInboxUnreadGroups(answers, marks, snoozes, now, address).length;
}

/** The listed answers {@link laneInboxUnread} counts, in the list's order. */
function laneInboxUnreadGroups(
  answers: AnswersFeed,
  marks: AnswerMarks,
  snoozes: AnswerSnoozes,
  now: number,
  address: LaneAddress,
): AnswerGroup[] {
  const { listed, struck } = laneInboxListed(answers, marks, snoozes, now, address);
  return listed.filter((group) => groupFilings(group)
    .some((row) => !isRead(marks, row) && !struck.has(rowId(row))));
}



export function laneInboxNews(
  answers: AnswersFeed,
  marks: AnswerMarks,
  alertMarks: AnswerMarks,
  snoozes: AnswerSnoozes,
  now: number,
  address: LaneAddress,
): number {
  return laneInboxNewsGroups(answers, marks, alertMarks, snoozes, now, address).length;
}

/** The answers {@link laneInboxNews} counts, for a reader that needs each one:
 *  the rail's one count (`railReadings.seatNewCount`) keeps those he has not had
 *  in front of him. */
export function laneInboxNewsGroups(
  answers: AnswersFeed,
  marks: AnswerMarks,
  alertMarks: AnswerMarks,
  snoozes: AnswerSnoozes,
  now: number,
  address: LaneAddress,
): AnswerGroup[] {
  /* `notifyingGroups(laneRows(rows, address), alertMarks)`, off the shared index: a strike is lane-local, so the
   * whole feed's struck set holds exactly this lane's strikes for this lane's rows. */
  const { struck, groupsOf } = feedIndex(feedRows(answers));
  const counted = new Set(
    groupsOf(address)
      .filter((group) => !groupReadForCount(alertMarks, group, struck) && notifiesOnce(group))
      .map((group) => group.key),
  );
  return laneInboxUnreadGroups(answers, marks, snoozes, now, address)
    .filter((group) => counted.has(group.key));
}
