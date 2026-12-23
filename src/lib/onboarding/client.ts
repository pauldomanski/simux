/* Every onboarding command, both tracks, as typed wrappers over `invoke`.
 *
 * Frozen with Stage 0 (PLAN.md section 3): the command names, their arguments
 * and their result shapes are the contract between the two tracks and the
 * native side. A command whose body is not built yet answers `unavailable`,
 * and so does every command outside the app (the browser harness, a jsdom
 * test), so no screen can mistake a missing command for a success.
 *
 * The native side registers each command once in `src-tauri/src/app.rs`, with
 * its body in the owner's file: `onboard/mod.rs` (shared), `onboard/machines.rs`
 * (Track 1) and `onboard/accounts.rs` (Track 2).
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauri, wirePtyEvents } from '../pty';
import { failureText } from '../alert';
import type {
  AppLocation,
  HostKeyScan,
  KeyProbe,
  MacFacts,
  OnboardFailure,
  OnboardResult,
  ReachResult,
  RuntimeAnswer,
  RuntimeProgram,
  RuntimePty,
  SshConfigHost,
  SshKey,
} from './types';

/** Said by every command outside the app. */
export const OUTSIDE_THE_APP = 'Setup runs in the SIMUX app.';

function isFailure(value: unknown): value is OnboardFailure {
  if (!value || typeof value !== 'object') return false;
  const kind = (value as { kind?: unknown }).kind;
  return (kind === 'unavailable' || kind === 'refused' || kind === 'failed')
    && typeof (value as { detail?: unknown }).detail === 'string';
}

function isOk<T>(value: unknown): value is { kind: 'ok'; value: T } {
  return !!value && typeof value === 'object' && (value as { kind?: unknown }).kind === 'ok' && 'value' in value;
}

/**
 * One command, one result. A rejected `invoke` (a command this build has not
 * registered, a native panic) is `unavailable` with its own words; an answer of
 * any other shape is `failed`. Never throws.
 */
export async function callOnboard<T>(command: string, args?: Record<string, unknown>): Promise<OnboardResult<T>> {
  if (!isTauri()) return { kind: 'unavailable', detail: OUTSIDE_THE_APP };
  let answer: unknown;
  try {
    answer = await invoke<unknown>(command, args);
  } catch (err) {
    return { kind: 'unavailable', detail: failureText(err) };
  }
  if (isOk<T>(answer) || isFailure(answer)) return answer;
  return { kind: 'failed', detail: `${command} answered in a shape SIMUX does not read` };
}

/* ---------- shared (PLAN.md A9) ---------- */

/** Which edition the native side was built as. Setup compares it with the
 *  webview's own, and a mismatch is a build fault, never a first run. */
export function nativeEdition(): Promise<OnboardResult<'estate' | 'public'>> {
  return callOnboard('onboard_edition');
}

/**
 * Run one host runtime program on a machine and read its JSON answer.
 *
 * `host` is `local` for This Mac or a server's host field. Only the six
 * runtime programs run; the native side refuses anything else before any
 * process starts, and refuses a blank host in the public edition.
 */
export function runtimeExec(
  host: string,
  program: RuntimeProgram,
  args: string[] = [],
  stdin?: string,
): Promise<OnboardResult<RuntimeAnswer>> {
  return callOnboard('onboard_runtime_exec', { host, program, args, stdin: stdin ?? null });
}

/** Open one host runtime program in a visible terminal (a sign in, a line the
 *  person types a password into). The answer names the PTY to draw.
 *  The PTY speaks on the pane channels, which only a pane's spawn wires, and
 *  first run setup has no pane, so the bridge is wired first for every caller:
 *  its first bytes (a password prompt, a sign in link) reach the terminal. */
export async function runtimePty(host: string, program: RuntimeProgram, args: string[] = []): Promise<OnboardResult<RuntimePty>> {
  try {
    await wirePtyEvents();
  } catch (err) {
    return { kind: 'unavailable', detail: failureText(err) };
  }
  return callOnboard('onboard_runtime_pty', { host, program, args });
}

/* ---------- Track 1: machines (onboard/machines.rs) ---------- */

/** S0: where DMUX is running from. */
export function appLocation(): Promise<OnboardResult<AppLocation>> {
  return callOnboard('onboard_app_location');
}

/** S0: move DMUX into Applications and relaunch it from there. */
export function moveToApplications(): Promise<OnboardResult<{ path: string }>> {
  return callOnboard('onboard_move_to_applications');
}

/** S1 and S2: the macOS version, the architecture, the data folder and disk. */
export function macFacts(): Promise<OnboardResult<MacFacts>> {
  return callOnboard('onboard_mac_facts');
}

