


import { isClosed, proofTarget, reduceAsks } from './requests';
import { answersRoot } from './replyGrammar';
import { ownedBy, queueTitle } from './requestsQueue';
import type { LaneAddress } from './laneMap';
import type { RequestAsk, RequestsView, RequestsWire } from './requestsTypes';

/** The words the Next row draws for an ask, written once. */
export const NEXT_ASK_WORDS = {
  queued: 'Queued',
  building: 'In progress',
  you: 'Waiting on you',
  /** The record could not be read: never "Nothing waiting", which would be a guess. */
  unknown: 'Unknown: your requests could not be read',
  /** The first read has not answered yet. */
  reading: 'Reading your requests',
  asks: (n: number) => (n === 1 ? '1 request' : `${n} requests`),
  all: (n: number) => `Show all ${n}`,
  /** One of a box lane's two records could not be read: what was read shows, and this line says the rest may be missing. */
  partial: { server: "The estate's list of your requests could not be read", box: "The box's list of your requests could not be read" },
  fewer: 'Show fewer',
} as const;

/** Where an open ask stands, as he reads it: asked or taken is Queued, building is In progress, a row that waits on
 *  him is Waiting on you. A stuck or hand written word is still Queued: it is open and nobody has said otherwise. */
export type NextAskState = 'queued' | 'building' | 'you';

/** One open ask of his, as the Next row draws it. */
export interface NextAsk {
  /** `${id}@${asked_at}`, the key every surface uses for the ask. */
  key: string;
   
  title: string;
  state: NextAskState;
  /** When he asked, in ms. */
  askedAtMs: number;
  /** The promised time (`due_at`) in ms, or null when the record carries none. */
  dueAtMs: number | null;
  /** WHAT A PRESS ON IT OPENS, when the record names something (its proof, or a file its evidence names): a note of
   *  his inbox, or a file on the workspace server. Absent when the record names nothing, so nothing is ever guessed. */
  door?: NextAskDoor;
}

/** What an ask's record names to open: a note in a lane's inbox (the app's own opener then shows an eval as an eval),
 *  or a file on the workspace server. */
export type NextAskDoor =
  | { kind: 'note'; lane: string; file: string }
  | { kind: 'file'; path: string };

/**
 * The door of an ask, by the Requests tray's own rungs (lib/requests `proofTarget`, read without the listing of notes,
 * so only what the record itself names). A path under the answers root with one lane folder and one file is a note.
 */
export function nextAskDoor(ask: RequestAsk): NextAskDoor | null {
  const target = proofTarget(ask);
  if (target === null || target.location.kind !== 'remote') return null;
  const { path } = target.location;
  const root = `${answersRoot()}/`;
  if (path.startsWith(root)) {
    const parts = path.slice(root.length).split('/');
    if (parts.length === 2 && parts[0] !== '' && parts[1] !== '') return { kind: 'note', lane: parts[0], file: parts[1] };
  }
  return { kind: 'file', path };
}

/**
 * What the Next row knows of his asks to this lane.
 *
 * - `reading`: the first read has not answered.
 * - `unknown`: the record could not be read (no link, a refused read, an answer this build cannot read).
 * - `read`: the record was read; `asks` holds his open asks to the lane, newest first, and may be empty.
 */
export type NextAsks =
  | { kind: 'reading' }
  | { kind: 'unknown' }
  | { kind: 'read'; asks: readonly NextAsk[]; partial?: NextAsksSide };

/** Which of a box lane's two records could not be read: the workspace server's list or the box's own. */
export type NextAsksSide = 'server' | 'box';

/** One record's asks of the lane, every status, before the closed are dropped; or why there are none yet. */
type SideAsks = readonly RequestAsk[] | 'reading' | 'unknown';

/** The state word of a state. */
export function nextAskWord(state: NextAskState): string {
  return NEXT_ASK_WORDS[state];
}

