/* The PTY bridge.
 *
 * One PTY per terminal pane, spawned in the Rust core as the selected target:
 * a local Mac shell, an estate shell or a lane attach. The byte stream returns
 * over Tauri events. Nothing in this file interprets a byte of that stream: it
 * moves chunks and nothing else.
 *
 * Outside Tauri there is no PTY, and there is no honest substitute for one:
 * `isTauri()` returns false and `spawnPty` rejects. The browser harness prints
 * a notice. It must never print terminal output, because any output it could
 * print would be invented.
 */

import { invoke, isTauri as runningUnderTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { Runtime } from '../types/estate';
import type { TerminalTarget } from '../types/estate';
import { gridBelowAttachFloor } from './attachFloor';
import { AGY_PAUSED_WRITE, agyPtyWritable } from './agyBridge';
import { noteLinkWriteError } from './linkHealth';
import { currentAddress, keepsStoredName } from './laneNames';

/** The directory that was asked for, and the one the PTY actually started in.
 *  Present only when the seat's repo path was missing. */
export interface CwdFallback {
  requested: string;
  used: string;
}

/** The transport that was asked for, the one that ran, and why it changed.
 *  Present only when `mosh` was not installed anywhere and the attach went over
 *  ssh instead. It is NOT the retry `Transport` forbids: that law is about a
 *  mosh attach that RAN and failed, and this is about a binary that is absent,
 *  where there is no attach to report and the seat would otherwise be stranded. */
export interface TransportFallback {
  missing: string;
  used: string;
  detail: string;
}

export interface PtyHandle {
  id: string;
  /** Mirrors `dmux_pty::Spawned::cwd_fallback`. Null when the path was there. */
  cwdFallback: CwdFallback | null;
  /** Mirrors `dmux_pty::Spawned::transport_fallback`. Null when mosh was found,
   *  which is every ordinary attach. Reported so a transport that changed is
   *  one the operator can see; never silent. */
  transportFallback: TransportFallback | null;
  /** THE GRID THE CHILD WAS OPENED AT. Not read back from the core: `spawnPty`
   *  SENDS these in the payload, so reporting them is reporting what it asked
   *  for and got. A caller needs them to know whether its first fit is a real
   *  change or a resize for the size the child already holds; see SPAWN_COLS. */
  cols: number;
  rows: number;
}

/* Must match src-tauri/src/pty.rs. Change them together or the terminal goes
 * silent with no error anywhere. */
const EVENT_DATA = 'dmux://pty-data';
const EVENT_EXIT = 'dmux://pty-exit';

const NO_PTY_HERE =
  'SIMUX is running in the browser harness, so there is no PTY here. ' +
  'SIMUX is a face, not a shell.';

/** One PTY's bytes for one batch. Mirrors `dmux_pty::DataChunk`. */
interface DataChunk {
  id: string;
  chunk: string;
}

/* ONE MESSAGE, EVERY PANE THAT SPOKE IN IT.
 *
 * The core used to send a message per PTY read, and on macOS a Tauri event is a
 * `runJavaScript` call into this process that takes a WebKit foreground
 * activity assertion and releases it again. Measured on the operator's Mac on
 * 2026-08-24 over a clean minute, screen locked and every seat idle: 62 of
 * those calls a second, with 318 assertion lines a second behind them, because
 * fifteen attached lanes were redrawing their spinners into a webview nobody
 * could see. The core now gathers a flush's worth of bytes into one message
 * with one entry per pane, so this listener is woken once per flush and each
 * pane gets one `write` instead of one per read. See `dmux_pty::DataFanout`.
 */
interface DataPayload {
  chunks: DataChunk[];
}

interface ExitPayload {
  id: string;
  code: number | null;
}

type DataCb = (chunk: string) => void;
type ExitCb = (code: number | null) => void;

const dataSubs = new Map<string, Set<DataCb>>();
const exitSubs = new Map<string, Set<ExitCb>>();

/* A pane subscribes a tick or two after its PTY starts producing. Holding the
 * gap here rather than dropping it is the difference between a terminal that
 * opens mid-banner and one that opens at the top. Bounded, oldest-first — the
 * same bargain scrollback makes. */
const BUFFER_LIMIT = 1 << 20;
const pending = new Map<string, { chunks: string[]; bytes: number }>();

/* AN EXIT NOBODY WAS LISTENING FOR IS KEPT, not forgotten: listeners register only after pty_spawn returns, and a
 * process that dies inside a slow spawn reply sends its exit first. Replayed to each late subscriber (the pane and the
 * attach controller both need it), so it is never cleared on replay. Bounded, oldest dropped. */
const EARLY_EXIT_LIMIT = 200;
const earlyExits = new Map<string, number | null>();

function keepEarlyExit(id: string, code: number | null): void {
  earlyExits.delete(id);
  earlyExits.set(id, code);
  while (earlyExits.size > EARLY_EXIT_LIMIT) {
    const oldest = earlyExits.keys().next();
    if (oldest.done) break;
    earlyExits.delete(oldest.value);
  }
}

function buffer(id: string, chunk: string): void {
  const slot = pending.get(id) ?? { chunks: [], bytes: 0 };
  slot.chunks.push(chunk);
  slot.bytes += chunk.length;
  while (slot.bytes > BUFFER_LIMIT && slot.chunks.length > 1) {
    slot.bytes -= slot.chunks.shift()!.length;
  }
  pending.set(id, slot);
}

function drain(id: string, cb: DataCb): void {
  const slot = pending.get(id);
  if (!slot) return;
  pending.delete(id);
  for (const chunk of slot.chunks) cb(chunk);
}

type WiringRelease = () => void;

type WiringState =
  | { kind: 'idle' }
  | {
    kind: 'starting';
    generation: number;
    promise: Promise<void>;
    releases: WiringRelease[];
  }
  | { kind: 'ready'; generation: number; releases: readonly WiringRelease[] };

let wiringGeneration = 0;
let wiring: WiringState = { kind: 'idle' };

/** The core's own name for the state below. Mirrors `pty::pty_visibility`. */
export const VISIBILITY_COMMAND = 'pty_visibility';

/* THE ONE THING THE CORE CANNOT SEE FOR ITSELF.
 *
 * macOS never tells the Tauri side that its window went behind a locked screen
 * or another app: there is no window event for occlusion. WebKit tells the
 * PAGE, through `visibilitychange`, and it is the same signal every slow sweep
 * in `App.tsx` already reads before it runs. The byte fan-out read nothing,
 * which is how DMUX came to be pushing 62 messages a second into a webview
 * behind the operator's login window. Reported here rather than in a component
 * because it belongs to the PTY bridge: it starts with the first spawn, ends
 * with the window, and no pane has to remember to arm it.
 *
 * Never throws at the caller. A core that has not registered the command yet is
 * a slower fan-out, not a terminal that fails to open.
 */
function reportVisibility(): void {
  if (typeof document === 'undefined') return;
  void invoke(VISIBILITY_COMMAND, { visible: !document.hidden }).catch(() => undefined);
}

function releaseWiring(handles: readonly WiringRelease[]): void {
  for (const release of handles) {
    try { release(); } catch { /* A failed release must not strand the rest. */ }
  }
}

function ownWiringHandle(
  generation: number,
  release: WiringRelease,
): boolean {
  if (wiring.kind === 'starting' && wiring.generation === generation) {
    wiring.releases.push(release);
    return true;
  }
  releaseWiring([release]);
  return false;
}

/* Two listeners for the whole app. The ready generation lives as long as the
 * window; every failed or stale generation releases the handles it acquired. */
function wire(): Promise<void> {
  if (wiring.kind === 'ready') return Promise.resolve();
  if (wiring.kind === 'starting') return wiring.promise;

  const generation = ++wiringGeneration;
  let resolveStart = (): void => undefined;
  let rejectStart = (_err: unknown): void => undefined;
  const promise = new Promise<void>((resolve, reject) => {
    resolveStart = resolve;
    rejectStart = reject;
  });
  wiring = { kind: 'starting', generation, promise, releases: [] };

  /* TEN SECONDS OR AN HONEST FAILURE (2026-08-29). A listen() that never
   * settles must release every handle this generation already owns, reject
   * every caller waiting on it, and leave the next caller free to retry. */
  const timer = setTimeout(() => {
    if (wiring.kind !== 'starting' || wiring.generation !== generation) return;
    const stale = wiring;
    wiring = { kind: 'idle' };
    releaseWiring(stale.releases);
    rejectStart(new Error('the PTY event bridge did not come up in 10 seconds'));
  }, 10_000);

  void (async () => {
    try {
      const stopData = await listen<DataPayload>(EVENT_DATA, ({ payload }) => {
        for (const { id, chunk } of payload.chunks) {
          const subs = dataSubs.get(id);
          if (!subs || subs.size === 0) {
            buffer(id, chunk);
            continue;
          }
          for (const cb of subs) cb(chunk);
        }
      });
      if (!ownWiringHandle(generation, stopData)) return;

      const stopExit = await listen<ExitPayload>(EVENT_EXIT, ({ payload }) => {
        const subs = exitSubs.get(payload.id);
        if (subs && subs.size > 0) for (const cb of [...subs]) cb(payload.code);
        else keepEarlyExit(payload.id, payload.code);
        pending.delete(payload.id);
      });
      if (!ownWiringHandle(generation, stopExit)) return;

      /* Attached with the listeners and released with the window, exactly as
       * they are, and the state is sent once now: a first PTY spawned while the
       * app is already hidden must not be fanned out at the visible cadence
       * until something happens to change. */
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', reportVisibility);
        wiring.releases.push(() => {
          document.removeEventListener('visibilitychange', reportVisibility);
        });
      }
      const ready = wiring;
      wiring = { kind: 'ready', generation, releases: [...ready.releases] };
      clearTimeout(timer);
      reportVisibility();
      resolveStart();
    } catch (err) {
      if (wiring.kind !== 'starting' || wiring.generation !== generation) return;
      const failed = wiring;
      wiring = { kind: 'idle' };
      clearTimeout(timer);
      releaseWiring(failed.releases);
      rejectStart(err);
    }
  })();

  return promise;
}

