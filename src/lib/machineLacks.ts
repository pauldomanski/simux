


import { useSyncExternalStore } from 'react';
import { isPublicEdition } from './edition';

/** The one sentence a degraded surface says where the person would press
 *  (DESIGN.md sections 7 and 11). */
export const NOT_AVAILABLE = 'Not available on this machine';

/** The estate paths a public machine can be proven to lack. Each names the
 *  reader that asks for it. */
export type MachineFeature =
  /** The lane's three sidecars behind the dock's pills (`lane_intel`). */
  | 'laneFeed'
  /** The sub-agent and Codex worker trees behind the rail's rings
   *  (`subagents_index`). */
  | 'subagentFeed'
  /** The waiting markers behind the attention flash (`attention_index`). */
  | 'attentionFeed';

const lacking = new Map<string, Set<MachineFeature>>();
const asking = new Map<string, Promise<unknown>>();
const listeners = new Set<() => void>();
let version = 0;

const machine = (host: string): string => host.trim();

/** True only in the public edition, once this session proved the path missing
 *  on that machine. */
export function machineLacks(host: string, feature: MachineFeature): boolean {
  if (!isPublicEdition()) return false;
  return lacking.get(machine(host))?.has(feature) ?? false;
}

 
export function noteMachineLacks(host: string, feature: MachineFeature): void {
  if (!isPublicEdition() || machineLacks(host, feature)) return;
  const set = lacking.get(machine(host)) ?? new Set<MachineFeature>();
  set.add(feature);
  lacking.set(machine(host), set);
  version += 1;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** `machineLacks`, redrawn when a proof lands. */
export function useMachineLacks(host: string, feature: MachineFeature): boolean {
  useSyncExternalStore(subscribe, () => version, () => version);
  return machineLacks(host, feature);
}



export async function askOnce<T>(
  host: string,
  feature: MachineFeature,
  ask: () => Promise<T>,
  provesMissing: (answer: T) => boolean,
  remembered: () => T,
): Promise<T> {
  if (!isPublicEdition()) return ask();
  const key = `${machine(host)}\u0000${feature}`;
  const out = asking.get(key);
  if (out) await out.catch(() => undefined);
  if (machineLacks(host, feature)) return remembered();
  const run = ask().then((answer) => {
    if (provesMissing(answer)) noteMachineLacks(host, feature);
    return answer;
  });
  asking.set(key, run);
  try {
    return await run;
  } finally {
    if (asking.get(key) === run) asking.delete(key);
  }
}

/** Tests only: a new session. */
export function resetMachineLacksForTest(): void {
  lacking.clear();
  asking.clear();
  version += 1;
  listeners.forEach((listener) => listener());
}
