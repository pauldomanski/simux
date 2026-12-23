

import { useStore } from '../store/useStore';
import { projectHost } from './lanes';
import { laneNamer } from './laneNames';
import { AGY_PAUSED_WORDS, agyPausedNow } from './agyBridge';
import { pressCopyClosed } from './pressCopy';
import { paneScan } from './veil';
import { PASS_WORDS, passPane } from '../components/rail/PassBox';
import { sendTyped } from '../components/composer/typedSend';
import { terminalExit } from '../components/terminal/TerminalPane';
import type { QueuedPicture } from './queuedMessages';

/** What a send came to: the queued id of the one message, or the one plain sentence that says why nothing went. */
export type CrewSendOutcome = { sent: string } | { refused: string };



export interface CrewSendCarry {
  message: string;
  images?: readonly QueuedPicture[];
  files?: number;
  release?: () => void;
}

/** Send these words to this agent's lane. Refuses where his typing to that lane would (no such agent, a press copy's real
 *  lane, no attach, a stopped terminal) and otherwise hands the message to {@link sendTyped}. */
export function sendToAgent(agentId: string, words: string, carry?: CrewSendCarry): CrewSendOutcome {
  const s = useStore.getState();
  let found: { host: string; lane: string; name: string; claude: boolean; agyPaused: boolean } | null = null;
  for (const project of s.projects) {
    const agent = project.agents.find((a) => a.id === agentId);
    if (agent) {
      const host = projectHost(project);
      found = {
        host, lane: agent.workspace, claude: agent.runtime === 'Claude Code', agyPaused: agyPausedNow(agent.id, agent.runtime),
        name: laneNamer().name(agent.workspace, agent.name, host),
      };
      break;
    }
  }
  if (found === null || found.lane === '') return { refused: PASS_WORDS.noLane };
  if (pressCopyClosed(found.lane)) return { refused: PASS_WORDS.pressCopy };
  /* An Antigravity lane whose bridge is not answering takes nothing passed to it either (lib/agyBridge). */
  if (found.agyPaused) return { refused: AGY_PAUSED_WORDS };
  const pane = passPane(s.sessions, agentId);
  if (pane === null || !pane.ptyId) return { refused: PASS_WORDS.notAttached(found.name) };
  if (terminalExit(pane.ptyId) !== null) return { refused: PASS_WORDS.stopped(found.name) };
  const text = words.trim();
  const message = carry === undefined ? text : carry.message.trim();
  if (message === '') return { refused: '' };
  /* The message box of the pane the message went to, which is where a message he takes back is put. */
  const box = pane.id;
  const id = sendTyped({
    ptyId: pane.ptyId,
    pane,
    lane: found.lane,
    host: found.host,
    claudeLane: found.claude,
    message,
    words: text,
    ...(carry?.images !== undefined ? { images: carry.images } : {}),
    ...(carry?.files !== undefined ? { files: carry.files } : {}),
    ...(carry?.release !== undefined ? { release: carry.release } : {}),
    boxWasEmpty: paneScan(pane.ptyId)?.composer === 'empty',
    restore: (back) => useStore.getState().setComposerDraft(box, (cur) => (cur ? `${back}\n\n${cur}` : back)),
  });
  return { sent: id };
}
