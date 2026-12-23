

import { useSyncExternalStore } from 'react';

export type ArriveLook = 'type' | 'words' | 'whole';
export type MarkLook = 'six' | 'quiet' | 'read' | 'small';
export type QuietLook = 'today' | 'held' | 'line';

export interface SilkLooks {
  arrive: ArriveLook;
  placed: boolean;
  mark: MarkLook;
  quiet: QuietLook;
  askInBox: boolean;
  files: boolean;
   
  latestUpdate: boolean;
}

/** Today's look, every switch's default. */
export const SILK_LOOKS_TODAY: SilkLooks = Object.freeze<SilkLooks>({
  arrive: 'type', placed: false, mark: 'six', quiet: 'today', askInBox: false, files: true, latestUpdate: false,
});

const ARRIVE: readonly ArriveLook[] = ['type', 'words', 'whole'];
const MARK: readonly MarkLook[] = ['six', 'quiet', 'read', 'small'];
const QUIET: readonly QuietLook[] = ['today', 'held', 'line'];

function pick<T extends string>(list: readonly T[], value: unknown, fallback: T): T {
  return typeof value === 'string' && (list as readonly string[]).includes(value) ? value as T : fallback;
}

/** Any options, each checked against its own list; anything else is today's. */
export function silkLooksOf(asked: unknown): SilkLooks {
  const o = asked !== null && typeof asked === 'object' ? asked as Record<string, unknown> : {};
  return {
    arrive: pick(ARRIVE, o.arrive, SILK_LOOKS_TODAY.arrive),
    placed: o.placed === true,
    mark: pick(MARK, o.mark, SILK_LOOKS_TODAY.mark),
    quiet: pick(QUIET, o.quiet, SILK_LOOKS_TODAY.quiet),
    askInBox: o.askInBox === true,
    files: typeof o.files === 'boolean' ? o.files : SILK_LOOKS_TODAY.files,
    latestUpdate: o.latestUpdate === true,
  };
}

let current: SilkLooks | null = null;
const listeners = new Set<() => void>();

/** The looks in force: the prototype's, read once at the first ask, else today's. */
export function silkLooks(): SilkLooks {
  if (current === null) current = silkLooksOf((globalThis as { __simuxLooks?: unknown }).__simuxLooks);
  return current;
}

/** Change the looks (the prototype and tests only); null puts today's back. Every reader redraws. */
export function setSilkLooks(next: Partial<SilkLooks> | null): void {
  current = next === null ? { ...SILK_LOOKS_TODAY } : silkLooksOf({ ...silkLooks(), ...next });
  listeners.forEach((fn) => fn());
}

export function subscribeSilkLooks(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** The looks in force, for a component: it redraws when they change. */
export function useSilkLooks(): SilkLooks {
  return useSyncExternalStore(subscribeSilkLooks, silkLooks, silkLooks);
}

