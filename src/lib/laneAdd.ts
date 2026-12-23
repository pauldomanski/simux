


import { useStore } from '../store/useStore';
import { useAgentStarts } from '../store/agentStarts';
import { presetValue } from '../components/avatar/glyphs';
import { linePickToken } from '../components/avatar/glyphSet';
import { JOB_GLYPHS } from '../components/avatar/laneJobs';
import { laneBootVerb, projectHost, serverFolderFor } from './lanes';
import { projectPrefix } from './projectPrefix';
import { isPressLane } from './laneAdoptRecord';
import { mappingConflict } from './mapping';
import { ESTATE_BUILD } from './edition';
import { startAgent, type AgentStartRequest } from './addAgentStart';
import type { Project } from '../types/estate';

/** The steward's tool's own rule for a lane name: lower case letters, digits and hyphens, 2 to 40 characters. */
export const TOOL_LANE_NAME = /^[a-z0-9][a-z0-9-]{1,39}$/;

/** Words that join a name rather than name anything. Left out of the address, kept in the name he reads, and only
 *  when some other word remains. */
export const JOINING_WORDS: ReadonlySet<string> = new Set(['and', 'or', 'the', 'of', 'for', 'a', 'an', 'to', 'with']);

/** The words a lane is named by that name a job of the job table (avatar/laneJobs), and the job each one names. A
 *  closed list, each a decision written down: a word that is a job's name by chance (a lane called "Assistant's phone" is
 *  not the phone job's lane) names nothing unless it is here. Since 14 Oct 2026 the words name jobs, whose glyphs are
 *  the new set's, where they named marks of the old role sheet. Since 22 Oct 2026 the five network words name their
 *  networks' jobs, so a lane added as "TikTok ads" wears the TikTok glyph, not the ads pick (the first word decides). */
export const FACE_WORDS: Readonly<Record<string, string>> = {
  sales: 'sales',
  finance: 'finance',
  accounting: 'finance',
  bookkeeping: 'finance',
  ops: 'ops',
  operations: 'ops',
  marketing: 'marketing',
  copy: 'marketing',
  copywriting: 'marketing',
  lead: 'lead',
  design: 'design',
  studio: 'design',
  web: 'site',
  website: 'site',
  websites: 'site',
  site: 'site',
  seo: 'search',
  geo: 'search',
  search: 'search',
  engineering: 'build',
  developer: 'build',
  build: 'build',
  support: 'care',
  pr: 'pr',
  ads: 'ads',
  brand: 'brand',
  store: 'store',
  tiktok: 'tiktok',
  meta: 'meta',
  instagram: 'instagram',
  youtube: 'youtube',
  linkedin: 'linkedin',
};

 
export const LANE_ADD_SENTENCES = {
  inUse: 'That name is already in use. Try another.',
  unusable: 'Use a name with at least two letters or numbers.',
  gone: 'This project is no longer here.',
} as const;

