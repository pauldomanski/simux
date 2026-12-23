/**
 * THE ONE TILE (studio brief, rule two: "One tile and one lightbox,
 * everywhere").
 *
 * The same component draws a frame in a list, a strip inside a chat message,
 * a picture behind a document door and the picture a card is asking about.
 * Today it has one caller, the chat viewer's image tab, and that is on purpose:
 * a component written with four callers in mind and proven with the one it has
 * is a component the second caller cannot bend, and a tile retrofitted into a
 * shared one later is how it ends up knowing about the inbox.
 *
 * WHAT IT REFUSES TO DO, and this is rule seven. The tile's box never comes
 * from the media. In `aspect` it is the aspect the CALLER knows, or the
 * reserve when nobody knows, held before a byte loads. In `fill` it is the box
 * the caller has already fixed, which is what a viewer pane is. Either way the
 * picture is laid inside a box that exists first, so the bottom line does not
 * move when the bytes land.
 *
 * WHAT IT DOES NOT DO. It has no verdict, no chip, no version count and no
 * gallery. Those are the gallery card's, and the gallery card is not this
 * round's.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { MediaItem } from '../../lib/media';
import { mediaAspect } from '../../lib/media';
import { fetchFilm, filmsCanBeHeld, isDoorFilm, megabytes, type FilmLoad } from '../../lib/filmCache';
import { notePlaying, notePress, pressPlay } from '../../lib/filmPlay';
import { noteMediaDoorBytes, MISSING_RETRY_MS } from '../../lib/mediaDoor';
import { ASK_LABELS } from '../../lib/askWords';
import { useFilm } from './useFilm';
import css from './MediaTile.module.css';



export const PICTURE_RETRY_MS = [2500, 12000] as const;

/** WHAT THE DOOR SAYS ABOUT AN ADDRESS THAT FAILED: the file is not there
 *  (404 or 410), it is there now, or no answer came at all. */
export type AddressAnswer = 'missing' | 'there' | 'unknown';

/**
 * ASK THE DOOR ABOUT ONE ADDRESS, because an <img> cannot say why it failed.
 *
 * THE STUCK CARD, 2026-09-25. A browser image that fails reports nothing but
 * the failure, so a file the proxy had not finished writing (a 404) read
 * exactly like a dropped connection, and the words blamed the connection. One
 * ask, stopped the moment the status is known, tells the two apart. It never
 * touches the door's state: a 404 is an answer, so the door is open.
 */
export async function askAddress(address: string): Promise<AddressAnswer> {
  const get = (globalThis as { fetch?: (a: string, i?: RequestInit) => Promise<Response> }).fetch;
  if (typeof get !== 'function') return 'unknown';
  const control = typeof AbortController === 'function' ? new AbortController() : null;
  try {
    const answer = await get.call(globalThis, address, {
      cache: 'no-store',
      ...(control === null ? {} : { signal: control.signal }),
    });
    /* The status is all this needs; the bytes are the tile's to fetch. */
    control?.abort();
    if (answer.status === 404 || answer.status === 410) return 'missing';
    return answer.ok ? 'there' : 'unknown';
  } catch {
    return 'unknown';
  }
}

function withQuery(src: string, parts: string[]): string {
  if (parts.length === 0) return src;
  return `${src}${src.includes('?') ? '&' : '?'}${parts.join('&')}`;
}

