import { invoke } from '@tauri-apps/api/core';
import { distinctHosts } from './presence';
import { hostTarget } from './lanes';
import { deliveryTarget } from './artifactDelivery';
import { withThe } from './theWord';
import type { Project, ReadableLocation } from '../types/estate';

export interface SearchMedia {
  path: string;
  host: string | null;
}
export interface SearchRow {
  host: string;
  lane: string;
  file: string;
  question: string;
  asked: string;
  timestamp: number;
  media: SearchMedia[];
}
export interface SearchResults {
  rows: SearchRow[];
  failures: string[];
  /** More matched than SEARCH_LIMIT, so the list shows the newest only. */
  capped: boolean;
  /** Hosts that have not answered yet, including those past their wait. */
  pending: number;
}

function validRow(value: unknown): value is Omit<SearchRow, 'host'> {
  const row = value as SearchRow | null;
  return !!row && typeof row === 'object'
    && ['lane', 'file', 'question', 'asked'].every(key => typeof row[key as keyof SearchRow] === 'string')
    && Number.isFinite(row.timestamp) && Array.isArray(row.media)
    && row.media.every(item => item && typeof item.path === 'string'
      && (item.host === null || typeof item.host === 'string'));
}

/** The hosts a search asks: the workspace server first, then every other host
 *  the lanes live on, sorted, so the list is a VALUE. The store replaces its
 *  project objects every few seconds on the hub; a search keyed on those
 *  objects re-ran on every refresh, blanked the results and closed the
 *  preview under his pointer. Keyed on this list it re-runs only when the set
 *  of machines really changes. */
export function searchHosts(projects: readonly Project[]): string[] {
  return ['', ...distinctHosts(projects).filter(host => host !== '').sort()];
}

/** How many matches Search shows. Each host is asked for ONE MORE than this,
 *  so the dialog knows when it cut the list and can say so, rather than
 *  silently stopping at a round number. */
export const SEARCH_LIMIT = 60;
/** How long Search waits on one machine before it says that machine did not
 *  answer. The others never wait on it: each host's rows are drawn the moment
 *  they arrive, and a late answer still joins the list and clears the line. */
export const SEARCH_HOST_WAIT_MS = 5000;

export interface SearchOptions {
  /** Called with the merged results every time a host answers, fails or runs
   *  past its wait, and once more when every host has settled. */
  onUpdate?: (results: SearchResults) => void;
  /** Aborting stops the merge at once: no further update, no timer left.
   *  THE SSH ITSELF IS NOT CANCELLED. Tauri's invoke takes no abort signal
   *  (its options carry headers only), so a search already sent runs to the
   *  core's own eight second bound on its host and its late answer is
   *  ignored here. A search that has not been sent yet is cancelled for real
   *  by the dialog's typing delay. */
  signal?: AbortSignal;
  /** The name he knows a machine by (lanes.hostLabel); the raw target else. */
  name?: (host: string) => string;
  waitMs?: number;
}

type Reading =
  | { state: 'waiting' | 'late' }
  | { state: 'read'; rows: SearchRow[] }
  | { state: 'failed' };

/** "the workspace server", "the Acme machine" or "the machine ubuntu@..". */
export function machinePhrase(host: string, name: (host: string) => string): string {
  if (!host) return 'the workspace server';
  const label = name(host);
  const target = hostTarget(host);
  return label && label !== target ? `${withThe(label)} machine` : `the machine ${target || host}`;
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function merged(hosts: readonly string[], readings: readonly Reading[], name: (host: string) => string): SearchResults {
  const all = readings.flatMap(reading => reading.state === 'read' ? reading.rows : [])
    .sort((a, b) => b.timestamp - a.timestamp);
  const answered = readings.some(reading => reading.state === 'read');
  const others = !answered ? '.' : all.length > 0
    ? '; these results are from the others.' : '; the others have no matching messages.';
  const failures = hosts.flatMap((host, index) => {
    const state = readings[index].state;
    if (state === 'failed') return [`Messages on ${machinePhrase(host, name)} cannot be searched right now.`];
    if (state === 'late') {
      return [`${capital(machinePhrase(host, name))} did not answer${others}`];
    }
    return [];
  });
  return {
    rows: all.slice(0, SEARCH_LIMIT),
    failures,
    capped: all.length > SEARCH_LIMIT,
    pending: readings.filter(reading => reading.state === 'waiting' || reading.state === 'late').length,
  };
}

/** The same host set as the inbox (searchHosts), with independent failures and
 *  global order. EACH HOST IS DRAWN AS IT ANSWERS: one slow or unreachable
 *  machine used to hold every result behind a Promise.all. */
export function searchAnswers(hosts: readonly string[], query: string, mediaOnly: boolean,
  options: SearchOptions = {}): Promise<SearchResults> {
  const { onUpdate, signal, waitMs = SEARCH_HOST_WAIT_MS } = options;
  const name = options.name ?? hostTarget;
  const readings: Reading[] = hosts.map(() => ({ state: 'waiting' }));
  const timers = new Set<ReturnType<typeof setTimeout>>();
  return new Promise(resolve => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      timers.forEach(clearTimeout); timers.clear();
      signal?.removeEventListener('abort', finish);
      resolve(merged(hosts, readings, name));
    };
    const update = () => {
      if (finished) return;
      const results = merged(hosts, readings, name);
      onUpdate?.(results);
      if (results.pending === 0) finish();
    };
    if (signal?.aborted) { finish(); return; }
    signal?.addEventListener('abort', finish);
    if (hosts.length === 0) { update(); return; }
    hosts.forEach((host, index) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (readings[index].state !== 'waiting') return;
        readings[index] = { state: 'late' };
        update();
      }, waitMs);
      timers.add(timer);
      void (async () => {
        let reading: Reading;
        try {
          const result = await invoke<{ kind: string; rows?: unknown[] }>('answers_search', {
            host, query, limit: SEARCH_LIMIT + 1, mediaOnly,
          });
          if (result?.kind !== 'read' || !Array.isArray(result.rows) || !result.rows.every(validRow)) throw new Error();
          reading = { state: 'read', rows: result.rows.map(row => ({ ...row, host })) };
        } catch {
          reading = { state: 'failed' };
        }
        clearTimeout(timer); timers.delete(timer);
        readings[index] = reading;
        update();
      })();
    });
  });
}

export function searchMediaTarget(media: SearchMedia, host: string): ReadableLocation | null {
  if (/^https?:\/\//i.test(media.path)) return null;
  return deliveryTarget({ path: media.path, host: media.host }, '~', host);
}

export function searchMediaName(media: SearchMedia): string {
  return media.path.split(/[?#]/)[0].split('/').filter(Boolean).pop() || 'Attachment';
}
