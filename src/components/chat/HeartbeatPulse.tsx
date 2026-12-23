


import { useEffect, useSyncExternalStore } from 'react';
import { useTip } from '../../lib/tips';
import { flowActivity, flowAgents } from '../../lib/turnFlow';
import type { ChatContentBlock } from '../../types/chat';
import {
  selectTurnProjection,
  selectTurnRunning,
  useChatStore,
} from '../../store/useChatStore';
import {
  CHAT_WINDOW_DOM_EVENT,
  type ChatWindowEvent,
} from '../../services/chat/DetachedChatProtocol';
import {
  subscribeSupervision,
  supervisionRecordForProject,
  supervisionSentence,
} from '../../services/supervision/Supervisor';
import css from './ProjectChat.module.css';

/** The hover line for one live turn's blocks. */
export function heartbeatLine(blocks: readonly ChatContentBlock[]): string {
  const waiting = flowAgents(blocks).filter((agent) => !agent.done);
  if (waiting.length > 0) {
    const newest = waiting[waiting.length - 1];
    return `Waiting on a worker: ${newest.task}`;
  }
  return flowActivity(blocks);
}

export default function HeartbeatPulse({ projectId }: { projectId: string }): JSX.Element | null {
  const tip = useTip();
  const running = useChatStore((s) => selectTurnRunning(s, projectId));
  const turn = useChatStore(selectTurnProjection);
  const currentThread = useChatStore((s) => s.threadByProject[projectId]);
  const supervised = useSyncExternalStore(
    subscribeSupervision,
    () => supervisionRecordForProject(projectId),
    () => supervisionRecordForProject(projectId),
  );

  useEffect(() => {
    const onBridge = (event: Event): void => {
      const payload = (event as CustomEvent<ChatWindowEvent>).detail;
      if (payload.kind === 'running' || payload.kind === 'live' || payload.kind === 'settled') {
        useChatStore.getState().applyTurnBridge({ ...payload, receivedAt: Date.now() });
      }
    };
    window.addEventListener(CHAT_WINDOW_DOM_EVENT, onBridge);
    return () => window.removeEventListener(CHAT_WINDOW_DOM_EVENT, onBridge);
  }, []);

  const belongsHere = turn.kind !== 'idle'
    && (turn.projectId === projectId || (!turn.projectId && turn.threadId === currentThread));
  if (!running && !belongsHere && supervised === null) return null;

  const blocks = belongsHere && turn.kind === 'streaming' ? turn.blocks : [];
  const line = blocks.length > 0
    ? heartbeatLine(blocks)
    : supervised ? supervisionSentence(supervised) : heartbeatLine(blocks);

  return (
    <span
      className={css.heartbeat}
      data-heartbeat-pulse=""
      role="status"
      aria-label={line}
      data-tip={tip(line)}
    >
      <span className={css.heartbeatDot} aria-hidden="true" />
    </span>
  );
}