/** Pull the operator-facing sentence out of whatever the core rejected with. */
function messageOf(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object' && 'message' in err) {
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string' && message.length > 0) return message;
  }
  return String(err);
}

/** Mirrors `dmux::pty::SpawnFailure`. The pane needs the kind, not a regex over
 *  the sentence: guessing at the words is how a missing `mosh` came to be
 *  reported as a missing `cmux`. */
export type SpawnFailureKind = 'commandMissing' | 'cwdMissing' | 'failed';

export class SpawnFailed extends Error {
  readonly kind: SpawnFailureKind;
  /** The binary that could not be found — `commandMissing` only. */
  readonly program: string;

  constructor(kind: SpawnFailureKind, message: string, program: string) {
    super(message);
    this.name = 'SpawnFailed';
    this.kind = kind;
    this.program = program;
  }
}

function spawnFailure(err: unknown): SpawnFailed {
  const message = messageOf(err);
  const kind = err && typeof err === 'object' ? (err as { kind?: unknown }).kind : undefined;
  const program = err && typeof err === 'object' ? (err as { program?: unknown }).program : undefined;
  const known: SpawnFailureKind =
    kind === 'commandMissing' || kind === 'cwdMissing' ? kind : 'failed';
  return new SpawnFailed(known, message, typeof program === 'string' ? program : '');
}

