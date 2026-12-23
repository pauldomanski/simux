


import MODELS from '../../host-runtime/agents/models.json';
import INSTRUCTIONS from '../../host-runtime/agents/templates/instructions.md?raw';
import { runtimeExec } from './onboarding/client';
import type { OnboardResult, RuntimeAnswer } from './onboarding/types';
import {
  canonicalHost, createLane, createLaneSeat, hostCwdFor, laneBirth, laneCreationToken, laneStatus, projectHost,
  revokeLane, type CreateLaneResult,
} from './lanes';
import { seatIdFor } from './mapping';
import { firstRunHeld, releaseFirstRunHold } from './persist';
import { receiptIdentity } from './persistence/laneOrigin';
import { laneNameFor } from './projectPrefix';
import { readSeatJson, seatWindow, seatWindowFreshness, type Seat } from './seats';
import { SAFE_LANE_NAME } from './launchTarget';
import { useStore } from '../store/useStore';
import { ADOPTED_LANE, type Agent, type Autonomy, type Project, type Runtime } from '../types/estate';

/* ---------- runtimes, autonomy and the shipped model list ---------- */

export type RuntimeId = 'claude' | 'codex';

export const RUNTIME_IDS: readonly RuntimeId[] = ['claude', 'codex'];

/** The store's word for a runtime. */
export const RUNTIME_OF: Record<RuntimeId, Exclude<Runtime, 'Shell'>> = { claude: 'Claude Code', codex: 'Codex' };

/** The tool's own name, for S15's sentences ("Claude Code didn't start."). */
export const TOOL_NAME: Record<RuntimeId, string> = { claude: 'Claude Code', codex: 'Codex' };

/** How much it does on its own, in the host runtime's words (agentlib.py
 *  AUTONOMY). The store says `auto` where the runtime says `full`. */
export type HostAutonomy = 'ask' | 'edits' | 'full';

export const HOST_AUTONOMY: Record<Autonomy, HostAutonomy> = { ask: 'ask', edits: 'edits', auto: 'full' };



export const DEFAULT_AUTONOMY: Autonomy = 'ask';

export interface ModelChoice {
  id: string;
  label: string;
  hint?: string;
}

/** The model chips for a runtime, from the model list DMUX ships
 *  (host-runtime/agents/models.json), "Default" first. Never an estate model. */
export function modelChoices(runtime: RuntimeId): ModelChoice[] {
  return MODELS[runtime].models.map((m) => ({ ...m }));
}

/** The permission mode a runtime is started with, exactly as the shipped
 *  model list maps it (models.json `permissionModes`, which agentlib.py's
 *  CLAUDE_PERMISSION and CODEX_POLICY mirror). */
export function permissionMode(runtime: RuntimeId, autonomy: Autonomy): string {
  const mode: string | string[] = MODELS[runtime].permissionModes[HOST_AUTONOMY[autonomy]];
  return Array.isArray(mode) ? mode.join(' ') : mode;
}

/** The launch line More options shows: the tool, the model when one is
 *  chosen, and the permission mode. `dmux-agent plan` prints the full line
 *  once the agent exists. */
export function launchLine(runtime: RuntimeId, model: string, autonomy: Autonomy): string {
  const chosen = model && model !== 'default' ? (runtime === 'claude' ? ['--model', model] : ['-m', model]) : [];
  const mode = runtime === 'claude' ? ['--permission-mode', permissionMode(runtime, autonomy)] : [permissionMode(runtime, autonomy)];
  return [runtime, ...chosen, ...mode].join(' ');
}

/** The boot verb a public lane is registered with (PLAN.md A8). The machine's
 *  lifecycle entry point puts the runtime's bin first on PATH, so the bare
 *  name resolves there and is written resolved. */
export const BOOT_PROGRAM = 'dmux-agent-boot';

export function agentBootVerb(lane: string): string {
  return `${BOOT_PROGRAM} ${lane}`;
}

/** Where an agent's own notes live on its machine (private spelling; the
 *  public tree's scrub writes `.dmux`). */
export function agentNotesFolder(lane: string): string {
  return `~/.dmux/agents/${lane}/notes`;
}

/** The instructions DMUX gives an agent at launch, as the runtime renders
 *  them (agentlib.render_instructions), for the preview in More options. */
export function instructionsPreview(o: { name: string; lane: string; folder: string }): string {
  const values: Record<string, string> = {
    agent: o.name.trim() || o.lane,
    lane: o.lane,
    folder: o.folder,
    inbox: 'dmux-inbox',
    notes: agentNotesFolder(o.lane),
  };
  let text = INSTRUCTIONS;
  for (const [key, value] of Object.entries(values)) text = text.split(`{${key}}`).join(value);
  return text.trim();
}

/* ---------- names ---------- */

