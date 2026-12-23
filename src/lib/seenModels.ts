

import { readClaudeModel } from './modelName';

interface Seen { version: string; at: number }

/** `host` then a NUL then the family word. */
const seen = new Map<string, Seen>();

const key = (family: string, host: string): string => `${host}\u0000${family}`;

/** Record what a lane's status line names as its model. A cut word, a bare alias or anything that does not read whole
 *  records nothing, so a narrow pane can never teach this a shorter version. */
export function noteModelSeen(word: string | null | undefined, host = '', at: number = Date.now()): void {
  const read = readClaudeModel(word);
  if (read === null || read.version === null) return;
  const k = key(read.family, host);
  const was = seen.get(k);
  if (was !== undefined && was.at > at) return;
  seen.set(k, { version: read.version, at });
}

/** The newest whole version a live lane on this machine printed for the family, or null when none has. */
export function seenModelVersion(family: string | null | undefined, host = ''): string | null {
  if (!family) return null;
  return seen.get(key(family.toLowerCase(), host))?.version ?? null;
}

/** Every family and version a live lane on this machine has printed, newest reading per family. */
export function seenModelsOn(host = ''): { family: string; version: string }[] {
  const prefix = `${host}\u0000`;
  const out: { family: string; version: string }[] = [];
  for (const [k, v] of seen) {
    if (k.startsWith(prefix)) out.push({ family: k.slice(prefix.length), version: v.version });
  }
  return out;
}

/** Forget every reading, for a test. */
export function resetSeenModelsForTest(): void {
  seen.clear();
}
