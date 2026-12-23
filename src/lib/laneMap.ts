


import { invoke } from '@tauri-apps/api/core';
import type { Agent, Project } from '../types/estate';
import { agentAddresses } from './laneNames';
import { isAssistantLane } from './assistantLane';
import { hostKey } from './presence';
import type { SweptLanes } from './laneAdoptRecord';
import { isTauri } from './pty';

/** One seat, as the estate maps it. Every field is the core's own, verbatim. */
export interface LaneMapRow {
  /** The tmux session and the answers directory name on the server. This is
   *  the name a filed note carries and the name a pause marker takes. */
  lane: string;
  /** The `id` of the seat in DMUX's estate file. */
  agent: string;
  /** The `id` of that seat's project in DMUX's estate file. */
  project: string;
  /** The seat's `workspace` field, which is what DMUX used to match on. */
  workspace: string;
  /** `live` or `archived` as the steward read it. CARRIED, NEVER OBEYED. */
  state: string;
}

/**
 * What this app knows about the mapping right now.
 *
 * `unread` IS NOT AN EMPTY MAPPING, which is the same distinction the answers
 * feed keeps and for the same reason: before the first sweep lands, "no rows"
 * would make every lane unmappable and every plate a monogram, and the surface
 * would have drawn a fact nobody established.
 *
 * AND AN ABSENCE IS NOT A FAILED READ, which is the line the core has always
 * drawn and this side used to throw away. `absent` is the estate ANSWERING
 * that it publishes no mapping: there is nothing to read, no session of this
 * app has ever read one, and every name either direction has ever written came
 * off the seat's own workspace. `unreadable` is a mapping this app could not
 * get at, whether the link, the shape or one malformed row is the reason, on
 * an estate that may well be publishing a mapping an earlier session read.
 *
 * FOR THE LADDER THE TWO ARE ONE STATE: no rows, and the fall back to the
 * workspace match the app had before this file existed. For anything that has
 * to say what it might have MISSED they are opposites, and
 * `store/useStore.pushArchiveMarkers` is the caller that turns on it.
 */
export type LaneMapFeed =
  | { kind: 'unread' }
  | { kind: 'absent'; detail: string }
  | { kind: 'unreadable'; detail: string }
  | { kind: 'read'; rows: LaneMapRow[]; archived?: ArchivedListing };

/** One archived marker on the lane host: `~/.dmux/state/lane-archived/<lane>`
 *  and its mtime in epoch milliseconds on that host's clock. */
export interface ArchivedMarker {
  lane: string;
  mtimeMs: number;
}

/**
 * WHICH LANES CARRY AN ARCHIVED MARKER, read in the mapping sweep's own ssh.
 *
 * `read` IS THE WHOLE LISTING AND NOTHING LESS: the core prints an end line
 * after the last marker and answers `unavailable` for a listing that stopped
 * before it, for a directory it cannot read and for a line it cannot parse. A
 * listing that is not `read` is never an absence, so a cut link can never
 * unarchive a project.
 * ABSENT on the feed is the same as `unavailable`: an older core sent none.
 */
export type ArchivedListing =
  | { kind: 'read'; markers: ArchivedMarker[] }
  | { kind: 'unavailable'; detail: string };

/** One lane on one host. Blank host is the workspace server. */
export interface LaneAddress {
  host: string;
  lane: string;
}

/** Read a current address or a lane-only value saved by an older build. */
export function normalizeLaneAddress(
  value: LaneAddress | string | null,
): LaneAddress | null {
  if (value === null) return null;
  if (typeof value === 'string') return { host: '', lane: value };
  return typeof value.host === 'string' ? value : { host: '', lane: value.lane };
}

/** A stable address key. Estate addresses keep the lane-only spelling. */
export function laneAddressKey(address: LaneAddress): string {
  return address.host === '' ? address.lane : `${address.host}::${address.lane}`;
}

/** Whether two scopes name the same lane on the same host. */
export function sameLaneAddress(
  left: LaneAddress | string | null,
  right: LaneAddress | string | null,
): boolean {
  const a = normalizeLaneAddress(left);
  const b = normalizeLaneAddress(right);
  return a === null || b === null
    ? a === null && b === null
    : a.host === b.host && a.lane === b.lane;
}

/** The rows this feed carries, which is none for everything but a read. */
export function mapRows(feed: LaneMapFeed): readonly LaneMapRow[] {
  return feed.kind === 'read' ? feed.rows : [];
}

