


import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { selectTurnProjection, useChatStore } from '../../store/useChatStore';
import type { ThreadWindow } from '../../lib/persistence/chatFiles';
import type { ChatContentBlock, ChatMessage } from '../../types/chat';
import {
  QUEUED_MESSAGE_RETRY_SENTENCE,
  queueDeliveryState,
} from '../../services/chat/ChatTurns';
import Message, { Blocks, QueuedMessage, type BlockActions } from './Message';
import { FlowFoot } from './TurnFlow';
import css from './ProjectChat.module.css';

/** How far above the tail the reader may stand and still count as at it: a
 *  nudge inside this band keeps the pin, and the next growth brings him back;
 *  a scroll up past it is deliberate and releases the pin. */
const PIN_THRESHOLD_PX = 48;

function gapBelow(box: HTMLElement): number {
  return box.scrollHeight - box.scrollTop - box.clientHeight;
}




interface Props {
  threadId: string;
  /** Whose tasks a task block in this thread names. */
  projectId: string;
  reading: ThreadWindow;
  /** The first open line: what this chat can see. Drawn only on an empty
   *  thread, and never a fake greeting. */
  emptyLine: string;
  actions: BlockActions;
  queued: ChatMessage[];
  /** Why this thread's queue is not moving, when something is holding it.
   *  Every waiting row wears it, because it is the thread's state and not one
   *  message's. */
  queueHold?: string | null;
  onRemoveQueued: (id: string) => void;
  /** Take one queued message back into the composer for editing. */
  onEditQueued: (id: string) => void;
  /** Ask the owner to read the same durable thread again. */
  onRetryRead: () => void;
  /** Live blocks mirrored from the other native webview. Local live state
   * wins when this webview owns the run. */
  externalLive?: ChatContentBlock[] | null;
  externalRunning?: boolean;
}

