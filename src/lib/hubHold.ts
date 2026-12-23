


import { invoke } from '@tauri-apps/api/core';
import { presenceOf, useStore, type State } from '../store/useStore';
import { noteBoot } from './bootJournal';
import { laneForSeat, mapRows, type LaneMapRow } from './laneMap';
import { mappingConflict, seatIdFor } from './mapping';
import { isTauri } from './pty';
import { ADOPTED_LANE, type Agent, type Project } from '../types/estate';

/** What the plan reads. A slice, so a test can hand it an estate without a
 *  store, as `autoAttach.AttachEvidence` does. */
export type HoldEvidence = Pick<
  State, 'projects' | 'sessions' | 'laneMap' | 'hostPresence' | 'absentFacts'
> & {
  /** New lane to the lane its face says it was renamed from. Absent means no face was read that names one. */
  formerly?: ReadonlyMap<string, string>;
};

/** Why one map row is not being added. `null` means it is. */
export type HoldSkip =
  | 'not live'
  | 'unsafe name'
  | 'already held'
  | 'no project'
  | 'project archived'
  | 'not present'
  | null;

export interface HoldReading {
  lane: string;
  project: string;
  skip: HoldSkip;
}

export interface HoldPlan {
  /** Seats to add, each to the project the map names. */
  adopt: Array<{ projectId: string; agent: Agent }>;
  /** Hub seats that follow a renamed lane: the seat keeps its id and points at the new lane `to`. */
  carry: Array<{ agentId: string; to: string }>;
   
  archive: string[];
   
  restore: string[];
  /** Every map row's reading, for the journal and the tests. */
  readings: HoldReading[];
}

/** The project that takes a live lane whose own project the hub layout does not have. */
export const ESTATE_PROJECT = 'workspacegroup';

/** The estate reader's own lane rule: letters, digits, dash, underscore. */
const LANE_NAME = /^[A-Za-z0-9_-]{1,40}$/;

/** The words a seat added by the hold wears, the same Add agent writes for an
 *  adopted lane with nothing typed. */
const HELD_DESC = 'No description yet. SIMUX shows what the repo already says.';

/** The seat an attach through Add agent would make for this lane. */
export function heldSeat(lane: string): Agent {
  return {
    id: seatIdFor(lane),
    name: lane,
    title: 'Untitled account',
    workspace: lane,
    runtime: 'Claude Code',
    model: 'Opus 5.5',
    status: 'offline',
    desc: HELD_DESC,
    tabs: ['Claude'],
    origin: ADOPTED_LANE,
  };
}

/** Every lane some seat in this layout already covers, by the map's ladder. */
function coveredLanes(s: HoldEvidence): Set<string> {
  const out = new Set<string>();
  for (const project of s.projects) {
    for (const agent of project.agents) {
      out.add(agent.workspace);
      out.add(laneForSeat(s.laneMap, project, agent));
    }
  }
  return out;
}

/** The one state every row naming this seat exactly agrees on, or null. */
function mapStateFor(rows: readonly LaneMapRow[], agent: Agent): string | null {
  const mine = rows.filter((r) => r.agent === agent.id && r.workspace === agent.workspace);
  if (!mine.length) return null;
  const first = mine[0].state;
  return mine.every((r) => r.state === first) ? first : null;
}

/**
 * What the agent instance should change in its layout, given the map.
 *
 * PURE. The whole rule is here so it can be pinned without a store or a host.
 */
export function planHubHold(s: HoldEvidence): HoldPlan {
  const plan: HoldPlan = { adopt: [], carry: [], archive: [], restore: [], readings: [] };
  if (s.laneMap.kind !== 'read') return plan;
  const rows = mapRows(s.laneMap);
  const covered = coveredLanes(s);
  const planned = new Set<string>();
  const carried = new Set<string>();
  for (const row of rows) {
    const reading = (skip: HoldSkip): void => {
      plan.readings.push({ lane: row.lane, project: row.project, skip });
    };
    if (row.state !== 'live') { reading('not live'); continue; }
    if (!LANE_NAME.test(row.lane)) { reading('unsafe name'); continue; }
    if (covered.has(row.lane) || planned.has(row.lane)
      || mappingConflict(s.projects as Project[], row.lane) !== null) {
      reading('already held');
      continue;
    }
    /* A LIVE LANE WHOSE PROJECT THIS LAYOUT LACKS GOES INTO THE ESTATE (7 Nov 2026, see THE ESTATE TAKES WHAT HAS NO
     * PROJECT). It reaches here only when no seat covers it anywhere, which the check above has already proven. */
    const project = s.projects.find((p) => p.id === row.project) ?? s.projects.find((p) => p.id === ESTATE_PROJECT);
    if (!project) { reading('no project'); continue; }
    if (project.archived) { reading('project archived'); continue; }
    const agent = heldSeat(row.lane);
    /* A RENAMED LANE'S SEAT MOVES (see A RENAME CARRIES THE HUB SEAT): the old lane's seat in this project, which the
     * map archives, follows the face's `formerly` to this lane instead of being archived beside a bare new seat. */
    const old = s.formerly?.get(row.lane);
    const oldSeat = old === undefined ? undefined
      : project.agents.find((a) => a.workspace === old && !a.archived && mapStateFor(rows, a) === 'archived');
    if (oldSeat && presenceOf(s, project, { ...oldSeat, workspace: row.lane }) === 'PRESENT') {
      planned.add(row.lane);
      carried.add(oldSeat.id);
      plan.carry.push({ agentId: oldSeat.id, to: row.lane });
      reading(null);
      continue;
    }
    if (presenceOf(s, project, agent) !== 'PRESENT') { reading('not present'); continue; }
    planned.add(row.lane);
    plan.adopt.push({ projectId: project.id, agent });
    reading(null);
  }
  for (const project of s.projects) {
    for (const agent of project.agents) {
      const state = mapStateFor(rows, agent);
      if (state === 'archived' && !agent.archived && !carried.has(agent.id)) plan.archive.push(agent.id);
      if (state === 'live' && agent.archived && !project.archived) plan.restore.push(agent.id);
    }
  }
  return plan;
}

