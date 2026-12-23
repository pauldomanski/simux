


import { useEffect, useSyncExternalStore } from 'react';

import { readRemoteText } from './doc';
import { holdsPressAnswersRoot, answersRoot, pressAnswersRootRead, pressAnswersRootNamed, onPressAnswersRootRead } from './replyGrammar';
import { isPublicEdition } from './edition';
import { hasNativeShell } from './reveal';
import { sweepCadence } from './viewVisibility';

export const HQ_GIST_PATH = '~/.dmux/state/simux-hq-gist/current.json';
/** WHERE THIS APP READS THE GIST. A press copy (an app that holds a lawful press answers root, lib/replyGrammar) holds
 *  only Press scratch (security, 25 Nov 2026), so it reads `<press tree>/hq-gist/current.json`, the press root minus its
 *  trailing `/answers`; it never reads the live estate path. Any other app reads {@link HQ_GIST_PATH}, as before. The
 *  press root is the one the app already has from the core (replyGrammar); no second env read. */
export function hqGistPath(): string {
  if (!holdsPressAnswersRoot()) return HQ_GIST_PATH;
  return `${answersRoot().replace(/\/answers$/, '')}/hq-gist/current.json`;
}
/** The workspace server. */
export const HQ_GIST_HOST = '';
/** The feed's own schema word. */
export const HQ_GIST_SCHEMA = 'simux_hq_gist@1';
/** 1 minute. */
export const HQ_GIST_POLL_MS = 60 * 1000;
/** A window brought to the front within this long of the last read does not read again: 10 seconds. */
export const HQ_GIST_FOCUS_GAP_MS = 10 * 1000;
/** Words whose file was last read longer ago than this are late: 15 minutes. */
export const HQ_GIST_LATE_MS = 15 * 60 * 1000;
/** The longest gist the writer may send, both sentences and the space between: 190 characters. */
export const HQ_GIST_MAX = 190;
/** How many earlier gists a project keeps. */
export const HQ_GIST_EARLIER = 8;
/** Reads in a row with no words before a window that never had any reads as missing: three, over two minutes. */
export const HQ_GIST_MISSES = 3;

/** One gist: what the project is dealing with now, what waits or comes next, and when the words were written. */
export interface HqGist {
  now: string;
  next: string | null;
  /** Epoch ms. */
  writtenAt: number;
}

/** One project's words in the feed. */
export interface HqGistProject {
  id: string;
  gist: HqGist;
  /** Epoch ms since the writer has read the project as at rest, or null. */
  restingSince: number | null;
  /** Its earlier gists, newest first, at most {@link HQ_GIST_EARLIER}. */
  earlier: readonly HqGist[];
}

/** The wall's words as the file gives them. */
export type HqGistWall =
  | { kind: 'fresh' | 'late'; readAt: number; projects: ReadonlyMap<string, HqGistProject> }
  | { kind: 'missing' };

/** The same, with the moment before the first answer: `reading` is never `missing`. */
export type HqGistRead = HqGistWall | { kind: 'reading' };

const MISSING: HqGistWall = Object.freeze({ kind: 'missing' }) as HqGistWall;

/** A UTC stamp as epoch ms, or null. */
function stamp(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

/** One gist checked as the writer checks it: a first sentence, an optional second, and the 190 characters together. */
function gistOf(value: unknown): HqGist | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { now, next, written_at: written } = value as { now?: unknown; next?: unknown; written_at?: unknown };
  if (typeof now !== 'string') return null;
  const first = now.trim();
  if (first === '') return null;
  if (next !== undefined && next !== null && typeof next !== 'string') return null;
  const second = typeof next === 'string' && next.trim() !== '' ? next.trim() : null;
  if (first.length + (second === null ? 0 : 1 + second.length) > HQ_GIST_MAX) return null;
  const writtenAt = stamp(written);
  if (writtenAt === null) return null;
  return { now: first, next: second, writtenAt };
}

/** One project's entry, or null when its current gist does not hold. */
function projectOf(id: string, value: unknown): HqGistProject | null {
  const gist = gistOf(value);
  if (gist === null) return null;
  const { resting_since: resting, earlier } = value as { resting_since?: unknown; earlier?: unknown };
  const before = (Array.isArray(earlier) ? earlier : [])
    .map(gistOf)
    .filter((g): g is HqGist => g !== null && g.writtenAt <= gist.writtenAt)
    .sort((a, b) => b.writtenAt - a.writtenAt)
    .slice(0, HQ_GIST_EARLIER);
  return { id, gist, restingSince: stamp(resting), earlier: before };
}

/**
 * THE READER'S RULE, pure: the wall's words from the text a read answered (null for no answer), at `now` in ms.
 * Missing for no text, bad JSON, JSON that is not the feed's object, the wrong schema or no read time; else fresh while
 * `read_at` is at most {@link HQ_GIST_LATE_MS} old, and late after. Every project is checked on its own.
 */
export function hqGistFrom(text: string | null, now: number): HqGistWall {
  const read = parsedOf(text);
  if (read === null) return MISSING;
  return { kind: now - read.readAt > HQ_GIST_LATE_MS ? 'late' : 'fresh', readAt: read.readAt, projects: read.projects };
}

interface Parsed { readAt: number; projects: ReadonlyMap<string, HqGistProject> }

/* The wall draws many times a minute and the text changes at most once a read: the last text's reading is kept, so the
 * same text is never parsed twice in a row. The rule stays pure: the same text always gives the same reading. */
let lastText: string | null = null;
let lastParsed: Parsed | null = null;

