


import { create } from 'zustand';
import { isPublicEdition } from '../../../lib/edition';
import { joinAnd, type EstateStateWord } from '../../../lib/estateMachines';
import { canonicalHost } from '../../../lib/lanes';
import { forgetUsageReaderProof } from '../../../lib/usageReaderLacks';
import { runtimeExec, runtimePty, serverReach } from '../../../lib/onboarding/client';
import type { OnboardResult, RuntimeAnswer, RuntimePty } from '../../../lib/onboarding/types';
import { wirePtyEvents } from '../../../lib/pty';
import type { Agent, Machine, Project } from '../../../types/estate';
import { useOnboardingStore } from '../../../store/onboardingStore';
import type { JobItem, Plan, PlanItem } from './macInstall';
import { INSTALL_PLAN } from './macInstall';
import { SERVER, reachFailure, type ServerProbeRow } from './serverSetup';

/* ---------- the words ---------- */

export const MACHINES_TRAY = {
  words: { checking: 'Checking', ready: 'Ready', offline: "Can't connect", update: 'Needs an update' },
  agents: (n: number) => (n === 1 ? '1 agent' : `${n} agents`),
  headChecking: 'Checking your machines.',
  headReady: 'Every machine is ready.',
  headNeeds: (n: number) => (n === 1 ? '1 machine needs you.' : `${n} machines need you.`),
  headNone: 'No machines yet.',
  none: 'A machine is a computer where agents run.',
  add: 'ADD MACHINE',
  checkAgain: 'Check again',
  update: 'Update SIMUX tools',
  remove: 'Remove from SIMUX',
  outdated: (name: string) => `SIMUX's tools on ${name} are older than this SIMUX.`,
  repair: (name: string) => `Some of SIMUX's tools on ${name} are missing.`,
  missing: (name: string) => `SIMUX's tools aren't installed on ${name}.`,
  updating: (name: string) => `Updating SIMUX's tools on ${name}.`,
  updateFailed: (name: string) => `SIMUX couldn't update its tools on ${name}.`,
  removeAsk: (name: string) => `Remove ${name} from SIMUX?`,
  removeBody: 'SIMUX stops showing it here. Its agents keep running unless you stop them.',
  removeTools: (name: string) => `Also remove SIMUX's tools from ${name}`,
  /** Shown while the box above is ticked, so the person reads what goes before REMOVE (`dmux-host uninstall-owned`
   *  takes the seat folders whose own record says SIMUX made them). */
  removeToolsBody: (name: string) =>
    `This also removes the folders SIMUX made on ${name} for Claude and Codex sign ins. Your projects and notes stay.`,
  stopAgents: 'Also stop its agents',
  removeYes: 'REMOVE',
  removeNo: 'CANCEL',
  removeToolsFailed: (name: string) => `SIMUX couldn't remove its tools from ${name}.`,
  stopFailed: (name: string) => `SIMUX couldn't stop the agents on ${name}.`,
  /** Agents whose terminal name the machine's own list of the agents DMUX
   *  started does not hold: DMUX stops nothing for them (onboarding T1.6b). */
  stopUnmatched: (agents: readonly string[], name: string) =>
    `SIMUX couldn't stop ${joinAnd([...agents])} on ${name}, because ${name} doesn't list ${agents.length === 1 ? 'it' : 'them'} among the agents SIMUX started.`,
  stopUnread: (name: string) => `SIMUX couldn't read which agents it started on ${name}, so it stopped nothing.`,
  keepRunning: SERVER.check.keepRunning,
  backgroundOff: SERVER.check.backgroundOff,
  sudoLine: SERVER.check.sudoLine,
  noTerminal: SERVER.key.noTerminal,
} as const;

/* ---------- a reading ---------- */

export type MachineWord = 'checking' | 'ready' | 'update' | 'offline';

export type MachineReading =
  | { word: 'checking' }
  /** The host tools answered and are this DMUX's. `background` is a server's
   *  background checks: `off` is ready with one warning, as S9 says it. */
  | { word: 'ready'; background: 'on' | 'off' | null }
  | { word: 'update'; why: 'update' | 'repair' | 'missing' }
  /** No usable answer. `sentence` is the design's own for what failed. */
  | { word: 'offline'; sentence: string };

