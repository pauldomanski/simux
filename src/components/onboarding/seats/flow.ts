/* The seat step's own state and its calls into a machine (DESIGN.md S10 to S12).
 *
 * The four screens hand each other one thing: which machine, which provider,
 * which seat folder is being signed in, and who it turned out to be. That
 * lives here, local to the seats folder, so the setup record keeps only what a
 * screen proved (the seat's account, through `prove`), and the Add seat dialog
 * never touches setup's record at all.
 *
 * Every call goes through `runtimeExec` to `dmux-account` and `dmux-usage` on
 * the machine (PLAN.md A9), each of which prints exactly one JSON value.
 */

import { useMemo } from 'react';
import { create } from 'zustand';
import { runtimeExec } from '../../../lib/onboarding/client';
import { LOCAL_HOST, type OnboardResult, type RuntimeAnswer, type StepId } from '../../../lib/onboarding/types';
import { readSeatJson, type Seat, type SeatUsage } from '../../../lib/seats';
import { useOnboardingStore, type SeatTarget } from '../../../store/onboardingStore';
import type { MachineWords, Provider } from './copy';

/** A machine a seat can be made on. */
export interface SeatMachine extends MachineWords {
  host: string;
}

/** The seat folder being signed in: made by `dmux-account create`, not yet
 *  proven signed in. Kept across BACK so a second try reuses the folder. */
export interface PendingSeat {
  name: string;
  host: string;
  provider: Provider;
}

/** A seat the provider's own status proved signed in, and bound to its owner. */
export interface SignedInSeat {
  name: string;
  host: string;
  provider: Provider;
  email: string;
  plan: string | null;
}

export type Pay = 'subscription' | 'console';

export interface SeatFlowState {
  host: string | null;
  provider: Provider;
  pay: Pay;
  pending: PendingSeat | null;
  signedIn: SignedInSeat | null;
  set: (patch: Partial<Omit<SeatFlowState, 'set' | 'reset'>>) => void;
  /** "Add another seat": start again on the same machine. */
  reset: () => void;
}

export const useSeatFlow = create<SeatFlowState>((set) => ({
  host: null,
  provider: 'claude',
  pay: 'subscription',
  pending: null,
  signedIn: null,
  set: (patch) => set(patch),
  reset: () => set({ provider: 'claude', pay: 'subscription', pending: null, signedIn: null }),
}));

/* ---------- machines ---------- */

export function machineWords(host: string, label: string): SeatMachine {
  const local = host.trim() === LOCAL_HOST;
  const name = local ? 'This Mac' : (label.trim() || host.trim());
  return { host: host.trim(), name, place: local ? 'this Mac' : name, local };
}



export function seatMachines(): SeatMachine[] {
  const { record, machines } = useOnboardingStore.getState();
  const list: SeatMachine[] = [];
  const add = (host: string, label: string): void => {
    if (!host.trim() || list.some((m) => m.host === host.trim())) return;
    list.push(machineWords(host, label));
  };
  const estate = new Set(machines.filter((m) => m.runtime === 'estate').map((m) => m.host.trim()));
  if (record?.machine && !estate.has(record.machine.host.trim())) add(record.machine.host, record.machine.label);
  for (const machine of machines) if (machine.runtime === 'dmux') add(machine.host, machine.label);
  return list;
}

/** Where a missing or too old CLI is fixed: the machine's own check (S3 on
 *  This Mac, S8 on a server), which installs and updates. */
export function machineCheckStep(machine: Pick<SeatMachine, 'local'>): StepId {
  return machine.local ? 'mac-check' : 'server-check';
}

/** The machines a seat can go on, following the setup record and the list. */
export function useSeatMachines(): SeatMachine[] {
  const record = useOnboardingStore((s) => s.record);
  const machines = useOnboardingStore((s) => s.machines);
  // The record and the list are what seatMachines reads.
  return useMemo(() => seatMachines(), [record, machines]);
}

/** The machine the flow is on, when it is still one of the machines. */
export function flowMachine(host: string | null, machines: SeatMachine[] = seatMachines()): SeatMachine | null {
  return machines.find((m) => m.host === host) ?? null;
}

/* ---------- runtime answers ---------- */

export type Answer = { ok: true; body: Record<string, unknown> } | { ok: false; code: string; message: string };

/** One runtime answer as either its JSON body or its one sentence. */
export function readAnswer(result: OnboardResult<RuntimeAnswer>): Answer {
  if (result.kind !== 'ok') return { ok: false, code: result.kind, message: result.detail };
  const body = result.value.json;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, code: 'unreadable', message: 'The machine answered in a way SIMUX can\'t read.' };
  }
  const value = body as Record<string, unknown>;
  if (value.ok === false) {
    return {
      ok: false,
      code: typeof value.code === 'string' ? value.code : 'refused',
      message: typeof value.message === 'string' ? value.message : '',
    };
  }
  return { ok: true, body: value };
}

/* ---------- which tools the machine has ---------- */

export interface ToolFacts {
  claude: { found: boolean; version: string | null; signedIn: boolean | null };
  codex: { found: boolean; version: string | null };
}

function tool(value: unknown): { found: boolean; version: string | null; signedIn: boolean | null } | null {
  if (!value || typeof value !== 'object') return null;
  const t = value as Record<string, unknown>;
  if (typeof t.found !== 'boolean') return null;
  return {
    found: t.found,
    version: typeof t.version === 'string' ? t.version : null,
    signedIn: typeof t.signedIn === 'boolean' ? t.signedIn : null,
  };
}