/** The terminal name a display name gives, in a project: `<prefix>-<slug>`. */
export function terminalNameFor(project: Pick<Project, 'prefix'> | null, name: string): string {
  return laneNameFor(project?.prefix ?? '', name, []);
}

export function terminalNameOk(lane: string): boolean {
  return SAFE_LANE_NAME.test(lane);
}

/** A subfolder is a relative path inside the project. Blank is the project. */
export function subfolderOk(subfolder: string): boolean {
  const s = subfolder.trim();
  if (!s) return true;
  return !s.startsWith('/') && !s.startsWith('~') && !s.split('/').includes('..');
}

/** The folder the agent works in on its machine. */
export function workFolder(project: Pick<Project, 'path' | 'hostPath'>, subfolder: string): string {
  const base = hostCwdFor(project).replace(/\/+$/, '');
  const sub = subfolder.trim().replace(/^\.\/+/, '').replace(/\/+$/, '');
  return sub ? `${base}/${sub}` : base;
}

/* ---------- seats ---------- */

/** A seat on the machine, with its room when the meter read it live. */
export interface MachineSeat {
  name: string;
  provider: RuntimeId;
  /** The seat folder ON THE MACHINE, which the lane's registry row names. */
  home: string;
  owner: string | null;
  /** The tightest LIVE window, in percent left. Null when the meter has no
   *  live reading: a missing, stale, signed out or refused reading is never
   *  room. A seat with no reading can still start an agent. */
  room: number | null;
  usage: Seat | null;
}

/** The tightest live window of a reading, or null. A stale window is not
 *  room, however recent the number looks. */
export function seatRoom(seat: Seat | null | undefined): number | null {
  if (!seat) return null;
  const live: number[] = [];
  for (const key of ['5h', '7d'] as const) {
    const left = seatWindow(seat, key);
    if (left !== null && Number.isFinite(left) && seatWindowFreshness(seat, key) === 'live') live.push(left);
  }
  return live.length ? Math.min(...live) : null;
}

/** The account shown chosen when the form opens: the first in the list. The app never ranks accounts by what they have
 *  left; the person picks the account for the agent. */
export function defaultSeat<T>(seats: readonly T[]): T | null {
  return seats[0] ?? null;
}

type Read = { ok: true; body: Record<string, unknown> } | { ok: false; reached: boolean; code: string };

/** One runtime answer as its JSON body, a refusal the machine gave, or a
 *  machine that did not answer. */
function read(result: OnboardResult<RuntimeAnswer>): Read {
  if (result.kind !== 'ok') return { ok: false, reached: false, code: result.kind };
  const body = result.value.json;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, reached: false, code: 'unreadable' };
  const value = body as Record<string, unknown>;
  if (value.ok === false) return { ok: false, reached: true, code: typeof value.code === 'string' ? value.code : 'refused' };
  return { ok: true, body: value };
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

export type SeatsRead = { kind: 'ok'; seats: MachineSeat[] } | { kind: 'unreachable' };

/** Every seat on a machine (`dmux-account list`) with its usage (`dmux-usage
 *  seats`, read by the app's own seat reader). A usage read that fails leaves
 *  the seat with no room, never without its seat. */
export async function readMachineSeats(host: string): Promise<SeatsRead> {
  const list = read(await runtimeExec(host, 'dmux-account', ['list']));
  if (!list.ok) return { kind: 'unreachable' };
  const rows = Array.isArray(list.body.seats) ? list.body.seats : [];
  const seats: MachineSeat[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const provider = str(r.provider);
    if (provider !== 'claude' && provider !== 'codex') continue;
    if (!str(r.seat) || !str(r.home)) continue;
    seats.push({ name: str(r.seat), provider, home: str(r.home), owner: str(r.owner) || null, room: null, usage: null });
  }
  for (const provider of RUNTIME_IDS) {
    if (!seats.some((s) => s.provider === provider)) continue;
    // eslint-disable-next-line no-await-in-loop
    const answer = await runtimeExec(host, 'dmux-usage', ['seats', provider]);
    if (answer.kind !== 'ok') continue;
    const usage = readSeatJson(JSON.stringify(answer.value.json ?? null));
    if (usage.kind !== 'seats') continue;
    for (const seat of seats) {
      if (seat.provider !== provider) continue;
      const row = usage.seats.find((u) => u.name === seat.name) ?? null;
      seat.usage = row;
      seat.room = seatRoom(row);
    }
  }
  return { kind: 'ok', seats };
}

/* ---------- the draft ---------- */

/** Everything S14 decided. */
export interface AgentDraft {
  project: Project;
  /** The machine's host (`local` for This Mac) and its name on screen. */
  host: string;
  name: string;
  /** The terminal name: the lane, and the agent's record on the machine. */
  lane: string;
  role: string;
  runtime: RuntimeId;
  seat: Pick<MachineSeat, 'name' | 'home'>;
  /** A model id from the shipped list, `default` for the tool's own choice. */
  model: string;
  autonomy: Autonomy;
  subfolder: string;
  /** Use an existing terminal session: adopt it, never restart it. */
  adopt: boolean;
}

