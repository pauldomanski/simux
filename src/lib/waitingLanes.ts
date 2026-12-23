


import { askingSeats, type AskingSeat } from './attention';
import { reportFailure, reportNotice } from './alert';
import { feedRows, laneAddressesIn, type AnswerMarks, type AnswersFeed } from './answers';
import { inboxWaiting, type WaitingItem } from './inboxWaiting';
import type { AnswerSnoozes } from './inboxSnooze';
import type { QuietLanes } from './laneQuiet';
import { sweptOf, type LaneAdoptRecord } from './laneAdoptRecord';
import {
  laneAddressArchived, laneAddressKey, seatForAddress, type LaneAddress, type LaneMapFeed,
} from './laneMap';
import { hostKey } from './presence';
import { showAgent, useStore, type InboxTab } from '../store/useStore';
import type { Project } from '../types/estate';
import { laneNamer } from './laneNames';
import { withThe } from './theWord';

/** The calm notice when nothing is waiting. */
export const NONE_WAITING = 'No agent is waiting on you.';

interface ProjectShape {
  id: string;
  archived?: boolean;
  agents: readonly { id: string; archived?: boolean }[];
}



export const QUEUE_STOP_TAB: InboxTab = 'inbox';

/** A lane held up on him in its pane: a permission chooser or a question. */
export interface PaneStop {
  kind: 'pane';
  agentId: string;
  seat: AskingSeat;
}

/** A lane whose inbox holds at least one note that needs him. */
export interface QueueStop {
  kind: 'queue';
  agentId: string;
  projectId: string;
  /** The lane as its row's tray holds it: its project's host, its workspace. */
  address: LaneAddress;
  /** Its oldest waiting note's asked time, epoch ms, or null when no stamp of
   *  its waiting notes can be read. */
  askedAt: number | null;
}

/** One stop of the walk. */
export type WaitingStop = PaneStop | QueueStop;

/** Whether this seat is one the rail draws in the live flow. Only a boolean
 *  `true` archives, the same rule the persistence reader keeps. */
function liveSeat(projectId: string, agentId: string, projects: readonly ProjectShape[]): boolean {
  const project = projects.find((p) => p.id === projectId);
  if (!project || project.archived === true) return false;
  const agent = project.agents.find((a) => a.id === agentId);
  return agent !== undefined && agent.archived !== true;
}

/** The waiting seats in walk order: live seats only, longest waiting first. */
export function waitingLanes(
  seats: readonly AskingSeat[],
  projects: readonly ProjectShape[],
): AskingSeat[] {
  const since = (seat: AskingSeat): number => {
    const at = seat.marker?.since;
    return typeof at === 'number' && Number.isFinite(at) ? at : Number.POSITIVE_INFINITY;
  };
  return seats
    .filter((seat) => liveSeat(seat.projectId, seat.agentId, projects))
    .map((seat, rail) => ({ seat, rail, at: since(seat) }))
    .sort((x, y) => (x.at === y.at ? x.rail - y.rail : x.at < y.at ? -1 : 1))
    .map((row) => row.seat);
}

/** The lanes whose inbox holds a note that needs him, in walk order: live
 *  seats only, none already held up in its pane (`paneHeld`), oldest waiting
 *  note first, an unreadable stamp after every dated one, rail order on ties.
 *  `items` is `inboxWaiting`'s list; a note that only asks to be read is not a
 *  reason to stop. */
export function queueLanes(
  items: readonly WaitingItem[],
  projects: readonly Project[],
  paneHeld: ReadonlySet<string> = new Set(),
): QueueStop[] {
  const rail = new Map<string, number>();
  for (const project of projects) for (const agent of project.agents) rail.set(agent.id, rail.size);
  const stops = new Map<string, QueueStop>();
  for (const item of items) {
    if (item.need === 'read') continue;
    const seat = seatForAddress(projects, item.address);
    if (seat === null || paneHeld.has(seat.id)) continue;
    const project = projects.find((p) => p.agents.some((a) => a.id === seat.id));
    if (!project || !liveSeat(project.id, seat.id, projects)) continue;
    const at = item.askedAt;
    const held = stops.get(seat.id);
    if (held === undefined) {
      stops.set(seat.id, {
        kind: 'queue',
        agentId: seat.id,
        projectId: project.id,
        address: { host: hostKey(project), lane: seat.workspace },
        askedAt: at,
      });
    } else if (at !== null && (held.askedAt === null || at < held.askedAt)) {
      held.askedAt = at;
    }
  }
  const when = (stop: QueueStop): number => stop.askedAt ?? Number.POSITIVE_INFINITY;
  return [...stops.values()].sort((x, y) => (when(x) === when(y)
    ? (rail.get(x.agentId) ?? 0) - (rail.get(y.agentId) ?? 0)
    : when(x) < when(y) ? -1 : 1));
}

