/* Chat's presentation state, and nothing else.
 *
 * CHAT_WIRING step B8: this store is a PROJECTION over ChatService. It holds
 * what the chat surface needs to draw itself between renders and across
 * surface switches: which thread each project is looking at, the unsent
 * draft per thread, the run state of the one stream that can be in flight,
 * and whether the thread popover is up.
 *
 * NO CHAT DATA LIVES HERE. Messages and thread rows belong to ChatService
 * and its files; none of this store survives a restart, and none of it
 * should: CHAT_DATA section 5 lists the stream in flight, the composer's
 * focus and the popover state as never persisted. A draft dies with the run
 * today; making drafts durable would be a deliberate later act, not a side
 * effect of this store.
 */

import { create } from 'zustand';
import type {
  ChatContentBlock, ChatMessage, ChatReference, ChatRunState,
} from '../types/chat';
import type { ProjectSurfaceKind } from '../types/surfaces';
import type { RunToken } from '../services/chat/ChatService';

export type DetachedPlacement =
  | { kind: 'none' }
  | { kind: 'opening' }
  | { kind: 'standing'; holdsThread: boolean }
  | { kind: 'closing' };

export type DetachedPlacementTransition =
  | { kind: 'detach-requested' }
  | { kind: 'window-created' }
  | { kind: 'boot-acknowledged' }
  | { kind: 'reattach'; standing: boolean }
  | { kind: 'detach-again' }
  | { kind: 'destroy-requested' }
  | { kind: 'destroyed' }
  | { kind: 'create-failed' };

const NO_DETACHED_PLACEMENT: DetachedPlacement = { kind: 'none' };

export interface DraftAttachmentFacts {
  /** Which numbered screenshot this is, or null for a named file. */
  shot: number | null;
  /** The local file used for a thumbnail, or null when there is no local copy. */
  local: string | null;
}

interface DraftAttachmentBase {
  /** Stable within this thread while one intake owns the row. */
  key: string;
  label: string;
  thumb: string | null;
}

export type DraftAttachment = DraftAttachmentBase & (
  | { kind: 'pending' }
  | { kind: 'uploading'; operation: string }
  | { kind: 'ready'; reference: ChatReference; facts: DraftAttachmentFacts }
  | { kind: 'failed'; detail: string }
);

export interface ComposerDraftState {
  text: string;
  references: ChatReference[];
  attachments: DraftAttachment[];
  /** The next label for a pasted screenshot, even after an earlier card leaves. */
  nextScreenshot: number;
}

type DraftAttachmentResult =
  | { kind: 'ready'; reference: ChatReference; facts: DraftAttachmentFacts }
  | { kind: 'failed'; detail: string }
  | { kind: 'removed' };

const EMPTY_COMPOSER_DRAFT: ComposerDraftState = {
  text: '', references: [], attachments: [], nextScreenshot: 1,
};

/** Read the complete draft, accepting the old text projection when an older
 * caller wrote it directly. The text key is also the lifetime marker, so test
 * and window reset paths that clear the old projection cannot revive an old
 * attachment record. */
export function composerDraftFor(
  state: Pick<ChatUiState, 'draftByThread' | 'composerDraftByThread'>,
  threadId: string,
): ComposerDraftState {
  if (!(threadId in state.draftByThread)) return EMPTY_COMPOSER_DRAFT;
  const text = state.draftByThread[threadId] ?? '';
  const complete = state.composerDraftByThread[threadId];
  if (complete?.text === text) return complete;
  return { ...EMPTY_COMPOSER_DRAFT, text };
}

function writeComposerDraft(
  state: Pick<ChatUiState, 'draftByThread' | 'composerDraftByThread'>,
  threadId: string,
  draft: ComposerDraftState,
): Pick<ChatUiState, 'draftByThread' | 'composerDraftByThread'> {
  return {
    draftByThread: { ...state.draftByThread, [threadId]: draft.text },
    composerDraftByThread: { ...state.composerDraftByThread, [threadId]: draft },
  };
}

/** One settled message as this webview has observed it. Each acknowledgement
 *  moves only from unknown or owed to acknowledged, so a late copy of the
 *  same bridge event cannot put a mark back after the operator cleared it. */
export interface ChatArrival {
  messageId: string;
  projectId: string;
  threadId: string;
  projectAcknowledged: boolean | null;
  threadAcknowledged: boolean | null;
}

export interface ChatArrivalNotice {
  messageId: string;
  projectId: string;
  threadId: string;
  projectAcknowledged?: boolean;
  threadAcknowledged?: boolean;
}

function mergeAcknowledgement(
  current: boolean | null,
  observed: boolean | undefined,
): boolean | null {
  if (current === true || observed === true) return true;
  if (current === false || observed === false) return false;
  return null;
}

function pendingProjectArrivals(
  arrivals: Record<string, ChatArrival>,
  projectId: string,
): number {
  return Object.values(arrivals).filter((arrival) => (
    arrival.projectId === projectId && arrival.projectAcknowledged === false
  )).length;
}

function threadHasPendingArrival(
  arrivals: Record<string, ChatArrival>,
  projectId: string,
  threadId: string,
): boolean {
  return Object.values(arrivals).some((arrival) => (
    arrival.projectId === projectId
    && arrival.threadId === threadId
    && arrival.threadAcknowledged === false
  ));
}

function projectCountProjection(
  counts: Record<string, number>,
  arrivals: Record<string, ChatArrival>,
  projectId: string,
): Record<string, number> {
  const count = pendingProjectArrivals(arrivals, projectId);
  if (count > 0) return { ...counts, [projectId]: count };
  if (!(projectId in counts)) return counts;
  const { [projectId]: _seen, ...rest } = counts;
  return rest;
}

