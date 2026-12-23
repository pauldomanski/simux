


import { chatWorkspaceFor, projectLane } from '../../lib/lanes';
import { cancelSeatTurn, ownsSeatRun } from '../../lib/seatTurn';
import {
  appendMessage,
  acquireRun,
  endRun,
  listThreads,
  loadWindow,
  mintMessageId,
  refreshThreads,
  runAcceptsEvents,
  runInFlight,
  settleThreadIndex,
  type RunHandle,
} from './ChatService';
import { acquireTurn, runTurn, stopTurn, type TurnOutcome } from './stream';
import { messageDeliveries } from './AttachmentDelivery';
import { assembleForSend } from '../context/ContextAssembler';
import { handoverMessage, planHandover } from './ThreadHandover';
import {
  followSessionTranscript,
  clearSessionLoopControl,
  loopStopPrompt,
  noteSessionLoopControl,
  resetSessionTranscriptForTest,
  sessionLoopControl,
  sessionLoopProof,
} from './SessionTranscript';
import { CREATE_TASK_TOOL, handleCreateTask } from '../tasks/createTaskTool';
import type { TaskTurnAuthority } from '../tasks/autoDispatch';
import { onTaskWake, type TaskWake } from '../tasks/loopSignal';
import {
  drainTaskSettlements,
  completeTaskSettlementWake,
  reconcileTaskSettlementEvents,
  TASK_SETTLEMENT_CLAIM_LEASE_MS,
  type TaskSettlementContinuation,
} from '../tasks/TaskSettlement';
import { LIVE_CHAIN_HANDOFF, seatAdapter, seatPrompt } from '../providers/SeatAdapter';
import {
  nativeDetachedProject,
  onDetachedChatCommand,
  onDetachedChatGone,
  onDetachedChatViewFact,
  publishDetachedChatCommand,
  publishDetachedChatViewFact,
  type ChatWindowEvent,
} from './DetachedChatProtocol';
import { selectTurnProjection, useChatStore } from '../../store/useChatStore';
import { useSurfaceStore } from '../../store/useSurfaceStore';
import { useStore } from '../../store/useStore';
import type { ProviderAdapter } from '../providers/ProviderAdapter';
import type {
  ChatLoopProof, ChatLoopView, ChatMessage, ChatReference, ChatThread,
} from '../../types/chat';
import type { Project } from '../../types/estate';
import { cadenceFor, onBackgroundEnd } from '../../lib/backgroundCadence';
import type { TaskSettlement } from '../../types/tasks';
import {
  UNSUPPORTED_BINDING_SENTENCE, type ProviderBinding, type ProviderEvent,
} from '../../types/providers';

/**
 * The one adapter the chat's path carries. Persistence and constructors map
 * every supported legacy binding to seat before this decision.
 */
export function adapterFor(binding: ProviderBinding): ProviderAdapter | null {
  return binding.kind === 'seat' ? seatAdapter : null;
}

/** What DMUX says when the engine has held an earlier turn through every
 *  attempt this runner is willing to make. It is DMUX's own sentence, never
 *  the engine's, and it says the one thing he needs: nothing was lost. */
export const ENGINE_HELD_SENTENCE = 'SIMUX is still holding an earlier chat turn, so this one did not run. Nothing you wrote was lost. Press RETRY, or restart SIMUX if it keeps saying this.';



export const LET_GO_SENTENCE = 'The last turn ended without an answer, so SIMUX let it go. Sending again.';



export const UNNAMED_THREAD_SENTENCE = 'Not sent: SIMUX cannot find this conversation yet. Your words are still here. Open the conversation again, or copy them out.';

/** The closed app sentence for a continuation that stayed on the queue. */
export const QUEUED_MESSAGE_RETRY_SENTENCE = 'This message is still queued. SIMUX will send it after the current turn.';

/** The closed app sentence for a continuation whose retry could not start. */
export const QUEUED_MESSAGE_FAILED_SENTENCE = 'This continuation could not be sent. Your message remains in this thread. Press RETRY to try again.';

/** How many times one turn is offered to a busy engine before the thread is
 *  told. Three, spaced: a slot freed by the run ahead is taken on the first
 *  retry, and a slot that has genuinely leaked is not retried forever, which
 *  would leave him watching nothing happen with no sentence anywhere. */
const BUSY_TRIES = 3;
const BUSY_WAIT_MS = 600;

/** How many times, and how far apart, the pump asks the disk about a queued
 *  thread it cannot name. `createThread` puts a thread on disk before the window
 *  that made it can announce it, so these asks are the net under a slow write
 *  rather than the ordinary path: five of them, spaced, then the sentence. It is
 *  bounded because a conversation that is genuinely gone should be SAID once,
 *  never polled forever, and saying it costs nothing that cannot be taken back:
 *  the words stay on the queue, and a later announcement of the thread, or
 *  another send on it, starts the asking again. */
const NAME_TRIES = 5;
const NAME_WAIT_MS = 300;
const LOOP_STOP_CONFIRM_MS = 3_000;
const LOOP_STOP_QUEUED_MS = 5 * 60_000;
const LOOP_STOP_POLL_MS = 150;
export const LOOP_STOP_FAULT = 'The seat did not confirm that this loop stopped.';

interface LoopStopRequest {
  nonce: string;
  session: string;
  phase: 'pending' | 'running' | 'waiting';
  deadline: number;
  timer: ReturnType<typeof setTimeout> | null;
}

type ActiveDelivery = {
  generation: number;
  batch: ChatMessage[];
  tries: number;
};

type OwedDelivery = {
  batch: ChatMessage[];
  tries: number;
  failed?: true;
  steered?: ChatMessage[];
};

export type ThreadBacklog =
  | { kind: 'empty' }
  | { kind: 'queued'; messages: ChatMessage[] }
  | {
      kind: 'persisting';
      batch: ChatMessage[];
      messages: ChatMessage[];
      priorOwed: OwedDelivery | null;
      priorSteered?: ChatMessage[];
    }
  | {
      kind: 'owed';
      batch: ChatMessage[];
      tries: number;
      messages: ChatMessage[];
      failed?: true;
      steered?: ChatMessage[];
    }
  | {
      kind: 'steered';
      batch: ChatMessage[];
      messages: ChatMessage[];
    };

export interface ThreadDeliveryState {
  active: ActiveDelivery | null;
  backlog: ThreadBacklog;
}

export type ThreadDeliveryEvent =
  | { kind: 'enqueue'; message: ChatMessage }
  | { kind: 'drop'; messageId: string }
  | { kind: 'beginPush' }
  | { kind: 'pushPersisted'; failed?: true }
  | { kind: 'pushSteered' }
  | { kind: 'pushFailed'; delivered: string[] }
  | { kind: 'releaseOwed' }
  | {
      kind: 'start';
      generation: number;
      batch: ChatMessage[];
      tries: number;
      messages: ChatMessage[];
    }
  | { kind: 'busy'; generation: number }
  | { kind: 'settled'; generation: number };

interface ThreadRunnerRecord {
  projectId: string | null;
  project: Project | null;
  thread: ChatThread | null;
  delivery: ThreadDeliveryState;
  nameAttempts: number;
  naming: boolean;
  adopting: boolean;
  adoptTimer: ReturnType<typeof setTimeout> | null;
  sessionTimer: ReturnType<typeof setTimeout> | null;
  sessionFlight: Promise<number> | null;
  loopProof: ChatLoopProof | null;
  loopView: ChatLoopView | null;
  loopVersion: number;
  loopStop: LoopStopRequest | null;
  loopStopLoading: boolean;
}

/** One runtime record owns every fact the runner keeps for one thread. */
const threadRunners = new Map<string, ThreadRunnerRecord>();
function runnerRecord(threadId: string): ThreadRunnerRecord {
  const held = threadRunners.get(threadId);
  if (held) return held;
  const made: ThreadRunnerRecord = {
    projectId: null,
    project: null,
    thread: null,
    delivery: { active: null, backlog: { kind: 'empty' } },
    nameAttempts: 0,
    naming: false,
    adopting: false,
    adoptTimer: null,
    sessionTimer: null,
    sessionFlight: null,
    loopProof: null,
    loopView: null,
    loopVersion: 0,
    loopStop: null,
    loopStopLoading: false,
  };
  threadRunners.set(threadId, made);
  return made;
}

function activeDelivery(state: ThreadDeliveryState): ActiveDelivery | null {
  return state.active;
}

function queuedMessages(state: ThreadDeliveryState): ChatMessage[] {
  const { backlog } = state;
  if (backlog.kind === 'empty') return [];
  if (backlog.kind === 'persisting') return [...backlog.batch, ...backlog.messages];
  return backlog.messages;
}

export type QueueDeliveryState = 'queued' | 'sent' | 'failed';

type ProjectedQueueMessage = ChatMessage & {
  dmuxQueueDelivery?: QueueDeliveryState;
};

export function queueDeliveryState(message: ChatMessage): QueueDeliveryState | null {
  return (message as ProjectedQueueMessage).dmuxQueueDelivery ?? null;
}

function markedQueueMessage(
  message: ChatMessage,
  state: QueueDeliveryState,
): ProjectedQueueMessage {
  return { ...message, dmuxQueueDelivery: state };
}

/** Every queued turn that still needs an in-flight state on the thread. */
function visibleQueuedMessages(state: ThreadDeliveryState): ChatMessage[] {
  const { backlog } = state;
  if (backlog.kind === 'empty') return [];
  if (backlog.kind === 'persisting') {
    return [
      ...(backlog.priorOwed?.steered ?? [])
        .map((message) => markedQueueMessage(message, 'sent')),
      ...(backlog.priorSteered ?? [])
        .map((message) => markedQueueMessage(message, 'sent')),
      ...(backlog.priorOwed?.batch ?? []).map((message) => markedQueueMessage(
        message,
        backlog.priorOwed?.failed ? 'failed' : 'queued',
      )),
      ...backlog.batch,
      ...backlog.messages,
    ];
  }
  if (backlog.kind === 'owed') {
    return [
      ...(backlog.steered ?? []).map((message) => markedQueueMessage(message, 'sent')),
      ...backlog.batch.map((message) => markedQueueMessage(
        message,
        backlog.failed ? 'failed' : 'queued',
      )),
      ...backlog.messages,
    ];
  }
  if (backlog.kind === 'steered') {
    return [
      ...backlog.batch.map((message) => markedQueueMessage(message, 'sent')),
      ...backlog.messages,
    ];
  }
  return backlog.messages;
}

function sameVisibleQueue(before: ChatMessage[], after: ChatMessage[]): boolean {
  return before.length === after.length && before.every((message, index) => (
    message.id === after[index]?.id
    && queueDeliveryState(message) === queueDeliveryState(after[index])
  ));
}

function queuedBacklog(messages: ChatMessage[]): ThreadBacklog {
  return messages.length === 0 ? { kind: 'empty' } : { kind: 'queued', messages };
}

