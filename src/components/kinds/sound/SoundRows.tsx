

import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject,
} from 'react';
import { markFor, setMark, type AskMark, type AskMarks, type AskQuestion } from '../../../lib/ask';
import { noteJournal } from '../../../lib/bootJournal';
import { EXIT_MS } from '../../../lib/departures';
import { preloadInOrder } from '../../../lib/roundPreload';
import { useTip } from '../../../lib/tips';
import { stageTileFor, useMediaDoor } from '../../inbox/GalleryQuestion';
import { FILM_BAR_WORDS, filmClock } from '../../stage/FilmBar';
import { barsOf, useShapes } from './peaks';
import {
  boardKey, heardFrom, heardMask, heardSeek, heardShare, heardShares, heardTo, lengthWords, nextUnjudged, scrubKey,
  SKIP_SECONDS, SOUND_WORDS, soundListOf, type HeardSpans, type SoundEntry, type SoundList,
} from './soundSet';
import css from './Sound.module.css';

/** How wide the longest sound's waveform is drawn on the stage; every other is drawn to its own length. Under its row in
 *  the inbox a sound has no room for one: its play key carries the part heard as a ring, and the sound in hand opens a
 *  line under its words to move along. */
const WAVE_MAX = { stage: 168 } as const;
const WAVE_MIN = 12;
const NO_ADDRESSES: readonly string[] = [];
/** The pause between two sounds when the whole set plays. */
const REEL_GAP_MS = 320;
/** How long a sound that ended keeps its ring full before it clears. */
const ENDED_HOLD_MS = 420;


const SCRUB_FLOOR_SECONDS = 3;

export type SoundRowsWhere = 'stage' | 'inline';

/** WHERE A CARD'S SOUNDS STAND: on the stage, where the rows draw their waveform and length, or under a row in the
 *  inbox (the default). The stage's column says so for every card it holds (./index). */
export const SoundRowsPlace = createContext<SoundRowsWhere>('inline');

function PlayGlyph({ playing }: { playing: boolean }): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="currentColor">
      {playing
        ? <><rect x="2.5" y="2" width="2.6" height="8" rx="0.8" /><rect x="6.9" y="2" width="2.6" height="8" rx="0.8" /></>
        : <path d="M3.4 1.9v8.2c0 .5.5.8.9.5l6.2-4.1c.4-.2.4-.8 0-1L4.3 1.4c-.4-.3-.9 0-.9.5Z" />}
    </svg>
  );
}

export function PassGlyph(): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.4 6.3 4.9 8.7 9.6 3.4" />
    </svg>
  );
}

export function FailGlyph(): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round">
      <path d="M3 3l6 6M9 3 3 9" />
    </svg>
  );
}

function NoteGlyph(): JSX.Element {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor"
      strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 3.2h8M2 6h8M2 8.8h5" />
    </svg>
  );
}

function SoundGlyph(): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="currentColor">
      <rect x="1" y="4.5" width="1.4" height="3" rx="0.7" />
      <rect x="3.7" y="2.5" width="1.4" height="7" rx="0.7" />
      <rect x="6.4" y="1" width="1.4" height="10" rx="0.7" />
      <rect x="9.1" y="3.5" width="1.4" height="5" rx="0.7" />
    </svg>
  );
}

/** The press, drag and release that move a sound, handed to whatever surface he moves it on: the line under a row in the
 *  inbox, or a waveform on the stage. */
interface Seeker {
  down: (event: ReactPointerEvent<HTMLElement>) => void;
  move: (event: ReactPointerEvent<HTMLElement>) => void;
  up: (event: ReactPointerEvent<HTMLElement>) => void;
}

/** One sound's waveform, as wide as the sound is long: a flat line until its shape is read, then its bars, the part
 *  heard drawn bright over the rest through the row's own `--heard-mask`. A press on it moves the sound there, a drag
 *  moves it along, and the sound in hand wears its playhead on it and is its slider. */
