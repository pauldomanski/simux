/* The detached chat protocol belongs to the app, not to a React surface.
 *
 * Child commands ask the main window to act. Main facts tell every view what
 * the owner did. This module owns the native listener, boot URL claim, fact
 * projection, placement routing, retry and teardown. Importing a presentation
 * module therefore installs nothing process wide. App arms this owner after
 * the turn runner has registered its readers.
 */

import { isTauri } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import type {
  ChatArtifact, ChatContentBlock, ChatLoopView, ChatMessage,
} from '../../types/chat';
import type { ThreadWindow } from '../../lib/persistence/chatFiles';
import { loadWindow } from './ChatService';
import { useChatStore } from '../../store/useChatStore';
import { useSurfaceStore } from '../../store/useSurfaceStore';
import {
  DRAFT_ORIGIN, adoptMirroredDraft, answerThreadAnnouncement, setDraftPublisher,
  type MirroredDraft,
} from './draftMirror';
import { noteSharedAccounts, type SharedAccountSeat } from '../../lib/accountShared';
import {
  detachedGroupWindowFor,
  onDetachedChatTabEvent,
  stopDetachedChatTabBridge,
} from '../../lib/detachedChatWindows';

const CHAT_WINDOW_EVENT = 'dmux://chat-window';
export const CHAT_WINDOW_DOM_EVENT = 'dmux-chat-window';
export const DETACHED_PROJECT_QUERY = 'dmux-chat-project';
export const DETACHED_THREAD_QUERY = 'dmux-chat-thread';

export type DetachedChatCommand =
  | { kind: 'thread'; projectId: string; threadId: string }
  | { kind: 'refresh'; projectId: string; threadId: string; asked?: boolean }
  | { kind: 'reattach'; projectId: string; standing: boolean }
  | { kind: 'detach-again'; projectId: string }
  | { kind: 'placement-destroyed'; projectId: string }
  | { kind: 'send'; projectId: string; threadId: string; message: ChatMessage }
  | { kind: 'queue-drop'; projectId: string; threadId: string; messageId: string }
  | { kind: 'queue-push'; projectId: string; threadId: string }
  | { kind: 'retry'; projectId: string; threadId: string }
  | { kind: 'stop-loop'; projectId: string; threadId: string }
  | { kind: 'stop'; projectId: string; threadId: string; generation: number }
  /** A detached window asks the main window to send the account trouble set now (it opened after the last change). */
  | { kind: 'accounts-ask' };

export type DetachedChatViewFact =
  | { kind: 'loop'; projectId: string; threadId: string; state: ChatLoopView }
  | {
    kind: 'live';
    projectId: string;
    threadId: string;
    generation: number;
    anchorMessageId?: string;
    blocks: ChatContentBlock[];
    at?: number;
    sentAt?: number;
  }
  | {
    kind: 'settled';
    projectId: string;
    threadId: string;
    messageId: string;
    /** Present only when this settled turn delivered confirmed artifacts. */
    artifacts?: ChatArtifact[];
    /** Recovery republishes the durable fact for lists, never as a new arrival. */
    recovered?: true;
    at?: number;
    sentAt?: number;
  }
  | {
    kind: 'running';
    projectId: string;
    running: boolean;
    threadId: string;
    generation: number;
    at?: number;
    sentAt?: number;
  }
  | {
    kind: 'stop-requested';
    projectId: string;
    threadId: string;
    generation: number;
    at?: number;
    sentAt?: number;
  }
  | {
    kind: 'queue';
    projectId: string;
    threadId: string;
    messages: ChatMessage[];
    held?: string | null;
  }
  | { kind: 'fault'; projectId: string; threadId: string; detail: string | null }
  /** The lanes with account trouble in the main window, and of which kind: sent whenever the set changes, so a
   *  detached window, which has no pane to read, draws the same red and the same slim line. Empty clears. */
  | { kind: 'accounts'; seats: SharedAccountSeat[] }
  | { kind: 'wrote'; projectId: string; threadId: string }
  /** One thread's unsent draft, from the window it was edited in, with the
   *  time of that edit. Every window keeps the newest. See draftMirror. */
  | {
    kind: 'draft';
    projectId: string;
    threadId: string;
    origin: string;
    at: number;
    draft: MirroredDraft;
  };

export type ChatWindowEvent = DetachedChatCommand | DetachedChatViewFact;

const COMMAND_KINDS: Readonly<Record<DetachedChatCommand['kind'], true>> = {
  thread: true,
  refresh: true,
  reattach: true,
  'detach-again': true,
  'placement-destroyed': true,
  send: true,
  'queue-drop': true,
  'queue-push': true,
  retry: true,
  'stop-loop': true,
  stop: true,
  'accounts-ask': true,
};

function isCommand(event: ChatWindowEvent): event is DetachedChatCommand {
  return Object.hasOwn(COMMAND_KINDS, event.kind);
}

