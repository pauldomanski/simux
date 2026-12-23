

import {
  groupFilings, groupNotice, isRead, rowHost, rowImportant,
  type AnswerGroup, type AnswerMarks, type OvernightGroupItem,
} from './answers';
import { rowWaitsOnHim } from './inboxPanelLook';
import { laneAddressKey } from './laneMap';
import { rowKind } from './noteKind';
import { callsHim } from './inboxCall';

/** The start of every bundle's key. */
export const UPDATES_BUNDLE_MARK = 'updates:';

/** May this answer join its agent's bundle of updates: it asks nothing, hands him nothing, is not important, does not
 *  say it is blocked on him and does not call him (a job of his that landed keeps its own row). */
export function bundlesAsUpdate(group: AnswerGroup): boolean {
  const head = group.head;
  if (rowWaitsOnHim(head) || rowImportant(head)) return false;
  if (groupNotice(group) === 'blocked') return false;
  /* A note that calls him (a job he asked for that landed, lib/inboxCall) is news, not progress: it keeps its own row. */
  if (callsHim(group)) return false;
  return rowKind(head) === 'update';
}

/** Is any filing of this answer unread? */
function unread(marks: AnswerMarks, group: AnswerGroup): boolean {
  return groupFilings(group).some((row) => !isRead(marks, row));
}

/**
 * THE BUNDLES, pure: every 'group' item that bundles as an update and is unread (or is held in an open bundle, `keep`),
 * gathered per agent (its host and lane); an agent with two or more becomes ONE bundle item standing where its newest
 * stood, holding them newest first. An agent with one keeps its own row. Every other item stays as it was, in order.
 * Every group of the input is in the output exactly once.
 */
export function bundleUpdates(
  items: readonly OvernightGroupItem[],
  marks: AnswerMarks,
  keep: ReadonlySet<string> = new Set(),
): OvernightGroupItem[] {
  const joins = (item: OvernightGroupItem): string | null => {
    if (item.kind !== 'group') return null;
    if (!bundlesAsUpdate(item.group)) return null;
    if (!unread(marks, item.group) && !keep.has(item.group.key)) return null;
    return laneAddressKey({ host: rowHost(item.group.head), lane: item.group.head.lane });
  };
  const counts = new Map<string, number>();
  for (const item of items) {
    const lane = joins(item);
    if (lane !== null) counts.set(lane, (counts.get(lane) ?? 0) + 1);
  }
  const out: OvernightGroupItem[] = [];
  const held = new Map<string, Extract<OvernightGroupItem, { kind: 'overnight' }>>();
  for (const item of items) {
    const lane = joins(item);
    if (lane === null || (counts.get(lane) ?? 0) < 2 || item.kind !== 'group') {
      out.push(item);
      continue;
    }
    const seen = held.get(lane);
    if (seen) {
      seen.groups.push(item.group);
      continue;
    }
    const fresh: Extract<OvernightGroupItem, { kind: 'overnight' }> = {
      kind: 'overnight',
      key: `${UPDATES_BUNDLE_MARK}${lane}`,
      address: { host: rowHost(item.group.head), lane: item.group.head.lane },
      groups: [item.group],
      bundle: 'updates',
    };
    held.set(lane, fresh);
    out.push(fresh);
  }
  return out;
}

/** A bundle's words: "3 updates from Site", or "3 updates" where the agent is the one in front. */
export function bundleHeading(n: number, from: string | null): string {
  const what = n === 1 ? '1 update' : `${n} updates`;
  return from === null ? what : `${what} from ${from}`;
}



export function liftPinned(
  items: readonly OvernightGroupItem[],
  pinned: (group: AnswerGroup) => boolean,
): OvernightGroupItem[] {
  const out: OvernightGroupItem[] = [];
  for (const item of items) {
    if (item.kind !== 'overnight' || !item.groups.some(pinned)) {
      out.push(item);
      continue;
    }
    /* A FOLD OF ONE KEEPS ITS KEY: the inbox's departures key on the item (lib/departures), so a new key would draw the
     * fold leaving To read while the same note arrives under Pinned, one note twice for the exit's length. */
    if (item.groups.length === 1) {
      out.push({ kind: 'group', key: item.key, group: item.groups[0]! });
      continue;
    }
    const rest: AnswerGroup[] = [];
    for (const group of item.groups) {
      if (pinned(group)) out.push({ kind: 'group', key: group.key, group });
      else rest.push(group);
    }
    if (rest.length > 0) out.push({ ...item, groups: rest });
  }
  return out;
}