/** Where a server's host field points, for the reach check: the address
 *  after any `user@`, and the port `-p` names (22 otherwise). Null for This
 *  Mac or a field with no target. */
export function reachOf(host: string): { address: string; port: number } | null {
  const field = canonicalHost(host);
  if (!field || field === 'local') return null;
  const tokens = field.split(/\s+/);
  let target = field;
  let port = 22;
  if (tokens[0] === 'ssh') {
    target = '';
    for (let i = 1; i < tokens.length; i += 1) {
      if (tokens[i] === '-i') { i += 1; continue; }
      if (tokens[i] === '-p') { port = Number(tokens[i + 1]) || 22; i += 1; continue; }
      if (!tokens[i].startsWith('-')) target = tokens[i];
    }
  }
  if (!target) return null;
  return { address: target.slice(target.lastIndexOf('@') + 1), port };
}

/** What ssh said when it could not sign in, read into the design's sentence:
 *  the key was refused, or the server's identity changed. Null otherwise. */
export function signInFault(said: string): string | null {
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(said)) return SERVER.trust.changedTitle;
  if (/Permission denied/i.test(said)) return SERVER.key.rejected;
  return null;
}

/** Read one probe answer. `server` decides whether background checks count. */
export function readProbe(answer: RuntimeAnswer, server: boolean): MachineReading | null {
  const items = (answer.json as { items?: ServerProbeRow[] } | null)?.items;
  if (!Array.isArray(items)) return null;
  const tools = items.find((row) => row.id === 'host-tools');
  if (!tools || tools.state === 'missing') return { word: 'update', why: 'missing' };
  if (tools.state === 'update') return { word: 'update', why: 'update' };
  if ((tools.state as string) === 'repair') return { word: 'update', why: 'repair' };
  if (tools.state !== 'ready') return { word: 'update', why: 'repair' };
  const background = items.find((row) => row.id === 'background');
  return { word: 'ready', background: server && background ? (background.state === 'ready' ? 'on' : 'off') : null };
}

function failureText(answer: Exclude<OnboardResult<unknown>, { kind: 'ok' }>): string {
  return `${answer.detail}\n${answer.stderr ?? ''}`;
}

/** Ask one machine how it is: the host tools' probe, then, for a server that
 *  did not answer, the reach check that says why. */
