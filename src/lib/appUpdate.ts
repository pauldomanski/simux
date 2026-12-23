


import { useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isPublicEdition } from './edition';
import { zoneLabel, zoneOffsetMinutes } from './macClock';

/** How often SIMUX asks for a newer version, after the check at launch. */
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/** Whether the native side runs the updater in this build (crates/dmux-pty/src/appupdate.rs `UpdaterSwitch`). */
export type UpdaterSwitch = 'estate' | 'off' | 'noKey' | 'on';

/** One native command's answer (src-tauri/src/appupdate.rs `UpdateAnswer`). */
export type UpdateAnswer =
  | { kind: 'off'; switch: UpdaterSwitch }
  | { kind: 'current'; current: string }
  | { kind: 'found'; version: string }
  | { kind: 'ready'; version: string }
  | { kind: 'failed'; detail: string };

/** Where the updater stands. */
export type UpdatePhase =
  | 'estate'  
  | 'off' // no release feed in this build
  | 'noKey' // a feed but no key to check it against: refused
  | 'waiting' // switched on, the first check not yet answered
  | 'checking'
  | 'current' // the last check found nothing newer
  | 'downloading'
  | 'ready' // downloaded and checked, waiting for the press
  | 'restarting' // the press is being answered
  | 'failed'; // the last check or download failed; only Settings says so

export interface AppUpdateState {
  phase: UpdatePhase;
  /** This build's own version, once the native side said it. */
  current: string | null;
  /** The newer version found, downloading or ready. */
  version: string | null;
  /** When the last check was answered, and what it found. */
  lastCheckAt: number | null;
  lastResult: 'current' | 'found' | 'failed' | null;
  /** The last failure's words, and which step it was. */
  failure: string | null;
  failedStep: 'check' | 'download' | 'restart' | null;
}

export type UpdateEvent =
  | { type: 'switch'; switch: UpdaterSwitch; current: string | null }
  | { type: 'checkBegan' }
  | { type: 'checked'; answer: UpdateAnswer; at: number }
  | { type: 'downloaded'; answer: UpdateAnswer; at: number }
  | { type: 'restartBegan' }
  | { type: 'restartAnswered'; answer: UpdateAnswer };

export const FIRST_STATE: AppUpdateState = {
  phase: 'estate', current: null, version: null, lastCheckAt: null, lastResult: null, failure: null, failedStep: null,
};

const OFF_PHASE: Record<UpdaterSwitch, UpdatePhase> = { estate: 'estate', off: 'off', noKey: 'noKey', on: 'waiting' };

/** The phases a new check may start from: never while one runs, a download runs, or a version waits for the press. */
export function mayCheck(state: AppUpdateState): boolean {
  return state.phase === 'waiting' || state.phase === 'current' || state.phase === 'failed';
}

/** The state machine. Nothing in it restarts SIMUX: only `restartBegan`, which only the press sends, leads there. */
export function step(state: AppUpdateState, event: UpdateEvent): AppUpdateState {
  switch (event.type) {
    case 'switch':
      return { ...FIRST_STATE, phase: OFF_PHASE[event.switch], current: event.current };
    case 'checkBegan':
      return mayCheck(state) ? { ...state, phase: 'checking' } : state;
    case 'checked': {
      if (state.phase !== 'checking') return state;
      const a = event.answer;
      const at = event.at;
      if (a.kind === 'off') return { ...state, phase: OFF_PHASE[a.switch] };
      if (a.kind === 'current') {
        return { ...state, phase: 'current', current: a.current, version: null, lastCheckAt: at, lastResult: 'current', failure: null, failedStep: null };
      }
      if (a.kind === 'found') {
        return { ...state, phase: 'downloading', version: a.version, lastCheckAt: at, lastResult: 'found', failure: null, failedStep: null };
      }
      if (a.kind === 'ready') {
        return { ...state, phase: 'ready', version: a.version, lastCheckAt: at, lastResult: 'found', failure: null, failedStep: null };
      }
      return { ...state, phase: 'failed', lastCheckAt: at, lastResult: 'failed', failure: a.detail, failedStep: 'check' };
    }
    case 'downloaded': {
      if (state.phase !== 'downloading') return state;
      const a = event.answer;
      if (a.kind === 'off') return { ...state, phase: OFF_PHASE[a.switch] };
      if (a.kind === 'ready') return { ...state, phase: 'ready', version: a.version, failure: null, failedStep: null };
      if (a.kind === 'failed') return { ...state, phase: 'failed', failure: a.detail, failedStep: 'download' };
      // A download answers ready or failed; anything else is a download that did not finish.
      return { ...state, phase: 'failed', failure: 'the download gave no version', failedStep: 'download' };
    }
    case 'restartBegan':
      return state.phase === 'ready' ? { ...state, phase: 'restarting', failure: null, failedStep: null } : state;
    case 'restartAnswered': {
      if (state.phase !== 'restarting') return state;
      const a = event.answer;
      if (a.kind === 'failed') return { ...state, phase: 'ready', failure: a.detail, failedStep: 'restart' };
      if (a.kind === 'off') return { ...state, phase: OFF_PHASE[a.switch] };
      // Answered: the quit that saves everything has begun, and the new SIMUX opens when it ends.
      return state;
    }
  }
}