/** The only reducer allowed to move either delivery axis. */
export function reduceThreadDelivery(
  state: ThreadDeliveryState,
  event: ThreadDeliveryEvent,
): ThreadDeliveryState {
  if (event.kind === 'enqueue') {
    const { backlog } = state;
    if (backlog.kind === 'empty') {
      return { ...state, backlog: { kind: 'queued', messages: [event.message] } };
    }
    return {
      ...state,
      backlog: { ...backlog, messages: [...backlog.messages, event.message] },
    };
  }
  if (event.kind === 'drop') {
    const { backlog } = state;
    if (backlog.kind === 'empty') return state;
    const messages = backlog.messages.filter((message) => message.id !== event.messageId);
    if (messages.length === backlog.messages.length) return state;
    if (backlog.kind === 'queued') return { ...state, backlog: queuedBacklog(messages) };
    return { ...state, backlog: { ...backlog, messages } };
  }
  if (event.kind === 'beginPush') {
    const { backlog } = state;
    if (backlog.kind === 'empty'
      || backlog.kind === 'persisting') return state;
    if (backlog.messages.length === 0) return state;
    return {
      ...state,
      backlog: {
        kind: 'persisting',
        batch: backlog.messages,
        messages: [],
        priorOwed: backlog.kind === 'owed'
          ? {
              batch: backlog.batch,
              tries: backlog.tries,
              ...(backlog.failed ? { failed: true as const } : {}),
              ...(backlog.steered?.length ? { steered: backlog.steered } : {}),
            }
          : null,
        ...(backlog.kind === 'steered' && backlog.batch.length > 0
          ? { priorSteered: backlog.batch }
          : {}),
      },
    };
  }
  if (event.kind === 'pushPersisted') {
    const { backlog } = state;
    if (backlog.kind !== 'persisting') return state;
    const steered = [
      ...(backlog.priorOwed?.steered ?? []),
      ...(backlog.priorSteered ?? []),
    ];
    return {
      ...state,
      backlog: {
        kind: 'owed',
        batch: [...(backlog.priorOwed?.batch ?? []), ...backlog.batch],
        tries: backlog.priorOwed?.tries ?? 0,
        messages: backlog.messages,
        ...(event.failed || backlog.priorOwed?.failed ? { failed: true as const } : {}),
        ...(steered.length > 0 ? { steered } : {}),
      },
    };
  }
  if (event.kind === 'pushSteered') {
    const { backlog } = state;
    if (backlog.kind !== 'persisting') return state;
    if (state.active === null) {
      if (backlog.priorOwed) {
        return {
          active: null,
          backlog: {
            kind: 'owed',
            batch: backlog.priorOwed.batch,
            tries: backlog.priorOwed.tries,
            messages: backlog.messages,
            ...(backlog.priorOwed.failed ? { failed: true as const } : {}),
          },
        };
      }
      return { active: null, backlog: queuedBacklog(backlog.messages) };
    }
    const steered = [
      ...(backlog.priorOwed?.steered ?? []),
      ...(backlog.priorSteered ?? []),
      ...backlog.batch,
    ];
    if (backlog.priorOwed) {
      return {
        ...state,
        backlog: {
          kind: 'owed',
          batch: backlog.priorOwed.batch,
          tries: backlog.priorOwed.tries,
          messages: backlog.messages,
          ...(backlog.priorOwed.failed ? { failed: true as const } : {}),
          steered,
        },
      };
    }
    return {
      ...state,
      backlog: {
        kind: 'steered',
        batch: steered,
        messages: backlog.messages,
      },
    };
  }
  if (event.kind === 'pushFailed') {
    const { backlog } = state;
    if (backlog.kind !== 'persisting') return state;
    const delivered = new Set(event.delivered);
    const messages = [
      ...backlog.batch.filter((message) => !delivered.has(message.id)),
      ...backlog.messages,
    ];
    if (backlog.priorOwed) {
      return {
        ...state,
        backlog: {
          kind: 'owed',
          batch: backlog.priorOwed.batch,
          tries: backlog.priorOwed.tries,
          messages,
          ...(backlog.priorOwed.failed ? { failed: true as const } : {}),
          ...(backlog.priorOwed.steered?.length
            ? { steered: backlog.priorOwed.steered }
            : {}),
        },
      };
    }
    if (backlog.priorSteered?.length) {
      return {
        ...state,
        backlog: { kind: 'steered', batch: backlog.priorSteered, messages },
      };
    }
    return { ...state, backlog: queuedBacklog(messages) };
  }
  if (event.kind === 'releaseOwed') {
    const { backlog } = state;
    if (backlog.kind !== 'owed' || state.active !== null) return state;
    return { ...state, backlog: queuedBacklog(backlog.messages) };
  }
  if (event.kind === 'start') {
    if (state.active?.generation === event.generation) return state;
    if (state.active !== null) return state;
    if (state.backlog.kind === 'persisting') return state;
    return {
      active: {
        generation: event.generation,
        batch: event.batch,
        tries: event.tries,
      },
      backlog: queuedBacklog(event.messages),
    };
  }
  const active = state.active;
  if (active?.generation !== event.generation) return state;
  if (event.kind === 'busy') {
    const { backlog } = state;
    if (backlog.kind === 'persisting') {
      const steered = [
        ...(backlog.priorOwed?.steered ?? []),
        ...(backlog.priorSteered ?? []),
      ];
      return {
        active: null,
        backlog: {
          ...backlog,
          priorOwed: {
            batch: [...active.batch, ...(backlog.priorOwed?.batch ?? [])],
            tries: active.tries,
            ...(backlog.priorOwed?.failed ? { failed: true as const } : {}),
            ...(steered.length > 0 ? { steered } : {}),
          },
        },
      };
    }
    if (backlog.kind === 'owed') {
      return {
        active: null,
        backlog: {
          kind: 'owed',
          batch: [...active.batch, ...backlog.batch],
          tries: active.tries,
          messages: backlog.messages,
          ...(backlog.failed ? { failed: true as const } : {}),
          ...(backlog.steered?.length ? { steered: backlog.steered } : {}),
        },
      };
    }
    if (backlog.kind === 'steered') {
      return {
        active: null,
        backlog: {
          kind: 'owed',
          batch: active.batch,
          tries: active.tries,
          messages: backlog.messages,
          steered: backlog.batch,
        },
      };
    }
    return {
      active: null,
      backlog: {
        kind: 'owed',
        batch: active.batch,
        tries: active.tries,
        messages: backlog.kind === 'queued' ? backlog.messages : [],
      },
    };
  }
  if (state.backlog.kind === 'steered') {
    return { active: null, backlog: queuedBacklog(state.backlog.messages) };
  }
  if (state.backlog.kind === 'owed' && state.backlog.steered?.length) {
    const { steered: _steered, ...owed } = state.backlog;
    return { active: null, backlog: owed };
  }
  if (state.backlog.kind === 'persisting' && state.backlog.priorSteered?.length) {
    const { priorSteered: _priorSteered, ...persisting } = state.backlog;
    return { active: null, backlog: persisting };
  }
  return { ...state, active: null };
}

/**
 * IS THIS WEBVIEW THE DETACHED CHILD?
 *
 * The one question that decides which half of this module a webview uses. A
 * child publishes acts and draws mirrors; the main window runs turns and holds
 * the queue. It is the URL's own answer, read once when the window booted, so
 * it cannot change under a turn.
 */
function isChildWindow(): boolean {
  return nativeDetachedProject() !== null;
}

/**
 * THE RUNNER WROTE TO A THREAD FILE, and every window is told.
 *
 * A settled answer, his own turn as it goes in, one of DMUX's sentences: all of
 * them are the same fact, that the file moved. Locally it moves `chatTick` and
 * every mounted surface reads again. Over the bridge it does the same in the
 * other window, which is how a detached chat that no longer writes anything
 * still shows his message the moment it lands.
 */
function noteThreadWritten(projectId: string, threadId: string): void {
  useChatStore.getState().noteChatSettled();
  void publishDetachedChatViewFact({ kind: 'wrote', projectId, threadId });
}

/**
 * THE QUEUE CHANGED, so the window drawing a copy of it is told.
 *
 * Only the main window publishes, because only the main window has a queue: the
 * child's rows are a mirror and mirroring a mirror would be a second authority
 * over one list. The whole thread's queue goes each time rather than a delta,
 * so a child that missed an event is right again on the next one.
 */
function noteQueueChanged(projectId: string, threadId: string): void {
  if (isChildWindow()) return;
  const state = useChatStore.getState();
  void publishDetachedChatViewFact({
    kind: 'queue',
    projectId,
    threadId,
    messages: state.queuedByThread[threadId] ?? [],
    /* THE ROWS AND THE REASON THEY ARE STANDING STILL TRAVEL TOGETHER. A child
     * given the rows without the hold would draw a plain "Queued" over a
     * message that is not going anywhere, which is the exact silence this
     * round closed. */
    held: state.queueHoldByThread[threadId] ?? null,
  });
}

/**
 * WHY THIS THREAD'S QUEUE IS STANDING STILL, written and said.
 *
 * The queue's own event carries it, so raising or lifting a hold republishes
 * the thread's rows. Only the window that owns the queue may write one.
 */
function holdQueue(projectId: string, threadId: string, detail: string | null): void {
  if (isChildWindow()) return;
  useChatStore.getState().noteQueueHold(threadId, detail);
  noteQueueChanged(projectId, threadId);
}



function sayChatFault(projectId: string, threadId: string, detail: string | null): void {
  useChatStore.getState().noteChatFault(threadId, detail);
  void publishDetachedChatViewFact({ kind: 'fault', projectId, threadId, detail });
}

type LoopViewDraft =
  | { kind: 'armed'; nextTick: number }
  | { kind: 'stopping'; nextTick: number }
  | { kind: 'stopped' }
  | { kind: 'inactive' }
  | { kind: 'fault'; nextTick: number | null; detail: string };

function sayLoopState(projectId: string, threadId: string, draft: LoopViewDraft): ChatLoopView {
  const record = runnerRecord(threadId);
  const state = { ...draft, version: record.loopVersion + 1 } as ChatLoopView;
  record.loopVersion = state.version;
  record.loopView = state;
  void publishDetachedChatViewFact({ kind: 'loop', projectId, threadId, state });
  return state;
}

function loopViewForProof(proof: ChatLoopProof, now = Date.now()): LoopViewDraft {
  if (proof.kind === 'armed' && proof.scheduledFor > now) {
    return { kind: 'armed', nextTick: proof.scheduledFor };
  }
  if (proof.kind === 'stopped') return { kind: 'stopped' };
  return { kind: 'inactive' };
}

export function loopStopBarrierActive(stopPending: boolean, proofLoading: boolean): boolean {
  return stopPending || proofLoading;
}

function loopStopBlocks(threadId: string): boolean {
  const record = runnerRecord(threadId);
  return loopStopBarrierActive(record.loopStop !== null, record.loopStopLoading);
}

