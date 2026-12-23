


import { useEffect, useState } from 'react';
import { mediaAddress, MEDIA_DOOR_TIMEOUT_MS, type DoorFetch } from './mediaDoor';

/** The most a page may weigh and still be framed, bytes: 1 MB, the door's and the card check's own cap. */
export const HEAVY_PAGE_BYTES = 1_048_576;

/** The header the door's heavy answer carries the page's real size in. */
export const PAGE_BYTES_HEADER = 'X-Simux-Page-Bytes';

/** The header the door says who was told in: "operations" or "lane". A door from before the header sends none. */
export const PAGE_TOLD_HEADER = 'X-Simux-Page-Told';

/** Who the door told about a heavy page. A door from before the header, and any word but "operations", reads "lane". */
export type PageTold = 'lane' | 'operations';

/** What the app knows about one page's weight: not yet asked, framed as before, or too heavy to open. A light page says
 *  whether the door answered a 2xx for its sha (`served`): false for a 404, a timeout and an unreachable door. */
export type PageWeight =
  | { state: 'reading' }
  | { state: 'light'; served: boolean }
  | { state: 'heavy'; bytes: number; told?: 'operations' };

const READING: PageWeight = Object.freeze({ state: 'reading' });
const LIGHT: PageWeight = Object.freeze({ state: 'light', served: false });
const LIGHT_SERVED: PageWeight = Object.freeze({ state: 'light', served: true });

/** A page's size as the door and the card check write it: megabytes of a million bytes, one decimal ("3.9 MB"). */
export function pageWeightWords(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/** THE ONE LINE drawn in a heavy page's place. */
export function heavyPageLine(bytes: number, told: PageTold = 'lane'): string {
  const who = told === 'operations' ? 'Operations has' : 'Its lane has';
  return `This page is too heavy to open (${pageWeightWords(bytes)}). ${who} been told.`;
}

/** A count of bytes read from a header, or null for one absent or not a whole number. */
function byteCount(value: string | null | undefined): number | null {
  if (typeof value !== 'string' || !/^\s*\d+\s*$/.test(value)) return null;
  const n = Number(value.trim());
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * THE WEIGHT ONE `HEAD /m/<sha>` ANSWER SAYS. The door's own size header first (its heavy answer is a small page, so
 * its length says nothing of the page); else the answer's Content-Length, which a door from before section 4d sends
 * for the page itself. Over the cap is heavy; anything else, an answer that is not a 2xx included, is light.
 */
export function weightOfAnswer(answer: Pick<Response, 'ok' | 'status'> & { headers?: Pick<Headers, 'get'> | null }): PageWeight {
  if (!answer.ok) return LIGHT;
  const read = (name: string): string | null => {
    try {
      return answer.headers?.get(name) ?? null;
    } catch {
      return null;
    }
  };
  const bytes = byteCount(read(PAGE_BYTES_HEADER)) ?? byteCount(read('Content-Length'));
  if (bytes === null || bytes <= HEAVY_PAGE_BYTES) return LIGHT_SERVED;
  /* Only an exact "operations" changes who was told; "lane", any other word and no header read as the lane. */
  const told = (read(PAGE_TOLD_HEADER) ?? '').trim().toLowerCase() === 'operations';
  return Object.freeze(told ? { state: 'heavy', bytes, told: 'operations' } : { state: 'heavy', bytes });
}

function windowFetch(): DoorFetch | null {
  const found = (globalThis as { fetch?: DoorFetch }).fetch;
  return typeof found === 'function' ? found.bind(globalThis) : null;
}

/** ASK THE DOOR ONCE: one HEAD of the page's `/m` address, bounded by the door's own timeout. Null when no answer came. */
export async function readPageWeight(fetcher: DoorFetch, origin: string, sha: string): Promise<PageWeight | null> {
  const address = mediaAddress(origin, 'm', sha);
  if (address === null) return null;
  const control = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = control === null ? null : setTimeout(() => { control.abort(); }, MEDIA_DOOR_TIMEOUT_MS);
  try {
    const answer = await fetcher(address, {
      method: 'HEAD',
      cache: 'no-store',
      ...(control === null ? {} : { signal: control.signal }),
    });
    /* A door that answered anything but a 2xx (a page not indexed yet, say) has not said its weight: asked again later. */
    if (!answer.ok) return null;
    return weightOfAnswer(answer);
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/** Each page's weight once the door has said, by door and sha, for the life of the window. */
const known = new Map<string, PageWeight>();
/** The reads in flight, so two surfaces drawing one page send one HEAD. */
const asking = new Map<string, Promise<PageWeight>>();

function weightKey(origin: string, sha: string): string {
  return `${origin}\u0000${sha}`;
}

/** The weight already known for this page, or null while the door has not said. */
export function knownPageWeight(origin: string, sha: string): PageWeight | null {
  return known.get(weightKey(origin, sha)) ?? null;
}

/** WEIGH ONE PAGE: the known answer at once, else one read shared by every surface asking. A read that came back with
 *  nothing (no answer, or not a 2xx) is light and is not kept, so the next surface to draw the page asks again. */
export function weighPage(origin: string, sha: string): Promise<PageWeight> {
  const key = weightKey(origin, sha);
  const have = known.get(key);
  if (have !== undefined) return Promise.resolve(have);
  const inFlight = asking.get(key);
  if (inFlight !== undefined) return inFlight;
  const fetcher = windowFetch();
  if (fetcher === null) return Promise.resolve(LIGHT);
  const read = readPageWeight(fetcher, origin, sha).then((weight) => {
    asking.delete(key);
    if (weight === null) return LIGHT;
    known.set(key, weight);
    return weight;
  });
  asking.set(key, read);
  return read;
}

/**
 * THE WEIGHT OF THE PAGE A SURFACE IS ABOUT TO FRAME: `reading` until the door has said, then `light` or `heavy`. With
 * no door open there is no frame to hold back, so it is light.
 */
export function usePageWeight(origin: string | null, sha: string): PageWeight {
  const [weight, setWeight] = useState<{ key: string; weight: PageWeight } | null>(null);
  const key = origin === null ? null : weightKey(origin, sha);
  useEffect(() => {
    if (origin === null) return undefined;
    let live = true;
    const have = knownPageWeight(origin, sha);
    if (have !== null) {
      setWeight({ key: weightKey(origin, sha), weight: have });
      return undefined;
    }
    void weighPage(origin, sha).then((found) => {
      if (live) setWeight({ key: weightKey(origin, sha), weight: found });
    });
    return () => { live = false; };
  }, [origin, sha]);
  if (origin === null || key === null) return LIGHT;
  if (weight !== null && weight.key === key) return weight.weight;
  return knownPageWeight(origin, sha) ?? READING;
}

/** Forget every weight, for a test. */
export function resetPageWeightsForTest(): void {
  known.clear();
  asking.clear();
}
