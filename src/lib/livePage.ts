


import { useCallback, useSyncExternalStore } from 'react';
import type { AskItem } from './ask';
import { ESTATE_HOME } from './lanes';
import { mediaAddress, MEDIA_DOOR_TIMEOUT_MS, type DoorFetch } from './mediaDoor';
import { isWebPageMedia } from './protoAddress';
import { onViewShown, viewIsHidden } from './viewVisibility';

/** How often a drawn page asks the door for its sidecar, in ms (the brief: every 3 s). */
export const PAGE_POLL_MS = 3000;

/** The least time between two `/m` requests sent to wake the door's index, in ms: its own rebuild cooldown. */
export const PAGE_REINDEX_GAP_MS = 30_000;

/** The most tails of a path tried as a `/s` token, longest first (card-media-check.py `page_sidecar_fault`). */
export const PAGE_TOKEN_TRIES = 9;

/** Where one page stands now: the sha its frame draws, and when its sidecar says it last changed. */
export interface LivePageState {
  /** The sha the frame draws: the filed one, until a trusted republish moves it on. */
  sha: string;
  /** The sidecar's `written` stamp for that sha, in epoch ms, or null until the door has said. */
  written: number | null;
  /** WHETHER THE FIRST READ HAS COME BACK, whatever it said. A card filed before the lane's latest republish names a
   *  sha the door no longer serves, so a frame shows nothing until this first read has had its say: it loads
   *  meanwhile, and is shown only once its sha is known to be the current one (or the door could not say). */
  checked: boolean;
}

/** The one page a surface draws: its path, the sha the card was filed with, and the door it is read through. A picture
 *  or a piece of writing held on the design stage (lib/prototypeThis) is followed the same way, by its own kind: the
 *  door's `/s` answers every file it serves with that file's sidecar (MEDIA-DOOR-SPEC.md section 3, "the renderer polls
 *  it for a redo pending tile and swaps the tile"). With no kind it is a page, as it always was. */
export type LivePageItem = Pick<AskItem, 'media' | 'sha256'> & { kind?: AskItem['kind'] };

/** The kind of file a sidecar answer must name to be taken: the item's own, a page when it names none. */
type SidecarKind = AskItem['kind'];

/** RFC 3986 percent encoding of one path segment, as Python's `urllib.parse.quote` writes it (the door decodes it with
 *  `unquote`): `encodeURIComponent`, which leaves `! ' ( ) *` alone, and those five as well. */
function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** THE TOKENS TO TRY for one page's absolute path, longest first, at most {@link PAGE_TOKEN_TRIES}: every tail of the
 *  path's segments, each segment percent encoded and the slashes kept. */
export function pageTokens(media: string): string[] {
  /* A LEADING "~/" IS THE ESTATE SERVER'S HOME: the door is the server's alone (a page on a Mac or the hub never reaches
   * it, lib/stagePage), and its roots hold whole real paths, so the tilde is spelled out as the filing check spells it.
   * Only the exact "~/" form; "~user" and a tilde inside a path are left as written. */
  const real = media.startsWith('~/') ? `${ESTATE_HOME}/${media.slice(2)}` : media;
  const parts = real.split('/').filter((part) => part !== '');
  const out: string[] = [];
  for (let start = 0; start < Math.min(parts.length, PAGE_TOKEN_TRIES); start += 1) {
    out.push(parts.slice(start).map(encodeSegment).join('/'));
  }
  return out;
}