function Picture({ src, alt, under }: { src: string; alt: string; under?: string }): JSX.Element {
  const [attempt, setAttempt] = useState(0);
  /* THE SMALL PICTURE FIRST (2026-09-25): where the caller hands a thumbnail
     beside the full picture, the thumbnail draws at once and the full one
     takes its place when every byte is in, so a slow link shows a soft
     picture rather than an empty box. */
  const [landed, setLanded] = useState(false);
  /* AFTER THE LADDER, WHY, and it asks again by itself (2026-09-25). `asking`
     until the door has said; `missing` for a 404, which is a file not on the
     server yet; `dropped` when no answer came. Both are asked again every
     MISSING_RETRY_MS, and a file that is there now is drawn at a new address. */
  const [lost, setLost] = useState<'asking' | 'missing' | 'dropped'>('asking');
  const [again, setAgain] = useState(0);
  const [asks, setAsks] = useState(0);
  const timed = useRef(false);
  useEffect(() => {
    setAttempt(0); setLanded(false); setLost('asking'); setAgain(0); timed.current = false;
  }, [src]);
  const gaveUp = attempt > PICTURE_RETRY_MS.length;
  useEffect(() => {
    if (!gaveUp) return undefined;
    let live = true;
    const onClock = timed.current;
    timed.current = false;
    void askAddress(src).then((answer) => {
      if (!live) return;
      /* THERE NOW, BUT ONLY ON THE CLOCK. Straight after the ladder a "there"
         means the picture arrived and would not draw, and asking again at once
         would loop; on the clock it means the file has landed since. */
      if (answer === 'there' && onClock) {
        setAgain((n) => n + 1);
        setAttempt(0);
        setLanded(false);
        setLost('asking');
        return;
      }
      setLost(answer === 'missing' ? 'missing' : 'dropped');
    });
    return () => { live = false; };
  }, [gaveUp, asks, src]);
  useEffect(() => {
    if (!gaveUp || lost === 'asking') return undefined;
    const timer = window.setTimeout(() => {
      timed.current = true;
      setAsks((n) => n + 1);
    }, MISSING_RETRY_MS);
    return () => { window.clearTimeout(timer); };
  }, [gaveUp, lost, asks]);
  if (gaveUp && under !== undefined) {
    return <img className={css.picture} src={under} alt={alt} draggable={false} data-media-picture-under="" />;
  }
  if (gaveUp && lost === 'missing') {
    return (
      <span className={css.refusal} data-media-refusal="" data-media-missing="">
        {`${alt ? `${alt}. ` : ''}${ASK_LABELS.pictureMissing}`}
      </span>
    );
  }
  if (gaveUp) {
    return (
      <span className={css.refusal} data-media-refusal="" data-media-picture-gave-up="">
        {`${alt ? `${alt}. ` : ''}The picture did not arrive; the connection dropped while it loaded.`}
      </span>
    );
  }
  const address = withQuery(src, [
    ...(again > 0 ? [`again=${again}`] : []),
    ...(attempt > 0 ? [`retry=${attempt}`] : []),
  ]);
  const full = (
    <img
      className={`${css.picture} ${under !== undefined && !landed ? css.pictureArriving : ''}`}
      decoding="async"
      src={address}
      alt={alt}
      draggable={false}
      data-media-picture-attempt={attempt}
      /* A picture that landed through the door proves the door open, so the
         forward watcher need not ask /health over a full link (2026-09-25). */
      onLoad={() => {
        setLanded(true);
        if (/\/[mt]\/[0-9a-f]{64}/.test(src)) noteMediaDoorBytes();
      }}
      onError={() => {
        const wait = PICTURE_RETRY_MS[attempt];
        if (wait === undefined) { setAttempt(attempt + 1); return; }
        window.setTimeout(() => setAttempt((now) => (now === attempt ? now + 1 : now)), wait);
      }}
    />
  );
  if (under === undefined) return full;
  return (
    <>
      {!landed && (
        <img className={css.picture} src={under} alt="" draggable={false} data-media-picture-under="" />
      )}
      {full}
    </>
  );
}





export function filmLoadingWords(load: FilmLoad, wanted: boolean, kind: 'video' | 'audio' = 'video'): string {
  const lead = wanted ? 'Plays when loaded' : kind === 'audio' ? 'Loading the sound' : 'Loading the film';
  if (load.loaded <= 0) return `${lead}.`;
  if (load.total === null) return `${lead}, ${megabytes(load.loaded)} MB so far.`;
  return `${lead}, ${megabytes(load.loaded)} of ${megabytes(load.total)} MB.`;
}