export function isTauri(): boolean {
  return runningUnderTauri();
}

/**
 * Opens one PTY for the selected terminal target with `cwd` as its requested
 * working directory.
 *
 * `launch` is the seat's own line for a lane target. Absent or blank means the
 * default, `online <workspace>`. Bare targets ignore the lane launch.
 *
 * `runtime` is the seat's harness. It reaches the core untouched and picks the
 * prompt table the status classifier shape-matches against; without it every
 * PTY is classified as a plain shell and `waiting` can never be derived.
 *
 * `host` is the project's ssh target for a lane. Blank selects the estate
 * default for a remote bare shell. A local Mac shell ignores it.
 *
 * Rejects with a {@link SpawnFailed} — never resolves with a fake handle — when
 * there is no core, no attach binary, or no usable directory. Its `message` is
 * the one the pane should show, and it names the binary that actually failed.
 */
/* THE SIZE EVERY CHILD IS BORN AT, stated here rather than left to the core's
 * default, so that the one number the webview believes about a brand new child
 * is TRUE BY CONSTRUCTION instead of by agreeing with a constant in another
 * language. `pty_spawn` has always taken these and this file has never sent
 * them, which left `dmux_pty::SpawnOptions::attach` the only place the answer
 * existed and no way for TerminalPane to know it.
 *
 * WHY THE WEBVIEW NEEDS TO KNOW IT AT ALL. A spawn TELLS the child a size, so a
 * first fit that measures the same grid is a resize for a size the child
 * already holds. Nothing could refuse that before, because the pane's record of
 * what the child had been told started at 0 and a spawn wrote nothing into it.
 * See `resizeGrid`'s freshness test, which is now asked against this.
 *
 * These are the values `SpawnOptions::attach` already used, and tests/pty.test.ts
 * holds the two languages to the same pair.
 *
 * NOT EXPORTED TO BE IMPORTED BY PANES. The size a caller cares about comes
 * back on its own `PtyHandle`, because this module is mocked whole by 29 test
 * files and a constant read across that seam is undefined in all of them. */