function Wave({ shape, width, index, inHand, playhead, seeker }: {
  shape: Float32Array | null; width: number; index: number; inHand: boolean;
  /** The sound in hand is long enough to wear its playhead (SCRUB_FLOOR_SECONDS). */
  playhead: boolean;
  seeker: Seeker;
}): JSX.Element {
  const tip = useTip();
  const bars = Math.max(3, Math.floor((width + 1) / 3));
  const drawn = bars * 3 - 1;
  let inner: JSX.Element;
  if (shape === null) {
    inner = (
      <>
        <span className={css.waveLine} />
        <span className={`${css.waveLine} ${css.waveHeard}`} />
      </>
    );
  } else {
    const heights = barsOf(shape, bars);
    const rects = (cls: string): JSX.Element => (
      <svg className={cls} width={drawn} height="100%" viewBox={`0 0 ${drawn} 20`} preserveAspectRatio="none" aria-hidden="true">
        {heights.map((h, i) => {
          const tall = Math.max(2, h * 20);
          return <rect key={i} x={i * 3} y={10 - tall / 2} width={2} height={tall} rx={1} />;
        })}
      </svg>
    );
    inner = <>{rects(css.waveBars)}{rects(`${css.waveBars} ${css.waveHeard}`)}</>;
  }
  return (
    <span
      className={css.wave}
      style={{ width: drawn }}
      data-sound-wave={shape === null ? 'line' : 'bars'}
      data-sound-seek={String(index)}
      role={inHand ? 'slider' : undefined}
      tabIndex={inHand ? 0 : undefined}
      aria-hidden={inHand ? undefined : true}
      aria-label={inHand ? FILM_BAR_WORDS.whereSound : undefined}
      aria-valuemin={inHand ? 0 : undefined}
      data-tip={tip(inHand ? SOUND_WORDS.scrubTip : undefined)}
      onPointerDown={seeker.down}
      onPointerMove={seeker.move}
      onPointerUp={seeker.up}
      onPointerCancel={seeker.up}
      onLostPointerCapture={seeker.up}
    >
      {inner}
      {inHand && playhead && <span className={css.waveKnob} aria-hidden="true" />}
    </span>
  );
}

export interface SoundRowsOptions {
  /** The sounds, read by soundListOf (the board's whole set is one). */
  list: SoundList;
  /** His marks, held by whoever draws the rows. */
  marks: AskMarks;
  /** One sound's mark, changed: handed up, never held here. */
  onMark: (itemId: string, change: Partial<AskMark>) => void;
  /** Nothing can be marked: a sent or answered set, or a send on its way. */
  readOnly: boolean;
  where: SoundRowsWhere;
  /** The element the rows' keys belong to: a key whose target is inside it is the rows'. */
  rootRef: RefObject<HTMLDivElement>;
  /** THE BOARD'S OWN KEYS BEYOND ITS ROWS, its pick (1 to 9) and its send (Cmd or Ctrl with Enter). A card's rows have
   *  neither: the card's pick is a question of its own and its Send is the card's one door. */
  onPick?: (at: number) => void;
  onSend?: () => void;
  /** The rows take the keys the moment they open, as the board does; a card's rows wait for his press. */
  takeKeysAtOpen?: boolean;
}

export interface SoundRows {
  /** The eyebrow (how many, how long in all) and Play all. */
  head: JSX.Element;
  /** The hidden players, one per sound that can be served. */
  players: JSX.Element;
  /** The rows, group by group. */
  groups: JSX.Element;
  /** His note's own keys: Enter or Escape puts it away. For the root's onKeyDown. */
  onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  /** Stops every sound and the reel: before a send. */
  stop: () => void;
}

/** THE LINE UNDER THE SOUND IN HAND, under its row in the inbox: the row it stands on, and whether it is open or on its
 *  way out (it fades over the app's exit, lib/departures EXIT_MS, before its room is given back). */
interface ScrubLine {
  at: number;
  phase: 'open' | 'leaving';
}

