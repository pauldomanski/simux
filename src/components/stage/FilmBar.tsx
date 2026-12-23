/* A FILM'S OWN TRANSPORT, UNDER THE FILM (ask 644bc9; his ask "Video evals controls cover the film").
 *
 * The platform's transport is drawn over the bottom of the film, so the last band of every frame he judges sat under a
 * bar. On the stage the film is drawn with no transport of its own (MediaTile `controls={false}`) and this bar stands
 * under it, in the eval's own column: play and pause, where the film is and how long it runs, a line to scrub along, and
 * sound on and off. A press on the film itself plays and pauses it, and Space still does (the eval screen's own key).
 *
 * It reads the one player the stage hands it and keeps nothing of its own but what that player says, so a film that
 * moves by Space, by a press on the film or by this bar always draws the same. The doors the media carries (Download)
 * ride at the bar's far end as children. */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { pressPlay } from '../../lib/filmPlay';
import css from './FilmBar.module.css';

export const FILM_BAR_WORDS = {
  play: 'Play',
  pause: 'Pause',
  soundOff: 'Turn the sound off',
  soundOn: 'Turn the sound on',
  where: 'Where the film is',
  whereSound: 'Where the sound is',
} as const;

/** A length or a moment as he reads it on a clock: 0:07, 1:24, 12:03. */
export function filmClock(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '0:00';
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export interface FilmState {
  playing: boolean;
  at: number;
  duration: number | null;
  muted: boolean;
}

const STILL: FilmState = { playing: false, at: 0, duration: null, muted: false };

function lengthOf(player: HTMLMediaElement): number | null {
  return Number.isFinite(player.duration) && player.duration > 0 ? player.duration : null;
}

/** What the player says now, kept current from its own events. */
export function useFilmState(player: HTMLMediaElement | null): FilmState {
  const [state, setState] = useState<FilmState>(STILL);
  useEffect(() => {
    if (player === null) { setState(STILL); return undefined; }
    const read = (): void => setState({
      playing: !player.paused && !player.ended,
      at: player.currentTime,
      duration: lengthOf(player),
      muted: player.muted,
    });
    read();
    const events = ['play', 'playing', 'pause', 'ended', 'timeupdate', 'loadedmetadata', 'durationchange', 'seeked', 'volumechange', 'emptied'];
    for (const name of events) player.addEventListener(name, read);
    /* timeupdate fires about four times a second; a frame clock keeps the line smooth while it plays. */
    let frame = 0;
    const tick = (): void => {
      if (!player.paused) read();
      frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(tick) : 0;
    };
    if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(tick);
    return () => {
      for (const name of events) player.removeEventListener(name, read);
      if (frame !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
    };
  }, [player]);
  return state;
}

function PlayMark({ playing }: { playing: boolean }): JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="currentColor">
      {playing ? (
        <>
          <rect x="3" y="2.5" width="2.6" height="9" rx="0.8" />
          <rect x="8.4" y="2.5" width="2.6" height="9" rx="0.8" />
        </>
      ) : <path d="M4.2 2.4v9.2c0 .5.5.8.9.5l7-4.6c.4-.2.4-.8 0-1L5.1 1.9c-.4-.3-.9 0-.9.5Z" />}
    </svg>
  );
}

function SoundMark({ muted }: { muted: boolean }): JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" aria-hidden="true" fill="none" stroke="currentColor"
      strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.5 5.6h2.2l3.1-2.6v9l-3.1-2.6H2.5z" />
      {muted ? <path d="m10.2 5.7 3 3.6M13.2 5.7l-3 3.6" /> : <path d="M10.2 5.2a3.2 3.2 0 0 1 0 4.6M11.9 3.6a5.6 5.6 0 0 1 0 7.8" />}
    </svg>
  );
}

/** A press that must not take the keyboard from the screen it stands in (the eval screen's own rule). */
function keepFocus(event: { preventDefault: () => void }): void {
  event.preventDefault();
}

