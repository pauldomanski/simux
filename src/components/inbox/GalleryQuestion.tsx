


import {
  useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type RefObject,
} from 'react';
import { preloadInOrder, type PreloadStep } from '../../lib/roundPreload';
import {
  columnOverrun, fitStage, scrollingPane, stageFurniture, STAGE_GUTTER, type StageFit,
} from '../../lib/stageFit';
import { lazyView, useIdlePreload } from '../LazyView';

/* THE LIGHTBOX IS ITS OWN CHUNK (PERF, 2026-09-24): it is drawn only once a
 * tile is pressed, as a portal over everything, so it needs no box while it
 * loads. Fetched when the gallery first draws, well before a press. */
const MediaLightbox = lazyView(() => import('../media/MediaLightbox').then((m) => m.default));
import MediaTile from '../media/MediaTile';
import RevealInFinder from '../media/RevealInFinder';
import TextPiece from '../media/TextPiece';
import { LivePageFrame, LivePageLine, LiveWords } from '../media/LivePage';
import { CardSounds } from '../kinds/sound/SoundRows';
import type { ReplyTarget } from './AskCard';
import { mediaKeyAction, stepIndex, type MediaItem, type MediaVerdict } from '../../lib/media';
import {
  forgetMediaDoorAnswer, healedAddress, mediaAddress, mediaDoorEpoch, heldMediaDoorOrigin, mediaDoorReading, noteMediaDoorBytes,
  onMediaDoorChange, MEDIA_DOOR_RETRY_MS, type MediaDoorState,
} from '../../lib/mediaDoor';
import {
  GALLERY_VERDICTS, galleryVerdictWord, markFor, NO_MARK,
  type AskItem, type AskMark, type AskMarks, type AskQuestion,
  type GalleryVerdict,
} from '../../lib/ask';
import {
  ASK_LABELS, ASK_SENTENCES, roundProgress, shotDims, shotWhere,
  tallySentence, tilesDroppedSentence,
} from '../../lib/askWords';
import css from './AskCard.module.css';
import { pressPlay } from '../../lib/filmPlay';

/** Where the door stands right now, for this window. */
export interface DoorReading {
  state: MediaDoorState;
  origin: string | null;
  /** How many times the forward has healed under this window, from
   *  `mediaDoorEpoch`. Zero on a door that never dropped. */
  epoch: number;
  /** HIS OWN CACHE BREAKER, taken fresh when he presses reload. It exists
   *  because a forget moves no epoch, so forgetting the held answer on its own
   *  hands the tiles the SAME addresses the browser has already cached as
   *  broken, which is the failure the reload is meant to cure. Zero until he
   *  presses.
   *
   *  IT IS NOT A COUNT, and that is the fix for Astra's VERDICT-5 item 11: a
   *  per card count restarts at 1 on every remount, and folding the card
   *  unmounts its body, so his second press handed back the first press's
   *  address. See {@link nextBreaker}. Read {@link presses} for how many times
   *  he actually pressed. */
  reload: number;
  /** HOW MANY TIMES HE PRESSED RELOAD ON THIS CARD, which is the human fact
   *  and is what the card reports on itself. Separate from the breaker above
   *  because the breaker has to be unique across remounts and restarts, and a
   *  number that is unique is no longer a number anyone can read. */
  presses: number;
}



let lastBreaker = 0;
function nextBreaker(): number {
  lastBreaker = Math.max(lastBreaker + 1, Date.now());
  return lastBreaker;
}

/**
 * THE DOOR, ASKED ONCE PER WINDOW AND SHARED BY EVERY TILE.
 *
 * It opens in `checking`, which is why a tile draws its waiting words rather
 * than a hole: the answer takes a round trip, and a grid that drew nothing
 * until it arrived would be a card that flickered into existence.
 */
export function useMediaDoor(): DoorReading & { recheck: () => void } {
   
  const [reading, setReading] = useState<DoorReading>(() => {
    const held = heldMediaDoorOrigin();
    return {
      state: held === null ? 'checking' : 'open', origin: held, epoch: mediaDoorEpoch(), reload: 0, presses: 0,
    };
  });
  /* THE PRESS'S OWN BREAKER, kept in a ref so the asking effect never restarts
   * on it: a reload must re-ask the door, not remount the card. Zero until he
   * presses, so a card that has never been reloaded carries a clean address. */
  const reloads = useRef(0);
  /* His presses on THIS card, for the card's own report of itself. */
  const presses = useRef(0);
  const askAgain = useRef<() => void>(() => undefined);
  /* The state the card last drew, read by the asker without restarting it. */
  const drawn = useRef<MediaDoorState>('checking');
  useEffect(() => { drawn.current = reading.state; }, [reading.state]);
  useEffect(() => {
    let live = true;
    const ask = (): void => {
      void mediaDoorReading().then((origin) => {
        if (!live) return;
        const epoch = mediaDoorEpoch();
        /* A SHUT CARD THAT HEARS THE DOOR DRAWS AGAIN AT NEW ADDRESSES
         * (2026-09-25). Every picture it tried while shut may be held by the
         * browser as broken, and the epoch only moves on a heal the watcher
         * saw; so the card takes a fresh breaker of its own, exactly as his
         * press would, and the media is asked for again. */
        if (origin !== null && drawn.current === 'shut') {
          reloads.current = nextBreaker();
          drawn.current = 'open';
        }
        /* AN OPEN DOOR IS KEPT THROUGH ONE EMPTY ANSWER (2026-09-25). The
         * watcher withdraws the origin for a moment while it reopens a
         * forward, and a card that turned shut on that moment blanked every
         * picture he was looking at to "The picture door is not open here
         * yet". The tiles already on the card keep their addresses; the next
         * origin the watcher publishes redraws them. A reload he pressed
         * starts from `checking`, so his own press still gets a true answer. */
        setReading((was) => {
          if (origin === null && was.state === 'open') return was;
          return origin === null
            ? { state: 'shut', origin: null, epoch, reload: reloads.current, presses: presses.current }
            : { state: 'open', origin, epoch, reload: reloads.current, presses: presses.current };
        });
      });
    };
    askAgain.current = ask;
    ask();
    /* ASK AGAIN WHEN THE FORWARD MOVES. The first read is held for the session
     * while the door is open, which is right for a stable forward and wrong
     * for one the watcher has withdrawn and reopened: a card mounted before
     * the drop would keep its old answer and never draw again. The tile's own
     * retry ladder covers a blink of a few seconds; this covers the drop that
     * outlives it, and the epoch it carries is what makes the redrawn
     * addresses new to the browser. */
    const stop = onMediaDoorChange(ask);
    return () => { live = false; stop(); };
  }, []);
  /* A SHUT CARD ASKS AGAIN BY ITSELF. It used to wait for the forward to move
   * or for his press, so one slow answer left the card shut for as long as he
   * looked at it. The shared reading is held for MEDIA_DOOR_RETRY_MS, so this
   * costs one /health per window, not one per card. */
  useEffect(() => {
    if (reading.state !== 'shut') return undefined;
    const timer = window.setTimeout(() => { askAgain.current(); }, MEDIA_DOOR_RETRY_MS + 500);
    return () => { window.clearTimeout(timer); };
  }, [reading]);
  

  const recheck = useCallback((): void => {
    forgetMediaDoorAnswer();
    reloads.current = nextBreaker();
    presses.current += 1;
    setReading((was) => ({
      ...was, state: 'checking', reload: reloads.current, presses: presses.current,
    }));
    askAgain.current();
  }, []);
  return { ...reading, recheck };
}

 
function refusalWords(item: AskItem, door: MediaDoorState): string | undefined {
  /* A PIECE OF WRITING SAYS WRITING, never picture (2026-10-12). */
  if (item.kind === 'text') {
    if (item.refusal === 'unnamed') return ASK_SENTENCES.textUnnamed;
    if (item.refusal === 'unservable') return ASK_SENTENCES.textUnservable;
    if (door === 'shut') return ASK_SENTENCES.textDoorShut;
    return undefined;
  }
  /* A LIVE PAGE SAYS WHAT A PICTURE SAYS (15 Oct 2026, ask c6b0f7): it comes
     through the same picture door, and the brief adds no words for its
     refusals, so these sentences stand for it as written. */
  if (item.refusal === 'unnamed') return ASK_SENTENCES.tileUnnamed;
  if (item.refusal === 'unservable') return ASK_SENTENCES.tileUnservable;
  if (door === 'shut') return ASK_SENTENCES.doorShut;
  return undefined;
}