/** THE ROWS' OWN LIFE: the players, the caret, the part heard, the line to move along, Play all, his notes and the keys. */
export function useSoundRows({
  list, marks, onMark, readOnly, where, rootRef: root, onPick, onSend, takeKeysAtOpen = false,
}: SoundRowsOptions): SoundRows {
  const tip = useTip();
  const qid = list.question.id;

  /* ---- THE SOUNDS THEMSELVES: every address through the media door, every sound held ready to play at once ---- */
  const door = useMediaDoor();
  const addresses = useMemo(
    () => list.sounds.map((s) => (s.item.refusal === null ? stageTileFor(s.item, door).src ?? '' : '')),
    [list.sounds, door.state, door.origin, door.epoch, door.reload],
  );
  const shapes = useShapes(where === 'stage' ? addresses : NO_ADDRESSES);
  const players = useRef<Map<number, HTMLAudioElement>>(new Map());
  const rows = useRef<Map<number, HTMLDivElement>>(new Map());
  /** The sound in hand: playing, or held at its playhead by his pause. */
  const [playing, setPlaying] = useState<number | null>(null);
  const playingRef = useRef<number | null>(null);
  const [paused, setPaused] = useState(false);
  /** A sound whose player refused to start (ask 538385, 3c71d3): its row says so in words, never a silent Play again. */
  const [refused, setRefused] = useState<number | null>(null);
  const pausedRef = useRef(false);
  const [reel, setReel] = useState(false);
  const reelRef = useRef(false);
  reelRef.current = reel;
  const [caret, setCaret] = useState(() => nextUnjudged(list, marks, list.sounds.length - 1) ?? 0);
  const caretRef = useRef(caret);
  caretRef.current = caret;

  const preloadKey = addresses.filter((a) => a !== '').join('\n');
  useEffect(() => {
    if (preloadKey === '') return undefined;
    return preloadInOrder(preloadKey.split('\n').map((address) => ({ kind: 'sound' as const, address })));
  }, [preloadKey]);

  /** A sound's length as its player knows it, else as the note filed it, else nothing to move along. */
  const lengthFor = (index: number): number => {
    const player = players.current.get(index);
    if (player !== undefined && Number.isFinite(player.duration) && player.duration > 0) return player.duration;
    return list.sounds[index]?.seconds ?? 0;
  };

  /** Long enough to move along (SCRUB_FLOOR_SECONDS): a shorter sound, or one whose length nothing knows, keeps the
   *  ring alone. */
  const roomToScrub = (index: number): boolean => lengthFor(index) >= SCRUB_FLOOR_SECONDS;

  /* ---- THE PART HEARD: the spans of the sound in hand he heard, in seconds (./soundSet), drawn on its row ---- */
  const heard = useRef<HeardSpans>([]);

  /** THE HEARD MARK, drawn on the row itself at the screen's own pace, never through a render: the ring's share is all
   *  he heard, the mask draws each span where it fell, and the playhead stands where the sound is. The line's two times
   *  and its slider's value are written here too, so they move with it. */
  const heardAt = (index: number, spans: HeardSpans, at: number, length: number): void => {
    const row = rows.current.get(index);
    if (row === undefined) return;
    const shares = heardShares(spans, length);
    row.style.setProperty('--heard', heardShare(shares).toFixed(4));
    row.style.setProperty('--heard-mask', heardMask(shares));
    row.style.setProperty('--at', (length > 0 ? Math.max(0, Math.min(1, at / length)) : 0).toFixed(4));
    const said = (selector: string, words: string): void => {
      const el = row.querySelector<HTMLElement>(selector);
      if (el !== null && el.textContent !== words) el.textContent = words;
    };
    said('[data-sound-at]', filmClock(at));
    said('[data-sound-length]', filmClock(length));
    for (const slider of row.querySelectorAll<HTMLElement>('[data-sound-seek][role="slider"]')) {
      const now = String(Math.round(at));
      if (slider.getAttribute('aria-valuenow') === now && slider.getAttribute('aria-valuemax') === String(Math.round(length))) continue;
      slider.setAttribute('aria-valuenow', now);
      slider.setAttribute('aria-valuemax', String(Math.round(length)));
      slider.setAttribute('aria-valuetext', `${filmClock(at)} of ${filmClock(length)}`);
    }
  };
  /** Another sound's part heard, put out: its ring and its bright spans. Its playhead and its times are left as they
   *  were, so a line still fading on it never jumps back to the start as it goes. */
  const clearHeard = (index: number): void => {
    const row = rows.current.get(index);
    if (row === undefined) return;
    row.style.setProperty('--heard', '0');
    row.style.setProperty('--heard-mask', heardMask([]));
  };

  const stopPlaying = useCallback((): void => {
    for (const [index, player] of players.current) {
      if (!player.paused) player.pause();
      clearHeard(index);
    }
    heard.current = [];
    playingRef.current = null;
    pausedRef.current = false;
    setPlaying(null);
    setPaused(false);
    // the rows and the players are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Each sound is a hidden audio element the rows render (the app's own road for a sound, as MediaTile does), held by
   * index as it mounts, so the first press plays at once. */
  const playerFor = (index: number): HTMLAudioElement | null => {
    if ((addresses[index] ?? '') === '') return null;
    return players.current.get(index) ?? null;
  };

  /** A REFUSED SOUND SAYS SO (3 Dec 2026, R3CR on the hub: the player's play() was refused, the rows went back to Play
   *  and the reel kept its Stop, with nothing said). The sound stops, the reel ends, its row carries one plain line,
   *  and the journal keeps the refusal's name for the next read. */
  const refuse = (index: number, reason: unknown): void => {
    if (playingRef.current !== index) return;
    reelRef.current = false;
    setReel(false);
    stopPlaying();
    setRefused(index);
    const name = reason instanceof Error ? reason.name : typeof reason;
    noteJournal('sound', `play refused ${name.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'unknown'}`);
  };

  /** Plays a sound from its start, or from `from` seconds into it (a press on its waveform on the stage). */
  const play = (index: number, from = 0): void => {
    const player = playerFor(index);
    if (player === null) return;
    for (const [other, held] of players.current) {
      if (other === index) continue;
      if (!held.paused) held.pause();
      clearHeard(other);
    }
    const length = lengthFor(index);
    const start = length > 0 ? Math.min(length, Math.max(0, from)) : 0;
    try { player.currentTime = start; } catch { /* a player with no length yet starts from its start */ }
    heard.current = heardFrom(start);
    heardAt(index, heard.current, start, length);
    playingRef.current = index;
    pausedRef.current = false;
    setPlaying(index);
    setPaused(false);
    setRefused(null);
    const begun = player.play?.();
    if (begun !== undefined) void begun.catch((reason: unknown) => refuse(index, reason));
  };

  /** HIS PAUSE HOLDS THE SOUND WHERE IT IS, its line and the part heard with it; his play goes on from there. */
  const hold = (index: number): void => {
    players.current.get(index)?.pause();
    pausedRef.current = true;
    setPaused(true);
  };
  const resume = (index: number): void => {
    const player = players.current.get(index);
    if (player === undefined) return;
    pausedRef.current = false;
    setPaused(false);
    setRefused(null);
    const begun = player.play?.();
    if (begun !== undefined) void begun.catch((reason: unknown) => refuse(index, reason));
  };

  /** MOVES THE SOUND IN HAND to `at` seconds: the real player's own currentTime. What played up to the playhead is
   *  heard; what lies between it and where it lands is not. */
  const seekTo = (index: number, at: number): void => {
    if (playingRef.current !== index) return;
    const player = players.current.get(index);
    const length = lengthFor(index);
    if (player === undefined || !(length > 0)) return;
    const to = Math.min(length, Math.max(0, at));
    heard.current = heardSeek(heard.current, player.currentTime, to);
    try { player.currentTime = to; } catch { return; }
    heardAt(index, heard.current, to, length);
  };

  /* THE PART HEARD, drawn on the playing row itself at the screen's own pace, never through a render. */
  useEffect(() => {
    if (playing === null) return undefined;
    const player = players.current.get(playing);
    if (player === undefined) return undefined;
    let frame = 0;
    const tick = (): void => {
      if (!player.paused) heard.current = heardTo(heard.current, player.currentTime);
      heardAt(playing, heard.current, player.currentTime, lengthFor(playing));
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    const ended = (): void => {
      const length = lengthFor(playing);
      heard.current = heardTo(heard.current, length);
      heardAt(playing, heard.current, length, length);
      if (playingRef.current !== playing) return;
      playingRef.current = null;
      pausedRef.current = false;
      setPlaying(null);
      setPaused(false);
      window.setTimeout(() => { if (playingRef.current !== playing) clearHeard(playing); }, ENDED_HOLD_MS);
      if (!reelRef.current) return;
      const next = playing + 1;
      if (next >= list.sounds.length) { setReel(false); return; }
      window.setTimeout(() => {
        if (!reelRef.current) return;
        setCaret(next);
        play(next);
      }, REEL_GAP_MS);
    };
    player.addEventListener('ended', ended);
    return () => {
      window.cancelAnimationFrame(frame);
      player.removeEventListener('ended', ended);
    };
    // play and the list are read fresh through refs and the closure of this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const toggle = (index: number): void => {
    setReel(false);
    if (playingRef.current === index) {
      if (pausedRef.current) resume(index);
      else hold(index);
      return;
    }
    setCaret(index);
    play(index);
  };

  const playAll = (): void => {
    if (reel) { setReel(false); stopPlaying(); return; }
    const from = caret >= list.sounds.length - 1 ? 0 : caret;
    setReel(true);
    reelRef.current = true;
    setCaret(from);
    play(from);
  };

  /* ---- HIS MARKS, handed up ---- */
  const [noteOpen, setNoteOpen] = useState<string | null>(null);
  const noteRef = useRef<HTMLInputElement>(null);

  const judge = (index: number, verdict: 'Pass' | 'Fail'): void => {
    const entry = list.sounds[index];
    if (readOnly || entry === undefined || entry.item.refusal !== null) return;
    setReel(false);
    const held = markFor(marks, qid, entry.item.id);
    const next = held.verdict === verdict ? null : verdict;
    onMark(entry.item.id, { verdict: next });
    if (next === null) return;
    const onward = nextUnjudged(list, setMark(marks, qid, entry.item.id, { verdict: next }), index);
    if (onward === null) { stopPlaying(); return; }
    setCaret(onward);
    play(onward);
  };

  const openNote = (index: number): void => {
    const entry = list.sounds[index];
    if (readOnly || entry === undefined || entry.item.refusal !== null) return;
    setCaret(index);
    setNoteOpen(entry.item.id);
  };

  useEffect(() => {
    if (noteOpen !== null) noteRef.current?.focus({ preventScroll: true });
  }, [noteOpen]);

  const closeNote = (): void => {
    setNoteOpen(null);
    rows.current.get(caretRef.current)?.focus({ preventScroll: true });
  };

  /* The board's keys are its own from the moment it opens, resting on the caret's row; and under its row in the inbox, a
   * board that opens past the foot of the panel brings its row to the top, so the whole set and its Send are in sight at
   * once. A card's rows wait for his press: the card holds more than its sounds. */
  useEffect(() => {
    if (!takeKeysAtOpen) return;
    const board = root.current;
    rows.current.get(caretRef.current)?.focus({ preventScroll: true });
    if (where === 'inline' && board !== null && board.getBoundingClientRect().bottom > window.innerHeight) {
      (board.closest<HTMLElement>('[data-answer-row]') ?? board).scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    }
    // the root is the rows' own for their life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* The caret's row stays in sight as the keys move it; not at the opening, where the board brings itself into view. */
  const caretMoved = useRef(false);
  useEffect(() => {
    if (!caretMoved.current) { caretMoved.current = true; return; }
    const row = rows.current.get(caret);
    /* The keys follow the caret, unless he is writing: a field he is in keeps them. */
    const writingNow = document.activeElement instanceof HTMLInputElement && root.current?.contains(document.activeElement);
    if (!writingNow) row?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [caret]);

  /* ---- THE LINE UNDER THE SOUND IN HAND (inline only; on the stage its waveform is the line) ----
   * It stands on the row in hand. Between two sounds of Play all it stays where it is, so the reel never closes and
   * reopens it; when another sound starts it fades on the row it leaves, and then the new row's line opens in the same
   * frame as the old one's room is given back, so only the rows between the two move, and they move once. */
  const [line, setLine] = useState<ScrubLine | null>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const want = where !== 'inline' ? null
    : playing !== null ? (roomToScrub(playing) ? playing : null)
      : reel && line !== null ? line.at : null;
  const wantRef = useRef(want);
  wantRef.current = want;
  useEffect(() => {
    if (line === null) {
      if (want !== null) setLine({ at: want, phase: 'open' });
      return;
    }
    if (line.at === want) {
      if (line.phase === 'leaving') setLine({ at: want, phase: 'open' });
      return;
    }
    if (line.phase !== 'open') return;
    /* A line going away gives the keys back to the caret's row, so they never fall out of the board. */
    if (lineRef.current?.contains(document.activeElement) === true) rows.current.get(caretRef.current)?.focus({ preventScroll: true });
    setLine({ at: line.at, phase: 'leaving' });
  }, [want, line]);
  useEffect(() => {
    if (line === null || line.phase !== 'leaving') return undefined;
    const timer = window.setTimeout(() => {
      const now = wantRef.current;
      setLine(now === null ? null : { at: now, phase: 'open' });
    }, EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [line]);
  /* A line that opens is drawn where its sound is before it is first painted. */
  useLayoutEffect(() => {
    if (line === null || line.phase !== 'open' || line.at !== playingRef.current) return;
    heardAt(line.at, heard.current, players.current.get(line.at)?.currentTime ?? 0, lengthFor(line.at));
    // heardAt reads the rows and the players through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line]);

  /* ---- MOVING ALONG IT: a press jumps there, a drag moves along, on the line or on a waveform ---- */
  const drag = useRef<number | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  /** Where along a surface a pointer stands, as a share of it, or null for a surface not yet laid out. */
  const shareAt = (surface: HTMLElement, clientX: number): number | null => {
    const box = surface.getBoundingClientRect();
    if (!(box.width > 0)) return null;
    return Math.max(0, Math.min(1, (clientX - box.left) / box.width));
  };
  const seekerFor = (index: number): Seeker => ({
    down: (event) => {
      if (event.button !== 0) return;
      const surface = event.currentTarget;
      const share = shareAt(surface, event.clientX);
      if (share === null) return;
      /* The press is the line's own: no text is chosen and the row's own press does not run, and the keys come to the
       * line, so the arrows move it from here. */
      event.preventDefault();
      if (playingRef.current === index) seekTo(index, share * lengthFor(index));
      else if (playerFor(index) !== null) {
        /* A sound not in hand starts where he pressed its waveform (the stage, where every sound draws one). */
        setReel(false);
        setCaret(index);
        play(index, share * lengthFor(index));
      } else return;
      surface.focus({ preventScroll: true });
      try { surface.setPointerCapture?.(event.pointerId); } catch { /* a pointer the engine no longer knows */ }
      drag.current = index;
      setDragging(index);
    },
    move: (event) => {
      if (drag.current !== index) return;
      const share = shareAt(event.currentTarget, event.clientX);
      if (share !== null) seekTo(index, share * lengthFor(index));
    },
    up: (event) => {
      if (drag.current !== index) return;
      drag.current = null;
      setDragging(null);
      try {
        if (event.currentTarget.hasPointerCapture?.(event.pointerId) === true) event.currentTarget.releasePointerCapture(event.pointerId);
      } catch { /* the capture had already gone */ }
    },
  });

  /* HIS NOTE'S OWN KEYS: Enter or Escape puts the note away and the keys back on the rows. */
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== noteRef.current || event.metaKey || event.ctrlKey) return;
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    closeNote();
  };

  /* THE ROWS' KEYS ARE TAKEN BEFORE ANY LIST AROUND THEM SEES THEM. The inbox walks its rows with the arrows, j and k,
   * and opens one with Enter, in its own capture; while the keys are on these rows those keys are theirs, so they are
   * read on the window, first, for a key whose target is inside the root, and go no further. Escape is never taken: it
   * folds the dropdown, or closes the stage, as everywhere. A pick or a send with no one to answer it is left alone.
   * The left and right arrows are the sound in hand's, while the keys are on its row or its line: they move it five
   * seconds; anywhere else they are not the rows'. */
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event: KeyboardEvent): void => {
    const board = root.current;
    const target = event.target as HTMLElement | null;
    if (board === null || target === null || !board.contains(target) || event.isComposing) return;
    const by = scrubKey(event);
    if (by !== null) {
      const hand = playingRef.current;
      const row = hand === null ? undefined : rows.current.get(hand);
      if (hand === null || row === undefined || !row.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      seekTo(hand, (players.current.get(hand)?.currentTime ?? 0) + by * SKIP_SECONDS);
      return;
    }
    const inField = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA';
    const action = boardKey(event, inField);
    if (action === null) return;
    /* A button under the caret keeps its own Space and Enter. */
    if (action.kind === 'play' && target.tagName === 'BUTTON') return;
    if (action.kind === 'send' && onSend === undefined) return;
    if (action.kind === 'pick' && onPick === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (action.kind === 'send') { onSend?.(); return; }
    if (action.kind === 'step') {
      setReel(false);
      const to = Math.min(list.sounds.length - 1, Math.max(0, caretRef.current + action.by));
      setCaret(to);
      play(to);
      return;
    }
    if (action.kind === 'play') { toggle(caretRef.current); return; }
    if (action.kind === 'verdict') { judge(caretRef.current, action.verdict); return; }
    if (action.kind === 'pick') { onPick?.(action.at); return; }
    openNote(caretRef.current);
  };
  useEffect(() => {
    const listen = (event: KeyboardEvent): void => keys.current(event);
    window.addEventListener('keydown', listen, true);
    return () => window.removeEventListener('keydown', listen, true);
  }, []);

  const pressedRow = (index: number): void => {
    if (caret === index && playing === index) return;
    toggle(index);
  };

  const row = (entry: SoundEntry, index: number): JSX.Element => {
    const mark = markFor(marks, qid, entry.item.id);
    const inHand = playing === index;
    const sounding = inHand && !paused;
    const width = entry.seconds === null
      ? WAVE_MAX.stage / 2
      : Math.max(WAVE_MIN, Math.round((entry.seconds / list.longest) * WAVE_MAX.stage));
    const address = addresses[index] ?? '';
    const unservable = entry.item.refusal !== null || address === '';
    const length = lengthWords(entry.seconds);
    const writing = noteOpen === entry.item.id;
    const scrub = line !== null && line.at === index ? line.phase : null;
    const seeker = seekerFor(index);
    return (
      <div key={entry.item.id} className={css.item}>
        <div
          ref={(el) => { if (el === null) rows.current.delete(index); else rows.current.set(index, el); }}
          className={css.row}
          data-sound-row={entry.item.id}
          data-caret={caret === index ? '' : undefined}
          data-playing={inHand ? '' : undefined}
          data-paused={inHand && paused ? '' : undefined}
          data-scrub={scrub ?? undefined}
          data-verdict={mark.verdict ?? undefined}
          tabIndex={-1}
          aria-current={caret === index ? 'true' : undefined}
          style={{ '--heard': 0 } as CSSProperties}
          data-tip={tip(length === '' ? entry.label : `${entry.label}, ${length}`)}
          onClick={(event) => {
            if ((event.target as HTMLElement).closest('button, input, [data-sound-seek], [data-sound-scrub]') !== null) return;
            pressedRow(index);
          }}
        >
          <button
            type="button"
            className={css.play}
            aria-label={sounding ? SOUND_WORDS.pause : SOUND_WORDS.play(entry.label)}
            data-sound-play={entry.item.id}
            disabled={unservable}
            onClick={() => toggle(index)}
          >
            <PlayGlyph playing={sounding} />
          </button>
          <span className={css.moment}>
            {entry.name !== '' && <span className={css.name}>{entry.name}</span>}
            {entry.name !== '' ? <span className={css.about}> {entry.moment}</span> : entry.moment}
          </span>
          {mark.note.trim() !== '' && !writing && (
            <span className={css.noted} aria-label={SOUND_WORDS.noteLabel(entry.label)}><NoteGlyph /></span>
          )}
          {where === 'stage' && (
            <span className={css.waveSlot} style={{ width: WAVE_MAX.stage }}>
              <Wave shape={shapes[address] ?? null} width={width} index={index} inHand={inHand}
                playhead={inHand && roomToScrub(index)} seeker={seeker} />
            </span>
          )}
          {where === 'stage' && <span className={css.length}>{length}</span>}
          <span className={css.verdicts} role="group" aria-label={entry.label}>
            <button
              type="button"
              className={`${css.verdict} ${css.pass}`}
              aria-pressed={mark.verdict === 'Pass'}
              aria-label={`${SOUND_WORDS.pass}: ${entry.label}`}
              data-sound-pass={entry.item.id}
              disabled={readOnly || unservable}
              onClick={() => judge(index, 'Pass')}
            >
              <PassGlyph />
              {where === 'stage' && <span>{SOUND_WORDS.pass}</span>}
            </button>
            <button
              type="button"
              className={`${css.verdict} ${css.fail}`}
              aria-pressed={mark.verdict === 'Fail'}
              aria-label={`${SOUND_WORDS.fail}: ${entry.label}`}
              data-sound-fail={entry.item.id}
              disabled={readOnly || unservable}
              onClick={() => judge(index, 'Fail')}
            >
              <FailGlyph />
              {where === 'stage' && <span>{SOUND_WORDS.fail}</span>}
            </button>
          </span>
          {scrub !== null && (
            <div ref={lineRef} className={css.scrub} data-sound-scrub={scrub} data-dragging={dragging === index ? '' : undefined}
              aria-hidden={scrub === 'leaving' ? true : undefined}>
              <span className={css.scrubAt} data-sound-at="" aria-hidden="true" />
              <div
                className={css.scrubTrack}
                data-sound-seek={String(index)}
                role="slider"
                tabIndex={scrub === 'open' ? 0 : -1}
                aria-label={FILM_BAR_WORDS.whereSound}
                aria-valuemin={0}
                data-tip={tip(SOUND_WORDS.scrubTip)}
                onPointerDown={seeker.down}
                onPointerMove={seeker.move}
                onPointerUp={seeker.up}
                onPointerCancel={seeker.up}
                onLostPointerCapture={seeker.up}
              >
                <span className={css.scrubRail} aria-hidden="true" />
                <span className={css.scrubHeard} aria-hidden="true" />
                <span className={css.scrubKnob} aria-hidden="true" />
              </div>
              <span className={css.scrubLength} data-sound-length="" aria-hidden="true" />
            </div>
          )}
        </div>
        {refused === index && (
          <p className={css.refused} role="status" data-sound-refused={entry.item.id}>{SOUND_WORDS.refused}</p>
        )}
        {writing ? (
          <input
            ref={noteRef}
            className={css.noteField}
            type="text"
            value={mark.note}
            placeholder={SOUND_WORDS.notePlaceholder}
            aria-label={SOUND_WORDS.noteLabel(entry.label)}
            data-sound-note={entry.item.id}
            onChange={(event) => onMark(entry.item.id, { note: event.target.value })}
            onBlur={() => setNoteOpen((was) => (was === entry.item.id ? null : was))}
          />
        ) : mark.note.trim() !== '' ? (
          <button type="button" className={css.noteLine} data-sound-note-line={entry.item.id}
            disabled={readOnly} onClick={() => openNote(index)}>
            {mark.note}
          </button>
        ) : null}
      </div>
    );
  };

  let index = -1;
  const head = (
    <div className={css.head}>
      <p className={css.eyebrow}>
        <SoundGlyph />
        <span>{SOUND_WORDS.sounds(list.sounds.length)}</span>
        {list.total !== null && <><span className={css.dot}>·</span><span>{SOUND_WORDS.inAll(list.total)}</span></>}
      </p>
      <button type="button" className={css.playAll} data-sound-play-all="" aria-pressed={reel} onClick={playAll}>
        <PlayGlyph playing={reel} />
        <span>{reel ? SOUND_WORDS.stop : SOUND_WORDS.playAll}</span>
      </button>
    </div>
  );

  const audio = (
    <>
      {addresses.map((address, at) => address === '' ? null : (
        <audio
          key={at}
          hidden
          preload="auto"
          src={address}
          ref={(el) => {
            if (el === null) players.current.delete(at);
            else players.current.set(at, el);
          }}
        />
      ))}
    </>
  );

  const groups = (
    <div className={css.groups}>
      {list.groups.map((group) => (
        <section key={group.place || 'sounds'} className={css.group} aria-label={group.place || SOUND_WORDS.where}>
          {group.place !== '' && (
            <h4 className={css.place}>
              <span>{group.place}</span>
              <span className={css.dot}>·</span>
              <span>{group.sounds.length}</span>
            </h4>
          )}
          {group.sounds.map((entry) => { index += 1; return row(entry, index); })}
        </section>
      ))}
    </div>
  );

  const stop = (): void => {
    stopPlaying();
    setReel(false);
  };

  return { head, players: audio, groups, onKeyDown, stop };
}

/** A CARD'S SOUNDS, AS THE BOARD DRAWS THEM: the sounds of one gallery on a card the board does not take whole (a set
 *  with posts beside it, or a gallery that mixes sounds with pictures or films), drawn in the board's own panel with
 *  its head and its rows, never a stage of their own. The question's words stand above it on the card; the card's one
 *  Send sends his marks with every other answer. */
export function CardSounds({ question, marks, onMark, readOnly = false }: {
  question: AskQuestion;
  marks: AskMarks;
  onMark: (itemId: string, change: Partial<AskMark>) => void;
  readOnly?: boolean;
}): JSX.Element {
  const where = useContext(SoundRowsPlace);
  const root = useRef<HTMLDivElement>(null);
  const list = useMemo(() => soundListOf(question), [question]);
  const rows = useSoundRows({ list, marks, onMark, readOnly, where, rootRef: root });
  return (
    <div
      ref={root}
      className={`${css.board} ${css.inCard}`}
      data-where={where}
      data-ask-sounds={question.id}
      data-ask-sounds-count={String(list.sounds.length)}
      tabIndex={-1}
      onKeyDown={rows.onKeyDown}
    >
      {rows.head}
      {rows.players}
      {rows.groups}
    </div>
  );
}