function threadMarkProjection(
  marks: Record<string, Record<string, true>>,
  arrivals: Record<string, ChatArrival>,
  projectId: string,
  threadId: string,
): Record<string, Record<string, true>> {
  const held = marks[projectId] ?? {};
  if (threadHasPendingArrival(arrivals, projectId, threadId)) {
    if (held[threadId]) return marks;
    return { ...marks, [projectId]: { ...held, [threadId]: true } };
  }
  if (!held[threadId]) return marks;
  const { [threadId]: _read, ...rest } = held;
  if (Object.keys(rest).length > 0) return { ...marks, [projectId]: rest };
  const { [projectId]: _none, ...others } = marks;
  return others;
}

/** One total transition table owns detached placement. Events that arrive
 *  after their operation has moved on are no-ops rather than stale rewrites. */
export function reduceDetachedPlacement(
  placement: DetachedPlacement,
  transition: DetachedPlacementTransition,
): DetachedPlacement {
  switch (transition.kind) {
    case 'detach-requested':
      return placement.kind === 'none' ? { kind: 'opening' } : placement;
    case 'window-created':
      return placement.kind === 'opening'
        ? { kind: 'standing', holdsThread: true }
        : placement;
    case 'boot-acknowledged':
      return placement.kind === 'closing'
        ? placement
        : { kind: 'standing', holdsThread: true };
    case 'reattach':
      if (transition.standing) return { kind: 'standing', holdsThread: false };
      if (placement.kind === 'standing' || placement.kind === 'closing') {
        return { kind: 'closing' };
      }
      return placement.kind === 'opening' ? NO_DETACHED_PLACEMENT : placement;
    case 'detach-again':
      return { kind: 'standing', holdsThread: true };
    case 'destroy-requested':
      return placement.kind === 'standing' ? { kind: 'closing' } : placement;
    case 'destroyed':
      return NO_DETACHED_PLACEMENT;
    case 'create-failed':
      return placement.kind === 'opening' ? NO_DETACHED_PLACEMENT : placement;
  }
}

export function detachedPlacementIsOpen(placement: DetachedPlacement): boolean {
  return placement.kind === 'standing' || placement.kind === 'closing';
}

export function detachedPlacementHoldsThread(placement: DetachedPlacement): boolean {
  return placement.kind === 'standing' && placement.holdsThread;
}

export type TurnProjection =
  | { kind: 'idle' }
  | {
    kind: 'requested';
    threadId: string;
    projectId?: string;
    token?: RunToken | null;
    source?: 'local' | 'remote';
    requestedAt?: number;
    updatedAt?: number;
  }
  | {
    kind: 'streaming';
    threadId: string;
    anchorMessageId?: string;
    blocks: ChatContentBlock[];
    at: number;
    projectId?: string;
    token?: RunToken | null;
    source?: 'local' | 'remote';
    requestedAt?: number;
    startedAt?: number;
    updatedAt?: number;
  };

export type TurnBridgeTransition =
  | {
    kind: 'running';
    projectId: string;
    running: boolean;
    threadId?: string;
    generation?: number;
    at?: number;
    sentAt?: number;
    receivedAt?: number;
  }
  | {
    kind: 'live';
    projectId: string;
    threadId: string;
    generation?: number;
    anchorMessageId?: string;
    blocks: ChatContentBlock[];
    at?: number;
    sentAt?: number;
    receivedAt?: number;
  }
  | {
    kind: 'settled';
    projectId: string;
    threadId: string;
    at?: number;
    sentAt?: number;
    receivedAt?: number;
  };

const IDLE_TURN: TurnProjection = { kind: 'idle' };

function sameBlocks(a: ChatContentBlock[], b: ChatContentBlock[]): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

function transitionAt(event: TurnBridgeTransition): number {
  return event.sentAt ?? event.receivedAt ?? event.at ?? 0;
}

/** Fold one bridge fact into the turn. A live projection may arrive before
 * its running fact, and an older replay may never move a newer projection. */
export function reduceTurnProjection(
  state: TurnProjection,
  event: TurnBridgeTransition,
): TurnProjection {
  if (state.kind !== 'idle' && state.source === 'local') return state;
  const orderAt = transitionAt(event);
  const stateAt = state.kind === 'idle' ? 0 : state.updatedAt ?? ('at' in state ? state.at : 0);
  if (orderAt > 0 && stateAt > orderAt) return state;
  if (state.kind !== 'idle' && state.projectId && state.projectId !== event.projectId) return state;
  if (event.kind === 'running') {
    if (!event.running) {
      if (state.kind === 'idle' || (state.projectId && state.projectId !== event.projectId)) return state;
      return IDLE_TURN;
    }
    if (!event.threadId) return state;
    if (state.kind === 'streaming' && state.threadId === event.threadId) return state;
    if (state.kind === 'requested'
      && state.threadId === event.threadId
      && state.projectId === event.projectId) return state;
    return {
      kind: 'requested',
      projectId: event.projectId,
      threadId: event.threadId,
      token: null,
      source: 'remote',
      requestedAt: orderAt,
      updatedAt: orderAt,
    };
  }
  if (event.kind === 'settled') {
    if (state.kind === 'idle' || state.threadId !== event.threadId) return state;
    return IDLE_TURN;
  }
  if (state.kind === 'streaming'
    && state.threadId === event.threadId
    && sameBlocks(state.blocks, event.blocks)
    && (event.at === undefined || state.at === event.at)) return state;
  const activityAt = event.at ?? orderAt;
  const requestedAt = state.kind !== 'idle' && state.threadId === event.threadId
    ? state.requestedAt ?? orderAt
    : orderAt;
  return {
    kind: 'streaming',
    projectId: event.projectId,
    threadId: event.threadId,
    ...(event.anchorMessageId ? { anchorMessageId: event.anchorMessageId } : {}),
    token: null,
    source: 'remote',
    requestedAt,
    startedAt: state.kind === 'streaming' ? state.startedAt ?? orderAt : orderAt,
    updatedAt: orderAt,
    blocks: event.blocks,
    at: activityAt,
  };
}

/** Derive the old runner slots into the same shape for compatibility tests
 * and old adapters while production readers consume the store projection. */