/* ------------------------------------------------------------------------------------------------------------ words */

/** The top bar's one line, or null when the bar draws nothing: only a version ready for the press, and the press
 *  itself, are ever drawn there. */
export function lineWords(state: AppUpdateState): { words: string; press: string | null } | null {
  if (state.phase === 'ready' && state.version !== null) {
    if (state.failedStep === 'restart') {
      return { words: `SIMUX ${state.version} could not be installed.`, press: 'Try again' };
    }
    return { words: `SIMUX ${state.version} is ready.`, press: 'Restart to update' };
  }
  if (state.phase === 'restarting' && state.version !== null) {
    return { words: `Saving your work, then restarting into SIMUX ${state.version}.`, press: null };
  }
  return null;
}

/** "SIMUX 0.2.0", or "SIMUX" alone when the version was never said. */
function named(version: string | null): string {
  return version === null || version === '' ? 'SIMUX' : `SIMUX ${version}`;
}

/** "at 15:45 (SAST)", or the day as well when it was not today, in the Mac's own zone. */
function whenWords(at: number, now: number, zone: string): string {
  return wallTimeWords(at, now, zone);
}



export function settingsWords(state: AppUpdateState, now: number, zone: string): { line: string; reason: string | null } | null {
  const last = state.lastCheckAt === null ? null : `Last checked ${whenWords(state.lastCheckAt, now, zone)}`;
  switch (state.phase) {
    case 'estate':
      return null;
    case 'off':
      return { line: 'Updates are not switched on yet.', reason: null };
    case 'noKey':
      return { line: 'Updates are switched off: this build has no key to check a new version with.', reason: null };
    case 'waiting':
      return { line: 'SIMUX checks for a new version when it opens and every 6 hours.', reason: null };
    case 'checking':
      return { line: last === null ? 'Checking for a new version now.' : `${last}. Checking again now.`, reason: null };
    case 'current':
      return { line: `${last ?? 'Last checked'}: ${named(state.current)} is the newest version.`, reason: null };
    case 'downloading':
      return { line: `${last ?? 'Last checked'}: ${named(state.version)} is downloading in the background.`, reason: null };
    case 'ready':
      return state.failedStep === 'restart'
        ? { line: `${named(state.version)} is downloaded but could not be installed.`, reason: state.failure }
        : { line: `${named(state.version)} is ready. It installs when you press Restart to update, or by itself after 20 minutes away.`, reason: null };
    case 'restarting':
      return { line: `Restarting into ${named(state.version)}.`, reason: null };
    case 'failed':
      return state.failedStep === 'download'
        ? {
          line: `${last ?? 'Last checked'}: ${named(state.version)} was found, but the download did not finish. SIMUX tries again within 6 hours.`,
          reason: state.failure,
        }
        : {
          line: `${last ?? 'Last checked'}: the check did not finish. SIMUX tries again within 6 hours.`,
          reason: state.failure,
        };
  }
}

/* ------------------------------------------------------------------------------------------------------------ store */

let state: AppUpdateState = FIRST_STATE;
const listeners = new Set<() => void>();

function dispatch(event: UpdateEvent): void {
  const next = step(state, event);
  if (next === state) return;
  state = next;
  for (const fn of listeners) fn();
}

export function appUpdateSnapshot(): AppUpdateState {
  return state;
}