function isSha(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

/** A sidecar stamp, `2026-10-15T13:52:31Z`, as epoch ms, or null for anything that does not read as a time. */
function writtenAt(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const at = Date.parse(value.trim());
  return Number.isFinite(at) ? at : null;
}

/** What one `/s` question came back as. */
type SidecarAnswer =
  /** The sidecar of a file of the kind asked for (a page, unless the item is a picture or a piece of writing). */
  | { kind: 'page'; sha: unknown; trusted: boolean; written: unknown; w: unknown; h: unknown }
  /** The door answered 404: no page at that token, or none indexed yet. */
  | { kind: 'missing' }
  /** The door answered, and not with a page's sidecar. */
  | { kind: 'other' }
  /** No answer at all: the door is not reachable from here right now. */
  | { kind: 'unreachable' };

function windowFetch(): DoorFetch | null {
  const found = (globalThis as { fetch?: DoorFetch }).fetch;
  return typeof found === 'function' ? found.bind(globalThis) : null;
}

async function askSidecar(fetcher: DoorFetch, origin: string, token: string, want: SidecarKind = 'page'): Promise<SidecarAnswer> {
  const control = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = control === null ? null : setTimeout(() => { control.abort(); }, MEDIA_DOOR_TIMEOUT_MS);
  try {
    const answer = await fetcher(`${origin.replace(/\/+$/, '')}/s/${token}`, {
      cache: 'no-store',
      ...(control === null ? {} : { signal: control.signal }),
    });
    if (answer.status === 404) return { kind: 'missing' };
    if (!answer.ok) return { kind: 'other' };
    const doc = await answer.json() as {
      kind?: unknown; sha256?: unknown; trusted?: unknown; written?: unknown; w?: unknown; h?: unknown;
    } | null;
    if (doc === null || typeof doc !== 'object' || doc.kind !== want) return { kind: 'other' };
    return { kind: 'page', sha: doc.sha256, trusted: doc.trusted === true, written: doc.written, w: doc.w, h: doc.h };
  } catch {
    return { kind: 'unreachable' };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/** One page's record, shared by every surface drawing it. */
interface Entry {
  media: string;
  /** The kind of file its sidecar names: a page, or a picture or a piece of writing held on the design stage. */
  want: SidecarKind;
  /** The door origin the poll reads through: the latest a surface handed over. */
  origin: string;
  state: LivePageState;
  listeners: Set<() => void>;
  stop: (() => void) | null;
  /** When the last `/m` request to wake the door's index went out, in epoch ms. */
  wokeAt: number;
}

/** Every page drawn this session, keyed by its path and the sha it was filed with. Kept after the last surface lets
 *  go, so a surface that mounts again starts from the newest sha rather than an old one the door no longer serves. */
const entries = new Map<string, Entry>();
/** The `/s` token each page's path answered to, kept for the life of the window. */
const tokens = new Map<string, string>();

function entryKey(item: LivePageItem): string {
  return `${item.media}\u0000${item.sha256}`;
}

function entryFor(item: LivePageItem): Entry {
  const key = entryKey(item);
  let entry = entries.get(key);
  if (entry === undefined) {
    entry = {
      media: item.media,
      want: item.kind ?? 'page',
      origin: '',
      /* A page at a web address has nothing to wait for: the door is never asked of it. */
      state: Object.freeze({ sha: item.sha256, written: null, checked: isWebPageMedia(item.media) }),
      listeners: new Set(),
      stop: null,
      wokeAt: Number.NEGATIVE_INFINITY,
    };
    entries.set(key, entry);
  }
  return entry;
}

function tell(entry: Entry): void {
  for (const listener of [...entry.listeners]) listener();
}

/** Take one sidecar answer: a trusted sha that differs swaps the page, a trusted same sha may move its time, and an
 *  untrusted answer changes nothing. */
function take(entry: Entry, answer: Extract<SidecarAnswer, { kind: 'page' }>): void {
  if (!answer.trusted || !isSha(answer.sha)) return;
  const written = writtenAt(answer.written);
  if (answer.sha === entry.state.sha && written === entry.state.written && entry.state.checked) return;
  entry.state = Object.freeze({ sha: answer.sha, written, checked: true });
  tell(entry);
}

/** The first read has come back, whatever it said. */
function checked(entry: Entry): void {
  if (entry.state.checked) return;
  entry.state = Object.freeze({ ...entry.state, checked: true });
  tell(entry);
}

/** ONE `/m` REQUEST of the sha held, to wake the door's index, and no second inside the door's own cooldown. */
async function wake(entry: Entry, fetcher: DoorFetch): Promise<void> {
  const now = Date.now();
  if (now - entry.wokeAt < PAGE_REINDEX_GAP_MS) return;
  const address = mediaAddress(entry.origin, 'm', entry.state.sha);
  if (address === null) return;
  entry.wokeAt = now;
  try {
    await fetcher(address, { method: 'HEAD', cache: 'no-store' });
  } catch {
    /* A wake that went nowhere is tried again on the next 404 past the gap. */
  }
}

/** One read: find the token if it is not known yet, then ask `/s` and take what it says. */
async function readOnce(entry: Entry): Promise<void> {
  const fetcher = windowFetch();
  if (fetcher === null || entry.origin === '') return;
  const known = tokens.get(entry.media);
  if (known === undefined) {
    let answered = false;
    for (const token of pageTokens(entry.media)) {
      const answer = await askSidecar(fetcher, entry.origin, token, entry.want);
      if (answer.kind === 'page') {
        tokens.set(entry.media, token);
        take(entry, answer);
        return;
      }
      if (answer.kind === 'unreachable') return;
      if (answer.kind === 'missing') answered = true;
    }
    /* EVERY TAIL MISSED AND THE DOOR ANSWERED: a page not indexed yet, so one `/m` miss rebuilds the index. */
    if (answered) await wake(entry, fetcher);
    return;
  }
  const answer = await askSidecar(fetcher, entry.origin, known, entry.want);
  if (answer.kind === 'page') take(entry, answer);
  else if (answer.kind === 'missing') await wake(entry, fetcher);
}

/** THE POLL FOR ONE PAGE: a read at once, then one every PAGE_POLL_MS while the window is in front; none while it is
 *  hidden; a read at once when it comes back. Returns the stop. */
function startPoll(entry: Entry): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => undefined;
  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight = false;
  let stopped = false;
  const issue = (): void => {
    if (stopped || inFlight) return;
    inFlight = true;
    void readOnce(entry).finally(() => {
      inFlight = false;
      checked(entry);
    });
  };
  const arm = (): void => {
    if (timer !== null) clearInterval(timer);
    timer = setInterval(() => { if (!viewIsHidden()) issue(); }, PAGE_POLL_MS);
  };
  const disarm = (): void => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  const hiddenNow = (): void => { if (viewIsHidden()) disarm(); };
  document.addEventListener('visibilitychange', hiddenNow);
  const stopShown = onViewShown(() => {
    if (stopped || viewIsHidden()) return;
    issue();
    arm();
  });
  if (!viewIsHidden()) {
    issue();
    arm();
  }
  return () => {
    stopped = true;
    disarm();
    document.removeEventListener('visibilitychange', hiddenNow);
    stopShown();
  };
}

/** Where one page stands now. The same object until it changes, so a surface reading it repaints only on a change. */
export function livePageState(item: LivePageItem): LivePageState {
  return entryFor(item).state;
}

/** Hear one page change, read through the door at `origin`. The first listener starts its poll and the last one to
 *  leave stops it. Returns the stop. */
export function subscribeLivePage(item: LivePageItem, origin: string, listener: () => void): () => void {
  const entry = entryFor(item);
  entry.origin = origin.trim().replace(/\/+$/, '');
  entry.listeners.add(listener);
  if (entry.stop === null && !isWebPageMedia(entry.media)) entry.stop = startPoll(entry);
  return () => {
    entry.listeners.delete(listener);
    if (entry.listeners.size > 0 || entry.stop === null) return;
    entry.stop();
    entry.stop = null;
  };
}

/** THE PAGE, FOR A SURFACE THAT DRAWS IT: where it stands, kept current through the door at `origin` while the
 *  surface is mounted. With no origin (the door shut or not asked yet) it reads the record and asks nothing. */
export function useLivePage(item: LivePageItem, origin: string | null): LivePageState {
  const key = entryKey(item);
  const subscribe = useCallback(
    (listener: () => void) => (origin === null ? () => undefined : subscribeLivePage(item, origin, listener)),
    // The key names the page; the item object itself may be a new one on every draw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, origin],
  );
  const read = useCallback(() => livePageState(item), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return useSyncExternalStore(subscribe, read, read);
}



export function pageWordsText(caption: string, sha: string, words: string): string {
  const [first = '', ...rest] = words.trim().split('\n');
  const version = sha === '' ? '' : ` (version ${sha.slice(0, 7)})`;
  return `About "${caption}"${version}: ${first}${rest.map((line) => `\n  ${line}`).join('')}`;
}



const PAGE_WORDS = /^About "(.*)" \(version ([0-9a-f]{7})\): ?([\s\S]*)$/;
const PAGE_WORDS_UNVERSIONED = /^About "(.*?)": ?([\s\S]*)$/;
export function pageWordsOf(text: string): { caption: string; version: string; words: string } | null {
  const trimmed = text.trim();
  const versioned = PAGE_WORDS.exec(trimmed);
  const plain = versioned === null ? PAGE_WORDS_UNVERSIONED.exec(trimmed) : null;
  if (versioned === null && plain === null) return null;
  const [first = '', ...rest] = (versioned === null ? plain![2]! : versioned[3]!).split('\n');
  return {
    caption: versioned === null ? plain![1]! : versioned[1]!,
    version: versioned === null ? '' : versioned[2]!,
    words: [first, ...rest.map((line) => line.replace(/^ {2}/, ''))].join('\n').trim(),
  };
}

/** A PAGE FOUND BY ITS PATH ALONE: the sha the door serves for it now, when its sidecar was written, and the design
 *  size its sidecar names (0 by 0 for a page that declares none). */
export interface LivePageFound {
  sha: string;
  written: number | null;
  w: number;
  h: number;
}

/** A well formed sha no file hashes to: the one `/m` miss that wakes the door's index for a page whose own sha is not
 *  known yet, because a miss is what rebuilds it (REINDEX_COOLDOWN_S in media-door.py) and a malformed sha is turned
 *  away before the index is read. */
const NO_PAGE_SHA = '0'.repeat(64);

/** When the last `/m` miss to wake the door's index went out for each path found by {@link findLivePage}. */
const wokeFor = new Map<string, number>();



const lastFound = new Map<string, LivePageFound>();

/** WHETHER THE DOOR SERVES EACH PAGE PATH, as its first answer to the last ask said (ask a611d9, round two). A sheet that
 *  would swap SIMUX's own drawing of a page for the door's frame waits, hidden, for the door's first word on a path it
 *  has not heard of, and never on a path the door has said it does not serve. */
const servesPath = new Map<string, boolean>();

/** THE QUESTION OUT NOW for each kind, door and path ({@link findLivePage}): its first answer and its last. */
const askingNow = new Map<string, { first: Promise<LivePageFound | null>; done: Promise<LivePageFound | null> }>();

/** WHAT THE DOOR LAST SAID IT SERVES AT THIS PATH, read at once: the page found there, or null when it was never found
 *  this session. */
export function heldLivePage(media: string, origin: string): LivePageFound | null {
  return lastFound.get(`page\n${origin.trim().replace(/\/+$/, '')}\n${media}`) ?? null;
}

/** What the door last said of this page path: true served, false not, null never asked this session. */
export function doorServesPath(media: string): boolean | null {
  return servesPath.get(media) ?? null;
}

/** A design size from a sidecar: a whole number from 1 to 10000, as sidecar.py writes it, else none. */
function designSide(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10_000 ? value : 0;
}

/**
 * FIND A PAGE BY ITS PATH ALONE (the prototype window, ask 5cef1f, 16 Oct 2026). A delivers row of kind html names a
 * page's path and never its sha, so before the page can be framed the door is asked what it serves there: the same
 * `/s` route and the same tails as the poll, asked together rather than one after another, because this is a press he
 * is waiting on (the longest tail that answers a page wins, which is the one the poll would have found first). A page
 * the door has not indexed yet is woken by ONE `/m` miss and asked once more; no second miss inside the door's own
 * cooldown.
 *
 * ONLY A TRUSTED ANSWER IS A PAGE. A sidecar the door does not trust (a republish half written), a path the door has
 * no page for, and a door that cannot be reached all answer null, and the caller opens the page the way it always did.
 * A page found is put in the record the poll keeps (its sha, its stamp, read), so the frame that draws it next shows
 * the first version the moment it has loaded.
 *
 * `want` asks for a file of another kind by its path the same way: a picture a lane handed him, which the design stage
 * follows as it follows a page (lib/prototypeThis).
 *
 * A PATH ASKED BEFORE IS ANSWERED AT ONCE from what the door said last ({@link lastFound}), and asked again behind it,
 * so a second open waits on no trip to the server.
 */
export async function findLivePage(
  media: string,
  origin: string,
  want: SidecarKind = 'page',
  /** Told the door's first answer at once (a remembered one included), before any wake and second ask. */
  first?: (found: LivePageFound | null) => void,
): Promise<LivePageFound | null> {
  const fetcher = windowFetch();
  const at = origin.trim().replace(/\/+$/, '');
  if (fetcher === null || at === '' || media.trim() === '') return null;
  const once = async (): Promise<LivePageFound | 'missing' | null> => {
    const known = tokens.get(media);
    const tried = known === undefined ? pageTokens(media) : [known];
    const answers = await Promise.all(tried.map((token) => askSidecar(fetcher, at, token, want)));
    for (let i = 0; i < answers.length; i += 1) {
      const answer = answers[i]!;
      if (answer.kind !== 'page') continue;
      if (!answer.trusted || !isSha(answer.sha)) return null;
      tokens.set(media, tried[i]!);
      const entry = entryFor({ media, sha256: answer.sha, kind: want });
      if (entry.origin === '') entry.origin = at;
      take(entry, answer);
      checked(entry);
      return { sha: answer.sha, written: writtenAt(answer.written), w: designSide(answer.w), h: designSide(answer.h) };
    }
    return answers.some((answer) => answer.kind === 'missing') ? 'missing' : null;
  };
  const ask = async (tell?: (found: LivePageFound | null) => void): Promise<LivePageFound | null> => {
    const answer = await once();
    if (want === 'page') servesPath.set(media, answer !== 'missing' && answer !== null);
    tell?.(answer === 'missing' ? null : answer);
    if (answer !== 'missing') return answer;
    const now = Date.now();
    if (now - (wokeFor.get(media) ?? Number.NEGATIVE_INFINITY) < PAGE_REINDEX_GAP_MS) return null;
    wokeFor.set(media, now);
    try {
      await fetcher(`${at}/m/${NO_PAGE_SHA}`, { method: 'HEAD', cache: 'no-store' });
    } catch {
      return null;
    }
    const again = await once();
    return again === 'missing' ? null : again;
  };
  const key = `${want}\n${at}\n${media}`;
  const keep = (found: LivePageFound | null): LivePageFound | null => {
    if (found === null) lastFound.delete(key);
    else lastFound.set(key, found);
    return found;
  };
  /* ONE QUESTION OUT AT A TIME FOR ONE PATH (pages wave 6, 18 Nov 2026): every caller that asks while the door is being
   * asked about the same page takes that question's answer, never a question of its own. A first open asked the door
   * from three places at once (the stage's ask beside the page's read, the stage's own window and the page's window),
   * each with every tail of the path, so a book the door serves cost 17 door asks where c9bc5d01f paid 9. */
  let out = askingNow.get(key);
  if (out === undefined) {
    let tellFirst: (found: LivePageFound | null) => void = () => undefined;
    const heard = new Promise<LivePageFound | null>((resolve) => { tellFirst = resolve; });
    const done = ask(tellFirst).then(keep);
    const one = { first: heard, done };
    out = one;
    askingNow.set(key, one);
    void done.then(() => { tellFirst(null); }, () => { tellFirst(null); }).finally(() => {
      if (askingNow.get(key) === one) askingNow.delete(key);
    });
  }
  const held = lastFound.get(key);
  if (held !== undefined) {
    first?.(held);
    void out.done.catch(() => undefined);
    return held;
  }
  if (first !== undefined) void out.first.then(first);
  return out.done;
}



export const FILM_ELSEWHERE_WORDS = 'This film is on another machine, so SIMUX cannot play it here.';

/** Whether an item is played from the media door by its path (a film or a sound), as a picture is not. */
export function isDoorPlayedKind(kind: string): boolean {
  return kind === 'video' || kind === 'audio';
}



export async function findFilmSource(media: string, origin: string, kind: 'video' | 'audio'): Promise<string | null> {
  const found = await findLivePage(media.trim(), origin, kind);
  return found === null ? null : mediaAddress(origin, 'm', found.sha);
}

/** For tests: forget every page, every token and every poll. */
export function resetLivePagesForTest(): void {
  for (const entry of entries.values()) entry.stop?.();
  entries.clear();
  tokens.clear();
  wokeFor.clear();
  lastFound.clear();
  servesPath.clear();
  askingNow.clear();
}