function clearLoopStop(project: Project, thread: ChatThread): void {
  const record = runnerRecord(thread.id);
  const request = record.loopStop;
  if (request === null) return;
  if (request.timer !== null) clearTimeout(request.timer);
  clearSessionLoopControl(thread.id, request.nonce);
  record.loopStop = null;
  armPump();
  armTaskSettlementDrain(project.id, 0);
}

function failLoopStop(project: Project, thread: ChatThread): void {
  const record = runnerRecord(thread.id);
  const nextTick = record.loopProof?.kind === 'armed'
    && record.loopProof.scheduledFor > Date.now()
    ? record.loopProof.scheduledFor
    : null;
  clearLoopStop(project, thread);
  sayLoopState(project.id, thread.id, {
    kind: 'fault', nextTick, detail: LOOP_STOP_FAULT,
  });
}

function armLoopStopPoll(project: Project, thread: ChatThread): void {
  const request = runnerRecord(thread.id).loopStop;
  if (request === null || request.phase !== 'waiting' || request.timer !== null) return;
  const timer = setTimeout(() => {
    const current = runnerRecord(thread.id).loopStop;
    if (current === null || current !== request) return;
    current.timer = null;
    void followKnownSession(project, thread).finally(() => {
      const after = runnerRecord(thread.id).loopStop;
      if (after === null || after !== request) return;
      if (Date.now() >= after.deadline || sessionLoopControl(thread.id) === 'removed') {
        failLoopStop(project, thread);
      } else {
        armLoopStopPoll(project, thread);
      }
    });
  }, LOOP_STOP_POLL_MS);
  (timer as typeof timer & { unref?: () => void }).unref?.();
  request.timer = timer;
}

function adoptLoopProof(project: Project, thread: ChatThread, proof: ChatLoopProof | null): void {
  if (proof === null) return;
  const record = runnerRecord(thread.id);
  const changed = record.loopProof === null
    || record.loopProof.session !== proof.session
    || record.loopProof.offset !== proof.offset
    || record.loopProof.kind !== proof.kind;
  record.loopProof = proof;
  const request = record.loopStop;
  if (request !== null
    && proof.kind === 'stopped'
    && proof.session === request.session
    && sessionLoopControl(thread.id) === 'stopped') {
    clearLoopStop(project, thread);
    sayLoopState(project.id, thread.id, { kind: 'stopped' });
    return;
  }
  if (request === null && changed) {
    sayLoopState(project.id, thread.id, loopViewForProof(proof));
  }
}

function refuseUnsupportedBinding(project: Project, thread: ChatThread): false {
  sayChatFault(project.id, thread.id, UNSUPPORTED_BINDING_SENTENCE);
  return false;
}

/** Publish one durable assistant turn. An artifact delivery is the existing
 * settled fact with its persisted artifact records attached, never a second
 * interpretation of the turn's blocks. */
async function publishSettledAnswer(message: ChatMessage, recovered = false): Promise<void> {
  const at = Date.now();
  const artifacts = message.artifacts ?? [];
  await publishDetachedChatViewFact({
    kind: 'settled',
    projectId: message.projectId,
    threadId: message.threadId,
    messageId: message.id,
    ...(artifacts.length > 0 ? { artifacts } : {}),
    ...(recovered ? { recovered: true } : {}),
    at,
    sentAt: at,
  });
}

/**
 * THE RUNNING FACT, WRITTEN AND SAID, at the run's two edges and nowhere else.
 *
 * IT LIVES HERE AND NOT IN A SURFACE. The fact used to be derived by
 * `ProjectChat` from its own view of the run slot, which made a mounted chat
 * surface the thing that spoke for a turn: leaving the project or unmounting
 * the surface wrote the end of a run that had not ended. A turn does not belong
 * to a surface any more, so neither does its fact, and the runner that starts
 * and finishes the turn is the one thing that always knows.
 *
 * THE PUBLICATION IS THE SAME WRITE. A second webview has a second copy of the
 * store and the rail's chat indicator draws in both, so the fact crosses the
 * chat window bridge the moment it is written. Only the webview running the
 * turn publishes, so a receiver echoing it back is not a case that exists.
 */
function sayTurnRunning(
  projectId: string,
  running: boolean,
  threadId: string,
  generation: number,
): void {
  /* The thread and generation ride both edges. A delayed terminal edge can
   * then settle only the turn it ended, never the successor now on screen. */
  const at = Date.now();
  void publishDetachedChatViewFact({
    kind: 'running', projectId, running, threadId, generation, at, sentAt: at,
  });
}

function recordProjectId(record: ThreadRunnerRecord): string | null {
  if (record.projectId !== null) return record.projectId;
  const messages = queuedMessages(record.delivery);
  return messages[0]?.projectId ?? null;
}

function transitionDelivery(
  threadId: string,
  event: ThreadDeliveryEvent,
  options: { publishRunning?: boolean } = {},
): ThreadDeliveryState {
  const record = runnerRecord(threadId);
  if (record.projectId === null && event.kind === 'enqueue') {
    record.projectId = event.message.projectId;
  }
  const before = record.delivery;
  const after = reduceThreadDelivery(before, event);
  if (after === before) return before;
  const beforeActive = activeDelivery(before);
  const afterActive = activeDelivery(after);
  const beforeRunning = beforeActive !== null;
  const afterRunning = afterActive !== null;
  const beforeQueue = visibleQueuedMessages(before);
  const afterQueue = visibleQueuedMessages(after);
  record.delivery = after;
  useChatStore.getState().projectQueued(threadId, afterQueue);
  const projectId = recordProjectId(record);
  if (projectId !== null && !sameVisibleQueue(beforeQueue, afterQueue)) {
    noteQueueChanged(projectId, threadId);
  }
  if (projectId !== null && beforeRunning !== afterRunning) {
    if (options.publishRunning !== false) {
      const generation = (afterActive ?? beforeActive)?.generation;
      if (generation !== undefined) sayTurnRunning(projectId, afterRunning, threadId, generation);
    }
  }
  return after;
}

function startDelivery(
  threadId: string,
  generation: number,
  batch: ChatMessage[],
  tries: number,
  messages: ChatMessage[],
): number {
  transitionDelivery(threadId, { kind: 'start', generation, batch, tries, messages });
  return generation;
}

/** Every production acquisition carries its bridge identity. RunToken keeps
 * the field optional only for older reducer tests that mint token stubs. */
function acquiredGeneration(run: RunHandle): number {
  const generation = run.token.generation;
  if (generation === undefined) throw new Error('the acquired chat turn has no generation');
  return generation;
}

/** Whether a run is in flight anywhere in this webview. */
function engineIsBusy(): boolean {
  if (runInFlight()) return true;
  if (selectTurnProjection(useChatStore.getState()).kind !== 'idle') return true;
  return [...threadRunners.values()].some(({ delivery }) => (
    delivery.backlog.kind === 'owed'
    || delivery.backlog.kind === 'persisting'
    || (delivery.backlog.kind === 'steered' && delivery.backlog.messages.length > 0)
  ));
}

/** The human's turn as the file will carry it. */
export function newChatMessage(
  projectId: string,
  threadId: string,
  text: string,
  references: ChatReference[],
): ChatMessage {
  return {
    id: mintMessageId(),
    threadId,
    projectId,
    role: 'user',
    content: [{ kind: 'text', text }],
    ...(references.length > 0 ? { references } : {}),
    createdAt: new Date().toISOString(),
  };
}

/** One sentence into the thread, from DMUX itself, when a turn ended with no
 *  answer in it. The thread is where the conversation is, so the reason the
 *  answer is missing belongs there and not only at the composer. */
async function sayInThread(projectId: string, threadId: string, detail: string): Promise<void> {
  try {
    await appendMessage({
      id: mintMessageId(),
      threadId,
      projectId,
      role: 'assistant',
      content: [{ kind: 'error', detail, provider: 'seat', retryable: true }],
      createdAt: new Date().toISOString(),
    });
    noteThreadWritten(projectId, threadId);
  } catch {
    /* The thread file is the thing that could not be written, so the
     * composer's own fault band is the only place left that can say it, and
     * the caller has already put the sentence there. */
  }
}



export async function refreshThreadContext(
  project: Project,
  threadId: string,
  messages: ChatMessage[],
  opts: { asked?: boolean } = {},
): Promise<boolean> {
  if (isChildWindow()) return false;
  const plan = planHandover(messages, opts);
  if (!plan) return false;
  const refreshKey = `${project.id}:${threadId}:${plan.toMessageId}`;
  if (refreshesInFlight.has(refreshKey)) return false;
  refreshesInFlight.add(refreshKey);
  try {
    await appendMessage(handoverMessage(project.id, threadId, plan));
    noteThreadWritten(project.id, threadId);
    return true;
  } catch {
    return false;
  } finally {
    refreshesInFlight.delete(refreshKey);
  }
}

/** The refresh, reachable by name so a bench can ask one window's runner to
 *  rotate and the other's to refuse, which is the child window rule stated as
 *  a property rather than inferred from a turn's side effects. */
export const refreshThreadContextForTest = refreshThreadContext;

const refreshesInFlight = new Set<string>();


/**
 * Run one turn over a thread's settled window.
 *
 * `pushed` is Escape's batch: those messages are durably before the answer
 * that was live when Escape delivered them, and for the follow up request
 * only they are put back at the tail so the provider answers the human's
 * newest words rather than echoing its own just settled answer. The file
 * stays append only.
 */