function parsedOf(text: string | null): Parsed | null {
  if (text === null) return null;
  if (text === lastText) return lastParsed;
  const out = parseFeed(text);
  lastText = text;
  lastParsed = out;
  return out;
}

function parseFeed(text: string): Parsed | null {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return null; }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const { schema, read_at: read, projects } = parsed as { schema?: unknown; read_at?: unknown; projects?: unknown };
  if (schema !== HQ_GIST_SCHEMA) return null;
  const readAt = stamp(read);
  if (readAt === null) return null;
  if (typeof projects !== 'object' || projects === null || Array.isArray(projects)) return null;
  const out = new Map<string, HqGistProject>();
  for (const [id, entry] of Object.entries(projects as Record<string, unknown>)) {
    if (id.trim() === '') continue;
    const project = projectOf(id, entry);
    if (project !== null) out.set(id, project);
  }
  return { readAt, projects: out };
}

/* ---- THE ONE READ, HELD -------------------------------------------------------------------------------------------- */

interface Held {
  /** The last text the rule took, kept through a read that fails. */
  text: string | null;
  /** Whether any read has answered yet. */
  answered: boolean;
  /** Reads in a row that gave no words, since the last good one. */
  misses: number;
}

let held: Held = { text: null, answered: false, misses: 0 };
const listeners = new Set<() => void>();
let epoch = 0;
let holders = 0;
let stopShared: (() => void) | null = null;
let stopRoot: (() => void) | null = null;
let lastReadAt = 0;

function set(next: Held): void {
  held = next;
  for (const l of [...listeners]) l();
}

/** One read. Never throws. A good text replaces the held one; a failed read or a refused text keeps it. */
export async function readHqGistOnce(now: number): Promise<void> {
  if (isPublicEdition()) return;
  /* Until a listing has said which tree this app reads, it cannot know whether it is a press copy, and the live path
   * must never be read by one: hold the read (the wall stays `reading`) until the next minute's turn. */
  if (!pressAnswersRootRead()) return;
  /* The core named a root this app's own test refuses: it may be a press copy filing under it, so read nothing (never the
   * live path) and show HQ's normal missing state. */
  if (pressAnswersRootNamed() && !holdsPressAnswersRoot()) {
    set({ text: null, answered: true, misses: HQ_GIST_MISSES });
    return;
  }
  const asked = epoch;
  let text: string | null = null;
  try {
    const answer = await readRemoteText(HQ_GIST_HOST, hqGistPath());
    if (answer.kind === 'text') text = answer.text;
  } catch { text = null; }
  if (asked !== epoch) return;
  const good = text !== null && hqGistFrom(text, now).kind !== 'missing';
  set({ text: good ? text : held.text, answered: true, misses: good ? 0 : held.misses + 1 });
}

function hold(): () => void {
  if (isPublicEdition() || !hasNativeShell()) return () => undefined;
  const mine = epoch;
  holders += 1;
  if (holders === 1) {
    stopShared = sweepCadence({
      every: HQ_GIST_POLL_MS, run: async (reason) => {
        const now = Date.now();
        if (reason === 'shown' && now - lastReadAt < HQ_GIST_FOCUS_GAP_MS) return;
        lastReadAt = now;
        await readHqGistOnce(now);
      },
    });
  }
  /* The first listing says which tree this app reads: read at once, not at the next tick. */
  if (holders === 1) stopRoot = onPressAnswersRootRead(() => { lastReadAt = Date.now(); void readHqGistOnce(lastReadAt); });
  let released = false;
  return () => {
    if (released || mine !== epoch) return;
    released = true;
    holders -= 1;
    if (holders > 0) return;
    stopShared?.();
    stopShared = null;
    stopRoot?.();
    stopRoot = null;
  };
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** The wall's words now, as the rule reads the held text at `now`: reading before the first answer and while fewer
 *  than {@link HQ_GIST_MISSES} reads in a row have given a window with no words none; missing in the public edition and
 *  in a window that can never read. Pure over the held state. */
export function hqGistRead(now: number): HqGistRead {
  if (isPublicEdition()) return MISSING;
  if (!held.answered) return hasNativeShell() ? { kind: 'reading' } : MISSING;
  if (held.text === null && held.misses < HQ_GIST_MISSES) return { kind: 'reading' };
  return hqGistFrom(held.text, now);
}

/** Keep the one cadence running while mounted (the HQ row, from the first frame). */
export function useHqGistHold(): void {
  useEffect(() => hold(), []);
}

/** The wall's words, kept current with every read (also an unchanged one). `now` is the wall's own clock, so its ages
 *  and its late line move on with it between reads. Holds the cadence while mounted. */
export function useHqGist(now: number): HqGistRead {
  useEffect(() => hold(), []);
  useSyncExternalStore(subscribe, () => held, () => held);
  return hqGistRead(now);
}

/** Tests and the paint harness: hand the feed a text as if a read had answered it; no text is a feed the reads have
 *  given up on, as after {@link HQ_GIST_MISSES} misses. */
export function setHqGistForTest(text: string | null): void {
  set({ text, answered: true, misses: text === null ? HQ_GIST_MISSES : 0 });
}

/** Tests only: stop the cadence and forget everything held. */
export function resetHqGistFeedForTest(): void {
  epoch += 1;
  stopShared?.();
  stopShared = null;
  stopRoot?.();
  stopRoot = null;
  holders = 0;
  lastReadAt = 0;
  held = { text: null, answered: false, misses: 0 };
  for (const l of [...listeners]) l();
}
