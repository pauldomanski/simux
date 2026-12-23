/* THE DRAFT THE DOCK SHOWS FOR AN AGENT, AND THE PANE IT TYPES INTO, by the dock's own rule (ComposerDock `draftKey`).
 *
 * Moved here, unchanged, from components/onboarding/hello/flow at the features join (21 Oct 2026), which still exports
 * both: quote a line back (lib/quoteBack) reads the draft key, and lib/shortcuts imports quoteBack, so through flow the
 * keyboard layer drew the whole onboarding flow and its agent template (a `?raw` Markdown file) into every bundle of the
 * lane chat. This module needs only the store. */
import { useStore } from '../store/useStore';
import { paneHasComposer, paneKind, type Pane } from '../types/estate';

/** The pane the dock types into for this agent, by the dock's own rule
 *  (ComposerDock: the focused pane when it is a terminal, else the MAIN pane
 *  with a composer). */
export function composerPaneFor(agentId: string): Pane | undefined {
  const session = useStore.getState().sessions[agentId];
  if (!session) return undefined;
  const tab = session.tabs[session.active];
  const focused = tab?.panes[tab.focus];
  const panes = session.tabs.flatMap((t) => t.panes);
  const main = panes.find((p) => paneHasComposer(p) && p.label === 'MAIN') ?? panes.find((p) => paneHasComposer(p));
  return focused && paneKind(focused) !== 'terminal' ? main : focused;
}

/** The draft the dock shows for this agent (ComposerDock's `draftKey`). */
export function composerDraftKey(agentId: string): string {
  return composerPaneFor(agentId)?.id || `unseated:${agentId}`;
}
