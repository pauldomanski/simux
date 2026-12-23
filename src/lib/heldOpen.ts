

import { useStore } from '../store/useStore';
import { paneKind } from '../types/estate';
import { backToChat, laneTabOf } from './chatView';
import { stageKindOf } from './laneStage';
import { openOnStage } from './laneStageDoor';
import { heldPageView } from './browserTabsSaved';
import { failureText, reportFailure } from './alert';
import { openWebLink } from './webLink';

/** Open the thing this seat holds in the tab at `index`. */
export function openHeld(agentId: string, index: number): void {
  const st = useStore.getState();
  const session = st.sessions[agentId];
  const tab = session?.tabs[index];
  const pane = tab?.panes[0];
  const lane = session === undefined ? -1 : laneTabOf(session.tabs);
  const chat = st.projects.flatMap((p) => p.agents).find((a) => a.id === agentId)?.runtime === 'Claude Code';
  if (chat && st.simpleMode && st.agent === agentId && session !== undefined && tab !== undefined && lane !== -1
    && pane !== undefined && paneKind(pane) === 'doc' && pane.location !== undefined) {
    const kind = stageKindOf(pane.location);
    if (kind !== null) {
      /* Back to the chat first, without folding: the piece that is up is about to be replaced, or is this one. The
       * stage's one door puts it up, at the size the page and his last choice call for (the flip, 10 Oct 2026). */
      backToChat(agentId);
      if (session.active !== lane) st.selectTab(lane);
      void openOnStage(agentId, { paneId: pane.id, kind, location: pane.location, name: tab.label });
      return;
    }
  }
  /* A PAGE HELD BY THE OLDER BROWSER (the browser audit's fix 1, 16 Nov 2026) is never brought to the front: that
   * browser is no longer drawn. Its address opens as a tab of its project's browser, through the link door, the way any
   * link does (lib/webLink `openWebLink`, the lane on screen; General's browser for a page that named no project). */
  if (pane !== undefined && paneKind(pane) === 'web') {
    if (pane.url !== undefined && pane.url !== '') {
      void openWebLink(pane.url, undefined, heldPageView(pane.browserProject, st.projects))
        .catch((err: unknown) => reportFailure('Could not open that page.', failureText(err)));
    }
    return;
  }
  if (st.agent === agentId) st.selectTab(index);
}
