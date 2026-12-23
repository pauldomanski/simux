/* The supervisor's narrow door to the native turn deadline. The seat bridge
 * registers its generation-aware extender when it is present. A harness that
 * replaces the bridge has no native process and leaves this door empty.
 */

import type { ProviderRunRef } from '../types/providers';

type SeatTurnDeadlineExtender = (run: string, afterMs: number) => Promise<void>;

let extender: SeatTurnDeadlineExtender | null = null;
const nativeRuns = new Map<string, string>();

function providerKey(ref: ProviderRunRef): string {
  return JSON.stringify(ref);
}

export function registerSeatTurnDeadlineExtender(next: SeatTurnDeadlineExtender): void {
  extender = next;
}

export async function extendSupervisedSeatTurn(run: string, afterMs: number): Promise<void> {
  if (extender) await extender(run, afterMs);
}

export function registerNativeSeatRun(
  ref: ProviderRunRef,
  run: string,
): void {
  nativeRuns.set(providerKey(ref), run);
}

export function takeNativeSeatRun(ref: ProviderRunRef): string | undefined {
  const key = providerKey(ref);
  const run = nativeRuns.get(key);
  nativeRuns.delete(key);
  return run;
}
