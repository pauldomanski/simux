


import {
  answerDelivers, answerGroups, filingStampTime, groupFinished, groupNotice,
  isRead, rowCategory, rowEvalForm, rowHost, rowId, rowOptions, rowType, struckAnswers,
  type AnswerGroup, type AnswerMarks, type AnswerRowRead, type Notice,
} from './answers';
import { isAsk } from './ask';
import { rowWaitsOnHim } from './inboxPanelLook';
import { EVAL_WORDS } from './evalReview';
import { snoozeOf, type AnswerSnoozes, type SnoozeEntry } from './inboxSnooze';
import { laneAddressKey, type LaneAddress } from './laneMap';
import { NO_QUIET, quietHolds, quietKeyIsQuiet, type QuietLanes } from './laneQuiet';
import { primaryAction, primaryDeliveryIndex, type PrimaryAction } from './primaryAction';

/** What a waiting note needs from him, most urgent first. */
export type WaitingNeed =
  /** The lane says it cannot go on until he answers. */
  | 'blocked'
  /** A decision with options for him to choose from. */
  | 'decision'
  /** A lane asking him a question, with a form or a reply box. */
  | 'ask'
  /** Something for him to read: an answer to his question, a delivery, news. */
  | 'read';

const NEED_RANK: Readonly<Record<WaitingNeed, number>> = { blocked: 0, decision: 1, ask: 2, read: 3 };

/** One waiting answer, as the tray draws it. */
export interface WaitingItem {
  /** The answer's group key, stable across sweeps. */
  key: string;
  group: AnswerGroup;
  /** The newest filing, which the row shows and opens. */
  row: AnswerRowRead;
  address: LaneAddress;
  need: WaitingNeed;
  /** True until every filing of it has been opened. */
  unread: boolean;
  /** When the note was asked, epoch ms, or null for a stamp that cannot be read. */
  askedAt: number | null;
  /** The note's one press, such as "View Checklist", or null. */
  primary: PrimaryAction | null;
  /** True when the note has come back from a snooze and he has not ticked it. */
  back: boolean;
}

const NO_SNOOZES: AnswerSnoozes = {};

/** What one answer needs from him. `notice` is `groupNotice(group)`, passed in
 *  by a caller that already has it so the body is read once. */
export function waitingNeed(group: AnswerGroup, notice?: Notice): WaitingNeed {
  return notice === undefined ? groupFacts(group).need : needOf(group, notice);
}

/** What one group says on its own, read once per group object: the rail asks it of every unread note of every lane
 *  on each press, and a group's words do not change (a new feed makes new group objects). */
interface GroupFacts { notice: Notice; need: WaitingNeed; primary?: PrimaryAction | null }
const GROUP_FACTS = new WeakMap<AnswerGroup, GroupFacts>();
function groupFacts(group: AnswerGroup): GroupFacts {
  let held = GROUP_FACTS.get(group);
  if (!held) {
    const notice = groupNotice(group);
    held = { notice, need: needOf(group, notice) };
    GROUP_FACTS.set(group, held);
  }
  return held;
}

function needOf(group: AnswerGroup, notice: Notice): WaitingNeed {
  if (notice === 'blocked') return 'blocked';
  const head = group.head;
  if (rowCategory(head) === 'DECISION') return 'decision';
  if (rowType(head) === 'ask' || (typeof head.body === 'string' && isAsk(head.body))) return 'ask';
  return 'read';
}

/** The note's one press, read off its own delivers list the way the card reads it.
 *  AN EVAL HAS NONE HERE (2026-10-01): its one press is Open Eval, which the tray
 *  draws itself, and the card's face press on an eval is Open Eval too, so a
 *  delivery press here would open the eval. Its deliveries stay in the card. */
function primaryOf(row: AnswerRowRead): PrimaryAction | null {
  if (typeof row.body !== 'string') return null;
  if (rowEvalForm(row) !== null) return null;
  const delivers = answerDelivers(row.body);
  const index = primaryDeliveryIndex(delivers);
  return index >= 0 ? primaryAction(delivers[index]) : null;
}

/** The struck set and the groups of the LIVE rows (the feed's rows less archived and quiet-held lanes), kept for the
 *  feed's rows array as long as the same live rows come out of the filter. Marks, snoozes and the clock are applied on
 *  top by the caller, so a read mark re-reads neither the strikes nor the grouping, and the group objects stay the
 *  same ones the per group facts above are kept against. */