async function runOver(
  project: Project,
  thread: ChatThread,
  run: RunHandle,
  turnAdapter: ProviderAdapter,
  pushed: ChatMessage[] = [],
): Promise<TurnOutcome> {
  const tid = thread.id;
  const chatWorkspace = chatWorkspaceFor(project);
  let win = await loadWindow(project.id, tid);
  if (win.kind === 'refused') {
    sayChatFault(project.id, tid, 'This thread could not be read.');
    return { kind: 'settled' };
  }
  /* The refresh comes first, so this turn assembles over the thread as it now
   * stands rather than over the window that triggered the rotation. */
  if (await refreshThreadContext(project, tid, win.messages)) {
    win = await loadWindow(project.id, tid);
    if (win.kind === 'refused') {
      sayChatFault(project.id, tid, 'This thread could not be read.');
      return { kind: 'settled' };
    }
  }
  /* THE TURN'S OWN STARTING MESSAGE IS ITS TASK AUTHORITY. A pushed batch
   * carries that message into retries; a manual retry reads the latest user
   * message from the settled window. Absence takes the automatic path, which
   * cannot widen authority beyond project policy. */
  const startingMessage = pushed[0]
    ?? [...win.messages].reverse().find((message) => message.role === 'user')
    ?? null;
  if (startingMessage === null) {
    throw new Error('this turn has no user message to answer');
  }
  const taskAuthority: TaskTurnAuthority = startingMessage.origin === 'task-loop'
    ? { kind: 'loop' }
    : { kind: 'asked', threadId: tid, messageId: startingMessage.id };
  /* PR E: the engine assembles what this send can see, keeps the record, and
   * bounds the thread window; the settled answer carries the record's id so
   * its disclosure can be checked later. */
  const pushedIds = new Set(pushed.map((message) => message.id));
  const requestMessages = pushed.length > 0
    ? [...win.messages.filter((message) => !pushedIds.has(message.id)), ...pushed]
    : win.messages;
  const context = await assembleForSend(project, tid, requestMessages);
  

  const deliveries = await messageDeliveries(
    { host: chatWorkspace.host, cwd: chatWorkspace.cwd },
    context.messages,
  );
  /* PR F: the model's one task door. The starting message decides which
   * dispatch door follows it. A person's message carries ask authority on
   * every project. A task-loop message carries only the project's standing
   * policy, and otherwise leaves the new task queued with CONFIRM. */
  const outcome = await runTurn(turnAdapter, project.id, {
    binding: thread.providerBinding,
    system: context.system,
    messages: context.messages,
    ...(Object.keys(deliveries).length > 0 ? { deliveries } : {}),
    /* WHERE THE TURN RUNS. The seat adapter starts the CLI in the project's
     * own control workspace on the project's own host; an adapter that posts
     * a request ignores this. The UI names a project, never a command line.
     * `chatWorkspaceFor` is the one answer to where a project's chat runs,
     * and every reader asks it rather than reading `project.path`. */
    workspace: {
      host: chatWorkspace.host,
      cwd: chatWorkspace.cwd,
      /* THE TWO FACTS THE LADDER AND ITS NOTICE NEED. The name is for the
       * sentence the core composes; the lane is the rung under the path. */
      project: project.name,
      lane: projectLane(project),
    },
    /* A TOOL IS OFFERED ONLY WHERE ONE CAN BE. The seat adapter carries this
     * spec through its turn-local CLI door; an adapter without that transport
     * stays false and receives nothing it cannot carry. */
    ...(turnAdapter.capabilities().tools ? { tools: [CREATE_TASK_TOOL] } : {}),
  }, {
    run,
    spawnMessageId: startingMessage.id,
    contextSnapshotId: context.snapshot.id,
    ...(turnAdapter.capabilities().tools
      ? {
        tools: {
          [CREATE_TASK_TOOL.name]: (input) => handleCreateTask(
            project.id,
            tid,
            taskAuthority,
            input,
            (id) => project.agents.some((a) => a.id === id && !a.archived),
          ),
        },
      }
      : {}),
  });
  /* THE ENGINE REFUSED TO START THIS TURN, so nothing settled and there is
   * nothing new to read. The window and the index are exactly where they
   * were, and the caller decides whether to offer the turn again. */
  if (outcome.kind === 'busy') return outcome;
  noteThreadWritten(project.id, tid);
  let settledWindow = await loadWindow(project.id, tid);
  if (settledWindow.kind === 'refused') {
    sayChatFault(project.id, tid, 'This thread could not be read.');
    return outcome;
  }
  const answer = [...settledWindow.messages].reverse()
    .find((message) => message.role === 'assistant');
  if (answer) await publishSettledAnswer(answer);
  return outcome;
}



async function reclaimStaleRun(
  projectId: string,
  threadId: string,
  detail: string,
): Promise<boolean> {
  const named = /\(([^)]+)\)/.exec(detail);
  const runId = named?.[1]?.trim();
  if (!runId || ownsSeatRun(runId)) return false;
  await cancelSeatTurn(runId);
  await sayInThread(projectId, threadId, LET_GO_SENTENCE);
  return true;
}

/** Mark, run, release: the three things every acquisition site owes. */
async function underRun(
  project: Project,
  thread: ChatThread,
  turnAdapter: ProviderAdapter,
  run: RunHandle,
  pushed: ChatMessage[],
  failureSentence?: string,
): Promise<TurnOutcome> {
  try {
    return await runOver(project, thread, run, turnAdapter, pushed);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const stated = failureSentence ?? `The turn failed: ${detail}`;
    sayChatFault(project.id, thread.id, stated);
    

    await sayInThread(
      project.id,
      thread.id,
      failureSentence ?? `the turn ended without an answer (${detail})`,
    );
    return { kind: 'settled' };
  } finally {
    useChatStore.getState().settleTurn(run.token);
    endRun(run.token);
  }
}

/**
 * SEND, RETRY AND THE QUEUE'S RELEASE ALL ACQUIRE FIRST (RUNLAWS, r18 P1
 * two): the run slot is taken synchronously, before the append and the
 * assembly are awaited, so two rapid Enters or two composers cannot both
 * reach the stream. A refusal returns false and the caller keeps the draft.
 */
export function dispatchChatTurn(
  project: Project,
  thread: ChatThread,
  message: ChatMessage,
  onSettled?: (messagePersisted: boolean) => void,
): boolean {
  if (loopStopBlocks(thread.id)) return false;
  const turnAdapter = adapterFor(thread.providerBinding);
  if (turnAdapter === null) return refuseUnsupportedBinding(project, thread);
  const run = acquireTurn(thread.id, project.id);
  if (run === null) return false;
  /* THE RUNNER LEARNS THE THREAD FROM THE ACT, not only from a mounted surface.
   * A turn adopted from the detached window arrives as two ids, and everything
   * after this point, the live projection's project, the queue's release and
   * the retry after a busy engine, needs the pair itself. */
  noteChatThread(project, thread);
  const delivery = runnerRecord(thread.id).delivery;
  const queued = queuedMessages(delivery);
  const messages = queued[0]?.id === message.id ? queued.slice(1) : queued;
  const generation = startDelivery(thread.id, acquiredGeneration(run), [message], 1, messages);
  const store = useChatStore.getState();
  sayChatFault(project.id, thread.id, null);
  store.noteEcho(thread.id, message);
  void (async () => {
    

    let appended = false;
    let outcome: TurnOutcome = { kind: 'settled' };
    try {
      await appendMessage(message);
      appended = true;
      noteThreadWritten(project.id, thread.id);
      outcome = await runOver(project, thread, run, turnAdapter, [message]);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      const store2 = useChatStore.getState();
      if (!appended && message.origin === 'task-loop') {
        

        sayChatFault(project.id, thread.id, 'A task update could not be written to this thread. Its continuation remains queued for another try.');
      } else if (!appended) {
        const text = message.content
          .filter((block): block is { kind: 'text'; text: string } => block.kind === 'text')
          .map((block) => block.text)
          .join('\n');
        store2.setDraft(thread.id, text);
        sayChatFault(project.id, thread.id, `Nothing was sent: SIMUX could not write this thread. Your words are back in the box. (${detail})`);
      } else {
        sayChatFault(project.id, thread.id, `The turn failed: ${detail}`);
        await sayInThread(project.id, thread.id, `the turn ended without an answer (${detail})`);
      }
    } finally {
      const store3 = useChatStore.getState();
      store3.dropEcho(thread.id, message.id);
      store3.settleTurn(run.token);
      endRun(run.token);
      transitionDelivery(thread.id, { kind: outcome.kind, generation });
      armPump();
      onSettled?.(appended);
    }
  })();
  return true;
}



export function sendChatTurn(
  project: Project,
  thread: ChatThread,
  message: ChatMessage,
): boolean {
  if (adapterFor(thread.providerBinding) === null) return refuseUnsupportedBinding(project, thread);
  if (isChildWindow()) {
    void (async () => {
      /* ON DISK BEFORE THE OTHER WINDOW IS ASKED TO NAME IT. The main window
       * resolves this thread by reading the index file, and anything this window
       * created is still inside its own write debounce. The flush is the child's
       * half of the naming rule; the main window's half is that a thread id it
       * cannot name is a question for the disk rather than a miss. */
      await settleThreadIndex().catch(() => undefined);
      await publishDetachedChatCommand({
        kind: 'send', projectId: project.id, threadId: thread.id, message,
      });
    })();
    return true;
  }
  noteChatThread(project, thread);
  const delivery = runnerRecord(thread.id).delivery;
  if (loopStopBlocks(thread.id)
    || engineIsBusy()
    || delivery.backlog.kind !== 'empty'
    || delivery.active !== null) {
    const chatState = useChatStore.getState();
    const turn = selectTurnProjection(chatState);
    const liveToken = chatState.runToken;
    const arrivedIntoThisTurn = turn.kind !== 'idle'
      && turn.threadId === thread.id
      && delivery.active !== null
      && liveToken !== null
      && liveToken.threadId === thread.id
      && runAcceptsEvents(liveToken);
    transitionDelivery(thread.id, {
      kind: 'enqueue',
      message: arrivedIntoThisTurn ? { ...message, arrivedMidTurn: true } : message,
    });
    if (arrivedIntoThisTurn) {
      void steerQueuedChatTurns(project, thread);
    }
    armPump();
    return true;
  }
  return dispatchChatTurn(project, thread, message);
}

/**
 * ONE MESSAGE OUT OF THE QUEUE, whichever window pressed the door.
 *
 * REMOVE and EDIT are the same act on the queue and differ only afterwards:
 * EDIT puts the words back in the composer that took them. Both go through here
 * so neither has to know which window it is in, and in the detached window both
 * cross the bridge, because the queue they are acting on is the main window's.
 */
export function dropQueuedChatMessage(
  projectId: string,
  threadId: string,
  messageId: string,
): void {
  if (isChildWindow()) {
    void publishDetachedChatCommand({ kind: 'queue-drop', projectId, threadId, messageId });
    return;
  }
  transitionDelivery(threadId, { kind: 'drop', messageId });
  

  if (queuedMessages(runnerRecord(threadId).delivery).length === 0) {
    forgetUnnamed(projectId, threadId);
  }
}

/**
 * Persist and offer this thread's queued continuation to its exact live seat
 * pass. Persistence happens first, so a provider that cannot accept input, or
 * a result that wins the race, leaves an ordinary owed turn for the pump.
 */
