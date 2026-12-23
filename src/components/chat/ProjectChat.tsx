


import {
  useCallback, useEffect, useMemo, useReducer, useRef, useState,
  type MouseEvent as ReactMouseEvent, type ReactNode,
} from 'react';
import { isTauri as runningUnderTauri } from '@tauri-apps/api/core';
import {
  appendMessage,
  createThread,
  listThreads,
  loadWindow,
  mintMessageId,
  refreshThreads,
  setThreadArchived,
  setThreadTitle,
  settleThreadIndex,
} from '../../services/chat/ChatService';
import { loadDoc, probeDoc } from '../../lib/doc';
import { warmDelivered } from '../../lib/docPrefetch';
import { loadDocLocalFirst, localFirstChoice } from '../../lib/docLocalFirst';
import { chatDeliveryTarget, chatDoorTarget, doorRefusal, SERVER_COPY_NOTE } from '../../lib/chatDoors';
import {
  chatDocumentReducer,
  cycleViewerTab,
  loadArtifactViewerTab,
  openChatDocuments,
  routeChatLink,
  viewerTabForBody,
  viewerTabForArtifact,
  viewerTabForPath,
  type ArtifactSettlementPlacement,
  type LinkModifiers,
  type ViewerTab,
} from '../../lib/chatWorkspace';
import {
  hasOpenedWork,
  type ArtifactDoor,
  type WorkspacePane,
} from '../../lib/detachedWorkspace';
import { localFilePath } from '../../lib/htmlPage';
import { isWebUrl } from '../../lib/openTarget';
import { openExternal, revealFailed } from '../../lib/reveal';
import { chatWorkspaceFor, projectLane } from '../../lib/lanes';
import { switchBinding } from '../../services/chat/stream';
import {
  adapterFor,
  armPump,
  dropQueuedChatMessage,
  newChatMessage,
  noteChatThread,
  pushQueuedChatTurns,
  retryChatTurn,
  sendChatTurn,
  stopChatLoop,
  stopChatTurn,
} from '../../services/chat/ChatTurns';
import { DEFAULT_WINDOW_TOKENS } from '../../services/context/ContextAssembler';
import { newestHandover, planHandover } from '../../services/chat/ThreadHandover';
import { createTask, listTasks } from '../../services/tasks/TaskService';
import { rearmWatches } from '../../services/tasks/TaskWatch';
import { laneFor } from '../../services/tasks/lane';
import { seatAdapter } from '../../services/providers/SeatAdapter';
import { readSnapshot } from '../../lib/persistence/contextFiles';
import { readChatContext, type ChatContextReading } from './seatBand';
import { laneConfigDir } from '../../lib/laneConfigDir';
import type { ThreadWindow } from '../../lib/persistence/chatFiles';
import {
  reduceTurnProjection,
  runnerTurnProjection,
  selectTurnProjection,
  turnProjectionView,
  useChatStore,
  type TurnProjection,
} from '../../store/useChatStore';
import { useStore } from '../../store/useStore';
import type {
  ChatArtifact, ChatLoopView, ChatReference, ChatThread,
} from '../../types/chat';
import {
  providerRunRefFrom,
  UNSUPPORTED_BINDING_SENTENCE,
  type ProviderBinding,
  type ProviderRunRef,
} from '../../types/providers';
import type { Project } from '../../types/estate';
import dp from '../terminal/DocPane.module.css';
import ps from '../terminal/PaneStage.module.css';
import Plate from '../avatar/Plate';
import ChatComposer from './ChatComposer';
import ChatHeader from './ChatHeader';
import DetachedChat, {
  askWorkspaceMenu,
  closeDetachedChatWindow,
  openDetachedChatWindow,
  reattachDetachedChatWindow,
  transitionDetachedChatPlacement,
  useDetachedChatHoldsThread,
} from './DetachedChat';
import {
  CHAT_WINDOW_DOM_EVENT,
  nativeDetachedProject,
  noteShownThread,
  publishDetachedChatCommand,
  type ChatWindowEvent,
} from '../../services/chat/DetachedChatProtocol';
import TaskComposer, { criteriaFrom, type TaskForm } from './TaskComposer';
import MessageList from './MessageList';
import { ThreadArtifactList } from './WorkspaceThreadRail';
import { openChatProviderDoor } from './ProviderPicker';
import ChatViewer, { ViewerPaneBody, ViewerPaneCopy, ViewerPaneNote } from './ChatViewer';
import css from './ProjectChat.module.css';
import ws from './DetachedWorkspace.module.css';

/** Run one due context refresh after the thread and its queue become idle. */
export function useIdleContextRefresh(
  refreshKey: string | null,
  blocked: boolean,
  refresh: () => void,
): void {
  const refreshRef = useRef(refresh);
  const sent = useRef<string | null>(null);
  refreshRef.current = refresh;
  useEffect(() => {
    if (refreshKey === null || blocked || sent.current === refreshKey) return;
    sent.current = refreshKey;
    refreshRef.current();
  }, [blocked, refreshKey]);
}

/**
 * Does this refusal say the seat has nothing left?
 *
 * THE WORDING IS MEASURED NOW, and the comment this replaces said it was not:
 * "the CLI's own wording for a spent subscription was NOT measured in this
 * round, because measuring it means running a seat to its wall". It does not.
 * The estate has been walking its seats into walls for weeks and every one of
 * those turns is written down. Read 2026-08-28 over 6,852 transcripts in every
 * seat home, 46,906 system rows and 3,335 rows flagged `isApiErrorMessage`,
 * the sentences a spent seat actually produces are these, with their counts:
 *
 *     500  You've hit your session limit - resets 4:30am (UTC)
 *     234  You've reached your Fable 5 limit. Run /usage-credits to continue
 *     198  You've hit your session limit - resets 7pm (UTC) - progress saved
 *     183  You've hit your weekly limit - resets Aug 11, 8am (UTC)
 *     183  You're out of usage credits. Run /usage-credits to keep using
 *      45  Usage limit reached - continuing automatically at 11:20am
 *
 * THE OLD LIST MATCHED THE LAST ONE AND NOTHING ELSE. `usage limit` and
 * `limit reached` catch the 45; `session limit`, `weekly limit`, `Fable 5
 * limit` and `out of usage credits` were all misses, so the most common wall
 * in this estate by a factor of ten walked straight past the test that exists
 * to catch it. That is what a literal phrase list costs when it is written
 * from imagination instead of from the record: it is a bet on wording, and
 * this one lost every line it was not copied from.
 *
 * WHAT IS DELIBERATELY NOT MATCHED, because a wider net is not a better one.
 * `Failed to authenticate: OAuth session expired` is 430 of those rows and is
 * a LOGIN failure, not a spent seat; switching account does not fix it and the
 * door this arms would be the wrong door. It is kept out by matching `session
 * limit` rather than `session`. `Your organization has disabled Claude
 * subscription access` (174) is left out on the same principle: it is real,
 * and it is an entitlement, not an exhausted window. Both are worth their own
 * signal and neither is this one.
 */
export function seatAtItsWall(detail: string): boolean {
  return /no seat with headroom|every seat is spent|usage limit|rate limit|limit reached|session limit|weekly limit|out of usage credits|limit\. run \/usage-credits|^HTTP 429/i
    .test(detail);
}




/** What this chat can see, said truthfully for THIS build (spec section 8):
 *  the context engine assembles the always layers and any file attached, and
 *  PR F moved the task layer from a named absence to a real read, so this
 *  line moved with it. The workspace viewer now carries the project browser
 *  without adding another browser host or profile. */
export const CHAT_SEES_LINE = 'This chat can see the project identity, its instructions and memory, the seat roster, this project\'s tasks, and any file you attach.';
export const ARTIFACT_PLACEMENT_REFUSAL = 'The artifact stays in Artifacts because no eligible document pane is available.';

const EMPTY_CONTEXT: ChatContextReading = {
  usedTokens: 0,
  windowTokens: DEFAULT_WINDOW_TOKENS,
  usedPercentage: 0,
  remainingPercentage: 100,
  compactions: 0,
  source: 'transcript',
};

/* THE ONE ADAPTER THE CHAT'S PATH CARRIES lives with the runner now
 * (services/chat/ChatTurns), because the runner is what starts turns and a
 * queue released with no surface mounted still has to resolve one. This
 * surface asks the same function for the same answer.
 */



function defaultBinding(): ProviderBinding {
  

  return { kind: 'seat', provider: 'seat', model: 'claude-opus-5-5', effort: 'high' };
}

export { reduceTurnProjection, runnerTurnProjection, turnProjectionView };
export type { TurnProjection };