/** `dmux-agent create`'s arguments for a draft. */
export function createArgs(draft: AgentDraft): string[] {
  const args = [
    'create', draft.lane,
    '--seat', draft.seat.name,
    '--folder', hostCwdFor(draft.project),
    '--runtime', draft.runtime,
    '--model', draft.model || 'default',
    '--autonomy', HOST_AUTONOMY[draft.autonomy],
    '--title', draft.name.trim(),
  ];
  if (draft.role.trim()) args.push('--role', draft.role.trim());
  if (draft.subfolder.trim()) args.push('--subfolder', draft.subfolder.trim());
  return args;
}

/** Is this record on the machine the agent the draft describes? */
function sameAgent(record: Record<string, unknown>, draft: AgentDraft): boolean {
  const folder = hostCwdFor(draft.project).replace(/\/+$/, '');
  const sub = draft.subfolder.trim() || null;
  return str(record.folder).replace(/\/+$/, '') === folder
    && (str(record.subfolder) || null) === sub
    && str(record.seat) === draft.seat.name
    && str(record.runtime) === draft.runtime;
}

type RecordRead = { kind: 'none' } | { kind: 'same' } | { kind: 'other' } | { kind: 'unreachable' };

async function machineRecord(draft: AgentDraft): Promise<RecordRead> {
  const shown = read(await runtimeExec(draft.host, 'dmux-agent', ['show', draft.lane]));
  if (shown.ok) {
    const agent = shown.body.agent;
    return agent && typeof agent === 'object' && sameAgent(agent as Record<string, unknown>, draft)
      ? { kind: 'same' } : { kind: 'other' };
  }
  if (shown.reached && shown.code === 'no_agent') return { kind: 'none' };
  return { kind: 'unreachable' };
}

/** The agent in the person's own projects that already answers to this name
 *  or terminal name on this machine, or null. */
export function agentNamedLike(projects: readonly Project[], draft: Pick<AgentDraft, 'host' | 'name' | 'lane'>): Agent | null {
  const host = canonicalHost(draft.host);
  const name = draft.name.trim().toLowerCase();
  for (const project of projects) {
    if (canonicalHost(project.host) !== host) continue;
    const found = project.agents.find((a) => a.workspace === draft.lane || (!!name && a.name.trim().toLowerCase() === name));
    if (found) return found;
  }
  return null;
}

export type AgentCheck =
  /** Nothing stands in the way; the machine holds nothing under this name. */
  | { kind: 'clear' }
  /** The machine already holds this very agent's record: found again. */
  | { kind: 'found' }
  /** Adopt asked for, and the session is there. */
  | { kind: 'adoptable' }
  | { kind: 'nameTaken'; open: Agent | null }
  | { kind: 'running' }
  | { kind: 'noSession' }
  | { kind: 'signedOut' }
  | { kind: 'unreachable' };

/**
 * Everything CREATE AGENT asks the machine before anything is written: the
 * name against the person's projects and the machine's records, a session
 * already running under the terminal name, and the seat's own sign in. Writes
 * nothing, so BACK on the confirm pane leaves nothing behind.
 */
export async function checkAgent(draft: AgentDraft, projects: readonly Project[]): Promise<AgentCheck> {
  const owned = agentNamedLike(projects, draft);
  if (owned) return { kind: 'nameTaken', open: owned };
  const status = await laneStatus({ host: draft.host, name: draft.lane });
  if (status.kind === 'transportMissing') return { kind: 'unreachable' };
  const running = status.kind === 'done' && status.result.running === true;
  if (draft.adopt) return running ? { kind: 'adoptable' } : { kind: 'noSession' };
  const signIn = read(await runtimeExec(draft.host, 'dmux-account', ['status', draft.seat.name]));
  if (!signIn.ok) return signIn.reached ? { kind: 'signedOut' } : { kind: 'unreachable' };
  if (signIn.body.signedIn !== true) return { kind: 'signedOut' };
  const record = await machineRecord(draft);
  if (record.kind === 'unreachable') return { kind: 'unreachable' };
  if (record.kind === 'other') return { kind: 'nameTaken', open: null };
  if (running) return { kind: 'running' };
  return record.kind === 'same' ? { kind: 'found' } : { kind: 'clear' };
}

/* ---------- the create ---------- */

export type AgentStart =
  | { kind: 'started'; agent: Agent; birth: CreateLaneResult }
  | { kind: 'nameTaken' }
  | { kind: 'running' }
  | { kind: 'signedOut' }
  | { kind: 'unreachable' }
  | { kind: 'failed' };