export function runnerTurnProjection(
  run: ChatRunState,
  live: { threadId: string; blocks: ChatContentBlock[] } | null,
  liveAt: number | null,
): TurnProjection {
  if (run.kind === 'idle') return IDLE_TURN;
  if (live?.threadId === run.threadId && run.kind === 'streaming') {
    return {
      kind: 'streaming',
      threadId: run.threadId,
      ...(run.anchorMessageId ? { anchorMessageId: run.anchorMessageId } : {}),
      blocks: live.blocks,
      at: liveAt ?? 0,
    };
  }
  return { kind: 'requested', threadId: run.threadId };
}

export function turnProjectionView(
  projection: TurnProjection,
  threadId: string | null,
): { running: boolean; runElsewhere: boolean; queueing: boolean } {
  const running = projection.kind !== 'idle' && projection.threadId === threadId;
  const runElsewhere = projection.kind !== 'idle' && !running;
  return { running, runElsewhere, queueing: running || runElsewhere };
}

export interface ChatUiState {
  /** The thread each project's chat surface is on. Absent means the newest
   *  thread when the surface next opens, which is the honest default for a
   *  projection: the service's index order decides, not a stale copy. */
  threadByProject: Record<string, string>;
  /** Compatibility projection of the unsent text. Complete composer state is
   *  owned by composerDraftByThread, and both maps remain session local. */
  draftByThread: Record<string, string>;
  /** One complete unsent composer per thread. Attachments stay with the thread
   *  through a surface move, and operations can settle only their own row. */
  composerDraftByThread: Record<string, ComposerDraftState>;
  /** The one authoritative turn in this webview. Local writes are token
   * fenced and bridge writes are time fenced before this value changes. */
  turn: TurnProjection;
  /** The newest accepted turn transition, including a settled tombstone. */
  turnBridgeAt: number;
  /** The one run that can be in flight. `requested` is not `streaming`;
   *  the shapes are chat.ts's own. */
  run: ChatRunState;
  /**
   * WHOSE run the slot currently belongs to (RUNLAWS, r18 P1 two): the
   * registry's opaque token, adopted at acquisition through `beginRun`.
   * Every later mutation of the run or live slots carries a token and is a
   * NO-OP unless it matches, so a finishing run whose slot was taken over
   * can never clear a newer run's stream or re-enable the composer under
   * it. Null exactly while the run is idle.
   */
  runToken: RunToken | null;
  /**
   * The live turn's folded blocks, published by the run loop as it streams
   * so the surface draws exactly what the settled message will carry, one
   * fold in one place (stream.ts). IN MEMORY ONLY, like the run itself:
   * CHAT_DATA section 5 keeps the stream in flight out of every file.
   * Added with PR D, because a thread that streams visibly (CHAT_SPEC
   * section 5.7) needs the in flight text somewhere presentation can read.
   */
  live: { threadId: string; blocks: ChatContentBlock[] } | null;
  

  liveAt: number | null;
  /** The thread popover, open or not. One popover, one flag. */
  threadPopover: boolean;
  

  unseenByProject: Record<string, number>;

  /** The session local identity ledger behind both unseen projections. A
   *  direct settle and every bridge copy converge on this message id inside
   *  this webview; another webview owns its own copy of the store and ledger. */
  arrivalsByMessage: Record<string, ChatArrival>;

  

  unseenThreadsByProject: Record<string, Record<string, true>>;
  /** One placement fact for each detached chat. The rail and both chat windows
   *  derive their readings from this map, so an asynchronous shell operation
   *  cannot expose one answer to the door and another to the chat surface. */
  detachedPlacementByProject: Record<string, Exclude<DetachedPlacement, { kind: 'none' }>>;

  

  queuedByThread: Record<string, ChatMessage[]>;

  /**
   * THE MAIN WINDOW'S QUEUE, AS THE DETACHED WINDOW SEES IT.
   *
   * There is one queue for a thread and it belongs to the window that will send
   * it, which since 2026-08-25 is always the main one: a turn that is never in
   * the detached window cannot die with it. So the detached window DRAWS from
   * here and writes nothing to it. Its own EDIT and REMOVE cross the chat window
   * bridge, act on `queuedByThread` over there, and come back as a fresh mirror.
   *
   * IT IS A SEPARATE MAP RATHER THAN A WRITE INTO THE PROJECTION ABOVE,
   * deliberately. The pump reads only its runner record. A mirror written into
   * the main projection would still give surfaces two claimed authorities for
   * one list, and the one thing this arrangement exists to prevent is two
   * windows sending the same message.
   *
   * The main window keeps no mirror: its runner holds the real queue. Runtime
   * only, like everything else here.
   */
  mirrorQueueByThread: Record<string, ChatMessage[]>;

  

  queueHoldByThread: Record<string, string>;

  /**
   * WHOSE CHAT IS ANSWERING RIGHT NOW, by project.
   *
   * The rail's chat indicator has two different things to say and one dot to
   * say them with: an answer is being written (thinking), and an answer is
   * waiting to be read (unread). `unseenByProject` above is the second. This
   * is the first, and it is keyed by project because that is what the rail
   * draws; the `run` slot beside it is keyed by nothing, because only one
   * turn flies at a time and the surface asks it about a thread.
   *
   * IT IS WRITTEN AT THE RUN'S TWO EDGES and nowhere else: true when a turn
   * actually leaves for a seat, whether the operator pressed Enter or the
   * queue released it, and false on every end that settles, which is an
   * answer, an error, a cancel, and a stream that closed without a final
   * event. Anything less than every end leaves a dot spinning over a chat
   * that finished, which is the failure this is most likely to have.
   *
   * Runtime only, like the rest of this store.
   */
  runningByProject: Record<string, boolean>;

  /** STOP requests the window running this generation accepted. A detached
   * surface uses this owner fact, never its own attempted bridge write, to say
   * DMUX asked the seat to stop. */
  stopRequestedByThread: Record<string, number>;

  /** A human turn the runner has accepted but the thread file has not shown
   *  yet, per thread. It is drawn as an ordinary turn from the instant Send
   *  takes it, and it goes when the file's own read carries the message. In
   *  the store rather than in the surface for the same reason as the queue:
   *  the send outlives the composer that made it. */
  echoByThread: Record<string, ChatMessage[]>;

