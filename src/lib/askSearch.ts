


import { searchFold } from './answers';
import type { LaneAddress } from './laneMap';
import { ownedBy, queueKind, queueState, queueTitle, sastWhen } from './requestsQueue';
import type { RequestView } from './requestsTypes';

/** One ask as a search row draws it. */
export interface AskSearchRow {
  /** The ask's one key, `${id}@${askedAt}`. */
  key: string;
   
  headline: string;
  /** The title came from the ask's own title field. */
  written: boolean;
  /** "Building, lands by 22:30 (SAST)". */
  state: string;
  /** "7h": minutes under an hour, hours under a day, days past that. */
  age: string;
   
  words: string;
  /** The lane's latest word on it, or null. */
  latest: string | null;
}

/** Where the search is looking. */
export interface AskScope {
  /** The lane whose inbox is open, or null for the all messages view. */
  address: LaneAddress | null;
  /** That lane's seat on the rail, or null. */
  seatId: string | null;
  /** The lit project chip in the all messages view, or null. */
  project: string | null;
}

/** The age of an ask, in the inbox row's own stamp grammar. */
export function askAge(askedAtMs: number, now: number): string {
  const mins = Math.max(0, Math.round((now - askedAtMs) / 60000));
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/** The plain state of an ask, with its landing time when it has one. */
export function askState(ask: RequestView, now: number): string {
  const kind = queueKind(ask);
  switch (kind) {
    case 'done': return `Landed ${sastWhen(ask.updatedAtMs, now)}`;
    case 'cancelled': return `Cancelled ${sastWhen(ask.updatedAtMs, now)}`;
    case 'removed': return 'Removed';
    case 'quiet': return `Quiet since ${sastWhen(ask.updatedAtMs, now)}`;
    case 'needs': return ask.dueAtMs !== null && ask.dueAtMs > now
      ? `Needs you by ${sastWhen(ask.dueAtMs, now)}`
      : 'Needs you';
    default: {
      const word = queueState(ask, kind);
      const lands = ask.expectedAtMs ?? ask.dueAtMs;
      if (lands === null || lands === undefined) return word;
      return lands > now ? `${word}, lands by ${sastWhen(lands, now)}` : `${word}, was due ${sastWhen(lands, now)}`;
    }
  }
}

function inScope(ask: RequestView, scope: AskScope): boolean {
  if (scope.address !== null) return ownedBy(ask, scope.address, scope.seatId);
  return scope.project === null || ask.bucket === scope.project;
}

function matches(ask: RequestView, terms: readonly string[]): boolean {
  const text = searchFold([ask.title ?? '', ask.words, ask.amendedWords ?? ''].join('\n'));
  return terms.every((term) => text.includes(term));
}

/** The rows a search lists, newest asked first (the list's own order). No
 *  words, no rows: an ask is shown only when he searches. */
export function askSearchRows(
  asks: readonly RequestView[],
  terms: readonly string[],
  scope: AskScope,
  now: number,
): AskSearchRow[] {
  if (terms.length === 0) return [];
  return asks
    .filter((ask) => queueKind(ask) !== 'removed' && inScope(ask, scope) && matches(ask, terms))
    .map((ask) => {
      const title = queueTitle(ask);
      const update = ask.amendedWords?.trim() ?? '';
      const latest = ask.evidence?.trim() ?? '';
      return {
        key: ask.key,
        headline: title.text,
        written: title.written,
        state: askState(ask, now),
        age: askAge(ask.askedAtMs, now),
        words: update === '' ? ask.words : `${ask.words}\n\n${update}`,
        latest: latest === '' ? null : latest,
      };
    });
}
