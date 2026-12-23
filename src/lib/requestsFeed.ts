


import { isTauri } from '@tauri-apps/api/core';
import { useEffect, useSyncExternalStore } from 'react';
import {
  REQUESTS_HARNESS_KEY,
  REQUESTS_LABELS_HARNESS_KEY,
  REQUESTS_TOPICS_HARNESS_KEY,
  type RequestsView,
  type RequestsWire,
  type RequestsWireRow,
  type RequestsWireSkip,
} from './requestsTypes';
import { sweepCadence } from './viewVisibility';

/** The words a skipped line carries. */
export const NOT_AN_OBJECT = 'not a JSON object';
export const PARTIAL_LAST_LINE = 'partial last line';

/**
 * How often a browser page looks at its fixture. ONE SECOND, the inbox
 * harness's own tick, because nothing crosses a link and a walk that writes a
 * fixture is waiting on the paint. The app reads no list, so it has no tick.
 */
export const REQUESTS_HARNESS_TICK_MS = 1_000;

/** The one answer that carries rows. */
export type RequestsRead = Extract<RequestsWire, { kind: 'read' }>;

/** Why a read failed, in words a tip can carry. */
const NO_LINK = 'SIMUX has no link to the workspace server yet.';

/* ---------- the parse, the core's rules in the webview ---------- */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * The list's text read for the browser fixture.
 *
 * The rules: split on `\n`, a trailing
 * `\r` tolerated, a blank line neither a row nor a skip, a line that is not a
 * JSON object skipped by number, and an unterminated final line that does not
 * parse skipped as a partial last line. One bad line never voids the read.
 */
export function readAsksText(text: string): RequestsRead {
  const endsClean = text === '' || text.endsWith('\n');
  const pieces = text.split('\n');
  const rows: RequestsWireRow[] = [];
  const skipped: RequestsWireSkip[] = [];
  pieces.forEach((piece, index) => {
    const line = index + 1;
    const body = piece.trim();
    if (body === '') return;
    let value: unknown;
    try {
      value = JSON.parse(body);
    } catch {
      skipped.push({ line, why: line === pieces.length && !endsClean ? PARTIAL_LAST_LINE : NOT_AN_OBJECT });
      return;
    }
    if (isPlainObject(value)) rows.push({ line, row: value });
    else skipped.push({ line, why: NOT_AN_OBJECT });
  });
  return { kind: 'read', rows, skipped, bytes: utf8Length(text) };
}

/** The lane topic lists, checked: lane name to its words, anything else dropped. */
export function decodeTopics(value: unknown): Record<string, string[]> {
  const topics: Record<string, string[]> = {};
  if (!isPlainObject(value)) return topics;
  for (const [lane, list] of Object.entries(value)) {
    if (!Array.isArray(list)) continue;
    const words = list.filter((w): w is string => typeof w === 'string' && w.trim() !== '').map((w) => w.trim());
    if (words.length > 0) topics[lane] = words;
  }
  return topics;
}

/** topics.json's text, the lane lists inside its `lanes` field, or none. */
export function readTopicsText(raw: string | null): Record<string, string[]> {
  if (raw === null) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return decodeTopics(isPlainObject(parsed) ? parsed.lanes : null);
  } catch {
    return {};
  }
}

/** labels.ndjson's text, read by the same rules as the list's. */
export function readLabelsText(raw: string | null): RequestsWireRow[] {
  return raw === null ? [] : [...readAsksText(raw).rows];
}


/* ---------- the read ---------- */

/** The fixture's text, or null where there is none or no storage to read. */
export function requestsFixture(): string | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage.getItem(REQUESTS_HARNESS_KEY);
  } catch {
    return null;
  }
}

/**
 * A browser page's answer. With no fixture the honest answer is that there is
 * no link, never an empty list: an empty read would say the estate was asked
 * and holds nothing, which no browser page can know.
 */
export function harnessRequests(
  raw: string | null,
  labelsRaw: string | null = null,
  topicsRaw: string | null = null,
): RequestsWire {
  if (raw === null) return { kind: 'transportMissing' };
  const read = readAsksText(raw);
  const labels = readLabelsText(labelsRaw);
  const topics = readTopicsText(topicsRaw);
  return {
    ...read,
    ...(labels.length > 0 ? { labels } : {}),
    ...(Object.keys(topics).length > 0 ? { topics } : {}),
  };
}

function harnessItem(key: string): string | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Read the list once. SIMUX keeps no shared request list, so the app reads none and answers that there is none; a
 * browser page reads its fixture. Never throws.
 */
export async function fetchRequests(): Promise<RequestsWire> {
  if (isTauri()) return { kind: 'absent' };
  return harnessRequests(
    requestsFixture(),
    harnessItem(REQUESTS_LABELS_HARNESS_KEY),
    harnessItem(REQUESTS_TOPICS_HARNESS_KEY),
  );
}

/* ---------- what the feed holds ---------- */

/**
 * The feed as the hook holds it: the latest answer, and the last good read kept
 * through any later failure.
 */