async function steerQueuedChatTurns(project: Project, thread: ChatThread): Promise<boolean> {
  const tid = thread.id;
  if (loopStopBlocks(tid)) return false;
  /* Adapters other than the packaged seat transport have no writable live
   * stdin. Leave their rows queued so the ordinary pump dispatches them as
   * soon as this turn settles. This is also the compatibility boundary for
   * harness providers: implementing `stream` never implies steerability. */
  if (typeof (seatAdapter as { steer?: unknown }).steer !== 'function') return false;
  const chatState = useChatStore.getState();
  const projection = selectTurnProjection(chatState);
  const liveToken = chatState.runToken;
  const before = runnerRecord(tid).delivery;
  if (liveToken === null
    || liveToken.threadId !== tid
    || !runAcceptsEvents(liveToken)
    || projection.kind === 'idle'
    || projection.threadId !== tid
    || before.active === null
    || (before.backlog.kind !== 'queued' && before.backlog.kind !== 'steered')
    || before.backlog.messages.length === 0) return false;
  const persisting = transitionDelivery(tid, { kind: 'beginPush' });
  if (persisting.backlog.kind !== 'persisting' || persisting.backlog.priorOwed !== null) {
    return false;
  }
  const batch = persisting.backlog.batch;
  const delivered: string[] = [];
  let persisted = false;
  try {
    for (const message of batch) {
      await appendMessage(message);
      delivered.push(message.id);
    }
    persisted = true;
    noteThreadWritten(project.id, tid);
    const workspace = chatWorkspaceFor(project);
    const deliveries = await messageDeliveries(
      { host: workspace.host, cwd: workspace.cwd },
      batch,
    );
    /* Preparation may yield long enough for this run to settle and another
     * thread to acquire the global slot. Recheck the exact token immediately
     * before the synchronous adapter call, so this batch can only enter the
     * generation that owned it before preparation began. */
    const currentState = useChatStore.getState();
    const currentProjection = selectTurnProjection(currentState);
    const currentDelivery = runnerRecord(tid).delivery;
    if (currentState.runToken !== liveToken
      || !runAcceptsEvents(liveToken)
      || currentProjection.kind === 'idle'
      || currentProjection.threadId !== tid
      || currentDelivery.active?.generation !== before.active.generation) {
      transitionDelivery(tid, { kind: 'pushPersisted' });
      return false;
    }
    const outcome = await seatAdapter.steer(seatPrompt(batch, true, deliveries));
    transitionDelivery(tid, outcome.kind === 'accepted'
      ? { kind: 'pushSteered' }
      : {
          kind: 'pushPersisted',
          ...(outcome.kind === 'refused' ? { failed: true as const } : {}),
        });
    if (outcome.kind === 'accepted') {
      const after = runnerRecord(tid).delivery;
      if (after.active !== null
        && (after.backlog.kind === 'queued' || after.backlog.kind === 'steered')
        && after.backlog.messages.length > 0) {
        void steerQueuedChatTurns(project, thread);
      }
      return true;
    }
    if (outcome.kind === 'refused') {
      sayChatFault(project.id, tid, QUEUED_MESSAGE_RETRY_SENTENCE);
    }
    return false;
  } catch {
    if (persisted) transitionDelivery(tid, { kind: 'pushPersisted', failed: true });
    sayChatFault(project.id, tid, QUEUED_MESSAGE_RETRY_SENTENCE);
    return false;
  } finally {
    if (!persisted) transitionDelivery(tid, { kind: 'pushFailed', delivered });
    armPump();
  }
}

async function runLoopStop(project: Project, thread: ChatThread): Promise<void> {
  const record = runnerRecord(thread.id);
  const request = record.loopStop;
  if (request === null || request.phase !== 'pending') return;
  const run = acquireRun(thread.id);
  if (run === null) {
    armPump(BUSY_WAIT_MS);
    return;
  }
  request.phase = 'running';
  const prompt = loopStopPrompt(request.nonce);
  const message: ChatMessage = {
    id: mintMessageId(),
    threadId: thread.id,
    projectId: project.id,
    role: 'user',
    content: [{ kind: 'text', text: prompt }],
    createdAt: new Date().toISOString(),
  };
  const workspace = chatWorkspaceFor(project);
  const binding = thread.providerBinding.kind === 'seat'
    ? { ...thread.providerBinding, accountId: record.loopProof?.seat ?? thread.providerBinding.accountId }
    : thread.providerBinding;
  let end: Extract<ProviderEvent, { kind: 'run-end' }> | null = null;
  try {
    for await (const event of seatAdapter.streamExact({
      binding,
      system: 'Stop only the dynamic session loop named in this request.',
      messages: [message],
      workspace: {
        host: workspace.host,
        cwd: record.loopProof?.cwd ?? workspace.cwd,
        project: project.name,
        lane: projectLane(project),
      },
    }, run.signal, request.session)) {
      if (event.kind === 'run-end') end = event;
    }
  } catch {
    end = { kind: 'run-end', reason: 'error', detail: LOOP_STOP_FAULT };
  } finally {
    endRun(run.token);
  }
  await followKnownSession(project, thread);
  const current = runnerRecord(thread.id).loopStop;
  if (current === null || current !== request) return;
  if (end?.reason !== 'complete') {
    failLoopStop(project, thread);
    return;
  }
  const queued = end.detail === LIVE_CHAIN_HANDOFF
    || sessionLoopControl(thread.id) === 'queued';
  request.phase = 'waiting';
  request.deadline = Date.now() + (queued ? LOOP_STOP_QUEUED_MS : LOOP_STOP_CONFIRM_MS);
  armLoopStopPoll(project, thread);
}

export function stopChatLoop(project: Project, thread: ChatThread): void {
  if (isChildWindow()) {
    void publishDetachedChatCommand({
      kind: 'stop-loop', projectId: project.id, threadId: thread.id,
    });
    return;
  }
  noteChatThread(project, thread);
  const record = runnerRecord(thread.id);
  if (record.loopStop !== null || record.loopStopLoading) return;
  record.loopStopLoading = true;
  void (async () => {
    try {
      const windowRead = await loadWindow(project.id, thread.id);
      if (windowRead.kind === 'refused') {
        sayLoopState(project.id, thread.id, {
          kind: 'fault', nextTick: null, detail: LOOP_STOP_FAULT,
        });
        return;
      }
      const proof = windowRead.loopProof;
      if (proof === null) return;
      record.loopProof = proof;
      if (proof.kind !== 'armed') {
        sayLoopState(project.id, thread.id, loopViewForProof(proof));
        return;
      }
      const nonce = `loop-stop-${mintMessageId()}`;
      record.loopStop = {
        nonce,
        session: proof.session,
        phase: 'pending',
        deadline: 0,
        timer: null,
      };
      noteSessionLoopControl(thread.id, proof.session, nonce);
      sayLoopState(project.id, thread.id, {
        kind: 'stopping', nextTick: proof.scheduledFor,
      });
      armPump();
    } finally {
      record.loopStopLoading = false;
    }
  })();
}

/** STOP, over a run that belongs to whichever window is holding it. */
export function stopChatTurn(project: Project, thread: ChatThread): boolean {
  if (isChildWindow()) {
    const generation = activeDelivery(runnerRecord(thread.id).delivery)?.generation;
    if (generation === undefined) return false;
    void publishDetachedChatCommand({
      kind: 'stop', projectId: project.id, threadId: thread.id, generation,
    }).catch(() => undefined);
    return true;
  }
  return stopTurn(thread.id);
}

/** RETRY on an error block: the same turn again over the settled window, with
 *  no second append of anything. */
export function retryChatTurn(
  project: Project,
  thread: ChatThread,
  onSettled?: () => void,
): boolean {
  if (loopStopBlocks(thread.id)) return false;
  const turnAdapter = adapterFor(thread.providerBinding);
  if (turnAdapter === null) {
    refuseUnsupportedBinding(project, thread);
    return false;
  }
  if (isChildWindow()) {
    void publishDetachedChatCommand({ kind: 'retry', projectId: project.id, threadId: thread.id });
    return true;
  }
  const run = acquireTurn(thread.id, project.id);
  if (run === null) return false;
  noteChatThread(project, thread);
  const generation = startDelivery(
    thread.id,
    acquiredGeneration(run),
    [],
    1,
    queuedMessages(runnerRecord(thread.id).delivery),
  );
  sayChatFault(project.id, thread.id, null);
  void (async () => {
    try {
      const outcome = await underRun(project, thread, turnAdapter, run, []);
      transitionDelivery(thread.id, { kind: outcome.kind, generation });
      armPump();
    } finally {
      onSettled?.();
    }
  })();
  return true;
}

/**
 * ESCAPE, STAGE ONE. Queued human turns are appended in their original order
 * while the current answer keeps running. They become ordinary turns at once,
 * and one follow up run answers the whole batch after the live run releases
 * the global slot.
 */
export function pushQueuedChatTurns(project: Project, thread: ChatThread): boolean {
  const tid = thread.id;
  if (isChildWindow()) {
    /* THE CHILD ASKS, and it asks off the mirror because that is the queue it
     * can see. An empty mirror is an empty queue, so Escape falls through to
     * whatever else that key does here. */
    const pushable = (useChatStore.getState().mirrorQueueByThread[tid] ?? [])
      .some((message) => queueDeliveryState(message) === null);
    if (!pushable) return false;
    void publishDetachedChatCommand({ kind: 'queue-push', projectId: project.id, threadId: tid });
    return true;
  }
  noteChatThread(project, thread);
  if (loopStopBlocks(tid)) return true;
  const before = runnerRecord(tid).delivery;
  if (before.backlog.kind === 'persisting') return true;
  const rows = queuedMessages(before);
  if (rows.length === 0) return false;
  const chatState = useChatStore.getState();
  const projection = selectTurnProjection(chatState);
  const liveToken = chatState.runToken;
  if (projection.kind !== 'idle'
    && projection.threadId === tid
    && before.active !== null
    && liveToken !== null
    && liveToken.threadId === tid
    && runAcceptsEvents(liveToken)
    && typeof (seatAdapter as { steer?: unknown }).steer === 'function') {
    void steerQueuedChatTurns(project, thread);
    return true;
  }
  const persisting = transitionDelivery(tid, { kind: 'beginPush' });
  if (persisting.backlog.kind !== 'persisting') return false;
  const batch = persisting.backlog.batch;
  void (async () => {
    const delivered: string[] = [];
    let complete = false;
    try {
      for (const message of batch) {
        await appendMessage(message);
        delivered.push(message.id);
      }
      complete = true;
      transitionDelivery(tid, { kind: 'pushPersisted' });
      noteThreadWritten(project.id, tid);
    } catch {
      sayChatFault(project.id, tid, QUEUED_MESSAGE_RETRY_SENTENCE);
    } finally {
      if (!complete) transitionDelivery(tid, { kind: 'pushFailed', delivered });
      armPump();
    }
  })();
  return true;
}