/** Why there is no mapping. */
export const NO_LANE_MAP = 'SIMUX keeps no shared lane map.';

/**
 * The estate's lane mapping. SIMUX keeps no shared lane map, so this asks nothing and answers that none is published,
 * the one reading every caller already takes as "the estate maps nothing". NEVER THROWS.
 */
export async function fetchLaneMap(): Promise<LaneMapFeed> {
  return { kind: 'absent', detail: NO_LANE_MAP };
}

/**
 * WHICH SEAT CARRIES THIS WORKSPACE NAME, or none. Rung two of the ladder, and
 * the law DMUX has always kept, moved here whole so there is one copy of it.
 *
 * NEVER GUESS A LANE, which is §9.4's rule: a workspace name is unique on ITS
 * OWN host and nowhere else, so two boxes can each have a `sales`, and walking
 * to the wrong one would be the sibling-chip lie with travel. The answers tree
 * is read off the estate's DEFAULT lane host in one ssh, and a row on that wire
 * carries a lane name and no host at all, so the seat that owns it is the one
 * on the default host. A blank `host` field IS that host.
 *
 * The fallback is deliberate and narrow. When exactly ONE seat in the whole
 * estate carries the name, that is the seat whatever host it names, because
 * there is nothing to confuse it with. When several do, only a default-host
 * match wins, and an estate with two of those answers null: dark and stated
 * beats bound and guessed.
 */
export function seatForWorkspace(projects: readonly Project[], lane: string): Agent | null {
  return workspaceSeat(projects, lane, false);
}



interface SeatCandidate { agent: Agent; host: string; exact: boolean; away: boolean }

/** The four tiers in order. */
function tiers(found: readonly SeatCandidate[]): SeatCandidate[][] {
  return [
    found.filter((m) => !m.away && m.exact),
    found.filter((m) => !m.away && !m.exact),
    found.filter((m) => m.away && m.exact),
    found.filter((m) => m.away && !m.exact),
  ];
}

function workspaceSeat(projects: readonly Project[], lane: string, liveOnly: boolean): Agent | null {
  const names = agentAddresses(lane);
  const all: SeatCandidate[] = [];
  for (const project of projects) {
    const host = hostKey(project);
    for (const agent of project.agents) {
      const exact = agent.workspace === lane;
      /* A former address is the workspace server's own fact (the table's `names`), so it matches a server seat only. */
      if (!exact && !(host === '' && names.includes(agent.workspace))) continue;
      all.push({ agent, host, exact, away: agent.archived === true || project.archived === true });
    }
  }
  /* One seat in the whole estate is the seat, whatever host it names, as it always was. */
  if (all.length === 1) return liveOnly && all[0].away ? null : all[0].agent;
  /* Several: only the default host's seats decide, as they always did, so a live seat on a client box never takes a
   * server lane's note from an archived server seat. Among them, the tiers. */
  for (const tier of tiers(all.filter((m) => m.host === ''))) {
    if (tier.length === 0) continue;
    if (liveOnly && tier[0].away) return null;
    return tier.length === 1 ? tier[0].agent : null;
  }
  return null;
}

/** Which seat carries this workspace on this host, or none. A live seat first, under any of the agent's addresses,
 *  as {@link seatForWorkspace} says; two candidates in the deciding tier answer none. */
export function seatForAddress(
  projects: readonly Project[],
  address: LaneAddress,
): Agent | null {
  const names = agentAddresses(address.lane, address.host);
  const matches: SeatCandidate[] = [];
  for (const project of projects) {
    if (hostKey(project) !== address.host) continue;
    for (const agent of project.agents) {
      const exact = agent.workspace === address.lane;
      if (!exact && !names.includes(agent.workspace)) continue;
      matches.push({ agent, host: address.host, exact, away: agent.archived === true || project.archived === true });
    }
  }
  for (const tier of tiers(matches)) {
    if (tier.length === 0) continue;
    return tier.length === 1 ? tier[0].agent : null;
  }
  return null;
}

/** Which project holds this seat, or null. */
function ownerOf(projects: readonly Project[], agent: Agent | null): Project | null {
  if (!agent) return null;
  return projects.find((p) => p.agents.some((a) => a.id === agent.id)) ?? null;
}




