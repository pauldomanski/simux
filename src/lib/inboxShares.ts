

import { rowHost } from './answers';
import { isChatAsk } from './inboxChatAsks';
import { agentAddresses } from './laneNames';
import { rowWaitsOnHim } from './inboxPanelLook';
import type { WaitingItem } from './inboxWaiting';
import { laneSeat, seatForAddress, type LaneAddress, type LaneMapFeed } from './laneMap';
import { isAssistantLane } from './assistantLane';
import type { Agent, Project } from '../types/estate';

/** Does this waiting row count in the figures: unread, or it asks him something (the top bar's own rule). */
export function itemCounts(item: Pick<WaitingItem, 'unread' | 'row'>): boolean {
  return item.unread || rowWaitsOnHim(item.row);
}

/** Does this waiting row call him: it asks him something (a question, a decision, an eval). The gold reads this. */
export function itemWaitsOnHim(item: Pick<WaitingItem, 'row'>): boolean {
  return rowWaitsOnHim(item.row);
}

/** Whose share a waiting row is in. */
export type ShareOwner =
  | { kind: 'project'; projectId: string; seatId: string | null }
  | { kind: 'assistant' }
  | { kind: 'none' };

/** One share of the list: its rows in the list's own order, how many count, and whether one calls him. */
export interface InboxShare {
  items: WaitingItem[];
  count: number;
  waitsOnHim: boolean;
}

export interface InboxSplit {
  /** The whole list's figure: the top bar's. Always the sum of every share's count. */
  total: number;
  /** By project id, live projects only; a project with no row has no entry. */
  projects: ReadonlyMap<string, InboxShare>;
  /** By seat id, the agent each row resolved to; Assistant's rows sit under her live seat when she has one. */
  seats: ReadonlyMap<string, InboxShare>;
  assistant: InboxShare;
  /** Rows no live project holds. */
  none: InboxShare;
  /** Assistant's live seat, or null when none is held. */
  assistantSeatId: string | null;
  /** Each row's owner, by the row's key. */
  owners: ReadonlyMap<string, ShareOwner>;
}

const away = (project: Project, agent?: Agent | null): boolean =>
  project.archived === true || agent?.archived === true;

/** Assistant's live seat: a seat under any of her addresses, not put away, in a project not put away. */
export function assistantLiveSeat(projects: readonly Project[]): { seat: Agent; project: Project } | null {
  for (const project of projects) {
    if (project.archived === true) continue;
    for (const seat of project.agents) {
      if (seat.archived !== true && isAssistantLane(seat.workspace)) return { seat, project };
    }
  }
  return null;
}

/** Which project holds this seat, or null. */
function projectOf(projects: readonly Project[], agent: Agent): Project | null {
  return projects.find((p) => p.agents.some((a) => a.id === agent.id)) ?? null;
}

/**
 * WHOSE ROW IS THIS, pure. Assistant first, by her address; then the seat by the estate's lane map (a row on the estate
 * server) or by its host and address (a client box); a seat whose own project is put away, or no seat at all, is not
 * in a project. A seat that resolves to Assistant's row is Assistant's too.
 */
export function waitingOwner(
  projects: readonly Project[],
  laneMap: LaneMapFeed,
  address: LaneAddress,
): ShareOwner {
  if (isAssistantLane(address.lane)) return { kind: 'assistant' };
  let seat: Agent | null = null;
  let project: Project | null = null;
  if (address.host === '') {
    const found = laneSeat(projects, laneMap, address.lane);
    seat = found.seat;
    project = found.project;
  } else {
    seat = seatForAddress(projects, address);
    project = seat === null ? null : projectOf(projects, seat);
  }
  if (seat !== null && isAssistantLane(seat.workspace)) return { kind: 'assistant' };
  if (project === null || project.archived === true) return { kind: 'none' };
  /* The seat stays named only while it is a live row of that project; a row from a seat put away still belongs to its
   * live project's share (its head counts it), though no row of its own draws it. */
  const seatId = seat !== null && !away(project, seat) && project.agents.some((a) => a.id === seat?.id) ? seat.id : null;
  return { kind: 'project', projectId: project.id, seatId };
}

function emptyShare(): InboxShare {
  return { items: [], count: 0, waitsOnHim: false };
}

function add(share: InboxShare, item: WaitingItem): void {
  share.items.push(item);
  if (itemCounts(item)) share.count += 1;
  if (itemWaitsOnHim(item)) share.waitsOnHim = true;
}

/** An item that names its own seat outright (a question in an agent's chat, lib/inboxChatAsks), skipping the lookup. */
interface OwnSeat { chat?: { agentId: string; projectId: string } }

/**
 * THE SPLIT, pure: every row of the waiting list in exactly one share, each share in the list's own order.
 * `total` is the list's figure, and every share's count sums to it.
 */