/** One ask as the Next row draws it, or null when it is closed (landed, cancelled or removed). */
export function nextAsk(ask: Pick<RequestAsk, 'key' | 'status' | 'waitingOn' | 'title' | 'words' | 'askedAtMs' | 'dueAtMs'>): NextAsk | null {
  const status = ask.status.trim().toLowerCase();
  if (status === 'landed' || isClosed(status)) return null;
  const state: NextAskState = ask.waitingOn === 'operator' ? 'you' : status === 'building' ? 'building' : 'queued';
  return { key: ask.key, title: queueTitle(ask).text, state, askedAtMs: ask.askedAtMs, dueAtMs: ask.dueAtMs };
}

function newestFirst(asks: NextAsk[]): NextAsk[] {
  return asks.sort((a, b) => b.askedAtMs - a.askedAtMs || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The open asks of one lane's asks, closed ones dropped, newest first. */
function openOf(asks: readonly RequestAsk[]): NextAsk[] {
  const open: NextAsk[] = [];
  for (const ask of asks) {
    const next = nextAsk(ask);
    if (next === null) continue;
    const door = nextAskDoor(ask);
    open.push(door === null ? next : { ...next, door });
  }
  return newestFirst(open);
}

function asNext(side: SideAsks): NextAsks {
  if (side === 'reading') return { kind: 'reading' };
  if (side === 'unknown') return { kind: 'unknown' };
  return { kind: 'read', asks: openOf(side) };
}

/** The server list's asks the lane owns, by the tray's own rule, every status. `absent` is a read of nothing. */
function serverSide(view: Pick<RequestsView, 'state' | 'asks'>, address: LaneAddress, seatId: string | null): SideAsks {
  if (view.state === 'loading') return 'reading';
  if (view.state === 'unreadable') return 'unknown';
  if (view.state === 'absent') return [];
  return view.asks.filter((ask) => ownedBy(ask, address, seatId));
}

/** A box record's asks the lane owns (the owner as written), folded by the tray's reducer, every status. */
function boxSide(wire: RequestsWire | null, lane: string): SideAsks {
  if (wire === null) return 'reading';
  if (wire.kind === 'absent') return [];
  if (wire.kind !== 'read') return 'unknown';
  return reduceAsks(wire.rows, wire.labels).asks.filter((ask) => ask.owner === lane);
}

/**
 * A SERVER LANE's open asks, from the Requests tray's own judged view (the one shared read every inbox button holds),
 * owned by the lane by the tray's own rule. `absent` is a read of nothing: the file that is not there holds no ask.
 */
export function laneNextAsks(
  view: Pick<RequestsView, 'state' | 'asks'>,
  address: LaneAddress,
  seatId: string | null,
): NextAsks {
  return asNext(serverSide(view, address, seatId));
}

/**
 * A box record alone, read as the core reads the server's (lib/requestsFeed) and folded by the tray's reducer. The box
 * record is the box's alone, so ownership is the owner as written. Null is a read that has not answered.
 */
export function boxNextAsks(wire: RequestsWire | null, lane: string): NextAsks {
  return asNext(boxSide(wire, lane));
}



export function mergedNextAsks(
  view: Pick<RequestsView, 'state' | 'asks'>,
  address: LaneAddress,
  seatId: string | null,
  wire: RequestsWire | null,
): NextAsks {
  const server = serverSide(view, address, seatId);
  const box = boxSide(wire, address.lane);
  const read = (side: SideAsks): side is readonly RequestAsk[] => typeof side !== 'string';
  if (!read(server) && !read(box)) {
    return server === 'unknown' && box === 'unknown' ? { kind: 'unknown' } : { kind: 'reading' };
  }
  const merged = new Map<string, RequestAsk>();
  for (const ask of read(server) ? server : []) merged.set(ask.key, ask);
  for (const ask of read(box) ? box : []) {
    const held = merged.get(ask.key);
    if (held === undefined || ask.updatedAtMs > held.updatedAtMs) merged.set(ask.key, ask);
  }
  const asks = openOf([...merged.values()]);
  const partial: NextAsksSide | null = server === 'unknown' ? 'server' : box === 'unknown' ? 'box' : null;
  return partial === null ? { kind: 'read', asks } : { kind: 'read', asks, partial };
}