export function HeldFilm({ item, className, onPlayer, onTime, start = true, autoPlay = false, controls = true }: {
  item: MediaItem;
  className: string;
  onPlayer?: (player: HTMLMediaElement | null) => void;
  onTime?: (at: number, duration: number | null) => void;
  start?: boolean;
  /** Play it by itself the moment the last byte lands, as a press on the loading button does
   *  (the eval stage, 13 Oct 2026). */
  autoPlay?: boolean;
  /** The platform's own transport over the film. The stage draws its own under the film instead (ask 644bc9). */
  controls?: boolean;
}): JSX.Element {
  /* A FILM OF THE DOOR STREAMS (2026-10-16, ask 85fb33; put back 27 Oct): the cache warms its first range once and
     says ready, and the <video> plays the door address with preload auto, WebKit asking the ranges itself. Any other
     address is held whole as before. */
  const streams = item.src !== undefined && isDoorFilm(item.src);
  const load = useFilm(item.src, start, streams);
  const [wanted, setWanted] = useState(autoPlay);
  const [broken, setBroken] = useState(false);
  const player = useRef<HTMLVideoElement | null>(null);
  /* THE FILM IS HANDED ON ONCE, NOT ON EVERY DRAW (24 Nov 2026). An inline ref is a new function each draw, so React
   * called it with null and then the element on every commit, and the eval stage's onPlayer is a setState: two sync
   * updates per commit. With a lone film row's loads still being replayed behind a skipped update, the stage never
   * settled and React stopped it with "Maximum update depth exceeded" at this <video>. A stable ref is called only
   * when the element itself comes or goes. ALL MACS: this is React's own ref contract, the same in every WebKit and
   * every browser; nothing here reads the engine. */
  const attach = useCallback((el: HTMLVideoElement | null) => { player.current = el; onPlayer?.(el); }, [onPlayer]);
  useEffect(() => { setBroken(false); setWanted(autoPlay); }, [item.src]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = load.state === 'ready' && load.url !== null;
  /* A FILM NOT ON THE SERVER YET IS ASKED FOR AGAIN BY ITSELF (2026-09-25):
     the proxy writes it a moment later, and the stage should then draw it
     without his press. The cache is keyed by the sha, so this never starts a
     second download of a film already coming. */
  const missing = load.state === 'missing';
  useEffect(() => {
    if (!missing || item.src === undefined) return undefined;
    const address = item.src;
    const timer = window.setTimeout(() => { fetchFilm(address, streams ? { stream: true } : undefined); }, MISSING_RETRY_MS);
    return () => { window.clearTimeout(timer); };
  }, [missing, item.src, load, streams]);
  useEffect(() => {
    if (!ready || !wanted) return;
    const el = player.current;
    if (el === null || typeof el.play !== 'function') return;
    pressPlay(el);
  }, [ready, wanted]);
  if (missing && !broken) {
    return (
      <span className={css.refusal} data-media-refusal="" data-media-missing={item.id}>
        {`${item.alt ? `${item.alt}. ` : ''}${ASK_LABELS.filmMissing}`}
      </span>
    );
  }
  if (load.state === 'failed' || broken) {
    return (
      <span className={css.refusal} data-media-refusal="" data-media-film-failed={item.id}>
        {broken
          ? `${item.alt ? `${item.alt}. ` : ''}This film did not play; it arrived but could not be `
            + 'decoded. If it has only just been delivered, give it a moment and try again.'
          : `${item.alt ? `${item.alt}. ` : ''}This film did not load; its file could not be fetched. `
            + 'If it has only just been delivered, give it a moment and try again.'}
      </span>
    );
  }
  const share = load.total !== null && load.total > 0 ? Math.min(1, load.loaded / load.total) : 0;
  return (
    <>
      <video
        className={className}
        data-media-film={item.id}
        data-media-film-held={load.state}
        ref={attach}
        {...(ready ? { src: load.url! } : {})}
        {...(item.poster === undefined ? {} : { poster: item.poster })}
        controls={ready && controls}
        preload={ready ? 'auto' : 'none'}
        playsInline
        aria-label={item.alt}
        onError={() => { if (ready) setBroken(true); }}
        onPlaying={(event) => { notePlaying(event.currentTarget, load.url ?? undefined); }}
        onLoadedMetadata={(event) => {
          const el = event.currentTarget;
          onTime?.(el.currentTime, durationOf(el));
        }}
        onTimeUpdate={(event) => {
          const el = event.currentTarget;
          onTime?.(el.currentTime, durationOf(el));
        }}
      />
      {!ready && (
        <button
          type="button"
          className={css.filmLoading}
          data-media-film-loading={item.id}
          aria-label={filmLoadingWords(load, wanted)}
          onClick={(event) => { event.stopPropagation(); notePress(player.current); setWanted(true); }}
        >
          <span className={css.filmPlayMark} aria-hidden="true">{wanted ? '' : '\u25B6'}</span>
          <span className={css.filmLoadingBar}>
            <span className={css.filmLoadingWords} data-media-film-progress="">
              {filmLoadingWords(load, wanted)}
            </span>
            <span className={css.filmTrack} aria-hidden="true">
              <span className={css.filmFill} style={{ transform: `scaleX(${share.toFixed(3)})` }} />
            </span>
          </span>
        </button>
      )}
    </>
  );
}

function Film({ item, onPlayer, onTime, ahead = false, autoPlay = false, controls = true }: {
  item: MediaItem;
  onPlayer?: (player: HTMLMediaElement | null) => void;
  onTime?: (at: number, duration: number | null) => void;
  /** Fetch the whole film into memory now and play it from there. The stage
   *  asks for this; other surfaces stream. A runtime with no blob addresses (a
   *  test runner, never WebKit) streams exactly as before. */
  ahead?: boolean;
  /** Play the held film by itself once it is all here. */
  autoPlay?: boolean;
  controls?: boolean;
}): JSX.Element {
  if (ahead && filmsCanBeHeld()) {
    return (
      <HeldFilm
        item={item}
        autoPlay={autoPlay}
        controls={controls}
        className={css.picture}
        {...(onPlayer ? { onPlayer } : {})}
        {...(onTime ? { onTime } : {})}
      />
    );
  }
  return <StreamedFilm item={item} controls={controls} {...(onPlayer ? { onPlayer } : {})} {...(onTime ? { onTime } : {})} />;
}

function StreamedFilm({ item, onPlayer, onTime, controls = true }: {
  item: MediaItem;
  onPlayer?: (player: HTMLMediaElement | null) => void;
  onTime?: (at: number, duration: number | null) => void;
  controls?: boolean;
}): JSX.Element {
  const [failed, setFailed] = useState(false);
  /* Handed on once, as the held film's is (24 Nov 2026, see HeldFilm). */
  const attach = useCallback((el: HTMLVideoElement | null) => { onPlayer?.(el); }, [onPlayer]);
  useEffect(() => { setFailed(false); }, [item.src]);
  if (failed) {
    return (
      <span className={css.refusal} data-media-refusal="" data-media-film-failed={item.id}>
        {`${item.alt ? `${item.alt}. ` : ''}This film did not play; its file could not be fetched. `
          + 'If it has only just been delivered, give it a moment and press again.'}
      </span>
    );
  }
  return (
    <video
      className={css.picture}
      data-media-film={item.id}
      ref={attach}
      src={item.src}
      {...(item.poster === undefined ? {} : { poster: item.poster })}
      controls={controls}
      preload="none"
      playsInline
      aria-label={item.alt}
      onError={() => { setFailed(true); }}
      /* BOTH EVENTS, and the second is not redundant. `timeupdate` does
         not fire until something plays, so a film he has not started
         would report no duration and its timeline would have nothing to
         draw. `loadedmetadata` is where the length actually arrives. */
      onLoadedMetadata={(event) => {
        const player = event.currentTarget;
        onTime?.(player.currentTime, durationOf(player));
      }}
      onTimeUpdate={(event) => {
        const player = event.currentTarget;
        onTime?.(player.currentTime, durationOf(player));
      }}
    />
  );
}

export interface MediaTileProps {
  /** What is drawn, and what the caption says. */
  item: MediaItem;
  /**
   * `aspect` holds a box of its own from the item's own size, which is what a
   * tile in a list or a grid must do. `fill` takes the box the caller has
   * already fixed, which is what a pane is: the pane cannot reflow, so an
   * aspect held inside it would be a second box saying the same thing and
   * leaving letterbox around a picture that had the whole pane.
   */
  frame?: 'aspect' | 'fill';
  /** The door to the lightbox. A tile with no door is a picture, not a door,
   *  and is drawn without a button so nothing invites a press that does
   *  nothing. */
  onOpen?: () => void;
  /** The surface that drew this tile, for the surface's own hooks and walks.
   *  It names the context, which is the whole point of rule one. */
  surface?: string;
  /**
   * WHERE THE PLAYHEAD IS, said out loud, so a timeline beside this tile can
   * draw it and a pin can name the second he is actually looking at.
   *
   * The duration rides with it because the element learns the real one at
   * metadata and the wire's figure can be absent or wrong. A caller that only
   * wants a picture passes neither and this tile stays what it was.
   */
  onTime?: (at: number, duration: number | null) => void;
  /** The element that is playing, handed back so a caller can seek it to a
   *  pin. `null` when the tile draws no player at all. */
  onPlayer?: (player: HTMLMediaElement | null) => void;
  /** Fetch a film whole into memory now and play it from there. The stage
   *  sets this, because his films cross a tunnel slower than their bitrate. */
  ahead?: boolean;
  /** Start a held film or sound by itself once it is all here. The eval stage sets this (13 Oct 2026);
   *  without it a held player waits for a press on its loading button. */
  autoPlay?: boolean;
  /** A film's own platform transport, drawn over the film. The eval stage turns it off and draws its own under the
   *  film (ask 644bc9: "Video evals controls cover the film"). On by default. */
  controls?: boolean;
}

/** The duration an element knows, or null while it does not. `NaN` and
 *  `Infinity` are both real answers from a media element that has not loaded or
 *  is streaming, and neither is a length anything can pin against. */


function Sound({ item, onPlayer, onTime, ahead = false, autoPlay = false }: {
  item: MediaItem;
  onPlayer?: (player: HTMLMediaElement | null) => void;
  onTime?: (at: number, duration: number | null) => void;
  /** Play it from this window's own memory, as the stage plays a film. */
  ahead?: boolean;
  /** Play the held sound by itself once it is all here. */
  autoPlay?: boolean;
}): JSX.Element {
  if (ahead && filmsCanBeHeld()) {
    return <HeldSound item={item} autoPlay={autoPlay} {...(onPlayer ? { onPlayer } : {})} {...(onTime ? { onTime } : {})} />;
  }
  return <StreamedSound item={item} {...(onPlayer ? { onPlayer } : {})} {...(onTime ? { onTime } : {})} />;
}

function StreamedSound({ item, onPlayer, onTime }: {
  item: MediaItem;
  onPlayer?: (player: HTMLMediaElement | null) => void;
  onTime?: (at: number, duration: number | null) => void;
}): JSX.Element {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [item.src]);
  if (failed) {
    return (
      <span className={css.refusal} data-media-refusal="" data-media-sound-failed={item.id}>
        {`${item.alt ? `${item.alt}. ` : ''}This sound did not load; its file could not be fetched. `
          + 'If it has only just been delivered, give it a moment and try it again.'}
      </span>
    );
  }
  return (
    <span className={css.sound} data-media-sound={item.id}>
      <audio
        className={css.soundPlayer}
        data-media-sound-player={item.id}
        ref={(el) => { onPlayer?.(el); }}
        src={item.src}
        controls
        preload="metadata"
        aria-label={item.alt}
        onError={() => { setFailed(true); }}
        onLoadedMetadata={(event) => {
          const player = event.currentTarget;
          onTime?.(player.currentTime, durationOf(player));
        }}
        onTimeUpdate={(event) => {
          const player = event.currentTarget;
          onTime?.(player.currentTime, durationOf(player));
        }}
      />
    </span>
  );
}