  /** WHAT THE LAST TURN ON THIS THREAD DIED OF, app side, per thread.
   *
   * The thread file may be the very thing that could not be written, so this
   * fault cannot land there and is drawn at the composer in the platform's
   * own words (FAULT 6). It is keyed by thread and kept in the store so that
   * closing the chat and opening it again still shows what happened, rather
   * than losing the only account of it with the component. */
  faultByThread: Record<string, string>;

  /** A count that moves every time the runner writes to a thread file. The
   *  surface reloads its window on it, so an answer, a sentence or a pushed
   *  batch reaches the screen without the surface having to own the run that
   *  produced it. */
  chatTick: number;

  setThread: (projectId: string, threadId: string) => void;
  /** Draw this human turn now; the file will carry it in a moment. */
  noteEcho: (threadId: string, message: ChatMessage) => void;
  dropEcho: (threadId: string, messageId: string) => void;
  /** What the last turn died of, or null when it was healthy. */
  noteChatFault: (threadId: string, detail: string | null) => void;
  /** The runner wrote to a thread file: every surface should read again. */
  noteChatSettled: () => void;
  /** A turn left for a seat, or ended. Both edges, by project. Written by the
   *  runner, and by the bridge in every other webview. Every end writes false:
   *  an answer, an error, a cancel, and a stream that closed without a final
   *  event. */
  noteTurnRunning: (projectId: string, running: boolean) => void;
  acceptStopRequest: (threadId: string, generation: number) => void;
  clearStopRequest: (threadId: string, generation: number) => void;
  /** Replace the runner's queue projection for one thread. */
  projectQueued: (threadId: string, messages: ChatMessage[]) => void;
  /** The main window said what this thread's queue is. Written only in a
   *  detached window, and it replaces the thread's rows whole, so a mirror that
   *  ever drifted is corrected by the next word from the window that owns it. */
  noteQueueMirror: (threadId: string, messages: ChatMessage[]) => void;
  /** Why this thread's queue is standing still, or null when nothing holds
   *  it. Written by the runner in the window that owns the queue, and by the
   *  bridge in the window that draws a copy of it. */
  noteQueueHold: (threadId: string, detail: string | null) => void;
  setDraft: (threadId: string, text: string) => void;
  clearDraft: (threadId: string) => void;
  replaceComposerDraft: (threadId: string, draft: ComposerDraftState) => void;
  clearComposerDraft: (threadId: string) => void;
  addDraftReference: (threadId: string, reference: ChatReference) => void;
  removeDraftReference: (threadId: string, reference: ChatReference) => void;
  queueDraftAttachments: (
    threadId: string,
    attachments: Array<DraftAttachmentBase & { kind: 'pending' }>,
  ) => void;
  addReadyDraftAttachment: (
    threadId: string,
    attachment: DraftAttachmentBase & {
      kind: 'ready'; reference: ChatReference; facts: DraftAttachmentFacts;
    },
  ) => void;
  beginDraftAttachment: (threadId: string, key: string, operation: string) => boolean;
  finishDraftAttachment: (
    threadId: string,
    key: string,
    operation: string,
    result: DraftAttachmentResult,
  ) => boolean;
  removeDraftAttachment: (threadId: string, key: string) => void;
  reserveDraftScreenshot: (threadId: string) => number;
  /** Adopt a fresh acquisition: the registry minted this token a moment
   *  ago, and from here every mutation must present it. */
  beginRun: (token: RunToken, run: ChatRunState) => void;
  setRun: (token: RunToken, run: ChatRunState) => void;
  setLive: (token: RunToken, threadId: string, blocks: ChatContentBlock[]) => void;
  clearLive: (token: RunToken) => void;
  /** The run's own settling: idle, live cleared, token released, in one
   *  write, and only for the token that owns the slot. */
  endRun: (token: RunToken) => void;
  requestTurn: (token: RunToken, projectId: string, threadId: string, at?: number) => void;
  streamTurn: (token: RunToken, run: ChatRunState, at?: number) => void;
  publishTurn: (token: RunToken, blocks: ChatContentBlock[], at?: number) => void;
  settleTurn: (token: RunToken, at?: number) => void;
  applyTurnBridge: (event: TurnBridgeTransition) => void;
  setThreadPopover: (open: boolean) => void;
  /** Record one message arrival. The two acknowledgements are independent
   *  because opening the workspace and opening its thread are distinct acts. */
  recordArrival: (arrival: ChatArrivalNotice) => void;
  /** Count a legacy caller as a distinct project arrival. New message paths
   *  use recordArrival so their durable message id supplies idempotency. */
  markUnseen: (projectId: string) => void;
  /** The operator is looking: the project's workspace came on screen, or its
   *  door was pressed, and every answer it was holding is now in front of
   *  them. Takes the whole count away, never one of it. */
  clearUnseen: (projectId: string) => void;
  /** One thread holds an answer nobody has opened yet. */
  markThreadUnseen: (projectId: string, threadId: string) => void;
  /** That thread was opened, so its dot goes out. */
  clearThreadUnseen: (projectId: string, threadId: string) => void;
  /** Apply one lifecycle event to this project's detached placement. */
  transitionDetachedPlacement: (
    projectId: string,
    transition: DetachedPlacementTransition,
  ) => void;
}

/**
 * How many of a project's threads are holding an unseen answer.
 *
 * NOTHING DRAWS THIS YET, and the comment that said the rail's workspace door
 * reads it was simply false: that door counts ANSWERS, off `unseenByProject`,
 * and the only reader of the map below is the detached window's rail, which
 * asks per thread rather than for a total. It is kept because the count is the
 * reading a door WOULD draw and the map is already there, and it is exercised
 * by its own test rather than by a caller.
 */
export function unseenThreadCount(
  state: Pick<ChatUiState, 'unseenThreadsByProject'>,
  projectId: string,
): number {
  return Object.keys(state.unseenThreadsByProject[projectId] ?? {}).length;
}

