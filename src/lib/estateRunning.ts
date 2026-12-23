


import type { Project } from '../types/estate';
import type { SubagentsFeed } from './laneIntel';
import { laneJobsOf, SUBAGENTS_READ_MAX_AGE_MS } from './laneIntel';
import { runningLabel, runningWork } from './glance';
import { HUB_WORDS, isHubHost } from './hub';
import { canonicalHost, hostLabel, hostTarget } from './lanes';
import { hostKey } from './presence';
import { laneNamer, type LaneNamer } from './laneNames';
import { withThe } from './theWord';
import { sastTime } from './requestsQueue';

/** One agent at work, as the running tray draws it. */
export interface RunningAgent {
  /** The seat's id, so a press can open it. */
  id: string;
  /** The seat's name as the rail draws it: the locked name where the table has a row, else the seat's own. */
  name: string;
  /** The seat's lane address and its project's host, so a surface can ask the table again when it changes. */
  lane: string;
  host: string;
  /** The project the seat sits in. */
  project: string;
  projectId: string;
  /** What it is doing in one line, or null when nothing is running that has a name. */
  task: string | null;
  /** The machine in a sentence ("the server", "the hub"), or null when the host has no plain name. */
  machine: string | null;
  /** The machine as the row's short word ("server", "hub", "own machine"), or null. */
  where: string | null;
  /** Epoch ms the run began, or null when nobody can say. */
  startedAt: number | null;
  /** "12 min", or null when {@link startedAt} is null. */
  elapsed: string | null;
  /** True when the seat itself is working, false when only its sub-agents or rounds are. */
  seatWorking: boolean;
}

export interface RunningInput {
  projects: readonly Project[];
  /** The estate sub-agent sweep (store `subagentsFeed`). */
  subagentsFeed: SubagentsFeed;
  /** When each seat's current run began, epoch ms (store `beltRunStarted`). */
  runStarted: Readonly<Record<string, number>>;
  now: number;
}

/** "under 1 min", "12 min", "2 h 5 min", "3 d 4 h". Short, because it sits in a column. */
export function elapsedWords(ms: number): string {
  const mins = Math.floor(Math.max(0, ms) / 60_000);
  if (mins < 1) return 'under 1 min';
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return mins % 60 === 0 ? `${hours} h` : `${hours} h ${mins % 60} min`;
  const days = Math.floor(hours / 24);
  return hours % 24 === 0 ? `${days} d` : `${days} d ${hours % 24} h`;
}

/**
 * The machine a project's lanes run on, as a sentence says it and as a row says it.
 *
 * A blank host is the workspace server, exactly as `lane_host_or` resolves it. The
 * hub is named, never its ssh line. Any other host is named by the one project
 * on it (`lib/lanes.hostLabel`'s own rule); a host shared by several projects,
 * or by none, has no plain name, and a raw ssh target is never printed.
 */
export function runningMachine(
  project: Pick<Project, 'name' | 'host'>,
  projects: readonly Pick<Project, 'name' | 'host'>[],
): { machine: string; where: string } | null {
  const host = canonicalHost(project.host);
  if (host === '') return { machine: 'the server', where: 'server' };
  if (isHubHost(host)) return { machine: HUB_WORDS, where: 'hub' };
  const named = hostLabel(host, projects);
  if (named === hostTarget(host)) return null;
  return { machine: `${withThe(named)} machine`, where: named === project.name ? 'own machine' : `${named} machine` };
}



export function runningAgents(input: RunningInput, namer: LaneNamer = laneNamer()): RunningAgent[] {
  const rows: RunningAgent[] = [];
  for (const project of input.projects) {
    if (project.archived === true) continue;
    const host = hostKey(project);
    const place = runningMachine(project, input.projects);
    for (const agent of project.agents) {
      if (agent.archived === true) continue;
      const work = runningWork(input.subagentsFeed, host, agent.workspace, input.now);
      const seatWorking = agent.status === 'working';
      const helpersWorking = work !== null && work.kind !== 'shell';
      /* A LIVE LANE JOB COUNTS TOO (the Running pill's source, laneJobsOf), once per seat: this is
       * one boolean in one `continue`, so a seat with a job and a sub-agent is still one row. */
      const jobsRunning = laneJobsOf(input.subagentsFeed[host], agent.workspace, input.now).length > 0;
      if (!seatWorking && !helpersWorking && !jobsRunning) continue;
      const starts: number[] = [];
      const run = input.runStarted[agent.id];
      if (seatWorking && typeof run === 'number' && Number.isFinite(run)) starts.push(run);
      if (work !== null && work.since !== null) starts.push(work.since * 1000);
      const startedAt = starts.length === 0 ? null : Math.min(...starts);
      const elapsed = startedAt === null || startedAt > input.now ? null : elapsedWords(input.now - startedAt);
      rows.push({
        id: agent.id,
        name: namer.name(agent.workspace, agent.name, host),
        lane: agent.workspace,
        host,
        project: project.name,
        projectId: project.id,
        task: work === null ? null : runningLabel(work),
        machine: place?.machine ?? null,
        where: place?.where ?? null,
        startedAt: elapsed === null ? null : startedAt,
        elapsed,
        seatWorking,
      });
    }
  }
  return rows;
}

