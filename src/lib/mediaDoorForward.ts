


import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './pty';
import {
  askDoorHealth,
  mediaDoorBytesAt,
  publishMediaDoorOrigin,
  MEDIA_DOOR_RETRY_MS,
  type DoorFetch,
} from './mediaDoor';
import { ESTATE_HOST } from './seats';

/** What the core answers when asked to open the forward. Tagged, so this side
 *  switches on `kind` rather than parsing prose. */
export type MediaForward =
  | { kind: 'opened'; origin: string; port: number }
  | { kind: 'transportMissing' }
  | { kind: 'refused'; detail: string };

/**
 * Ask the core for the forward. Never throws, and never resolves silently.
 *
 * A browser harness has no core, so it answers `transportMissing` rather than
 * pretending: the alternative is a renderer that believes it has a door on a
 * machine with no ssh at all.
 */
export async function openMediaDoorForward(host: string): Promise<MediaForward> {
  if (!isTauri()) return { kind: 'transportMissing' };
  try {
    return await invoke<MediaForward>('open_media_door_forward', { host });
  } catch (err) {
    return { kind: 'refused', detail: err instanceof Error ? err.message : String(err) };
  }
}

/** Take it down again. A failure here is not worth surfacing: the forward may
 *  already have gone with its master, which is the ordinary case when the
 *  tunnel drops. */
export async function cancelMediaDoorForward(host: string, port: number): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke<boolean>('cancel_media_door_forward', { host, port });
  } catch {
    /* nothing to do and nothing to say */
  }
}

/**
 * How often to look again at a forward we believe is open.
 *
 * THE MASTER IS REBUILT UNDER US and that is the case this interval exists for.
 * `doccache` gives the held connection a keepalive so a master whose TCP is gone
 * dies in about thirty seconds, and OpenSSH then replaces the stale socket with
 * a fresh dial of its own accord. The lane gets its connection back and the
 * FORWARD DOES NOT COME WITH IT: forwards belong to the master that carried
 * them. So a published origin can stop working without anything telling this
 * side, and the only honest way to know is to ask the door.
 *
 * Longer than the renderer's own retry, deliberately. `MEDIA_DOOR_RETRY_MS` is
 * how long a card holds a shut answer before asking again; this is how long
 * before the app tries to make the answer different. Re-opening faster than a
 * card re-asks would spend forwards nobody has looked through yet.
 */
export const FORWARD_WATCH_MS = MEDIA_DOOR_RETRY_MS * 3;

/** How long the watcher waits for /health through its own forward. Longer than
 *  a card's, because a wrong answer here costs a cancelled forward. */
export const FORWARD_HEALTH_TIMEOUT_MS = 12_000;

/** How many checks in a row must miss before the forward counts as dead. */
export const FORWARD_MISSES_TO_DROP = 3;

/**
 * Open the forward, publish it, and keep it true. Returns the teardown.
 *
 * THE PUBLISH IS THE POINT AND `null` IS A PUBLISH TOO. Studio's reading of the
 * module on 2026-09-04: a recorded origin that no longer forwards costs every
 * tile the full health timeout before it falls back, so a dead forward must be
 * withdrawn rather than left standing. Every path here ends in a publish.
 *
 * IT RE-ASSERTS RATHER THAN ASSUMING. Each tick asks the door through the origin
 * it published; a door that no longer answers means the forward went with its
 * master, and the answer is a new forward on a new port, not a retry of the old
 * one. `publishMediaDoorOrigin` resets the module's own cached reading, so a
 * card that had gone shut picks the new origin up on its next look rather than
 * at a restart.
 */
export function startMediaDoorForward(
  host: string = ESTATE_HOST,
  fetcher: DoorFetch | null = null,
  intervalMs: number = FORWARD_WATCH_MS,
  healthTimeoutMs: number = FORWARD_HEALTH_TIMEOUT_MS,
): () => void {
  let stopped = false;
  let port: number | null = null;
  const doorFetch = fetcher
    ?? ((globalThis as { fetch?: DoorFetch }).fetch?.bind(globalThis) ?? null);

  const openOnce = async (): Promise<void> => {
    const answer = await openMediaDoorForward(host);
    if (stopped) {
      /* The app tore down inside the round trip. A forward nobody will publish
       * is a forward nobody will cancel either, so it is cancelled here rather
       * than left on the master until it dies with its host. */
      if (answer.kind === 'opened') void cancelMediaDoorForward(host, answer.port);
      return;
    }
    if (answer.kind === 'opened') {
      port = answer.port;
      publishMediaDoorOrigin(answer.origin);
      return;
    }
    port = null;
    publishMediaDoorOrigin(null);
  };

  /* HOW MANY CHECKS IN A ROW HAVE MISSED, and whether one is in flight: a
   * check that waits its full timeout must not overlap the next tick. */
  let misses = 0;
  let checking = false;

  const check = async (): Promise<void> => {
    if (stopped || checking) return;
    if (port === null) { await openOnce(); return; }
    if (doorFetch === null) return;
    /* NO /health WHILE THE WINDOW IS HIDDEN (speed pass, 17 Oct 2026): nobody sees a card draw, and the first look after
     * he is back asks at once (the interval is short), so a hidden window adds no request to the link. */
    if (typeof document !== 'undefined' && document.hidden) return;
    /* BYTES THAT ARRIVED ARE THE ANSWER. A picture or film that landed through
     * this forward within the last interval proves it open, and asking /health
     * then only adds a request to a link that is already full. */
    if (Date.now() - mediaDoorBytesAt() < intervalMs) { misses = 0; return; }
    checking = true;
    let alive = false;
    try {
      alive = await askDoorHealth(`http://127.0.0.1:${port}`, doorFetch, healthTimeoutMs);
    } finally {
      checking = false;
    }
    if (stopped) return;
    if (alive) { misses = 0; return; }
    

    misses += 1;
    if (misses < FORWARD_MISSES_TO_DROP) return;
    misses = 0;
    

    const dead = port;
    port = null;
    publishMediaDoorOrigin(null);
    await cancelMediaDoorForward(host, dead);
    await openOnce();
  };

  void openOnce();
  const timer = setInterval(() => { void check(); }, intervalMs);

  return () => {
    stopped = true;
    clearInterval(timer);
    publishMediaDoorOrigin(null);
    if (port !== null) void cancelMediaDoorForward(host, port);
    port = null;
  };
}