/** Is there anything in this plan to write? */
export function planMoves(plan: HoldPlan): boolean {
  return plan.adopt.length > 0 || plan.carry.length > 0 || plan.archive.length > 0 || plan.restore.length > 0;
}

/**
 * The live lanes whose face could save an archived hub seat: for every project holding a live hub seat the map
 * archives, the live map lanes of that project that no seat covers yet. PURE.
 */
export function renameCandidates(s: HoldEvidence): string[] {
  if (s.laneMap.kind !== 'read') return [];
  const rows = mapRows(s.laneMap);
  const covered = coveredLanes(s);
  const out = new Set<string>();
  for (const project of s.projects) {
    if (project.archived) continue;
    if (!project.agents.some((a) => !a.archived && mapStateFor(rows, a) === 'archived')) continue;
    for (const row of rows) {
      if (row.project === project.id && row.state === 'live' && LANE_NAME.test(row.lane) && !covered.has(row.lane)) {
        out.add(row.lane);
      }
    }
  }
  return [...out];
}

/** One lane's face, read from the workspace server: the lane it was renamed from, or null for none or unreadable. */
async function formerOf(lane: string): Promise<string | null> {
  try {
    /* Loaded here, not at the top, because lib/laneAdopt imports this file. */
    const { readLaneFace, LANE_FACES_DIR } = await import('./laneAdopt');
    const { ESTATE_HOST } = await import('./seats');
    const read = readLaneFace(lane, await invoke<unknown>('read_doc', { host: ESTATE_HOST, path: `${LANE_FACES_DIR}/${lane}.json` }));
    return read.kind === 'face' ? read.face.formerly ?? null : null;
  } catch {
    return null;
  }
}



export async function isAgentInstance(): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    return (await invoke<boolean>('dmux_agent_instance')) === true;
  } catch {
    return false;
  }
}



export async function askPressCopy(): Promise<readonly string[] | null> {
  if (!isTauri()) return null;
  try {
    const lanes = await invoke<string[] | null>('dmux_press_copy');
    return Array.isArray(lanes) ? lanes : null;
  } catch {
    return null;
  }
}

/**
 * Keep the agent instance's layout holding every registered lane, for the life
 * of the window. A no-op on any instance that is not the agent instance.
 *
 * WOKEN BY THE STORE, and it plans only when one of the four things it reads
 * has changed, so a burst of terminal traffic costs a reference comparison.
 */
export function startHubHold(o: { agentInstance?: () => Promise<boolean> } = {}): () => void {
  let stopped = false;
  let unsubscribe: () => void = () => undefined;
  let seen: readonly unknown[] = [];
  let applying = false;
  /* Faces already read, by lane: the former lane, or null. An unreadable face is null too, so a plan is never held for
   * longer than one read. */
  const formers = new Map<string, string | null>();
  const asking = new Set<string>();

  const apply = (): void => {
    if (stopped || applying) return;
    const s = useStore.getState();
    const now = [s.projects, s.laneMap, s.hostPresence, s.absentFacts];
    if (now.every((v, i) => v === seen[i])) return;
    /* WAIT FOR THE FACES THAT COULD SAVE A SEAT, then plan again (see A RENAME CARRIES THE HUB SEAT). */
    const unread = renameCandidates(s).filter((lane) => !formers.has(lane));
    if (unread.length > 0) {
      const fresh = unread.filter((lane) => !asking.has(lane));
      for (const lane of fresh) asking.add(lane);
      if (fresh.length > 0) {
        void Promise.all(fresh.map(async (lane) => { formers.set(lane, await formerOf(lane)); })).then(() => {
          for (const lane of fresh) asking.delete(lane);
          if (stopped) return;
          seen = [];
          apply();
        });
      }
      return;
    }
    seen = now;
    const formerly = new Map<string, string>();
    for (const [lane, old] of formers) if (old) formerly.set(lane, old);
    const plan = planHubHold({ ...s, formerly });
    if (!planMoves(plan)) return;
    applying = true;
    try {
      s.holdRegisteredLanes(plan);
    } finally {
      applying = false;
    }
    for (const { agent } of plan.adopt) {
      noteBoot(agent.id, `hub hold: registered lane ${agent.workspace} added to this layout`);
    }
    for (const { agentId, to } of plan.carry) {
      noteBoot(agentId, `hub hold: the lane was renamed, so this seat now follows ${to}`);
    }
    for (const id of plan.archive) noteBoot(id, 'hub hold: the lane map says archived');
    for (const id of plan.restore) noteBoot(id, 'hub hold: the lane map says live');
  };

  void (o.agentInstance ?? isAgentInstance)().then((agent) => {
    if (!agent || stopped) return;
    unsubscribe = useStore.subscribe(apply);
    apply();
  });

  return () => {
    stopped = true;
    unsubscribe();
  };
}