function pump(): void {
  /* THE DETACHED WINDOW SENDS NOTHING, ever, including a release nobody
   * pressed. Its queue rows are a mirror of the main window's and the main
   * window is what drains them; a pump here would be a second window sending
   * the same message. Its delivery records hold mirrors only, so this is the
   * belt beside the braces, and it is written down because the cost of being
   * wrong about it is a duplicated turn. */
  if (isChildWindow()) return;
  const store = useChatStore.getState();
  if (selectTurnProjection(store).kind !== 'idle' || runInFlight()) return;

  if ([...threadRunners.values()].some(({ delivery }) => (
    delivery.backlog.kind === 'persisting'
  ))) return;

  const loopEntry = [...threadRunners.values()].find((record) => (
    record.loopStop?.phase === 'pending' && record.project !== null && record.thread !== null
  ));
  if (loopEntry?.project && loopEntry.thread) {
    void runLoopStop(loopEntry.project, loopEntry.thread);
    return;
  }

  const owedEntry = [...threadRunners.entries()].find(([tid, record]) => (
    !loopStopBlocks(tid)
    && record.delivery.backlog.kind === 'owed'
    && record.delivery.active === null
  ));
  if (owedEntry) {
    const [tid, record] = owedEntry;
    const owed = record.delivery.backlog;
    if (owed.kind !== 'owed' || !record.project || !record.thread) return;
    const project = record.project;
    const thread = record.thread;
    const turnAdapter = adapterFor(thread.providerBinding);
    if (!turnAdapter) {
      refuseUnsupportedBinding(project, thread);
      transitionDelivery(tid, { kind: 'releaseOwed' });
      return;
    }
    const run = acquireTurn(tid, project.id);
    /* Somebody took the slot in the gap. The pump comes round again and the
     * count has not moved, so nothing is spent. */
    if (run === null) return;
    const tries = owed.tries + 1;
    const generation = startDelivery(tid, acquiredGeneration(run), owed.batch, tries, owed.messages);
    void (async () => {
      const outcome = await underRun(
        project,
        thread,
        turnAdapter,
        run,
        owed.batch,
        QUEUED_MESSAGE_FAILED_SENTENCE,
      );
      transitionDelivery(tid, { kind: outcome.kind, generation });
      if (outcome.kind !== 'busy') {
        if (useChatStore.getState().faultByThread[tid] === QUEUED_MESSAGE_RETRY_SENTENCE) {
          sayChatFault(project.id, tid, null);
        }
        armPump();
        return;
      }
      /* A SECOND REFUSAL IS WHERE WRECKAGE IS LOOKED FOR. The first one got
       * its beat; this one names a run that is either genuinely flying in
       * another window or is a record with nobody behind it, and only the
       * second is cleared. */
      if (tries === 2) {
        await reclaimStaleRun(project.id, tid, outcome.detail);
      }
      if (tries >= BUSY_TRIES) {
        transitionDelivery(tid, { kind: 'releaseOwed' });
        await sayInThread(project.id, tid, ENGINE_HELD_SENTENCE);
      }
      armPump();
    })();
    return;
  }

  for (const [tid, record] of threadRunners) {
    if (loopStopBlocks(tid)) continue;
    if ((record.delivery.backlog.kind !== 'queued'
      && record.delivery.backlog.kind !== 'steered')
      || record.delivery.active !== null) continue;
    const rows = record.delivery.backlog.messages;
    if (rows.length === 0) continue;
    const held = record.project && record.thread
      ? { project: record.project, thread: record.thread }
      : null;
    /* A THREAD THIS RUNNER HAS NEVER BEEN TOLD ABOUT IS ASKED ABOUT, never
     * parked in silence. The row itself names its project, so the disk can be
     * asked with nothing mounted and no surface ever having opened the thread
     * here; `askForName` bounds the asking and says so when it runs out. Every
     * other thread's queue keeps moving meanwhile, because one stranded message
     * closing every other queue would be the same shape of fault as the refusal
     * this queue replaced. */
    if (!held) {
      askForName(rows[0].projectId, tid);
      continue;
    }
    if (!dispatchChatTurn(held.project, held.thread, rows[0])) continue;
    return;
  }
}

/** One quiet read per known thread. A range is capped in the core, and the
 * timer never overlaps itself for one thread, so a growing transcript cannot
 * turn a beat into an unbounded transfer. */
const SESSION_FOLLOW_MS = 1_500;

async function followKnownSession(project: Project, thread: ChatThread): Promise<number> {
  const record = runnerRecord(thread.id);
  const flying = record.sessionFlight;
  if (flying) return flying;
  const flight = followSessionTranscript(project, thread)
    .then(async (appended) => {
      if (appended > 0) noteThreadWritten(project.id, thread.id);
      if (appended > 0) {
        const recovered = await loadWindow(project.id, thread.id);
        if (recovered.kind === 'ready') {
          const answers = recovered.messages
            .filter((message) => message.role === 'assistant')
            .slice(-appended);
          for (const answer of answers) await publishSettledAnswer(answer, true);
        }
      }
      const proof = sessionLoopProof(thread.id);
      adoptLoopProof(project, thread, proof);
      const current = runnerRecord(thread.id);
      if (current.loopStop !== null && sessionLoopControl(thread.id) === 'removed') {
        failLoopStop(project, thread);
      } else if (current.loopStop === null
        && current.loopView?.kind === 'armed'
        && current.loopView.nextTick <= Date.now()) {
        sayLoopState(project.id, thread.id, { kind: 'inactive' });
      }
      return appended;
    })
    .catch(() => 0)
    .finally(() => {
      if (record.sessionFlight === flight) record.sessionFlight = null;
    });
  record.sessionFlight = flight;
  return flight;
}

/** The wait before the next quiet read: its own beat in the foreground, thirty seconds in background, because the
 *  read crosses to a host (lib/backgroundCadence). Exported so the throttle's harness can read the wait this runner
 *  would choose, because the timer itself stands down under test. */
export function sessionFollowWait(): number {
  return cadenceFor(SESSION_FOLLOW_MS);
}

function armSessionFollow(project: Project, thread: ChatThread, delay = 0): void {
  const record = runnerRecord(thread.id);
  if (import.meta.env.MODE === 'test' || isChildWindow() || record.sessionTimer !== null) return;
  hearSessionReturn();
  const timer = setTimeout(() => {
    record.sessionTimer = null;
    void followKnownSession(project, thread).finally(() => {
      if (record.project && record.thread) {
        armSessionFollow(record.project, record.thread, sessionFollowWait());
      }
    });
  }, delay);
  (timer as typeof timer & { unref?: () => void }).unref?.();
  record.sessionTimer = timer;
}

/* THE RETURN FROM BACKGROUND reads every known thread at once: a thread waiting out a background beat is
 * re-armed with no delay. A read in flight has no timer and chains its own next beat at full pace. */
let stopSessionReturn: (() => void) | null = null;
function hearSessionReturn(): void {
  if (stopSessionReturn) return;
  stopSessionReturn = onBackgroundEnd(() => {
    threadRunners.forEach((record) => {
      if (record.sessionTimer === null || !record.project || !record.thread) return;
      clearTimeout(record.sessionTimer);
      record.sessionTimer = null;
      armSessionFollow(record.project, record.thread, 0);
    });
  });
}

/** The harness seam for one complete beat, with the same main window rule and
 * file movement publication as the timer. */
export async function followChatSessionForTest(project: Project, thread: ChatThread): Promise<number> {
  if (isChildWindow()) return 0;
  return followKnownSession(project, thread);
}

/** The surface tells the runner what it is looking at, so a queue released
 *  after the surface is gone still knows which project and binding to run
 *  under. Called on every render that changes the thread row. */
export function noteChatThread(project: Project, thread: ChatThread): void {
  const record = runnerRecord(thread.id);
  record.projectId = project.id;
  record.project = project;
  record.thread = thread;
  armSessionFollow(project, thread);
  /* AND THE THREAD IS NAMED NOW, whatever this runner could not read a moment
   * ago. Being handed the pair is the same answer the disk would have given, so
   * the asking stops, the sentence about a conversation that could not be found
   * comes down, and anything queued behind it is released. */
  forgetUnnamed(project.id, thread.id);
}

let pumpTimer: ReturnType<typeof setTimeout> | null = null;
let pumpDueAt = Infinity;

/**
 * Ask the pump to look, once, and no later than `delay` from now. A turn that
 * just ended, a message just queued and a batch just pushed all end here.
 *
 * THE SOONER ASK WINS. A lazy re-arm is left standing while the engine is
 * busy, and a turn ending a moment later is an immediate ask: without this
 * comparison the immediate ask was swallowed by the lazy timer and the work
 * waiting behind the turn sat there for the rest of that interval. That is
 * the same shape of stall this whole file exists to retire.
 */
export function armPump(delay = 0): void {
  const dueAt = Date.now() + delay;
  if (pumpTimer !== null) {
    if (dueAt >= pumpDueAt) return;
    clearTimeout(pumpTimer);
  }
  pumpDueAt = dueAt;
  pumpTimer = setTimeout(() => {
    pumpTimer = null;
    pumpDueAt = Infinity;
    pump();
    /* An owed turn is deliberately unhurried: the engine holding the slot is
     * given room to finish before it is asked again. */
    if ([...threadRunners.values()].some(({ delivery }) => (
      delivery.backlog.kind === 'owed' || delivery.backlog.kind === 'persisting'
    ))) armPump(BUSY_WAIT_MS);
    /* AND A QUEUE WITH NO NAME KEEPS ITS OWN CLOCK, slower still, because what
     * it is waiting for is another webview's write reaching the file. It stops
     * on its own once the asking is spent, so a conversation that is genuinely
     * gone is said once rather than polled forever. */
    else if (stillAsking()) armPump(NAME_WAIT_MS);
  }, delay);
}



async function resolveThread(
  projectId: string,
  threadId: string,
): Promise<{ project: Project; thread: ChatThread } | null> {
  const record = runnerRecord(threadId);
  if (record.project?.id === projectId && record.thread) {
    return { project: record.project, thread: record.thread };
  }
  const project = useStore.getState().projects.find((row) => row.id === projectId);
  if (!project) return null;
  let thread = (await listThreads(projectId)).find((row) => row.id === threadId);
  if (!thread) {
    /* The cached copy has no such thread, so the cache is what is old. A read
     * that fails leaves the cache exactly as it was and this resolve simply
     * comes back unnamed, which the caller already has an answer for. */
    const fresh = await refreshThreads(projectId).catch(() => null);
    thread = fresh?.find((row) => row.id === threadId);
  }
  if (!thread) return null;
  const found = { project, thread };
  record.projectId = project.id;
  record.project = project;
  record.thread = thread;
  armSessionFollow(project, thread);
  return found;
}

/**
 * A QUEUED THREAD WITH NO NAME IS ASKED ABOUT, AND THEN IT IS SAID.
 *
 * The pump reaches rows whose thread this runner has never been handed, and it
 * used to skip them with a comment claiming they "wait for the surface that owns
 * them to open again". In the main window that was false: the surface that owns
 * them is in another webview and can never tell this one. So the rows are asked
 * about instead, a bounded number of times, spaced far enough apart that a
 * sibling webview's index write lands between two asks.
 *
 * AND WHEN THE ASKING RUNS OUT, HE IS TOLD. The words stay on the queue, the
 * queued row wears the reason instead of the word "Queued", and the composer's
 * own fault band carries it in whichever window he is typing in. A message that
 * cannot be delivered and says nothing is the fault this round exists to close;
 * a message that cannot be delivered and says so is a state he can act on.
 */


/** How many times, and how far apart, an ANNOUNCED thread is asked about before
 *  the announcement is let go. The announcer flushed the index before it spoke,
 *  so the thread is on disk and one read is usually the whole story; these are
 *  for the read that comes back refused, which used to end the adoption in
 *  silence and leave every message he sent on that thread refused for the rest
 *  of the session. Bounded, because a thread that is genuinely not there is a
 *  question the queue's own asking answers with a sentence. */