/** The person's answer on the confirm pane. Only `allowed` writes the trust,
 *  and only for Claude. */
export type Consent = 'allowed' | 'none';

/**
 * Write the agent and start it: the record, the trust (Claude, after ALLOW AND
 * START only), then the lane with its seat and its boot verb. Stops at the
 * first step that does not land and says which.
 */
export async function startAgent(draft: AgentDraft, consent: Consent): Promise<AgentStart> {
  if (draft.runtime === 'claude' && consent !== 'allowed') return { kind: 'failed' };
  const made = read(await runtimeExec(draft.host, 'dmux-agent', createArgs(draft)));
  if (!made.ok) {
    if (!made.reached) return { kind: 'unreachable' };
    if (made.code === 'exists') {
      const record = await machineRecord(draft);
      if (record.kind === 'unreachable') return { kind: 'unreachable' };
      if (record.kind !== 'same') return { kind: 'nameTaken' };
    } else {
      return { kind: 'failed' };
    }
  }
  if (draft.runtime === 'claude') {
    const trusted = read(await runtimeExec(draft.host, 'dmux-agent', ['trust', draft.lane]));
    if (!trusted.ok) return trusted.reached ? { kind: 'failed' } : { kind: 'unreachable' };
  }
  /* THE SEAT IS THE PERSON'S CHOICE, so the sibling rung of createLaneSeat (an
   * active agent's seat in the same project) is not consulted: the chosen
   * seat's name resolves through the machine's own roster to its folder, and
   * a seat the roster does not hold creates nothing. */
  const seat = createLaneSeat(
    { agents: [] },
    RUNTIME_OF[draft.runtime],
    draft.seat.name,
    [{ name: draft.seat.name, home: draft.seat.home }],
  );
  if (!seat?.home) return { kind: 'failed' };
  const token = laneCreationToken();
  const made2 = await createLane({
    host: draft.host,
    name: draft.lane,
    token,
    seat: seat.home,
    cwd: workFolder(draft.project, draft.subfolder),
    boot: agentBootVerb(draft.lane),
  });
  if (made2.kind === 'transportMissing') return { kind: 'unreachable' };
  if (made2.kind === 'refused') {
    if (made2.existed) return { kind: 'running' };
    return { kind: 'failed' };
  }
  const result = made2.result;
  if (result.registry !== 'registered' || result.booted !== true) {
    await revokeLane({ host: draft.host, name: result.session, token });
    return { kind: 'failed' };
  }
  return { kind: 'started', agent: agentFor(draft, result.session, result), birth: result };
}

/** The store's agent for a draft: created from a birth receipt, or adopted. */
export function agentFor(draft: AgentDraft, workspace: string, birth?: CreateLaneResult): Agent {
  const runtime = RUNTIME_OF[draft.runtime];
  const model = draft.model && draft.model !== 'default'
    ? modelChoices(draft.runtime).find((m) => m.id === draft.model)?.label ?? draft.model
    : '';
  const identity = birth ? receiptIdentity(birth) : undefined;
  const cwd = birth?.cwd?.trim();
  return {
    id: seatIdFor(workspace),
    name: draft.name.trim(),
    title: '',
    workspace,
    runtime,
    model,
    status: 'offline',
    desc: draft.role.trim(),
    tabs: [draft.runtime === 'codex' ? 'Codex' : 'Claude'],
    origin: birth
      ? { kind: 'created', ...(identity ? { identity } : {}), seatHome: draft.seat.home }
      : ADOPTED_LANE,
    ...(cwd ? { laneCwd: cwd } : {}),
    seat: draft.seat.name,
    autonomy: draft.autonomy,
  };
}

/**
 * Put the agent, and its project when the store does not hold it yet, into
 * the app, and let the first estate.json be written.
 *
 * In a public first run the store holds only the app's example projects,
 * which are nobody's: they go, and the person's project with its first agent
 * is the whole estate (DESIGN.md section 9). The logo the project step staged
 * goes on the project before the hold is released, so the first write
 * carries it.
 */
export function commitAgent(o: { project: Project; agent: Agent; birth?: CreateLaneResult; logo?: string }): void {
  const at = Date.now();
  if (firstRunHeld()) useStore.setState({ projects: [], sessions: {} });
  const store = useStore.getState();
  if (store.projects.some((p) => p.id === o.project.id)) store.addAgent(o.project.id, o.agent);
  else store.addProject({ ...o.project, agents: [o.agent] });
  if (o.logo) store.setImage(`proj:${o.project.id}`, o.logo);
  if (o.birth) {
    store.recordLaneBirth(o.agent.id, laneBirth(o.birth, at));
    store.provePresent(o.agent.id, at);
  } else {
    void store.recheckSeat(o.agent.id, projectHost(o.project), o.agent.workspace, { force: true });
  }
  releaseFirstRunHold();
}
