


import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './pty';
import { scanChrome, statuslineRead } from './chrome';
import { scanCodexChrome } from './codexChrome';
import type { Runtime } from '../types/estate';

/** What the lane host said about one pane, kept whole so a surface that claims
 *  a run ended can say exactly what it read and when. */
export interface PaneProcess {
  pid: number;
  ppid: number;
  command: string;
}

export interface PaneReceipt {
  /** The lane the question was asked about. */
  lane: string;
  /** tmux's own id for the pane that answered, `%10` and the like. */
  pane: string;
  /** The terminal that pane is on, which is what the process list was read
   *  from. */
  tty: string;
  /** tmux's own word for the pane's foreground command. Relayed, never the
   *  verdict: see the header for the measurement that settled that. */
  current: string;
  /** Every command name the lane host listed on that pane's terminal. */
  commands: string[];
  /** Optional on older backends. Used only for exact resident exclusion. */
  panePid?: number;
  processes?: PaneProcess[];
  /** The pane rows tmux returned in the same host read. */
  screen?: string[];
  /** When the lane host's answer reached this app, epoch milliseconds. */
  at: number;
}

/** The transport's answer. An absence is a first-class answer with the reason
 *  named, exactly as `fetchLaneGeometry` treats its own. */
export type ProcessFetch =
  | { kind: 'absent'; detail: string }
  | { kind: 'read'; receipt: PaneReceipt };

let harnessProcesses: ProcessFetch | null = null;

/** Browser design harness only. Native reads never consult this value. */
export function publishPaneProcessesForTest(processes: ProcessFetch | null): void {
  harnessProcesses = processes;
}

/** The wire shape `lane_pane_processes` answers (dmux_pty::PaneProcesses,
 *  serde). */
interface RawProcesses {
  kind?: string;
  detail?: string;
  pane?: unknown;
  tty?: unknown;
  current?: unknown;
  commands?: unknown;
  panePid?: unknown;
  processes?: unknown;
  screen?: unknown;
  at?: unknown;
}

/** A field off the wire: a non-empty string or nothing. The refusal to coerce
 *  is the point, the same rule `fetchLaneGeometry`'s `cells` keeps: a blank
 *  field is a claim this side must not mint out of a parse. */