interface LiveReading { live: readonly AnswerRowRead[]; struck: Set<string>; groups: AnswerGroup[] }
const LIVE_READING = new WeakMap<readonly AnswerRowRead[], LiveReading>();
function liveReading(rows: readonly AnswerRowRead[], live: readonly AnswerRowRead[]): LiveReading {
  const held = LIVE_READING.get(rows);
  if (held && held.live.length === live.length && held.live.every((row, i) => row === live[i])) return held;
  const fresh: LiveReading = { live, struck: struckAnswers(live), groups: answerGroups(live) };
  LIVE_READING.set(rows, fresh);
  return fresh;
}

/** Every waiting answer, most important first. A SNOOZED note is not waiting:
 *  it is in {@link snoozedWaiting} until its time, and then it comes back at
 *  the TOP of this list marked `back`, whatever its class, because the whole
 *  point of the snooze was to put it in front of him at that time. */
export function inboxWaiting(
  rows: readonly AnswerRowRead[],
  marks: AnswerMarks,
  archivedLanes: ReadonlySet<string>,
  snoozes: AnswerSnoozes = NO_SNOOZES,
  now = 0,
  quiet: QuietLanes = NO_QUIET,
): WaitingItem[] {
  /* A QUIET LANE'S NEW NOTES WAIT UNSEEN for the hour (lib/laneQuiet): a note filed after the press is off this list,
   * so off the top bar count, the menu bar count and every list that reads it. A note already filed at the press keeps
   * its place. The real marks are untouched, so when the hour ends the held notes arrive together as new. */
  const live = rows.filter((row) => {
    const key = laneAddressKey({ host: rowHost(row), lane: row.lane });
    return !archivedLanes.has(key) && !quietHolds(quiet, key, filingStampTime(row.asked ?? ''), now);
  });
  const { struck, groups } = liveReading(rows, live);
  const items: WaitingItem[] = [];
  for (const group of groups) {
    if (groupFinished(marks, group, struck)) continue;
    

    const facts = groupFacts(group);
    if (facts.notice === 'report') continue;
    const snoozed = snoozeOf(snoozes, group, now);
    if (snoozed === 'snoozed') continue;
    const need = facts.need;
    const head = group.head;
    items.push({
      key: group.key,
      group,
      row: head,
      address: { host: rowHost(head), lane: head.lane },
      need,
      unread: [head, ...group.repeats].some((row) => !isRead(marks, row)),
      askedAt: filingStampTime(head.asked),
      primary: facts.primary === undefined ? (facts.primary = primaryOf(head)) : facts.primary,
      back: snoozed === 'back',
    });
  }
  /* A STABLE SORT ON THE NEED ALONE keeps the estate's newest first order
   * inside each class, so the tray and the pane walk the same order. What came
   * back from a snooze stands above all of it. */
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => Number(b.item.back) - Number(a.item.back)
      || NEED_RANK[a.item.need] - NEED_RANK[b.item.need] || a.index - b.index)
    .map(({ item }) => item);
}

/** One snoozed answer, as the Snoozed list draws it. */
export interface SnoozedItem {
  key: string;
  group: AnswerGroup;
  row: AnswerRowRead;
  need: WaitingNeed;
  entry: SnoozeEntry;
}

/** Every answer snoozed right now, soonest back first. A note ticked or struck
 *  while snoozed is not here: finished wins, and it simply stays gone. A note
 *  from an archived lane is not here either, on the waiting list's own rule. */
export function snoozedWaiting(
  rows: readonly AnswerRowRead[],
  marks: AnswerMarks,
  archivedLanes: ReadonlySet<string>,
  snoozes: AnswerSnoozes,
  now: number,
): SnoozedItem[] {
  if (Object.keys(snoozes).length === 0) return [];
  const live = rows.filter((row) => !archivedLanes.has(laneAddressKey({ host: rowHost(row), lane: row.lane })));
  const struck = struckAnswers(live);
  const out: SnoozedItem[] = [];
  for (const group of answerGroups(live)) {
    if (snoozeOf(snoozes, group, now) !== 'snoozed') continue;
    if (groupFinished(marks, group, struck)) continue;
    out.push({ key: group.key, group, row: group.head, need: waitingNeed(group), entry: snoozes[group.key] });
  }
  return out.sort((a, b) => a.entry.until - b.entry.until);
}