/** A stable native label derived only from the configured project id. */
export function detachedChatLabel(projectId: string): string {
  return `chat-${projectId.replace(/[^a-zA-Z0-9_:/-]/g, '-')}`;
}

export function detachedProjectFromSearch(search: string): string | null {
  const value = new URLSearchParams(search).get(DETACHED_PROJECT_QUERY)?.trim() ?? '';
  return value || null;
}

let forcedWindowProject: string | null | undefined;

export function nativeDetachedProject(): string | null {
  if (forcedWindowProject !== undefined) return forcedWindowProject;
  return typeof window === 'undefined' ? null : detachedProjectFromSearch(window.location.search);
}

/** A test may give two module instances different window identities. */
export function noteNativeDetachedProjectForTest(projectId: string | null): void {
  forcedWindowProject = projectId;
}

export function holdNativeDetachedSurface(projectId: string): () => void {
  const hold = (): void => {
    const shown = useSurfaceStore.getState().surface;
    if (shown.kind === 'chat' && (
      shown.projectId === projectId
      || detachedGroupWindowFor(shown.projectId) === getCurrentWebviewWindow().label
    )) return;
    useSurfaceStore.getState().setSurface({ kind: 'chat', projectId });
  };
  hold();
  return useSurfaceStore.subscribe(hold);
}

const shownThread = new Map<string, string>();

export function noteShownThread(projectId: string, threadId: string | null): void {
  if (threadId === null) shownThread.delete(projectId);
  else shownThread.set(projectId, threadId);
}

export function shownThreadFor(projectId: string): string | null {
  return shownThread.get(projectId) ?? null;
}

export async function confirmSettledArrival(
  event: Extract<DetachedChatViewFact, { kind: 'settled' }>,
  read: typeof loadWindow = loadWindow,
): Promise<boolean | Extract<ThreadWindow, { kind: 'refused' }>> {
  const windowRead = await read(event.projectId, event.threadId);
  if (windowRead.kind === 'refused') return windowRead;
  if (!windowRead.messages.some((message) => message.id === event.messageId)) return false;
  const shown = useSurfaceStore.getState().surface;
  const watching = shown.kind === 'chat' && shown.projectId === event.projectId;
  if (watching) useChatStore.getState().clearUnseen(event.projectId);
  const reading = watching && (
    shownThreadFor(event.projectId)
    ?? useChatStore.getState().threadByProject[event.projectId]
  ) === event.threadId;
  useChatStore.getState().recordArrival({
    messageId: event.messageId,
    projectId: event.projectId,
    threadId: event.threadId,
    projectAcknowledged: watching,
    threadAcknowledged: reading,
  });
  return true;
}

const commandReaders = new Set<(event: DetachedChatCommand) => void>();
const factReaders = new Set<(event: DetachedChatViewFact) => void>();
const goneReaders = new Set<(projectId: string) => void>();

export function onDetachedChatCommand(read: (event: DetachedChatCommand) => void): () => void {
  commandReaders.add(read);
  return () => { commandReaders.delete(read); };
}

export function onDetachedChatViewFact(read: (event: DetachedChatViewFact) => void): () => void {
  factReaders.add(read);
  return () => { factReaders.delete(read); };
}

export function onDetachedChatGone(read: (projectId: string) => void): () => void {
  goneReaders.add(read);
  return () => { goneReaders.delete(read); };
}

export function noteDetachedChatGone(projectId: string): void {
  useChatStore.getState().transitionDetachedPlacement(projectId, { kind: 'destroyed' });
  goneReaders.forEach((read) => read(projectId));
}

async function deliverToView(event: ChatWindowEvent): Promise<void> {
  if (event.kind === 'settled' && await confirmSettledArrival(event) === false) return;
  if (event.kind === 'accounts') {
    /* Only a detached window keeps it: the main window reads its own snapshot, and the emit reaches it as well. */
    if (nativeDetachedProject() !== null) noteSharedAccounts(event.seats);
    return;
  }
  if (event.kind === 'thread') {
    useChatStore.getState().setThread(event.projectId, event.threadId);
    /* A window is now on this thread: hand it the draft this one holds. */
    answerThreadAnnouncement(event.projectId, event.threadId);
  } else if (event.kind === 'draft') {
    adoptMirroredDraft(event.origin, event.threadId, event.draft, event.at);
  } else if (event.kind === 'reattach') {
    useChatStore.getState().transitionDetachedPlacement(event.projectId, {
      kind: 'reattach', standing: event.standing,
    });
    useSurfaceStore.getState().setSurface({ kind: 'chat', projectId: event.projectId });
  } else if (event.kind === 'detach-again') {
    useChatStore.getState().transitionDetachedPlacement(event.projectId, { kind: 'detach-again' });
  } else if (event.kind === 'placement-destroyed') {
    noteDetachedChatGone(event.projectId);
  }
  window.dispatchEvent(new CustomEvent<ChatWindowEvent>(CHAT_WINDOW_DOM_EVENT, {
    detail: event,
  }));
}