export function splitWaiting(
  items: readonly WaitingItem[],
  projects: readonly Project[],
  laneMap: LaneMapFeed,
): InboxSplit {
  const byProject = new Map<string, InboxShare>();
  const bySeat = new Map<string, InboxShare>();
  const assistant = emptyShare();
  const none = emptyShare();
  const owners = new Map<string, ShareOwner>();
  const assistantSeat = assistantLiveSeat(projects);
  /* One lookup per lane address, however many rows it filed. */
  const seen = new Map<string, ShareOwner>();
  let total = 0;
  for (const item of items) {
    if (itemCounts(item)) total += 1;
    const chat = (item as WaitingItem & OwnSeat).chat;
    let owner: ShareOwner;
    if (chat !== undefined) {
      const project = projects.find((p) => p.id === chat.projectId) ?? null;
      const seat = project?.agents.find((a) => a.id === chat.agentId) ?? null;
      owner = seat !== null && isAssistantLane(seat.workspace) ? { kind: 'assistant' }
        : project === null || project.archived === true ? { kind: 'none' }
          : { kind: 'project', projectId: project.id, seatId: seat !== null && !away(project, seat) ? seat.id : null };
    } else {
      const address = { host: rowHost(item.row), lane: item.row.lane };
      const key = `${address.host}\n${address.lane}`;
      owner = seen.get(key) ?? waitingOwner(projects, laneMap, address);
      seen.set(key, owner);
    }
    owners.set(item.key, owner);
    if (owner.kind === 'assistant') {
      add(assistant, item);
      continue;
    }
    if (owner.kind === 'none') {
      add(none, item);
      continue;
    }
    let share = byProject.get(owner.projectId);
    if (share === undefined) byProject.set(owner.projectId, (share = emptyShare()));
    add(share, item);
    if (owner.seatId !== null) {
      let seatShare = bySeat.get(owner.seatId);
      if (seatShare === undefined) bySeat.set(owner.seatId, (seatShare = emptyShare()));
      add(seatShare, item);
    }
  }
  if (assistantSeat !== null && assistant.items.length > 0) bySeat.set(assistantSeat.seat.id, assistant);
  return {
    total, projects: byProject, seats: bySeat, assistant, none, assistantSeatId: assistantSeat?.seat.id ?? null, owners,
  };
}

/** The sum of every share's count: always the split's total (the test pins it). */
export function sharesSum(split: InboxSplit): number {
  let sum = split.assistant.count + split.none.count;
  for (const share of split.projects.values()) sum += share.count;
  return sum;
}

/**
 * THE INBOX ROW WEARS THE SHARE NO ROW HOLDS (polish audit F7, ask 9137d9). A note from a lane in no live project counts
 * in the top bar, and no project head or agent row can light for it; the Inbox row at the head of the left side shows
 * the total, so it carries the gold for that share: `question` while one of those rows asks him something, `read` while
 * one is only unread, null when the share counts nothing. The tone names what the one dot rule (rail/oneDot) draws.
 */
export function unhousedMark(split: Pick<InboxSplit, 'none'>): 'question' | 'read' | null {
  if (split.none.count === 0) return null;
  return split.none.waitsOnHim ? 'question' : 'read';
}

/** The inbox's scope as the column reads it: everyone, one project (the store's `inboxProject`), or one lane. */
export type WaitingScope =
  | { kind: 'everyone' }
  | { kind: 'project'; projectId: string }
  | { kind: 'lane'; address: LaneAddress };

/**
 * WHAT WAITS IN A SCOPE, read off the one waiting list and not off the rows the column has drawn (polish audit F7, ask
 * 0137f9): the figure the handle speaks and whether something unread or asking him stands there, for its gold dot.
 * A section the column draws hidden, or a row still on its way in, never moves it. Everyone reads the whole list; a
 * project reads its share; a lane reads the rows filed at its own address.
 */
export function scopeWaiting(
  items: readonly WaitingItem[],
  split: Pick<InboxSplit, 'projects'>,
  scope: WaitingScope,
  projects: readonly Project[] = [],
): { waiting: number; gold: boolean } {
  let rows: readonly WaitingItem[];
  if (scope.kind === 'everyone') rows = items;
  else if (scope.kind === 'project') rows = split.projects.get(scope.projectId)?.items ?? [];
  else {
    /* The column's own lane rule (lib/answers `laneRows`, AnswersPane chat asks): rows filed under any address the
     * agent has had, on its host, and a chat question by the seat it names or by the lane's own address. */
    const { address } = scope;
    const names = agentAddresses(address.lane, address.host);
    const scopeSeat = seatForAddress(projects, address)?.id ?? null;
    rows = items.filter((item) => {
      if (isChatAsk(item)) {
        const chat = (item as WaitingItem & { chat: { agentId: string } }).chat;
        return (scopeSeat !== null && chat.agentId === scopeSeat)
          || (rowHost(item.row) === address.host && item.row.lane === address.lane);
      }
      return rowHost(item.row) === address.host && (item.row.lane === address.lane || names.includes(item.row.lane));
    });
  }
  const waiting = rows.filter(itemCounts).length;
  return { waiting, gold: waiting > 0 };
}
