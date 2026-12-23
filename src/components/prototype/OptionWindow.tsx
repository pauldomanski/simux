

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { AskItem } from '../../lib/ask';
import { useLivePage } from '../../lib/livePage';
import { healedAddress, mediaAddress } from '../../lib/mediaDoor';
import { sastWhen } from '../../lib/requestsQueue';
import { trueSizeBox, type Size } from '../../lib/stageMedia';
import { useTip } from '../../lib/tips';
import { useMediaDoor } from '../inbox/GalleryQuestion';
import { useLaneDisplayName } from '../media/LivePage';
import TextPiece from '../media/TextPiece';
import css from './Prototype.module.css';

/** Every word the window puts on screen. */
export const OPTION_WORDS = {
  live: 'Live',
  updated: 'Updated',
  changed: (when: string): string => `Changed ${when}`,
  liveTip: (lane: string): string => `Following ${lane}’s new versions by itself.`,
  reading: 'Reading it',
  shut: 'The media door is not open, so this cannot be shown just now.',
} as const;

/** How long UPDATED stays after a new version lands, in ms (the page's own, components/kinds/page). */
export const OPTION_UPDATED_MS = 4_000;

/** How far the picture stands in from the room's edges, in points (the picture stage's own). */
const ROOM_PAD = 32;

/** The room an element offers inside its padding, kept current as the stage resizes. */
function useRoom(ref: RefObject<HTMLElement>): Size | null {
  const [room, setRoom] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return undefined;
    const read = (): void => {
      const next = { width: Math.max(0, el.clientWidth - 2 * ROOM_PAD), height: Math.max(0, el.clientHeight - 2 * ROOM_PAD) };
      setRoom((was) => (was !== null && was.width === next.width && was.height === next.height ? was : next));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => { watch.disconnect(); };
  }, [ref]);
  return room;
}

/** THE PICTURE, swapped for a new version only once that version has loaded, in place and at once, so the stage never
 *  goes blank; the first version fades in on the overlay's own length. */
function OptionPicture({ src, alt, room }: { src: string | null; alt: string; room: Size | null }): JSX.Element {
  const [shown, setShown] = useState<{ src: string; own: Size } | null>(null);
  const [failed, setFailed] = useState(false);
  const [lit, setLit] = useState(false);
  useEffect(() => {
    if (src === null) return undefined;
    let here = true;
    const img = new Image();
    img.onload = () => {
      if (here && img.naturalWidth > 0 && img.naturalHeight > 0) {
        setShown({ src, own: { width: img.naturalWidth, height: img.naturalHeight } });
        setFailed(false);
      }
    };
    img.onerror = () => { if (here) setFailed(true); };
    img.src = src;
    return () => { here = false; };
  }, [src]);
  const up = shown !== null;
  useEffect(() => {
    if (!up) return undefined;
    const frame = requestAnimationFrame(() => setLit(true));
    return () => { cancelAnimationFrame(frame); };
  }, [up]);
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const fit = shown === null || room === null ? null : trueSizeBox(shown.own, room, ratio);
  if (shown === null || fit === null) {
    return failed ? <p className={css.miss} data-option-miss="">{OPTION_WORDS.shut}</p>
      : <span className={css.waiting} aria-label={OPTION_WORDS.reading} data-option-waiting="" />;
  }
  return (
    <img
      className={`${css.picture} ${lit ? css.pictureShown : ''}`}
      src={shown.src}
      alt={alt}
      draggable={false}
      data-option-picture=""
      data-option-picture-size={`${fit.box.width}x${fit.box.height}`}
      style={{ width: `${fit.box.width}px`, height: `${fit.box.height}px` }}
    />
  );
}

/** ITS STATE IN THE SHEET'S HEAD: when it last changed, and LIVE, which says UPDATED for a moment. */
function Doors({ slot, updated, written, lane }: {
  slot: HTMLElement | null;
  updated: boolean;
  written: number | null;
  lane: string;
}): JSX.Element | null {
  const tip = useTip();
  if (slot === null) return null;
  const word = updated ? OPTION_WORDS.updated : OPTION_WORDS.live;
  return createPortal(
    <span className={css.doors} data-option-doors="">
      {written !== null && <span className={css.changed} data-option-changed="">{OPTION_WORDS.changed(sastWhen(written, Date.now()))}</span>}
      <span
        className={css.state}
        data-option-state={updated ? 'updated' : 'live'}
        data-tip={tip(OPTION_WORDS.liveTip(lane))}
        tabIndex={0}
        aria-label={`${word}. ${OPTION_WORDS.liveTip(lane)}`}
      >
        <span className={css.stateDot} aria-hidden="true" />
        {word}
      </span>
    </span>,
    slot,
  );
}

export default function OptionWindow({ item, host, lane, doorsSlot, roomRef }: {
  /** The option, as Prototype this put it on the stage: its path, the sha it was filed with, its kind and caption. */
  item: AskItem;
  /** The note's box and lane, whose name the head's tip says. */
  host: string;
  lane: string;
  doorsSlot: HTMLElement | null;
  /** The room, which the caller listens on for a letter typed to the chat (components/kinds/page `useTypeToTalk`). */
  roomRef: RefObject<HTMLDivElement>;
}): JSX.Element {
  const door = useMediaDoor();
  const origin = door.state === 'open' ? door.origin : null;
  const live = useLivePage(item, origin);
  const laneName = useLaneDisplayName({ host, lane });
  const room = useRoom(roomRef);
  /* UPDATED, for a moment, when the lane puts up a version after the one he opened. */
  const firstSha = useRef(live.sha);
  const [updated, setUpdated] = useState(false);
  useEffect(() => {
    if (live.sha === firstSha.current) return undefined;
    firstSha.current = live.sha;
    setUpdated(true);
    const timer = window.setTimeout(() => setUpdated(false), OPTION_UPDATED_MS);
    return () => { window.clearTimeout(timer); };
  }, [live.sha]);
  const address = origin === null ? null : healedAddress(mediaAddress(origin, 'm', live.sha), door.epoch, door.reload);
  const caption = item.alt.trim() === '' ? item.id : item.alt;
  return (
    <>
      <Doors slot={doorsSlot} updated={updated} written={live.written} lane={laneName} />
      <div
        ref={roomRef}
        className={css.room}
        data-option-window={item.kind}
        data-option-version={live.sha.slice(0, 7)}
      >
        {door.state === 'shut' ? (
          <p className={css.miss} data-option-miss="">{OPTION_WORDS.shut}</p>
        ) : item.kind === 'text' ? (
          <div className={css.letter} data-option-letter="">
            {address === null ? null : <TextPiece item={{ id: item.id, alt: caption, src: address }} frame="fill" />}
          </div>
        ) : (
          <OptionPicture src={address} alt={caption} room={room} />
        )}
      </div>
    </>
  );
}