/** The caption, in words. The lane's alt, or the tile's own name where the note
 *  wrote none: a picture with no words at all is a picture a screen reader
 *  cannot announce and a reply cannot be checked against. */
function captionOf(item: AskItem): string {
  return item.alt.trim() === '' ? item.id : item.alt;
}



function shotMeta(item: AskItem): { name: string; where: string | null } {
  return {
    name: item.sha256 === '' ? item.id : item.sha256.slice(0, 8),
    where: shotWhere(item.media),
  };
}

/** THE HEAL'S CACHE BREAKER, or nothing: lib/mediaDoor `healedAddress`. The
 *  browser remembers a failed picture by its address, so after a drop the same
 *  address draws the same broken mark for ever; a query naming the heal makes
 *  it a new request. On a door that never dropped the epoch is zero and the
 *  address is untouched. */
const healed = healedAddress;

/** One tile of the grid: the thumbnail through the door, or words. Exported
 *  for the tests that hold the contact sheet's sound tile to no address. */
export function tileFor(item: AskItem, door: DoorReading): MediaItem {
  const { origin, epoch, reload } = door;
  const held = { id: item.id, alt: captionOf(item), w: item.w, h: item.h, kind: item.kind };
  const words = refusalWords(item, door.state);
  if (words !== undefined) return { ...held, error: words };
  if (origin === null) return held;
  /* A PIECE OF WRITING IS THE FILE ITSELF AND NOTHING ELSE (2026-10-12). It has
     no thumbnail, as a sound has none, and its `src` is the door's `/m` address
     for the bytes, which the tile FETCHES as text rather than hands to an
     element. The stage and the eval screen's hero use the same address. */
  if (item.kind === 'text') {
    const piece = healed(mediaAddress(origin, 'm', item.sha256), epoch, reload);
    return piece === null ? { ...held, error: ASK_SENTENCES.textUnservable } : { ...held, src: piece };
  }
  

  if (item.kind === 'page') {
    const page = healed(mediaAddress(origin, 'm', item.sha256), epoch, reload);
    return page === null ? { ...held, error: ASK_SENTENCES.tileUnservable } : { ...held, src: page };
  }
  /* A SOUND HAS NO THUMBNAIL AND NEVER WILL. The door's own indexer skips an
     absent thumb field, so /t for an audio item 404s by design rather than by
     fault. Asking for one and drawing the failure would put a broken picture
     in the contact sheet; the tile draws its own mark and its play control
     from the kind instead. */
  if (item.kind === 'audio') return held;
  

  if (item.kind === 'video') {
    const film = healed(mediaAddress(origin, 'm', item.sha256), epoch, reload);
    if (film === null) return { ...held, error: ASK_SENTENCES.tileUnservable };
    const still = healed(mediaAddress(origin, 't', item.thumbSha256), epoch, reload);
    return { ...held, src: film, ...(still === null ? {} : { poster: still }) };
  }
  const src = healed(mediaAddress(origin, 't', item.thumbSha256), epoch, reload);
  return src === null ? { ...held, error: ASK_SENTENCES.tileUnservable } : { ...held, src };
}

/** THE STRIP'S SMALL PICTURE, or none. The thumb's own address, for the reason
 *  `tileFor` gives: the door's index is keyed on the hash of the thumb file, so
 *  a poster sha a sidecar merely claims is in no index and would 404. A sound
 *  has no thumbnail and never will, so the strip draws its caption instead. */
export function posterFor(item: AskItem, door: DoorReading): string | null {
  /* A LIVE PAGE HAS NO SMALL PICTURE EITHER (15 Oct 2026): its cell draws its caption, as a sound's does. */
  if (door.origin === null || item.kind === 'audio' || item.kind === 'text' || item.kind === 'page') return null;
  return healed(mediaAddress(door.origin, 't', item.thumbSha256), door.epoch, door.reload);
}



const STRIP_RETRY_MS = [2500, 12000] as const;

/** WHAT A STRIP CELL DRAWS INSTEAD OF WORDS, where its caller asks for no
 *  words at all: while the picture is `loading`, and once it is `gone` after
 *  the retries. The eval screen passes one (2026-09-30). */
export type StripPlaceholder = (state: 'loading' | 'gone') => JSX.Element;

export function StripPoster({ src, words, placeholder }: {
  src: string;
  words: string;
  /** No words in the cell, ever: this draws while the picture loads, and after
   *  it gave up. The card's own strip passes none and keeps its caption. */
  placeholder?: StripPlaceholder;
}): JSX.Element {
  const [attempt, setAttempt] = useState(0);
  const [landed, setLanded] = useState(false);
  useEffect(() => { setAttempt(0); setLanded(false); }, [src]);
  if (attempt > STRIP_RETRY_MS.length) {
    if (placeholder !== undefined) return placeholder('gone');
    return <span className={css.stripWords} data-gallery-strip-words="">{words}</span>;
  }
  const address = attempt === 0 ? src : `${src}${src.includes('?') ? '&' : '?'}retry=${attempt}`;
  const picture = (
    <img
      className={css.stripImg}
      decoding="async"
      src={address}
      alt=""
      draggable={false}
      data-gallery-strip-attempt={attempt}
      data-gallery-strip-landed={landed ? 'yes' : 'no'}
      onLoad={() => { setLanded(true); noteMediaDoorBytes(); }}
      onError={() => {
        const wait = STRIP_RETRY_MS[attempt];
        if (wait === undefined) { setAttempt(attempt + 1); return; }
        window.setTimeout(() => setAttempt((now) => (now === attempt ? now + 1 : now)), wait);
      }}
    />
  );
  if (placeholder === undefined) return picture;
  /* THE PLACEHOLDER LIES OVER THE PICTURE UNTIL EVERY BYTE IS IN, and then
     goes, so the cell never shows a half drawn picture or any words. */
  return (
    <>
      {picture}
      {!landed && placeholder('loading')}
    </>
  );
}

/** THE DOOR'S ADDRESS FOR THE FILE ITSELF, which is what a download of it
 *  fetches, or null while the door is shut. It is the same `/m/<sha256>` the
 *  lightbox draws: the door is the only way bytes reach this app, and the
 *  reveal control is not allowed a second route to them. */
export function doorFile(item: AskItem, origin: string | null): string | null {
  return origin === null ? null : mediaAddress(origin, 'm', item.sha256);
}

/** WHAT THE FURNITURE UNDER THE FILM COSTS, in pixels: the caption, the quiet
 *  sha line, the gap, the two big keys and the strip. Measured in a real engine
 *  rather than guessed, by tests/stageLayout.bench.test.ts. */
const STAGE_FURNITURE = 210;



