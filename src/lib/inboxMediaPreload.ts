


import { useStore } from '../store/useStore';
import {
  answerGroups, feedRows, groupFinished, rowEvalForm, struckAnswers, type AnswerMarks, type AnswersFeed,
} from './answers';
import { cardPreloadsInFlight, chatReadsInFlight, whenReadsIdle } from './chatReads';
import { reviewItems, type ReviewItem } from './evalReview';
import { FILM_KEEP, filmOnDisk, filmsKeptOnDisk, peekFilm } from './filmCache';
import {
  MEDIA_DOOR_RETRY_MS, MISSING_RETRY_MS, mediaAddress, mediaDoorEpoch, mediaDoorReading, onMediaDoorChange,
} from './mediaDoor';
import { isTauri } from './pty';
import { preloadOne, type PreloadStep } from './roundPreload';

/** The longest the walk waits at one file boundary on chat reads alone. Reads that overlap without a break for this
 *  long (many open chats beating at once) would otherwise stop his media for good; past it the walk takes one file.
 *  A card he opened is never overridden this way. */
export const CHAT_WAIT_MS = 10_000;

/** Resolves when both counts are zero, or after `ms`, whichever is first; the timer is the backstop only. */
function idleOr(ms: number): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(done, Math.max(0, ms));
    void whenReadsIdle().then(() => { clearTimeout(timer); done(); });
  });
}

/**
 * THE YIELD, at one file boundary. Returns when no chat read and no opened card's walk is in flight AT THE MOMENT IT
 * LOOKS (a count that touched zero and rose again in the same pass, as a card stepping from one item to the next does,
 * is looked at again), or when chat reads alone have held it for CHAT_WAIT_MS. An opened card's walk is always waited
 * out.
 */
async function yieldToReads(stop: AbortSignal): Promise<void> {
  const since = Date.now();
  while (!stop.aborted) {
    const cards = cardPreloadsInFlight() > 0;
    const chats = chatReadsInFlight() > 0;
    if (!cards && !chats) return;
    const waited = Date.now() - since;
    if (!cards && waited >= CHAT_WAIT_MS) return;
    await idleOr(cards ? CHAT_WAIT_MS : CHAT_WAIT_MS - waited);
  }
}

/** How many films and sounds the walk takes when they are kept on disk: about 64 films of 15 MB, inside the disk's
 *  own bound (lib/filmDisk FILM_DISK_BYTES), so the walk never pushes out a film it fetched itself. */
export const FILM_DISK_WALK = 64;

/** One file to fetch ahead, with the name it is known by in this run and the card it came from. */
export interface InboxMediaStep extends PreloadStep {
  /** The kind and the sha: one file on two cards is one step. */
  key: string;
  /** The card's group key (lib/answers `groupKey`). */
  card: string;
}

/** The door's address for one file, with the heal's breaker the card puts on it (GalleryQuestion `healed`), so a
 *  picture fetched here is the very address the card asks the browser for. */
function doorAddress(origin: string, sha: string, epoch: number, part: 'm' | 't' = 'm'): string | null {
  const address = mediaAddress(origin, part, sha);
  if (address === null || epoch <= 0) return address;
  return `${address}?door=${epoch}`;
}



function preloadKind(kind: ReviewItem['kind']): PreloadStep['kind'] | null {
  switch (kind) {
    case 'video': return 'film';
    case 'audio': return 'sound';
    case 'image': return 'picture';
    case 'text':
    case 'page': return null;
  }
}

/**
 * EVERY FILE TO FETCH AHEAD, in the order this walk takes them: newest card first, each card's items in its own
 * order, a file on two cards once. Films and sounds stop at `filmRoom`, counted across every card, because they share
 * the film cache's room and a film past it would push out the newest card's first film.
 */
export function inboxMediaPlan(
  answers: AnswersFeed,
  marks: AnswerMarks,
  origin: string,
  epoch: number,
  filmRoom: number = FILM_KEEP,
): InboxMediaStep[] {
  const rows = feedRows(answers);
  const struck = struckAnswers(rows);
  const out: InboxMediaStep[] = [];
  const seen = new Set<string>();
  let films = 0;
  for (const group of answerGroups(rows)) {
    if (groupFinished(marks, group, struck)) continue;
    if (typeof group.head.reply === 'string' && group.head.reply.trim() !== '') continue;
    const form = rowEvalForm(group.head);
    if (form === null) continue;
    for (const review of reviewItems(form)) {
      const item = review.item;
      if (item === null || item.refusal !== null) continue;
      const kind = preloadKind(item.kind);
      if (kind === null) continue;
      const key = `${kind === 'picture' ? 'picture' : 'film'} ${item.sha256}`;
      if (seen.has(key)) continue;
      /* A PICTURE IS FETCHED AHEAD AS THE TILE THAT DRAWS IT (speed pass, 17 Oct 2026): the card draws /t/<thumb>
       * (GalleryQuestion `tileFor`), so the full /m/ picture was bytes nobody drew until the card is opened, and the
       * opened card's own walk fetches it then. Films and sounds are the file itself, as before. */
      const address = kind === 'picture'
        ? doorAddress(origin, item.thumbSha256, epoch, 't')
        : doorAddress(origin, item.sha256, epoch);
      if (address === null) continue;
      if (kind !== 'picture') {
        if (films >= filmRoom) continue;
        films += 1;
      }
      seen.add(key);
      out.push({ kind, address, key, card: group.key });
    }
  }
  return out;
}

