/**
 * A RAIL ROW KEPT UNDER A FORMER LANE NAME (16 Nov 2026, one name per agent, front and back). Assistant's lane was renamed
 * from `ops-queen` to `assistant` on 7 Nov, but her live row kept the old workspace, so SIMUX kept attaching the old
 * tmux session. The names table lists the old address as `formerly` on exactly one lane; this plans the one rewrite of
 * such a row to the lane's current address, so the old name stops being read.
 *
 * PURE. A seat moves only when ALL hold: it is not archived, `current` (lib/laneNames `currentAddress`) gives another
 * address for its workspace, and no other seat already holds that address (two seats never share a lane; the row that
 * holds it is left alone, EXCEPT an archived empty placeholder (isEmptyPlaceholder), which the move removes in the
 * same write and the attach still follows the current name at spawn, lib/pty). A seat is only re-pointed:
 * nothing is archived, deleted or created, and no tmux session is touched. With no table `current` answers every
 * address itself, so nothing moves (ALL MACS: a stranger's box has no such table).
 */
import type { Agent, Project } from '../types/estate';
import { projectHost } from './lanes';

/* The words lib/laneAdopt writes on an adopted seat. Kept here, not imported: laneAdopt imports the store, which imports
 * this file. A test pins them equal to ADOPTED_DESC and ADOPTED_TITLE. */
const ADOPTED_DESC = 'No description yet. SIMUX shows what the repo already says.';
const ADOPTED_TITLE = 'Lead';

export interface FormerSeatMove { agentId: string; from: string; to: string; drop?: string[] }

/**
 * AN EMPTY PLACEHOLDER (steward ruling 16 Nov 2026): an ARCHIVED seat that is only the husk an archive left behind.
 * Strict: every field the store keeps for a seat must say nothing. Archived; the title is empty or "Untitled seat"; no
 * desc, launch line, lane folder, seat sign in or autonomy; the origin is adopted (a lane DMUX made is not a husk); and
 * its tabs are the bare default (none, or one Claude or Shell tab). Anything else is user content and the seat is kept.
 */
export function isEmptyPlaceholder(a: Agent): boolean {
  if (a.archived !== true) return false;
  const title = typeof a.title === 'string' ? a.title.trim() : '';
  const desc = typeof a.desc === 'string' ? a.desc.trim() : '';
  /* AN ADOPTED SEAT NEVER EDITED (18 Nov 2026, his Mac's archived `assistant` row): the seat exactly as lib/laneAdopt
   * adoptedSeat wrote it, title "Lead" and the default desc, with the registry's working folder. Those words were
   * never typed by anyone, so the row is a husk by this rule's own meaning; any other word keeps it. */
  const untouchedAdopt = title === ADOPTED_TITLE && desc === ADOPTED_DESC;
  if (title !== '' && title !== 'Untitled seat' && !untouchedAdopt) return false;
  if (desc !== '' && !untouchedAdopt) return false;
  if (a.launch !== undefined || a.seat !== undefined || a.autonomy !== undefined) return false;
  if (a.laneCwd !== undefined && !untouchedAdopt) return false;
  if (a.origin?.kind !== 'adopted') return false;
  const tabs = Array.isArray(a.tabs) ? a.tabs : [];
  return tabs.length === 0 || (tabs.length === 1 && (tabs[0] === 'Claude' || tabs[0] === 'Codex' || tabs[0] === 'Shell'));
}

export function planFormerSeats(
  projects: readonly Project[],
  current: (workspace: string, host: string) => string,
  /** True when the store keeps something for this seat id beyond the seat row (a picture, a birth receipt). */
  keepsContent: (agentId: string) => boolean = () => false,
): FormerSeatMove[] {
  const moves: FormerSeatMove[] = [];
  for (const project of projects) {
    for (const agent of project.agents) {
      if (agent.archived || typeof agent.workspace !== 'string' || agent.workspace === '') continue;
      const to = current(agent.workspace, projectHost(project));
      if (typeof to !== 'string' || to === '' || to === agent.workspace) continue;
      const holders = projects.flatMap((p) => p.agents).filter((a) => a.id !== agent.id && a.workspace === to);
      if (!holders.every((h) => isEmptyPlaceholder(h) && !keepsContent(h.id))) continue;
      if (moves.some((m) => m.to === to)) continue;
      const drop = holders.map((h) => h.id);
      moves.push(drop.length === 0 ? { agentId: agent.id, from: agent.workspace, to } : { agentId: agent.id, from: agent.workspace, to, drop });
    }
  }
  return moves;
}