const ADOPT_TRIES = 5;
const ADOPT_WAIT_MS = 300;

function adoptAnnouncedThread(projectId: string, threadId: string, left = ADOPT_TRIES): void {
  const record = runnerRecord(threadId);
  if (record.project?.id === projectId && record.thread) return;
  if (record.adopting) return;
  record.adopting = true;
  void (async () => {
    try {
      if (await resolveThread(projectId, threadId)) {
        forgetUnnamed(projectId, threadId);
        noteQueueChanged(projectId, threadId);
        armPump();
        return;
      }
      /* THE DISK WOULD NOT ANSWER, SO IT IS ASKED AGAIN. A read the platform
       * refused is not an answer about the thread, and treating it as one is
       * what turned one bad instant into a conversation that could never be
       * sent to again. */
      if (left > 1) {
        const timer = setTimeout(() => {
          record.adoptTimer = null;
          adoptAnnouncedThread(projectId, threadId, left - 1);
        }, ADOPT_WAIT_MS);
        record.adoptTimer = timer;
      }
    } finally {
      record.adopting = false;
    }
  })();
}

function askForName(projectId: string, threadId: string): void {
  const record = runnerRecord(threadId);
  if (record.naming) return;
  const asked = record.nameAttempts;
  if (asked >= NAME_TRIES) return;
  record.naming = true;
  record.nameAttempts = asked + 1;
  void (async () => {
    try {
      if (await resolveThread(projectId, threadId)) {
        forgetUnnamed(projectId, threadId);
        armPump();
        return;
      }
      if (asked + 1 >= NAME_TRIES) {
        holdQueue(projectId, threadId, UNNAMED_THREAD_SENTENCE);
        sayChatFault(projectId, threadId, UNNAMED_THREAD_SENTENCE);
      }
    } finally {
      record.naming = false;
    }
  })();
}

/** The thread has a name now, or its queue is empty: stop asking, and take back
 *  the sentence that said it could not be delivered. The fault is cleared only
 *  when it is still THIS sentence, because a real turn failure written over it
 *  is a different account and not this one's to erase. */
function forgetUnnamed(projectId: string, threadId: string): void {
  const record = runnerRecord(threadId);
  if (record.nameAttempts === 0) return;
  record.nameAttempts = 0;
  holdQueue(projectId, threadId, null);
  if (useChatStore.getState().faultByThread[threadId] === UNNAMED_THREAD_SENTENCE) {
    sayChatFault(projectId, threadId, null);
  }
  /* A thread that has just become nameable may have rows that have been waiting
   * for exactly that, so the pump is asked to look again in the same act. */
  armPump();
}

/** Whether any thread with rows waiting is still owed a question. The pump keeps
 *  its own clock running while one is, and only while one is: a count left over
 *  a thread whose queue has since emptied must never keep a timer alive, because
 *  a timer nothing can ever satisfy is a loop rather than a net. */
function stillAsking(): boolean {
  for (const record of threadRunners.values()) {
    if (record.nameAttempts > 0 && record.nameAttempts < NAME_TRIES
      && queuedMessages(record.delivery).length > 0) {
      return true;
    }
  }
  return false;
}

/**
 * THE MAIN WINDOW ADOPTS WHAT THE DETACHED WINDOW ASKS FOR, and the detached
 * window adopts what the main window mirrors back.
 *
 * One handler, two halves, because a webview is one or the other and the bus
 * reaches both. The bus also reaches the window that published, which is what
 * Tauri's `emit` does, so each half is written to ignore its own acts: a child
 * hearing its own `send` does nothing with it, and a main window hearing its own
 * `queue` and `wrote` does nothing with those.
 */
function adoptChatWindowEvent(event: ChatWindowEvent): void {
  if (isChildWindow()) {
    /* THE CHILD IS A VIEW. It holds no queue and writes no file, so the events
     * it acts on are the ones that tell it what the main window's queue is, why
     * that queue is standing still, what the last turn died of, and that the
     * thread file moved. */
    if (event.kind === 'running' || event.kind === 'live' || event.kind === 'settled') {
      useChatStore.getState().applyTurnBridge({ ...event, receivedAt: Date.now() });
    }
    if (event.kind === 'queue') {
      const store = useChatStore.getState();
      store.noteQueueMirror(event.threadId, event.messages);
      store.noteQueueHold(event.threadId, event.held ?? null);
    } else if (event.kind === 'fault') {
      useChatStore.getState().noteChatFault(event.threadId, event.detail);
    } else if (event.kind === 'wrote') {
      useChatStore.getState().noteChatSettled();
    } else if (event.kind === 'live' && event.generation !== undefined) {
      /* Live may cross before its running fact. Its generation establishes
       * STOP ownership immediately, while the projection already draws it. */
      const record = runnerRecord(event.threadId);
      record.projectId = event.projectId;
      transitionDelivery(event.threadId, {
        kind: 'start', generation: event.generation, batch: [], tries: 1, messages: [],
      }, { publishRunning: false });
      const asked = useChatStore.getState().stopRequestedByThread[event.threadId];
      if (asked !== undefined && asked !== event.generation) {
        useChatStore.getState().clearStopRequest(event.threadId, asked);
      }
    } else if (event.kind === 'running') {
      if (event.running && event.threadId) {
        const record = runnerRecord(event.threadId);
        record.projectId = event.projectId;
        const generation = event.generation;
        if (generation === undefined) return;
        transitionDelivery(event.threadId, {
          kind: 'start', generation, batch: [], tries: 1, messages: [],
        }, { publishRunning: false });
        const asked = useChatStore.getState().stopRequestedByThread[event.threadId];
        if (asked !== undefined && asked !== generation) {
          useChatStore.getState().clearStopRequest(event.threadId, asked);
        }
      } else if (!event.running && event.threadId && event.generation !== undefined) {
        transitionDelivery(
          event.threadId,
          { kind: 'settled', generation: event.generation },
          { publishRunning: false },
        );
        useChatStore.getState().clearStopRequest(event.threadId, event.generation);
      }
    } else if (event.kind === 'stop-requested') {
      const generation = activeDelivery(runnerRecord(event.threadId).delivery)?.generation;
      if (generation === event.generation) {
        useChatStore.getState().acceptStopRequest(event.threadId, event.generation);
      }
    }
    return;
  }
  switch (event.kind) {
    case 'send':
      void (async () => {
        const held = await resolveThread(event.projectId, event.threadId);
        

        if (!held) {
          runnerRecord(event.threadId).nameAttempts = 0;
          transitionDelivery(event.threadId, { kind: 'enqueue', message: event.message });
          armPump();
          return;
        }
        if (!sendChatTurn(held.project, held.thread, event.message)) {
          transitionDelivery(event.threadId, { kind: 'enqueue', message: event.message });
          armPump();
        }
      })();
      return;
    case 'queue-drop':
      dropQueuedChatMessage(event.projectId, event.threadId, event.messageId);
      return;
    case 'queue-push':
      void (async () => {
        const held = await resolveThread(event.projectId, event.threadId);
        if (held) pushQueuedChatTurns(held.project, held.thread);
      })();
      return;
    case 'retry':
      void (async () => {
        const held = await resolveThread(event.projectId, event.threadId);
        if (held) retryChatTurn(held.project, held.thread);
      })();
      return;
    case 'stop-loop':
      void (async () => {
        const held = await resolveThread(event.projectId, event.threadId);
        if (held) stopChatLoop(held.project, held.thread);
      })();
      return;
    case 'stop':
      if (stopTurn(event.threadId, event.generation)) {
        const at = Date.now();
        void publishDetachedChatViewFact({
          kind: 'stop-requested',
          projectId: event.projectId,
          threadId: event.threadId,
          generation: event.generation,
          at,
          sentAt: at,
        });
      }
      return;
    case 'thread':
      /* A WINDOW JUST OPENED ONTO THIS THREAD, which is what a chat surface says
       * on every thread change and what NEW THREAD says about the thread it just
       * made. It is answered with the thread's queue, so a detached window
       * reopened after a close draws the real one rather than an empty guess. */
      adoptAnnouncedThread(event.projectId, event.threadId);
      noteQueueChanged(event.projectId, event.threadId);
      void (async () => {
        const windowRead = await loadWindow(event.projectId, event.threadId);
        if (windowRead.kind === 'refused' || windowRead.loopProof === null) return;
        const record = runnerRecord(event.threadId);
        record.loopProof = windowRead.loopProof;
        if (record.loopStop === null) {
          sayLoopState(
            event.projectId,
            event.threadId,
            loopViewForProof(windowRead.loopProof),
          );
        }
      })();
      

      {
        const held = useChatStore.getState();
        const turn = selectTurnProjection(held);
        const generation = held.runToken?.threadId === event.threadId
          ? held.runToken.generation
          : undefined;
        if (turn.kind === 'streaming' && turn.threadId === event.threadId && generation !== undefined) {
          const sentAt = Date.now();
          void publishDetachedChatViewFact({
            kind: 'live', projectId: event.projectId,
            threadId: event.threadId,
            generation,
            anchorMessageId: turn.anchorMessageId,
            blocks: turn.blocks,
            /* THE TRUE AGE OF THE SILENCE, not the age of this replay. A
             * window that joins a turn that has been quiet for ten minutes
             * must hear ten minutes, or its own advisory would restart the
            * clock every time a window opened. */
            ...(turn.at > 0 ? { at: turn.at } : {}),
            sentAt,
          });
        }
        const runningHere = turn.kind !== 'idle' && turn.threadId === event.threadId;
        if (runningHere && generation !== undefined) {
          const sentAt = Date.now();
          void publishDetachedChatViewFact({
            kind: 'running', projectId: event.projectId, running: true,
            threadId: event.threadId,
            generation,
            at: turn.kind === 'streaming' ? turn.at : turn.updatedAt,
            sentAt,
          });
        }
      }
      return;
    case 'refresh': {
      /* THE PRESS CAME FROM A WINDOW, and this is the window that writes.
       *
       * THE PROJECT IS RESOLVED OFF THE ESTATE, not off the threads this
       * runner happens to have run a turn for. A press on a thread he has
       * just reopened is exactly the press most likely to want a refresh, and
       * that thread is the one this runner has never touched, so reading it
       * from the runner record alone would have made the door do nothing in the
       * case it is most useful.
       *
       * THE THREAD IS RE-READ HERE rather than trusted from the event: the
       * presser's window may be a moment behind the file, and a fold planned
       * over a stale window would cover the wrong span. */
      const project = threadRunners.get(event.threadId)?.project
        ?? useStore.getState().projects.find((p) => p.id === event.projectId);
      if (!project) return;
      void (async () => {
        const win = await loadWindow(event.projectId, event.threadId);
        if (win.kind === 'refused') return;
        if (await refreshThreadContext(project, event.threadId, win.messages, { asked: event.asked === true })) {
          noteThreadWritten(event.projectId, event.threadId);
        }
      })();
      return;
    }
    case 'wrote':
      /* A WINDOW WROTE TO A THREAD FILE, and the thread may be one this window
       * has never heard of. Nothing else here acts on `wrote`: the surfaces read
       * it for themselves, and the only interest the runner has in it is the
       * name. */
      adoptAnnouncedThread(event.projectId, event.threadId);
      return;
    default:
      /* Everything else on this bus is either the main window's own publication
       * coming back to it or a fact a surface reads, and neither is the
       * runner's. */
  }
}