export function detachedPlacementFor(
  state: Pick<ChatUiState, 'detachedPlacementByProject'>,
  projectId: string,
): DetachedPlacement {
  return state.detachedPlacementByProject[projectId] ?? NO_DETACHED_PLACEMENT;
}

export function workspaceIsStanding(
  state: Pick<ChatUiState, 'detachedPlacementByProject'>,
  projectId: string,
): boolean {
  return detachedPlacementIsOpen(detachedPlacementFor(state, projectId));
}

let legacyArrival = 0;

export const useChatStore = create<ChatUiState>((set) => ({
  threadByProject: {},
  draftByThread: {},
  composerDraftByThread: {},
  turn: IDLE_TURN,
  turnBridgeAt: 0,
  run: { kind: 'idle' },
  runToken: null,
  live: null,
  liveAt: null,
  threadPopover: false,
  unseenByProject: {},
  arrivalsByMessage: {},
  unseenThreadsByProject: {},
  detachedPlacementByProject: {},
  queuedByThread: {},
  mirrorQueueByThread: {},
  queueHoldByThread: {},
  runningByProject: {},
  stopRequestedByThread: {},
  echoByThread: {},
  faultByThread: {},
  chatTick: 0,

  noteEcho: (threadId, message) => set((s) => ({
    echoByThread: {
      ...s.echoByThread,
      [threadId]: [
        ...(s.echoByThread[threadId] ?? []).filter((row) => row.id !== message.id),
        message,
      ],
    },
  })),

  dropEcho: (threadId, messageId) => set((s) => {
    const rest = (s.echoByThread[threadId] ?? []).filter((row) => row.id !== messageId);
    if (rest.length > 0) return { echoByThread: { ...s.echoByThread, [threadId]: rest } };
    const { [threadId]: _gone, ...others } = s.echoByThread;
    return { echoByThread: others };
  }),

  noteChatFault: (threadId, detail) => set((s) => {
    if (detail !== null) return { faultByThread: { ...s.faultByThread, [threadId]: detail } };
    if (!(threadId in s.faultByThread)) return {};
    const { [threadId]: _gone, ...others } = s.faultByThread;
    return { faultByThread: others };
  }),

  noteChatSettled: () => set((s) => ({ chatTick: s.chatTick + 1 })),

  /* The value is WRITTEN, both ways, because this map's shape is shared with
   * two other rounds and a reader of it should never have to tell an absent key
   * from a false one. A write that changes nothing returns nothing, so a
   * settled turn announced twice re-renders no one. */
  noteTurnRunning: (projectId, running) => set((s) => (
    (s.runningByProject[projectId] ?? false) === running
      ? {}
      : { runningByProject: { ...s.runningByProject, [projectId]: running } }
  )),

  acceptStopRequest: (threadId, generation) => set((s) => (
    s.stopRequestedByThread[threadId] === generation
      ? {}
      : {
        stopRequestedByThread: {
          ...s.stopRequestedByThread,
          [threadId]: generation,
        },
      }
  )),

  clearStopRequest: (threadId, generation) => set((s) => {
    if (s.stopRequestedByThread[threadId] !== generation) return {};
    const { [threadId]: _cleared, ...remaining } = s.stopRequestedByThread;
    return { stopRequestedByThread: remaining };
  }),

  projectQueued: (threadId, messages) => set((s) => {
    const before = s.queuedByThread[threadId] ?? [];
    if (before.length === messages.length
      && before.every((message, index) => message === messages[index])) return {};
    if (messages.length > 0) {
      return { queuedByThread: { ...s.queuedByThread, [threadId]: messages } };
    }
    if (!(threadId in s.queuedByThread)) return {};
    const { [threadId]: _gone, ...others } = s.queuedByThread;
    return { queuedByThread: others };
  }),

  /* An empty mirror holds NO KEY either, for the reason above: a reader's
   * truthy test on the thread's own row keeps meaning what it means, and a
   * thread whose queue emptied reads the same as one that never had one, which
   * is what an operator sees. */
  noteQueueMirror: (threadId, messages) => set((s) => {
    if (messages.length > 0) {
      return { mirrorQueueByThread: { ...s.mirrorQueueByThread, [threadId]: messages } };
    }
    if (!(threadId in s.mirrorQueueByThread)) return {};
    const { [threadId]: _gone, ...others } = s.mirrorQueueByThread;
    return { mirrorQueueByThread: others };
  }),

  /* The same absent-key rule as the two maps above, for the same reason: a
   * thread whose hold was lifted must read exactly like a thread that never
   * had one. */
  noteQueueHold: (threadId, detail) => set((s) => {
    if (detail !== null) {
      if (s.queueHoldByThread[threadId] === detail) return {};
      return { queueHoldByThread: { ...s.queueHoldByThread, [threadId]: detail } };
    }
    if (!(threadId in s.queueHoldByThread)) return {};
    const { [threadId]: _gone, ...others } = s.queueHoldByThread;
    return { queueHoldByThread: others };
  }),

  setThread: (projectId, threadId) => set((s) => ({
    threadByProject: { ...s.threadByProject, [projectId]: threadId },
  })),

  setDraft: (threadId, text) => set((s) => writeComposerDraft(s, threadId, {
    ...composerDraftFor(s, threadId), text,
  })),

  clearDraft: (threadId) => set((s) => {
    const held = composerDraftFor(s, threadId);
    return writeComposerDraft(s, threadId, { ...held, text: '' });
  }),

  replaceComposerDraft: (threadId, draft) => set((s) => writeComposerDraft(s, threadId, {
    ...draft,
    references: [...draft.references],
    attachments: [...draft.attachments],
  })),

  clearComposerDraft: (threadId) => set((s) => {
    const { [threadId]: _text, ...draftByThread } = s.draftByThread;
    const { [threadId]: _complete, ...composerDraftByThread } = s.composerDraftByThread;
    return { draftByThread, composerDraftByThread };
  }),

  addDraftReference: (threadId, reference) => set((s) => {
    const draft = composerDraftFor(s, threadId);
    if (draft.references.some((held) => held.kind === reference.kind && held.id === reference.id)) return {};
    return writeComposerDraft(s, threadId, {
      ...draft, references: [...draft.references, reference],
    });
  }),

  removeDraftReference: (threadId, reference) => set((s) => {
    const draft = composerDraftFor(s, threadId);
    const references = draft.references.filter((held) => (
      held.kind !== reference.kind || held.id !== reference.id
    ));
    const attachments = draft.attachments.filter((held) => (
      held.kind !== 'ready'
      || held.reference.kind !== reference.kind
      || held.reference.id !== reference.id
    ));
    if (references.length === draft.references.length
      && attachments.length === draft.attachments.length) return {};
    return writeComposerDraft(s, threadId, { ...draft, references, attachments });
  }),

  queueDraftAttachments: (threadId, attachments) => set((s) => {
    if (attachments.length === 0) return {};
    const draft = composerDraftFor(s, threadId);
    const keys = new Set(attachments.map((attachment) => attachment.key));
    return writeComposerDraft(s, threadId, {
      ...draft,
      attachments: [
        ...draft.attachments.filter((attachment) => !keys.has(attachment.key)),
        ...attachments,
      ],
    });
  }),

  addReadyDraftAttachment: (threadId, attachment) => set((s) => {
    const draft = composerDraftFor(s, threadId);
    const references = draft.references.some((held) => (
      held.kind === attachment.reference.kind && held.id === attachment.reference.id
    )) ? draft.references : [...draft.references, attachment.reference];
    return writeComposerDraft(s, threadId, {
      ...draft,
      references,
      attachments: [
        ...draft.attachments.filter((held) => held.key !== attachment.key),
        attachment,
      ],
    });
  }),

  beginDraftAttachment: (threadId, key, operation) => {
    let began = false;
    set((s) => {
      const draft = composerDraftFor(s, threadId);
      const at = draft.attachments.findIndex((attachment) => (
        attachment.key === key && attachment.kind === 'pending'
      ));
      if (at === -1) return {};
      const attachments = [...draft.attachments];
      attachments[at] = { ...attachments[at], kind: 'uploading', operation };
      began = true;
      return writeComposerDraft(s, threadId, { ...draft, attachments });
    });
    return began;
  },

  finishDraftAttachment: (threadId, key, operation, result) => {
    let finished = false;
    set((s) => {
      const draft = composerDraftFor(s, threadId);
      const at = draft.attachments.findIndex((attachment) => (
        attachment.key === key
        && attachment.kind === 'uploading'
        && attachment.operation === operation
      ));
      if (at === -1) return {};
      const before = draft.attachments[at];
      const attachments = [...draft.attachments];
      let references = draft.references;
      if (result.kind === 'removed') attachments.splice(at, 1);
      else if (result.kind === 'failed') {
        attachments[at] = {
          key: before.key, label: before.label, thumb: before.thumb,
          kind: 'failed', detail: result.detail,
        };
      } else {
        attachments[at] = {
          key: before.key, label: before.label, thumb: before.thumb,
          kind: 'ready', reference: result.reference, facts: result.facts,
        };
        if (!references.some((held) => (
          held.kind === result.reference.kind && held.id === result.reference.id
        ))) references = [...references, result.reference];
      }
      finished = true;
      return writeComposerDraft(s, threadId, { ...draft, references, attachments });
    });
    return finished;
  },

  removeDraftAttachment: (threadId, key) => set((s) => {
    const draft = composerDraftFor(s, threadId);
    const removed = draft.attachments.find((attachment) => attachment.key === key);
    if (!removed) return {};
    const attachments = draft.attachments.filter((attachment) => attachment.key !== key);
    const references = removed.kind === 'ready'
      ? draft.references.filter((reference) => (
        reference.kind !== removed.reference.kind || reference.id !== removed.reference.id
      ))
      : draft.references;
    return writeComposerDraft(s, threadId, { ...draft, references, attachments });
  }),

  reserveDraftScreenshot: (threadId) => {
    let shot = 1;
    set((s) => {
      const draft = composerDraftFor(s, threadId);
      shot = draft.nextScreenshot;
      return writeComposerDraft(s, threadId, {
        ...draft, nextScreenshot: draft.nextScreenshot + 1,
      });
    });
    return shot;
  },

  requestTurn: (token, projectId, threadId, observedAt) => set((s) => {
    const at = observedAt ?? Date.now();
    if (s.turn.kind !== 'idle' && s.turn.source === 'local' && s.turn.token === token) {
      if (s.turn.projectId === projectId) return {};
      const runningByProject = { ...s.runningByProject };
      if (s.turn.projectId !== undefined) delete runningByProject[s.turn.projectId];
      runningByProject[projectId] = true;
      return {
        turn: { ...s.turn, projectId },
        turnBridgeAt: Math.max(s.turnBridgeAt, at),
        runningByProject,
      };
    }
    const runningByProject = { ...s.runningByProject, [projectId]: true };
    if (s.turn.kind !== 'idle' && s.turn.projectId && s.turn.projectId !== projectId) {
      runningByProject[s.turn.projectId] = false;
    }
    return {
      turn: {
        kind: 'requested',
        projectId,
        threadId,
        token,
        source: 'local',
        requestedAt: at,
        updatedAt: at,
      },
      turnBridgeAt: Math.max(s.turnBridgeAt, at),
      run: { kind: 'requested', threadId, at: new Date(at).toISOString() },
      runToken: token,
      live: null,
      liveAt: null,
      runningByProject,
    };
  }),

  streamTurn: (token, run, observedAt) => set((s) => {
    if (s.turn.kind === 'idle' || s.turn.source !== 'local' || s.turn.token !== token) return {};
    if (run.kind !== 'streaming') return {};
    const at = observedAt ?? Date.now();
    if (s.turn.kind === 'streaming') return { run };
    return {
      turn: {
        kind: 'streaming',
        projectId: s.turn.projectId,
        threadId: s.turn.threadId,
        anchorMessageId: run.anchorMessageId ?? token.threadId,
        token,
        source: 'local',
        requestedAt: s.turn.requestedAt,
        startedAt: at,
        updatedAt: at,
        blocks: [],
        at,
      },
      turnBridgeAt: Math.max(s.turnBridgeAt, at),
      run,
    };
  }),

  publishTurn: (token, blocks, observedAt) => set((s) => {
    if (s.turn.kind !== 'streaming' || s.turn.source !== 'local' || s.turn.token !== token) return {};
    const at = observedAt ?? Date.now();
    return {
      turn: {
        kind: 'streaming',
        projectId: s.turn.projectId,
        threadId: s.turn.threadId,
        anchorMessageId: s.turn.anchorMessageId,
        token,
        source: 'local',
        requestedAt: s.turn.requestedAt,
        startedAt: s.turn.kind === 'streaming' ? s.turn.startedAt ?? at : at,
        updatedAt: at,
        blocks,
        at,
      },
      turnBridgeAt: Math.max(s.turnBridgeAt, at),
      live: { threadId: s.turn.threadId, blocks },
      liveAt: at,
    };
  }),

  settleTurn: (token, observedAt) => set((s) => {
    if (s.turn.kind === 'idle' || s.turn.source !== 'local' || s.turn.token !== token) return {};
    const at = observedAt ?? Date.now();
    const runningByProject = s.turn.projectId
      ? { ...s.runningByProject, [s.turn.projectId]: false }
      : s.runningByProject;
    return {
      turn: IDLE_TURN,
      turnBridgeAt: Math.max(s.turnBridgeAt, at),
      run: { kind: 'idle' },
      runToken: null,
      live: null,
      liveAt: null,
      runningByProject,
    };
  }),

  applyTurnBridge: (event) => set((s) => {
    const orderAt = transitionAt(event) || Date.now();
    if (orderAt < s.turnBridgeAt) return {};
    const next = reduceTurnProjection(s.turn, { ...event, receivedAt: orderAt });
    if (next === s.turn && s.turn.kind !== 'idle'
      && s.turn.projectId && s.turn.projectId !== event.projectId) return {};
    const patch: Partial<ChatUiState> = { turnBridgeAt: orderAt };
    if (next !== s.turn) patch.turn = next;
    /* This compatibility map mirrors explicit edge facts only. A live fact
     * can establish the authoritative turn before its running edge arrives,
     * while old subscribers must still observe each edge exactly once. */
    if (event.kind === 'running'
      && s.runningByProject[event.projectId] !== event.running) {
      patch.runningByProject = {
        ...s.runningByProject,
        [event.projectId]: event.running,
      };
    } else if (event.kind === 'settled' && s.runningByProject[event.projectId]) {
      patch.runningByProject = { ...s.runningByProject, [event.projectId]: false };
    }
    return Object.keys(patch).length === 1 && s.turnBridgeAt === orderAt ? {} : patch;
  }),

  /* These names remain for old adapters and tests. Production writers use
   * the explicit turn transitions above, so these slots are projections. */
  beginRun: (token, run) => set({ runToken: token, run }),

  setRun: (token, run) => set((s) => {
    if (s.runToken !== token) return {};
    return { run };
  }),

  setLive: (token, threadId, blocks) => set((s) => {
    if (s.runToken !== token) return {};
    return {
      live: { threadId, blocks },
      liveAt: Date.now(),
    };
  }),

  clearLive: (token) => set((s) => (
    s.runToken === token ? { live: null, liveAt: null } : {}
  )),

  endRun: (token) => set((s) => {
    if (s.runToken !== token) return {};
    return {
      run: { kind: 'idle' },
      live: null,
      liveAt: null,
      runToken: null,
    };
  }),

  setThreadPopover: (open) => set({ threadPopover: open }),

  recordArrival: (notice) => set((s) => {
    const current = s.arrivalsByMessage[notice.messageId];
    /* A message id names one immutable arrival. If a malformed replay gives
     * it another home, the first durable observation remains the authority. */
    if (current
      && (current.projectId !== notice.projectId || current.threadId !== notice.threadId)) return {};
    const next: ChatArrival = {
      messageId: notice.messageId,
      projectId: notice.projectId,
      threadId: notice.threadId,
      projectAcknowledged: mergeAcknowledgement(
        current?.projectAcknowledged ?? null,
        notice.projectAcknowledged,
      ),
      threadAcknowledged: mergeAcknowledgement(
        current?.threadAcknowledged ?? null,
        notice.threadAcknowledged,
      ),
    };
    if (current
      && current.projectAcknowledged === next.projectAcknowledged
      && current.threadAcknowledged === next.threadAcknowledged) return {};
    const arrivalsByMessage = { ...s.arrivalsByMessage, [notice.messageId]: next };
    return {
      arrivalsByMessage,
      ...(notice.projectAcknowledged !== undefined
        || (current !== undefined && current.projectAcknowledged !== null)
        ? {
          unseenByProject: projectCountProjection(
            s.unseenByProject,
            arrivalsByMessage,
            notice.projectId,
          ),
        }
        : {}),
      ...(notice.threadAcknowledged !== undefined
        || (current !== undefined && current.threadAcknowledged !== null)
        ? {
          unseenThreadsByProject: threadMarkProjection(
            s.unseenThreadsByProject,
            arrivalsByMessage,
            notice.projectId,
            notice.threadId,
          ),
        }
        : {}),
    };
  }),

  /* Callers without a message identity still mean one distinct arrival per
   * call. This compatibility seam is not used by settled message delivery. */
  markUnseen: (projectId) => {
    legacyArrival += 1;
    useChatStore.getState().recordArrival({
      messageId: `local-project-arrival-${legacyArrival}`,
      projectId,
      threadId: '',
      projectAcknowledged: false,
    });
  },

  clearUnseen: (projectId) => set((s) => {
    let changed = false;
    const arrivalsByMessage = Object.fromEntries(Object.entries(s.arrivalsByMessage).map(([id, arrival]) => {
      if (arrival.projectId !== projectId || arrival.projectAcknowledged === true) return [id, arrival];
      changed = true;
      return [id, { ...arrival, projectAcknowledged: true }];
    }));
    if (!s.unseenByProject[projectId] && !changed) return {};
    const { [projectId]: _seen, ...rest } = s.unseenByProject;
    return { arrivalsByMessage, unseenByProject: rest };
  }),

  markThreadUnseen: (projectId, threadId) => {
    legacyArrival += 1;
    useChatStore.getState().recordArrival({
      messageId: `local-thread-arrival-${legacyArrival}`,
      projectId,
      threadId,
      threadAcknowledged: false,
    });
  },

  clearThreadUnseen: (projectId, threadId) => set((s) => {
    const held = s.unseenThreadsByProject[projectId];
    let changed = false;
    const arrivalsByMessage = Object.fromEntries(Object.entries(s.arrivalsByMessage).map(([id, arrival]) => {
      if (arrival.projectId !== projectId
        || arrival.threadId !== threadId
        || arrival.threadAcknowledged === true) return [id, arrival];
      changed = true;
      return [id, { ...arrival, threadAcknowledged: true }];
    }));
    if (!held?.[threadId] && !changed) return {};
    return {
      arrivalsByMessage,
      unseenThreadsByProject: threadMarkProjection(
        s.unseenThreadsByProject,
        arrivalsByMessage,
        projectId,
        threadId,
      ),
    };
  }),

  transitionDetachedPlacement: (projectId, transition) => set((s) => {
    const current = detachedPlacementFor(s, projectId);
    const next = reduceDetachedPlacement(current, transition);
    if (
      current.kind === next.kind
      && (current.kind !== 'standing'
        || (next.kind === 'standing' && current.holdsThread === next.holdsThread))
    ) return {};
    if (next.kind === 'none') {
      const { [projectId]: _gone, ...rest } = s.detachedPlacementByProject;
      return { detachedPlacementByProject: rest };
    }
    return {
      detachedPlacementByProject: {
        ...s.detachedPlacementByProject,
        [projectId]: next,
      },
    };
  }),

}));