export default function FilmBar({ player, kind = 'film', children }: {
  /** The one player on the stage, or null while it has not mounted. */
  player: HTMLMediaElement | null;
  kind?: 'film' | 'sound';
  /** The media's doors, at the bar's far end. */
  children?: ReactNode;
}): JSX.Element {
  const state = useFilmState(player);
  const toggle = useCallback(() => {
    if (player === null) return;
    /* THE FIRST PRESS PLAYS (ask 85fb33): a play() refused while a streamed film is still arriving plays once on
       canplay (lib/filmPlay), in place of a second press. */
    if (player.paused || player.ended) pressPlay(player);
    else player.pause?.();
  }, [player]);
  /* A PRESS ON THE FILM ITSELF plays and pauses it, now that no transport lies over it. */
  useEffect(() => {
    if (player === null || kind !== 'film') return undefined;
    const press = (event: MouseEvent): void => { event.stopPropagation(); toggle(); };
    player.addEventListener('click', press);
    player.style.cursor = 'pointer';
    return () => { player.removeEventListener('click', press); player.style.cursor = ''; };
  }, [player, toggle, kind]);
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const seekAt = (clientX: number): void => {
    const track = trackRef.current;
    if (track === null || player === null || state.duration === null) return;
    const box = track.getBoundingClientRect();
    if (box.width <= 0) return;
    const share = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    player.currentTime = share * state.duration;
  };
  const onDown = (event: PointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragging(true);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    seekAt(event.clientX);
  };
  const onMove = (event: PointerEvent<HTMLDivElement>): void => { if (dragging) seekAt(event.clientX); };
  const onUp = (event: PointerEvent<HTMLDivElement>): void => {
    setDragging(false);
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };
  /* THE LINE'S OWN KEYS, kept to the line: the eval screen's arrows step between items everywhere else. */
  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (player === null || state.duration === null) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    event.stopPropagation();
    player.currentTime = Math.min(state.duration, Math.max(0, player.currentTime + (event.key === 'ArrowRight' ? 1 : -1)));
  };
  const share = state.duration === null || state.duration <= 0 ? 0 : Math.min(1, Math.max(0, state.at / state.duration));
  return (
    <div className={css.bar} data-film-bar={kind} data-film-playing={state.playing ? 'yes' : 'no'}>
      <button
        type="button"
        className={css.play}
        aria-label={state.playing ? FILM_BAR_WORDS.pause : FILM_BAR_WORDS.play}
        data-film-play=""
        disabled={player === null}
        onMouseDown={keepFocus}
        onClick={toggle}
      >
        <PlayMark playing={state.playing} />
      </button>
      <span className={css.time} data-film-at="">{filmClock(state.at)}</span>
      <div
        ref={trackRef}
        className={`${css.track} ${dragging ? css.trackOn : ''}`}
        role="slider"
        tabIndex={0}
        aria-label={kind === 'sound' ? FILM_BAR_WORDS.whereSound : FILM_BAR_WORDS.where}
        aria-valuemin={0}
        aria-valuemax={Math.round(state.duration ?? 0)}
        aria-valuenow={Math.round(state.at)}
        aria-valuetext={`${filmClock(state.at)} of ${filmClock(state.duration)}`}
        data-film-track=""
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={onKey}
      >
        <span className={css.rail} aria-hidden="true" />
        <span className={css.fill} aria-hidden="true" style={{ transform: `scaleX(${share.toFixed(4)})` }} />
        <span className={css.knob} aria-hidden="true" style={{ left: `${(share * 100).toFixed(3)}%` }} />
      </div>
      <span className={`${css.time} ${css.timeEnd}`} data-film-duration="">{filmClock(state.duration)}</span>
      <button
        type="button"
        className={css.sound}
        aria-label={state.muted ? FILM_BAR_WORDS.soundOn : FILM_BAR_WORDS.soundOff}
        aria-pressed={state.muted}
        data-film-sound=""
        disabled={player === null}
        onMouseDown={keepFocus}
        onClick={() => { if (player !== null) player.muted = !player.muted; }}
      >
        <SoundMark muted={state.muted} />
      </button>
      {children !== undefined && <span className={css.doors}>{children}</span>}
    </div>
  );
}
