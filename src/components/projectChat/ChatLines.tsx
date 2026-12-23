

import type { JSX } from 'react';
import type { Project } from '../../types/estate';
import { CHAT_LINE_WORDS, type ProjectChatLine } from '../../lib/projectChatLines';
import { askInboxNote } from '../../lib/inboxNote';
import { pressInboxFold } from '../../lib/inboxFold';
import { useLaneWords } from '../../lib/laneWords';
import { isChatAsk } from '../../lib/inboxChatAsks';
import { useStore } from '../../store/useStore';
import { openChatAsk } from '../inbox/ChatAskRow';
import { ChatNoteSlot } from '../simple/ChatNoteSlot';
import css from './ChatLines.module.css';

/** Open a line's row: the project inbox, the row unfolded there (lib/inboxNote); a chat question, its agent's chat. */
export function openChatLine(projectId: string, line: ProjectChatLine): void {
  if (isChatAsk(line.item)) {
    openChatAsk(line.item);
    return;
  }
  useStore.getState().setInboxProject(projectId);
  pressInboxFold(false);
  askInboxNote({ host: line.address.host, lane: line.address.lane, file: line.file });
}

const NO_SHOW = (): void => undefined;

export function ChatLineStack({ project, lines, leadId }: {
  project: Project;
  lines: readonly ProjectChatLine[];
  /** The Lead whose chat is the project chat. */
  leadId: string;
}): JSX.Element | null {
  const words = useLaneWords();
  const drawn = lines.flatMap((line) => {
    const agent = project.agents.find((a) => a.id === line.agentId);
    if (agent === undefined) return [];
    const name = words.name(agent.workspace, line.address.host);
    const who = line.inChat ? `${name}, ${CHAT_LINE_WORDS.inChat}` : line.helper ? `${name}, ${CHAT_LINE_WORDS.helper}` : name;
    return [
      <div key={line.key} className={css.line} data-chat-line={line.key} data-chat-line-asks={line.asks ? '' : undefined}>
        <div className={css.head}>
          <span className={css.who}>{who}</span>
          <button
            type="button"
            className={css.also}
            data-chat-line-open=""
            aria-label={CHAT_LINE_WORDS.alsoSaid(name)}
            onClick={() => openChatLine(project.id, line)}
          >
            {CHAT_LINE_WORDS.alsoInInbox}
          </button>
        </div>
        {/* A LINE THAT ASKS HIM SOMETHING CARRIES ITS ANSWER (the SIMUX lead's second pass, 12 Nov 2026): the note's own
            presenter, as the note opened in a chat draws it (../simple/ChatNote), replying by the row's own road, so one
            answer clears the row and the line together. A question standing in an agent's chat is answered there. */}
        {line.asks && !line.inChat ? (
          <ChatNoteSlot
            note={{ host: line.address.host, lane: line.address.lane, file: line.file, at: 0 }}
            seat={leadId}
            who={name}
            onShow={NO_SHOW}
            quiet
          />
        ) : (
          <p className={css.text}>{line.text}</p>
        )}
      </div>,
    ];
  });
  if (drawn.length === 0) return null;
  return <div className={css.stack} data-chat-lines="">{drawn}</div>;
}