/**
 * IS THIS PROJECT'S WORKSPACE STANDING IN ITS OWN WINDOW: one fact, for the one
 * control that draws it.
 *
 * Opening is not standing yet. Closing is still standing until the shell
 * confirms the destroy, so every subscriber sees the same physical answer.
 */
export function useWorkspaceStanding(projectId: string): boolean {
  return useChatStore((s) => workspaceIsStanding(s, projectId));
}

let projectedState: ChatUiState | null = null;
let projectedTurn: TurnProjection = IDLE_TURN;

export function selectTurnProjection(state: ChatUiState): TurnProjection {
  if (projectedState === state) return projectedTurn;
  projectedState = state;
  let turn = state.turn;
  if (turn.kind !== 'idle' && turn.source === 'local') {
    if (state.run.kind === 'idle' && state.runToken === null) {
      turn = IDLE_TURN;
    } else if (state.run.kind !== 'idle' && state.run.threadId !== turn.threadId) {
      turn = runnerTurnProjection(state.run, state.live, state.liveAt);
    } else if (state.run.kind === 'streaming' && turn.kind === 'requested') {
      const at = state.liveAt ?? Date.parse(state.run.at);
      turn = {
        ...turn,
        kind: 'streaming',
        anchorMessageId: state.run.anchorMessageId ?? turn.threadId,
        blocks: state.live?.threadId === turn.threadId ? state.live.blocks : [],
        startedAt: at,
        updatedAt: at,
        at,
      };
    } else if (turn.kind === 'requested'
      && state.liveAt !== null
      && state.liveAt !== turn.updatedAt) {
      turn = { ...turn, updatedAt: state.liveAt };
    } else if (turn.kind === 'streaming' && state.liveAt !== null && state.liveAt !== turn.at) {
      turn = {
        ...turn,
        blocks: state.live?.threadId === turn.threadId ? state.live.blocks : turn.blocks,
        updatedAt: state.liveAt,
        at: state.liveAt,
      };
    }
  } else if (turn.kind === 'idle') {
    turn = runnerTurnProjection(state.run, state.live, state.liveAt);
  }
  projectedTurn = turn;
  return turn;
}

