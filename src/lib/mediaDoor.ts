


/** The door's registered port, server side and fixed (spec, section 1). */
export const MEDIA_DOOR_PORT = 8791;



export const MEDIA_DOOR_TIMEOUT_MS = 8000;

/** WHEN BYTES LAST ARRIVED THROUGH THE DOOR, in epoch ms, from any picture or
 *  film that finished loading. A door that is delivering is a door that is
 *  open, whatever a health line stuck behind those bytes says; the forward
 *  watcher reads this before it asks. */
let bytesAt = 0;

/** Say that bytes just arrived through the door. */
export function noteMediaDoorBytes(now = Date.now()): void {
  if (now > bytesAt) bytesAt = now;
}

/** When bytes last arrived through the door, or 0 for never. */
export function mediaDoorBytesAt(): number {
  return bytesAt;
}

/** How long a shut answer is held before the next caller asks again, so a
 *  forward that opens a minute later is picked up by the next card rather than
 *  by a restart. An open answer is held for the session: the origin is stable
 *  while the master is. */
export const MEDIA_DOOR_RETRY_MS = 10_000;

export type MediaDoorState = 'checking' | 'open' | 'shut';

export interface MediaDoorReading {
  state: MediaDoorState;
  /** The origin that answered, and only ever one that did. */
  origin: string | null;
}

/** The origin the core recorded for its forward, or none yet. */
let recorded: string | null = null;
/** How many heals this session: a withdrawal followed by an origin. */
let epoch = 0;
/** The last epoch the listeners were told about. */
let told = 0;
/** Whether the last publish was a withdrawal, so the next origin is a heal. */
let dropped = false;
const listeners = new Set<() => void>();

/**
 * THE CORE'S SEAM, and the only way a forward's origin reaches this app.
 *
 * The core binds the Mac side port, adds the forward to the held connection for
 * the host, and says so here. Nothing else may write it, and no caller may
 * build one: a hardcoded Mac side port is the defect the spec names in capital
 * letters, because the forward is re-added on a new port whenever the master is
 * rebuilt and a remembered number then points at nothing or at somebody else.
 */
export function publishMediaDoorOrigin(origin: string | null): void {
  const was = recorded;
  recorded = origin === null || origin.trim() === '' ? null : origin.trim().replace(/\/+$/, '');
  reading = null;
  asked = 0;
  held = false;
  /* A HEAL IS A NULL FOLLOWED BY AN ORIGIN, and it is counted. The forward
   * watcher withdraws the origin when the door stops answering and publishes
   * the new one when it has reopened; a card mounted before the drop is still
   * holding the old answer and every picture it drew has already failed. The
   * epoch is what lets that card tell the browser these are new addresses. */
  if (was === null && recorded !== null && dropped) epoch += 1;
  dropped = recorded === null;
  /* TELL WHOEVER IS DRAWING, whenever the origin changed or a heal re-asserted
   * the same one. A same origin republished with no null between is not news. */
  if (was !== recorded || epoch !== told) {
    told = epoch;
    for (const cb of Array.from(listeners)) cb();
  }
}

/** How many times the forward has healed (a null then an origin) this session.
 *  Zero for a door that never dropped, so a card mounted on a healthy door
 *  changes nothing about its addresses. */
export function mediaDoorEpoch(): number {
  return epoch;
}

/** Hear every change of the recorded origin, and every heal. The return puts
 *  the listener away; a card calls it on unmount. */
export function onMediaDoorChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** The origins to try, best first: what the core recorded, then the door's own
 *  registered port on this machine. */
export function mediaDoorOrigins(): string[] {
  const out: string[] = [];
  if (recorded !== null) out.push(recorded);
  out.push(`http://127.0.0.1:${MEDIA_DOOR_PORT}`);
  return out;
}

/**
 * ONE MEDIA ADDRESS, or none.
 *
 * `m` is the full picture and `t` is the tile's thumbnail. The sha is the
 * door's own token and the only thing that ever goes in the path: a sidecar
 * writes it, the door hashes the file itself before it trusts it, and anything
 * that is not that shape answers here rather than reaching the network.
 */
export function mediaAddress(origin: string, route: 'm' | 't', sha: string): string | null {
  if (origin.trim() === '') return null;
  if (!/^[0-9a-f]{64}$/.test(sha)) return null;
  return `${origin.replace(/\/+$/, '')}/${route}/${sha}`;
}

/** THE HEAL'S CACHE BREAKER ON ONE ADDRESS, or nothing. The browser remembers a failed fetch by its address, so after
 *  a drop the same address fails the same way for ever; a query naming the heal (`door`) and his own reload
 *  (`reload`) makes it a new request. On a door that never dropped and a card never reloaded the address is untouched.
 *  The door reads its path and ignores the query. Moved here from components/inbox/GalleryQuestion (15 Oct 2026), so
 *  a live page's frame (components/media/LivePage) builds its address the way every tile does. */
