


import type { Runtime } from '../types/estate';
import type { LaneBirth } from './lanes';
import {
  fetchPaneProcesses, paneProfile, runtimeProcess, type PaneReceipt, type ProcessFetch,
} from './runtimeExit';

/** A birth older than this is not a boot in progress, whatever the pane says. */
export const BOOT_SETTLE_WINDOW_MS = 3 * 60_000;

/** The longest a created lane's first attach waits for its agent. Measured
 *  boots on this estate reach the agent in 20 to 40 seconds; the deadline is
 *  above the slowest and well under the point a person gives up. */
export const BOOT_SETTLE_DEADLINE_MS = 90_000;

/** How often the pane is asked again while it is not yet live. */
export const BOOT_SETTLE_TICK_MS = 2_000;

/** Whether this attach should wait for the agent: a lane DMUX made within
 *  the window, for a runtime that has an agent to wait for. */
export function bootSettleWanted(
  birth: LaneBirth | undefined,
  runtime: Runtime,
  now: number,
): boolean {
  if (!birth) return false;
  if (runtime === 'Shell') return false;
  const age = now - birth.at;
  return age >= 0 && age < BOOT_SETTLE_WINDOW_MS;
}

/** Whether the pane's own reading shows the runtime running: its process on
 *  the pane's terminal, or its status row on the pane's screen. */
export function runtimeLive(receipt: PaneReceipt, runtime: Runtime): boolean {
  if (runtime === 'Shell') return true;
  const profile = paneProfile(receipt.screen ?? []);
  if (profile?.runtime === runtime) return true;
  const matches = runtimeProcess(runtime)
    ?? ((name: string) => name === 'claude' || name.startsWith('claude-'));
  return receipt.commands.some((name) => matches(name));
}

/** How the wait ended, with what it cost, for the boot journal. */
export interface SettleEnd {
  kind: 'live' | 'deadline' | 'absent' | 'stale';
  waitedMs: number;
  reads: number;
}

export interface SettleOptions {
  host: string;
  lane: string;
  runtime: Runtime;
  /** Whether the spawn that asked is still the one the pane wants. */
  still?: () => boolean;
  /** Each step, for the boot journal. */
  onWord?: (word: string) => void;
  /* Injectable for the tests; production passes none of these. */
  probe?: (host: string, lane: string) => Promise<ProcessFetch>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  deadlineMs?: number;
  tickMs?: number;
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Wait until the lane's runtime is live, or until the wait has no point.
 * Never throws: a probe that throws reads as absent, which attaches at once.
 */
export async function awaitBootSettle(o: SettleOptions): Promise<SettleEnd> {
  const probe = o.probe ?? fetchPaneProcesses;
  const sleep = o.sleep ?? wait;
  const now = o.now ?? Date.now;
  const deadline = o.deadlineMs ?? BOOT_SETTLE_DEADLINE_MS;
  const tick = o.tickMs ?? BOOT_SETTLE_TICK_MS;
  const started = now();
  let reads = 0;
  const end = (kind: SettleEnd['kind']): SettleEnd => ({ kind, waitedMs: now() - started, reads });
  for (;;) {
    if (o.still && !o.still()) return end('stale');
    let fetch: ProcessFetch;
    try {
      fetch = await probe(o.host, o.lane);
    } catch {
      fetch = { kind: 'absent', detail: 'the pane read threw' };
    }
    reads += 1;
    if (o.still && !o.still()) return end('stale');
    if (fetch.kind === 'absent') return end('absent');
    if (runtimeLive(fetch.receipt, o.runtime)) return end('live');
    const waited = now() - started;
    if (waited >= deadline) return end('deadline');
    o.onWord?.(`${o.lane} waiting for ${o.runtime} to boot · ${Math.round(waited / 1000)}s`);
    await sleep(Math.min(tick, deadline - waited));
  }
}
