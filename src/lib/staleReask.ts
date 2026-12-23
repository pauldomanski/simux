/**
 * AN ATTACH DROPPED AS STALE IS ASKED AGAIN ONCE, WHEN NOTHING ELSE WILL ASK (fix 601, 10 Nov 2026).
 *
 * His Mac's journal, 10 Nov 20:05:24Z: "pane-403 the presence check", then 2 ms later "pane-403 stale before the
 * spawn", and nothing after it. The start's generation check (TerminalPane `generationCurrent`) refused, and the frame
 * that started it re-runs only when one of its own fields moves (seat id, workspace, runtime, host, pane id, terminal
 * id, target, the reattach press). A refusal for a reason none of those carry leaves the pane on his screen with no
 * terminal and nothing that will ever ask again.
 *
 * WHEN IT IS RIGHT TO ASK AGAIN, and only then: the frame that asked is still the frame on screen, the seat and its
 * project are still there and not put away, the pane is still in the seat's tabs, and it still holds no terminal. A
 * seat put away (its own flag or its project's) is a TRULY stale start: an archived seat must not attach, so it is never
 * asked again. A pane closed or a seat removed is the same. And it asks ONCE per frame: a second stale answer for the
 * same frame stands, so this can never become a loop.
 *
 * ALL MACS: store facts only, no platform, timing or path assumption.
 */
import type { Project } from '../types/estate';

/** The journal line written when the start is asked again. */
export const STALE_REASK_WORD = 'asked again after a stale start';

export interface StaleReaskFacts {
  projects: readonly Project[];
  sessions: Readonly<Record<string, { tabs: readonly { panes: readonly { id: string; ptyId?: string }[] }[] }>>;
}

export function shouldReaskStale(
  s: StaleReaskFacts,
  o: { agentId: string; paneId: string; stale: boolean; frameOnScreen: boolean; askedAlready: boolean; liveTerminal: boolean },
): boolean {
  if (!o.stale || !o.frameOnScreen || o.askedAlready || o.liveTerminal) return false;
  const project = s.projects.find((p) => p.agents.some((a) => a.id === o.agentId));
  const agent = project?.agents.find((a) => a.id === o.agentId);
  if (!project || !agent || project.archived === true || agent.archived === true) return false;
  const pane = s.sessions[o.agentId]?.tabs.flatMap((t) => t.panes).find((p) => p.id === o.paneId);
  if (!pane) return false;
  return !pane.ptyId;
}
