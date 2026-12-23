/* THE NEEDS YOU HEAD'S READING (slim line 2 and chat frame 1b, passed 8 and 9 Oct 2026): every lane that needs him,
 * oldest first, each with a few words of what it needs.
 *
 * NO NEW SIGNAL. Who needs him is the walk the jump to the next waiting lane already makes (lib/waitingLanes): a lane
 * held up on a permission chooser or a question in its pane, and a lane whose inbox holds a note that needs his
 * reply, decision or unblocking. The count the head prints is therefore the count beside the inbox pill, and the head
 * and the walk can never disagree about who is waiting. This file only puts the two kinds in ONE order, oldest first as
 * the head says, and finds each row's words.
 *
 * THE TWO CLOCKS ARE NOT THE SAME UNIT: a pane ask's start is the marker's `since`, in epoch SECONDS; a note's is its
 * asked stamp, in epoch MS. Both are turned into ms before they are compared. A stop with no readable start goes after
 * every dated one, and ties keep the walk's own order.
 *
 * THE WORDS ARE READ, NEVER WRITTEN HERE: a note's own headline (the line the inbox tray leads with), and for a pane
 * ask with no note, what kind of ask is on his screen in a plain sentence.
 */

import { useMemo } from 'react';
import type { AskingSeat } from '../../lib/attentionSnapshot';
import { askingSeats } from '../../lib/attention';
import { useLaneNames } from '../../lib/laneNames';
import type { WaitingItem } from '../../lib/inboxWaiting';
import { seatForAddress, type LaneAddress } from '../../lib/laneMap';
import { waitingNotes, waitingStops } from '../../lib/waitingLanes';
import { useStore } from '../../store/useStore';
import { useRosterProjects } from '../../lib/rosterKey';
import type { Project } from '../../types/estate';
import { rowWords } from '../estate/InboxTray';

/** One lane that needs him, as the head draws it. */
export interface NeedsRow {
  agentId: string;
  projectId: string;
  /** `pane`: an ask on his screen in the lane; `queue`: a note in its inbox. */
  kind: 'pane' | 'queue';
  /** When it began to need him, epoch ms, or null when no start can be read. */
  since: number | null;
  /** A few words of what it needs. */
  words: string;
  /** The lane, for a note: where its inbox opens. */
  address: LaneAddress | null;
}

/** The pane ask's words, by the kind of ask on his screen. */
export function paneAskWords(seat: AskingSeat): string {
  const kind = seat.marker?.askKind ?? null;
  if (kind === 'permission') return 'Asks for your permission';
  if (kind === 'question') return 'Has a question for you';
  return 'Waiting for your answer';
}

function since(seat: AskingSeat): number | null {
  const at = seat.marker?.since;
  return typeof at === 'number' && Number.isFinite(at) ? at * 1000 : null;
}

/** Every lane that needs him, oldest first. */
export function needsYouRows(
  seats: readonly AskingSeat[],
  items: readonly WaitingItem[],
  projects: readonly Project[],
): NeedsRow[] {
  const stops = waitingStops(seats, items, projects);
  const rows: NeedsRow[] = stops.map((stop) => {
    if (stop.kind === 'pane') {
      return {
        agentId: stop.agentId, projectId: stop.seat.projectId, kind: 'pane',
        since: since(stop.seat), words: paneAskWords(stop.seat), address: null,
      };
    }
    /* The note that made the stop: its oldest waiting note that needs more than a read, the same notes the walk counted. */
    let oldest: WaitingItem | null = null;
    for (const item of items) {
      if (item.need === 'read') continue;
      if (seatForAddress(projects, item.address)?.id !== stop.agentId) continue;
      if (oldest === null
        || (item.askedAt !== null && (oldest.askedAt === null || item.askedAt < oldest.askedAt))) oldest = item;
    }
    return {
      agentId: stop.agentId, projectId: stop.projectId, kind: 'queue',
      since: stop.askedAt, words: oldest ? rowWords(oldest.row).headline : '', address: stop.address,
    };
  });
  const when = (row: NeedsRow): number => row.since ?? Number.POSITIVE_INFINITY;
  return rows
    .map((row, order) => ({ row, order }))
    .sort((x, y) => (when(x.row) === when(y.row) ? x.order - y.order : when(x.row) < when(y.row) ? -1 : 1))
    .map(({ row }) => row);
}

/** The live list, read off the store, the attention index and the inbox exactly as the jump reads them. */
export function useNeedsYou(): NeedsRow[] {
  const projects = useRosterProjects();
  const namer = useLaneNames();
  const attentionVersion = useStore((s) => s.attentionVersion);
  const answers = useStore((s) => s.answers);
  const answerDispositions = useStore((s) => s.answerDispositions);
  const answerSnoozes = useStore((s) => s.answerSnoozes);
  const snoozeClock = useStore((s) => s.snoozeClock);
  const lanesQuiet = useStore((s) => s.lanesQuiet);
  const laneMap = useStore((s) => s.laneMap);
  const laneAdopt = useStore((s) => s.laneAdopt);
  return useMemo(() => {
    void attentionVersion;
    const items = waitingNotes({ answers, answerDispositions, answerSnoozes, snoozeClock, lanesQuiet, projects, laneMap, laneAdopt });
    return needsYouRows(askingSeats(), items, projects);
  }, [projects, attentionVersion, namer, answers, answerDispositions, answerSnoozes, snoozeClock, lanesQuiet, laneMap, laneAdopt]);
}
