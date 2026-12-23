/* The chat engine's transport: one turn on a seat, streamed back line by line.
 *
 * SEATCHAT item 2, the webview half. The core owns the ssh, the seat's home,
 * the pid file and the cancel; this file owns nothing but the subscription and
 * the promise that a run always ends. Every decision about what a LINE means
 * belongs to the adapter, which is where it can be tested against a fixture.
 *
 * ONE LISTENER FOR THE WHOLE APP, attached once and never released, the same
 * shape `lib/pty.ts` uses for the terminal's two channels. Events that arrive
 * for a run nobody is listening to are dropped rather than buffered: a chat
 * run has exactly one reader and it subscribes before the run starts.
 */

import { invoke, isTauri as runningUnderTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { ToolSpec } from '../types/providers';
import { registerSeatTurnDeadlineExtender } from './seatTurnDeadline';

const SEAT_TURN_START = 'seat_turn_start';
const SEAT_TURN_CANCEL = 'seat_turn_cancel';
const SEAT_TURN_SAY = 'seat_turn_say';
const SEAT_TURN_FINISH = 'seat_turn_finish';
const SEAT_TURN_EXTEND = 'seat_turn_extend';
const SEAT_TURN_FORGET = 'seat_turn_forget';

export const SEAT_TURN_WIRE = {
  commands: {
    start: SEAT_TURN_START,
    cancel: SEAT_TURN_CANCEL,
    say: SEAT_TURN_SAY,
    finish: SEAT_TURN_FINISH,
    extend: SEAT_TURN_EXTEND,
    forget: SEAT_TURN_FORGET,
  },
  eventChannel: 'dmux://seat-turn',
} as const;

const EVENT_SEAT_TURN = SEAT_TURN_WIRE.eventChannel;

/** What the core sends up, one event per line or per ending. */
export type SeatTurnEvent =
  | { kind: 'seat'; run: string; seat: string; home: string; origin: string }
  | { kind: 'line'; run: string; line: string }
  | { kind: 'refused'; run: string; detail: string }
  /* WHERE THE TURN RAN, on every run. The core resolves the control workspace
   * through a ladder rather than demanding it (dmux_pty::SeatWorkspaceRung),
   * so the far side's answer to "where am I standing" is a fact the thread is
   * told rather than one it assumes. `notice` is the core's own sentence and
   * is EMPTY on the ordinary rung, so this surface has one field to read. */
  | {
    kind: 'workspace';
    run: string;
    /** The path the host actually tested, tilde already expanded there. */
    checked: string;
    /** The directory the turn is running in. */
    ranIn: string;
    rung: SeatWorkspaceRung;
    /** Whether the operator's Mac mount was on that host, when the path tested
     *  was under it. It is what separates a tunnel that is down from a folder
     *  that is not there, and only the host can answer it. */
    mount: SeatMacMount;
    /** Blank when the project's own path answered. */
    notice: string;
  }
  | { kind: 'end'; run: string; generation: number; outcome: SeatTurnEnd };



export type SeatWorkspaceRung = 'project' | 'mirror' | 'lane' | 'home';

/** Was the operator's Mac mount on the host that ran the turn?
 *
 *  `unrelated` means nothing was tested, because the path was not under the
 *  mount, which is every ordinary project on every host. `present` and
 *  `absent` are measurements of the mount root itself
 *  (dmux_pty::SeatMacMount). */
export type SeatMacMount = 'unrelated' | 'present' | 'absent';

export type SeatTurnEnd =
  | { kind: 'exited'; code: number }
  | { kind: 'stopped' }
  | { kind: 'timedOut'; afterMs: number }
  | { kind: 'unreachable'; detail: string };

/** What one turn asks the core for. The field names are the wire. */
export interface SeatTurnSpec {
  run: string;
  host: string;
  /** Blank means headroom picks, which is this build's default. */
  seat: string;
  /** True only after the reserved account countdown was approved. */
  allowReserved?: boolean;
  cwd: string;
  /** The project's own name, for the core's notice. Never a shell word. */
  project: string;
  /** The project's own lane on that host, by its tmux session name. It is the
   *  ladder's second rung: the pane's LIVE cwd is where this project's work is
   *  actually sitting. Blank skips the rung. */
  lane: string;
  model: string;
  effort: string;
  /** The CLI session to continue, or blank for a fresh one. */
  resume: string;
  /** Refuse before the CLI if this exact session cannot be resumed. */
  requireResume?: boolean;
  /** The one DMUX task tool this CLI turn may carry through its MCP door. */
  taskTool?: ToolSpec;
  system: string;
  prompt: string;
}

function startSeatTurn(spec: SeatTurnSpec): Promise<number> {
  return invoke<number>(SEAT_TURN_START, { spec });
}

function cancelNativeSeatTurn(run: string, generation?: number): Promise<void> {
  return invoke<void>(SEAT_TURN_CANCEL, { run, ...(generation !== undefined ? { generation } : {}) });
}

export type SeatTurnSayOutcome =
  | { kind: 'accepted' }
  | { kind: 'terminal' }
  | { kind: 'refused'; detail: string };

function sayNativeSeatTurn(
  run: string,
  generation: number,
  prompt: string,
): Promise<SeatTurnSayOutcome> {
  return invoke<SeatTurnSayOutcome>(SEAT_TURN_SAY, { run, generation, prompt });
}

function finishNativeSeatTurn(run: string, generation: number): Promise<boolean> {
  return invoke<boolean>(SEAT_TURN_FINISH, { run, generation });
}

function extendNativeSeatTurn(run: string, generation: number, afterMs: number): Promise<void> {
  return invoke<void>(SEAT_TURN_EXTEND, { run, generation, afterMs });
}

function forgetSeatTurn(run: string, generation: number): Promise<void> {
  return invoke<void>(SEAT_TURN_FORGET, { run, generation });
}

/** Said once, so the harness and the app refuse in the same words. */
export const NO_SEAT_LINK_HERE =
  'There is no estate link in the browser preview, so a chat turn cannot reach a seat.';

export function isTauri(): boolean {
  try {
    return runningUnderTauri();
  } catch {
    return false;
  }
}

type Sink = (event: SeatTurnEvent) => void;

const sinks = new Map<string, Sink>();
const generations = new Map<string, number>();
const pendingExtensions = new Map<string, number>();
const pendingSays = new Map<string, Array<{
  prompt: string;
  resolve: (outcome: SeatTurnSayOutcome) => void;
}>>();
const pendingFinishes = new Set<string>();
let wiring: Promise<void> | null = null;

function wire(): Promise<void> {
  if (!wiring) {
    wiring = (async () => {
      await listen<SeatTurnEvent>(EVENT_SEAT_TURN, ({ payload }) => {
        const sink = sinks.get(payload.run);
        if (sink) sink(payload);
      });
    })().catch((err) => {
      /* Let the next caller try again rather than leaving the app permanently
       * deaf because one listen() lost a race with window teardown. */
      wiring = null;
      throw err;
    });
  }
  return wiring;
}

/** Pull the operator-facing sentence out of whatever the core rejected with. */
function messageOf(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

/**
 * Start one turn and hand every event to `onEvent` until the run ends.
 *
 * IT ALWAYS ENDS. A start the core refused, a transport that is not there and
 * a browser harness all settle through the same `end` event, so the caller
 * has exactly one way out and cannot leave a thread streaming forever.
 */
export async function runSeatTurn(spec: SeatTurnSpec, onEvent: Sink): Promise<void> {
  let settled = false;
  const finish = (outcome: SeatTurnEnd): void => {
    if (settled) return;
    settled = true;
    const generation = generations.get(spec.run) ?? 0;
    sinks.delete(spec.run);
    generations.delete(spec.run);
    pendingExtensions.delete(spec.run);
    for (const pending of pendingSays.get(spec.run) ?? []) {
      pending.resolve({ kind: 'terminal' });
    }
    pendingSays.delete(spec.run);
    pendingFinishes.delete(spec.run);
    onEvent({ kind: 'end', run: spec.run, generation, outcome });
  };

  if (!isTauri()) {
    finish({ kind: 'unreachable', detail: NO_SEAT_LINK_HERE });
    return;
  }

  await new Promise<void>((resolve) => {
    sinks.set(spec.run, (event) => {
      if (event.kind === 'end') {
        if (settled) return;
        settled = true;
        sinks.delete(spec.run);
        if (generations.get(spec.run) === event.generation) generations.delete(spec.run);
        pendingExtensions.delete(spec.run);
        for (const pending of pendingSays.get(spec.run) ?? []) {
          pending.resolve({ kind: 'terminal' });
        }
        pendingSays.delete(spec.run);
        pendingFinishes.delete(spec.run);
        onEvent(event);
        void forgetSeatTurn(spec.run, event.generation).catch(() => {
          /* The core already let go of a run it ended itself; this is the
           * belt for the case where it did not. */
        });
        resolve();
        return;
      }
      onEvent(event);
    });
    void (async () => {
      try {
        await wire();
        const generation = await startSeatTurn(spec);
        if (!settled) {
          generations.set(spec.run, generation);
          const afterMs = pendingExtensions.get(spec.run);
          pendingExtensions.delete(spec.run);
          if (afterMs !== undefined) void extendNativeSeatTurn(spec.run, generation, afterMs);
          const says = pendingSays.get(spec.run) ?? [];
          pendingSays.delete(spec.run);
          void (async () => {
            for (const pending of says) {
              try {
                pending.resolve(await sayNativeSeatTurn(spec.run, generation, pending.prompt));
              } catch (error) {
                pending.resolve({ kind: 'refused', detail: messageOf(error) });
              }
            }
          })();
          if (pendingFinishes.delete(spec.run)) {
            void finishNativeSeatTurn(spec.run, generation).catch(() => undefined);
          }
        }
      } catch (err) {
        /* A CORE REFUSAL IS NOT A DEAD HOST. Nothing was sent anywhere: the
         * core would not compose the command, or the one run law held. It
         * arrives as the core's own sentence, and the outcome after it only
         * has to end the run. */
        if (!settled) onEvent({ kind: 'refused', run: spec.run, detail: messageOf(err) });
        finish({ kind: 'exited', code: -1 });
        resolve();
      }
    })();
  });
}

/** Stop one turn by its own token. Never throws: a cancel that could not be
 *  delivered still ends the run on this side, and the core's own backstop
 *  closes the remote command. */


export function ownsSeatRun(run: string): boolean {
  return sinks.has(run);
}

export async function cancelSeatTurn(run: string): Promise<void> {
  if (!isTauri()) return;
  try {
    const generation = generations.get(run);
    await cancelNativeSeatTurn(run, generation);
  } catch {
    // The run had already ended. Nothing to stop.
  }
}

/** Deliver one later user turn into this exact native generation. */
export function saySeatTurn(run: string, prompt: string): Promise<SeatTurnSayOutcome> {
  if (!isTauri() || !sinks.has(run)) return Promise.resolve({ kind: 'terminal' });
  const generation = generations.get(run);
  if (generation !== undefined) {
    return sayNativeSeatTurn(run, generation, prompt)
      .catch((error) => ({ kind: 'refused', detail: messageOf(error) }));
  }
  return new Promise((resolve) => {
    const pending = pendingSays.get(run) ?? [];
    pending.push({ prompt, resolve });
    pendingSays.set(run, pending);
  });
}

/** Close the input side once the provider has reported its result. */
export async function finishSeatTurn(run: string): Promise<void> {
  if (!isTauri() || !sinks.has(run)) return;
  const generation = generations.get(run);
  if (generation === undefined) {
    pendingFinishes.add(run);
    return;
  }
  try {
    await finishNativeSeatTurn(run, generation);
  } catch {
    // The native reader already fenced or settled this exact generation.
  }
}

/** Move the native silence deadline after the supervisor observes live work. */
export async function extendSeatTurn(run: string, afterMs: number): Promise<void> {
  if (!isTauri() || !Number.isFinite(afterMs) || afterMs <= 0) return;
  const generation = generations.get(run);
  if (generation === undefined) {
    if (sinks.has(run)) pendingExtensions.set(run, afterMs);
    return;
  }
  try {
    await extendNativeSeatTurn(run, generation, afterMs);
  } catch {
    // The run settled while its observation was being recorded.
  }
}

registerSeatTurnDeadlineExtender(extendSeatTurn);

/** The harness's seam: a test drives the core's events without a core. */
export function deliverSeatTurnEventForTest(event: SeatTurnEvent): void {
  const sink = sinks.get(event.run);
  if (sink) sink(event);
}
