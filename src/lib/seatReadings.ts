


import type { SeatUsage } from './seats';

/** A meter answer that carried seats. */
export type GoodSeatUsage = Extract<SeatUsage, { kind: 'seats' }>;

/** The newest good answer for one host and family, and when it landed (ms, this app's clock). */
export interface HeldSeatReading {
  usage: GoodSeatUsage;
  at: number;
}

type Listener = (host: string, family: string) => void;

const held = new Map<string, HeldSeatReading>();
const listeners = new Set<Listener>();

/** The key one host and family share: a blank host is the estate, as in every seat command. */
const keyOf = (host: string, family: string): string => JSON.stringify([host.trim(), family.trim().toLowerCase()]);

/** Note one answer. Only an answer that carries seats is kept, and an older one never replaces a newer one. */
export function noteSeatReading(host: string, family: string, usage: SeatUsage | null | undefined, at = Date.now()): void {
  if (!usage || usage.kind !== 'seats') return;
  const key = keyOf(host, family);
  const was = held.get(key);
  if (was !== undefined && was.at > at) return;
  held.set(key, { usage, at });
  for (const listener of [...listeners]) {
    try { listener(host, family); } catch { /* one surface's fault never stops the next one hearing */ }
  }
}

/** The newest good answer for this host and family, or null when none has landed in this window's life. */
export function heldSeatReading(host: string, family: string): HeldSeatReading | null {
  return held.get(keyOf(host, family)) ?? null;
}

/** Hear every good answer as it lands. Returns the way to stop hearing. */
export function onSeatReading(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Tests only: forget every held answer. */
export function clearSeatReadingsForTest(): void {
  held.clear();
}