/**
 * THE MARKS EVERY ALERT READS: the badges, the mail drop, the summons and the
 * inbox that opens by itself.
 *
 * A SNOOZED NOTE READS AS FILED, so it stops counting and stops interrupting
 * him the moment he snoozes it, through the one rule every one of those
 * readings already keeps. The real marks are untouched: this is a view, and a
 * view cannot tick anything.
 *
 * AND A NOTE BACK FROM A SNOOZE COMES BACK QUIETLY unless it asks something of
 * him. A note that only asks to be read reads as read here, so it is on the
 * list, at the top, marked, and nothing flips or opens for it. A decision, a
 * question or a block keeps its own marks and alerts as it did before.
 *
 * The same map back when no snooze is held, so an ordinary render allocates
 * nothing and every memo downstream keeps its identity.
 */
export function alertMarks(
  rows: readonly AnswerRowRead[],
  marks: AnswerMarks,
  snoozes: AnswerSnoozes,
  now: number,
  quiet: QuietLanes = NO_QUIET,
): AnswerMarks {
  const quietSet = new Set(Object.keys(quiet).filter((key) => quietKeyIsQuiet(quiet, key, now)));
  if (Object.keys(snoozes).length === 0 && quietSet.size === 0) return marks;
  let out: AnswerMarks | null = null;
  for (const group of answerGroups(rows)) {
    const state = snoozeOf(snoozes, group, now);
    if (state === null) continue;
    if (state === 'back' && waitingNeed(group) !== 'read') continue;
    for (const row of [group.head, ...group.repeats]) {
      const id = rowId(row);
      const was = marks[id];
      const next = state === 'snoozed' ? 'cleared' : was === 'cleared' ? 'cleared' : 'read';
      if (was === next) continue;
      out ??= { ...marks };
      out[id] = next;
    }
  }
  /* A QUIET LANE'S NEW NOTES READ AS FILED for the hour (lib/laneQuiet), and this comes last so quiet wins over a
   * snooze's return: off the badge, the count and the sound, waiting unseen. A note filed before the press keeps its
   * marks. When the hour ends this view stops, the real marks show, and the held notes arrive together as new. */
  if (quietSet.size > 0) {
    for (const row of rows) {
      const key = laneAddressKey({ host: rowHost(row), lane: row.lane });
      if (!quietSet.has(key) || !quietHolds(quiet, key, filingStampTime(row.asked ?? ''), now)) continue;
      const id = rowId(row);
      if ((out ?? marks)[id] === 'cleared') continue;
      out ??= { ...marks };
      out[id] = 'cleared';
    }
  }
  return out ?? marks;
}

/** How many waiting answers need him to decide, answer or unblock. */
export function waitingAsks(items: readonly WaitingItem[]): number {
  return items.filter((item) => item.need !== 'read').length;
}

/** THE TOP BAR INBOX FIGURE: every waiting note that asks him something (the panel's own rule, `rowWaitsOnHim`) or that
 * he has not read yet, on every host. A delivered note he has read and left is not counted; the gold dot keeps counting
 * asks alone. */
export function topBarInboxCount(items: readonly WaitingItem[]): number {
  return items.filter((item) => item.unread || rowWaitsOnHim(item.row)).length;
}

/** The oldest readable asked stamp among the waiting answers, as an age in ms. */
export function oldestWaitingMs(items: readonly WaitingItem[], now: number): number | null {
  let oldest: number | null = null;
  for (const item of items) {
    if (item.askedAt === null) continue;
    const age = Math.max(0, now - item.askedAt);
    if (oldest === null || age > oldest) oldest = age;
  }
  return oldest;
}

/** The tray's answer, in one plain sentence or two. */
export function waitingHeadline(items: readonly WaitingItem[]): string {
  const n = items.length;
  if (n === 0) return 'Nothing is waiting for you.';
  const first = n === 1 ? '1 note is waiting for you.' : `${n} notes are waiting for you.`;
  const asks = waitingAsks(items);
  if (asks === 0) return first;
  if (asks === n) return n === 1 ? '1 note needs your reply.' : `${n} notes need your reply.`;
  return `${first} ${asks} need${asks === 1 ? 's' : ''} your reply.`;
}

/** What the row says it needs, before the note's own line. Null for a note that
 *  only asks to be read, because "read this" is what every row already is. */
export function needWords(item: WaitingItem): string | null {
  switch (item.need) {
    case 'blocked': return 'Blocked on you.';
    case 'decision': {
      const options = rowOptions(item.row).length;
      return options > 1 ? `Choose one of ${options} options.` : 'Needs your decision.';
    }
    

    case 'ask': return rowEvalForm(item.row) !== null ? EVAL_WORDS.waiting : 'Needs your answer.';
    default: return null;
  }
}

/** An age in plain words: "just now", "5 min ago", "3 hours ago", "yesterday",
 *  "13 days ago". */
export function waitedWords(ms: number): string {
  const mins = Math.max(0, Math.floor(ms / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}