export async function readMachine(machine: Machine): Promise<MachineReading> {
  const server = canonicalHost(machine.host) !== 'local';
  const couldnt: MachineReading = { word: 'offline', sentence: SERVER.check.couldntCheck(machine.label) };
  const probe = await runtimeExec(machine.host, 'dmux-host', ['probe']);
  if (probe.kind === 'ok') return readProbe(probe.value, server) ?? couldnt;
  if (probe.kind === 'unavailable' && /aren't installed/.test(probe.detail)) return { word: 'update', why: 'missing' };
  if (!server) return couldnt;
  const fault = signInFault(failureText(probe));
  if (fault) return { word: 'offline', sentence: fault };
  const at = reachOf(machine.host);
  if (at) {
    const reach = await serverReach(at.address, at.port);
    const failed = reach.kind === 'ok' ? reachFailure(reach.value, at.address, at.port) : null;
    if (failed) return { word: 'offline', sentence: failed.sentence };
  }
  return couldnt;
}

/** The card's sentence for a reading, or null when there is nothing to say. */
export function readingSentence(reading: MachineReading, name: string): string | null {
  switch (reading.word) {
    case 'offline': return reading.sentence;
    case 'update':
      return reading.why === 'update' ? MACHINES_TRAY.outdated(name)
        : reading.why === 'repair' ? MACHINES_TRAY.repair(name) : MACHINES_TRAY.missing(name);
    case 'ready': return reading.background === 'off' ? MACHINES_TRAY.backgroundOff : null;
    default: return null;
  }
}

export type Tone = 'rest' | 'watch' | 'fault' | 'blind';

export function readingTone(reading: MachineReading | undefined): Tone {
  if (!reading || reading.word === 'checking') return 'blind';
  if (reading.word === 'offline') return 'fault';
  if (reading.word === 'update' || reading.background === 'off') return 'watch';
  return 'rest';
}

/** The tray's head line, from every machine's reading. */
export function trayHeadline(machines: readonly Machine[], readings: Record<string, MachineReading>): string {
  if (machines.length === 0) return MACHINES_TRAY.headNone;
  const each = machines.map((m) => readings[m.id]);
  if (each.some((r) => !r || r.word === 'checking')) return MACHINES_TRAY.headChecking;
  const needs = each.filter((r) => readingTone(r) !== 'rest').length;
  return needs === 0 ? MACHINES_TRAY.headReady : MACHINES_TRAY.headNeeds(needs);
}

/** The pill's dial and tone for the person's machines, in the estate dial's
 *  own four words, so the one mark reads the same in both editions. */
export function trayState(machines: readonly Machine[], readings: Record<string, MachineReading>): { word: EstateStateWord; tone: Tone } {
  const tones = machines.map((m) => readingTone(readings[m.id])).filter((t) => t !== 'blind');
  if (tones.length === 0) return { word: 'Nothing read', tone: 'blind' };
  if (tones.includes('fault')) return { word: 'Trouble', tone: 'fault' };
  if (tones.includes('watch')) return { word: 'Needs attention', tone: 'watch' };
  return { word: 'Calm', tone: 'rest' };
}

/** This Mac first, then the rest in the order they were added. */
export function thisMacFirst(machines: readonly Machine[]): Machine[] {
  return [...machines.filter((m) => canonicalHost(m.host) === 'local'), ...machines.filter((m) => canonicalHost(m.host) !== 'local')];
}

/** The agents DMUX knows on a machine: every agent of every project whose
 *  host is this machine's, archived ones left out. */
export function agentsOn(machine: Machine, projects: readonly Pick<Project, 'host' | 'agents'>[]): Project['agents'] {
  const host = canonicalHost(machine.host);
  return projects
    .filter((p) => canonicalHost(p.host) === host)
    .flatMap((p) => p.agents.filter((a) => !a.archived));
}

/* ---------- the readings, shared by the pill and the tray ---------- */

interface ReadingsState {
  readings: Record<string, MachineReading>;
}

export const useMachineReadings = create<ReadingsState>(() => ({ readings: {} }));

const generation = new Map<string, number>();

function setReading(id: string, reading: MachineReading): void {
  useMachineReadings.setState((s) => ({ readings: { ...s.readings, [id]: reading } }));
}

/** Read one machine now. A later check of the same machine wins over an
 *  earlier one that answers late. */
export async function checkMachine(machine: Machine): Promise<MachineReading> {
  const turn = (generation.get(machine.id) ?? 0) + 1;
  generation.set(machine.id, turn);
  setReading(machine.id, { word: 'checking' });
  const reading = await readMachine(machine);
  if (generation.get(machine.id) === turn) setReading(machine.id, reading);
  return reading;
}

/** Read every machine in the list, each on its own. */
export function checkMachines(machines: readonly Machine[]): void {
  for (const machine of machines) void checkMachine(machine);
}

function forget(id: string): void {
  generation.delete(id);
  useMachineReadings.setState((s) => {
    const { [id]: _gone, ...rest } = s.readings;
    return { readings: rest };
  });
}

/* ---------- Update DMUX tools: the plan and apply path setup uses ---------- */

export type ChangeResult = { kind: 'done' } | { kind: 'failed'; detail: string };

const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** How long between two reads of a running update's progress. */
export const STATUS_POLL_MS = 1000;

function answered(answer: OnboardResult<RuntimeAnswer>): { ok?: boolean; detail?: string } | null {
  return answer.kind === 'ok' ? (answer.value.json as { ok?: boolean; detail?: string } | null) : null;
}

/**
 * S4 and S8's own road for one item: `dmux-host plan`, then, when the plan
 * holds the host tools, `apply --detach --items host-tools`, then `status`
 * until the job ends. The job's own word for the item is the verdict.
 *
 * A MACHINE WHOSE TOOLS ARE NOW CURRENT HAS ITS METERS ASKED AT ONCE. When the
 * update succeeds, the usage reader memory forgets this machine's proof that
 * the reader was missing (lib/usageReaderLacks, onboarding T2.6d), so its seat
 * meters light at their next read instead of after up to five minutes. A
 * failed update forgets nothing, and no other machine's proof is touched.
 */
export async function updateTools(machine: Machine, wait: (ms: number) => Promise<void> = sleep): Promise<ChangeResult> {
  const result = await applyHostTools(machine, wait);
  if (result.kind === 'done') forgetUsageReaderProof(machine.host);
  return result;
}

async function applyHostTools(machine: Machine, wait: (ms: number) => Promise<void>): Promise<ChangeResult> {
  if (!isPublicEdition()) return { kind: 'failed', detail: INSTALL_PLAN.estate };
  const plan = await runtimeExec(machine.host, 'dmux-host', ['plan']);
  if (plan.kind !== 'ok') return { kind: 'failed', detail: plan.detail };
  const json = plan.value.json as (Plan & { ok?: boolean; detail?: string }) | null;
  if (!json?.ok || !Array.isArray(json.items)) return { kind: 'failed', detail: json?.detail ?? 'The plan had no answer.' };
  const item = json.items.find((i: PlanItem) => i.id === 'host-tools' && !i.sudo);
  if (!item) return { kind: 'done' };
  const apply = await runtimeExec(machine.host, 'dmux-host', ['apply', '--detach', '--items', 'host-tools']);
  if (!answered(apply)?.ok) {
    return { kind: 'failed', detail: apply.kind === 'ok' ? answered(apply)?.detail ?? 'The install did not start.' : apply.detail };
  }
  for (let i = 0; i < 900; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const status = await runtimeExec(machine.host, 'dmux-host', ['status']);
    if (status.kind !== 'ok') return { kind: 'failed', detail: status.detail };
    const job = status.value.json as { running?: boolean; items?: JobItem[] } | null;
    if (!job?.running) {
      const row = job?.items?.find((r) => r.id === 'host-tools');
      return row?.state === 'installed' ? { kind: 'done' } : { kind: 'failed', detail: row?.error ?? row?.detail ?? 'The install did not finish.' };
    }
    // eslint-disable-next-line no-await-in-loop
    await wait(STATUS_POLL_MS);
  }
  return { kind: 'failed', detail: 'The install did not finish.' };
}

/** KEEP THEM RUNNING (DESIGN.md section 8, background checks off): the one
 *  command that lets a server's background checks outlive a disconnect, in a
 *  visible terminal the person types their password into, as S8 opens it. */
export async function openKeepRunning(machine: Machine): Promise<OnboardResult<RuntimePty>> {
  const wired = await wirePtyEvents().then(() => null, (err: unknown) => String(err));
  if (wired !== null) return { kind: 'failed', detail: wired };
  return runtimePty(machine.host, 'dmux-host', ['admin', 'linger']);
}

/* ---------- Remove from DMUX ---------- */

export interface RemoveChoice {
  /** Also run `dmux-host uninstall-owned` on the machine. Only when ticked. */
  tools: boolean;
  /** Also stop these agents' lanes. Agents keep running unless ticked. */
  stopAgents: boolean;
}

export type RemoveResult = { kind: 'removed' } | { kind: 'failed'; sentence: string; detail: string };

/** What Remove needs to know about an agent it may stop: the name the person
 *  sees, for the sentence, and the name its terminal was created under. */
export type StoppableAgent = Pick<Agent, 'name' | 'workspace'>;

/**
 * The exact name an agent's terminal was created under on its machine, which
 * is the name the machine's lane registry holds for it.
 *
 * The Agent record carries ONE such field, `workspace`: Track 2's create
 * registers the lane under the terminal name and stores that same name here.
 * Nothing else on the record names a lane. `launch` is a line to run (free
 * text, or `online <name>`, which is deleted once it settles into
 * `workspace`), `laneCwd` is a folder, and `origin.identity` is the tmux
 * session's own stamp, which no registry lists. `name` is the person's to
 * rename and never names anything on the machine.
 */
export function terminalNameOf(agent: Pick<Agent, 'workspace'>): string {
  return agent.workspace;
}

export type RegistryRead = { kind: 'ok'; lanes: ReadonlySet<string> } | { kind: 'failed'; detail: string };

/**
 * Read the machine's own lane registry once, through `dmux-lane list`: the
 * names of the lanes it lists, whatever their state. An answer that is not a
 * readable list is a failure, never an empty registry. A machine with no
 * registry file yet answers a readable empty list, and then nothing matches.
 */
export async function readRegistry(machine: Machine): Promise<RegistryRead> {
  const listed = await runtimeExec(machine.host, 'dmux-lane', ['list']);
  if (listed.kind !== 'ok') return { kind: 'failed', detail: listed.detail };
  const json = listed.value.json as { ok?: unknown; lanes?: unknown; detail?: unknown } | null;
  if (json?.ok !== true || !Array.isArray(json.lanes)) {
    return { kind: 'failed', detail: typeof json?.detail === 'string' ? json.detail : 'The lane list had no answer.' };
  }
  const lanes = new Set<string>();
  for (const row of json.lanes as unknown[]) {
    const name = (row as { name?: unknown } | null)?.name;
    if (typeof name === 'string' && name !== '') lanes.add(name);
  }
  return { kind: 'ok', lanes };
}

/**
 * Which lanes to stop for these agents, and which agents DMUX cannot stop.
 * A lane is stopped only when the registry lists the agent's exact terminal
 * name: no trimming, no case folding, no guessing, so a tmux session the
 * registry does not list is never stopped, even one with the agent's name.
 * Each lane is stopped once, in the order the agents come.
 */
export function planStops(agents: readonly StoppableAgent[], registered: ReadonlySet<string>): { stop: string[]; unmatched: string[] } {
  const stop: string[] = [];
  const unmatched: string[] = [];
  for (const agent of agents) {
    const lane = terminalNameOf(agent);
    if (registered.has(lane)) {
      if (!stop.includes(lane)) stop.push(lane);
    } else {
      const shown = agent.name.trim() || lane;
      if (!unmatched.includes(shown)) unmatched.push(shown);
    }
  }
  return { stop, unmatched };
}

/**
 * Remove a machine from DMUX's list. Its agents keep running and its tools
 * stay unless the person ticked otherwise; a step that fails keeps the
 * machine listed and says which step it was.
 *
 * STOP ONLY WHAT THE MACHINE REGISTERED (onboarding T1.6b). Before stopping
 * anything the machine's registry is read once. Each agent's lane is stopped
 * only when the registry lists its exact terminal name; an agent that matches
 * no registered lane (an adopted session, one made another way, a renamed
 * one) has nothing stopped for it, and the machine stays listed with a
 * sentence naming those agents. A registry that cannot be read stops nothing.
 */
export async function removeFromDmux(machine: Machine, choice: RemoveChoice, agents: readonly StoppableAgent[]): Promise<RemoveResult> {
  if (!isPublicEdition()) return { kind: 'failed', sentence: INSTALL_PLAN.estate, detail: '' };
  if (choice.stopAgents && agents.length > 0) {
    const registry = await readRegistry(machine);
    if (registry.kind !== 'ok') {
      return { kind: 'failed', sentence: MACHINES_TRAY.stopUnread(machine.label), detail: registry.detail };
    }
    const { stop, unmatched } = planStops(agents, registry.lanes);
    for (const lane of stop) {
      // eslint-disable-next-line no-await-in-loop
      const stopped = await runtimeExec(machine.host, 'dmux-lane', ['stop', lane]);
      if (!answered(stopped)?.ok) {
        return { kind: 'failed', sentence: MACHINES_TRAY.stopFailed(machine.label), detail: stopped.kind === 'ok' ? answered(stopped)?.detail ?? '' : stopped.detail };
      }
    }
    if (unmatched.length > 0) {
      return { kind: 'failed', sentence: MACHINES_TRAY.stopUnmatched(unmatched, machine.label), detail: '' };
    }
  }
  if (choice.tools) {
    const removed = await runtimeExec(machine.host, 'dmux-host', ['uninstall-owned']);
    if (!answered(removed)?.ok) {
      return { kind: 'failed', sentence: MACHINES_TRAY.removeToolsFailed(machine.label), detail: removed.kind === 'ok' ? answered(removed)?.detail ?? '' : removed.detail };
    }
  }
  useOnboardingStore.getState().removeMachine(machine.id);
  forget(machine.id);
  return { kind: 'removed' };
}
