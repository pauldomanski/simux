

import { useState } from 'react';
import type { ChatMachine } from '../../lib/laneChat';
import chat from './LaneChat.module.css';
import css from './MachineLine.module.css';

export function MachineLine({ machine }: { machine: ChatMachine }): JSX.Element {
  const [open, setOpen] = useState(false);
  if (machine.text === '') {
    return <p className={chat.runLine} data-lane-chat-machine={machine.kind}>{machine.line}</p>;
  }
  return (
    <div className={chat.runLine} data-lane-chat-machine={machine.kind} data-lane-chat-machine-state={open ? 'open' : 'folded'}>
      <button type="button" className={chat.runKey} aria-expanded={open} onClick={() => setOpen((was) => !was)}>
        <span className={open ? `${chat.runChev} ${chat.runChevOpen}` : chat.runChev} aria-hidden="true">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6.25 9.5 12 15.25l5.75-5.75" />
          </svg>
        </span>
        <span>{machine.line}</span>
      </button>
      {open && <p className={css.text} data-lane-chat-machine-text="">{machine.text}</p>}
    </div>
  );
}