/** A System Settings pane setup may open: Software Update (S1), Privacy and
 *  Security, or Files and Folders (S13). Anything else is refused natively. */
export type SettingsPane = 'software-update' | 'privacy' | 'files-and-folders';

/** S1's OPEN SOFTWARE UPDATE, S13's OPEN PRIVACY SETTINGS. */
export function openSystemSettings(pane: SettingsPane): Promise<OnboardResult<boolean>> {
  return callOnboard('onboard_open_system_settings', { pane });
}

/** S5: the hosts `~/.ssh/config` names. */
export function sshConfigHosts(): Promise<OnboardResult<SshConfigHost[]>> {
  return callOnboard('onboard_ssh_config_hosts');
}

/** S5: does the address resolve, does the port answer, does SSH answer. */
export function serverReach(address: string, port: number): Promise<OnboardResult<ReachResult>> {
  return callOnboard('onboard_server_reach', { address, port });
}

/** S6: the server's host key now, against what `known_hosts` saved. */
export function hostKeyScan(address: string, port: number): Promise<OnboardResult<HostKeyScan>> {
  return callOnboard('onboard_host_key_scan', { address, port });
}

/**
 * S6: add the scanned key to `known_hosts`, only after the person's press.
 * `replace` is the "I rebuilt this server" path, which replaces only that
 * host's saved line and needs the fingerprint the person was shown.
 */
export function knownHostsAdd(
  address: string,
  port: number,
  fingerprint: string,
  replace = false,
): Promise<OnboardResult<{ added: boolean }>> {
  return callOnboard('onboard_known_hosts_add', { address, port, fingerprint, replace });
}

/** S7: the keys in `~/.ssh`. */
export function sshKeyList(): Promise<OnboardResult<SshKey[]>> {
  return callOnboard('onboard_ssh_key_list');
}

/** S7: create `~/.ssh/<name>` (default `dmux_ed25519`). */
export function sshKeyCreate(name = 'dmux_ed25519'): Promise<OnboardResult<SshKey>> {
  return callOnboard('onboard_ssh_key_create', { name });
}

/** S7: a fresh connection with only this key and no password allowed. */
export function sshKeyProbe(host: string, identity: string | null): Promise<OnboardResult<KeyProbe>> {
  return callOnboard('onboard_ssh_key_probe', { host, identity });
}

/* ---------- Track 2: seats, agents, inbox (onboard/accounts.rs) ----------
 *
 * Track 2's host side lives in the runtime programs `dmux-account`,
 * `dmux-usage`, `dmux-agent` and `dmux-inbox`, reached through `runtimeExec`
 * and `runtimePty` above, so its screens need no command of their own for
 * those. The one native door it has is below, for a seat reader the host
 * runtime cannot give (for example a usage read on macOS without a Keychain
 * prompt per read). */

/** A native read of one seat folder on a machine. Unavailable until Track 2
 *  needs it. */
export function seatNativeRead(host: string, seat: string): Promise<OnboardResult<unknown>> {
  return callOnboard('onboard_seat_native_read', { host, seat });
}

/** Every command name above, for the registration test. */
export const ONBOARD_COMMANDS = [
  'onboard_edition',
  'onboard_runtime_exec',
  'onboard_runtime_pty',
  'onboard_journal_read',
  'onboard_journal_write',
  'onboard_app_location',
  'onboard_move_to_applications',
  'onboard_mac_facts',
  'onboard_open_system_settings',
  'onboard_ssh_config_hosts',
  'onboard_server_reach',
  'onboard_host_key_scan',
  'onboard_known_hosts_add',
  'onboard_ssh_key_list',
  'onboard_ssh_key_create',
  'onboard_ssh_key_probe',
  'onboard_seat_native_read',
] as const;

/* ---------- a press build's sign in wait ----------
 *
 * Not an onboarding contract command (it is not in the list above): one native
 * answer the sign in reads once when it starts. A press build (cargo feature
 * `press`, which no shipped build enables) answers how long its sign in waits,
 * because a press drives a real sign in whose human step can take longer than
 * ten minutes. Every other build answers null, and so does anything outside
 * the app, a failure or an answer of any other shape: the sign in then keeps
 * SIGN_IN_TIMEOUT_MS. Never throws. */
export async function pressSignInWaitMs(): Promise<number | null> {
  if (!isTauri()) return null;
  try {
    const answer = await invoke<unknown>('press_sign_in_wait_ms');
    return typeof answer === 'number' && Number.isSafeInteger(answer) && answer > 0 ? answer : null;
  } catch {
    return null;
  }
}
