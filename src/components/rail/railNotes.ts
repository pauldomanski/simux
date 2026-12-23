


import { useMemo } from 'react';
import { groupIds } from '../../lib/answers';
import { anyUnseen } from '../../lib/inboxSeen';
import type { InboxSplit } from '../../lib/inboxShares';
import { useInboxSplit } from '../../lib/inboxSharesLive';
import { laneInboxListed } from '../../lib/laneInboxList';
import { laneAddressArchived, type LaneAddress } from '../../lib/laneMap';
import { sweptOf } from '../../lib/laneAdoptRecord';
import { hostKey } from '../../lib/presence';
import { useStore } from '../../store/useStore';
import { useRosterProjects } from '../../lib/rosterKey';
import type { Project } from '../../types/estate';

/** One lane's number, or one head's: how many notes count for him, and whether one of them asks him something. */
export interface RailNote {
  n: number;
  question: boolean;
}

/**
 * Every live seat's number off the one list's split, keyed by seat id; a seat with nothing for him has no entry. A seat
 * put away, or in a project put away, has none. Assistant's share sits under her live seat (lib/inboxShares).
 */
export function seatNotes(projects: readonly Project[], split: Pick<InboxSplit, 'seats'>): Record<string, RailNote> {
  const out: Record<string, RailNote> = {};
  for (const project of projects) {
    if ((project as { archived?: boolean }).archived) continue;
    for (const seat of project.agents) {
      if ((seat as { archived?: boolean }).archived) continue;
      const share = split.seats.get(seat.id);
      if (share === undefined || share.count === 0) continue;
      out[seat.id] = { n: share.count, question: share.waitsOnHim };
    }
  }
  return out;
}

/** A project's number off its share of the one list, or null when nothing in it counts. */
export function projectNote(split: Pick<InboxSplit, 'projects'>, projectId: string): RailNote | null {
  const share = split.projects.get(projectId);
  return share === undefined || share.count === 0 ? null : { n: share.count, question: share.waitsOnHim };
}

/** The live numbers for the whole rail, read once off the one waiting list. */
export function useRailNotes(): Readonly<Record<string, RailNote>> {
  const projects = useRosterProjects();
  const split = useInboxSplit();
  return useMemo(() => seatNotes(projects, split), [projects, split]);
}



export function railOpenNotes(
  projects: readonly Project[],
  opened: (address: LaneAddress) => boolean,
): ReadonlySet<string> {
  const out = new Set<string>();
  for (const project of projects) {
    if ((project as { archived?: boolean }).archived) continue;
    for (const seat of project.agents) {
      if ((seat as { archived?: boolean }).archived) continue;
      if (opened({ host: hostKey(project), lane: seat.workspace })) out.add(seat.id);
    }
  }
  return out;
}

/** The live set for the whole rail, read once off the store and the inbox, as `useRailNotes` reads its numbers. */
export function useRailOpenNotes(): ReadonlySet<string> {
  const projects = useRosterProjects();
  const answers = useStore((s) => s.answers);
  const answerDispositions = useStore((s) => s.answerDispositions);
  const answerSnoozes = useStore((s) => s.answerSnoozes);
  const snoozeClock = useStore((s) => s.snoozeClock);
  const laneMap = useStore((s) => s.laneMap);
  const laneAdopt = useStore((s) => s.laneAdopt);
  const inboxSeen = useStore((s) => s.inboxSeen);
  return useMemo(() => {
    const swept = sweptOf(laneAdopt);
    const opened = (address: LaneAddress): boolean => {
      if (laneAddressArchived(projects, laneMap, address, swept)) return false;
      return laneInboxListed(answers, answerDispositions, answerSnoozes, snoozeClock, address)
        .listed.some((group) => !anyUnseen(inboxSeen, groupIds([group])));
    };
    return railOpenNotes(projects, opened);
  }, [projects, answers, answerDispositions, answerSnoozes, snoozeClock, laneMap, laneAdopt, inboxSeen]);
}