onDetachedChatCommand(adoptChatWindowEvent);
onDetachedChatViewFact(adoptChatWindowEvent);

onDetachedChatGone((projectId) => {
  const running = selectTurnProjection(useChatStore.getState()).kind !== 'idle'
    || [...threadRunners.values()].some((record) => (
      record.projectId === projectId && activeDelivery(record.delivery) !== null
    ));
  if (!running) {
    useChatStore.getState().applyTurnBridge({
      kind: 'running', projectId, running: false, receivedAt: Date.now(),
    });
  }
});

/* THE LOOP'S DURABLE RETURN LEG.
 *
 * The live wire is now only a hint. The main window drains the persisted
 * terminal-event rows both on that hint and at boot. Each row delivers its
 * report before it claims the continuation, so an archived thread and a
 * refused runner still receive the task result they are owed. */
const settlementConsumerId = `main-${mintMessageId()}`;
const settlementDrainTails = new Map<string, Promise<void>>();
const settlementRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const settlementReconciledProjects = new Set<string>();

async function deliverTaskSettlementReport(settlement: TaskSettlement): Promise<boolean> {
  const found = await resolveThread(settlement.projectId, settlement.threadId);
  if (found === null) return false;
  const before = await loadWindow(settlement.projectId, settlement.threadId);
  if (before.kind === 'refused') return false;
  if (!before.messages.some((message) => message.id === settlement.reportMessageId)) {
    await appendMessage({
      id: settlement.reportMessageId,
      threadId: settlement.threadId,
      projectId: settlement.projectId,
      role: 'assistant',
      content: [{ kind: 'text', text: settlement.reportText }],
      taskIds: [settlement.taskId],
      createdAt: settlement.settledAt,
    });
  }
  noteThreadWritten(settlement.projectId, settlement.threadId);
  const shown = useSurfaceStore.getState().surface;
  useChatStore.getState().recordArrival({
    messageId: settlement.reportMessageId,
    projectId: settlement.projectId,
    threadId: settlement.threadId,
    projectAcknowledged: shown.kind === 'chat' && shown.projectId === settlement.projectId,
  });
  const at = Date.now();
  await publishDetachedChatViewFact({
    kind: 'settled',
    projectId: settlement.projectId,
    threadId: settlement.threadId,
    messageId: settlement.reportMessageId,
    at,
    sentAt: at,
  });
  return true;
}

function armTaskSettlementDrain(projectId: string, delay: number): void {
  const held = settlementRetryTimers.get(projectId);
  if (held !== undefined) clearTimeout(held);
  settlementRetryTimers.set(projectId, setTimeout(() => {
    settlementRetryTimers.delete(projectId);
    void drainTaskSettlementsForCurrentWindow(projectId);
  }, delay));
}

async function wakeMessageIsDurable(settlement: TaskSettlement): Promise<boolean> {
  const windowRead = await loadWindow(settlement.projectId, settlement.threadId);
  return windowRead.kind !== 'refused'
    && windowRead.messages.some((message) => message.id === settlement.wakeMessageId);
}

async function continueTaskSettlement(
  settlement: TaskSettlement,
): Promise<TaskSettlementContinuation> {
  const found = await resolveThread(settlement.projectId, settlement.threadId);
  if (found === null) return 'retry';
  if (found.thread.archivedAt) return 'done';
  if (loopStopBlocks(found.thread.id) || engineIsBusy()) {
    armTaskSettlementDrain(settlement.projectId, BUSY_WAIT_MS);
    return 'retry';
  }
  const finish = (): void => {
    void completeTaskSettlementWake(
      settlement.projectId,
      settlement.id,
      settlementConsumerId,
      new Date().toISOString(),
    );
  };
  if (await wakeMessageIsDurable(settlement)) {
    if (!retryChatTurn(found.project, found.thread, finish)) {
      armTaskSettlementDrain(settlement.projectId, BUSY_WAIT_MS);
      return 'retry';
    }
    return 'claimed';
  }
  const message: ChatMessage = {
    id: settlement.wakeMessageId,
    threadId: settlement.threadId,
    projectId: settlement.projectId,
    role: 'user',
    content: [{ kind: 'text', text: settlement.wakeText }],
    createdAt: settlement.settledAt,
    origin: 'task-loop',
  };
  if (!dispatchChatTurn(found.project, found.thread, message, (persisted) => {
    if (persisted) finish();
    else armTaskSettlementDrain(settlement.projectId, TASK_SETTLEMENT_CLAIM_LEASE_MS);
  })) {
    sayChatFault(found.project.id, found.thread.id, 'A task settled but its wake could not start a turn. Press RETRY or send any message to continue the loop.');
    armTaskSettlementDrain(settlement.projectId, BUSY_WAIT_MS);
    return 'retry';
  }
  return 'claimed';
}

/** Main-window gate and per-project drain order, exported for the two-webview
 *  contract test. */
export function drainTaskSettlementsForCurrentWindow(projectId: string): Promise<void> {
  if (isChildWindow()) return Promise.resolve();
  const before = settlementDrainTails.get(projectId) ?? Promise.resolve();
  const run = before.then(async () => {
    if (!settlementReconciledProjects.has(projectId)) {
      await reconcileTaskSettlementEvents(projectId);
      settlementReconciledProjects.add(projectId);
    }
    await drainTaskSettlements(projectId, {
      window: 'main',
      by: settlementConsumerId,
      deliverReport: deliverTaskSettlementReport,
      continueWake: continueTaskSettlement,
    });
  });
  const tail = run.catch(() => undefined);
  settlementDrainTails.set(projectId, tail);
  void tail.then(() => {
    if (settlementDrainTails.get(projectId) === tail) settlementDrainTails.delete(projectId);
  });
  return run;
}

async function continueLiveTaskWake(wake: TaskWake): Promise<void> {
  const found = await resolveThread(wake.projectId, wake.threadId);
  if (found === null || found.thread.archivedAt) return;
  const message: ChatMessage = {
    ...newChatMessage(wake.projectId, wake.threadId, wake.text, []),
    origin: 'task-loop',
  };
  if (!sendChatTurn(found.project, found.thread, message)) {
    sayChatFault(found.project.id, found.thread.id, 'A task settled but its wake could not start a turn. Press RETRY or send any message to continue the loop.');
  }
}

onTaskWake((wake) => {
  if (wake.settlementId) {
    void drainTaskSettlementsForCurrentWindow(wake.projectId);
    return;
  }
  /* Older in-process callers raise only a live wake. They still run while a
   *  listener is present, but every production terminal event names and
   *  drains its durable settlement row above. */
  void continueLiveTaskWake(wake);
});

function drainKnownTaskSettlements(): void {
  for (const project of useStore.getState().projects) {
    void drainTaskSettlementsForCurrentWindow(project.id);
  }
}

drainKnownTaskSettlements();
/* THE DRAIN IS KEYED ON PROJECT IDS, not on the array's identity. A status flip in any lane makes a new array and
 * used to re-read every project's settlement file; only a project added or removed changes what there is to drain.
 * The sixty second timer stands in for the drains the identity changes used to start by accident, and the task
 * events above still name their own project. */
const projectIdsKey = (projects: readonly { id: string }[]): string => projects.map((p) => p.id).join('\u0001');
useStore.subscribe((state, previous) => {
  if (state.projects === previous.projects) return;
  if (projectIdsKey(state.projects) === projectIdsKey(previous.projects)) return;
  drainKnownTaskSettlements();
});
setInterval(drainKnownTaskSettlements, 60_000);

/**
 * THE LIVE PROJECTION CROSSES THE BRIDGE FROM HERE.
 *
 * It used to be published by an effect in `ProjectChat`, which meant the words
 * arriving in the detached window depended on a chat surface being mounted in
 * the window that was streaming them. That was survivable while the detached
 * window ran its own turns and is not now: the main window runs every turn and
 * its chat is closed for as long as the chat is detached, so a publish that
 * needs a surface would leave the child watching a blank thread.
 *
 * ONLY A LIVE PROJECTION IS PUBLISHED, never its clearing. The run's end is
 * already said twice, by `settled` when there is an answer to point at and by
 * `running` at every end there is, and a third sentence about the same moment
 * is a third thing that can arrive out of order.
 */
useChatStore.subscribe((state, prev) => {
  if (state.live === prev.live || state.live === null) return;
  const turn = selectTurnProjection(state);
  if (turn.kind !== 'streaming' || turn.source === 'remote') return;
  const { threadId, blocks } = turn;
  const record = threadRunners.get(threadId);
  const projectId = record?.projectId;
  const generation = record ? activeDelivery(record.delivery)?.generation : undefined;
  if (projectId == null || generation === undefined) return;
  const sentAt = Date.now();
  void publishDetachedChatViewFact({
    kind: 'live', projectId, threadId, generation,
    anchorMessageId: turn.anchorMessageId,
    blocks,
    ...(turn.at > 0 ? { at: turn.at } : {}),
    sentAt,
  });
});

/** The test seam: a fresh runner between cases, with no timer left armed. */
export function resetChatTurnsForTest(): void {
  for (const record of threadRunners.values()) {
    if (record.sessionTimer !== null) clearTimeout(record.sessionTimer);
    if (record.adoptTimer !== null) clearTimeout(record.adoptTimer);
    if (record.loopStop?.timer !== null && record.loopStop?.timer !== undefined) {
      clearTimeout(record.loopStop.timer);
    }
  }
  threadRunners.clear();
  resetSessionTranscriptForTest();
  if (pumpTimer !== null) clearTimeout(pumpTimer);
  pumpTimer = null;
  pumpDueAt = Infinity;
  for (const timer of settlementRetryTimers.values()) clearTimeout(timer);
  settlementRetryTimers.clear();
  settlementDrainTails.clear();
  settlementReconciledProjects.clear();
}

/** The delivery axes themselves, exposed only so tests can pin runner ownership. */
export function chatDeliveryStateForTest(threadId: string): ThreadDeliveryState | null {
  return threadRunners.get(threadId)?.delivery ?? null;
}

/** Seed one queued row through the same transition used by a real send. */
export function queueChatMessageForTest(
  project: Project,
  thread: ChatThread,
  message: ChatMessage,
): void {
  noteChatThread(project, thread);
  transitionDelivery(thread.id, { kind: 'enqueue', message });
}