export function healedAddress(address: string | null, epoch: number, reload = 0): string | null {
  if (address === null) return address;
  const parts: string[] = [];
  if (epoch > 0) parts.push(`door=${epoch}`);
  if (reload > 0) parts.push(`reload=${reload}`);
  if (parts.length === 0) return address;
  return `${address}${address.includes('?') ? '&' : '?'}${parts.join('&')}`;
}

/** What /health answers with, as much of it as this side reads. */
interface DoorHealth {
  ok?: unknown;
}

/** The fetch this module uses. Named so a test can hand it one and so nothing
 *  here reaches for a global at call time. */
export type DoorFetch = (address: string, init?: RequestInit) => Promise<Response>;

function windowFetch(): DoorFetch | null {
  const found = (globalThis as { fetch?: DoorFetch }).fetch;
  return typeof found === 'function' ? found.bind(globalThis) : null;
}

/**
 * IS THE DOOR THERE, AT THIS ORIGIN? The origin when it answered, else none.
 *
 * A 200 is not enough. Any local server can answer 200 on a port the door once
 * used, so the body has to say it is the door: the health line is one JSON
 * object and `ok` has to be true in it. Anything else, including a refused
 * connection, a timeout, or a page of html, is a shut door.
 */
export async function askDoorHealth(
  origin: string,
  fetcher: DoorFetch,
  timeoutMs = MEDIA_DOOR_TIMEOUT_MS,
): Promise<boolean> {
  const control = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = control === null
    ? null
    : setTimeout(() => { control.abort(); }, timeoutMs);
  try {
    const answer = await fetcher(`${origin}/health`, {
      ...(control ? { signal: control.signal } : {}),
      cache: 'no-store',
    });
    if (!answer.ok) return false;
    const body = await answer.json() as DoorHealth;
    return body?.ok === true;
  } catch {
    return false;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/** The first origin that answered as the door, or none. */
export async function findMediaDoor(
  fetcher: DoorFetch | null = windowFetch(),
  timeoutMs = MEDIA_DOOR_TIMEOUT_MS,
): Promise<string | null> {
  if (fetcher === null) return null;
  for (const origin of mediaDoorOrigins()) {
    /* IN ORDER AND NOT IN PARALLEL. The list is best first, and a race would
     * hand the card whichever answered soonest rather than the one the core
     * named. */
    if (await askDoorHealth(origin, fetcher, timeoutMs)) return origin;
  }
  return null;
}

/** The answer this app is holding, when it was asked for, and whether it is an
 *  answer worth keeping. */
let reading: Promise<string | null> | null = null;
let asked = 0;
let held = false;
/** The origin of the answer held for the session, once it has come. */
let heldOrigin: string | null = null;



export function heldMediaDoorOrigin(): string | null {
  return held ? heldOrigin : null;
}

/** The door, asked at most once while an answer is fresh. Six tiles on one card
 *  ask together and one check goes out. */
export function mediaDoorReading(
  fetcher: DoorFetch | null = windowFetch(),
  now = Date.now(),
): Promise<string | null> {
  /* AN OPEN DOOR IS HELD FOR THE SESSION, because the origin is stable while
   * the connection under it is. A SHUT ONE IS ASKED AGAIN after the retry
   * window: the forward opens when the core rebuilds its master, and the next
   * card should see it rather than waiting for a restart. */
  if (reading !== null && (held || now - asked < MEDIA_DOOR_RETRY_MS)) return reading;
  asked = now;
  reading = findMediaDoor(fetcher).then((origin) => {
    held = origin !== null;
    heldOrigin = origin;
    return origin;
  }, () => null);
  return reading;
}

/** HOW OFTEN A FILE THE DOOR DOES NOT HAVE IS ASKED FOR AGAIN, in ms.
 *
 *  A 404 from the door means the file is not on the server yet: the proxy has
 *  written no sidecar, or the indexer has not reached it. That is a "not yet",
 *  and it says nothing about the door, which answered. So the tile says the
 *  file is missing and asks again on this clock by itself, and the card's own
 *  reload asks at once (2026-09-25, a stuck card). */
export const MISSING_RETRY_MS = 30_000;



export function forgetMediaDoorAnswer(): void {
  reading = null;
  asked = 0;
  held = false;
}

/** Forget everything, the recorded origin included. For a test only: a card
 *  must call `forgetMediaDoorAnswer`, because the origin is the core's. */
export function forgetMediaDoor(): void {
  reading = null;
  asked = 0;
  held = false;
  recorded = null;
  epoch = 0;
  told = 0;
  dropped = false;
  bytesAt = 0;
}