function stageWidth(item: AskItem): string {
  const ratio = item.w > 0 && item.h > 0 ? item.w / item.h : 16 / 9;
  const cap = ratio >= 1 ? '560px' : '320px';
  return `min(100%, ${cap}, calc((100vh - ${STAGE_FURNITURE}px) * ${ratio.toFixed(4)}))`;
}

/**
 * ONE FRAME OF THE LIGHTBOX'S SET, with the compare source that belongs to it.
 *
 * The full picture is `/m/<sha256>` and the thumbnail is never enlarged into
 * it: a 480 wide thumbnail blown up to the window is exactly the picture nobody
 * can judge a mark on. The compare hangs on the frame rather than on the
 * lightbox, which is rule three's second half; nothing draws it this round and
 * the wipe is phase two's, but a set whose frames each carry their own source
 * is the shape that makes the flip a drawing job rather than a plumbing one.
 */
function frameFor(item: AskItem, origin: string): MediaItem {
  const src = mediaAddress(origin, 'm', item.sha256);
  const compareSrc = item.compareSha256 === null
    ? null
    : mediaAddress(origin, 'm', item.compareSha256);
  /* THE POSTER IS THE STILL THE FRAME DRAWS BEFORE THE FILM IS ASKED FOR, and
     it is the thumb's own address because that is the hash the door's index is
     keyed on: index_one hashes the thumb itself, so a poster sha a sidecar
     merely claims is in no index. Ten films arrive as ten posters, about 550 KB,
     instead of about 300 MB of film nobody asked to see yet. */
  const poster = item.kind === 'video' ? mediaAddress(origin, 't', item.thumbSha256) : null;
  return {
    id: item.id,
    alt: captionOf(item),
    w: item.w,
    h: item.h,
    kind: item.kind,
    /* WHERE THIS FILE ACTUALLY LIVES, so the lightbox can offer the same one
       press the tile does. The lightbox is handed a SET and nothing wider
       (rule three), so the path has to ride on the frame; a lightbox that went
       looking for the round it came from would be the lightbox that walks the
       estate. */
    sourcePath: item.media,
    /* CARRIED SO THE BIG VIEW CAN DRAW ITS TRACK BEFORE THE ELEMENT LOADS.
       Without it the lightbox says "the length is not known yet" for the first
       moment of every clip he opens, which is true and useless. */
    duration: item.duration,
    ...(poster === null ? {} : { poster }),
    ...(src === null ? { error: ASK_SENTENCES.tileUnservable } : { src, downloadUrl: src }),
    ...(compareSrc === null ? {} : {
      compare: { id: `${item.id} beside`, alt: ASK_LABELS.tileCompare, src: compareSrc },
    }),
  };
}

export interface GalleryQuestionProps {
  question: AskQuestion;
  marks: AskMarks;
  /** One tile's mark, changed. The card holds the state, because the card owns
   *  the reply and a grid holding its own answers would be a second place the
   *  send door had to ask. */
  onMark: (itemId: string, change: Partial<AskMark>) => void;
  /** Whether this round has been stepped out of. */
  skipped: boolean;
  

  onSkip: () => void;
  /** Where the round is drawn: the inbox card, or a review tab of its own,
   *  where every round is staged and the verdict stands beside the media. */
  layout?: 'card' | 'tab';
  /** Open this review in its own tab. Absent where it already is one. */
  onOpenTab?: () => void;
  

  target?: ReplyTarget;
}

/** THE STAGE'S OWN MEASURE (2026-09-25): the frame is as large as the pane
 *  allows with everything that must be seen beside it. See lib/stageFit. */
function useStageFit(
  ratio: number,
  layout: 'card' | 'tab',
  refs: {
    gallery: RefObject<HTMLDivElement>;
    row: RefObject<HTMLDivElement>;
    media: RefObject<HTMLDivElement>;
    keys: RefObject<HTMLDivElement>;
  },
): { fit: StageFit | null; tight: boolean } {
  const [fit, setFit] = useState<StageFit | null>(null);
  const [tight, setTight] = useState(false);
  const unfolded = useRef(0);
  const measure = useCallback((): void => {
    const gallery = refs.gallery.current;
    const row = refs.row.current;
    const media = refs.media.current;
    if (gallery === null || row === null || media === null) return;
    const pane = scrollingPane(gallery);
    if (pane === null) { setFit((was) => (was === null ? was : null)); return; }
    /* WHAT MUST BE SEEN WITH THE FRAME: THE WHOLE CARD, header to send, on the
     * card exactly as in a tab. Until 2026-09-25 13:xxZ the card paid only for
     * the gallery's own rail, caption and keys, so a round with a title, a text
     * question and the send door under it measured 1367 tall in a 778 pane on
     * the hub (the Initech card). The card is the unit he reads, so the card is
     * what fits. See stageFurniture for how the stage's own parts are paid. */
    /* AND IN THE INBOX THE UNIT IS THE MESSAGE ROW (hub press 2026-09-25 18:52Z,
     * receipt ~/scratch/dmux/press-card3-20260925/RECEIPT.md). The card sits in
     * a row under the row's own head (the question, its subtitle, the note's
     * line), and the list that scrolls is the pane less its bar and search. The
     * card alone measured 762 of a 778 group while the row ran its send door 105
     * past the list, so the fit pays for the whole row wherever there is one. A
     * card in a tab has no row and is paid for as before. */
    const card = gallery.closest<HTMLElement>('[data-answer-row]')
      ?? gallery.closest<HTMLElement>('[data-ask-card]') ?? gallery;
    const stage = row.parentElement ?? row;
    const side = stage.querySelector<HTMLElement>('[data-gallery-stage-side]');
    const sideBox = side === null || row.contains(side) ? null : side.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    /* THE COLUMN BESIDE THE FRAME IS COUNTED TOO (2026-09-25 16:4xZ press):
     * caption to the foot of the strip, which stands under it in that column. */
    const beside = sideBox !== null && sideBox.top < rowBox.bottom - 1;
    const strip = beside ? stage.querySelector<HTMLElement>(':scope > [data-gallery-strip]') : null;
    const column = beside && sideBox !== null
      ? Math.max(sideBox.bottom, strip?.getBoundingClientRect().bottom ?? sideBox.bottom) - sideBox.top
      : 0;
    const furniture = stageFurniture({
      card: card.getBoundingClientRect(),
      stage: stage.getBoundingClientRect(),
      row: rowBox,
      side: sideBox,
      column: beside ? { height: column } : null,
    });
    const next = fitStage({ pane: pane.clientHeight, furniture, width: media.clientWidth, ratio });
    setFit((was) => (
      was !== null && next !== null && was.width === next.width && was.height === next.height ? was : next
    ));
    /* FOLD THE COLUMN'S DOORS while the column runs past the room, and open
     * them again only once the room would hold the column UNFOLDED, which is
     * the height remembered when it folded; judging by the folded column would
     * fold and unfold on every measure. */
    const room = pane.clientHeight - furniture - STAGE_GUTTER;
    if (!beside) {
      unfolded.current = 0;
      setTight(false);
    } else if (unfolded.current === 0) {
      if (columnOverrun({ pane: pane.clientHeight, furniture, column }) > 0) {
        unfolded.current = column;
        setTight(true);
      }
    } else if (room >= unfolded.current) {
      unfolded.current = 0;
      setTight(false);
    }
  }, [ratio, layout, refs.gallery, refs.row, refs.media, refs.keys]);
  useLayoutEffect(() => { measure(); });
  useEffect(() => {
    if (typeof ResizeObserver !== 'function') return undefined;
    const gallery = refs.gallery.current;
    const pane = scrollingPane(gallery);
    const watch = new ResizeObserver(() => { measure(); });
    if (pane !== null) watch.observe(pane);
    if (gallery !== null) watch.observe(gallery);
    /* The card too, or the row that holds it: a text answer that grows under the round moves the send door. */
    const card = gallery?.closest<HTMLElement>('[data-answer-row]')
      ?? gallery?.closest<HTMLElement>('[data-ask-card]') ?? null;
    if (card !== null && card !== gallery) watch.observe(card);
    return () => { watch.disconnect(); };
  }, [measure, refs.gallery]);
  return { fit, tight };
}



