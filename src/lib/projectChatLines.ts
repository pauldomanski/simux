

import { rowByHelper, rowHost } from './answers';
import { isChatAsk } from './inboxChatAsks';
import { itemWaitsOnHim, type InboxSplit } from './inboxShares';
import { rowTitle } from './inboxPanelLook';
import type { WaitingItem } from './inboxWaiting';
import type { LaneAddress } from './laneMap';

/** One line in the project chat. */
export interface ProjectChatLine {
  key: string;
  /** The agent that filed it (its seat id). */
  agentId: string;
  /** When it was filed (or asked, for a chat question), ms since the epoch; null when its stamp does not read. */
  at: number | null;
  /** What it says: the note's own title (its question when it asks him, else its lead), or the chat question's words. */
  text: string;
  /** It asks him something. */
  asks: boolean;
  /** A helper filed it under its agent. */
  helper: boolean;
  /** A question standing in the agent's own chat, not a note. */
  inChat: boolean;
  address: LaneAddress;
  file: string;
  item: WaitingItem;
}

/** The project chat's lines, oldest first: the project's rows filed by its agents other than the Lead. */
export function projectChatLines(
  split: Pick<InboxSplit, 'projects' | 'owners'>, projectId: string, leadId: string,
): ProjectChatLine[] {
  const share = split.projects.get(projectId);
  if (share === undefined) return [];
  const out: ProjectChatLine[] = [];
  for (const item of share.items) {
    const owner = split.owners.get(item.key);
    if (owner === undefined || owner.kind !== 'project' || owner.seatId === null || owner.seatId === leadId) continue;
    const chat = isChatAsk(item);
    out.push({
      key: item.key,
      agentId: owner.seatId,
      at: item.askedAt,
      text: chat ? item.row.question : rowTitle(item.row),
      asks: itemWaitsOnHim(item),
      helper: !chat && rowByHelper(item.row),
      inChat: chat,
      address: { host: rowHost(item.row), lane: item.row.lane },
      file: item.row.file,
      item,
    });
  }
  return out.sort((a, b) => (a.at ?? 0) - (b.at ?? 0) || (a.key < b.key ? -1 : 1));
}

/** WHERE EACH LINE STANDS AMONG THE LEAD'S TURNS, as a handoff stands (lib/projectChat `handoffPlaces`): after the last
 *  turn that began at or before it; the turns' length for the foot. A line with no time stands at the foot. */
export function chatLinePlaces(
  turns: ReadonlyArray<{ startedAt: number | null }>, lines: readonly ProjectChatLine[],
): Map<number, ProjectChatLine[]> {
  const places = new Map<number, ProjectChatLine[]>();
  for (const line of lines) {
    let after = line.at === null ? turns.length - 1 : -1;
    if (line.at !== null) {
      turns.forEach((turn, i) => {
        if (turn.startedAt !== null && turn.startedAt <= (line.at as number)) after = i;
      });
    }
    const at = after + 1;
    const here = places.get(at);
    if (here === undefined) places.set(at, [line]); else here.push(line);
  }
  return places;
}

/** The words the lines draw. */
export const CHAT_LINE_WORDS = {
  /** After the agent's name. */
  helper: 'by its helper',
  inChat: 'in its own chat',
  /** The small press that opens the line's row. */
  alsoInInbox: 'Also in the inbox',
  alsoSaid: (name: string): string => `Open this from ${name} in the inbox`,
} as const;