/** The one row every one of these agrees with, or null when they disagree.
 *  Empty answers null too: no rows have nothing to agree about. */
function oneVoice(
  rows: readonly LaneMapRow[],
  same: (a: LaneMapRow, b: LaneMapRow) => boolean,
): LaneMapRow | null {
  const first = rows[0] ?? null;
  if (!first) return null;
  return rows.every((row) => same(first, row)) ? first : null;
}

/** Two rows that put a lane on the same seat. `state` is not compared and
 *  `lane` does not need to be: the callers have already matched on one of them,
 *  and `state` is the column this module carries and never obeys, so two rows
 *  differing only there say the same thing about where the lane is. */
const sameSeat = (a: LaneMapRow, b: LaneMapRow): boolean =>
  a.agent === b.agent && a.project === b.project && a.workspace === b.workspace;

/** Two rows that give a seat the same lane name, which is all the reverse
 *  ladder reads off a row. */
const sameLane = (a: LaneMapRow, b: LaneMapRow): boolean => a.lane === b.lane;

/**
 * WHAT A LANE RESOLVES TO IN DMUX'S OWN ESTATE, down the whole ladder.
 *
 * `seat` is the seat that files under this lane name, `project` is the module
 * it belongs to, and both may be null: a lane this app cannot place is a fact,
 * not a failure, and it is the state the monogram plate exists for. A seat
 * always arrives with its project, so a caller that only wants the logo never
 * has to look the owner up again.
 */
export interface LaneSeat {
  seat: Agent | null;
  project: Project | null;
  /** Did the ESTATE'S OWN MAPPING name this lane? Carried so a surface can
   *  tell "the estate says this is nobody's lane" apart from "the estate was
   *  never asked", which is the difference between a proven and an assumed
   *  absence. */
  mapped: boolean;
}



export function laneSeat(
  projects: readonly Project[],
  feed: LaneMapFeed,
  lane: string,
): LaneSeat {
  const row = oneVoice(mapRows(feed).filter((r) => r.lane === lane), sameSeat);
  if (row) {
    const project = projects.find((p) => p.id === row.project) ?? null;
    if (project) {
      const seat = project.agents.find((a) => a.id === row.agent)
        ?? project.agents.find((a) => a.workspace === row.workspace)
        ?? null;
      /* A ROW THAT PLACES THE LANE ON A SEAT PUT AWAY gives way to the agent's live seat (10 Nov 2026): after a rename the
       * map can hold the new address on an archived twin while the live row keeps the old address. */
      if (seat && (seat.archived === true || project.archived === true)) {
        const live = workspaceSeat(projects, lane, true);
        if (live) return { seat: live, project: ownerOf(projects, live), mapped: true };
      }
      if (seat) return { seat, project, mapped: true };
      

      return { seat: null, project, mapped: true };
    }
  }
  const byWorkspace = seatForWorkspace(projects, lane);
  if (byWorkspace) {
    return { seat: byWorkspace, project: ownerOf(projects, byWorkspace), mapped: row !== null };
  }
  const byId = projects.flatMap((p) => p.agents).filter((a) => a.id === lane);
  if (byId.length === 1) {
    return { seat: byId[0], project: ownerOf(projects, byId[0]), mapped: row !== null };
  }
  return { seat: null, project: null, mapped: row !== null };
}

/**
 * WAS THIS SEAT TAKEN OFF HIS RAIL BY THE LEAVE RULE, AND NOT BY HIM? (10 Oct 2026)
 *
 * The adopt sweep archives the seat of a lane that left the estate's registry, with the flag his own archive sets
 * (lib/laneAdopt, A LANE THAT LEFT THE REGISTRY LEAVES HIS RAIL), and writes the lane on the adopt record's `swept`
 * list. This asks that list, and it asks it only about a seat the rule could have touched: the adopted origin, in a
 * project on the workspace server, under the lane's own name as its workspace. A seat on a client box, a seat this app
 * made and a seat he archived himself are on no list and answer no, whatever the list holds.
 */
export function seatSwept(swept: SweptLanes, project: Project | null, seat: Agent | null): boolean {
  if (!swept || swept.length === 0 || !seat || !project) return false;
  if (seat.archived !== true || seat.origin.kind !== 'adopted' || hostKey(project) !== '') return false;
  return swept.includes(seat.workspace);
}