export function selectTurnRunning(state: ChatUiState, projectId: string): boolean {
  const turn = selectTurnProjection(state);
  if (turn.kind !== 'idle' && turn.projectId === projectId) return true;
  return state.runningByProject[projectId] ?? false;
}

export function selectTurnLive(
  state: ChatUiState,
  threadId: string,
): ChatContentBlock[] | null {
  const turn = selectTurnProjection(state);
  return turn.kind === 'streaming' && turn.threadId === threadId ? turn.blocks : null;
}

export function selectTurnQuietSince(state: ChatUiState, threadId: string): number | null {
  const turn = selectTurnProjection(state);
  return turn.kind === 'streaming' && turn.threadId === threadId ? turn.at : null;
}

export function selectTurnLocal(state: ChatUiState): boolean {
  const turn = selectTurnProjection(state);
  return turn.kind !== 'idle' && turn.source !== 'remote';
}

export function selectTurnRemote(state: ChatUiState): boolean {
  const turn = selectTurnProjection(state);
  return turn.kind !== 'idle' && turn.source === 'remote';
}

/** Is this project's chat writing an answer right now, wherever its composer
 *  stands and whether or not a chat surface is mounted at all. A hook, so the
 *  rail's dot repaints when the turn starts and when it ends. */
export function useTurnRunning(projectId: string): boolean {
  return useChatStore((s) => selectTurnRunning(s, projectId));
}

/** What the workspace door reads: one value per project, four states. */
export type WorkspaceDoorReading = 'closed' | 'attached' | 'standing' | 'handed';



export function workspaceDoorReading(
  activeSurface: ProjectSurfaceKind | null | undefined,
  standing: boolean,
  holdsChat = true,
): WorkspaceDoorReading {
  if (standing) return holdsChat ? 'standing' : 'handed';
  if (activeSurface === 'chat') return 'attached';
  return 'closed';
}
