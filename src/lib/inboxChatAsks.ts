

import type { AnswerRowRead } from './answers';
import type { AskingSeat } from './attentionSnapshot';
import type { WaitingItem } from './inboxWaiting';
import type { Project } from '../types/estate';

/** The start of every chat question row's key and file: a NUL, which no note can hold. */
export const CHAT_ASK_MARK = '\u0000chat-ask\u0000';

/** The words a chat question row draws and speaks. */
export const CHAT_ASK_WORDS = {
  /** The row's title when the agent's own question cannot be read. */
  title: 'A question in its chat',
  /** The small words after the agent's name on the row. */
  where: 'asked in chat',
  /** The row's one press. */
  open: (name: string): string => `Open ${name}'s chat`,
} as const;

/** THE TOP BAR'S SPOKEN LINE while a chat question is in the count: "3 notes and questions wait on you", or, when every
 *  row counted is a chat question, "1 question waits on you". */
export function inboxCountWords(count: number, chatAsks: number): string {
  const tail = 'Show every lane in the inbox.';
  if (chatAsks >= count) return count === 1 ? `1 question waits on you. ${tail}` : `${count} questions wait on you. ${tail}`;
  return `${count} notes and questions wait on you. ${tail}`;
}

/** One chat question row: a waiting item that names the seat that asks. */
export interface ChatAskItem extends WaitingItem {
  chat: { agentId: string; projectId: string };
}

/** Is this waiting row a question in an agent's chat, rather than a note? */
export function isChatAsk(item: Pick<WaitingItem, 'key'> | null | undefined): item is ChatAskItem {
  return item !== null && item !== undefined && typeof item.key === 'string' && item.key.startsWith(CHAT_ASK_MARK);
}

/** Is this row a chat question row's own (never a note)? */
export function isChatAskRow(row: Pick<AnswerRowRead, 'file'> | null | undefined): boolean {
  return row !== null && row !== undefined && typeof row.file === 'string' && row.file.startsWith(CHAT_ASK_MARK);
}

/** The agent's own words for what it asks, on one line, when the marker carries them. */
function askWords(seat: AskingSeat): string {
  const said = seat.marker?.evidence?.replace(/\s+/g, ' ').trim() ?? '';
  return said === '' ? CHAT_ASK_WORDS.title : said.length > 160 ? `${said.slice(0, 157).trimEnd()}...` : said;
}

/** When the ask began, in ms, off the marker's own clock; null when it does not say. */
function askedAt(seat: AskingSeat): number | null {
  const since = seat.marker?.since;
  return typeof since === 'number' && Number.isFinite(since) && since > 0 ? Math.round(since * 1000) : null;
}

/**
 * ONE ROW PER ASKING SEAT, pure. A seat put away, or in a project put away, gives none: no head draws it, so the top
 * bar would count a row nobody can see (lib/attention keeps archived seats in its reading on purpose, for the banner).
 */
export function chatAskItems(seats: readonly AskingSeat[], projects: readonly Project[]): ChatAskItem[] {
  const out: ChatAskItem[] = [];
  const done = new Set<string>();
  for (const seat of seats) {
    if (done.has(seat.agentId)) continue;
    const project = projects.find((p) => p.id === seat.projectId);
    const agent = project?.agents.find((a) => a.id === seat.agentId);
    if (!project || !agent || project.archived === true || agent.archived === true) continue;
    done.add(seat.agentId);
    const at = askedAt(seat);
    const row: AnswerRowRead = {
      lane: seat.lane,
      ...(seat.host === '' ? {} : { host: seat.host }),
      file: `${CHAT_ASK_MARK}${seat.agentId}`,
      asked: at === null ? '' : new Date(at).toISOString().slice(0, 16) + 'Z',
      question: askWords(seat),
      category: 'QUESTION',
    };
    const key = `${CHAT_ASK_MARK}${seat.agentId}`;
    out.push({
      key,
      group: { key, head: row, repeats: [] },
      row,
      address: { host: seat.host, lane: seat.lane },
      need: 'ask',
      unread: true,
      askedAt: at,
      primary: null,
      back: false,
      chat: { agentId: seat.agentId, projectId: seat.projectId },
    });
  }
  return out;
}

/**
 * THE WAITING LIST WITH ITS CHAT QUESTIONS, pure: each in the ask class, ahead of the notes that ask him (it is a
 * question waiting now, in front of a lane that has stopped for it), behind anything back from a snooze, blocked or a
 * decision. The notes keep their order. No chat questions: the same list back.
 */
export function withChatAsks(items: readonly WaitingItem[], asks: readonly ChatAskItem[]): readonly WaitingItem[] {
  if (asks.length === 0) return items;
  const at = items.findIndex((item) => !item.back && (item.need === 'ask' || item.need === 'read'));
  const cut = at < 0 ? items.length : at;
  return [...items.slice(0, cut), ...asks, ...items.slice(cut)];
}