function list(words: readonly string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

function agents(n: number): string {
  return `${n} agent${n === 1 ? '' : 's'}`;
}

const COPY_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;



export function countCopyLine(count: number, now: number): string {
  const head = count <= 0 ? 'No agent working' : `${agents(count)} working`;
  return `${head}, ${copyMoment(now)}`;
}

/** "9 Nov 2026 23:40 (SAST)": the day in his own zone, then the clock every other time he reads uses. */
function copyMoment(now: number): string {
  const shifted = new Date(now + 2 * 60 * 60 * 1000);
  return `${shifted.getUTCDate()} ${COPY_MONTHS[shifted.getUTCMonth()]} ${shifted.getUTCFullYear()} ${sastTime(now)}`;
}

/**
 * THE LINE HE COPIES FROM THE LEFT SIDE'S OWN COUNT: "47 agents in 11 projects, 9 Nov 2026 23:40 (SAST)". That count is
 * every agent the estate holds that is not archived, at work or not, so this line never says "working": the figure he
 * quotes in public must be the figure the words name (the pitch began with a website that said more agents than ran).
 * `line` is the count's own drawn words ("11 projects, 47 agents"); they are said agents first, as he would quote them.
 */
export function estateCopyLine(projects: number, lanes: number, now: number): string {
  const said = `${agents(lanes)} in ${projects} ${projects === 1 ? 'project' : 'projects'}`;
  return `${said}, ${copyMoment(now)}`;
}

/** The sentence the running pill says on hover and to a screen reader. It names
 *  the agents rather than only counting them, and it never claims a number it
 *  did not count. */
export function runningSentence(rows: readonly RunningAgent[], namer: LaneNamer = laneNamer()): string {
  if (rows.length === 0) return 'No agent is working right now.';
  return `${agents(rows.length)} ${rows.length === 1 ? 'is' : 'are'} working right now: ${list(rows.map((row) => namer.name(row.lane, row.name, row.host)))}.`;
}

/**
 * The tray's headline: how many are at work, and where.
 *
 * "5 agents working: 3 on the server and 2 on the Acme machine." One
 * machine reads "all on the server". A row whose machine has no plain name is
 * counted in the total and left out of the split.
 */
export function runningLine(rows: readonly RunningAgent[]): string {
  if (rows.length === 0) return 'No agent is working right now.';
  const byMachine = new Map<string, number>();
  for (const row of rows) {
    if (row.machine !== null) byMachine.set(row.machine, (byMachine.get(row.machine) ?? 0) + 1);
  }
  const head = `${agents(rows.length)} working`;
  if (byMachine.size === 0) return `${head}.`;
  const known = [...byMachine.values()].reduce((a, b) => a + b, 0);
  if (byMachine.size === 1 && known === rows.length) {
    const [machine] = byMachine.keys();
    const all = rows.length === 1 ? '' : rows.length === 2 ? 'both ' : 'all ';
    return `${head}, ${all}on ${machine}.`;
  }
  const parts = [...byMachine.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([machine, n]) => `${n} on ${machine}`);
  if (known < rows.length) parts.push(`${rows.length - known} elsewhere`);
  return `${head}: ${list(parts)}.`;
}

/**
 * One plain sentence when some rows have no task because their host's sweep
 * could not be read, or null. Said once for the tray, never once per row.
 */
export function runningGap(
  input: Pick<RunningInput, 'projects' | 'subagentsFeed' | 'now'>,
  rows: readonly RunningAgent[],
): string | null {
  const blind = new Set<string>();
  for (const row of rows) {
    if (row.task !== null) continue;
    const project = input.projects.find((p) => p.id === row.projectId);
    if (!project) continue;
    const read = input.subagentsFeed[hostKey(project)];
    if (read && read.kind === 'read' && input.now - read.readAt <= SUBAGENTS_READ_MAX_AGE_MS) continue;
    blind.add(row.machine ?? 'another machine');
  }
  if (blind.size === 0) return null;
  return `What the agents on ${list([...blind])} are doing cannot be read right now.`;
}