export function stageTileFor(item: AskItem, door: DoorReading): MediaItem {
  const tile = tileFor(item, door);
  /* A LIVE PAGE'S LARGE VIEW frames the page from the tile's own `/m` address,
     and has no thumbnail to stand under it (15 Oct 2026). */
  if (item.kind === 'page') return tile;
  if (item.kind === 'audio') {
    if (tile.error !== undefined || door.origin === null) return tile;
    const sound = healed(mediaAddress(door.origin, 'm', item.sha256), door.epoch, door.reload);
    return sound === null ? { ...tile, error: ASK_SENTENCES.tileUnservable } : { ...tile, src: sound };
  }
  if (item.kind !== 'image' || tile.src === undefined || door.origin === null) return tile;
  const full = healed(mediaAddress(door.origin, 'm', item.sha256), door.epoch, door.reload);
  return full === null ? tile : { ...tile, src: full, poster: tile.src };
}

/** The rail's reload key says what it loads (2026-10-12): a round of writing has no pictures, and on a card of eleven
 *  pairs he would read the wrong word eleven times. */
const RELOAD_PICTURES = 'Load the pictures again';
const RELOAD_WRITING = 'Load the writing again';

export default function GalleryQuestion(
  {
    question, marks, onMark, skipped, onSkip, layout = 'card', onOpenTab, target,
  }: GalleryQuestionProps,
): JSX.Element {
  useIdlePreload(MediaLightbox);
  const door = useMediaDoor();
  const [open, setOpen] = useState<number | null>(null);
  

  const [pageStaged, setPageStaged] = useState(false);
  const [asked, setAsked] = useState<Record<string, boolean>>({});
  const [wanted, setWanted] = useState<string | null>(null);
  const boxes = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const blocks = useRef<(HTMLDivElement | null)[]>([]);
  /* WHICH FILM IS ON THE STAGE. An index into `judgeable` rather than an id,
   * because the strip walks by position and the arrows step by one. */
  const [stageAt, setStageAt] = useState(0);
  const keys = useRef<(HTMLButtonElement | null)[]>([]);

  /* THE NOTE HE ASKED FOR TAKES THE CARET. A fail on the card and N both mean
   * "say something about this frame", and a box that opened without focus would
   * cost a press in the middle of a keys only round. Passive, so the lightbox's
   * own return of focus has already run by the time this asks for it. */
  useEffect(() => {
    if (wanted === null) return;
    boxes.current[wanted]?.focus();
    setWanted(null);
  }, [wanted]);

  /* THE SET THE ARROWS MOVE THROUGH, and there is nothing wider to reach. Only
   * tiles that can actually be drawn are in it: a lightbox frame with no bytes
   * behind it is a black window the operator has to escape from. A live page is
   * never in it: the lightbox draws pictures and films, and a page's large view
   * is the stage (15 Oct 2026). */
  const origin = door.state === 'open' ? door.origin : null;
  

  const sounds = question.items.filter((item) => item.kind === 'audio');
  const visual = sounds.length === 0 ? question.items : question.items.filter((item) => item.kind !== 'audio');
  const shown = origin === null
    ? []
    : visual.filter((item) => item.refusal === null && item.kind !== 'text' && item.kind !== 'page');
  const frames = origin === null ? [] : shown.map((item) => frameFor(item, origin));

  const openNote = (id: string): void => {
    setAsked((was) => ({ ...was, [id]: true }));
    setWanted(id);
    /* A NOTE IS TYPED ON THE CARD, not over the picture. The lightbox fills the
     * window and has no box in it, so N and R bring him back to the tile whose
     * note he asked for, with the caret already in it. */
    setOpen(null);
  };

  const setVerdict = (item: AskItem, word: GalleryVerdict): void => {
    if (item.refusal !== null) return;
    const held = markFor(marks, question.id, item.id).verdict;
    const next = held === word ? null : word;
    onMark(item.id, { verdict: next });
    

    if (next === 'Fail' && open === null) openNote(item.id);
  };

  /* EVERY TILE THAT CAN BE JUDGED, door or no door. `shown` is empty while the
   * door is shut because the LIGHTBOX must not open onto frames with no bytes
   * behind them; the stage has no such problem, because its tile draws the
   * door's own words in place of the picture and he can still read the round. */
  const judgeable = question.items.filter((item) => item.refusal === null);
  /* THE STAGE'S OWN SET: what it can hold, which is every judgeable tile but a sound (a sound is a row). The rail's
   * cells and the tally still count every tile of the round. */
  const stageable = sounds.length === 0 ? judgeable : judgeable.filter((item) => item.kind !== 'audio');
  const onStage = stageable[Math.min(stageAt, stageable.length - 1)];

  /* THE NEXT ONE HE HAS NOT JUDGED, wrapping once. Null when there is none,
   * which is the state the tally names. Wrapping matters because he does not
   * judge in order: he can jump to the fourth from the strip, pass it, and the
   * loop should carry him back to the first he skipped rather than stopping. */
  /* A ROUND IS STAGED WHEN ANYTHING IN IT HAS A DURATION. This is the only
   * predicate that chooses between the two shapes, so there is one place to
   * read and one place to change. */
  /* IN A TAB EVERY ROUND IS STAGED, stills included: the tab is where he
   * reviews one thing large with its verdict beside it (2026-09-25). */
  /* A ROUND OF WRITING IS NEVER STAGED (2026-10-12): the stage is one large
   * picture or film with a strip of posters, and a piece of writing has neither.
   * It draws in the grid, where two pieces stand side by side. */
  const writing = question.items.some((item) => item.kind === 'text');
  /* A ROUND OF LIVE PAGES OPENS AS A GRID OF TILES, each the page itself at its
   * real layout, and one press on a tile stages it (15 Oct 2026). */
  /* A SOUND NO LONGER STAGES A ROUND (ask 8bbbe5): a film does, and the sounds beside it are rows under the stage. */
  const staged = !writing && visual.length > 0 && (layout === 'tab' || pageStaged || visual.some(
    (item) => item.kind === 'video',
  ));
  const openPage = (item: AskItem): void => {
    const at = stageable.indexOf(item);
    if (at >= 0) setStageAt(at);
    setPageStaged(true);
  };

  const nextUnjudged = (from: number): number | null => {
    for (let step = 1; step <= stageable.length; step += 1) {
      const at = (from + step) % stageable.length;
      const item = stageable[at];
      if (item !== undefined && markFor(marks, question.id, item.id).verdict === null) return at;
    }
    return null;
  };

  /**
   * ESCAPE PUTS THE LINE AWAY AND KEEPS WHAT HE TYPED.
   *
   * An EMPTY line closes, because one opened by a mis-hit should not sit there
   * demanding something. A line WITH WORDS IN IT stays open and only loses the
   * caret, because those words are already part of his reply: hiding them would
   * be the card deciding he did not mean them, and he would have no way to see
   * what he had said about that frame before sending.
   *
   * The event is stopped here rather than allowed to travel. Escape closes the
   * lightbox and the card above it, and a man putting a sentence away should
   * not lose the round he is judging.
   */
  const closeNote = (
    event: ReactKeyboardEvent<HTMLTextAreaElement>, id: string,
  ): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (markFor(marks, question.id, id).note === '') {
      setAsked((was) => ({ ...was, [id]: false }));
    }
    event.currentTarget.blur();
  };

  const judge = (item: AskItem, verdict: MediaVerdict): void => {
    const word = galleryVerdictWord(verdict);
    if (word === null) {
      /* N IS NOT A VERDICT. It opens the box; the grammar carries two words
       * and a third invented here would reach the lane as one of his notes. */
      openNote(item.id);
      return;
    }
    setVerdict(item, word);
  };

  

  const stageJudge = (item: AskItem, word: GalleryVerdict): void => {
    const held = markFor(marks, question.id, item.id).verdict;
    setVerdict(item, word);
    if (held === word) return;
    if (word === 'Fail') return;
    const next = nextUnjudged(stageAt);
    if (next !== null) setStageAt(next);
  };

  const focusTile = (at: number): void => {
    const block = blocks.current[stepIndex(at, 0, visual.length)];
    block?.querySelector<HTMLElement>('[data-media-open], [data-gallery-verdict]')?.focus();
  };

  /**
   * THE KEYS, IN THE GRID, from the one map every surface reads.
   *
   * P, F, R and N judge the tile the caret is on. The arrows walk the row.
   * ENTER IS LEFT TO THE TILE ITSELF: the tile is a button, Enter presses it,
   * and the press opens the lightbox, which is what "Enter fills the window"
   * means where the window is not filled yet. Handling it here as well would
   * open it twice, and a Note control under the caret would open a picture
   * instead of a box.
   *
   * A BOX UNDER THE CARET KEEPS EVERY KEY. The letters are his note, not his
   * verdict, and a card that judged a frame because he typed the word "pass"
   * into a sentence would be unusable.
   */
  const onKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>, item: AskItem, index: number,
  ): void => {
    const tag = (event.target as HTMLElement | null)?.tagName ?? '';
    if (tag === 'TEXTAREA' || tag === 'INPUT') return;
    const action = mediaKeyAction(event.key, { verdicts: true });
    if (action === null) return;
    if (action.kind === 'verdict') {
      if (item.refusal !== null) return;
      event.preventDefault();
      event.stopPropagation();
      judge(item, action.verdict);
      return;
    }
    if (action.kind === 'step') {
      event.preventDefault();
      event.stopPropagation();
      focusTile(index + action.step);
    }
  };

  

  const stageKeys = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const tag = (event.target as HTMLElement | null)?.tagName ?? '';
    if (tag === 'TEXTAREA' || tag === 'INPUT') return;
    if (onStage === undefined) return;
    const action = mediaKeyAction(event.key, { verdicts: true });
    if (action === null) return;
    /* A BUTTON OR THE FILM UNDER THE CARET KEEPS ITS OWN SPACE AND ENTER, and
     * Escape travels on to whatever closes. */
    if (action.kind === 'close') return;
    if ((action.kind === 'size' || action.kind === 'fill') && (tag === 'BUTTON' || tag === 'VIDEO' || tag === 'AUDIO')) return;
    event.preventDefault();
    event.stopPropagation();
    if (action.kind === 'verdict') {
      const word = galleryVerdictWord(action.verdict);
      if (word === null) { openNote(onStage.id); return; }
      stageJudge(onStage, word);
      return;
    }
    if (action.kind === 'step') {
      setStageAt(stepIndex(stageAt, action.step, stageable.length));
      return;
    }
    /* SPACE PLAYS AND PAUSES THE FILM OR THE SOUND ON THE STAGE, ENTER OPENS
     * IT FULL SIZE. */
    if (action.kind === 'size') {
      const film = stageRef.current?.querySelector<HTMLMediaElement>('video[src], audio[src]');
      if (film !== null && film !== undefined) {
        if (film.paused) pressPlay(film);
        else film.pause?.();
      }
      return;
    }
    if (action.kind === 'fill' && stageOpen >= 0) setOpen(stageOpen);
  };

  /* THE TALLY'S TWO NUMBERS, and the state that says the loop has ended.
   * Counted off the marks rather than tracked, because a verdict can be taken
   * back from the strip at any moment and a counter would then be a second
   * truth about the same round. */
  const passed = judgeable.filter(
    (item) => markFor(marks, question.id, item.id).verdict === 'Pass',
  ).length;
  const failed = judgeable.filter(
    (item) => markFor(marks, question.id, item.id).verdict === 'Fail',
  ).length;
  const done = judgeable.length > 0 && passed + failed === judgeable.length;
  /* HOW MANY OF THE ROUND HE HAS ANSWERED, for the rail's count and its cells.
     Counted off the marks for the reason the tally is: a verdict can be taken
     back at any moment and a counter would be a second truth. */
  const picked = passed + failed;

  /* WHAT THE STAGE IS DRAWING RIGHT NOW. Read once here rather than four times
   * in the markup, and guarded, because `onStage` is undefined for a round
   * whose every frame was refused. */
  const stageMark = onStage === undefined
    ? NO_MARK
    : markFor(marks, question.id, onStage.id);
  const stageNoteOn = onStage !== undefined
    && (asked[onStage.id] === true || stageMark.note !== '');
  /* THE LIGHTBOX INDEX FOR THE FRAME ON THE STAGE, or -1 when the door is shut
   * and there is nothing to open. `shown` is the lightbox's own set. */
  const stageOpen = onStage === undefined ? -1 : shown.indexOf(onStage);
  /* The stage's size chip and meta line, from the same two readers an image tile uses. */
  const stageDims = onStage === undefined ? null : shotDims(onStage.w, onStage.h);
  const stageMeta = onStage === undefined ? { name: '', where: null } : shotMeta(onStage);

  /* THE STAGE'S MEASURE AND ITS PREFETCH (2026-09-25). */
  const galleryRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const mediaRef = useRef<HTMLDivElement>(null);
  const keysRef = useRef<HTMLDivElement>(null);
  const stageRatio = onStage !== undefined && onStage.w > 0 && onStage.h > 0 ? onStage.w / onStage.h : 16 / 9;
  const { fit: stageFit, tight: stageTight } = useStageFit(stageRatio, layout, {
    gallery: galleryRef, row: rowRef, media: mediaRef, keys: keysRef,
  });
  

  const preloadSteps = ((): PreloadStep[] => {
    if (door.state !== 'open' || door.origin === null) return [];
    const from = staged ? Math.min(stageAt, Math.max(0, stageable.length - 1)) : 0;
    const order = [...stageable.slice(from), ...stageable.slice(0, from)];
    const steps: PreloadStep[] = [];
    for (const item of order) {
      if (item.kind === 'video') {
        const film = tileFor(item, door).src;
        if (film !== undefined) steps.push({ kind: 'film', address: film });
      } else if (item.kind === 'audio') {
        /* A SOUND IS FETCHED AHEAD THE WAY A FILM IS, into the same cache the
         * stage plays it from, and nothing here ever plays it (2026-09-30). */
        const sound = stageTileFor(item, door).src;
        if (sound !== undefined) steps.push({ kind: 'sound', address: sound });
      } else if (item.kind === 'image') {
        const picture = staged ? stageTileFor(item, door).src : frameFor(item, door.origin).src;
        if (picture !== undefined) steps.push({ kind: 'picture', address: picture });
      }
      /* A PIECE OF WRITING IS READ BY ITS TILE, AND A LIVE PAGE IS FETCHED BY ITS
       * OWN FRAME (15 Oct 2026): neither is a file to hold ahead, so neither
       * makes a step here. */
    }
    return steps;
  })();
  const preloadKey = preloadSteps.map((step) => `${step.kind} ${step.address}`).join('\n');
  useEffect(() => {
    if (preloadKey === '') return undefined;
    return preloadInOrder(preloadKey.split('\n').map((line) => {
      const at = line.indexOf(' ');
      return { kind: line.slice(0, at) as PreloadStep['kind'], address: line.slice(at + 1) };
    }));
  }, [preloadKey]);

  /* THE FOLDED DOORS' KEY, and whether it is open. It shuts when the film on
   * the stage changes or the column has room again. */
  const moreRef = useRef<HTMLButtonElement>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreId = `${useId()}-doors`;
  useEffect(() => { setMoreOpen(false); }, [onStage?.id, stageTight]);

  /* THE STAGE'S ONE SET OF DOORS: full size in the viewer, and the one press
   * that puts the file in his Premiere project. They serve the film on the
   * stage only; a strip cell brings its film here rather than carrying doors
   * of its own (2026-09-25). */
  const stageDoors = onStage === undefined ? null : (
    <>
      {stageOpen >= 0 && (
        <button
          type="button"
          className={css.stageDoor}
          data-media-open={onStage.id}
          aria-label={`${ASK_LABELS.stageFullSize}: ${captionOf(onStage)}`}
          onClick={() => setOpen(stageOpen)}
        >
          {ASK_LABELS.stageFullSize}
        </button>
      )}
      <RevealInFinder
        serverPath={onStage.media}
        url={doorFile(onStage, door.origin)}
        caption={captionOf(onStage)}
        surface="stage"
      />
    </>
  );

  /* WHAT STANDS WITH THE FRAME: its words, where it lives, the doors, the two
   * keys and the line a fail invites. Under the frame on the card, beside it in
   * a tab. Drawn once here so the two layouts cannot drift. */
  const side = onStage === undefined ? null : (
    <div className={css.stageSide} data-gallery-stage-side="">
      <p className={css.stageCaption} data-gallery-stage-caption={onStage.id}>
        {captionOf(onStage)}
      </p>
      {
}
      {onStage.kind === 'page' && target !== undefined && (
        <>
          <LivePageLine item={onStage} door={door} target={target} />
          <LiveWords item={onStage} door={door} target={target} className={css.stageWords} answer />
        </>
      )}
      {/* THE IMAGE TILE'S META LINE, name and where, then the size. */}
      {!(onStage.kind === 'page' && target !== undefined) && (
      <p className={`mono ${css.tileMeta}`} data-gallery-quiet={onStage.id}>
        <span data-gallery-name="">{stageMeta.name}</span>
        {stageMeta.where !== null && (
          <>
            <span className={css.metaSep} aria-hidden="true" />
            <span data-gallery-where="">{stageMeta.where}</span>
          </>
        )}
        {stageDims !== null && (
          <>
            <span className={css.metaSep} aria-hidden="true" />
            <span data-gallery-dims={onStage.id}>{stageDims}</span>
          </>
        )}
      </p>
      )}
      {/* THE DOORS: full size in the viewer, and the one press that puts the
          file in his Premiere project. Near the media, never where his hand
          lands for Pass. Full size replaced the "Big" corner, which sat on the
          film's own volume control. */}
      {!stageTight && <div className={css.stageDoors}>{stageDoors}</div>}
          {/* THE TWO BIG KEYS. Big is the word he used and it is the whole
              instruction: this is the control the round is judged with, so it
              is the largest thing under the film rather than a pill the size of
              a caption. */}
          <div
            className={stageTight ? css.stageKeyRow : css.stageKeyPlain}
            onKeyDown={(event) => {
              /* ESCAPE SHUTS THE FOLDED DOORS, from the key or from inside, and
                 hands the caret back to the key; shut, it travels on. */
              if (event.key !== 'Escape' || !moreOpen) return;
              event.stopPropagation();
              setMoreOpen(false);
              moreRef.current?.focus();
            }}
          >
          <div
            ref={keysRef}
            className={css.stageKeys}
            role="group"
            aria-label={`${ASK_LABELS.tileVerdict}: ${captionOf(onStage)}`}
          >
            {GALLERY_VERDICTS.map((word) => (
              <button
                key={word}
                type="button"
                ref={(node) => { keys.current[GALLERY_VERDICTS.indexOf(word)] = node; }}
                /* THE IMAGE TILE'S KEYS, green and red with the dot, since 2026-09-17. They were clay
                   for both words, so a pass and a fail pressed looked the same. `stageKey` only makes
                   them taller, because on the stage they are the largest thing under the film. */
                className={[
                  css.verdictKey, css.stageKey,
                  word === 'Pass' ? css.verdictPass : css.verdictFail,
                  stageMark.verdict === word ? css.verdictOn : '',
                ].join(' ')}
                data-gallery-verdict={onStage.id}
                data-gallery-word={word}
                aria-pressed={stageMark.verdict === word}
                onClick={() => stageJudge(onStage, word)}
              >
                <span className={css.dot} aria-hidden="true" />
                {word}
              </button>
            ))}
          </div>
          {/* FOLDED, THE DOORS WAIT BEHIND ONE KEY BESIDE PASS AND FAIL: while the
              column would run past his pane, the row of doors is the height it
              gives back. The doors keep their own names inside. */}
          {stageTight && (
            <button
              type="button"
              ref={moreRef}
              className={`${css.stageDoor} ${css.stageMoreKey}`}
              data-gallery-stage-more={onStage.id}
              aria-label={`${ASK_LABELS.stageMore}: ${captionOf(onStage)}`}
              aria-expanded={moreOpen}
              aria-controls={moreId}
              onClick={() => setMoreOpen((was) => !was)}
            >
              {ASK_LABELS.stageMore}
            </button>
          )}
          {stageTight && moreOpen && (
            <div
              id={moreId}
              className={css.stageMoreDoors}
              role="group"
              aria-label={`${ASK_LABELS.stageMore}: ${captionOf(onStage)}`}
              data-gallery-stage-more-doors={onStage.id}
            >
              {stageDoors}
            </div>
          )}
          </div>
          {stageNoteOn && (
            <textarea
              ref={(node) => { boxes.current[onStage.id] = node; }}
              className={css.stageNoteBox}
              /* THREE ROWS AND IT GROWS, which is the opposite of the tile's
                 one line, and deliberately so. On a tile the line must not
                 grow, because growing pushes the row of tiles beneath it down
                 while he types. The stage has nothing beneath it but the strip,
                 so here the box can be the size of the thing he actually
                 writes. He put 263 words through a one line box on 6 September
                 and could not read his own sentence back. */
              rows={3}
              value={stageMark.note}
              placeholder={stageMark.verdict === 'Fail' ? ASK_LABELS.tileNotePlaceholder : ''}
              aria-label={`${ASK_LABELS.evalNotes}: ${captionOf(onStage)}`}
              data-gallery-note={onStage.id}
              onChange={(event) => onMark(onStage.id, { note: event.target.value })}
              onKeyDown={(event) => closeNote(event, onStage.id)}
            />
          )}
    </div>
  );

  return (
    <div
      ref={galleryRef}
      className={`${css.gallery} ${layout === 'tab' ? css.galleryTab : ''}`}
      data-ask-gallery={question.id}
      data-gallery-door={door.state}
      data-gallery-count={String(question.items.length)}
      data-gallery-reloaded={String(door.presses)}
    >
      {
}
      {
}
      {visual.length > 0 && (
      <div className={css.rail} data-gallery-rail="">
        <span className={css.railEyebrow}>EVAL</span>
        {/* ONE CELL PER SHOT, COLOURED BY ITS VERDICT. It is the round at a
            glance: how many there are, how many are answered, and which way.
            Cells are drawn for the judgeable shots only, because a tile the
            door refused is a tile he is never asked about, and a grey cell that
            can never change colour would read as work left to do. */}
        <span className={css.cells} data-gallery-cells={String(judgeable.length)}>
          {judgeable.map((item) => {
            const said = markFor(marks, question.id, item.id).verdict;
            const tone = said === 'Pass' ? css.cellPass : said === 'Fail' ? css.cellFail : '';
            return (
              <i
                key={item.id}
                className={`${css.cellMark} ${tone}`}
                data-gallery-cell={item.id}
                data-gallery-cell-mark={said ?? ''}
              />
            );
          })}
        </span>
        <span className={css.progress} data-gallery-progress="">
          {roundProgress(picked, judgeable.length)}
        </span>
        <div className={css.railTools}>
          {
}
          {door.state !== 'checking' && (
            <button
              type="button"
              className={css.ghost}
              data-gallery-reload=""
              onClick={door.recheck}
            >
              <span className={css.ghostMark} aria-hidden="true">↻</span>
              {writing ? RELOAD_WRITING : RELOAD_PICTURES}
            </button>
          )}
          {door.state === 'checking' && door.presses > 0 && (
            <span className={`${css.ghost} ${css.ghostSpin}`} data-gallery-reloading="">
              <span className={css.ghostMark} aria-hidden="true">↻</span>
              {writing ? RELOAD_WRITING : RELOAD_PICTURES}
            </span>
          )}
          {
}
          {onOpenTab !== undefined && (
            <button
              type="button"
              className={css.ghost}
              data-gallery-open-tab={question.id}
              onClick={onOpenTab}
            >
              {ASK_LABELS.openInTab}
            </button>
          )}
          <button
            type="button"
            className={css.railSkip}
            data-ask-skip={question.id}
            data-gallery-skip={question.id}
            aria-pressed={skipped}
            onClick={onSkip}
          >
            {skipped ? ASK_LABELS.skipped : ASK_LABELS.skip}
          </button>
        </div>
      </div>
      )}
      {staged && onStage !== undefined && (
        

        <div
          ref={stageRef}
          className={`${css.stage} ${layout === 'tab' ? css.stageTab : ''}`}
          data-gallery-stage={onStage.id}
          data-gallery-layout={layout}
          data-gallery-stage-tight={stageTight ? '' : undefined}
          tabIndex={-1}
          onKeyDown={stageKeys}
        >
          <div ref={rowRef} className={css.stageRow}>
            <div ref={mediaRef} className={css.stageMedia}>
              <div
                className={css.stageFrame}
                data-gallery-stage-frame=""
                style={stageFit === null
                  ? { maxWidth: stageWidth(onStage) }
                  : { width: `${stageFit.width}px`, height: `${stageFit.height}px` }}
              >
                {onStage.kind === 'page' && stageTileFor(onStage, door).error === undefined ? (
                  /* THE LARGE VIEW OF A LIVE PAGE: the page itself, fully usable,
                     at its design size where it fits, else fit to the stage
                     keeping its proportions (15 Oct 2026). */
                  <LivePageFrame item={onStage} door={door} surface="stage" />
                ) : (
                  <MediaTile
                    item={stageTileFor(onStage, door)}
                    surface="stage"
                    ahead
                  />
                )}
                {
}
                <button
                  type="button"
                  className={`${css.stageArrow} ${css.stageArrowPrev}`}
                  data-gallery-stage-step="-1"
                  aria-label={ASK_LABELS.stagePrev}
                  disabled={stageAt <= 0}
                  onClick={() => setStageAt(stepIndex(stageAt, -1, stageable.length))}
                >
                  ‹
                </button>
                <button
                  type="button"
                  className={`${css.stageArrow} ${css.stageArrowNext}`}
                  data-gallery-stage-step="1"
                  aria-label={ASK_LABELS.stageNext}
                  disabled={stageAt >= stageable.length - 1}
                  onClick={() => setStageAt(stepIndex(stageAt, 1, stageable.length))}
                >
                  ›
                </button>
                {/* THE VERDICT CHIP AN IMAGE TILE WEARS, since 2026-09-17: "Video
                    evals need to raised to the standards of image evals." Top left,
                    clear of the film's own controls. */}
                {stageMark.verdict !== null && (
                  <span
                    className={`mono ${css.chip} ${css.stageChip} ${stageMark.verdict === 'Pass' ? css.chipPass : css.chipFail}`}
                    data-gallery-chip={onStage.id}
                  >
                    <span className={css.dot} aria-hidden="true" />
                    {stageMark.verdict}
                  </span>
                )}
              </div>
            </div>
            {layout === 'tab' && side}
          </div>
          {layout !== 'tab' && side}
          {/* THE STRIP: THE WHOLE ROUND, SMALL, WITH THE CURRENT ONE LIT.
              It is how he knows a round of six is six, which one he is on, and
              what he has already said about the others without leaving the one
              in front of him. */}
          <div
            className={css.strip}
            role="group"
            aria-label={ASK_LABELS.stageStrip}
            data-gallery-strip=""
          >
            {stageable.map((item, index) => {
              const said = markFor(marks, question.id, item.id).verdict;
              const poster = posterFor(item, door);
              return (
                /* THE CELL ALONE IN ITS SLOT (2026-09-25). A Finder and a Save
                   under every cell made the strip two rows of doors on the hub
                   press of the Initech card, 289 points past his pane. A press on
                   a cell brings that film to the stage, and the stage carries
                   the one set of doors, so the strip carries none. */
                <span className={css.stripSlot} key={item.id} data-gallery-strip-slot={item.id}>
                  <button
                    type="button"
                    className={`${css.stripCell} ${index === stageAt ? css.stripOn : ''}`}
                    data-gallery-strip-cell={item.id}
                    data-gallery-strip-mark={said ?? ''}
                    aria-current={index === stageAt}
                    aria-label={`${ASK_LABELS.stagePick}: ${captionOf(item)}, ${said ?? ASK_LABELS.stageUnjudged}`}
                    onClick={() => setStageAt(index)}
                  >
                    {poster === null
                      ? <span className={css.stripWords}>{captionOf(item)}</span>
                      : <StripPoster src={poster} words={captionOf(item)} />}
                    {said !== null && (
                      <span
                        className={`mono ${css.stripChip} ${said === 'Pass' ? css.chipPass : css.chipFail}`}
                        data-gallery-strip-chip={item.id}
                      >
                        <span className={css.dot} aria-hidden="true" />
                        {said}
                      </span>
                    )}
                  </button>
                </span>
              );
            })}
          </div>
          {/* THE TALLY, AND IT IS THE END OF THE LOOP HE ASKED FOR.
              It appears only when every judgeable frame carries a verdict, so
              it is an ending rather than a running score. The stage stays up
              under it: a round he has finished is still a round he is allowed
              to change his mind about, and a tally that took the films away
              would make the last press irreversible. */}
          {done && (
            <p className={css.tally} data-gallery-tally={tallySentence(passed, failed)}>
              {tallySentence(passed, failed)}
            </p>
          )}
        </div>
      )}
      {!staged && visual.length > 0 && (
      <div className={`${css.grid} ${writing ? css.gridWriting : ''}`} data-gallery-grid="">
        {visual.map((item, index) => {
          const mark = markFor(marks, question.id, item.id);
          const caption = captionOf(item);
          const judged = item.refusal === null;
          const noteOn = asked[item.id] === true || mark.note !== '';
          const at = shown.indexOf(item);
          /* A PIECE OF WRITING DRAWS NO SIZE, NO NAME LINE AND NO FINDER DOOR
             (2026-10-12). The round is blind: the quiet line is the file's
             hash and its place, and the door names the file. The caption and
             the verdict are all that stand beside the words. */
          const written = item.kind === 'text';
          /* A LIVE PAGE DRAWS THE PAGE ITSELF (15 Oct 2026, ask c6b0f7), and
             under it the quiet line that names its lane, its version and when
             it changed, in place of the hash and the place a picture shows.
             It carries no size chip: nothing may sit over the page. A page the
             door cannot serve draws its words, as any tile does. */
          const tile = tileFor(item, door);
          const live = item.kind === 'page' && tile.error === undefined;
          const lined = item.kind === 'page' && target !== undefined;
          const dims = written || item.kind === 'page' ? null : shotDims(item.w, item.h);
          const meta = shotMeta(item);
          /* THE CARD WEARS THE ANSWER THE MOMENT IT IS GIVEN, which is the whole
             of the board page's own note on itself: the operator can see at a
             glance what is left to do. An unanswered card wears the ring that
             asks. */
          const tone = mark.verdict === 'Pass'
            ? css.shotPass
            : mark.verdict === 'Fail' ? css.shotFail : css.shotUnset;
          return (
            <div
              /* The note's own tile order is stable and never reordered, and a
                 nameless tile has nothing else to be keyed by. */
              key={`${item.id}-${index}`}
              ref={(node) => { blocks.current[index] = node; }}
              className={`${css.tileBlock} ${tone}`}
              data-gallery-item={item.id}
              data-gallery-mark={mark.verdict ?? ''}
              onKeyDown={(event) => onKeyDown(event, item, index)}
            >
              <div className={`${css.tileFrame} ${door.state === 'checking' ? css.tileFrameLoad : ''}`}>
                {written
                  ? <TextPiece item={tile} />
                  : live
                    ? (
                      <LivePageFrame
                        item={item}
                        door={door}
                        surface="tile"
                        {...(judged ? { onOpen: () => openPage(item) } : {})}
                      />
                    )
                    : (
                      <MediaTile
                        item={tile}
                        surface="gallery"
                        onOpen={at < 0 ? undefined : () => setOpen(at)}
                      />
                    )}
                {/* THE FRAME'S OWN SIZE, ON THE FRAME. It used to sit in the
                    quiet line under the caption, where it was a number in a row
                    of numbers. On the thumbnail it is what it actually is: a
                    fact about the picture he is looking at. The note's sidecar
                    supplies it, so nothing here measures anything and a note
                    that filed no numbers draws no chip. */}
                {dims !== null && (
                  <span className={`mono ${css.chipKind}`} data-gallery-dims={item.id}>{dims}</span>
                )}
                {mark.verdict !== null && !written && (
                  <span
                    className={`mono ${css.chip} ${mark.verdict === 'Pass' ? css.chipPass : css.chipFail}`}
                    data-gallery-chip={item.id}
                  >
                    <span className={css.dot} aria-hidden="true" />
                    {mark.verdict}
                  </span>
                )}
              </div>
              <div className={css.tileHead}>
                <p className={css.tileCaption} data-gallery-caption={item.id}>{caption}</p>
                {/* ON A PIECE OF WRITING THE CHIP STANDS BESIDE THE CAPTION, not
                    over the words, which it would cover. */}
                {written && mark.verdict !== null && (
                  <span
                    className={`mono ${css.chip} ${css.chipBeside} ${mark.verdict === 'Pass' ? css.chipPass : css.chipFail}`}
                    data-gallery-chip={item.id}
                  >
                    <span className={css.dot} aria-hidden="true" />
                    {mark.verdict}
                  </span>
                )}
              </div>
              {lined && target !== undefined && <LivePageLine item={item} door={door} target={target} />}
              {!written && !lined && (
                <p className={`mono ${css.tileMeta}`} data-gallery-quiet={item.id}>
                  <span data-gallery-name="">{meta.name}</span>
                  {meta.where !== null && (
                    <>
                      <span className={css.metaSep} aria-hidden="true" />
                      <span data-gallery-where="">{meta.where}</span>
                    </>
                  )}
                </p>
              )}
              {/* HIS ONE PRESS TO FINDER, on every tile of the grid too. Drawn
                  outside the tile's own button so it cannot steal the press
                  that opens the lightbox. */}
              {!written && (
                <RevealInFinder
                  serverPath={item.media}
                  url={doorFile(item, door.origin)}
                  caption={caption}
                  surface="gallery"
                />
              )}
              {
}
              {judged && (
                <div
                  className={css.verdictKeys}
                  role="group"
                  aria-label={`${ASK_LABELS.tileVerdict}: ${caption}`}
                >
                  {/* THE VERDICT IS THE LOUDEST CONTROL ON THE CARD, which is
                      what the board page's own stylesheet says it is for. Two
                      equal keys, thirty eight pixels tall, one green and one
                      red once pressed. THE WORDS ARE STILL Pass AND Fail: the
                      capitals are the stylesheet's, because `galleryLines`
                      files this exact word into the reply the estate's reader
                      matches, and a label retyped in capitals would change both
                      the reply grammar and what a screen reader reads out. */}
                  {GALLERY_VERDICTS.map((word) => (
                    <button
                      key={word}
                      type="button"
                      className={[
                        css.verdictKey,
                        word === 'Pass' ? css.verdictPass : css.verdictFail,
                        mark.verdict === word ? css.verdictOn : '',
                      ].join(' ')}
                      data-gallery-verdict={item.id}
                      data-gallery-word={word}
                      aria-pressed={mark.verdict === word}
                      onClick={() => setVerdict(item, word)}
                    >
                      <span className={css.dot} aria-hidden="true" />
                      {word}
                    </button>
                  ))}
                </div>
              )}
              {judged && noteOn && (
                <textarea
                  ref={(node) => { boxes.current[item.id] = node; }}
                  className={css.tileNoteBox}
                  rows={1}
                  value={mark.note}
                  /* THE PLACEHOLDER IS THE FAIL'S QUESTION, and only a fail's.
                     Under a pass the line is silent: a note there is rare and
                     optional, and a prompt would read as the card asking him to
                     justify liking something. */
                  placeholder={mark.verdict === 'Fail' ? ASK_LABELS.tileNotePlaceholder : ''}
                  aria-label={`${ASK_LABELS.evalNotes}: ${caption}`}
                  data-gallery-note={item.id}
                  onChange={(event) => onMark(item.id, { note: event.target.value })}
                  onKeyDown={(event) => closeNote(event, item.id)}
                />
              )}
            </div>
          );
        })}
      </div>
      )}
      {/* THE ROUND'S SOUNDS, AS THE BOARD'S ROWS: the whole round when it is sounds alone (the board's head stands in
          for the rail), or after the round's pictures and films. Their marks are the card's own. */}
      {sounds.length > 0 && <CardSounds question={question} marks={marks} onMark={onMark} />}
      {question.itemsDropped > 0 && (
        <p className={css.dropped} data-gallery-dropped={String(question.itemsDropped)}>
          {tilesDroppedSentence(question.itemsDropped)}
        </p>
      )}
      {open !== null && frames.length > 0 && (
        <MediaLightbox
          items={frames}
          index={open}
          surface="gallery"
          onClose={() => setOpen(null)}
          onIndexChange={setOpen}
          onVerdict={(frame, verdict) => {
            const found = shown.find((item) => item.id === frame.id);
            if (found !== undefined) judge(found, verdict);
          }}
          verdictWord={(frame) => markFor(marks, question.id, frame.id).verdict}
        />
      )}
    </div>
  );
}
