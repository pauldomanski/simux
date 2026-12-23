


import { invoke } from '@tauri-apps/api/core';
import { chatDeliveryTarget } from './chatDoors';
import { hasNativeShell } from './reveal';
import type { ChatMessage } from '../types/chat';

/** The most paths one call offers the core. The core bounds again on its own
 *  side; this is here so a thread with a hundred artifacts never builds a
 *  hundred element argument in the first place. */
export const PREFETCH_MAX = 8;

/**
 * HOW FAR BACK A WARM LOOKS, and why it is not the whole thread.
 *
 * A window that mounts on an old conversation would otherwise ask for every
 * file the thread ever named, which is this app deciding to spend his link on
 * documents he closed days ago. Three messages covers the case that matters:
 * the answer that just landed, and the one before it when he has already typed
 * his next message under it.
 */
const LOOK_BACK = 3;

/** ONE FILE'S NAME IN THE ASKED SET, host and path together.
 *
 * The separator is a NUL, SPELLED AS AN ESCAPE. It is the one byte that cannot
 * appear in either half, so no host and path can spell another pair's key; and
 * the escape rather than the literal because a control byte in a source file
 * takes it out of the text world, which `tests/askSource.test.ts` holds every
 * tracked file to. */
function warmKey(target: WarmTarget): string {
  return `${target.host}\u0000${target.path}`;
}

/** One file a delivery names, resolved. `host` follows the doc reader's own
 *  convention, where an empty string is the estate's default host; a delivery
 *  that resolves to this Mac never reaches here. */
export interface WarmTarget {
  host: string;
  path: string;
}

/** Every remote file the newest deliveries name, resolved and deduplicated, in
 *  the order they appeared. */
export function warmTargets(
  messages: readonly ChatMessage[],
  workspace: { host: string; cwd: string },
): WarmTarget[] {
  const out: WarmTarget[] = [];
  const seen = new Set<string>();
  for (const message of messages.slice(-LOOK_BACK)) {
    if (message.role !== 'assistant') continue;
    for (const source of sourcesIn(message)) {
      const target = chatDeliveryTarget(source, workspace);
      /* LOCAL IS THIS MAC and this Mac needs no warming: `loadDoc` reads a
       * local path straight off the disk. A null target is a delivery this
       * app could not place, and placing it by guessing is the one thing the
       * door rules forbid. */
      if (target === null || target.kind === 'local') continue;
      const warm: WarmTarget = { host: target.host, path: target.path };
      const key = warmKey(warm);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(warm);
      if (out.length >= PREFETCH_MAX) return out;
    }
  }
  return out;
}

/** The delivery records one message carries. The durable artifacts first,
 *  because those are what the chips and the inbox open, and the raw blocks
 *  behind them for a message whose artifacts have not been recorded yet. */
function sourcesIn(message: ChatMessage): { path: string; host?: string }[] {
  const out: { path: string; host?: string }[] = [];
  for (const artifact of message.artifacts ?? []) {
    if (artifact.source.kind !== 'file') continue;
    const path = artifact.source.path.trim();
    if (path) out.push({ path, ...(artifact.source.host ? { host: artifact.source.host } : {}) });
  }
  for (const block of message.content) {
    if (block.kind === 'wrote' && block.path.trim()) out.push({ path: block.path.trim() });
    if (block.kind === 'delivered' && block.path?.trim()) out.push({ path: block.path.trim() });
  }
  return out;
}

/* WHAT HAS ALREADY BEEN ASKED FOR, so a repaint is not a second fetch.
 *
 * Module state rather than component state on purpose: the same thread is drawn
 * by the attached split and the detached window, and a warm is a fact about the
 * cache on this machine rather than about either surface. Bounded, because a
 * long session should not grow a set forever. */
const asked = new Set<string>();
const ASKED_MAX = 500;

/** Forget what has been warmed. For tests, and for nothing else: the cache
 *  itself is what remembers, and it remembers across launches. */
export function forgetWarmed(): void {
  asked.clear();
}

/**
 * Warm the files the newest deliveries name. Never throws, never waits on the
 * core's work, and never asks twice for the same file in one session.
 *
 * Returns what it asked for, which is what a test reads and what nothing on the
 * surface does.
 */
export async function warmDelivered(
  messages: readonly ChatMessage[],
  workspace: { host: string; cwd: string },
): Promise<WarmTarget[]> {
  if (!hasNativeShell()) return [];
  const fresh = warmTargets(messages, workspace)
    .filter((target) => !asked.has(warmKey(target)));
  if (fresh.length === 0) return [];
  if (asked.size > ASKED_MAX) asked.clear();
  const byHost = new Map<string, string[]>();
  for (const target of fresh) {
    asked.add(warmKey(target));
    const held = byHost.get(target.host);
    if (held) held.push(target.path);
    else byHost.set(target.host, [target.path]);
  }
  await Promise.all([...byHost].map(async ([host, paths]) => {
    try {
      await invoke('warm_docs', { host, paths });
    } catch {
      /* A WARM NEVER SPEAKS. The core refuses a warm the same way it refuses a
       * read, and the read he actually asks for will carry that refusal to his
       * plaque with the machine and the path named on it. Saying it here would
       * be this app reporting a failure about a file nobody has opened. */
    }
  }));
  return fresh;
}
