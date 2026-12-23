


import { useEffect, useSyncExternalStore } from 'react';

import { readRemoteText } from './doc';
import { isPublicEdition } from './edition';
import { hasNativeShell } from './reveal';
import { sweepCadence } from './viewVisibility';

export const PLATE_LINE_PATH = '~/.dmux/state/simux-plate-line/current.json';
/** The workspace server. */
export const PLATE_LINE_HOST = '';
/** 1 minute. */
export const PLATE_LINE_POLL_MS = 60 * 1000;
/** A window brought to the front within this long of the last read does not read again: 10 seconds. */
export const PLATE_LINE_FOCUS_GAP_MS = 10 * 1000;
/** Her line when there is no good read, without the inverted commas. */
export const PLATE_LINE_FALLBACK = 'Here when you need me.';
/** The longest line the contract allows, in characters. */
export const PLATE_LINE_MAX = 120;

/** The words in curly inverted commas, as her plate draws them. */
export function inCommas(line: string): string {
  return `“${line}”`;
}

/**
 * The reader's rule: the line to show from the text a read answered (or null for no read), at `now` in ms. Always a
 * string; the fallback for every case the contract names. A `holds_until` that is missing or is not a date is not a
 * line that can be shown as current, so it takes the fallback too.
 */
export function plateLineFrom(text: string | null, now: number): string {
  if (text === null) return PLATE_LINE_FALLBACK;
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return PLATE_LINE_FALLBACK; }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return PLATE_LINE_FALLBACK;
  const { line, holds_until: holds } = parsed as { line?: unknown; holds_until?: unknown };
  if (typeof line !== 'string' || line.trim() === '' || line.length > PLATE_LINE_MAX) return PLATE_LINE_FALLBACK;
  if (typeof holds !== 'string') return PLATE_LINE_FALLBACK;
  const until = Date.parse(holds);
  if (!Number.isFinite(until) || now > until) return PLATE_LINE_FALLBACK;
  return line;
}

interface Held { text: string | null; at: number }

let held: Held = { text: null, at: 0 };
const listeners = new Set<() => void>();
let epoch = 0;
let holders = 0;
let stopShared: (() => void) | null = null;
let lastReadAt = 0;

function set(next: Held): void {
  held = next;
  for (const l of [...listeners]) l();
}

/** One read. Never throws; a read that fails leaves nothing held (the reader's rule shows the fallback). */
export async function readPlateLineOnce(now: number): Promise<void> {
  if (isPublicEdition()) return;
  const asked = epoch;
  let text: string | null = null;
  try {
    const answer = await readRemoteText(PLATE_LINE_HOST, PLATE_LINE_PATH);
    if (answer.kind === 'text') text = answer.text;
  } catch { text = null; }
  if (asked !== epoch) return;
  set({ text, at: now });
}

function hold(): () => void {
  if (isPublicEdition() || !hasNativeShell()) return () => undefined;
  const mine = epoch;
  holders += 1;
  if (holders === 1) {
    stopShared = sweepCadence({
      every: PLATE_LINE_POLL_MS, run: async (reason) => {
        const now = Date.now();
        if (reason === 'shown' && now - lastReadAt < PLATE_LINE_FOCUS_GAP_MS) return;
        lastReadAt = now;
        await readPlateLineOnce(now);
      },
    });
  }
  let released = false;
  return () => {
    if (released || mine !== epoch) return;
    released = true;
    holders -= 1;
    if (holders > 0) return;
    stopShared?.();
    stopShared = null;
  };
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** Her line now, in curly inverted commas. Mounted by her plate: the first plate starts the one cadence, the last stops
 *  it. The expiry is checked at every render, and every read (also an unchanged one) renders. */
export function useAssistantLine(): string {
  useEffect(() => hold(), []);
  const at = useSyncExternalStore(subscribe, () => held);
  return inCommas(plateLineFrom(at.text, Date.now()));
}

/** Tests and the paint harness: hand the feed a text as if a read had answered it. */
export function setPlateLineForTest(text: string | null, now: number = Date.now()): void {
  set({ text, at: now });
}

/** Tests only: stop the cadence and forget everything held. */
export function resetPlateLineFeedForTest(): void {
  epoch += 1;
  stopShared?.();
  stopShared = null;
  holders = 0;
  lastReadAt = 0;
  held = { text: null, at: 0 };
}
