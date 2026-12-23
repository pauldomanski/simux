


import { useStore } from '../../store/useStore';
import { useTip } from '../../lib/tips';
import { backToLane, TERMINAL_KEY_WORDS } from '../../lib/chatView';
import { runtimeHasChat } from '../../lib/chatRuntime';
import { BackMark, ICON_DOOR } from './DocMenu';

/** What the way back says where the lane's own place is its terminal: in Code, and on a lane that has no chat. Where
 *  it is the chat, the arrow says the header key's own words (`TERMINAL_KEY_WORDS.back`). */
export const BACK_TO_TERMINAL = 'Back to the terminal';

export function LaneDoor(): JSX.Element {
  const tip = useTip();
  const words = useStore((s) => (s.simpleMode === true
    && s.projects.some((p) => p.agents.some((a) => a.id === s.agent && runtimeHasChat(a.runtime)))
    ? TERMINAL_KEY_WORDS.back
    : BACK_TO_TERMINAL));
  return (
    <button
      type="button"
      className={ICON_DOOR}
      data-doc-lane-back=""
      aria-label={words}
      data-tip={tip(words)}
      onClick={(e) => {
        e.stopPropagation();
        const state = useStore.getState();
        backToLane(state.agent, state);
      }}
    >
      <BackMark />
    </button>
  );
}