function receive(event: ChatWindowEvent): void {
  if (isCommand(event)) commandReaders.forEach((read) => read(event));
  else factReaders.forEach((read) => read(event));
  void deliverToView(event);
}

const readyWithoutProtocol = Promise.resolve();
let listenerReady: Promise<void> | null = null;
let listenerUnlisten: (() => void) | null = null;
let listenerGeneration = 0;
let groupReady: Promise<void> | null = null;
let groupUnlisten: (() => void) | null = null;
let groupGeneration = 0;
let protocolReady: Promise<void> | null = null;
let bootProject: string | null = null;
let bootRelease: (() => void) | null = null;

function claimBootUrl(): void {
  const projectId = nativeDetachedProject();
  if (projectId === null || bootProject === projectId) return;
  bootRelease?.();
  bootProject = projectId;
  bootRelease = holdNativeDetachedSurface(projectId);
  useChatStore.getState().transitionDetachedPlacement(projectId, { kind: 'boot-acknowledged' });
  const thread = typeof window === 'undefined'
    ? ''
    : new URLSearchParams(window.location.search).get(DETACHED_THREAD_QUERY)?.trim() ?? '';
  if (thread) useChatStore.getState().setThread(projectId, thread);
}

function ensureWindowListener(): Promise<void> {
  if (!isTauri()) return readyWithoutProtocol;
  if (listenerReady) return listenerReady;
  const generation = ++listenerGeneration;
  const stale = listenerUnlisten;
  listenerUnlisten = null;
  stale?.();
  const ready = listen<ChatWindowEvent>(CHAT_WINDOW_EVENT, ({ payload }) => {
    receive(payload);
  }).then((unlisten) => {
    if (generation !== listenerGeneration) {
      unlisten();
      return;
    }
    listenerUnlisten?.();
    listenerUnlisten = unlisten;
  });
  listenerReady = ready;
  void ready.catch(() => {
    if (listenerReady === ready) listenerReady = null;
  });
  return ready;
}

function ensureGroupPlacementListener(): Promise<void> {
  if (groupReady) return groupReady;
  const generation = ++groupGeneration;
  const ready = onDetachedChatTabEvent((event) => {
    if (event.kind !== 'group-state') return;
    event.projectIds.forEach((projectId) => {
      useChatStore.getState().transitionDetachedPlacement(projectId, { kind: 'boot-acknowledged' });
    });
  }).then((unlisten) => {
    if (generation !== groupGeneration) {
      unlisten();
      return;
    }
    groupUnlisten?.();
    groupUnlisten = unlisten;
  });
  groupReady = ready;
  void ready.catch(() => {
    if (groupReady === ready) groupReady = null;
  });
  return ready;
}

export function ensureDetachedChatProtocol(): Promise<void> {
  claimBootUrl();
  if (!isTauri()) return readyWithoutProtocol;
  if (protocolReady) return protocolReady;
  const ready = Promise.all([ensureWindowListener(), ensureGroupPlacementListener()])
    .then(() => undefined);
  protocolReady = ready;
  void ready.catch(() => {
    if (protocolReady === ready) protocolReady = null;
  });
  return ready;
}

export function startDetachedChatProtocol(): void {
  void ensureDetachedChatProtocol().catch(() => undefined);
}

export function stopDetachedChatProtocol(): void {
  protocolReady = null;
  listenerGeneration += 1;
  listenerReady = null;
  const stopListener = listenerUnlisten;
  listenerUnlisten = null;
  stopListener?.();

  groupGeneration += 1;
  groupReady = null;
  const stopGroup = groupUnlisten;
  groupUnlisten = null;
  stopGroup?.();
  stopDetachedChatTabBridge();

  bootRelease?.();
  bootRelease = null;
  bootProject = null;
}

async function publish(event: ChatWindowEvent): Promise<void> {
  if (!isTauri()) return;
  await ensureDetachedChatProtocol();
  await emit(CHAT_WINDOW_EVENT, event);
}

/* The draft mirror publishes through this bus, handed in rather than imported
 * so the two modules cannot form a cycle. Outside Tauri `publish` is a no-op. */
setDraftPublisher((projectId, threadId, draft, at) => {
  void publish({ kind: 'draft', projectId, threadId, origin: DRAFT_ORIGIN, at, draft })
    .catch(() => undefined);
});

export function publishDetachedChatCommand(event: DetachedChatCommand): Promise<void> {
  return publish(event);
}

export function publishDetachedChatViewFact(event: DetachedChatViewFact): Promise<void> {
  return publish(event);
}

/** Compatibility door for test harnesses that inject either protocol half. */
export function publishChatWindowEvent(event: ChatWindowEvent): Promise<void> {
  return publish(event);
}
