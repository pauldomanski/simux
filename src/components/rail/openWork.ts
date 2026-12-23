


import { useStore, type State } from '../../store/useStore';
import { laneInboxOpen } from '../AnswersBadge';
import { useAnyLaneStage } from '../../lib/laneStage';
import { hostKey } from '../../lib/presence';
import type { LaneAddress } from '../../lib/laneMap';
import type { Agent, Project } from '../../types/estate';
import type { OneDotTone } from './oneDot';

/** The four readings, each one a case of his open work. */
export interface OpenWorkReadings {
  draft: boolean;
  note: boolean;
  stage: boolean;
  inbox: boolean;
}

/** Any one of them is open work. */
export function openWork(r: OpenWorkReadings): boolean {
  return r.draft || r.note || r.stage || r.inbox;
}

/** THE DOT SHOWS ONLY ONCE HE HAS LEFT THE LANE: never on the row he is in, whatever it holds. */
export function drawsOpenDot(open: boolean, inLane: boolean): boolean {
  return open && !inLane;
}

/** A folded project's name carries the dot while any lane inside holds open work he has left. An open project's rows
 *  carry their own. */
export function headDrawsOpenDot(folded: boolean, lanes: Iterable<{ open: boolean; inLane: boolean }>): boolean {
  if (!folded) return false;
  for (const lane of lanes) if (drawsOpenDot(lane.open, lane.inLane)) return true;
  return false;
}




/** What one row or one folded head draws: its one mark's tone, or the open Dot, never both. */
export interface OneMark {
  dot: OneDotTone | null;
  open: boolean;
}

/** The one rule's tone and his open work, ranked down to the one mark that is drawn. */
export function oneMark(dot: OneDotTone | null, open: boolean): OneMark {
  if (dot === 'fault' || dot === 'account' || dot === 'question' || dot === 'read') return { dot, open: false };
  if (open) return { dot: null, open: true };
  return { dot, open: false };
}

type DraftState = Pick<State, 'sessions' | 'composerDrafts' | 'composerAttachments'>;

/** IS ANYTHING HELD IN THIS LANE'S MESSAGE FIELD? Words that are not blank, or a picture or a file, under any pane of the
 *  seat's own session, or under the key the field uses before the seat has a pane (`unseated:<id>`, ComposerDock). */
export function seatHasDraft(s: DraftState, agentId: string): boolean {
  const keys = [`unseated:${agentId}`];
  for (const tab of s.sessions[agentId]?.tabs ?? []) for (const pane of tab.panes) keys.push(pane.id);
  return keys.some((key) => {
    if ((s.composerDrafts[key] ?? '').trim() !== '') return true;
    const held = s.composerAttachments[key];
    return held !== undefined && (held.pasted.length > 0 || held.files.length > 0);
  });
}

/** The draft and the open inbox of one lane, read off the store as one fact. */
export function seatOpenInStore(s: State, agentId: string, address: LaneAddress): boolean {
  return seatHasDraft(s, agentId) || laneInboxOpen(s, address, agentId);
}

/** One row's open work: its draft, its open inbox, its stage, and the opened note the rail hands it.
 *
 *  THE ROW HE IS IN READS NOTHING (`inLane`): its Dot never shows (`drawsOpenDot`), so it does not watch its own draft,
 *  and his typing in that lane's box repaints no row (tests/perfRenders.test.tsx, "typing in the composer renders
 *  nothing outside the dock": the first key turned this row's reading from false to true and drew it again). Once he
 *  leaves, the row is drawn for that change anyway and reads its open work from then on. */
export function useSeatOpenWork(agentId: string, address: LaneAddress, note: boolean, inLane: boolean): boolean {
  const inStore = useStore((s) => !inLane && seatOpenInStore(s, agentId, address));
  const stage = useAnyLaneStage(inLane ? [] : [agentId]);
  return !inLane && (note || inStore || stage);
}

/** A folded head's dot: any lane of the project, other than the one he is in, holding open work. Read only while the
 *  head is folded, so an open head costs nothing. */
export function useHeadOpenWork(
  project: Project,
  lanes: readonly Agent[],
  folded: boolean,
  inLane: string,
  notes: ReadonlySet<string> | undefined,
): boolean {
  const left = folded ? lanes.filter((a) => a.id !== inLane) : [];
  const inStore = useStore((s) => left.some((a) => seatOpenInStore(s, a.id, { host: hostKey(project), lane: a.workspace })));
  const stage = useAnyLaneStage(left.map((a) => a.id));
  return folded && (inStore || stage || left.some((a) => notes?.has(a.id) === true));
}