interface Props {
  project: Project;
  /** A thread the selection asked for by id, or undefined for the newest. */
  threadId?: string;
  /** A grouped detached window mounts every chat and hides inactive panels. */
  nativeDetached?: boolean;
  active?: boolean;
  nativeTabStrip?: ReactNode;
  onNativeReattach?: () => void;
}

export default function ProjectChat({
  project,
  threadId: askedThreadId,
  nativeDetached = false,
  active = true,
  nativeTabStrip = null,
  onNativeReattach,
}: Props): JSX.Element {
  const setSettingsOpen = useStore((s) => s.setSettingsOpen);
  const turnProjection = useChatStore(selectTurnProjection);
  const threadByProject = useChatStore((s) => s.threadByProject);
  const setThread = useChatStore((s) => s.setThread);
  const clearUnseen = useChatStore((s) => s.clearUnseen);

  /* MARKING SEEN. This surface on screen IS the operator looking at the
   * project's chat, so mounting it, or moving it to another project, puts
   * that project's unseen answer mark away and the chat door's glow in the
   * rail with it. The other half lives at the settle (stream.ts): a turn
   * only marks while this surface is NOT the one on screen, so the pair
   * never fights over one project. */
  useEffect(() => {
    if (active) clearUnseen(project.id);
  }, [active, project.id, clearUnseen]);

  /* ProjectSurfaceHost keys this component by project, so every local value
   * belongs to exactly one project for the full life of this instance. */
  const [threads, setThreads] = useState<ChatThread[] | null>(null);
  const [window_, setWindow] = useState<ThreadWindow | null>(null);
  const [documents, dispatchDocuments] = useReducer(
    chatDocumentReducer,
    'Untitled',
    openChatDocuments,
  );
  const { viewer, workspace } = documents;
  /* THE OPEN ARTIFACT, for the group's mark: the path in the viewer's active
   * tab while the viewer stands visible. A hidden viewer marks nothing. */
  const openArtifactPath = useMemo(() => {
    if (!viewer.visible) return null;
    const tab = viewer.tabs.find((held) => held.id === viewer.activeId);
    return tab !== undefined && 'path' in tab && typeof tab.path === 'string' ? tab.path : null;
  }, [viewer]);
  const nextDocumentGeneration = useRef(0);
  const openDocument = useCallback((
    tab: ViewerTab,
    door: ArtifactDoor,
    settlement?: ArtifactSettlementPlacement,
  ): number => {
    nextDocumentGeneration.current += 1;
    const generation = nextDocumentGeneration.current;
    dispatchDocuments({
      kind: 'open', tab, door, generation, ...(settlement ? { settlement } : {}),
    });
    return generation;
  }, []);
  const [artifactDeliveries, setArtifactDeliveries] = useState<Array<{
    artifact: ChatArtifact;
    settlement: ArtifactSettlementPlacement;
  }>>([]);
  const acceptedArtifactSettles = useRef(new Set<string>());
  const refusedArtifactSettles = useRef(new Set<string>());
  /* DETACH: the thread stands in its own window (DetachedChat), and the
   * window carries its own register, the donor's default being paper
   * planning beside an ink console. Presentation state, this surface's
   * own: closing the app closes the window. */
  /* WHICH PROJECT THIS WEBVIEW WAS BOOTED FOR, read ONCE. The URL that says so
   * is fixed for the life of a webview, so re-reading it on every render buys
   * nothing, and it costs the one thing a two-window proof needs: an answer
   * that cannot change under a mounted tree while another tree mounts beside
   * it in the same document. */
  const nativeProject = useMemo(() => nativeDetachedProject(), []);
  const nativeWindow = nativeDetached || nativeProject === project.id;
  const nativeRuntime = runningUnderTauri();
  /* WHETHER THIS PROJECT'S WINDOW IS STANDING IS NOT THIS SURFACE'S PRIVATE
   * FACT ANY MORE (2026-08-25). The rail's workspace door opens and destroys
   * the same window the header's DETACH does, so a local flag would have this
   * surface still drawing an attached thread, and a second live composer under
   * it, while the window it belongs to was already up. `useDetachedChatOpen` is
   * the shared fact both controls write through, so both agree by construction
   * and the ONE COMPOSER AT A TIME rule below survives either door.
   *
   * The preview flag is what remains local, and it has to be: outside Tauri
   * there is no window to note, so `previewDetached` is the browser harness's
   * own in-page layer and nothing else reads it. */
  const detachedHoldsThread = useDetachedChatHoldsThread(project.id);
  const [previewDetached, setPreviewDetached] = useState(nativeWindow);
  const detached = nativeWindow || detachedHoldsThread || previewDetached;
  /* WHERE THE WORKSPACE SHELL, AND THEREFORE THE MENU LAYER, IS MOUNTED. The
   * same expression the `DetachedChat` mount below is guarded by, named once
   * so the two cannot drift into disagreeing about which window owns menus. It
   * is read as high as this because the browser doors below stand their menu
   * through it, and a const is not hoisted: a reader defined above its own
   * answer would be a blank menu at the first right click. */
  const menuLayer = detached && (nativeWindow || !nativeRuntime);
  const [chatRegister, setChatRegister] = useState<'ink' | 'paper'>('paper');
  /* THE SECOND WORKSPACE'S TABS AND PANES (v3, 2026-08-25). Chat is a tab in
   * it; the browser, the task board and every delivered object open as more
   * tabs or as panes of the tab that is up. Presentation state, like the
   * register beside it: `documents` above owns each object together with every
   * pane that places it. A pane names the record rather than holding a second
   * copy, and the reducer will not leave either half standing alone. */
  /* RUNTIME ONLY, and nothing writes it to disk. There is no estate contract
   * key for the second workspace's arrangement: the tabs, the splits and which
   * pane holds what live in this state and in nothing else, so quitting the app
   * or mounting another project starts the window at `openChatDocuments`
   * again.
   * That is deliberate for now, not an oversight, and the day it should
   * survive a restart it becomes a contract key with a migration, not a
   * localStorage write. */
  /* RE-ATTACH left this window standing on its other tabs. The card says so
   * and DETACH AGAIN takes the chat tab back.
   *
   * IT IS A SHARED FACT IN THE APP AND A LOCAL ONE IN THE HARNESS. Under Tauri
   * the card and the composer are in two different webviews with two different
   * React stores, so the card has to be the same answer the OTHER window is
   * acting on: it is drawn exactly while the second window is NOT holding the
   * thread. Held locally it drifted, and DETACH AGAIN put a composer back here
   * without ever telling the main window to put its own away. In browser
   * preview there is one tree and no bridge, so the flag below carries it. */
  const [previewReattached, setPreviewReattached] = useState(false);
  const reattached = nativeWindow ? !detachedHoldsThread : previewReattached;
  

  const [taskSeed, setTaskSeed] = useState<{ seed: string } | null>(null);
  /* A SEND THE PLATFORM REFUSED IS NEVER SILENT (FAULT 6). The Mac shipped
   * with the chat tree outside the fs capability, so the very first write of
   * a send, the user message's append, was refused, the rejection died in a
   * fire and forget block, and the draft was already gone: "I'm not getting
   * anything back when I send a message", exactly. The thread file is the
   * thing that could not be written, so the fault cannot land there; it is
   * drawn on the composer in the platform's own words.
   *
   * THE RUNNER KEEPS IT, per thread, not this component (2026-08-25): a turn
   * that dies after the chat is closed still has to have an account of
   * itself when the chat comes back. What stays local is the ONE fault this
   * surface can produce on its own: a window that would not open or a provider
   * pick that would not land. */
  const [surfaceFault, setSurfaceFault] = useState<{
    threadId: string;
    message: string;
  } | null>(null);
  const bindingAttempt = useRef(0);
  /* QUEUED TURNS ARE PRESENTATION STATE, and they live in the STORE rather
   * than here (2026-08-25). They wait in memory beside the live projection,
   * per thread, and become ordinary messages only when the global run slot
   * is idle and their own append is accepted. What moved, and why: detaching
   * takes the composer into the second window and re-attaching brings it
   * home, and a queue held in this component's own state died on exactly
   * those moves. The store outlives them. */
  const queuedByThread = useChatStore((s) => s.queuedByThread);
  /* AND IN THE DETACHED WINDOW IT IS A MIRROR, not a queue (2026-08-25). The
   * main window runs every turn, so the queue behind a turn is the main
   * window's; this window draws a copy of it and acts on it over the bridge. A
   * second real queue in a second webview would be a second thing that could
   * send the same message. */
  const mirrorQueueByThread = useChatStore((s) => s.mirrorQueueByThread);
  /* AND WHY THAT QUEUE IS NOT MOVING, when something is holding it. One map in
   * both windows: the runner writes it where the queue lives, and the bridge
   * writes it in the window that draws a copy, so the rows and their reason are
   * never half a fact apart. */
  const queueHoldByThread = useChatStore((s) => s.queueHoldByThread);
  /* EVERY FACT ABOUT A TURN THAT THE RUNNER OWNS is read here and written
   * nowhere here: the echo of a send it has accepted, what the last one died
   * of, and the count that says a thread file moved. */
  const echoByThread = useChatStore((s) => s.echoByThread);
  const faultByThread = useChatStore((s) => s.faultByThread);
  const chatTick = useChatStore((s) => s.chatTick);
  /* A queued message the operator asked to edit: it leaves the queue and
   * lands back in the composer, with the files it was carrying. Cleared by
   * the composer the moment it has taken it. */
  const [restore, setRestore] = useState<{
    id: string; text: string; references: ChatReference[];
  } | null>(null);
  const [loopByThread, setLoopByThread] = useState<Record<string, ChatLoopView>>({});

  const reloadThreads = useCallback(async (): Promise<ChatThread[]> => {
    const rows = [...await listThreads(project.id)];
    setThreads(rows);
    return rows;
  }, [project.id]);

  /* First open: adopt the index, and a project that has never chatted gets
   * its first thread, exactly one, titled later by its first message.
   *
   * THE DECISION IS THE FILE'S, NOT THE CACHE'S. This webview's copy of the
   * index is hydrated once, so a surface opening in the detached window could
   * read "no open thread" about a project whose threads another window had made
   * and mint a second one over the top of them.
   *
   * AND A THREAD MINTED HERE IS ANNOUNCED, exactly as NEW THREAD and ARCHIVE
   * announce theirs. It was the one mint that did neither, which made it one of
   * the two ways a thread reached disk that the other window had never heard
   * of; his next message on it then waited on a queue nothing could release. */
  useEffect(() => {
    let liveHere = true;
    void (async () => {
      let rows = [...await refreshThreads(project.id)];
      if (rows.filter((t) => !t.archivedAt).length === 0) {
        const made = await createThread(project.id, defaultBinding());
        rows = [...await listThreads(project.id)];
        if (liveHere) setThreads(rows);
        /* A FLUSH THAT COULD NOT GO IS STILL ANNOUNCED. The index write keeps
         * the change and retries, and the window that hears this asks the disk
         * again rather than spending the announcement on one refused read, so
         * saying it early costs nothing and staying silent would cost the
         * thread. */
        await settleThreadIndex().catch(() => undefined);
        await publishDetachedChatCommand({ kind: 'thread', projectId: project.id, threadId: made.id });
        return;
      }
      if (liveHere) setThreads(rows);
    })();
    return () => { liveHere = false; };
  }, [project.id]);

  /* Which thread the surface is on: the operator's pick for this project,
   * else the selection's ask, else the newest open thread. */
  const currentId = useMemo(() => {
    if (threads === null) return null;
    const open = threads.filter((t) => !t.archivedAt);
    const held = threadByProject[project.id];
    if (held && threads.some((t) => t.id === held && !t.archivedAt)) return held;
    if (askedThreadId && threads.some((t) => t.id === askedThreadId)) return askedThreadId;
    return open[0]?.id ?? null;
  }, [threads, threadByProject, project.id, askedThreadId]);

  /* THE SURFACE SAYS WHICH THREAD IT IS SHOWING, for the unread dot's law.
   * `currentId` falls back to the newest open thread without writing that
   * choice to the store, so the dot's "is he reading this one" question could
   * not be answered from the store's pick alone: a window opened with no thread
   * in its URL had no pick at all and dotted the thread on screen. Cleared on
   * the way out, because an unmounted surface is showing nothing. */
  useEffect(() => {
    noteShownThread(project.id, active ? currentId : null);
  }, [active, project.id, currentId]);
  useEffect(() => () => { noteShownThread(project.id, null); }, [project.id]);

  const current = useMemo(
    () => (currentId === null ? null : threads?.find((t) => t.id === currentId) ?? null),
    [threads, currentId],
  );
  const durableLoop: ChatLoopView | null = window_?.kind === 'ready' && window_.loopProof !== null
    ? window_.loopProof.kind === 'armed' && window_.loopProof.scheduledFor > Date.now()
      ? { kind: 'armed', nextTick: window_.loopProof.scheduledFor, version: 0 }
      : window_.loopProof.kind === 'stopped'
        ? { kind: 'stopped', version: 0 }
        : { kind: 'inactive', version: 0 }
    : null;
  const loop = currentId === null ? null : loopByThread[currentId] ?? durableLoop;
  const reloadWindow = useCallback(async (tid: string): Promise<ThreadWindow> => {
    const win = await loadWindow(project.id, tid);
    setWindow(win);
    return win;
  }, [project.id]);

  useEffect(() => {
    bindingAttempt.current += 1;
    setWindow(null);
    setSurfaceFault(null);
    if (currentId !== null) void reloadWindow(currentId);
  }, [currentId, reloadWindow]);

  const turnView = turnProjectionView(turnProjection, currentId);
  const { running, runElsewhere } = turnView;
  const ownedRun = useChatStore((state) => state.run);
  const remoteStopGeneration = useChatStore((state) => (
    currentId === null ? undefined : state.stopRequestedByThread[currentId]
  ));
  const stopping = running && (
    (ownedRun.kind === 'stopping' && ownedRun.threadId === currentId)
    || remoteStopGeneration !== undefined
  );
  const remoteOnCurrent = turnProjection.kind !== 'idle'
    && turnProjection.source === 'remote'
    && turnProjection.threadId === currentId;
  /* THE REFRESH OFFER, computed from the thread rather than from a guess.
   * The door is drawn only when a fold would really cover something, so a
   * press can never be a press that does nothing, and a short conversation is
   * never invited to summarise itself. */
  const refreshPlan = currentId === null
    ? null
    : planHandover(window_?.kind === 'ready' ? window_.messages : [], { asked: true });
  

  const refreshOffer = refreshPlan === null
    ? null
    : `Fold ${refreshPlan.cover.length} earlier messages into a summary for the model. Everything stays on screen.`;
  

  const askRefresh = useCallback(() => {
    if (currentId === null) return;
    void publishDetachedChatCommand({
      kind: 'refresh', projectId: project.id, threadId: currentId, asked: true,
    });
  }, [project.id, currentId]);

  /* The run settling (idle again) is the moment the settled message exists
   * in the file; the window and the index order both moved. */
  useEffect(() => {
    if (turnProjection.kind !== 'idle' || currentId === null) return;
    void reloadWindow(currentId);
    void reloadThreads();
  }, [turnProjection.kind, currentId, reloadWindow, reloadThreads]);

  /* Native webviews have separate React stores. The Tauri bridge carries the
   * moving projection and thread choice; a settled event reloads the shared
   * application-support file after the bridge proves the answer is there. */
  useEffect(() => {
    const onBridge = (raw: Event): void => {
      const event = (raw as CustomEvent<ChatWindowEvent>).detail;
      if (!event || event.kind === 'accounts' || event.kind === 'accounts-ask' || event.projectId !== project.id) return;
      if (event.kind === 'reattach') {
        /* THE SECOND WINDOW DOES NOT ANSWER ITS OWN RE-ATTACH. The press
         * publishes to every webview so the MAIN one takes the thread back;
         * the window that made it keeps its workspace standing and raises the
         * card over it, which is what `reattached` already did locally. A
         * child that answered here would draw the attached surface inside the
         * second window and mount a second composer under one thread. */
        if (!nativeWindow) setPreviewDetached(false);
      } else if (event.kind === 'detach-again') {
        /* Nothing to do here, and that is the point: `detachedHoldsThread` is
         * the shared fact the bridge in DetachedChat has already moved, and
         * `detached` and `reattached` above are both read off it. The branch is
         * written down so the next reader does not go looking for a handler
         * that is deliberately empty. */
      } else if (event.kind === 'thread') {
        setThread(project.id, event.threadId);
      } else if (event.kind === 'loop') {
        setLoopByThread((held) => {
          const currentLoop = held[event.threadId];
          if (currentLoop && currentLoop.version >= event.state.version) return held;
          return { ...held, [event.threadId]: event.state };
        });
      } else if (event.kind === 'settled') {
        /* THE OTHER WINDOW'S RUN IS OVER, so the engine is free and anything
         * this one queued behind it can go. */
        armPump();
        void reloadWindow(event.threadId);
        void reloadThreads();
        const ownsThread = nativeWindow === detachedHoldsThread;
        const artifacts = event.artifacts;
        if (event.recovered !== true
          && ownsThread
          && artifacts !== undefined
          && artifacts.length > 0
          && !acceptedArtifactSettles.current.has(event.messageId)) {
          acceptedArtifactSettles.current.add(event.messageId);
          setArtifactDeliveries((held) => [...held, {
            artifact: artifacts[artifacts.length - 1],
            settlement: { threadId: event.threadId, messageId: event.messageId },
          }]);
        }
      }
    };
    window.addEventListener(CHAT_WINDOW_DOM_EVENT, onBridge);
    return () => window.removeEventListener(CHAT_WINDOW_DOM_EVENT, onBridge);
  }, [
    project.id, nativeWindow, detachedHoldsThread,
    reloadThreads, reloadWindow, setThread,
  ]);

  /* THE LIVE PROJECTION IS PUBLISHED BY THE RUNNER, not by this surface.
   *
   * It was an effect here, which meant the words arriving in the detached window
   * depended on a chat surface being mounted in the window that was streaming
   * them. The main window runs every turn now and its own chat is closed for as
   * long as the chat is detached, so that effect would have left the child
   * watching a blank thread. `services/chat/ChatTurns` publishes it from the
   * store's own live slot instead, which is the one thing that moves whether or
   * not anything is on screen. What this surface still does with the projection
   * is DRAW it: `MessageList` reads the store's live slot directly, and
   * `remoteTurn` above is the other window's projection, handed down beside it.
   */

  


  

  const [bindingEcho, setBindingEcho] = useState<{
    threadId: string;
    next: ProviderBinding;
    kind: 'account' | 'model';
  } | null>(null);
  const binding = bindingEcho !== null && bindingEcho.threadId === currentId
    ? bindingEcho.next
    : current?.providerBinding ?? defaultBinding();
  const adapter = adapterFor(binding);
  const capabilities = (adapter ?? seatAdapter).capabilities();
  /* The act owns its kind. The durable reload is allowed to move `current`
   * underneath the echo, so deriving this from current would move the loader
   * from the account door to the model door for the reload's final frame. */
  const switching = bindingEcho !== null && bindingEcho.threadId === currentId
    ? bindingEcho.kind
    : null;

  /* WHERE THIS PROJECT'S CHAT RUNS, resolved once for the whole surface.
   *
   * Every reader on this component asks THIS and not the project's lane: the
   * turn itself, the transcript read that measures the context, the file a chip
   * opens and the artifact a bubble delivers. A project with no chat block
   * answers exactly what it answered before, its lane's own host and path, so
   * nothing an operator has not moved moves. See `chatWorkspaceFor`. */
  const chatWorkspace = useMemo(() => chatWorkspaceFor(project), [project]);

  /* THE ONE THING LEFT THAT CAN HOLD SEND. No credential is asked for and none
   * is checked: the chat runs on the seats and a seat needs no key. */
  const disabledReason = adapter === null
    ? UNSUPPORTED_BINDING_SENTENCE
    : window_?.kind === 'refused'
      ? 'This thread could not be read.'
      : null;

  const messages = useMemo(() => {
    const settled = window_?.kind === 'ready' ? window_.messages : [];
    const settledIds = new Set(settled.map((message) => message.id));
    return [
      ...settled,
      /* THE HUMAN'S TURN APPEARS THE INSTANT SEND TAKES IT, from the
       * runner's own echo rather than from this component's state: the send
       * outlives the composer that made it, so its echo has to as well. */
      ...(currentId === null ? [] : echoByThread[currentId] ?? [])
        .filter((message) => !settledIds.has(message.id)),
    ];
  }, [window_, echoByThread, currentId]);
  const transcriptRead = useMemo<ThreadWindow>(() => (
    window_?.kind === 'refused'
      ? window_
      : {
          kind: 'ready',
          messages,
          loopProof: window_?.kind === 'ready' ? window_.loopProof : null,
          skipped: window_?.skipped ?? 0,
          partialTail: window_?.partialTail ?? false,
        }
  ), [window_, messages]);
  const queued = currentId === null
    ? []
    : (nativeWindow ? mirrorQueueByThread[currentId] : queuedByThread[currentId]) ?? [];
  const queueHold = currentId === null ? null : queueHoldByThread[currentId] ?? null;

  const handover = newestHandover(messages);
  const lastRefresh = handover === null
    ? 'No context refresh yet.'
    : `Last refreshed at ${new Date(handover.record.at).toLocaleTimeString([], {
      hour: '2-digit', minute: '2-digit',
    })}.`;
  const autoRefresh = planHandover(messages);
  const autoRefreshKey = autoRefresh === null || currentId === null
    ? null
    : `${currentId}:${autoRefresh.toMessageId}`;
  useIdleContextRefresh(
    autoRefreshKey,
    turnProjection.kind !== 'idle' || queued.length > 0,
    () => {
      if (currentId === null) return;
      void publishDetachedChatCommand({
        kind: 'refresh', projectId: project.id, threadId: currentId, asked: false,
      });
    },
  );

  /* A SEAT AT ITS WALL ARMS THE ACCOUNT DOOR, because switching account is the
   * fix and the sheet's DEFAULT mark already names the seat headroom would
   * take next.
   *
   * WHAT IS MATCHED, and what is not claimed. The estate's own refusal is this
   * app's sentence and is matched exactly; the CLI's own wording for a spent
   * subscription was NOT measured in this round, because measuring it means
   * running a seat to its wall, so the general limit vocabulary is matched
   * beside it. The thread shows the far side's own words either way: this test
   * decides whether a door is highlighted, never what the answer says. */
  const accountAlert = useMemo(() => {
    const last = messages[messages.length - 1];
    if (!last || last.role !== 'assistant') return false;
    return last.content.some((b) => b.kind === 'error' && seatAtItsWall(b.detail));
  }, [messages]);

  /* THE CONTEXT READ is the harness's figure first and the newest assistant
   * transcript record second. The previous complete read stays standing while
   * the next transcript read is in flight or refused. Before the first turn,
   * the same empty-window reading the composer strip already draws fills
   * CTX. */
  const [contextReading, setContextReading] = useState<ChatContextReading>(EMPTY_CONTEXT);
  /* The strip's exact instrument draws the empty-window default from the
   * moment it mounts, but the strip's CTX slot stays dark until a read
   * actually lands: a seat home that never resolves, or a harness read that
   * returns null, must not stand an unmeasured 100% in the one slot that says
   * whether he can keep typing. Both figures are on the one strip now, and
   * they answer differently on purpose: the exact instrument reports the
   * window it has, CTX reports only a measurement. */
  const [contextRead, setContextRead] = useState(false);
  const [contextSeatHome, setContextSeatHome] = useState<string | null>(null);
  useEffect(() => {
    setContextReading(EMPTY_CONTEXT);
    setContextRead(false);
    setContextSeatHome(null);
  }, [project.id]);
  useEffect(() => {
    let liveHere = true;
    let at = -1;
    let runRef: Extract<ProviderRunRef, { kind: 'seat' }> | undefined;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const candidate = providerRunRefFrom(messages[i]);
      if (messages[i].role === 'assistant' && candidate?.kind === 'seat') {
        at = i;
        runRef = candidate;
        break;
      }
    }
    

    const laneRung = laneConfigDir(projectLane(project)) !== '';
    const runHome = runRef?.location?.home ?? contextSeatHome;
    if (at < 0 || !runRef || (runHome === null && !laneRung)) return undefined;
    const answer = messages[at];
    const answerRunRef = runRef;
    void (async () => {
      let windowTokens = DEFAULT_WINDOW_TOKENS;
      if (answer.contextSnapshotId) {
        const snapshot = await readSnapshot(project.id, answer.contextSnapshotId);
        if (snapshot.kind === 'snapshot') windowTokens = snapshot.snapshot.window;
      }
      /* THE LANE IS THE SIXTH ARGUMENT AND IT IS NOT OPTIONAL IN PRACTICE.
       * Master's per lane config directory round made the transcript read a
       * ladder: the lane's own config directory first, the seat home second.
       * Omitting the lane here defaulted it to the empty string, which skips
       * the lane rung entirely, so the first lane to move (twite, at its
       * next launch) would have gone on reading the seat home's FROZEN copy
       * and CTX would have drawn a stale percentage as a current one. A
       * measurement that is quietly out of date is worse than a dark slot. */
      const reading = await readChatContext(
        chatWorkspace.host,
        runHome,
        answerRunRef.location?.cwd ?? chatWorkspace.cwd,
        answerRunRef,
        windowTokens,
        projectLane(project),
      );
      if (!liveHere || reading === null) return;
      setContextReading(reading);
      setContextRead(true);
    })();
    return () => { liveHere = false; };
  }, [messages, project, chatWorkspace, contextSeatHome]);
  const receiveSeatHome = useCallback((home: string | null) => setContextSeatHome(home), []);

  

  useEffect(() => {
    void warmDelivered(messages, chatWorkspace);
  }, [messages, chatWorkspace]);

  const lastUserText = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m.role !== 'user') continue;
      const words = m.content
        .filter((b): b is { kind: 'text'; text: string } => b.kind === 'text')
        .map((b) => b.text)
        .join('\n');
      if (words) return words;
    }
    return null;
  }, [messages]);

  


  /* THE RUNNER HAS TO KNOW WHAT IT IS SENDING FOR. A queue released while no
   * chat surface is mounted still needs this thread's binding and this
   * project's workspace, and there is nobody to ask by then, so the surface
   * hands both over while it is here. */
  useEffect(() => {
    if (current !== null) noteChatThread(project, current);
  }, [project, current]);

  /* THE RUNNER WROTE TO A THREAD FILE, so this window reads it again. It is
   * the one seam that does not care which turn wrote, or whether this
   * surface was mounted when it did. */
  useEffect(() => {
    if (currentId === null) return;
    void reloadWindow(currentId);
    void reloadThreads();
  }, [chatTick, currentId, reloadWindow, reloadThreads]);

  /* ONE SEND DOOR, IN BOTH WINDOWS. The main window runs every turn, so
   * `sendChatTurn` dispatches or queues here and publishes there. */
  const onSend = useCallback((text: string, references: ChatReference[]): boolean => {
    if (currentId === null || current === null || adapter === null) return false;
    return sendChatTurn(project, current, newChatMessage(project.id, currentId, text, references));
  }, [currentId, current, adapter, project]);

  const pushQueued = useCallback((): boolean => {
    if (currentId === null || current === null) return false;
    return pushQueuedChatTurns(project, current);
  }, [currentId, current, project]);

  const removeQueued = useCallback((id: string) => {
    if (currentId === null) return;
    dropQueuedChatMessage(project.id, currentId, id);
  }, [currentId, project.id]);

  /**
   * EDIT: the queued message comes back out of the queue and into the box he
   * types in, with the files it was carrying still attached.
   *
   * It is a take, not a copy. A queued message that stayed queued while its
   * own words sat in the composer would go out twice, once as he wrote it
   * and once as he rewrote it, and he would have no way of telling which one
   * the seat answered. The composer takes it in one act and the queue is one
   * shorter in the same frame.
   */
  const forgetRestore = useCallback(() => setRestore(null), []);

  const editQueued = useCallback((id: string) => {
    if (currentId === null) return;
    /* THE ROW COMES FROM WHAT THIS WINDOW IS DRAWING, which in the detached
     * window is the mirror. The take itself crosses the bridge; the words come
     * back into this composer from the copy that was already on screen. */
    const row = queued.find((message) => message.id === id);
    if (!row) return;
    dropQueuedChatMessage(project.id, currentId, id);
    setRestore({
      id,
      text: row.content
        .filter((block): block is { kind: 'text'; text: string } => block.kind === 'text')
        .map((block) => block.text)
        .join('\n'),
      references: [...(row.references ?? [])],
    });
  }, [currentId, project.id, queued]);

  const onRetry = useCallback(() => {
    if (current === null || running || !adapter) return;
    retryChatTurn(project, current);
  }, [current, running, adapter, project]);

  /* STOP REACHES THE WINDOW HOLDING THE RUN. In the detached window that is the
   * main one, so the press crosses the bridge rather than cancelling a run slot
   * this webview does not own. */
  const onStop = useCallback(() => {
    if (current === null) return;
    stopChatTurn(project, current);
  }, [current, project]);

  const onStopLoop = useCallback(() => {
    if (current !== null) stopChatLoop(project, current);
  }, [current, project]);

  const onSurfaceKeyDown = useCallback((event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      if (pushQueued()) {
        event.preventDefault();
        return;
      }
      if (running) {
        event.preventDefault();
        onStop();
      }
      return;
    }
    if (!event.metaKey) return;
    const bracketRight = event.code === 'BracketRight' || event.key === ']' || event.key === '}';
    const bracketLeft = event.code === 'BracketLeft' || event.key === '[' || event.key === '{';
    if (event.shiftKey && (bracketRight || bracketLeft)) {
      event.preventDefault();
      event.stopPropagation();
      const activeId = cycleViewerTab(viewer, bracketRight ? 1 : -1).activeId;
      if (activeId !== null) dispatchDocuments({ kind: 'activate', id: activeId });
      return;
    }
    if (!event.shiftKey && (event.code === 'Backslash' || event.key === '\\')) {
      if (viewer.tabs.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      dispatchDocuments({ kind: 'toggle' });
      return;
    }
    if (!event.shiftKey && event.key.toLowerCase() === 'w' && viewer.activeId !== null) {
      event.preventDefault();
      event.stopPropagation();
      dispatchDocuments({ kind: 'close', id: viewer.activeId });
    }
  }, [onStop, pushQueued, running, viewer]);

  const onBind = useCallback((next: ProviderBinding, kind: 'account' | 'model') => {
    if (currentId === null || current === null) return;
    /* The kind is the door that was PRESSED, handed down from the sheet that
     * fired this. Diffing the old binding against the new looked equivalent
     * but broke on the account you are already on: that press is clickable,
     * changes no field, and a diff read it as a model act and breathed the
     * wrong door. The pressed door is the one that loads. */
    setSurfaceFault(null);
    setBindingEcho({ threadId: currentId, next, kind });
    const attempt = bindingAttempt.current + 1;
    bindingAttempt.current = attempt;
    void (async () => {
      let switched = false;
      try {
        await switchBinding(project.id, currentId, current.providerBinding, next);
        switched = true;
        /* The two reloads read what the switch just wrote and depend on each
         * other not at all, so they run together (the switching de-jank
         * pass, 2026-08-24): serialised, a pick held the echo up for two
         * round trips where one was owed. */
        await Promise.all([reloadThreads(), reloadWindow(currentId)]);
      } catch {
        if (bindingAttempt.current === attempt) {
          setSurfaceFault({
            threadId: currentId,
            message: switched
              ? 'The chat did not refresh. Reopen it.'
              : `The ${kind} did not switch. Try again.`,
          });
        }
      } finally {
        if (bindingAttempt.current === attempt) {
          setBindingEcho((held) => (held?.threadId === currentId ? null : held));
        }
      }
    })();
  }, [currentId, current, project.id, reloadThreads, reloadWindow]);

  /**
   * CREATE on the task composer: one task, `queued`, and one system turn in
   * the thread carrying its card.
   *
   * THE TURN IS DMUX'S OWN. No provider said this and no person typed it as
   * a message, so it is neither an assistant turn nor a human one; a system
   * turn is the honest author, and the spec's "it is created by an explicit
   * act and it says so" is exactly what the card then draws.
   */
  const onCreateTask = useCallback((form: TaskForm) => {
    if (currentId === null) return;
    setTaskSeed(null);
    void (async () => {
      const task = await createTask({
        projectId: project.id,
        title: form.objective,
        instructions: form.instructions,
        ...(form.assignee ? { assignedAgentId: form.assignee } : {}),
        acceptanceCriteria: criteriaFrom(form.acceptance),
        createdFromThreadId: currentId,
        origin: 'human',
      });
      await appendMessage({
        id: mintMessageId(),
        threadId: currentId,
        projectId: project.id,
        role: 'system',
        content: [{ kind: 'task', taskId: task.id }],
        taskIds: [task.id],
        createdAt: new Date().toISOString(),
      });
      await reloadWindow(currentId);
      await reloadThreads();
    })();
  }, [currentId, project.id, reloadWindow, reloadThreads]);

  /* THE ACKNOWLEDGMENT READER SURVIVES A SURFACE SWITCH. Walk r12 measured
   * the session row briefly answer no PTY here while its held lane later
   * painted done, so re-arm keeps that held reader through an empty answer.
   * A different PTY replaces it, and a late arm reads the pane's rows once. */
  useEffect(() => {
    let liveHere = true;
    void (async () => {
      const rows = await listTasks(project.id);
      if (liveHere) rearmWatches(project.id, rows, laneFor);
    })();
    return () => { liveHere = false; };
  }, [project.id]);

  const onOpenSettings = useCallback(() => setSettingsOpen(true), [setSettingsOpen]);
  

  const onFixProjectPath = useCallback(
    () => useStore.getState().setEditProjectOpen(true, project.id, 'path'),
    [project.id],
  );

  const onPickThread = useCallback((tid: string) => {
    setThread(project.id, tid);
    /* PICKING IS WHAT MEANS THE ANSWER WAS SEEN, so it is what puts the rail's
     * dot out. Nothing else clears a thread's mark: mounting the surface
     * clears the PROJECT's flag, which is a different fact about a different
     * subject. */
    useChatStore.getState().clearThreadUnseen(project.id, tid);
    void publishDetachedChatCommand({ kind: 'thread', projectId: project.id, threadId: tid });
  }, [setThread, project.id]);

  /* RENAME on a rail row. The durable write first, then the reload that reads
   * it back, so the name on screen is the name on disk and never an echo of a
   * write that failed. */
  const onRenameThread = useCallback((tid: string, title: string) => {
    void (async () => {
      await setThreadTitle(project.id, tid, title);
      await reloadThreads();
    })();
  }, [project.id, reloadThreads]);

  const onNewThread = useCallback(() => {
    void (async () => {
      const made = await createThread(project.id, current?.providerBinding ?? defaultBinding());
      await reloadThreads();
      setThread(project.id, made.id);
      

      await settleThreadIndex().catch(() => undefined);
      await publishDetachedChatCommand({ kind: 'thread', projectId: project.id, threadId: made.id });
    })();
  }, [project.id, current, reloadThreads, setThread]);

  const onArchive = useCallback((tid: string) => {
    void (async () => {
      await setThreadArchived(project.id, tid, true);
      const rows = await reloadThreads();
      if (tid === currentId) {
        const next = rows.filter((t) => !t.archivedAt)[0];
        if (next) setThread(project.id, next.id);
        else {
          const made = await createThread(project.id, defaultBinding());
          await reloadThreads();
          setThread(project.id, made.id);
          /* A THREAD THIS WINDOW CREATED IS ANNOUNCED, on disk first, exactly as
           * NEW THREAD announces one. Archiving the last open thread mints a
           * replacement, and a replacement the other webview never heard of is a
           * thread it cannot name: his next message would go on a queue with
           * nothing able to release it. */
          await settleThreadIndex().catch(() => undefined);
          await publishDetachedChatCommand({ kind: 'thread', projectId: project.id, threadId: made.id });
        }
      }
    })();
  }, [project.id, currentId, reloadThreads, setThread]);

  const onRestore = useCallback((tid: string) => {
    void (async () => {
      await setThreadArchived(project.id, tid, false);
      await reloadThreads();
    })();
  }, [project.id, reloadThreads]);

  /* OPEN on a file chip reads live from the control workspace into the
   * viewer. One reducer opens and places the tab before the read, so a slow
   * host has an honest loading state without a blank pane or an orphan tab. */
  const onOpenFile = useCallback(async (path: string, door: ArtifactDoor = 'right') => {
      /* THE DOOR OPENS ON THE MACHINE THIS CHAT RUNS ON, never on the machine
       * the path's shape suggests. See `lib/chatDoors.chatDeliveryTarget` for
       * the defect that earned the rule: a server chat's seat spelled its own
       * server directory the Mac's way and the files read as missing. */
      const target = chatDoorTarget(path, chatWorkspace);
      if (target === null) {
        const tab = viewerTabForBody(path, `The file ${path} could not be opened: this project names no control workspace path.`);
        const generation = openDocument(tab, door);
        dispatchDocuments({ kind: 'loadSettled', id: tab.id, generation, tab });
        return;
      }
      const resolved = target.path;
      const host = target.kind === 'remote' ? target.host : undefined;
      const tab = viewerTabForPath(resolved, host, path);
      const generation = openDocument(tab, door);
      /* A pdf and an unreadable kind hold no text to fetch: their pane is the
       * sentence and the Mac opener door, so no read follows the open. */
      if (tab.kind === 'pdf' || tab.kind === 'opener') {
        dispatchDocuments({ kind: 'loadSettled', id: tab.id, generation, tab });
        return;
      }
      const want = tab.kind === 'image' ? 'image' : 'text';
      

      let note: string | undefined;
      const here = await loadDocLocalFirst(target, want);
      let read = here ? here.load : await loadDoc(target, want);
      if (here) note = here.note;
      /* AND THE ONE SECOND CHANCE THERE IS. A seat in a SERVER chat that spells
       * a path his Mac's way names a directory the server does not have, and
       * the server refuses it - correctly, and with the machine named. The
       * estate server mounts his Mac Documents folder, so the same file has a
       * server spelling, and `chatDeliveryTarget` carries it. Tried only after
       * the first read failed, and a second failure keeps the FIRST refusal,
       * which is the one that names the machine and the path he was given. */
      if (read.kind === 'failed' && target.serverCopy) {
        const again = await loadDoc(
          host === undefined
            ? { kind: 'local', path: target.serverCopy }
            : { kind: 'remote', host, path: target.serverCopy },
          want,
        );
        if (again.kind !== 'failed') {
          read = again;
          note = SERVER_COPY_NOTE;
        }
      }
      const settled: ViewerTab = tab.kind === 'image'
        ? read.kind === 'image'
          ? { ...tab, src: read.src, ...(note ? { note } : {}) }
          : {
            ...tab,
            error: doorRefusal(
              read.kind === 'failed' ? read.detail : 'SIMUX could not read this image.',
              host,
            ),
          }
        : read.kind === 'text'
          ? { ...tab, body: read.text, ...(note ? { note } : {}) }
          : {
            ...tab,
            error: doorRefusal(
              read.kind === 'failed' ? read.detail : 'SIMUX could not read this document.',
              host,
            ),
          };
      dispatchDocuments({ kind: 'loadSettled', id: tab.id, generation, tab: settled });
  }, [chatWorkspace, openDocument]);

  const onOpenLink = useCallback((href: string, modifiers: LinkModifiers = {}) => {
    const route = routeChatLink(href, modifiers);
    if (route === null) return;
    if (route.kind === 'outside') {
      void openExternal(route.target).catch(revealFailed('link'));
      return;
    }
    if (route.kind === 'file') {
      onOpenFile(route.path);
      return;
    }
  }, [onOpenFile]);

  /** OPEN on a durable artifact uses the same reader and browser tabs as the
   * inbox delivery and legacy block paths. The record decides what it is; the
   * project supplies only the relative root and the default seat host. */
  const onOpenArtifact = useCallback((
    artifact: ChatArtifact,
    door: ArtifactDoor = 'right',
    settlement?: ArtifactSettlementPlacement,
  ) => {
    void (async () => {
      

      if (artifact.source.kind === 'web' && isWebUrl(artifact.source.url)) {
        void openExternal(artifact.source.url).catch(revealFailed('link'));
        return;
      }
      /* A FILE NAMED BY A URL joins the record's own path field, so everything
       * below this line reads one shape. Every kind of file, not only a page:
       * the routing below sends each to its own reader. */
      const urlFile = artifact.source.kind === 'web'
        ? localFilePath(artifact.source.url)
        : null;
      const record: ChatArtifact = urlFile === null
        ? artifact
        : { ...artifact, source: { kind: 'file', path: urlFile } };
      /* THE SAME HOST RULE THE PATH DOOR KEEPS. A delivered card and a bare
       * path in the same answer must not disagree about which machine the file
       * is on: `chatDeliveryTarget` still honours an explicit `mac` or `server`
       * word on the record, and falls back to the chat's own workspace rather
       * than to the path's shape. */
      const target = record.source.kind === 'file'
        ? chatDeliveryTarget(record.source, chatWorkspace)
        : null;
      const left = record.source.kind === 'comparison'
        ? chatDeliveryTarget(record.source.left, chatWorkspace)
        : null;
      const right = record.source.kind === 'comparison'
        ? chatDeliveryTarget(record.source.right, chatWorkspace)
        : null;
      const prepared: ChatArtifact = record.source.kind === 'comparison'
        ? {
          ...record,
          source: {
            kind: 'comparison',
            left: left ? {
              path: left.path,
              ...(left.kind === 'remote' ? { host: left.host } : {}),
            } : record.source.left,
            right: right ? {
              path: right.path,
              ...(right.kind === 'remote' ? { host: right.host } : {}),
            } : record.source.right,
          },
        }
        : record;
      const host = target?.kind === 'remote'
        ? target.host
        : undefined;
      const tab = viewerTabForArtifact(prepared, target?.path, host);
      const generation = openDocument(tab, door, settlement);
      /* THE SAME SECOND CHANCE THE PATH DOOR TAKES, for a delivered card: a
       * record naming a `/Users/operator/...` path in a server chat is read again
       * out of the server's copy of that folder, and only after the first read
       * has failed. See `chatDoors.chatDeliveryTarget`. */
      const copy = target?.serverCopy;
      /* AND THE SAME LOCAL FIRST CHOICE THE PATH DOOR MAKES. One decision, in
       * one file, so a delivered card and a bare path in the same answer cannot
       * read one file off two machines. */
      const here = target === null ? null : await localFirstChoice(target);
      const loaded = await loadArtifactViewerTab(
        tab,
        { load: loadDoc, probe: probeDoc },
        copy ? { path: copy, note: SERVER_COPY_NOTE } : undefined,
        here ? { path: here.macPath, note: here.note } : undefined,
      );
      /* A refusal names the machine it looked on, whichever door raised it.
       * A live page carries no refusal of its own: what the site did with the
       * request is the site's to report. */
      const failed = loaded.error;
      const named = failed === undefined
        ? loaded
        : { ...loaded, error: doorRefusal(failed, host) };
      dispatchDocuments({ kind: 'loadSettled', id: tab.id, generation, tab: named });
    })();
  }, [chatWorkspace, openDocument]);

  const nextArtifactDelivery = artifactDeliveries[0];
  useEffect(() => {
    if (nextArtifactDelivery === undefined) return;
    if (currentId === null) return;
    if (nextArtifactDelivery.settlement.threadId !== currentId) {
      setArtifactDeliveries((held) => held.slice(1));
      return;
    }
    onOpenArtifact(
      nextArtifactDelivery.artifact,
      'right',
      nextArtifactDelivery.settlement,
    );
    setArtifactDeliveries((held) => (
      held[0]?.settlement.messageId === nextArtifactDelivery.settlement.messageId
        ? held.slice(1)
        : held
    ));
  }, [currentId, nextArtifactDelivery, onOpenArtifact]);

  useEffect(() => {
    const placement = documents.placement;
    const settlement = placement?.settlement;
    if (placement?.kind !== 'rejected'
      || settlement === undefined
      || refusedArtifactSettles.current.has(settlement.messageId)) return;
    refusedArtifactSettles.current.add(settlement.messageId);
    void appendMessage({
      id: mintMessageId(),
      projectId: project.id,
      threadId: settlement.threadId,
      role: 'system',
      content: [{ kind: 'text', text: ARTIFACT_PLACEMENT_REFUSAL }],
      createdAt: new Date().toISOString(),
    }).then(() => {
      void reloadWindow(settlement.threadId);
      void reloadThreads();
    }, () => undefined);
  }, [documents.placement, project.id, reloadThreads, reloadWindow]);

  const actions = useMemo(() => ({
    onRetry,
    onOpenSettings,
    ...(accountAlert ? { onMoveSeat: () => openChatProviderDoor('account') } : {}),
    onFixProjectPath,
    /* THE BYTES ARRIVE WITH THEIR FILE, and the reading keeps both.
     *
     * This is the door the browser walk presses and the one the read of round
     * one caught: a seat that writes a report and quotes it sends a path AND
     * the bytes, `Message` hands the path over as the label, and this built the
     * reading from the bytes and let the file go. The bar over that document
     * then had no opener and no reload, and the right click offered no browser
     * door, because every one of those is a door onto a FILE.
     *
     * THE HOST COMES FROM THE SAME PLACE THE OTHER DOORS READ IT. A path
     * resolved without one would claim every delivery is on this Mac, and the
     * opener would then offer to hand a lane host's file to a Mac app. */
    onSplit: (path: string, body: string, language?: string) => {
      const target = chatDeliveryTarget({ path }, chatWorkspace);
      const tab = {
        ...viewerTabForBody(path, body, language),
        ...(target ? {
          id: viewerTabForPath(
            target.path,
            target.kind === 'remote' ? target.host : undefined,
          ).id,
        } : {}),
        ...(target ? { path: target.path } : {}),
        ...(target?.kind === 'remote' ? { host: target.host } : {}),
      };
      const generation = openDocument(tab, 'right');
      dispatchDocuments({ kind: 'loadSettled', id: tab.id, generation, tab });
    },
    onOpenFile,
    onOpenLink,
    onOpenArtifact,
    /* THE THREE DOORS, offered only where there are tabs to open one in. The
     * ask carries the act rather than a pane, because the pane cannot be named
     * until this surface has read the object. */
    ...(detached ? {
      onArtifactMenu: (event: ReactMouseEvent, artifact: ChatArtifact) => {
        event.preventDefault();
        askWorkspaceMenu({
          x: event.clientX,
          y: event.clientY,
          kind: 'artifact',
          title: artifact.title,
          open: (door: ArtifactDoor) => onOpenArtifact(artifact, door),
        });
      },
      /* A PATH THE TURN ONLY NAMED GETS THE SAME THREE DOORS. It raises the
       * one menu the window already has, so a bare path and a delivered card
       * cannot come to offer different words for the same three acts. */
      onPathMenu: (event: ReactMouseEvent, path: string) => {
        event.preventDefault();
        askWorkspaceMenu({
          x: event.clientX,
          y: event.clientY,
          kind: 'artifact',
          title: path,
          open: (door: ArtifactDoor) => onOpenFile(path, door),
        });
      },
    } : {}),
  }), [
    onRetry, onOpenSettings, onFixProjectPath, onOpenFile, onOpenLink,
    onOpenArtifact, openDocument, detached, accountAlert,
  ]);

  /* His message count, for the away card. It was the detached foot's too
   * until FAULT 8 retired that foot: the thread standing in the detached
   * window IS its own count, and the card behind it keeps the figure. */
  const turnCount = useMemo(
    () => messages.filter((m) => m.role === 'user').length,
    [messages],
  );
  const turnCountRead = `${turnCount} ${turnCount === 1 ? 'message' : 'messages'} · shared with flow`;

  /**
   * IS THE THREAD DRAWN HERE? It is while nothing is detached, and it is again
   * the moment RE-ATTACH sends the chat tab back while the second workspace
   * keeps standing on its other tabs.
   *
   * `nativeWindow` is the seam. In the Tauri child the second window IS this
   * webview, so a re-attached chat belongs to the OTHER window and nothing of
   * it may be drawn behind the card here; in the main webview, and in browser
   * preview where both live in one tree, the thread and its one composer come
   * home. ONE COMPOSER AT A TIME either way (FAULT 8): the window that is not
   * holding the thread renders none.
   */
  const chatHere = !detached || (reattached && !nativeWindow);

  /* THE CHAT TAB IS NAMED BY ITS THREAD, and renamed with it. Every other tab
   * is named by what it holds and this surface never touches those. */
  const currentTitle = current?.title ?? 'Untitled';
  useEffect(() => {
    dispatchDocuments({ kind: 'name', threadTitle: currentTitle });
  }, [currentTitle]);

  const unreadThreads = useChatStore(
    (state) => state.unseenThreadsByProject[project.id],
  );
  const unreadIds = useMemo(
    () => new Set(Object.keys(unreadThreads ?? {})),
    [unreadThreads],
  );

  const paneTab = useCallback(
    (pane: WorkspacePane): ViewerTab | undefined => (
      pane.viewerTabId === undefined
        ? undefined
        : viewer.tabs.find((tab) => tab.id === pane.viewerTabId)
    ),
    [viewer.tabs],
  );
  const renderSurface = useCallback((pane: WorkspacePane): ReactNode => {
    const held = paneTab(pane);
    if (held === undefined) {
      return <div className={ws.paneFill} data-workspace-surface="doc" />;
    }
    return (
      <div className={ws.paneFill} data-workspace-surface={pane.kind}>
        <ViewerPaneBody
          tab={held}
          onOpenFile={onOpenFile}
          onOpenLink={onOpenLink}
        />
      </div>
    );
  }, [paneTab, onOpenFile, onOpenLink]);

  const renderPaneLead = useCallback((pane: WorkspacePane): ReactNode => {
    const held = paneTab(pane);
    if (held === undefined) return null;
    /* THE NOTE LEADS THE COPY, and both sit before the pane's title: a
     * document read out of the server's copy of his Mac folder says so in the
     * bar of the pane holding it. See `ChatViewer.ViewerPaneNote`. */
    return (
      <>
        <ViewerPaneNote tab={held} />
        <ViewerPaneCopy tab={held} />
      </>
    );
  }, [paneTab]);

  const viewerPane = viewer.visible && viewer.tabs.length > 0 ? (
    <ChatViewer
      tabs={viewer.tabs}
      activeId={viewer.activeId}
      onActivate={(id) => dispatchDocuments({ kind: 'activate', id })}
      onClose={(id) => dispatchDocuments({ kind: 'close', id })}
      onOpenFile={onOpenFile}
      onOpenLink={onOpenLink}
    />
  ) : null;

  const thread = currentId === null ? null : (
    <MessageList
      threadId={currentId}
      projectId={project.id}
      reading={transcriptRead}
      emptyLine={CHAT_SEES_LINE}
      actions={actions}
      queued={queued}
      queueHold={queueHold}
      onRemoveQueued={removeQueued}
      onEditQueued={editQueued}
      onRetryRead={() => { void reloadWindow(currentId); }}
      externalLive={remoteOnCurrent
        ? (turnProjection.kind === 'streaming' ? turnProjection.blocks : [])
        : null}
      externalRunning={remoteOnCurrent}
    />
  );

  

  const composerFor = (): JSX.Element | null => (
    currentId === null ? null : (
      <ChatComposer
        project={project}
        threadId={currentId}
        binding={binding}
        capabilities={capabilities}
        running={running}
        stopping={stopping}
        /* A SEND RIGHT NOW JOINS THE QUEUE, and the box says so before he
         * presses anything. It is true of a run on this thread and of a run
         * anywhere else in the app, which is the whole point: the two used to
         * read as different states and one of them refused him. */
        queueing={running || runElsewhere}
        disabledReason={disabledReason}
        sendFault={surfaceFault?.threadId === currentId
          ? surfaceFault.message
          : (currentId === null ? null : faultByThread[currentId] ?? null)}
        restore={restore}
        onRestored={forgetRestore}
        accountAlert={accountAlert}
        /* The dot is about this thread, like every reading beside it. A tmux
         * lane retained by project navigation is a different subject and may
         * be busy while this chat is idle, or idle while this chat answers. */
        threadStatus={running ? 'working' : 'idle'}
        context={contextReading}
        contextRead={contextRead}
        

        quietSince={remoteOnCurrent && turnProjection.kind === 'streaming' && turnProjection.at > 0
          ? turnProjection.at
          : null}
        loop={loop}
        refreshOffer={refreshOffer}
        lastRefresh={lastRefresh}
        onRefresh={refreshOffer === null ? null : askRefresh}
        switching={switching}
        onSeatHome={receiveSeatHome}
        lastUserText={lastUserText}
        onSend={onSend}
        onStop={onStop}
        onStopLoop={onStopLoop}
        onBind={onBind}
        onOpenSettings={null}
        onCreateTask={(seed) => setTaskSeed({ seed })}
      />
    )
  );

  return (
    <section
      className={css.chat}
      data-chat-surface=""
      /* The whole surface takes a file drop while the composer is home: the
       * composer resolves this scope, arms both drop intakes on it and
       * portals the drop veil into it (lib/chatDrop). While the thread is
       * detached the composer stands in the second window and resolves that
       * window's own scope instead, so this one goes quiet. */
      data-chat-drop-scope=""
      data-surface-panel="chat"
      aria-label={`Project chat, ${project.name}`}
      onKeyDown={onSurfaceKeyDown}
    >
      {/* The attached surface keeps its pane frame. The native chat window
        * replaces that frame with the full workspace below. */}
      <div className={`${ps.stage} ${!detached && viewerPane ? ps.h : ps.single} ${css.stage}`} data-chat-stage="">
        <section className={`${dp.pane} ${dp.focused}`} data-chat-pane="">
          <ChatHeader
            project={project}
            detached={detached}
            onDetach={() => {
              if (currentId === null) return;
              if (!nativeRuntime) {
                setPreviewDetached(true);
                return;
              }
              const threadId = currentId;
              /* No local write on the way OUT under Tauri: opening the window
               * notes the shared fact, and `detached` above reads it. */
              void openDetachedChatWindow(project, threadId).then(() => undefined).catch((err) => {
                setSurfaceFault({
                  threadId,
                  message: `The chat window could not open: ${err instanceof Error ? err.message : String(err)}`,
                });
              });
            }}
          />
          {chatHere && currentId !== null && (
            <ThreadArtifactList
              projectId={project.id}
              threadId={currentId}
              variant="attached"
              onOpen={onOpenArtifact}
              openPath={openArtifactPath}
            />
          )}
          {detached && !chatHere ? (
            /* The thread is standing in the detached window: the donor's away
             * card says so, keeps the count honest, and offers the way back. */
            <div className={css.awayBody} data-chat-away="">
              <div className={css.awayCard}>
                <span className={css.awayEmblem}>
                  <Plate kind="project" id={project.id} size={46} />
                </span>
                <span className={css.awaySentence}>
                  This thread is open on your other screen. It stays live here;
                  anything it files or hands off still lands in this project.
                </span>
                <span className={`mono ${css.awayCount}`}>{turnCountRead}</span>
                {
}
                <button
                  type="button"
                  className={`${dp.barButton} ${css.awayButton}`}
                  data-chat-bring=""
                  onClick={() => {
                    void closeDetachedChatWindow(project.id);
                    setPreviewDetached(false);
                  }}
                >
                  BRING IT BACK
                </button>
              </div>
            </div>
          ) : thread}
        </section>
        {chatHere && viewerPane}
      </div>
      {/* ONE COMPOSER AT A TIME (the switching de-jank pass, 2026-08-24):
        * while the thread is detached the composer lives in the detached
        * window ALONE. Two live instances under one thread was most of the
        * detach transition's jank, and the away card above is the main
        * surface's whole honest state. */}
      {chatHere && composerFor()}
      {menuLayer && (
        <DetachedChat
          project={project}
          register={chatRegister}
          onRegister={setChatRegister}
          native={nativeWindow}
          reattached={reattached}
          onReattach={() => {
            if (nativeWindow && onNativeReattach) {
              onNativeReattach();
              return;
            }
            /* THE CHAT TAB GOES BACK AND THE REST STAYS. A workspace holding
             * browser pages, documents and a split is not thrown away to move
             * one tab; a window holding nothing the operator opened has
             * nothing left to be, so it closes as it always did. The board is
             * standing in every one of these windows, so its tab alone is not
             * the answer: `hasOpenedWork` is the question that is. */
            const others = hasOpenedWork(workspace);
            if (nativeWindow) {
              /* The card here is `!detachedHoldsThread`, which this call moves,
               * so there is no local flag to set beside it. */
              void reattachDetachedChatWindow(project.id, others);
              return;
            }
            if (others) setPreviewReattached(true);
            else setPreviewDetached(false);
          }}
          onDetachAgain={() => {
            /* THE MAIN WINDOW HAS TO BE TOLD. It took the thread back on the
             * reattach event and would otherwise keep drawing it, with a second
             * composer under one thread, which is the one thing FAULT 8 ruled
             * out. The shared fact moves here and on the bridge, so the window
             * that gives the composer up and the window that takes it are
             * reading the same answer. */
            if (nativeWindow) {
              transitionDetachedChatPlacement(project.id, { kind: 'detach-again' });
              void publishDetachedChatCommand({ kind: 'detach-again', projectId: project.id });
              return;
            }
            setPreviewReattached(false);
          }}
          messageCount={messages.length}
          threads={threads ?? []}
          currentId={currentId}
          unreadThreads={unreadIds}
          onPickThread={onPickThread}
          onNewThread={onNewThread}
          onArchive={onArchive}
          onRestore={onRestore}
          onRenameThread={onRenameThread}
          workspace={workspace}
          onAddChatPane={() => dispatchDocuments({ kind: 'addChat' })}
          onFocusPane={(at) => dispatchDocuments({ kind: 'focusPane', at })}
          onClosePane={(at) => dispatchDocuments({ kind: 'closePane', at })}
          onOpenPinnedArtifact={onOpenArtifact}
          openArtifactPath={openArtifactPath}
          renderSurface={renderSurface}
          renderPaneLead={renderPaneLead}
          tabStrip={nativeTabStrip}
          composer={reattached ? null : composerFor()}
        >
          {thread}
        </DetachedChat>
      )}
      {taskSeed !== null && (
        <TaskComposer
          project={project}
          seed={taskSeed.seed}
          onCancel={() => setTaskSeed(null)}
          onCreate={onCreateTask}
        />
      )}
    </section>
  );
}