export const SPAWN_COLS = 100;
export const SPAWN_ROWS = 30;

/** THIS PAGE LOAD'S OWN ID, minted once. The core keeps every child it started in its own registry, which outlives
 *  this page: a reload (a web content process restart on wake, a heal) empties this page's maps while the old
 *  mosh-clients stay alive, and each live client keeps its mosh-server alive for good. Sent with every spawn so the
 *  core can end what an earlier page of this window left behind (crates/dmux-pty ViewOwner). Random, so it names
 *  no machine and is the same kind of value on every Mac. */
export const PAGE_ID: string = (() => {
  try {
    const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    if (c?.randomUUID) return c.randomUUID();
  } catch {
    /* fall through to the clock below */
  }
  return `page-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
})();

/** THE SESSION A LANE ATTACH NAMES (16 Nov 2026, one name per agent). A rail row kept under a lane's former name
 *  (Assistant's `ops-queen`) attaches the lane by the address it has now, `assistant`, when the names table says exactly one
 *  lane was renamed from it. Only the default lane attach: a seat's own typed launch line runs as typed, and a shell
 *  names no lane. No table, or a name with none or two claimants, answers the name it was given.
 *  ALL MACS: a table read at run time; a Mac without one sends the stored name unchanged. */
function attachName(o: { workspace: string; host: string; launch?: string; terminalTarget?: TerminalTarget }): string {
  if (keepsStoredName(o)) return o.workspace;
  try {
    return currentAddress(o.workspace, o.host);
  } catch {
    return o.workspace;
  }
}

export async function spawnPty(o: {
  workspace: string;
  /** The pane this child is the view of. A new child for the same pane ends the old one first (in the core). */
  paneId?: string;
  cwd: string;
  runtime: Runtime;
  /** The seat's own launch line. Absent or blank uses `online <workspace>`. */
  launch?: string;
  /** Remote host. Blank means the estate default for remote targets. */
  host: string;
  /** How to reach a remote target. Absent means the bridge default. */
  transport?: 'ssh';
  /** Which process to open. Missing preserves the legacy lane attach. */
  terminalTarget?: TerminalTarget;
  /** A short lived lane viewer that must never vote on window size. */
  ignoreSize?: boolean;
  /** Each step of this spawn, named as it starts, for the boot journal. */
  onPhase?: (word: string) => void;
  /** The pane's last safety gate, run after event wiring and immediately before
   *  the core is allowed to create the child. It may wait, and a rejection
   *  refuses the spawn. */
  beforeCoreSpawn?: () => Promise<void>;
}): Promise<PtyHandle> {
  if (!isTauri()) throw new Error(NO_PTY_HERE);
  o.onPhase?.('waiting on the event bridge');
  await wire();
  o.onPhase?.('asking the core to spawn');
  await o.beforeCoreSpawn?.();
  try {
    const spawned = await invoke<{
      id: string;
      cwdFallback: CwdFallback | null;
      transportFallback: TransportFallback | null;
    }>('pty_spawn', {
      workspace: attachName(o),
      cwd: o.cwd,
      runtime: o.runtime,
      /* Sent explicitly so the caller can refuse a first resize for the size
       * the child is already born at. See SPAWN_COLS. */
      cols: SPAWN_COLS,
      rows: SPAWN_ROWS,
      launch: o.launch,
      host: o.host,
      transport: o.transport,
      terminalTarget: o.terminalTarget,
      ignoreSize: o.ignoreSize,
      paneId: o.paneId,
      pageId: PAGE_ID,
    });
    /* THE SIZE REPORTED BACK, so a caller does not have to import the constants
     * to know what its child was opened at. See SPAWN_COLS for why anyone needs
     * to know. */
    return {
      id: spawned.id,
      cwdFallback: spawned.cwdFallback ?? null,
      transportFallback: spawned.transportFallback ?? null,
      cols: SPAWN_COLS,
      rows: SPAWN_ROWS,
    };
  } catch (err) {
    throw spawnFailure(err);
  }
}

/** THE EVENT BRIDGE WITHOUT A SPAWN (onboarding T1.6). A PTY the core opened
 *  for another command (onboarding's `runtimePty`, the visible terminal of S7,
 *  S8 and a sign in) speaks on the same two channels as a pane, but only
 *  `spawnPty` ever wired them, and first run setup has no pane. Await this
 *  BEFORE asking the core for such a PTY, so its first bytes (a password
 *  prompt) are buffered for the terminal rather than sent to nobody. Outside
 *  the app there is no bridge and nothing to wait for. */
export function wirePtyEvents(): Promise<void> {
  return isTauri() ? wire() : Promise.resolve();
}

/** Returns its own unsubscribe. Safe to call before any output arrives. */
export function onPtyData(id: string, cb: (chunk: string) => void): () => void {
  const subs = dataSubs.get(id) ?? new Set<DataCb>();
  subs.add(cb);
  dataSubs.set(id, subs);
  drain(id, cb);
  return () => {
    const current = dataSubs.get(id);
    if (!current) return;
    current.delete(cb);
    if (current.size === 0) dataSubs.delete(id);
  };
}

/** `code` is null when DMUX asked for the kill, or when the end went unseen. */
export function onPtyExit(id: string, cb: (code: number | null) => void): () => void {
  const subs = exitSubs.get(id) ?? new Set<ExitCb>();
  subs.add(cb);
  exitSubs.set(id, subs);
  if (earlyExits.has(id)) {
    const code = earlyExits.get(id) ?? null;
    queueMicrotask(() => {
      if (exitSubs.get(id)?.has(cb)) cb(code);
    });
  }
  return () => {
    const current = exitSubs.get(id);
    if (!current) return;
    current.delete(cb);
    if (current.size === 0) exitSubs.delete(id);
  };
}

export async function writePty(id: string, data: string, ticketed: (ticket: string) => void = () => undefined): Promise<void> {
  if (!isTauri()) throw new Error(NO_PTY_HERE);
  /* AN ANTIGRAVITY LANE WHOSE BRIDGE IS NOT ANSWERING TAKES NO BYTE (lib/agyBridge): refused before anything is invoked,
   * and it is no sign of a dead link, so the link is not marked. */
  if (!agyPtyWritable(id)) throw new Error(AGY_PAUSED_WRITE);
  /* The first command is synchronous and does only the ordered enqueue. The
   * second waits on a worker thread, so a blocked PTY cannot stop the WebView's
   * IPC delegate from enqueueing input for another pane. */
  /* AN I/O REFUSAL MARKS THE LINK DEAD (lib/linkHealth, 14 Oct 2026): the pty's far end is gone, and no exit may
   * ever come to say so, so this one choke point for typed bytes, his keys and the message box alike, records it and
   * the pane's attach is rebuilt (lib/autoAttach). The error still goes to the caller unchanged. */
  try {
    const ticket = await invoke<string>('pty_write', { id, data });
    ticketed(ticket);
    await invoke('pty_write_answer', { ticket });
  } catch (error) {
    noteLinkWriteError(id, error);
    throw error;
  }
}

/** Write xterm's binary channel as byte values, without UTF-8 expansion. */
async function writePtyBytes(id: string, bytes: Uint8Array, ticketed: (ticket: string) => void = () => undefined): Promise<void> {
  if (!isTauri()) throw new Error(NO_PTY_HERE);
  if (!agyPtyWritable(id)) throw new Error(AGY_PAUSED_WRITE);
  try {
    const ticket = await invoke<string>('pty_write_bytes', { id, bytes: [...bytes] });
    ticketed(ticket);
    await invoke('pty_write_answer', { ticket });
  } catch (error) {
    noteLinkWriteError(id, error);
    throw error;
  }
}

/** The raw input path uses the same answer bound as the retired draft sender. */
export const INPUT_WRITE_ANSWER_MS = 8_000;

/** A later input chunk may wait this long for earlier bytes on its PTY. */
export const INPUT_QUEUE_WAIT_MS = 12_000;

/** One byte-order tail per PTY. Different panes never wait on each other. */
const inputTails = new Map<string, Promise<void>>();

/** The serial of the write each tail belongs to, so a later write can name
 *  the predecessor it queued behind. */
const inputTailSerials = new Map<string, number>();

/* THE QUEUE'S OWN TRACE (Astra A4). One record per phase of one input write,
 * so the capture instrument can tell "forwarded and waiting behind an earlier
 * write" from "forwarded and answered". Observation only: a subscriber that
 * throws is swallowed, and nothing here changes when nobody listens. */
export interface PtyInputTrace {
  id: string;
  /** This write's serial across every PTY in this app run. */
  input: number;
  phase: 'queued' | 'dispatched' | 'answered' | 'failed';
  /** Wall clock milliseconds, since the transport has no capture clock. */
  at: number;
  /** Was an earlier write on this PTY still unfinished when this one queued? */
  behind: boolean;
  /** The serial of the write this one queued behind, or null when none.
   *  Transport correlation for the capture instrument (Astra review item 6). */
  predecessor: number | null;
  /** The core's ticket for this write, once `pty_write` handed one out; null
   *  on the phases before that and on a write that failed before it. */
  ticket: string | null;
  error?: string;
}

const inputTraceSubs = new Map<string, Set<(trace: PtyInputTrace) => void>>();
let inputSerial = 0;

export function observePtyInput(id: string, cb: (trace: PtyInputTrace) => void): () => void {
  const subs = inputTraceSubs.get(id) ?? new Set<(trace: PtyInputTrace) => void>();
  subs.add(cb);
  inputTraceSubs.set(id, subs);
  return () => {
    const current = inputTraceSubs.get(id);
    if (!current) return;
    current.delete(cb);
    if (current.size === 0) inputTraceSubs.delete(id);
  };
}

function traceInput(trace: PtyInputTrace): void {
  const subs = inputTraceSubs.get(trace.id);
  if (!subs) return;
  for (const cb of subs) {
    try {
      cb(trace);
    } catch {
      // An observer may not cost the write it observes.
    }
  }
}

const INPUT_TIMED_OUT = Symbol('input timed out');

function inputDeadline<T>(work: Promise<T>, ms: number): Promise<T | typeof INPUT_TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<typeof INPUT_TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(INPUT_TIMED_OUT), ms);
  });
  return Promise.race([work, expiry]).finally(() => { clearTimeout(timer); });
}

export interface InputWriteOptions {
  writeAnswerMs?: number;
  queueWaitMs?: number;
}

/**
 * Write one xterm input chunk in exact per-PTY order, with bounded answers.
 * A timed out write remains the lane's tail because its bytes may still land.
 * Later input reports its own bounded wait and never overtakes those bytes.
 */
function queuePtyInput(
  id: string,
  write: (ticketed: (ticket: string) => void) => Promise<void>,
  opts: InputWriteOptions = {},
): Promise<void> {
  const answerMs = opts.writeAnswerMs ?? INPUT_WRITE_ANSWER_MS;
  const queueMs = opts.queueWaitMs ?? INPUT_QUEUE_WAIT_MS;
  const ahead = inputTails.get(id) ?? null;
  let rawSettled: Promise<void> = Promise.resolve();
  inputSerial += 1;
  const input = inputSerial;
  const behind = ahead !== null;
  const predecessor = behind ? (inputTailSerials.get(id) ?? null) : null;
  let ticket: string | null = null;
  const trace = (phase: PtyInputTrace['phase'], error?: string): void => {
    traceInput(error === undefined
      ? { id, input, phase, at: Date.now(), behind, predecessor, ticket }
      : { id, input, phase, at: Date.now(), behind, predecessor, ticket, error });
  };
  trace('queued');

  const delivery = (async (): Promise<void> => {
    try {
      if (ahead) {
        const turn = await inputDeadline(ahead, queueMs);
        if (turn === INPUT_TIMED_OUT) {
          throw new Error(
            `Earlier input to this terminal is still unfinished after ${queueMs} ms. `
            + 'This input was not written around it.',
          );
        }
      }
      trace('dispatched');
      const raw = write((t) => { ticket = t; });
      rawSettled = raw.then(() => undefined, () => undefined);
      const answered = await inputDeadline(raw, answerMs);
      if (answered === INPUT_TIMED_OUT) {
        throw new Error(
          `The terminal did not answer this input write within ${answerMs} ms. `
          + 'Its bytes may still land, so later input remains queued behind it.',
        );
      }
      trace('answered');
    } catch (err) {
      trace('failed', err instanceof Error ? err.message : String(err));
      throw err;
    }
  })();

  const link = Promise.all([
    ahead ?? Promise.resolve(),
    delivery.then(() => rawSettled, () => rawSettled),
  ]).then(() => undefined);
  const release = (): void => {
    if (inputTails.get(id) === link) {
      inputTails.delete(id);
      inputTailSerials.delete(id);
    }
  };
  void link.then(release, release);
  inputTails.set(id, link);
  inputTailSerials.set(id, input);
  return delivery;
}

export function writePtyInput(
  id: string,
  data: string,
  opts: InputWriteOptions = {},
): Promise<void> {
  return queuePtyInput(id, (ticketed) => writePty(id, data, ticketed), opts);
}

/** Xterm supplies one code unit per byte on `onBinary`. It shares the text
 * input queue, so neither channel can overtake the other on one PTY. */
export function writePtyBinaryInput(
  id: string,
  data: string,
  opts: InputWriteOptions = {},
): Promise<void> {
  const bytes = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 1) {
    const byte = data.charCodeAt(i);
    if (byte > 0xff) {
      return Promise.reject(new Error(`Xterm emitted a non-byte binary value at offset ${i}.`));
    }
    bytes[i] = byte;
  }
  return queuePtyInput(id, (ticketed) => writePtyBytes(id, bytes, ticketed), opts);
}

export type PtyResizeResult =
  | { kind: 'applied'; cols: number; rows: number }
  | { kind: 'held' }
  | { kind: 'failed'; error: unknown };

/** A refused request is not an acknowledgement of the requested grid. */
export async function resizePty(id: string, cols: number, rows: number): Promise<PtyResizeResult> {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols <= 0 || rows <= 0
    || gridBelowAttachFloor(cols, rows)) return { kind: 'held' };
  try {
    if (!isTauri()) throw new Error(NO_PTY_HERE);
    await invoke('pty_resize', { id, cols, rows });
    return { kind: 'applied', cols, rows };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/** WHICH PROCESSES A CAPTURE CAME FROM (Astra A4, completion 3). The core's own
 *  `pty_process_identity`: this app's pid, always known, and the pane's child
 *  pid, which is null both for an id the core does not have and for a platform
 *  that gave no pid. Neither of those is evidence that anything died, so the
 *  null travels rather than a zero. The capture instrument takes this through a
 *  seam so it never reaches for the core itself. */
export async function ptyProcessIdentity(id: string): Promise<{ app: number; pane: number | null }> {
  return invoke<{ app: number; pane: number | null }>('pty_process_identity', { id });
}

/** THE CAPTURE INSTRUMENT'S VISUAL SAMPLE (Astra A4, completion 2).
 *
 *  IT TAKES A NAME, NEVER A PATH. The core joins it to the app's own data
 *  folder and reserves it exclusively; see src-tauri/src/paneshot.rs. Astra's
 *  VERDICT-5 item 3: this used to take a path, the shipped trigger passed a
 *  bare filename, and fencing it canonicalised an empty parent, so every save
 *  through that trigger failed. A name cannot fail that way.
 *
 *  The answer carries the rectangle, the tool's status, the bytes that actually
 *  landed and the core's own `ok` verdict over all of it. */
export async function captureWindowShot(name: string): Promise<{
  rect: { x: number; y: number; width: number; height: number };
  path: string;
  status: string;
  bytes: number;
  ok: boolean;
}> {
  /* NO PICTURE CARRIES HIS PAGES (browser tabs, 2026-09-26): a browser tab is
   * lifted off the window for the picture and put back after. */
  const restore = captureCover ? await captureCover() : () => undefined;
  try {
    return await invoke('capture_window_shot', { name });
  } finally {
    restore();
  }
}



let captureCover: (() => Promise<() => void>) | null = null;

export function setCaptureCover(cover: (() => Promise<() => void>) | null): void {
  captureCover = cover;
}

export async function killPty(id: string): Promise<void> {
  if (!isTauri()) throw new Error(NO_PTY_HERE);
  await invoke('pty_kill', { id });
  pending.delete(id);
}