/**
 * A SOUND PLAYED FROM THIS WINDOW'S OWN MEMORY, ON THE STAGE (2026-09-30).
 *
 * The stage fetches the sound ahead into `lib/filmCache`, keyed by its sha, the
 * way it fetches a film (`lib/roundPreload`). A stage sound that streamed from
 * the door as well would fetch the same file twice over his slow link, so the
 * stage plays the very bytes the fetch brought, as `HeldFilm` does. The line
 * says how much is in, the transport appears once every byte is here, and a
 * press while it loads asks it to play the moment the last byte lands. The
 * fetch itself never plays anything.
 */
function HeldSound({ item, onPlayer, onTime, autoPlay = false }: {
  item: MediaItem;
  onPlayer?: (player: HTMLMediaElement | null) => void;
  onTime?: (at: number, duration: number | null) => void;
  autoPlay?: boolean;
}): JSX.Element {
  const load = useFilm(item.src, true);
  const [wanted, setWanted] = useState(autoPlay);
  const [broken, setBroken] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  useEffect(() => { setBroken(false); setWanted(autoPlay); }, [item.src]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = load.state === 'ready' && load.url !== null;
  const missing = load.state === 'missing';
  useEffect(() => {
    if (!missing || item.src === undefined) return undefined;
    const address = item.src;
    const timer = window.setTimeout(() => { fetchFilm(address); }, MISSING_RETRY_MS);
    return () => { window.clearTimeout(timer); };
  }, [missing, item.src, load]);
  useEffect(() => {
    if (!ready || !wanted) return;
    const el = player.current;
    if (el === null || typeof el.play !== 'function') return;
    const playing = el.play();
    if (playing !== undefined) playing.catch(() => undefined);
  }, [ready, wanted]);
  if (missing && !broken) {
    return (
      <span className={css.refusal} data-media-refusal="" data-media-missing={item.id}>
        {`${item.alt ? `${item.alt}. ` : ''}${ASK_LABELS.soundMissing}`}
      </span>
    );
  }
  if (load.state === 'failed' || broken) {
    return (
      <span className={css.refusal} data-media-refusal="" data-media-sound-failed={item.id}>
        {`${item.alt ? `${item.alt}. ` : ''}This sound did not load; its file could not be fetched. `
          + 'If it has only just been delivered, give it a moment and try it again.'}
      </span>
    );
  }
  const share = load.total !== null && load.total > 0 ? Math.min(1, load.loaded / load.total) : 0;
  return (
    <span className={css.sound} data-media-sound={item.id} data-media-sound-held={load.state}>
      <audio
        className={css.soundPlayer}
        data-media-sound-player={item.id}
        ref={(el) => { player.current = el; onPlayer?.(el); }}
        {...(ready ? { src: load.url! } : {})}
        controls={ready}
        preload={ready ? 'auto' : 'none'}
        aria-label={item.alt}
        onError={() => { if (ready) setBroken(true); }}
        onLoadedMetadata={(event) => {
          const el = event.currentTarget;
          onTime?.(el.currentTime, durationOf(el));
        }}
        onTimeUpdate={(event) => {
          const el = event.currentTarget;
          onTime?.(el.currentTime, durationOf(el));
        }}
      />
      {!ready && (
        <button
          type="button"
          className={css.filmLoading}
          data-media-sound-loading={item.id}
          aria-label={filmLoadingWords(load, wanted, 'audio')}
          onClick={(event) => { event.stopPropagation(); setWanted(true); }}
        >
          <span className={css.filmPlayMark} aria-hidden="true">{wanted ? '' : '\u25B6'}</span>
          <span className={css.filmLoadingBar}>
            <span className={css.filmLoadingWords} data-media-sound-progress="">
              {filmLoadingWords(load, wanted, 'audio')}
            </span>
            <span className={css.filmTrack} aria-hidden="true">
              <span className={css.filmFill} style={{ transform: `scaleX(${share.toFixed(3)})` }} />
            </span>
          </span>
        </button>
      )}
    </span>
  );
}

function durationOf(player: HTMLMediaElement): number | null {
  return Number.isFinite(player.duration) && player.duration > 0 ? player.duration : null;
}

/** WHAT A TILE SAYS WHILE ITS ADDRESS IS STILL COMING, by kind (2026-09-30).
 *  It said "Loading the picture." for a sound and a film too, so a sound that
 *  never got an address read as a picture that never arrived. */
export function waitingWords(kind: MediaItem['kind']): string {
  if (kind === 'audio') return 'Loading the sound.';
  if (kind === 'video') return 'Loading the film.';
  return 'Loading the picture.';
}

export default function MediaTile({
  item, frame = 'aspect', onOpen, surface, onTime, onPlayer, ahead = false, autoPlay = false, controls = true,
}: MediaTileProps): JSX.Element {
  const held = frame === 'aspect' ? { aspectRatio: String(mediaAspect(item)) } : undefined;
  /* WHAT A REFUSED TILE SAYS IS WHY, and only then what it would have shown.
   * The first cut drew the alt alone, which told the operator what the picture
   * is of and nothing about why it is not there: a missing file, a closed
   * connection and a round nobody has rendered yet all read the same. `error`
   * is the caller's sentence about the read, so it leads; the alt is the
   * fallback for a caller that gave none. */
  const inside = item.error !== undefined
    ? (
      <span className={css.refusal} data-media-refusal="">
        {item.error || item.alt || 'This picture could not be read.'}
      </span>
    )
    : item.src === undefined
      ? <span className={css.waiting} data-media-waiting="">{waitingWords(item.kind)}</span>
      

      : item.kind === 'video'
        ? (
          <Film
            item={item}
            ahead={ahead}
            autoPlay={autoPlay}
            controls={controls}
            {...(onPlayer ? { onPlayer } : {})}
            {...(onTime ? { onTime } : {})}
          />
        )
        

        : item.kind === 'audio'
          ? <Sound item={item} ahead={ahead} autoPlay={autoPlay} {...(onPlayer ? { onPlayer } : {})} {...(onTime ? { onTime } : {})} />
          : <Picture src={item.src} alt={item.alt} {...(item.poster === undefined ? {} : { under: item.poster })} />;

  const box = (
    <span
      className={`${css.box} ${frame === 'fill' ? css.boxFill : ''}`}
      data-media-frame={frame}
      {...(held ? { style: held } : {})}
    >
      {inside}
    </span>
  );

  return (
    <span
      className={css.tile}
      data-media-tile={item.id}
      {...(surface ? { 'data-media-surface': surface } : {})}
    >
      {onOpen && item.error === undefined
        ? item.kind === 'video'
          /* A FILM'S DOOR CANNOT BE THE FILM. The door is a button covering the
             whole tile, so on a film it would swallow every press meant for the
             transport: play, pause and scrub would all open the lightbox
             instead. That IS the complaint, "I shouldn't have to click in and
             then it takes over my whole screen", and it is why big must be a
             corner rather than the surface.

             So a film keeps its own controls and gets a small door beside them.
             Big stays available and stops being the price of looking. */
          ? (
            <span className={css.filmFrame}>
              {box}
              <button
                type="button"
                className={css.openBig}
                data-media-open={item.id}
                aria-label={`Open ${item.alt || 'this film'} big`}
                onClick={(event) => { event.stopPropagation(); onOpen(); }}
              >
                Big
              </button>
            </span>
          )
          : (
            <button
              type="button"
              className={css.door}
              data-media-open={item.id}
              aria-label={`Open ${item.alt || 'this picture'}`}
              onClick={(event) => { event.stopPropagation(); onOpen(); }}
            >
              {box}
            </button>
          )
        : box}
    </span>
  );
}