export interface RequestsFeed {
  /** The latest answer, or null before the first read settles. */
  latest: RequestsWire | null;
  /** When the latest answer arrived, in ms, or null. */
  receivedAt: number | null;
  /** The last answer that carried rows. A failed read keeps it; an `absent`
   *  answer clears it, because a file that is gone is an answer, not a fault. */
  lastRead: RequestsRead | null;
  /** When {@link lastRead} arrived, in ms, or null. */
  lastReadAt: number | null;
}

/** The feed before anything was read. */
export const EMPTY_REQUESTS_FEED: RequestsFeed = Object.freeze({
  latest: null,
  receivedAt: null,
  lastRead: null,
  lastReadAt: null,
});

function sameRead(a: RequestsRead, b: RequestsRead): boolean {
  return a.bytes === b.bytes
    && a.rows.length === b.rows.length
    && a.skipped.length === b.skipped.length
    && JSON.stringify(a.rows) === JSON.stringify(b.rows)
    && JSON.stringify(a.skipped) === JSON.stringify(b.skipped)
    && JSON.stringify(a.labels ?? []) === JSON.stringify(b.labels ?? [])
    && JSON.stringify(a.topics ?? {}) === JSON.stringify(b.topics ?? {});
}

/**
 * The feed after one more answer, pure.
 *
 * A read whose content equals the one held KEEPS THE HELD OBJECT, so a reducer
 * memoised on the rows does no work on a quiet minute: the doc cache hands back
 * the same bytes every tick, but a fresh decode is a fresh object.
 */
export function nextRequestsFeed(prior: RequestsFeed, wire: RequestsWire, at: number): RequestsFeed {
  switch (wire.kind) {
    case 'read': {
      const kept = prior.lastRead && sameRead(prior.lastRead, wire) ? prior.lastRead : wire;
      return { latest: kept, receivedAt: at, lastRead: kept, lastReadAt: at };
    }
    case 'absent':
      return { latest: wire, receivedAt: at, lastRead: null, lastReadAt: null };
    default:
      return { ...prior, latest: wire, receivedAt: at };
  }
}

/** What the view's state fields say about a feed, and the rows to judge. */
export type RequestsStanding = Pick<RequestsView, 'state' | 'detail' | 'stale' | 'readAt'> & {
  /** The rows to draw: the latest read, or the last good one kept through a
   *  failure; null when there is nothing to draw. */
  read: RequestsRead | null;
};

/**
 * The view's `state`, `detail`, `stale` and `readAt` for a feed, pure, by the
 * contract in lib/requestsTypes: loading before the first answer, the rows when
 * there are any (stale when kept through a failure), absent when the file is
 * not there, and unreadable when the read failed with nothing kept.
 */
export function requestsStanding(feed: RequestsFeed): RequestsStanding {
  const { latest } = feed;
  if (latest === null) return { state: 'loading', detail: null, stale: false, readAt: null, read: null };
  if (latest.kind === 'read') {
    return { state: 'read', detail: null, stale: false, readAt: feed.lastReadAt, read: latest };
  }
  if (latest.kind === 'absent') return { state: 'absent', detail: null, stale: false, readAt: null, read: null };
  const detail = latest.kind === 'unavailable' ? latest.detail : NO_LINK;
  if (feed.lastRead) {
    return { state: 'read', detail, stale: true, readAt: feed.lastReadAt, read: feed.lastRead };
  }
  return { state: 'unreadable', detail, stale: false, readAt: null, read: null };
}

/* ---------- the hook ---------- */



let shared: RequestsFeed = EMPTY_REQUESTS_FEED;
let holders = 0;
let stopShared: (() => void) | null = null;
const listeners = new Set<() => void>();

function publish(next: RequestsFeed): void {
  if (next === shared) return;
  shared = next;
  for (const listener of [...listeners]) listener();
}

function hold(): () => void {
  holders += 1;
  if (holders === 1) {
    let live = true;
    const run = async (): Promise<void> => {
      const wire = await fetchRequests();
      if (!live) return;
      publish(nextRequestsFeed(shared, wire, Date.now()));
    };
    /* The app has nothing to follow: one answer, and no tick. A browser page follows its fixture. */
    const stop = isTauri() ? (() => { void run(); return () => undefined; })() : sweepCadence({ every: REQUESTS_HARNESS_TICK_MS, run });
    stopShared = () => {
      live = false;
      stop();
    };
  }
  return () => {
    holders -= 1;
    if (holders > 0) return;
    stopShared?.();
    stopShared = null;
    shared = EMPTY_REQUESTS_FEED;
  };
}

function subscribeShared(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function sharedSnapshot(): RequestsFeed {
  return shared;
}

/**
 * The feed, kept current: one read at start, one per observation tick while the
 * window is on screen, none while it is hidden, one when it is shown again, and
 * never two in flight (`sweepCadence` in lib/viewVisibility). Every reader
 * shares the one read above, so the inbox buttons on the rail and the Queue
 * read the same rows at the same moment.
 *
 * `enabled` false reads nothing and holds the empty feed.
 */
export function useRequestsFeed(enabled = true): RequestsFeed {
  const feed = useSyncExternalStore(subscribeShared, sharedSnapshot, sharedSnapshot);
  useEffect(() => (enabled ? hold() : undefined), [enabled]);
  return enabled ? feed : EMPTY_REQUESTS_FEED;
}