function word(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

/**
 * Ask the lane host what is running in this lane's pane.
 *
 * NEVER THROWS, the same rule and the same reason as `fetchLaneGeometry`: the
 * caller is a fire-and-forget probe with nowhere to put a catch, and a throw
 * would surface as an unhandled rejection instead of a named absence.
 */
export async function fetchPaneProcesses(host: string, lane: string): Promise<ProcessFetch> {
  if (!isTauri()) {
    return harnessProcesses
      ?? { kind: 'absent', detail: 'no estate link in the browser harness' };
  }
  if (!lane) return { kind: 'absent', detail: 'no lane is selected' };
  let raw: RawProcesses;
  try {
    raw = await invoke<RawProcesses>('lane_pane_processes', { host, lane });
  } catch (err) {
    return { kind: 'absent', detail: err instanceof Error ? err.message : String(err) };
  }
  if (!raw || typeof raw !== 'object') {
    return { kind: 'absent', detail: 'the lane host answered in a shape this app cannot read' };
  }
  if (raw.kind === 'transportMissing') {
    return {
      kind: 'absent',
      detail: 'ssh is not installed on this Mac, so the lane host cannot be reached',
    };
  }
  if (raw.kind !== 'read') {
    return { kind: 'absent', detail: raw.detail ?? 'the lane host said nothing' };
  }
  const pane = word(raw.pane);
  const tty = word(raw.tty);
  const current = word(raw.current);
  if (pane === null || tty === null || current === null) {
    return { kind: 'absent', detail: 'the lane host answered a pane this app cannot read' };
  }
  /* THE LIST IS READ AS STRICTLY AS ITS ITEMS, AND THE CONTAINER AS STRICTLY AS
   * THE LIST. An empty or missing array is exactly the shape that would prove a
   * runtime gone - nothing is running in that pane - so it is refused here as
   * well as in the crate. Two guards for one fact, deliberately: this is the
   * shape a mocked `invoke` mints for free. */
  if (!Array.isArray(raw.commands) || raw.commands.length === 0) {
    return {
      kind: 'absent',
      detail: 'the lane host listed no process this app can read on that pane',
    };
  }
  const commands: string[] = [];
  for (const item of raw.commands) {
    const name = word(item);
    if (name === null) {
      return { kind: 'absent', detail: 'the lane host answered a process this app cannot read' };
    }
    commands.push(name);
  }
  /* A RECEIPT WITH NO TIME ON IT IS NOT A RECEIPT. The crate stamps the moment
   * the answer landed; a zero is a clock that could not be read, and this side
   * will not date a claim it cannot date. */
  const at = typeof raw.at === 'number' && Number.isFinite(raw.at) && raw.at > 0 ? raw.at : null;
  if (at === null) {
    return { kind: 'absent', detail: 'the lane host answered without a read time' };
  }
  let screen: string[] | undefined;
  if (raw.screen !== undefined) {
    if (!Array.isArray(raw.screen) || raw.screen.some((row) => typeof row !== 'string')) {
      return { kind: 'absent', detail: 'the lane host answered a screen this app cannot read' };
    }
    screen = raw.screen;
  }
  const pid = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 1;
  const processes = Array.isArray(raw.processes) && raw.processes.length <= 4096
    && raw.processes.every((p) => p && pid(p.pid)
      && Number.isSafeInteger(p.ppid) && p.ppid >= 0 && word(p.command) !== null)
    ? raw.processes as PaneProcess[] : null;
  const ancestry = pid(raw.panePid) && processes
    && new Set(processes.map((p) => p.pid)).size === processes.length
    ? { panePid: raw.panePid, processes } : {};
  return {
    kind: 'read',
    receipt: { lane, pane, tty, current, commands, ...ancestry, ...(screen ? { screen } : {}), at },
  };
}

/** Identify one outermost Codex process rooted in this pane. Ambiguity keeps
 * every worker visible. Native children and dispatched descendants are not roots. */
export function residentCodexPid(receipt: PaneReceipt): number | null {
  if (!receipt.panePid || !receipt.processes) return null;
  const byPid = new Map(receipt.processes.map((process) => [process.pid, process]));
  const isCodex = (process: PaneProcess): boolean => runtimeProcess('Codex')!(
    process.command.trim().split('/').pop() ?? '',
  );
  const roots = receipt.processes.filter((process) => {
    if (!isCodex(process)) return false;
    const seen = new Set<number>();
    let current = process;
    while (current.pid !== receipt.panePid) {
      if (seen.has(current.pid)) return false;
      seen.add(current.pid);
      const parent = byPid.get(current.ppid);
      if (!parent || isCodex(parent)) return false;
      current = parent;
    }
    return true;
  });
  return roots.length === 1 ? roots[0].pid : null;
}

/** The resident Codex and every ancestor below the pane shell. Measured on the
 * auditor lane 2026-09-15: bash (pane) runs `node .../bin/codex`, whose process
 * name is MainThread, and that runs the native `codex`. The worker writer names
 * the node pid and residentCodexPid names the native one, so the dock must treat
 * both as the resident or it counts the lane's own process as an agent. */
export function residentCodexChain(receipt: PaneReceipt): number[] {
  const root = residentCodexPid(receipt);
  if (root === null || !receipt.processes || !receipt.panePid) return [];
  const byPid = new Map(receipt.processes.map((process) => [process.pid, process]));
  const chain = [root];
  let current = byPid.get(root);
  while (current && current.pid !== receipt.panePid) {
    const parent = byPid.get(current.ppid);
    if (!parent || parent.pid === receipt.panePid) break;
    chain.push(parent.pid);
    current = parent;
  }
  return chain;
}

export interface PaneProfile {
  runtime: Exclude<Runtime, 'Shell'>;
  model: string;
}

/** Read a CLI runtime and model only when its own pane grammar proves both. */
export function paneProfile(screen: readonly string[]): PaneProfile | null {
  if (screen.length === 0) return null;
  const claude = scanChrome(screen);
  const codex = scanCodexChrome(screen);
  const reads: PaneProfile[] = [];
  const claudeRead = statuslineRead(claude.statusline);
  if (claude.statusline && claudeRead.family === 'claude' && claudeRead.model) {
    reads.push({ runtime: 'Claude Code', model: claudeRead.model });
  }
  const codexRead = statuslineRead(codex.statusline);
  if (codex.statusline && codexRead.family === 'codex' && codexRead.model) {
    reads.push({ runtime: 'Codex', model: codexRead.model });
  }
  return reads.length === 1 ? reads[0] : null;
}

/**
 * Does this command name belong to the runtime, or null when this app has
 * measured no process name for it.
 *
 * NULL IS A REAL ANSWER AND THE DEFAULT, the same shape and the same reason as
 * `chromeScanner`: a runtime whose finished state this app has not measured gets
 * no verdict at all rather than a guess with a claim on the end of it. Claude
 * Code lanes are left exactly as they were - this app has no calm grammar for a
 * finished Claude run to join - and a shell lane runs whatever it runs.
 *
 * The Codex matcher takes `codex` and the `codex-` family, which is what the
 * 2026-08-20 measurement listed on a live pane's terminal: `codex` itself and
 * `codex-code-mode`, the standalone build's host process.
 */
export function runtimeProcess(runtime: Runtime): ((name: string) => boolean) | null {
  switch (runtime) {
    case 'Codex': return (name) => name === 'codex' || name.startsWith('codex-');
    case 'Claude Code': return null;
    case 'Shell': return null;
    case 'Antigravity': return null;
  }
}

/** What is known about one pane's runtime. `unread` is "nothing has asked
 *  yet", which is not the same claim as any of the others. */
export type RuntimeExit =
  | { kind: 'unread' }
  /** The read could not answer, and the reason is named. The pane is left
   *  exactly as it is: an absence proves no exit. */
  | { kind: 'absent'; detail: string }
  /** The runtime's own process is running in that pane. */
  | { kind: 'live'; receipt: PaneReceipt }
  /** Another known CLI grammar is on the pane. */
  | { kind: 'mismatch'; looksLike: Exclude<Runtime, 'Shell'>; receipt: PaneReceipt }
  /** The lane host listed that pane's processes and the runtime was not among
   *  them, so its run has ended. */
  | { kind: 'ended'; receipt: PaneReceipt };

/**
 * One reading against one declared runtime, pure.
 *
 * `ended` is a POSITIVE reading and never a fallback: the host answered, it
 * listed the pane's processes, and none of them is this runtime's. Every other
 * outcome - a runtime with no measured process name, a transport that failed, a
 * session that is gone - is `absent` or `live`, and neither of those hides
 * anything from the operator.
 */
export function judgeRuntimeExit(runtime: Runtime, fetch: ProcessFetch): RuntimeExit {
  if (fetch.kind === 'absent') return { kind: 'absent', detail: fetch.detail };
  const profile = paneProfile(fetch.receipt.screen ?? []);
  if (profile && profile.runtime !== runtime) {
    return { kind: 'mismatch', looksLike: profile.runtime, receipt: fetch.receipt };
  }
  if (profile && profile.runtime === runtime) {
    return { kind: 'live', receipt: fetch.receipt };
  }
  const matches = runtimeProcess(runtime);
  if (matches === null) {
    return { kind: 'absent', detail: `this app has not measured what a ${runtime} pane runs` };
  }
  return fetch.receipt.commands.some(matches)
    ? { kind: 'live', receipt: fetch.receipt }
    : { kind: 'ended', receipt: fetch.receipt };
}

/** The receipt's own sentence, for a surface that has room to say what it read.
 *  Null on every state that proved nothing, so a tip is drawn exactly when
 *  there is a receipt behind it. */
export function runtimeExitSentence(state: RuntimeExit, runtime: Runtime): string | null {
  if (state.kind !== 'ended' && state.kind !== 'live' && state.kind !== 'mismatch') return null;
  const { lane, pane, tty, current, commands, at } = state.receipt;
  const when = new Date(at).toISOString().replace('T', ' ').slice(0, 19);
  if (state.kind === 'mismatch') {
    return `Pane ${pane} of ${lane} looks like ${state.looksLike}, while this seat is set to `
      + `${runtime}. The lane host listed ${commands.join(', ')} on ${tty} at ${when} UTC, and `
      + `tmux named ${current} as the pane's foreground command.`;
  }
  const verb = state.kind === 'ended' ? 'is not running in' : 'is running in';
  return `${runtime} ${verb} pane ${pane} of ${lane}. The lane host listed `
    + `${commands.join(', ')} on ${tty} at ${when} UTC, and tmux named ${current} as the pane's `
    + 'foreground command.';
}

/* ---------- the per-pane state the surfaces read ---------- */

interface RuntimeAddress {
  host: string;
  lane: string;
}

interface RuntimeRecord {
  state: RuntimeExit;
  address?: RuntimeAddress;
}

const states = new Map<string, RuntimeRecord>();
const subs = new Set<() => void>();
let version = 0;

function bump(): void {
  version += 1;
  subs.forEach((cb) => cb());
}

/** The pane head's and the dock's read. `unread` before any answer lands, and
 *  after teardown. */
export function paneRuntimeExit(ptyId: string): RuntimeExit {
  return (ptyId && states.get(ptyId)?.state) || { kind: 'unread' };
}

/** The edit dialog's one-line repair hint for a settled lane mismatch. */
export function laneRuntimeMismatch(host: string, lane: string): Exclude<Runtime, 'Shell'> | null {
  for (const record of states.values()) {
    if (
      record.address?.host === host
      && record.address.lane === lane
      && record.state.kind === 'mismatch'
    ) {
      return record.state.looksLike;
    }
  }
  return null;
}

export function onRuntimeExitChange(cb: () => void): () => void {
  subs.add(cb);
  return () => subs.delete(cb);
}

export function runtimeExitVersion(): number {
  return version;
}

/** Publish only when the answer moved, the same courtesy `lib/laneGeometry`
 *  extends: every subscriber re-renders on a bump. */
function publish(ptyId: string, next: RuntimeExit, address?: RuntimeAddress): void {
  const prev = states.get(ptyId);
  const record = { state: next, ...(address ? { address } : {}) };
  if (prev && JSON.stringify(prev) === JSON.stringify(record)) return;
  states.set(ptyId, record);
  bump();
}

/** The panes with a probe in flight, so an answer that outlives its arm is
 *  dropped unread rather than published against a pane that has moved on. */
interface RuntimeArm extends RuntimeAddress {
  runtime: Runtime;
  revision: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const arms = new Map<string, RuntimeArm>();

export const RUNTIME_MISMATCH_SETTLE_MS = 1_200;

function probeRuntime(
  ptyId: string,
  arm: RuntimeArm,
  expectedMismatch?: Exclude<Runtime, 'Shell'>,
): void {
  const revision = arm.revision;
  void fetchPaneProcesses(arm.host, arm.lane).then((fetch) => {
    if (arms.get(ptyId) !== arm || arm.revision !== revision) return;
    const verdict = judgeRuntimeExit(arm.runtime, fetch);
    if (verdict.kind !== 'mismatch') {
      publish(ptyId, verdict, { host: arm.host, lane: arm.lane });
      return;
    }
    if (expectedMismatch === verdict.looksLike) {
      publish(ptyId, verdict, { host: arm.host, lane: arm.lane });
      return;
    }
    publish(ptyId, { kind: 'unread' }, { host: arm.host, lane: arm.lane });
    if (arm.timer) clearTimeout(arm.timer);
    arm.timer = setTimeout(() => {
      arm.timer = null;
      if (arms.get(ptyId) !== arm || arm.revision !== revision) return;
      probeRuntime(ptyId, arm, verdict.looksLike);
    }, RUNTIME_MISMATCH_SETTLE_MS);
  });
}

/**
 * ASK ONCE, AT ATTACH, what is running in this pane. Returns the teardown.
 *
 * ONE READ AND NOT A TICK. The question this answers is the one an attach
 * raises: this app has just opened a window onto a lane whose run may have
 * ended before it started, and nothing on the grid can say which. While the
 * pane is open its own screen is the better witness, and {@link noteRuntimeLive}
 * is how the screen speaks: a scan that proves live chrome retires the receipt,
 * so a pane whose Codex comes back is never held to a minutes-old reading. What
 * this deliberately does NOT do is notice a run that ends LATER with no PTY exit
 * behind it; that pane stays raw until the next attach, exactly as it does
 * today.
 *
 * Every runtime asks because another known pane grammar must be separated from
 * a finished run. Unknown panes still fail open.
 */
export function armRuntimeExit(
  ptyId: string,
  host: string,
  lane: string,
  runtime: Runtime,
): () => void {
  const arm: RuntimeArm = { host, lane, runtime, revision: 0, timer: null };
  arms.set(ptyId, arm);
  probeRuntime(ptyId, arm);
  return () => {
    if (arms.get(ptyId) !== arm) return;
    if (arm.timer) clearTimeout(arm.timer);
    arms.delete(ptyId);
    if (states.delete(ptyId)) bump();
  };
}

/** Re-read an attached pane after its runtime metadata changes. */
export function refreshRuntimeExit(
  ptyId: string,
  host: string,
  lane: string,
  runtime: Runtime,
): void {
  const current = arms.get(ptyId);
  if (!current) {
    const arm: RuntimeArm = { host, lane, runtime, revision: 0, timer: null };
    arms.set(ptyId, arm);
    probeRuntime(ptyId, arm);
    return;
  }
  current.host = host;
  current.lane = lane;
  current.runtime = runtime;
  current.revision += 1;
  if (current.timer) clearTimeout(current.timer);
  current.timer = null;
  probeRuntime(ptyId, current);
}

/**
 * THE PANE'S OWN SCREEN OUTRANKS THE RECEIPT, and this is how it says so.
 *
 * A receipt is a fact about a moment that has passed. If the lane's Codex comes
 * back after the attach - the operator starts one in that pane - the pane draws
 * live chrome again, and a head still reading ENDED would be this app holding a
 * person to a reading its own screen has overturned. So a scan that PROVES the
 * runtime live drops the receipt, and the surfaces go back to what they say
 * about any live pane.
 *
 * A no-op on a pane with nothing published, which is what makes it safe to call
 * from the scan path unconditionally.
 */
export function noteRuntimeLive(ptyId: string): void {
  if (!ptyId || !states.has(ptyId)) return;
  states.delete(ptyId);
  bump();
}

/** Tests only, the same courtesy lib/laneGeometry extends. */
export function resetRuntimeExitForTest(): void {
  for (const arm of arms.values()) {
    if (arm.timer) clearTimeout(arm.timer);
  }
  arms.clear();
  states.clear();
  version = 0;
}

/** Tests and the surfaces' own suites: publish a state by hand. Production
 *  writers go through `armRuntimeExit`; this exists so the dock's and the
 *  header's suites can drive the ended state without an ssh, exactly as
 *  `publishGeometryForTest` drives a mismatch. */
export function publishRuntimeExitForTest(
  ptyId: string,
  state: RuntimeExit,
  address?: RuntimeAddress,
): void {
  publish(ptyId, state, address);
}