/** Every stop in walk order: each pane ask first, as {@link waitingLanes}
 *  orders them, then each lane whose inbox waits on him, as
 *  {@link queueLanes} orders them. A lane that is both is its pane stop. */
export function waitingStops(
  seats: readonly AskingSeat[],
  items: readonly WaitingItem[],
  projects: readonly Project[],
): WaitingStop[] {
  const panes: PaneStop[] = waitingLanes(seats, projects)
    .map((seat): PaneStop => ({ kind: 'pane', agentId: seat.agentId, seat }));
  const held = new Set(panes.map((stop) => stop.agentId));
  return [...panes, ...queueLanes(items, projects, held)];
}

/** Where one press lands: the stop after the selected lane in walk order,
 *  wrapping, or the first stop when the selection is not one. */
export function nextWaitingSeat<T extends { agentId: string }>(
  order: readonly T[],
  current: string,
): T | null {
  if (order.length === 0) return null;
  const at = order.findIndex((stop) => stop.agentId === current);
  return order[(at + 1) % order.length];
}

/** What the inbox reading needs off the store. */
interface InboxInputs {
  answers: AnswersFeed;
  answerDispositions: AnswerMarks;
  answerSnoozes: AnswerSnoozes;
  snoozeClock: number;
  /** Lanes quieted for an hour (lib/laneQuiet); absent reads as none. */
  lanesQuiet?: QuietLanes;
  projects: readonly Project[];
  laneMap: LaneMapFeed;
  /** The adopt record, for the seats the leave rule archived (its `swept` list): their lanes were destroyed, not put
   *  away by him, so their notes still wait on him (lib/laneMap `laneArchived`). */
  laneAdopt: Pick<LaneAdoptRecord, 'swept'>;
}

/** Every note waiting on him, read exactly as the top bar's inbox pill reads
 *  it (components/estate/EstateCluster): the same rows, marks, archived lanes,
 *  snoozes and snooze clock. */
export function waitingNotes(s: InboxInputs): WaitingItem[] {
  const rows = feedRows(s.answers);
  const swept = sweptOf(s.laneAdopt);
  const archived = new Set(laneAddressesIn(rows)
    .filter((address) => laneAddressArchived(s.projects, s.laneMap, address, swept))
    .map(laneAddressKey));
  return inboxWaiting(rows, s.answerDispositions, archived, s.answerSnoozes, s.snoozeClock, s.lanesQuiet);
}

/** The live walk, read off the store, the attention index and the inbox as
 *  they are now. Every edition walks its own notes: the public edition's are the
 *  ones its agents filed with `dmux-inbox` (5 Dec 2026). */
export function waitingNow(): WaitingStop[] {
  const s = useStore.getState();
  const items = waitingNotes(s);
  return waitingStops(askingSeats(), items, s.projects);
}

/** The chord's act. Goes to the next stop and returns its seat id, or says
 *  calmly that nobody waits and returns null. A pane stop shows the lane's
 *  terminal in its own project; a Queue stop opens that lane's inbox beside
 *  it, as its row's tray does, and says so if there was nowhere to open it. */
export function jumpToNextWaiting(): string | null {
  const next = nextWaitingSeat(waitingNow(), useStore.getState().agent);
  if (next === null) {
    reportNotice(NONE_WAITING);
    return null;
  }
  if (next.kind === 'pane') {
    showAgent(next.agentId);
    return next.agentId;
  }
  /* `openLaneInbox` walks to the seat first (the same `seatForAddress` this
   * stop was found by), so a refusal still leaves him on the lane. */
  const opened = useStore.getState().openLaneInbox(next.address, QUEUE_STOP_TAB);
  if (!opened.ok) reportFailure(`There was nowhere to open ${withThe(laneNamer().words(next.address.lane, next.address.lane, next.address.host))} inbox.`);
  return next.agentId;
}