/** `dmux-account tools`: which CLIs the machine has. Null when the machine
 *  could not say, which is never read as "installed". */
export async function readTools(host: string): Promise<ToolFacts | null> {
  const answer = readAnswer(await runtimeExec(host, 'dmux-account', ['tools']));
  if (!answer.ok) return null;
  const tools = answer.body.tools as Record<string, unknown> | undefined;
  const claude = tool(tools?.claude);
  const codex = tool(tools?.codex);
  if (!claude || !codex) return null;
  return { claude, codex: { found: codex.found, version: codex.version } };
}

/* ---------- making a seat ---------- */

export type MadeSeat =
  | { kind: 'made'; seat: PendingSeat }
  | { kind: 'shared'; seat: PendingSeat }
  | { kind: 'tool_missing'; seat: PendingSeat }
  | { kind: 'failed'; message: string };

/** `dmux-account create`: a new, separate folder for the seat, and the proof
 *  that a folder made a moment ago reads signed out. */
export async function makeSeat(host: string, provider: Provider): Promise<MadeSeat> {
  const answer = readAnswer(await runtimeExec(host, 'dmux-account', ['create', '--provider', provider]));
  if (!answer.ok) return { kind: 'failed', message: answer.message };
  const name = answer.body.seat;
  if (typeof name !== 'string' || !name) return { kind: 'failed', message: '' };
  const seat: PendingSeat = { name, host, provider };
  const found = (answer.body.tool as { found?: unknown } | undefined)?.found;
  if (found === false) return { kind: 'tool_missing', seat };
  // A seat that reads signed in before any sign in shares one sign in with
  // every other folder on this machine, so seats can't be kept apart.
  if (answer.body.isolated === false) return { kind: 'shared', seat };
  return { kind: 'made', seat };
}

/**
 * A second try on the same machine and provider reuses the seat folder made
 * for the first, after the provider's own status proves it still reads signed
 * out. A folder that is gone is made again; one that reads signed in when
 * nobody signed in to it is the shared sign in S11 refuses.
 */
export async function seatForSignIn(host: string, provider: Provider, pending: PendingSeat | null): Promise<MadeSeat> {
  if (!pending || pending.host !== host || pending.provider !== provider) return makeSeat(host, provider);
  const answer = readAnswer(await runtimeExec(host, 'dmux-account', ['status', pending.name]));
  if (!answer.ok) {
    if (answer.code === 'no_seat') return makeSeat(host, provider);
    if (answer.code === 'tool_missing') return { kind: 'tool_missing', seat: pending };
    return { kind: 'failed', message: answer.message };
  }
  if (answer.body.signedIn === true && !answer.body.owner) return { kind: 'shared', seat: pending };
  if (answer.body.signedIn === true) return makeSeat(host, provider);
  return { kind: 'made', seat: pending };
}

/** A seat's provider, read from its name by the runtime's own rule
 *  (dmuxrt.py, SEAT_NAME and seat_provider): `claude-` or `codex-` and the
 *  rest. Null for a name the runtime would refuse. */
export function seatProvider(name: string): Provider | null {
  const found = /^(claude|codex)-[a-z0-9][a-z0-9_-]{0,31}$/.exec(name.trim());
  return found ? (found[1] as Provider) : null;
}

/** The seat Add seat was opened to sign in again (openAddSeat's target), as
 *  the seat in hand. Null when its name is not a seat's. */
export function targetSeat(target: SeatTarget | null): PendingSeat | null {
  if (!target || !target.host.trim()) return null;
  const provider = seatProvider(target.seat);
  return provider ? { name: target.seat.trim(), host: target.host.trim(), provider } : null;
}

/** The signed in seat the marker line names, or null when it names none. */
export function signedInSeat(marker: Record<string, unknown>, pending: PendingSeat): SignedInSeat | null {
  if (marker.ok !== true || marker.signedIn !== true) return null;
  const email = typeof marker.email === 'string' ? marker.email : '';
  if (!email) return null;
  const seat = typeof marker.seat === 'string' && marker.seat ? marker.seat : pending.name;
  return {
    name: seat,
    host: pending.host,
    provider: pending.provider,
    email,
    plan: typeof marker.plan === 'string' && marker.plan ? marker.plan : null,
  };
}

/* ---------- usage ---------- */

export type SeatUsageRead =
  | { kind: 'row'; seat: Seat }
  | { kind: 'none' };

/**
 * The seat's first usage reading. `collect` asks the provider once (it keeps
 * its own polite floor); `seats` prints the list the app's seat reader parses.
 * A read that fails for any reason is "not read yet", never room.
 */
export async function readSeatUsage(host: string, seat: string, provider: Provider): Promise<SeatUsageRead> {
  await runtimeExec(host, 'dmux-usage', ['collect', '--seat', seat]);
  const answer = await runtimeExec(host, 'dmux-usage', ['seats', provider]);
  if (answer.kind !== 'ok') return { kind: 'none' };
  const usage: SeatUsage = readSeatJson(JSON.stringify(answer.value.json ?? null));
  if (usage.kind !== 'seats') return { kind: 'none' };
  const row = usage.seats.find((s) => s.name === seat);
  return row ? { kind: 'row', seat: row } : { kind: 'none' };
}