export default function MessageList({
  threadId, projectId, reading, emptyLine, actions,
  queued, queueHold = null, onRemoveQueued, onEditQueued, onRetryRead,
  externalLive = null, externalRunning = false,
}: Props): JSX.Element {
  const turn = useChatStore(selectTurnProjection);
  const messages: ChatMessage[] = reading.kind === 'ready' ? reading.messages : [];

  const boxRef = useRef<HTMLDivElement>(null);
  /* THE PIN, and its one authority. `pinnedRef` is the fact; `released` is
   * the same fact for the button. `lastTop` and `lastHeight` are what the
   * box read when the thread last touched or heard it, so a scroll event can
   * say whether the reader moved the box or the thread did. */
  const pinnedRef = useRef(true);
  const lastTopRef = useRef(0);
  const lastHeightRef = useRef(-1);
  const [released, setReleased] = useState(false);

  const pin = useCallback((box: HTMLDivElement): void => {
    box.scrollTop = box.scrollHeight;
    lastTopRef.current = box.scrollTop;
    lastHeightRef.current = box.clientHeight;
  }, []);

  /** Put the tail at the bottom if the pin is on; nothing otherwise. Every
   *  growth and every resize comes through here. */
  const follow = useCallback((): void => {
    const box = boxRef.current;
    if (box && pinnedRef.current) pin(box);
  }, [pin]);

  const arm = useCallback((): void => {
    pinnedRef.current = true;
    setReleased(false);
    follow();
  }, [follow]);

  const release = (): void => {
    pinnedRef.current = false;
    setReleased(true);
  };

  /* THE BOX AND EVERY ROW ARE WATCHED FOR SIZE. A row that grows outside a
   * commit of this list (a card settling, a fold, an image, a font), a box
   * that shrinks under a taller composer or a banner, and a hidden tab shown
   * again all arrive here, before the paint, and the pin follows. Growth
   * inside a commit is caught by the layout effect below, in the same frame.
   * Made on the first commit so the first rows are watched too; a surface
   * without the observer (the unit runner) keeps the commit paths. */
  const watchRef = useRef<ResizeObserver | null>(null);
  const watchedRef = useRef(new Set<Element>());
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box || typeof ResizeObserver !== 'function') return;
    if (watchRef.current === null) {
      watchRef.current = new ResizeObserver(() => follow());
      watchRef.current.observe(box);
    }
    const watch = watchRef.current;
    const rows = new Set<Element>(Array.from(box.children));
    for (const row of watchedRef.current) {
      if (rows.has(row)) continue;
      watch.unobserve(row);
      watchedRef.current.delete(row);
    }
    for (const row of rows) {
      if (watchedRef.current.has(row)) continue;
      watch.observe(row);
      watchedRef.current.add(row);
    }
  });
  useEffect(() => () => {
    watchRef.current?.disconnect();
    watchRef.current = null;
    watchedRef.current.clear();
  }, []);

  /* WHICH TURNS ARE FRESH. The donor animates a turn's arrival and leaves
   * history still, so the ids standing when a thread first draws are the
   * still ones and anything that appends later rises in on chatTurnIn. The
   * set is per thread and computed during render so the new thread's own
   * first draw is never mistaken for arrivals. */
  const seenRef = useRef<{ threadId: string; ids: Set<string> } | null>(null);
  if (seenRef.current === null || seenRef.current.threadId !== threadId) {
    seenRef.current = { threadId, ids: new Set(messages.map((m) => m.id)) };
  }
  const fresh = (id: string): boolean => !seenRef.current!.ids.has(id);

  /* A thread switch starts at the bottom, which is where the conversation
   * is, with the pin on. */
  useEffect(() => { arm(); }, [threadId, arm]);

  const projectedLive = turn.kind === 'streaming' && turn.threadId === threadId
    ? turn.blocks
    : null;
  const liveAnchor = turn.kind === 'streaming' && turn.threadId === threadId
    ? turn.anchorMessageId ?? null
    : null;
  const liveHere = projectedLive ?? externalLive;
  const runHere = (turn.kind !== 'idle' && turn.threadId === threadId) || externalRunning;
  const liveCount = liveHere ? liveHere.length : 0;

  /* WHEN THIS TURN WAS TAKEN, which is what the foot's clock counts from.
   *
   * The run slot stamps the moment the send was accepted, and that is the same
   * moment his message landed in the thread, so the clock reads from his Enter
   * rather than from whenever this component happened to render. A run
   * mirrored from the other window carries no stamp on this side, so it counts
   * from the moment this window first saw it, which is the only moment it
   * honestly has. */
  const runStampRef = useRef<{ key: string; at: number } | null>(null);
  const projectedRun = turn.kind !== 'idle' && turn.threadId === threadId ? turn : null;
  const projectedAt = projectedRun?.requestedAt
    ?? (projectedRun?.kind === 'streaming' ? projectedRun.at : 0);
  const runKey = projectedRun ? String(projectedAt) : `mirror:${threadId}`;
  if (!runHere) runStampRef.current = null;
  else if (runStampRef.current?.key !== runKey) {
    runStampRef.current = { key: runKey, at: projectedAt || Date.now() };
  }
  const since = runStampRef.current?.at ?? Date.now();

  /* EVERY COMMIT THAT CAN MOVE THE TAIL follows it in the same frame. A
   * released thread whose tail has come back within the band (a queued row
   * taken back, a fold closed) re-arms here, since no scroll event says so. */
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    if (pinnedRef.current) {
      pin(box);
      return;
    }
    if (gapBelow(box) <= PIN_THRESHOLD_PX) arm();
  }, [messages.length, liveCount, runHere, liveHere, queued.length, pin, arm]);

  const unreadable = reading.kind === 'ready'
    ? reading.skipped + (reading.partialTail ? 1 : 0)
    : 0;

  /* PacedText commits independently of provider events; each revealed frame
   * is a growth of the tail like any other. */
  const followStreamFrame = follow;

  const messageIds = new Set(messages.map((message) => message.id));
  const queuedById = new Map(queued.map((message) => [message.id, message]));
  const messageIndex = new Map(messages.map((message, index) => [message.id, index]));
  const visualAnchor = (anchor: string, before: number): string => {
    const start = messageIndex.get(anchor);
    if (start === undefined) return anchor;
    let latest = anchor;
    /* A continuation accepted by this live turn is chronologically part of
     * the same answer. Keep the turn anchored, but draw its answer after the
     * last mid-turn user message it incorporated. */
    for (let index = start + 1; index < before; index += 1) {
      const candidate = messages[index];
      if (candidate.role === 'user' && candidate.arrivedMidTurn) latest = candidate.id;
    }
    return latest;
  };
  const repliesByAnchor = new Map<string, ChatMessage[]>();
  for (const [index, message] of messages.entries()) {
    if (message.role !== 'assistant'
      || !message.replyToMessageId
      || !messageIds.has(message.replyToMessageId)) continue;
    const anchor = visualAnchor(message.replyToMessageId, index);
    const replies = repliesByAnchor.get(anchor) ?? [];
    replies.push(message);
    repliesByAnchor.set(anchor, replies);
  }
  const visualLiveAnchor = liveAnchor === null ? null : visualAnchor(liveAnchor, messages.length);
  const liveIsAnchored = visualLiveAnchor !== null && messageIds.has(visualLiveAnchor);
  const deliveryRow = (
    message: ChatMessage,
    delivery: NonNullable<ReturnType<typeof queueDeliveryState>>,
    isFresh: boolean,
  ): JSX.Element => (
    <>
      <Message message={message} actions={actions} fresh={isFresh} />
      <div className={css.sysLine} data-message-delivery={delivery}>
        {delivery === 'sent'
          ? 'Sent'
          : delivery === 'failed'
            ? QUEUED_MESSAGE_RETRY_SENTENCE
            : 'Queued'}
      </div>
    </>
  );
  const queueRow = (message: ChatMessage, isFresh: boolean): JSX.Element => {
    const delivery = queueDeliveryState(message);
    if (delivery !== null) return deliveryRow(message, delivery, isFresh);
    return (
      <QueuedMessage
        message={message}
        actions={actions}
        hold={queueHold}
        onRemove={() => onRemoveQueued(message.id)}
        onEdit={() => onEditQueued(message.id)}
      />
    );
  };
  const liveRow = (
    <div
      className={`${css.turnAssistant} ${css.freshTurn}`}
      data-msg-role="assistant"
      data-msg-live=""
      {...(liveAnchor ? { 'data-turn-anchor': liveAnchor } : {})}
    >
      {liveHere && liveHere.length > 0 && (
        <Blocks
          owner={`live:${threadId}`}
          projectId={projectId}
          blocks={liveHere}
          streaming
          actions={actions}
          onStreamFrame={followStreamFrame}
        />
      )}
      <FlowFoot blocks={liveHere ?? []} since={since} />
    </div>
  );

  return (
    <div className={css.threadShell}>
      <div
        ref={boxRef}
        className={css.thread}
        data-chat-thread=""
        role="log"
        aria-label="Chat thread"
        onScroll={() => {
          /* WHO MOVED THE BOX. The thread's own scrolls arrive here too, one
           * frame late, and the browser's clamp after a resize arrives here as
           * well. Only an offset smaller than the one last seen, in a box the
           * same height, is the reader's hand. Anything else that leaves the
           * tail out of view is the thread's to put back. */
          const box = boxRef.current;
          if (!box) return;
          const gap = gapBelow(box);
          const resized = box.clientHeight !== lastHeightRef.current;
          const movedUp = !resized && box.scrollTop < lastTopRef.current - 1;
          lastTopRef.current = box.scrollTop;
          lastHeightRef.current = box.clientHeight;
          if (gap <= PIN_THRESHOLD_PX) {
            if (!pinnedRef.current) arm();
            return;
          }
          if (movedUp) {
            if (pinnedRef.current) release();
            return;
          }
          follow();
        }}
      >
        {reading.kind === 'refused' && (
          <div className={css.errorBlock} data-chat-read-refused="">
            <div className={css.errorWords}>This thread could not be read.</div>
            <div className={css.errorRow}>
              <button
                type="button"
                className={css.errorButton}
                data-chat-read-retry=""
                onClick={onRetryRead}
              >
                RETRY
              </button>
            </div>
          </div>
        )}
        {reading.kind === 'ready' && unreadable > 0 && (
          <div className={css.sysLine} data-chat-unreadable="">
            {`${unreadable} ${unreadable === 1 ? 'line' : 'lines'} of this thread could not be read and ${unreadable === 1 ? 'was' : 'were'} skipped`}
          </div>
        )}
        {reading.kind === 'ready' && messages.length === 0 && !runHere && queued.length === 0 && (
          <div className={css.emptyLine} data-chat-empty="">{emptyLine}</div>
        )}
        {reading.kind === 'ready' && messages.map((m) => {
          const isAnchoredReply = m.role === 'assistant'
            && m.replyToMessageId !== undefined
            && messageIds.has(m.replyToMessageId);
          if (isAnchoredReply) return null;
          const projectedQueue = queuedById.get(m.id);
          return (
            <Fragment key={m.id}>
              {projectedQueue
                ? queueRow(projectedQueue, fresh(m.id))
                : m.role === 'user' && m.arrivedMidTurn
                  ? deliveryRow(m, 'sent', fresh(m.id))
                : <Message message={m} actions={actions} fresh={fresh(m.id)} />}
              {(repliesByAnchor.get(m.id) ?? []).map((reply) => (
                <Message
                  key={reply.id}
                  message={reply}
                  actions={actions}
                  fresh={fresh(reply.id)}
                />
              ))}
              {runHere && visualLiveAnchor === m.id ? liveRow : null}
            </Fragment>
          );
        })}
        {reading.kind === 'ready' && runHere && !liveIsAnchored && liveRow}
        {reading.kind === 'ready' && queued
          .filter((message) => !messageIds.has(message.id))
          .map((message) => (
            <Fragment key={message.id}>{queueRow(message, true)}</Fragment>
          ))}
      </div>
      {released && (
        <button
          type="button"
          className={css.jumpLatest}
          data-chat-jump-latest=""
          onClick={arm}
        >
          Jump to latest
        </button>
      )}
    </div>
  );
}