/** His name as lower case words of letters and digits. */
export function nameWords(typed: string): string[] {
  return typed.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/** The address his name gives, before any prefix: its words joined by hyphens, the joining words left out. */
export function addressSlug(typed: string): string {
  const words = nameWords(typed);
  const kept = words.filter((word) => !JOINING_WORDS.has(word));
  return (kept.length > 0 ? kept : words).join('-');
}

/**
 * The prefix the project's lanes share, read off how they are named: the first hyphen part of every lane address it
 * holds, when every one carries it and at least one has more after it. '' when they share none; null when the project
 * holds no lane at all, which the caller decides.
 */
export function sharedLanePrefix(project: Pick<Project, 'agents'>): string | null {
  const lanes = project.agents.map((agent) => agent.workspace.trim().toLowerCase()).filter(Boolean);
  if (lanes.length === 0) return null;
  const first = lanes[0].split('-')[0];
  if (!/^[a-z0-9]+$/.test(first)) return '';
  const all = lanes.every((lane) => lane === first || lane.startsWith(`${first}-`));
  const some = lanes.some((lane) => lane.startsWith(`${first}-`));
  return all && some ? first : '';
}

/** The prefix a new lane in this project takes. */
export function laneAddPrefix(projects: readonly Project[], project: Project): string {
  const shared = sharedLanePrefix(project);
  return shared ?? projectPrefix(projects, project.id);
}



export function laneAddress(prefix: string, typed: string): string {
  const slug = addressSlug(typed);
  if (!slug) return '';
  const bare = !prefix || slug === prefix || slug.startsWith(`${prefix}-`) || isPressLane(slug);
  const whole = bare ? slug : `${prefix}-${slug}`;
  return whole.slice(0, 40).replace(/-+$/, '');
}

/** The face his name names: a pick of the job glyph (`line-<file>`, avatar/glyphSet) of the first of its words that is
 *  a job, or null for the lane's own face. */
export function laneAddGlyph(typed: string): string | null {
  for (const word of nameWords(typed)) {
    if (JOINING_WORDS.has(word)) continue;
    const job = Object.prototype.hasOwnProperty.call(FACE_WORDS, word) ? FACE_WORDS[word] : null;
    if (job !== null && Object.prototype.hasOwnProperty.call(JOB_GLYPHS, job)) return linePickToken(JOB_GLYPHS[job]);
  }
  return null;
}

/** The one sentence the tool briefs the lane with as its job. */
export function laneAddJob(display: string, projectName: string): string {
  return `${display} for ${projectName}.`;
}



export function laneAddWords(display: string, projectName: string): string {
  return ESTATE_BUILD
    ? `Operator added this lane in SIMUX: ${display} in ${projectName}`
    : `You added this lane in SIMUX: ${display} in ${projectName}`;
}

/** Everything the two clicks settle, from the project and the name alone. */
export interface LaneAddAsk {
  projectId: string;
  lane: string;
  display: string;
  glyph: string | null;
  job: string;
  words: string;
}

export type LaneAddPlan =
  | { kind: 'empty' }
  | { kind: 'refused'; sentence: string }
  | { kind: 'ask'; ask: LaneAddAsk };

/** Is this address already a lane DMUX holds, or one a start is making? */
export function laneInUse(projects: readonly Project[], lane: string, starting: Iterable<string>): boolean {
  if (mappingConflict(projects as Project[], lane) !== null) return true;
  for (const held of starting) if (held === lane) return true;
  return false;
}

/** What the field's Enter does with what he typed. PURE. */
export function planLaneAdd(
  projects: readonly Project[],
  projectId: string,
  typed: string,
  starting: Iterable<string>,
): LaneAddPlan {
  const display = typed.trim();
  if (!display) return { kind: 'empty' };
  const project = projects.find((p) => p.id === projectId);
  if (!project) return { kind: 'refused', sentence: LANE_ADD_SENTENCES.gone };
  const lane = laneAddress(laneAddPrefix(projects, project), display);
  if (!TOOL_LANE_NAME.test(lane)) return { kind: 'refused', sentence: LANE_ADD_SENTENCES.unusable };
  if (laneInUse(projects, lane, starting)) return { kind: 'refused', sentence: LANE_ADD_SENTENCES.inUse };
  return {
    kind: 'ask',
    ask: {
      projectId,
      lane,
      display,
      glyph: laneAddGlyph(display),
      job: laneAddJob(display, project.name),
      words: laneAddWords(display, project.name),
    },
  };
}


/** The two clicks' create: Add agent's start, with the two clicks' answers. */
export function laneAddStartRequest(project: Project, ask: LaneAddAsk): AgentStartRequest {
  const host = projectHost(project);
  const model = host ? 'Unknown' : 'Opus 5.5';
  return {
    projectId: project.id,
    host,
    lane: ask.lane,
    name: ask.display,
    title: ask.display,
    desc: '',
    runtime: 'Claude Code',
    model,
    boot: laneBootVerb('Claude Code', ask.lane, model),
    seat: '',
    cwd: serverFolderFor(project, ''),
    avatar: ask.glyph ? presetValue(ask.glyph) : '',
    stageKey: '',
    twoClick: true,
  };
}



export function submitLaneAdd(projectId: string, typed: string): string | null {
  const projects = useStore.getState().projects;
  const starting = useAgentStarts.getState().starts.map((start) => start.lane);
  const plan = planLaneAdd(projects, projectId, typed, starting);
  if (plan.kind === 'empty') return '';
  if (plan.kind === 'refused') return plan.sentence;
  const project = projects.find((p) => p.id === projectId)!;
  startAgent(laneAddStartRequest(project, plan.ask));
  return null;
}
