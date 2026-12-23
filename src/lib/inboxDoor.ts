

import { useStore } from '../store/useStore';
import type { LaneAddress } from './laneMap';
import { reportFailure } from './alert';
import { askInboxOpen } from './inboxFold';

/** The window event a project head sends when the app draws no inbox panel: show the inbox tray (and keep it down). */
export const INBOX_TRAY_EVENT = 'dmux-open-inbox-tray';

/** Open the inbox. `showTray` runs where there is no panel; `hideTray` runs where there is one, so no tray stands over it. */
export function openInboxPanel(showTray: () => void, hideTray: () => void): void {
  if (!useStore.getState().stageProto.inboxPanel) {
    showTray();
    return;
  }
  hideTray();
  window.requestAnimationFrame(() => {
    document.querySelector<HTMLElement>('[data-inbox-panel] section[tabindex]')?.focus({ preventScroll: true });
  });
}



export function openAllInbox(keys = true): void {
  useStore.getState().setAnswersLane(null);
  askInboxOpen(keys);
}

/* A project head's press chose its project on purpose; the scope row must not move it to the project in front. It is
 * good for one second, so a later, unrelated open is not held by a press that found the panel already drawn. */
let headScopeAt = 0;

/** A folded head's press opens the inbox on THIS project. */
export function openProjectInbox(projectId: string): void {
  useStore.getState().setInboxProject(projectId);
  headScopeAt = Date.now();
  openInboxPanel(() => window.dispatchEvent(new Event(INBOX_TRAY_EVENT)), () => undefined);
}

/** True once for a head press in the last second (InboxScope reads it as it opens). */
export function takeHeadScope(): boolean {
  const fresh = Date.now() - headScopeAt < 1000;
  headScopeAt = 0;
  return fresh;
}



export function openLaneInboxDoor(address: LaneAddress, laneWord: string): void {
  const opened = useStore.getState().openLaneInbox(address, 'inbox');
  if (!opened.ok) {
    reportFailure(`There was nowhere to open ${laneWord} inbox.`);
    return;
  }
  openInboxPanel(() => window.dispatchEvent(new Event(INBOX_TRAY_EVENT)), () => undefined);
}