export function laneArchived(
  projects: readonly Project[],
  feed: LaneMapFeed,
  lane: string,
  swept: SweptLanes,
): boolean {
  

  if (isAssistantLane(lane)) return false;
  const { seat, project } = laneSeat(projects, feed, lane);
  if (project?.archived === true) return true;
  return seat?.archived === true && !seatSwept(swept, project, seat);
}

/** Has the seat at this host-qualified address been archived by him? A named host is a client box, where the leave
 *  rule never acts, so `swept` is read only for the workspace server. */
export function laneAddressArchived(
  projects: readonly Project[],
  feed: LaneMapFeed,
  address: LaneAddress,
  swept: SweptLanes,
): boolean {
  if (address.host === '') return laneArchived(projects, feed, address.lane, swept);
  const seat = seatForAddress(projects, address);
  const project = ownerOf(projects, seat);
  return seat?.archived === true || project?.archived === true;
}



export function archivedLanes(
  projects: readonly Project[],
  feed: LaneMapFeed,
  lanes: readonly string[],
  swept: SweptLanes,
): Set<string> {
  const out = new Set<string>();
  for (const lane of lanes) if (laneArchived(projects, feed, lane, swept)) out.add(lane);
  return out;
}



export function laneForSeat(feed: LaneMapFeed, project: Project, agent: Agent): string {
  const rows = mapRows(feed);
  const byAgent = oneVoice(rows.filter((r) => r.agent === agent.id), sameLane);
  if (byAgent) return byAgent.lane;
  const pair = rows.filter((r) => r.project === project.id && r.workspace === agent.workspace);
  const byPair = oneVoice(pair, sameLane);
  if (byPair) return byPair.lane;
  const byWorkspace = oneVoice(rows.filter((r) => r.workspace === agent.workspace), sameLane);
  if (byWorkspace) return byWorkspace.lane;
  return agent.workspace;
}

/**
 * EVERY LANE ONE ARCHIVE COVERS.
 *
 * Archiving a PROJECT archives its whole rail row, so it covers every seat in
 * it: the steward's own example is `vandelay`, which covers `vandelay`
 * and `demo-watch`. Archiving one SEAT covers that seat's lane alone.
 *
 * A SEAT ALREADY IN THE DRAWER IS STILL COVERED when its project is archived,
 * and that is not a duplicate act: the marker is the state "this lane is put
 * away", and writing one that is already there is what makes the write safe to
 * repeat after a failed link.
 */
export function lanesCovered(
  feed: LaneMapFeed,
  project: Project,
  agent?: Agent,
): string[] {
  const seats = agent ? [agent] : project.agents;
  const out: string[] = [];
  for (const seat of seats) {
    const lane = laneForSeat(feed, project, seat);
    if (lane && !out.includes(lane)) out.push(lane);
  }
  return out;
}



export function lanesToClear(
  projects: readonly Project[],
  feed: LaneMapFeed,
  project: Project,
  agent?: Agent,
): string[] {
  const seats = agent ? [agent] : project.agents;
  const restored = new Set(seats.map((s) => s.id));
  const theirs = new Set<string>();
  for (const row of mapRows(feed)) if (!restored.has(row.agent)) theirs.add(row.lane);
  for (const owner of projects) {
    for (const seat of owner.agents) {
      if (restored.has(seat.id)) continue;
      theirs.add(laneForSeat(feed, owner, seat));
      if (seat.workspace) theirs.add(seat.workspace);
    }
  }
  const out = lanesCovered(feed, project, agent);
  for (const seat of seats) {
    const fallback = seat.workspace;
    if (!fallback || out.includes(fallback)) continue;
    if (theirs.has(fallback)) continue;
    out.push(fallback);
  }
  return out;
}

/** What writing or clearing one archived marker came back as. The core's own
 *  three shapes, relayed and never reinterpreted. */
export type LaneArchiveMark =
  | { kind: 'transportMissing' }
  | { kind: 'refused'; detail: string }
  | { kind: 'done'; remotePath: string; archived: boolean };



export async function markLaneArchived(
  host: string,
  lane: string,
  archived: boolean,
): Promise<LaneArchiveMark> {
  if (!isTauri()) return { kind: 'refused', detail: 'no estate link in the browser harness' };
  try {
    return await invoke<LaneArchiveMark>('lane_archive_mark', { host, lane, archived });
  } catch (err) {
    return { kind: 'refused', detail: err instanceof Error ? err.message : String(err) };
  }
}