export function subscribeAppUpdate(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The updater's state, for a component. */
export function useAppUpdate(): AppUpdateState {
  return useSyncExternalStore(subscribeAppUpdate, appUpdateSnapshot, appUpdateSnapshot);
}

/** Tests only: back to the first state, with no listeners. */
export function resetAppUpdateForTest(): void {
  state = FIRST_STATE;
  listeners.clear();
  road = null;
}

/* ----------------------------------------------------------------------------------------------------------- driver */

/** The native commands the driver calls; a test hands in its own. */
export type UpdateRoad = <T>(command: string) => Promise<T>;

let road: UpdateRoad | null = null;

/** Words for a call that threw rather than answered. */
function thrownWords(err: unknown): string {
  if (err instanceof Error) return err.message;
  return typeof err === 'string' ? err : 'the app did not answer';
}

const SWITCHES: readonly UpdaterSwitch[] = ['estate', 'off', 'noKey', 'on'];

function isSwitch(value: unknown): value is UpdaterSwitch {
  return SWITCHES.includes(value as UpdaterSwitch);
}

const text = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

/** An answer read whole or not at all: anything the native side did not shape as an answer is a failed step, so a
 *  phase is never left undefined. */
export function readAnswer(raw: unknown): UpdateAnswer {
  const a = (raw ?? {}) as Record<string, unknown>;
  if (a.kind === 'off' && isSwitch(a.switch)) return { kind: 'off', switch: a.switch };
  if (a.kind === 'current' && text(a.current)) return { kind: 'current', current: a.current };
  if (a.kind === 'found' && text(a.version)) return { kind: 'found', version: a.version };
  if (a.kind === 'ready' && text(a.version)) return { kind: 'ready', version: a.version };
  if (a.kind === 'failed' && text(a.detail)) return { kind: 'failed', detail: a.detail };
  return { kind: 'failed', detail: 'the app gave an answer SIMUX does not know' };
}

/** The switch answer read whole: an unknown or missing switch is a build without the updater, so it is off. */
export function readSwitch(raw: unknown): { switch: UpdaterSwitch; current: string | null } {
  const a = (raw ?? {}) as Record<string, unknown>;
  return { switch: isSwitch(a.switch) ? a.switch : 'off', current: text(a.current) ? a.current : null };
}

async function call(command: string): Promise<UpdateAnswer> {
  if (road === null) return { kind: 'off', switch: 'estate' };
  try {
    return readAnswer(await road<unknown>(command));
  } catch (err) {
    return { kind: 'failed', detail: thrownWords(err) };
  }
}

/** One round: a check, and the download straight after a find. A round never starts while one runs, while a download
 *  runs, or while a version waits for the press. */
export async function updateRound(now: () => number = Date.now): Promise<void> {
  if (!mayCheck(state)) return;
  dispatch({ type: 'checkBegan' });
  const checked = await call('app_update_check');
  dispatch({ type: 'checked', answer: checked, at: now() });
  if (state.phase !== 'downloading') return;
  const downloaded = await call('app_update_download');
  dispatch({ type: 'downloaded', answer: downloaded, at: now() });
}

/** The press on Restart to update, and only the press: installs the downloaded version and restarts SIMUX through the
 *  quit that saves everything first. */
export async function restartToUpdate(): Promise<void> {
  if (state.phase !== 'ready') return;
  dispatch({ type: 'restartBegan' });
  dispatch({ type: 'restartAnswered', answer: await call('app_update_restart') });
}

export interface ArmOptions {
  /** The native road; the app's own invoke by default. */
  invoke?: UpdateRoad;
  now?: () => number;
  /** The rhythm: calls `run` every `ms` until the returned stop. */
  every?: (run: () => void, ms: number) => () => void;
  /** The edition check, handed in by a test; the build's own by default. */
  isPublic?: () => boolean;
}

const everyByInterval = (run: () => void, ms: number): (() => void) => {
  const id = setInterval(run, ms);
  return () => clearInterval(id);
};



export async function armAppUpdater(options: ArmOptions = {}): Promise<() => void> {
  const isPublic = options.isPublic ?? isPublicEdition;
  if (!isPublic()) return () => undefined;
  road = options.invoke ?? ((command) => invoke(command));
  const now = options.now ?? Date.now;
  let said: { switch: UpdaterSwitch; current: string | null };
  try {
    said = readSwitch(await road<unknown>('app_update_switch'));
  } catch {
    // A build without the command is a build without the updater: say it is off, never a blank.
    said = { switch: 'off', current: null };
  }
  dispatch({ type: 'switch', switch: said.switch, current: said.current });
  if (said.switch !== 'on') return () => undefined;
  void updateRound(now);
  return (options.every ?? everyByInterval)(() => void updateRound(now), CHECK_EVERY_MS);
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const DAY_MS = 86_400_000;

/** `at` on the wall clock of `zone`: "at 22:25 (SAST)", "tomorrow at 06:10 (SAST)", or "on Tue 27 Oct at 06:10 (SAST)"
 *  for any other day, the day judged against `now` in that same zone. The prototype's next update card (lib/nextUpdate)
 *  holds the same words; the shipped line does not carry that card, so the updater keeps its own copy (full join,
 *  27 Oct 2026). */
export function wallTimeWords(at: number, now: number, zone: string): string {
  const offset = zoneOffsetMinutes(zone, at) ?? 0;
  const wall = new Date(at + offset * 60_000);
  const nowOffset = zoneOffsetMinutes(zone, now) ?? 0;
  const nowWall = new Date(now + nowOffset * 60_000);
  const two = (n: number): string => String(n).padStart(2, '0');
  const time = `${two(wall.getUTCHours())}:${two(wall.getUTCMinutes())} (${zoneLabel(zone, at)})`;
  const dayOf = (d: Date): number => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const days = Math.round((dayOf(wall) - dayOf(nowWall)) / DAY_MS);
  if (days === 0) return `at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  return `on ${WEEKDAYS[wall.getUTCDay()]} ${wall.getUTCDate()} ${MONTHS[wall.getUTCMonth()]} at ${time}`;
}
