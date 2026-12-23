

import type { JSX } from 'react';
import { CHAT_ASK_WORDS, type ChatAskItem } from '../../lib/inboxChatAsks';
import { panelRowTime } from '../../lib/inboxPanelLook';
import { openProjectChat, projectChatOf, showCrewSide } from '../../lib/projectChat';
import { useLaneWords } from '../../lib/laneWords';
import { openAssistantChat, showAgent, useStore } from '../../store/useStore';
import NoteRowGlyph from './NoteRowGlyph';
import look from '../terminal/InboxPanelLook.module.css';
import tray from '../estate/InboxTray.module.css';

/** Open the chat a chat question row stands for. */
export function openChatAsk(item: Pick<ChatAskItem, 'chat'>): void {
  const { agentId, projectId } = item.chat;
  if (openAssistantChat(agentId)) return;
  const chat = projectChatOf(projectId);
  if (chat !== null && useStore.getState().collapsed[projectId] === true) {
    openProjectChat(projectId);
    /* Never folds a chat already beside; a page beside the project chat gives the side back (lib/projectChatPlace). */
    if (agentId !== chat.lead) showCrewSide(projectId, agentId);
    return;
  }
  showAgent(agentId);
}

/** The agent's name and where it asked, in small words: "From Site, asked in chat". */
export function chatAskFrom(name: string): string {
  return `From ${name}, ${CHAT_ASK_WORDS.where}`;
}

export default function ChatAskRow({ item, panel, now, onOpened }: {
  item: ChatAskItem;
  /** The inbox panel's look; otherwise the estate tray's. */
  panel: boolean;
  now: number;
  /** After the press, for a surface that gets out of the way (the tray). */
  onOpened?: () => void;
}): JSX.Element {
  const laneWords = useLaneWords();
  const name = laneWords.name(item.row.lane, item.address.host);
  const from = chatAskFrom(name);
  const press = (): void => {
    openChatAsk(item);
    onOpened?.();
  };
  const said = `${from}: ${item.row.question}. ${CHAT_ASK_WORDS.open(name)}.`;
  if (panel) {
    const time = panelRowTime(item.askedAt, now);
    return (
      <div className={look.row} data-chat-ask={item.chat.agentId} data-answer-unread="">
        <div className={look.summary}>
          <button type="button" className={look.press} aria-label={said} onClick={press}>
            <span className={look.dot} data-answer-wait="" aria-hidden="true" />
            <span className={look.glyph} aria-hidden="true"><NoteRowGlyph row={item.row} /></span>
            <span className={look.words}>
              <span className={look.from} data-row-words="from">{from}</span>
              <span className={look.title} data-row-words="title">{item.row.question}</span>
            </span>
            <span className={look.side}>
              {time !== null && <span className={look.time}>{time}</span>}
            </span>
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className={tray.item} data-chat-ask={item.chat.agentId} data-estate-inbox-item="ask" tabIndex={-1}>
      <div className={tray.face}>
        <button type="button" className={tray.open} aria-label={said} onClick={press}>
          <span className={tray.dot} data-unread="" aria-hidden="true" />
          <span className={tray.from} aria-hidden="true"><NoteRowGlyph row={item.row} /></span>
          <span className={tray.words}>
            <span className={tray.headline}>{item.row.question}</span>
            <span className={tray.line}>{from}</span>
          </span>
        </button>
      </div>
    </div>
  );
}
