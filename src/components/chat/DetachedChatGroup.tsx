import { invoke } from '@tauri-apps/api/core';
import {
  PhysicalPosition,
  PhysicalSize,
  cursorPosition,
} from '@tauri-apps/api/window';
import { WebviewWindow, getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import {
  useCallback, useEffect, useMemo, useRef, useState,
  type MouseEvent, type ReactNode,
} from 'react';
import { useStore } from '../../store/useStore';
import { useChatStore } from '../../store/useChatStore';
import { useSurfaceStore } from '../../store/useSurfaceStore';
import { listThreads } from '../../services/chat/ChatService';
import { reportNotice, retractFailure } from '../../lib/alert';
import {
  adoptChatTab,
  canAcceptChatTab,
  movedFarEnough,
  openChatTabGroup,
  planChatTabSplit,
  pointInPhysicalRect,
  removeChatTab,
  type ChatTabGroup,
  type ChatTabSnapshot,
  type PhysicalRect,
} from '../../lib/chatTabMerge';
import {
  DETACHED_GROUP_BOOT_QUERY,
  DETACHED_GROUP_QUERY,
  detachedGroupBootFromSearch,
  detachedGroupProjectsFromSearch,
  ensureDetachedChatTabBridge,
  onDetachedChatTabEvent,
  publishDetachedChatTabEvent,
  type DetachedChatTabEvent,
} from '../../lib/detachedChatWindows';
import ProjectChat from './ProjectChat';
import DetachedChatTabStrip from './DetachedChatTabStrip';
import NoticeArea from '../NoticeArea';
import {
  CHAT_WINDOW_DOM_EVENT,
  detachedChatLabel,
  publishDetachedChatCommand,
} from '../../services/chat/DetachedChatProtocol';
import { openDetachedChatWindow, transitionDetachedChatPlacement } from './DetachedChat';

const DRAG_POLL_MS = 16;
const ACCEPT_FRESH_MS = 180;
const BOOT_TIMEOUT_MS = 3000;
const CHAT_STAYED_ATTACHED = 'The chat stayed attached.';

interface DragSession {
  id: string;
  projectId: string;
  start: { x: number; y: number };
  moved: boolean;
  accepted: { targetWindow: string; at: number } | null;
  originalRect: PhysicalRect;
}

interface BootWaiter {
  snapshots: ChatTabSnapshot[];
  activeId: string;
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface Props {
  ownerProjectId: string;
}

function snapshotFor(projectId: string): ChatTabSnapshot {
  const state = useChatStore.getState();
  return {
    projectId,
    threadId: state.threadByProject[projectId] ?? null,
    drafts: { ...state.draftByThread },
  };
}

function installSnapshot(snapshot: ChatTabSnapshot): void {
  const store = useChatStore.getState();
  if (snapshot.threadId !== null) store.setThread(snapshot.projectId, snapshot.threadId);
  Object.entries(snapshot.drafts).forEach(([threadId, draft]) => store.setDraft(threadId, draft));
}

function rectFrom(
  position: { x: number; y: number },
  size: { width: number; height: number },
): PhysicalRect {
  return { x: position.x, y: position.y, width: size.width, height: size.height };
}

function nextId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function releaseReadyListener(ready: Promise<() => void>): () => void {
  let live = true;
  let release: (() => void) | undefined;
  void ready.then((stop) => {
    if (live) release = stop;
    else stop();
  }).catch(() => undefined);
  return () => {
    live = false;
    release?.();
  };
}

export default function DetachedChatGroup({ ownerProjectId }: Props): JSX.Element | null {
  const projects = useStore((state) => state.projects);
  const chatTick = useChatStore((state) => state.chatTick);
  const currentWindow = useMemo(() => getCurrentWebviewWindow(), []);
  const initialIds = useMemo(
    () => detachedGroupProjectsFromSearch(window.location.search, ownerProjectId),
    [ownerProjectId],
  );
  const [group, setGroup] = useState<ChatTabGroup>(
    () => openChatTabGroup(ownerProjectId, initialIds),
  );
  const groupRef = useRef(group);
  const [dropCue, setDropCue] = useState<string | null>(null);
  const cueRef = useRef<{ dragId: string; sourceWindow: string } | null>(null);
  const [activityByProject, setActivityByProject] = useState<Record<string, number>>({});
  const rectRef = useRef<PhysicalRect>({ x: 0, y: 0, width: 0, height: 0 });
  const dragRef = useRef<DragSession | null>(null);
  const pendingMerge = useRef<Extract<DetachedChatTabEvent, { kind: 'merge-request' }> | null>(null);
  const pendingBootstrap = useRef<string | null>(null);
  const bootWaiters = useRef(new Map<string, BootWaiter>());
  const suppressClose = useRef(false);
  const noticeRef = useRef<{ id: number } | null>(null);

  const dismissNotice = useCallback((): void => {
    const notice = noticeRef.current;
    if (notice === null) return;
    noticeRef.current = null;
    retractFailure(notice.id);
  }, []);

  const showStayedAttached = useCallback((): void => {
    dismissNotice();
    noticeRef.current = reportNotice(CHAT_STAYED_ATTACHED);
  }, [dismissNotice]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') dismissNotice();
    };
    const onChatSend = (event: Event): void => {
      const detail = (event as CustomEvent<{ kind?: string }>).detail;
      if (detail?.kind === 'send') dismissNotice();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener(CHAT_WINDOW_DOM_EVENT, onChatSend);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(CHAT_WINDOW_DOM_EVENT, onChatSend);
    };
  }, [dismissNotice]);

  useEffect(() => {
    let live = true;
    void Promise.all(projects.map(async (project) => {
      const threads = await listThreads(project.id).catch(() => []);
      const latest = threads.reduce(
        (held, thread) => Math.max(held, Date.parse(thread.updatedAt) || 0),
        0,
      );
      return [project.id, latest] as const;
    })).then((rows) => {
      if (live) setActivityByProject(Object.fromEntries(rows));
    });
    return () => { live = false; };
  }, [chatTick, projects]);

  useEffect(() => {
    groupRef.current = group;
    useSurfaceStore.getState().setSurface({ kind: 'chat', projectId: group.activeId });
    group.projectIds.forEach((projectId) => {
      transitionDetachedChatPlacement(projectId, { kind: 'boot-acknowledged' });
    });
    void publishDetachedChatTabEvent({
      kind: 'group-state',
      windowLabel: currentWindow.label,
      projectIds: group.projectIds,
      activeId: group.activeId,
    });
  }, [currentWindow.label, group]);

  const refreshRect = useCallback(async (): Promise<PhysicalRect> => {
    const [position, size] = await Promise.all([
      currentWindow.outerPosition(),
      currentWindow.outerSize(),
    ]);
    const rect = rectFrom(position, size);
    rectRef.current = rect;
    return rect;
  }, [currentWindow]);

  useEffect(() => {
    void refreshRect();
    let stopMove: (() => void) | undefined;
    let stopResize: (() => void) | undefined;
    void currentWindow.onMoved(({ payload }) => {
      rectRef.current = { ...rectRef.current, x: payload.x, y: payload.y };
    }).then((release) => { stopMove = release; });
    void currentWindow.onResized(({ payload }) => {
      rectRef.current = { ...rectRef.current, width: payload.width, height: payload.height };
    }).then((release) => { stopResize = release; });
    return () => {
      stopMove?.();
      stopResize?.();
    };
  }, [currentWindow, refreshRect]);

  const spawnGroup = useCallback(async (
    projectIds: string[],
    activeId: string,
    snapshots: ChatTabSnapshot[],
    rect: PhysicalRect,
  ): Promise<void> => {
    await ensureDetachedChatTabBridge();
    const owner = projects.find((project) => project.id === projectIds[0]);
    if (!owner) throw new Error('The chat selected for the new window is no longer in the estate.');
    const label = detachedChatLabel(owner.id);
    if (await WebviewWindow.getByLabel(label)) {
      throw new Error(`${owner.name} already has a detached chat window.`);
    }

    const bootId = nextId('chat-boot');
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        bootWaiters.current.delete(bootId);
        reject(new Error('The new chat window did not acknowledge its mounted tabs.'));
      }, BOOT_TIMEOUT_MS);
      bootWaiters.current.set(bootId, { snapshots, activeId, resolve, reject, timer });
    });
    const url = new URL(window.location.href);
    url.searchParams.set('dmux-chat-project', owner.id);
    url.searchParams.delete('dmux-chat-thread');
    url.searchParams.set(DETACHED_GROUP_QUERY, projectIds.join(','));
    url.searchParams.set(DETACHED_GROUP_BOOT_QUERY, bootId);
    url.hash = '';
    const child = new WebviewWindow(label, {
      url: `${url.pathname}${url.search}`,
      title: `${owner.name} Chat`,
      width: Math.max(760, rect.width),
      height: Math.max(520, rect.height),
      minWidth: 760,
      minHeight: 520,
      visible: false,
      focus: false,
    });
    try {
      await new Promise<void>((resolve, reject) => {
        void child.once('tauri://created', () => resolve());
        void child.once('tauri://error', (event) => reject(new Error(String(event.payload))));
      });
      await child.setPosition(new PhysicalPosition(rect.x, rect.y));
      await child.setSize(new PhysicalSize(rect.width, rect.height));
      await ready;
      await child.show();
      await child.setFocus();
    } catch (error) {
      const waiter = bootWaiters.current.get(bootId);
      if (waiter) {
        clearTimeout(waiter.timer);
        bootWaiters.current.delete(bootId);
      }
      await child.destroy().catch(() => undefined);
      await publishDetachedChatTabEvent({
        kind: 'group-state',
        windowLabel: currentWindow.label,
        projectIds: groupRef.current.projectIds,
        activeId: groupRef.current.activeId,
      });
      throw error;
    }
  }, [currentWindow.label, projects]);

  const removeLocalTab = useCallback((projectId: string): void => {
    setGroup((held) => removeChatTab(held, projectId) ?? held);
  }, []);

  const closeTab = useCallback(async (projectId: string, focusMain = false): Promise<void> => {
    const held = groupRef.current;
    dismissNotice();
    const returnFocus = async (): Promise<void> => {
      if (!focusMain) return;
      const main = await WebviewWindow.getByLabel('main');
      if (main) {
        await main.show();
        await main.setFocus();
      }
    };
    if (held.projectIds.length === 1) {
      await publishDetachedChatCommand({ kind: 'reattach', projectId, standing: false });
      await returnFocus();
      await publishDetachedChatTabEvent({
        kind: 'group-state', windowLabel: currentWindow.label, projectIds: [], activeId: projectId,
      });
      suppressClose.current = true;
      await currentWindow.destroy();
      return;
    }

    if (projectId !== held.ownerProjectId) {
      await publishDetachedChatCommand({ kind: 'reattach', projectId, standing: false });
      removeLocalTab(projectId);
      await publishDetachedChatCommand({ kind: 'placement-destroyed', projectId });
      await returnFocus();
      return;
    }

    try {
      const staying = held.projectIds.filter((id) => id !== projectId);
      const rect = await refreshRect();
      await spawnGroup(staying, staying[0], staying.map(snapshotFor), rect);
      await publishDetachedChatCommand({ kind: 'reattach', projectId, standing: false });
      await returnFocus();
      await publishDetachedChatTabEvent({
        kind: 'group-state', windowLabel: currentWindow.label, projectIds: [], activeId: projectId,
      });
      suppressClose.current = true;
      await currentWindow.destroy();
    } catch {
      showStayedAttached();
    }
  }, [currentWindow, dismissNotice, refreshRect, removeLocalTab, showStayedAttached, spawnGroup]);

  const splitTab = useCallback(async (
    session: DragSession,
    release: { x: number; y: number },
  ): Promise<void> => {
    const held = groupRef.current;
    const plan = planChatTabSplit(held, session.projectId);
    if (!plan) return;
    dismissNotice();
    try {
      if (plan.kind === 'move-adopted') {
        const size = rectRef.current;
        const rect = {
          x: Math.round(release.x - Math.min(220, size.width / 3)),
          y: Math.round(release.y - 24),
          width: size.width,
          height: size.height,
        };
        await spawnGroup([plan.moving], plan.moving, [snapshotFor(plan.moving)], rect);
        removeLocalTab(plan.moving);
        return;
      }

      await spawnGroup(
        plan.staying,
        plan.staying[0],
        plan.staying.map(snapshotFor),
        session.originalRect,
      );
      setGroup(openChatTabGroup(plan.moving, [plan.moving]));
    } catch {
      showStayedAttached();
    }
  }, [dismissNotice, removeLocalTab, showStayedAttached, spawnGroup]);

  const finishDrag = useCallback(async (
    session: DragSession,
    release: { x: number; y: number },
  ): Promise<void> => {
    if (dragRef.current?.id === session.id) dragRef.current = null;
    const accepted = session.accepted;
    if (session.moved && accepted !== null && performance.now() - accepted.at <= ACCEPT_FRESH_MS) {
      await publishDetachedChatTabEvent({
        kind: 'merge-request',
        dragId: session.id,
        sourceWindow: currentWindow.label,
        targetWindow: accepted.targetWindow,
        snapshot: snapshotFor(session.projectId),
      });
      return;
    }
    if (session.moved) await splitTab(session, release);
  }, [currentWindow.label, splitTab]);

  const pollDrag = useCallback(async (session: DragSession): Promise<void> => {
    if (dragRef.current?.id !== session.id) return;
    try {
      const point = await cursorPosition();
      session.moved ||= movedFarEnough(session.start, point);
      await publishDetachedChatTabEvent({
        kind: 'drag-hover',
        dragId: session.id,
        sourceWindow: currentWindow.label,
        sourceTabCount: groupRef.current.projectIds.length,
        projectId: session.projectId,
        projectName: projects.find((project) => project.id === session.projectId)?.name ?? 'Chat',
        x: point.x,
        y: point.y,
      });
      const down = await invoke<boolean>('native_primary_button_down');
      if (down) {
        window.setTimeout(() => { void pollDrag(session); }, DRAG_POLL_MS);
      } else {
        await finishDrag(session, point);
      }
    } catch {
      dragRef.current = null;
      showStayedAttached();
    }
  }, [currentWindow.label, finishDrag, projects, showStayedAttached]);

  const startDrag = useCallback(async (
    projectId: string,
    event: MouseEvent<HTMLElement>,
  ): Promise<void> => {
    if (event.button !== 0) return;
    try {
      setGroup((held) => ({ ...held, activeId: projectId }));
      dismissNotice();
      const [point, rect] = await Promise.all([cursorPosition(), refreshRect()]);
      const session: DragSession = {
        id: nextId('chat-drag'),
        projectId,
        start: point,
        moved: false,
        accepted: null,
        originalRect: rect,
      };
      dragRef.current = session;
      void pollDrag(session);
      if (projectId === groupRef.current.ownerProjectId) {
        await currentWindow.startDragging();
      }
    } catch {
      dragRef.current = null;
      showStayedAttached();
    }
  }, [currentWindow, dismissNotice, pollDrag, refreshRect, showStayedAttached]);

  useEffect(() => releaseReadyListener(onDetachedChatTabEvent((event) => {
    if (event.kind === 'drag-hover' && event.sourceWindow !== currentWindow.label) {
      const accepted = canAcceptChatTab(
        event.sourceWindow,
        event.sourceTabCount,
        event.projectId,
        currentWindow.label,
        groupRef.current.projectIds,
      ) && pointInPhysicalRect(event, rectRef.current);
      if (accepted) {
        cueRef.current = { dragId: event.dragId, sourceWindow: event.sourceWindow };
        setDropCue(event.projectName);
      } else if (cueRef.current?.dragId === event.dragId) {
        cueRef.current = null;
        setDropCue(null);
      }
      void publishDetachedChatTabEvent({
        kind: 'drag-accept',
        dragId: event.dragId,
        sourceWindow: event.sourceWindow,
        targetWindow: currentWindow.label,
        accepted,
      });
      return;
    }

    if (event.kind === 'drag-accept' && event.sourceWindow === currentWindow.label) {
      const session = dragRef.current;
      if (!session || session.id !== event.dragId) return;
      if (event.accepted) {
        session.accepted = { targetWindow: event.targetWindow, at: performance.now() };
      } else if (session.accepted?.targetWindow === event.targetWindow) {
        session.accepted = null;
      }
      return;
    }

    if (event.kind === 'merge-request' && event.targetWindow === currentWindow.label) {
      if (cueRef.current?.dragId !== event.dragId) return;
      installSnapshot(event.snapshot);
      pendingMerge.current = event;
      cueRef.current = null;
      setDropCue(null);
      setGroup((held) => adoptChatTab(held, event.snapshot.projectId));
      return;
    }

    if (event.kind === 'merge-ack' && event.sourceWindow === currentWindow.label) {
      const session = dragRef.current;
      if (session !== null && session.id !== event.dragId) return;
      void publishDetachedChatTabEvent({
        kind: 'group-state',
        windowLabel: currentWindow.label,
        projectIds: [],
        activeId: event.projectId,
      }).then(async () => {
        suppressClose.current = true;
        const target = await WebviewWindow.getByLabel(event.targetWindow);
        if (target) await target.setFocus();
        await currentWindow.destroy();
      });
      return;
    }

    if (event.kind === 'group-activate' && event.targetWindow === currentWindow.label) {
      setGroup((held) => adoptChatTab(held, event.projectId));
      return;
    }

    if (event.kind === 'group-close' && event.targetWindow === currentWindow.label) {
      if (groupRef.current.projectIds.includes(event.projectId)) void closeTab(event.projectId);
      return;
    }

    if (event.kind === 'group-ready') {
      const waiter = bootWaiters.current.get(event.bootId);
      if (!waiter) return;
      void publishDetachedChatTabEvent({
        kind: 'group-bootstrap',
        targetWindow: event.targetWindow,
        bootId: event.bootId,
        snapshots: waiter.snapshots,
        activeId: waiter.activeId,
      });
      return;
    }

    if (event.kind === 'group-bootstrap' && event.targetWindow === currentWindow.label) {
      event.snapshots.forEach(installSnapshot);
      pendingBootstrap.current = event.bootId;
      setGroup({
        ...openChatTabGroup(ownerProjectId, event.snapshots.map((row) => row.projectId)),
        activeId: event.activeId,
      });
      return;
    }

    if (event.kind === 'group-bootstrapped') {
      const waiter = bootWaiters.current.get(event.bootId);
      if (!waiter) return;
      clearTimeout(waiter.timer);
      bootWaiters.current.delete(event.bootId);
      waiter.resolve();
    }
  })), [closeTab, currentWindow, ownerProjectId]);

  useEffect(() => {
    const request = pendingMerge.current;
    if (request && group.projectIds.includes(request.snapshot.projectId)) {
      pendingMerge.current = null;
      window.requestAnimationFrame(() => {
        void publishDetachedChatTabEvent({
          kind: 'merge-ack',
          dragId: request.dragId,
          sourceWindow: request.sourceWindow,
          targetWindow: currentWindow.label,
          projectId: request.snapshot.projectId,
        });
      });
    }
    const bootId = pendingBootstrap.current;
    if (bootId !== null) {
      pendingBootstrap.current = null;
      window.requestAnimationFrame(() => {
        void publishDetachedChatTabEvent({
          kind: 'group-bootstrapped', targetWindow: currentWindow.label, bootId,
        });
      });
    }
  }, [currentWindow.label, group]);

  useEffect(() => {
    const bootId = detachedGroupBootFromSearch(window.location.search);
    if (bootId !== null) {
      void publishDetachedChatTabEvent({
        kind: 'group-ready', targetWindow: currentWindow.label, bootId,
      });
    }
  }, [currentWindow.label]);

  useEffect(() => {
    let release: (() => void) | undefined;
    void currentWindow.onCloseRequested((event) => {
      if (suppressClose.current) return;
      event.preventDefault();
      void (async () => {
        for (const projectId of groupRef.current.projectIds) {
          await publishDetachedChatCommand({ kind: 'reattach', projectId, standing: false });
        }
        await publishDetachedChatTabEvent({
          kind: 'group-state',
          windowLabel: currentWindow.label,
          projectIds: [],
          activeId: groupRef.current.activeId,
        });
        suppressClose.current = true;
        await currentWindow.destroy();
      })();
    }).then((stop) => { release = stop; });
    return () => { release?.(); };
  }, [currentWindow]);

  useEffect(() => () => {
    bootWaiters.current.forEach((waiter) => {
      clearTimeout(waiter.timer);
      waiter.reject(new Error('The source chat window closed during tab handoff.'));
    });
    bootWaiters.current.clear();
  }, []);

  const shownProjects = group.projectIds
    .map((projectId) => projects.find((project) => project.id === projectId))
    .filter((project): project is NonNullable<typeof project> => project !== undefined);
  const availableProjects = projects
    .filter((project) => !group.projectIds.includes(project.id))
    .sort((left, right) => (
      (activityByProject[right.id] ?? 0) - (activityByProject[left.id] ?? 0)
    ));
  if (shownProjects.length === 0) return null;

  const strip: ReactNode = (
    <DetachedChatTabStrip
      projects={shownProjects}
      activeId={group.activeId}
      dropProjectName={dropCue}
      onPick={(projectId) => setGroup((held) => ({ ...held, activeId: projectId }))}
      onClose={(projectId) => { void closeTab(projectId); }}
      onDragStart={(projectId, event) => { void startDrag(projectId, event); }}
      availableProjects={availableProjects}
      onAdd={(project) => {
        const threadId = useChatStore.getState().threadByProject[project.id] ?? null;
        void openDetachedChatWindow(project, threadId).catch(() => undefined);
      }}
    />
  );

  return (
    <div data-detached-chat-group="" data-chat-tab-count={shownProjects.length}>
      {shownProjects.map((project) => {
        const active = project.id === group.activeId;
        return (
          <div
            key={project.id}
            data-chat-tab-panel={project.id}
            data-chat-tab-active={active ? '' : undefined}
            hidden={!active}
          >
            <ProjectChat
              project={project}
              nativeDetached
              active={active}
              nativeTabStrip={active ? strip : null}
              onNativeReattach={() => { void closeTab(project.id, true); }}
            />
          </div>
        );
      })}
      <NoticeArea />
    </div>
  );
}
