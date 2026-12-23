


import type { Agent, Project } from '../types/estate';
import type { ProjectKind } from './projectKind';
import { LANE_JOBS, JOB_GLYPHS, networkJobOf } from '../components/avatar/laneJobs';

/** What each job is for, in one sentence, by the job table's own keys (avatar/laneJobs `JOB_GLYPHS`). */
export const JOB_SENTENCES: Readonly<Record<string, string>> = {
  sales: 'It finds new clients and talks to them.',
  finance: 'It keeps the books and the cash.',
  ops: 'It keeps the work running and fixes what stops it.',
  marketing: 'It tells people about the work.',
  checks: 'It checks finished work before it reaches you.',
  build: 'It builds and ships the work.',
  lead: 'It leads the project: it plans the work, briefs the other agents and answers to you.',
  store: 'It runs the online store.',
  site: 'It builds and looks after the website.',
  ads: 'It makes and runs the ads.',
  design: 'It designs how things look.',
  search: 'It gets the work found in search.',
  pr: 'It looks after the press and the public word.',
  chat: 'It answers the client\'s messages.',
  care: 'It looks after the clients who pay.',
  watch: 'It watches what rivals are doing.',
  fixes: 'It repairs what breaks.',
  efficiency: 'It finds waste and makes the work cheaper.',
  trials: 'It tries new tools before the estate takes them on.',
  app: 'It builds the app.',
  onboarding: 'It brings new projects in.',
  browser: 'It runs the browser that works for you.',
  evals: 'It builds the pass or fail pictures you judge.',
  phone: 'It builds for the phone.',
  x: 'It writes your posts on X.',
  dj: 'It plays and picks the music.',
  fitness: 'It runs the fitness work.',
  party: 'It plans the party.',
  direction: 'It sets the direction.',
  brand: 'It looks after the brand.',
  tiktok: 'It runs the work on TikTok.',
  meta: 'It runs the work on Meta.',
  instagram: 'It runs the work on Instagram.',
  youtube: 'It runs the work on YouTube.',
  linkedin: 'It runs the work on LinkedIn.',
};

/** A seat's title the app wrote for it, which says nothing about the lane. */
const EMPTY_TITLES = new Set(['', 'untitled seat', 'seat', 'untitled', 'new seat', 'new lane']);

/** The first words of a role line that are names, not things it does: such a line is kept as written. */
const NOT_VERBS = new Set(['sales', 'ads', 'evals', 'news', 'clients', 'operations', 'accounts', 'boss', 'press']);

export interface LanePurposeInput {
  /** The lane's name as the left side draws it. */
  name: string;
  /** Its project's name, or null for a lane in no project. */
  projectName: string | null;
  /** His own project or a client's, or null when the lane is in no project. */
  projectKind: ProjectKind | null;
  /** The seat's own role line (its title). */
  title: string;
  /** The seat's own description. */
  desc: string;
  /** The job it does (avatar/laneJobs), or null. */
  job: string | null;
  /** What it runs in: Claude Code, Codex. */
  runtime: string;
  /** Where it runs: '' the estate's server, `local` this Mac, any other a machine of its own. */
  host: string;
}

export interface LanePurpose {
  /** The lane's name, for the card's title. */
  name: string;
  /** The one paragraph. */
  paragraph: string;
}

const fold = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** A line as a sentence: trimmed, its first letter up, a full stop at its end unless it ends a sentence already. */
function sentence(line: string): string {
  const t = line.replace(/\s+/g, ' ').trim();
  if (t === '') return '';
  const up = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(up) ? up : `${up}.`;
}

/**
 * THE ROLE LINE AS A SENTENCE OF THE LANE'S: a line that starts with a thing it does ("Leads SIMUX and builds your app")
 * reads "It leads SIMUX and builds your app."; any other ("Your assistant, on your phone and in SIMUX") is kept as written.
 */
export function roleSentence(title: string): string {
  const t = title.replace(/\s+/g, ' ').trim();
  if (EMPTY_TITLES.has(fold(t))) return '';
  const first = t.split(' ')[0] ?? '';
  const doing = /^[A-Z][a-z]+s$/.test(first) && !NOT_VERBS.has(first.toLowerCase()) && t.includes(' ');
  return doing ? sentence(`It ${first.toLowerCase()}${t.slice(first.length)}`) : sentence(t);
}

 
function whereSentence(runtime: string, host: string): string {
  const what = runtime.trim() === '' ? 'It runs' : `It runs in ${runtime.trim()}`;
  const h = host.trim();
  if (h === '') return `${what} on the estate's server.`;
  if (h === 'local') return `${what} on this Mac.`;
  return `${what} on a machine of its own.`;
}

/** The one paragraph and the name for the card's title, from the lane's own data. */
export function lanePurpose(input: LanePurposeInput): LanePurpose {
  const name = input.name.trim() === '' ? 'This lane' : input.name.trim();
  const project = (input.projectName ?? '').trim();
  const whose = input.projectKind === 'own' ? 'one of your own projects' : input.projectKind === 'client' ? 'a client' : null;
  const sentences: string[] = [];
  if (project === '') sentences.push(`${name} works for the estate.`);
  else if (fold(name) === fold(project)) sentences.push(`This lane works for ${project}${whose === null ? '' : `, ${whose}`}.`);
  else sentences.push(`${name} is a lane of ${project}${whose === null ? '' : `, ${whose}`}.`);
  const role = roleSentence(input.title);
  const job = input.job !== null ? JOB_SENTENCES[input.job] ?? '' : '';
  if (role !== '') sentences.push(role);
  else if (job !== '') sentences.push(job);
  const desc = sentence(input.desc);
  if (desc !== '' && fold(desc) !== fold(role)) sentences.push(desc);
  sentences.push(whereSentence(input.runtime, input.host));
  return { name, paragraph: sentences.join(' ') };
}

const DRAWING_JOB: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(JOB_GLYPHS).map(([job, file]) => [file, job]),
);

/** The job a lane does: its address's row in the lane table, else the job whose drawing he picked for it, else a
 *  network's word in its name; null when none says. */
export function purposeJob(agent: Pick<Agent, 'workspace' | 'id' | 'name'>, pick: string | null, drawn: string): string | null {
  for (const key of [agent.workspace, agent.id]) {
    const at = (key ?? '').trim();
    if (at === '') continue;
    if (Object.hasOwn(LANE_JOBS, at)) return LANE_JOBS[at];
    if (Object.hasOwn(LANE_JOBS, at.toLowerCase())) return LANE_JOBS[at.toLowerCase()];
  }
  if (pick !== null && Object.hasOwn(DRAWING_JOB, pick)) return DRAWING_JOB[pick];
  return networkJobOf(drawn) ?? networkJobOf(agent.name ?? '') ?? null;
}

/** The project a seat stands in, from the projects as the store holds them. */
export function projectOfSeat(projects: readonly Project[], agentId: string): Project | null {
  return projects.find((p) => p.agents.some((a) => a.id === agentId)) ?? null;
}
