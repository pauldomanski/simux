/* THE DETACHED CHAT WINDOW'S LIFECYCLE, apart from its face (PERF, 2026-09-24).
 *
 * The rail opens, closes and reads the second window on every project row, so
 * these acts load with the app. The window's own face (components/chat/
 * DetachedChat) is drawn only once a chat is on screen, and it is its own chunk
 * now; while these acts lived in that file the rail's import pulled the whole
 * detached workspace, its thread rail and its message list into the first
 * script. Moved here verbatim; DetachedChat re-exports every name, so callers
 * that still import from there read the same functions. */

import { WebviewWindow, getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { isTauri } from '@tauri-apps/api/core';
import type { Project } from '../../types/estate';
import {
  detachedPlacementFor,
  detachedPlacementHoldsThread,
  detachedPlacementIsOpen,
  useChatStore,
  type DetachedPlacementTransition,
} from '../../store/useChatStore';
import {
  detachedGroupWindowFor,
  ensureDetachedChatTabBridge,
  publishDetachedChatTabEvent,
} from '../../lib/detachedChatWindows';
import {
  DETACHED_PROJECT_QUERY,
  DETACHED_THREAD_QUERY,
  detachedChatLabel,
  nativeDetachedProject,
  noteDetachedChatGone,
  publishDetachedChatCommand,
} from '../../services/chat/DetachedChatProtocol';



export function transitionDetachedChatPlacement(
  projectId: string,
  transition: DetachedPlacementTransition,
): void {
  useChatStore.getState().transitionDetachedPlacement(projectId, transition);
}

export function detachedChatIsOpen(projectId: string): boolean {
  return detachedPlacementIsOpen(detachedPlacementFor(useChatStore.getState(), projectId));
}

/** Is the SECOND window the one holding the chat tab? False while the thread
 *  is home, whether or not that window is still standing on its other tabs. */
export function detachedChatHoldsThread(projectId: string): boolean {
  return detachedPlacementHoldsThread(detachedPlacementFor(useChatStore.getState(), projectId));
}

/** Compatibility seams for harnesses that describe a settled window as two
 *  readings. Product code moves the placement with named lifecycle events. */
export function noteDetachedChatOpen(projectId: string, open: boolean): void {
  transitionDetachedChatPlacement(
    projectId,
    open ? { kind: 'boot-acknowledged' } : { kind: 'destroyed' },
  );
}

export function noteDetachedChatHoldsThread(projectId: string, holds: boolean): void {
  if (holds) {
    transitionDetachedChatPlacement(projectId, { kind: 'detach-again' });
  } else if (detachedChatIsOpen(projectId)) {
    transitionDetachedChatPlacement(projectId, { kind: 'reattach', standing: true });
  }
}

export function useDetachedChatOpen(projectId: string): boolean {
  return useChatStore((state) => (
    detachedPlacementIsOpen(detachedPlacementFor(state, projectId))
  ));
}

export function useDetachedChatHoldsThread(projectId: string): boolean {
  return useChatStore((state) => (
    detachedPlacementHoldsThread(detachedPlacementFor(state, projectId))
  ));
}

/**
 * ONE `tauri://destroyed` LISTENER PER WINDOW, however many presses reach it.
 *
 * The reuse branch below runs on EVERY DETACH onto a window that is already
 * standing, and it used to register a fresh `once` each time. Tauri keeps them
 * all, so the fifth detach left five handlers on one window and the destroy ran
 * `noteDetachedChatGone` five times and every `onGone` five times. The writes
 * are idempotent, which is exactly why it was invisible: a listener leak that
 * looks correct until a caller's `onGone` is not.
 *
 * `held` keeps the LATEST caller's `onGone` rather than the first, because the
 * newest press is the one that owns this window now; the handler that fires
 * takes it and drops it, and the label leaves the set, so the next window under
 * the same label is watched again.
 *
 * THE SET IS A CLAIM THAT A LIVE LISTENER EXISTS, and exactly one thing can make
 * that claim false: a window that never came to exist. The watch is registered
 * on the object BEFORE the creation is awaited, deliberately, so a destroy that
 * lands in that gap is still caught; when creation REJECTS instead, the listener
 * behind the claim is on a window the runtime refused, it can never fire, and
 * the set would go on refusing to watch every later window under that label for
 * the life of the app. `forgetDestroyWatch` is that one case, and the open call
 * spends it on the rejection path.
 */
const destroyWatched = new Set<string>();
const goneHandlers = new Map<string, () => void>();

/** The window never came to exist, so the watch registered for it is not a
 *  watch: drop the claim and the caller's `onGone` with it. */
function forgetDestroyWatch(projectId: string): void {
  destroyWatched.delete(projectId);
  goneHandlers.delete(projectId);
}

function watchDestroyed(
  win: WebviewWindow,
  projectId: string,
  onGone?: () => void,
): void {
  if (onGone) goneHandlers.set(projectId, onGone);
  else goneHandlers.delete(projectId);
  if (destroyWatched.has(projectId)) return;
  destroyWatched.add(projectId);
  void win.once('tauri://destroyed', () => {
    destroyWatched.delete(projectId);
    const held = goneHandlers.get(projectId);
    goneHandlers.delete(projectId);
    const recordedWindow = detachedGroupWindowFor(projectId);
    if (recordedWindow === null || recordedWindow === win.label) {
      noteDetachedChatGone(projectId);
      held?.();
    }
  });
}

/** Open or focus the project's native chat window. False means browser
 * preview, where ProjectChat draws the in-page representation instead. */
export async function openDetachedChatWindow(
  project: Pick<Project, 'id' | 'name'>,
  threadId: string | null,
  onGone?: () => void,
): Promise<boolean> {
  if (!isTauri()) return false;
  await ensureDetachedChatTabBridge();
  transitionDetachedChatPlacement(project.id, { kind: 'detach-requested' });
  const ownLabel = detachedGroupWindowFor(project.id) ?? detachedChatLabel(project.id);
  let label = ownLabel;
  let existing = await WebviewWindow.getByLabel(label);
  if (!existing) {
    const callerProjectId = nativeDetachedProject();
    const callerLabel = callerProjectId === null
      ? null
      : detachedGroupWindowFor(callerProjectId) ?? detachedChatLabel(callerProjectId);
    let detachedWindows: WebviewWindow[] = [];
    try {
      detachedWindows = (await WebviewWindow.getAll())
        .filter((candidate) => candidate.label.startsWith(detachedChatLabel('')));
    } catch {
      /* Older window bridges cannot enumerate. Their own-label behavior is
       * still the correct fallback when no group owner is known. */
    }
    existing = detachedWindows.find((candidate) => candidate.label === callerLabel)
      ?? detachedWindows[0]
      ?? null;
    if (existing) label = existing.label;
  }
  if (existing) {
    watchDestroyed(existing, project.id, onGone);
    await existing.show();
    await existing.setFocus();
    /* THE WINDOW MAY BE STANDING WITH ITS CARD UP. RE-ATTACH leaves it there
     * holding its other tabs, so DETACH onto a window that already exists is
     * the same act DETACH AGAIN is: the second window takes the thread back.
     * Saying it on the bridge is what makes the child drop the card in the
     * same beat this window puts its own composer away. */
    transitionDetachedChatPlacement(project.id, { kind: 'detach-again' });
    await publishDetachedChatTabEvent({
      kind: 'group-activate', targetWindow: label, projectId: project.id,
    });
    await publishDetachedChatCommand({ kind: 'detach-again', projectId: project.id });
    if (threadId) {
      await publishDetachedChatCommand({
        kind: 'thread',
        projectId: project.id,
        threadId,
      });
    }
    return true;
  }
  const url = new URL(window.location.href);
  url.searchParams.set(DETACHED_PROJECT_QUERY, project.id);
  if (threadId) url.searchParams.set(DETACHED_THREAD_QUERY, threadId);
  else url.searchParams.delete(DETACHED_THREAD_QUERY);
  url.hash = '';
  const child = new WebviewWindow(label, {
    url: `${url.pathname}${url.search}`,
    title: `${project.name} Chat`,
    width: 1180,
    height: 780,
    minWidth: 760,
    minHeight: 520,
    center: true,
    focus: true,
  });
  watchDestroyed(child, project.id, onGone);
  try {
    await new Promise<void>((resolve, reject) => {
      void child.once('tauri://created', () => resolve());
      void child.once('tauri://error', (event) => reject(new Error(String(event.payload))));
    });
  } catch (err) {
    /* THE RUNTIME REFUSED THE WINDOW. The watch above is on an object that will
     * never raise a destroy, so leaving the claim standing makes every later
     * window under this label take the early return and go unwatched: it would
     * be destroyed with nobody to note it gone, and the door would read a
     * standing window for the rest of the session. The throw is the caller's,
     * unchanged. */
    forgetDestroyWatch(project.id);
    transitionDetachedChatPlacement(project.id, { kind: 'create-failed' });
    throw err;
  }
  transitionDetachedChatPlacement(project.id, { kind: 'window-created' });
  return true;
}



export async function closeDetachedChatWindow(projectId: string): Promise<boolean> {
  if (!isTauri()) return false;
  await ensureDetachedChatTabBridge();
  transitionDetachedChatPlacement(projectId, { kind: 'destroy-requested' });
  const groupLabel = detachedGroupWindowFor(projectId);
  if (groupLabel !== null) {
    await publishDetachedChatTabEvent({
      kind: 'group-close', targetWindow: groupLabel, projectId,
    });
    return true;
  }
  const child = await WebviewWindow.getByLabel(detachedChatLabel(projectId));
  if (child) await child.destroy();
  noteDetachedChatGone(projectId);
  return true;
}

/**
 * RE-ATTACH: the chat tab goes back to the main window.
 *
 * `keepWindow` is the v3 half. The second workspace can be holding browser
 * pages, documents and the task board beside the chat tab, and destroying it
 * to move ONE tab would throw away every other thing the operator opened.
 * When the window has other tabs it stays, showing the card that says so and
 * offering DETACH AGAIN; when the chat tab is all there is, the window closes
 * as it always did, because a workspace with nothing in it is not one.
 */
export async function reattachDetachedChatWindow(
  projectId: string,
  keepWindow = false,
): Promise<void> {
  if (!isTauri()) return;
  transitionDetachedChatPlacement(projectId, { kind: 'reattach', standing: keepWindow });
  await publishDetachedChatCommand({ kind: 'reattach', projectId, standing: keepWindow });
  const main = await WebviewWindow.getByLabel('main');
  if (main) {
    await main.show();
    await main.setFocus();
  }
  if (!keepWindow) {
    /* The same law as the close door above: destroying this window takes no
     * turn down with it, so there is nothing to announce and nothing to wait
     * for. */
    const current = getCurrentWebviewWindow();
    if (current.label !== 'main') {
      await current.destroy();
      noteDetachedChatGone(projectId);
    }
  }
  /* THE THREAD ALWAYS GOES HOME. THE WINDOW ONLY GOES WHEN IT HAS NOTHING ELSE
   * IN IT. Noting the standing fact false here unconditionally was the whole of
   * the second fault: `keepWindow` skipped the destroy and nothing else, so the
   * window stood while every door that reads this said it did not, and pressing
   * the door that read closed focused the standing child on its own card with
   * no composer under it. */
}
