/* THE ONE WAITING LIST, LIVE (ask 0137f9, 12 Nov 2026; lib/inboxShares holds the rule).
 *
 * Every mark reads this: the top bar's figure (components/estate/EstateCluster), each project head's and each agent
 * row's number and gold (components/rail), Assistant's block and the line over the hidden lanes. The list is the inbox's own
 * (lib/waitingLanes `waitingNotes`, which is lib/inboxWaiting over the store), read off the same store slices by every
 * reader, and its split by project is kept for the list's identity, so a rail of many rows costs one split.
 */
import { useMemo } from 'react';
import { useStore } from '../store/useStore';
import { groupFilings } from './answers';
import { threadGold, threadKey, threadNoteOf, useThreadGoldStamp } from './noteThread';
import { askingSeats } from './attention';
import { chatAskItems, withChatAsks } from './inboxChatAsks';
import type { WaitingItem } from './inboxWaiting';
import { splitWaiting, type InboxSplit } from './inboxShares';
import type { LaneMapFeed } from './laneMap';
import { useLaneNames } from './laneNames';
import { useRosterProjects } from './rosterKey';
import { waitingNotes } from './waitingLanes';
import type { Project } from '../types/estate';

type ListInputs = Parameters<typeof waitingNotes>[0];
const LIST_KEYS: readonly (keyof ListInputs)[] = [
  'answers', 'answerDispositions', 'answerSnoozes', 'snoozeClock', 'lanesQuiet', 'projects', 'laneMap', 'laneAdopt',
];
let heldList: { inputs: ListInputs; items: readonly WaitingItem[] } | null = null;

/** The waiting list for these store slices, the same array while every slice is the same, whoever asks. */
export function waitingListOf(inputs: ListInputs): readonly WaitingItem[] {
  if (heldList !== null && LIST_KEYS.every((key) => heldList?.inputs[key] === inputs[key])) return heldList.items;
  /* EVERY EDITION COUNTS ITS OWN NOTES (5 Dec 2026). The public edition's notes are the ones its agents file with
   * `dmux-inbox` on the person's own machines, read through the same store slices, so the figure counts them as the
   * inbox draws them. */
  const items = waitingNotes(inputs);
  heldList = { inputs, items };
  return items;
}

let heldWithAsks: { notes: readonly WaitingItem[]; version: number; projects: readonly Project[]; items: readonly WaitingItem[] } | null = null;



export const CHAT_ASKS_IN_INBOX = false;

/** The notes' list with the chat questions standing now (lib/inboxChatAsks), the same array while nothing moved. */
export function withChatAsksNow(notes: readonly WaitingItem[], attentionVersion: number, projects: readonly Project[]): readonly WaitingItem[] {
  if (!CHAT_ASKS_IN_INBOX) return notes;
  if (heldWithAsks !== null && heldWithAsks.notes === notes && heldWithAsks.version === attentionVersion
    && heldWithAsks.projects === projects) return heldWithAsks.items;
  const items = withChatAsks(notes, chatAskItems(askingSeats(), projects));
  heldWithAsks = { notes, version: attentionVersion, projects, items };
  return items;
}

let heldGold: { items: readonly WaitingItem[]; stamp: number; out: readonly WaitingItem[] } | null = null;



export function withThreadGold(items: readonly WaitingItem[], stamp: number): readonly WaitingItem[] {
  if (heldGold !== null && heldGold.items === items && heldGold.stamp === stamp) return heldGold.out;
  let changed = false;
  const out = items.map((item) => {
    if (item.unread || !groupFilings(item.group).some((row) => threadGold(threadKey(threadNoteOf(row))))) return item;
    changed = true;
    return { ...item, unread: true };
  });
  const kept = changed ? out : items;
  heldGold = { items, stamp, out: kept };
  return kept;
}

/** The one waiting list, as the inbox reads it now: every waiting note, and every question standing in an agent's chat
 *  (lib/inboxChatAsks, in memory only, Mac only in this build). */
export function useWaitingList(): readonly WaitingItem[] {
  const projects = useRosterProjects();
  const answers = useStore((s) => s.answers);
  const answerDispositions = useStore((s) => s.answerDispositions);
  const answerSnoozes = useStore((s) => s.answerSnoozes);
  const snoozeClock = useStore((s) => s.snoozeClock);
  const lanesQuiet = useStore((s) => s.lanesQuiet);
  const laneMap = useStore((s) => s.laneMap);
  const laneAdopt = useStore((s) => s.laneAdopt);
  /* The attention reading moves with this; a chat question comes and goes with its flash. */
  const attentionVersion = useStore((s) => s.attentionVersion);
  const goldStamp = useThreadGoldStamp();
  return useMemo(
    () => withThreadGold(withChatAsksNow(
      waitingListOf({ answers, answerDispositions, answerSnoozes, snoozeClock, lanesQuiet, projects, laneMap, laneAdopt }),
      attentionVersion, projects,
    ), goldStamp),
    [answers, answerDispositions, answerSnoozes, snoozeClock, lanesQuiet, projects, laneMap, laneAdopt, attentionVersion, goldStamp],
  );
}

/* The last split, kept against its three inputs, so every reader of one render shares one. */
let held: { items: readonly WaitingItem[]; projects: readonly Project[]; laneMap: LaneMapFeed; names: unknown; split: InboxSplit } | null = null;

/** The split for these inputs, the same object while they are the same. */
export function inboxSplitOf(
  items: readonly WaitingItem[], projects: readonly Project[], laneMap: LaneMapFeed, names: unknown = null,
): InboxSplit {
  if (held !== null && held.items === items && held.projects === projects && held.laneMap === laneMap && held.names === names) {
    return held.split;
  }
  const split = splitWaiting(items, projects, laneMap);
  held = { items, projects, laneMap, names, split };
  return split;
}

/** The waiting list split by project, Assistant and not in a project (lib/inboxShares). */
export function useInboxSplit(): InboxSplit {
  const items = useWaitingList();
  const projects = useRosterProjects();
  const laneMap = useStore((s) => s.laneMap);
  /* A new names table moves which seat a renamed agent's row resolves to, so it splits again. */
  const names = useLaneNames();
  return useMemo(() => inboxSplitOf(items, projects, laneMap, names), [items, projects, laneMap, names]);
}