/** Where the walk reads his inbox and hears it change. The app's store, unless a test hands another. */
export interface InboxMediaSource {
  read: () => { answers: AnswersFeed; marks: AnswerMarks };
  subscribe: (cb: () => void) => () => void;
}

const storeSource: InboxMediaSource = {
  read: () => {
    const s = useStore.getState();
    return { answers: s.answers, marks: s.answerDispositions };
  },
  subscribe: (cb) => useStore.subscribe((s, was) => {
    if (s.answers !== was.answers || s.answerDispositions !== was.answerDispositions) cb();
  }),
};

/**
 * START THE WALK, with no gate: it runs at once, again whenever the inbox or the door changes, and the answer stops
 * it. The app starts it through {@link startInboxMediaPreload}; a test starts it here.
 */
export function startInboxMediaPreloadWith(source: InboxMediaSource = storeSource): () => void {
  const control = new AbortController();
  /** Every file walked in this run, by key, so none is fetched twice. A heal forgets them, so a file the shut door
   *  refused is asked for again at the new address. */
  const walked = new Set<string>();
  let running = false;
  let again = false;
  let shutTimer: ReturnType<typeof setTimeout> | null = null;
  const retries = new Set<ReturnType<typeof setTimeout>>();

  const pass = async (): Promise<void> => {
    if (control.signal.aborted) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        const origin = await mediaDoorReading();
        if (control.signal.aborted) return;
        if (origin === null) {
          /* A SHUT DOOR IS ASKED AGAIN on the door's own retry clock; a heal also wakes this. */
          if (shutTimer === null) {
            shutTimer = setTimeout(() => { shutTimer = null; void pass(); }, MEDIA_DOOR_RETRY_MS + 500);
          }
          return;
        }
        for (;;) {
          /* BEHIND HIS CHATS AND THE CARD HE OPENED, before every file. */
          await yieldToReads(control.signal);
          if (control.signal.aborted) return;
          const { answers, marks } = source.read();
          const room = filmsKeptOnDisk() ? FILM_DISK_WALK : FILM_KEEP;
          const next = inboxMediaPlan(answers, marks, origin, mediaDoorEpoch(), room).find((step) => !walked.has(step.key));
          if (next === undefined) break;
          walked.add(next.key);
          /* ALREADY ON THIS MAC'S DISK: nothing to fetch, and nothing read into memory. */
          if (next.kind !== 'picture' && await filmOnDisk(next.address)) continue;
          try {
            await preloadOne(next, control.signal);
          } catch {
            /* One file that could not be fetched never stops the rest. */
          }
          /* A FILE NOT ON THE SERVER YET (the door answered 404, which a film the proxy is still writing does) is
           * walked again on the tile's own missing clock, so it lands before he opens the card. */
          if (next.kind !== 'picture' && peekFilm(next.address).state === 'missing') {
            const missed = next.key;
            const timer = setTimeout(() => {
              retries.delete(timer);
              walked.delete(missed);
              void pass();
            }, MISSING_RETRY_MS);
            retries.add(timer);
          }
        }
      } while (again && !control.signal.aborted);
    } finally {
      running = false;
    }
  };

  const offInbox = source.subscribe(() => { void pass(); });
  let epoch = mediaDoorEpoch();
  const offDoor = onMediaDoorChange(() => {
    const now = mediaDoorEpoch();
    if (now !== epoch) {
      epoch = now;
      walked.clear();
    }
    void pass();
  });
  void pass();
  return () => {
    control.abort();
    offInbox();
    offDoor();
    if (shutTimer !== null) clearTimeout(shutTimer);
    shutTimer = null;
    for (const timer of retries) clearTimeout(timer);
    retries.clear();
  };
}

/** Fetch every open card's media as it arrives, for the life of the window; the answer stops it. In the app only. */
export function startInboxMediaPreload(): () => void {
  if (!isTauri()) return () => undefined;
  return startInboxMediaPreloadWith();
}
