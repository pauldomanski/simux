/**
 * THE ONE LIGHTBOX (studio brief, rule two), and it knows where it came from
 * (rule three).
 *
 * It is given a SET and a place in it, and that is the whole of its world. The
 * arrows move inside `items` and there is nothing else to move through: no
 * folder, no store, no round it could go and fetch. A lightbox that walked the
 * estate would have to be handed the estate first, which is the point of
 * taking the set as a prop rather than an address.
 *
 * WHAT OPENS IT TODAY is the chat viewer's image tab, and nothing else. It is
 * written for the four callers it does not have yet (the gallery card, an
 * inbox file card, a document door, a path in a terminal) and proven with the
 * one it has, because a lightbox made shared later is a lightbox that has
 * already learned about whoever wrote it first.
 *
 * THE KEYS live in `lib/media.mediaKeyAction`, one map for every surface,
 * including the F collision between fill and fail. This component executes the
 * action; it does not decide what a key means.
 *
 * VERDICTS ARE THE CALLER'S. `onVerdict` is absent wherever nothing is being
 * judged, and then P, F, N and R do nothing at all: the key map answers null,
 * so there is no handler quietly swallowing them and no default anybody can
 * invent later. The chat viewer passes none, which is this round's proof.
 *
 * NO VIEWER CHROME (rule seven). The frame is the interface. The counter, the
 * caption and the close mark ride in on hover or on focus and go away again,
 * and FILL takes even those off.
 *
 * THE FILL KEY IS ENTER, NOT F, and this line used to say F. `mediaKeyAction`
 * gives F to the FAIL verdict and fill to Enter; the two collided and the map
 * resolved it in Enter's favour. A header naming the wrong key is the kind of
 * thing a reader trusts over the code, so it is corrected rather than left as
 * the near miss it was.
 */

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useBackdropDismiss } from '../dialogs/useBackdropDismiss';
import RevealInFinder from './RevealInFinder';
import { HeldFilm } from './MediaTile';
import { filmsCanBeHeld } from '../../lib/filmCache';
import {
  MEDIA_ACTUAL,
  MEDIA_FITTED,
  mediaCounter,
  mediaKeyAction,
  panBy,
  stepIndex,
  zoomAbout,
  type MediaItem,
  type MediaVerdict,
  type MediaView,
} from '../../lib/media';
import { armEscapeLayer } from '../../lib/escapeLayer';
import css from './MediaLightbox.module.css';

export interface MediaLightboxProps {
  /**
   * THE CONTEXT, AND THE ONLY THING THE ARROWS CAN REACH. The round's frames,
   * the message's images, the folder's pictures. A set of one is honest and
   * common, and it draws no counter.
   */
  items: MediaItem[];
  /** Where in that set to open. Out of range is clamped, never wrapped. */
  index: number;
  /** Esc, the close mark, and a press on the ground outside the picture. */
  onClose: () => void;
  /** Said when an arrow key moves, so a caller holding a cursor of its own
   *  stays level with the lightbox. Absent callers simply do not track it. */
  onIndexChange?: (index: number) => void;
  /**
   * ONLY WHERE A VERDICT IS BEING ASKED. Absent in the chat viewer, and its
   * absence is what makes P, F, N and R inert there. Where it is present, F
   * means fail rather than fill: see the key map.
   */
  onVerdict?: (item: MediaItem, verdict: MediaVerdict) => void;
  /**
   * WHAT THE CALLER HAS RECORDED FOR THIS FRAME, in one word, or none.
   *
   * A surface that asks for a verdict has to show the verdict it took, or the
   * operator judging six frames on the keys has no way to tell a frame he
   * passed from a frame he skipped without closing the window. The WORD is the
   * caller's, because the caller owns the grammar the word is spelled in; the
   * lightbox only draws it, beside the counter, and it goes away with the rest
   * of the chrome when the frame is filled.
   */
  verdictWord?: (item: MediaItem) => string | null;
  /** The surface that opened it, for that surface's own hooks and walks. */
  surface?: string;
  

  closeOnGround?: boolean;
}

/** The scale a fitted picture is actually drawn at, which is a fact about
 *  layout rather than about state, so it is read off the element at the moment
 *  a wheel arrives. One where nothing has been measured yet, which is every
 *  environment without layout, so the arithmetic still runs. */
function drawnScale(img: HTMLImageElement | null): number {
  if (!img || !img.naturalWidth) return 1;
  const rect = img.getBoundingClientRect();
  if (!rect.width) return 1;
  return rect.width / img.naturalWidth;
}



function Film({ item, onPlayer }: {
  item: MediaItem;
  onPlayer: (player: HTMLMediaElement | null) => void;
}): JSX.Element {
  /* THE SAME FILM THE STAGE HOLDS (2026-09-25). Where this window can hold a
     film in memory, the big view plays it from lib/filmCache, keyed by sha, so
     Full size on a film the stage has already loaded opens instantly and never
     starts a second download over the same slow link. */
  if (filmsCanBeHeld() && item.src !== undefined) {
    return <HeldFilm item={item} className={css.fitted} onPlayer={onPlayer} />;
  }
  return <StreamedFilm item={item} onPlayer={onPlayer} />;
}

function StreamedFilm({ item, onPlayer }: {
  item: MediaItem;
  onPlayer: (player: HTMLMediaElement | null) => void;
}): JSX.Element {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [item.src]);
  if (failed) {
    return (
      <span className={css.refusal} data-media-refusal="" data-media-film-failed={item.id}>
        {`${item.alt ? `${item.alt}. ` : ''}This film did not load; its file could not be fetched. `
          + 'If it has only just been delivered, give it a moment and open it again.'}
      </span>
    );
  }
  return (
    <video
      ref={(el) => { onPlayer(el); }}
      className={css.fitted}
      data-media-film={item.id}
      src={item.src}
      {...(item.poster === undefined ? {} : { poster: item.poster })}
      controls
      preload="metadata"
      playsInline
      aria-label={item.alt}
      onError={() => { setFailed(true); }}
    />
  );
}



function Sound({ item, onPlayer }: {
  item: MediaItem;
  onPlayer: (player: HTMLMediaElement | null) => void;
}): JSX.Element {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [item.src]);
  return (
    <div className={css.sound} data-media-sound={item.id}>
      <span className={css.soundMark} aria-hidden="true">&#9835;</span>
      {failed
        ? (
          <span className={css.soundRefusal} data-media-refusal="" data-media-sound-failed={item.id}>
            {`${item.alt ? `${item.alt}. ` : ''}This sound did not load; its file could not be `
              + 'fetched. If it has only just been delivered, give it a moment and open it again.'}
          </span>
        )
        : (
          <audio
            ref={(el) => { onPlayer(el); }}
            className={css.soundPlayer}
            data-media-sound-player={item.id}
            src={item.src}
            controls
            preload="metadata"
            aria-label={item.alt}
            onError={() => { setFailed(true); }}
          />
        )}
    </div>
  );
}



export const STILL_FAILED_WORDS = 'This picture could not be opened.';

/** IS A PRESS ON A FITTED PICTURE ON THE GROUND AROUND IT? A fitted picture's element fills the frame and the picture is
 *  drawn inside it at its own shape (`object-fit: contain`), so the bands beside or above a picture of another shape are
 *  the element's and read to the eye as the ground. A press there is a press outside the picture. Read from the
 *  element's own box and the picture's own size at the press; false where nothing has been measured. */
export function pressOnGround(img: HTMLImageElement, x: number, y: number): boolean {
  const box = img.getBoundingClientRect();
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!box.width || !box.height || !w || !h) return false;
  const scale = Math.min(box.width / w, box.height / h);
  const left = box.left + (box.width - w * scale) / 2;
  const top = box.top + (box.height - h * scale) / 2;
  return x < left || x > left + w * scale || y < top || y > top + h * scale;
}

function Still({ item, className, style, onPicture, onGround }: {
  item: MediaItem;
  className: string;
  style?: CSSProperties;
  onPicture: (img: HTMLImageElement | null) => void;
  /** While the picture is fitted: a press on the ground around it closes the lightbox, as a press on the sheet does. */
  onGround?: () => void;
}): JSX.Element {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [item.src]);
  if (failed) {
    return (
      <span className={css.refusal} data-media-refusal="" data-media-still-failed={item.id} role="status">
        {item.error ?? STILL_FAILED_WORDS}
      </span>
    );
  }
  return (
    <img
      ref={(el) => { onPicture(el); }}
      className={className}
      {...(style === undefined ? {} : { style })}
      src={item.src}
      alt={item.alt}
      draggable={false}
      onError={() => { setFailed(true); }}
      {...(onGround === undefined ? {} : {
        onClick: (event: ReactMouseEvent<HTMLImageElement>) => {
          if (pressOnGround(event.currentTarget, event.clientX, event.clientY)) onGround();
        },
      })}
    />
  );
}

export default function MediaLightbox({
  items, index, onClose, onIndexChange, onVerdict, verdictWord, surface, closeOnGround = false,
}: MediaLightboxProps): JSX.Element | null {
  const total = items.length;
  /* THE ELEMENT THAT IS MAKING SOUND, so it can be stopped. */
  /* HTMLMediaElement is the base both a film and a sound answer to, and it
   * carries pause, load and removeAttribute, which is all the teardown needs.
   * It is filled by a CALLBACK ref rather than handed to the element as an
   * object ref: React types a <video> ref as Ref<HTMLVideoElement> and an
   * <audio> ref as Ref<HTMLAudioElement>, and no single object ref satisfies
   * both. A callback takes either and narrows nothing away. */
  const player = useRef<HTMLMediaElement | null>(null);
  const [cursor, setCursor] = useState(() => stepIndex(index, 0, total));
  const [view, setView] = useState<MediaView>(MEDIA_FITTED);
  const [fill, setFill] = useState(false);
  const dialog = useRef<HTMLDivElement | null>(null);
  const frame = useRef<HTMLDivElement | null>(null);
  const picture = useRef<HTMLImageElement | null>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const backdrop = useBackdropDismiss(onClose);

  /* EVERY PICTURE OPENS FITTED. A zoom carried across an arrow key would show
   * the next frame at the last frame's magnification and pan, which is a
   * different picture from the one the operator asked for. */
  useEffect(() => {
    setView(MEDIA_FITTED);
  }, [cursor]);

  /* THE SET CAN SHRINK UNDER IT. A caller closing one of its tabs leaves the
   * cursor past the end, and a lightbox drawing nothing is a lightbox the
   * operator has to guess about. */
  useEffect(() => { setCursor((held) => stepIndex(held, 0, total)); }, [total]);

  /* ESC RETURNS FOCUS WHERE IT CAME FROM. The tile that opened this is the
   * element the operator's hand was on, and a modal that closes into nothing
   * leaves the whole window keyless. Layout effect so the element is caught
   * before React has moved focus anywhere. */
  useLayoutEffect(() => {
    const came = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    return () => {
      if (came && came.isConnected) came.focus();
    };
  }, []);

  /* ESCAPE CLOSES THE VIEWER FROM WHEREVER FOCUS IS, played or not (4 Oct 2026).
   * Round 1346 found that Escape closed a film before Play and not after. The
   * close lived only in the sheet's own keydown handler, which hears a key only
   * while focus is inside the sheet and the key reaches it by bubbling. Once a
   * film plays, its transport owns the key: the press is consumed by the media
   * controls, or focus has left the sheet, and the handler never runs. The
   * estate's escape layer listens on the window in the capture phase, before
   * any element can take the key, and closes only its top layer, so a dialog
   * opened over the viewer (armed later, so above it) still takes its own
   * Escape first. Space and the arrow keys are not touched: they stay with the
   * film and the sheet's own handler. */
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  useEffect(() => armEscapeLayer(() => { closeNow.current(); }), []);

  /* A DRAG PANS, and the pointer is allowed to leave the frame while it does:
   * a drag that stopped at the edge of the picture would strand the operator
   * mid gesture. Nothing moves while the picture is fitted. */
  useEffect(() => {
    const move = (event: MouseEvent): void => {
      const from = drag.current;
      if (!from) return;
      drag.current = { x: event.clientX, y: event.clientY };
      setView((held) => panBy(held, event.clientX - from.x, event.clientY - from.y));
    };
    const up = (): void => { drag.current = null; };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, []);

  /* THE CURSOR'S PLACE IN THE SET, and it is read BEFORE the empty guard on
   * purpose. stepIndex answers 0 for a set of none, so this costs nothing
   * here, and it lets the teardown effect below stand above the guard where a
   * hook is allowed to live. */
  const at = stepIndex(cursor, 0, total);

  /* A FILM HE HAS ARROWED AWAY FROM MUST STOP, and this was built in from the
   * start rather than found later: a film still playing behind a card he has
   * left is hard to reproduce and easy to ship.
   *
   * PAUSING IS NOT ENOUGH ON ITS OWN. A paused element keeps its buffer and,
   * with a 30 MB film, keeps pulling bytes it was part way through. Dropping
   * the source and calling load() is what actually stops the stream, which is
   * the same reason studio's payload design tears the element down before the
   * next poster draws rather than trusting a pause.
   *
   * THE ELEMENT IS CAPTURED IN THE EFFECT BODY, not read from the ref inside
   * the cleanup. React commits the next frame's DOM before it runs the
   * previous effect's cleanup, so `player.current` at cleanup time is already
   * the element he has moved TO. Reading it there would pause the new film and
   * leave the old one playing, which is the exact bug this exists to prevent.
   *
   * IT SITS ABOVE THE EMPTY GUARD BECAUSE A HOOK MAY NOT SIT UNDER A RETURN.
   * It used to stand below `if (total === 0) return null`, so this component
   * called sixteen hooks for an empty set and seventeen for a full one, and a
   * set that FILLED while the lightbox was mounted crashed the tree with
   * "Rendered more hooks than during the previous render" and drew nothing at
   * all. Measured in tests/mediaLightboxHookOrder.test.tsx, which fails if
   * React ever stops minding. Neither caller can reach it today: the gallery
   * guards on `frames.length > 0` and the chat viewer's set always holds at
   * least its own tab. It was a landmine laid for the four callers this file's
   * own header says it is written for and does not have yet.
   */
  useEffect(() => {
    const leaving = player.current;
    return () => {
      if (leaving === null) return;
      leaving.pause();
      leaving.removeAttribute('src');
      leaving.load();
    };
  }, [at]);

  if (total === 0) return null;
  const item = items[at]!;
  const counter = mediaCounter(at, total);

  const move = (step: number): void => {
    const next = stepIndex(at, step, total);
    if (next === at) return;
    setCursor(next);
    onIndexChange?.(next);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const action = mediaKeyAction(event.key, { verdicts: onVerdict !== undefined });
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    switch (action.kind) {
      case 'step':
        move(action.step);
        return;
      case 'size':
        setView((held) => (held.zoom === null ? MEDIA_ACTUAL : MEDIA_FITTED));
        return;
      case 'fill':
        setFill((held) => !held);
        return;
      case 'close':
        onClose();
        return;
      case 'verdict':
        onVerdict?.(item, action.verdict);
    }
  };

  const onWheel = (event: ReactWheelEvent<HTMLDivElement>): void => {
    const box = frame.current?.getBoundingClientRect();
    if (!box) return;
    /* NO preventDefault, and it is a decision: React registers `wheel` at the
     * root as a PASSIVE listener, so a refusal here is refused in turn and
     * logged. Nothing under this sheet can scroll anyway; it is fixed over the
     * whole window.
     *
     * A pinch on a trackpad arrives as a wheel with ctrl held. It is the same
     * gesture as far as the frame is concerned, so it takes the same path. */
    const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015));
    const pointer = {
      x: event.clientX - (box.left + box.width / 2),
      y: event.clientY - (box.top + box.height / 2),
    };
    setView((held) => zoomAbout(held, drawnScale(picture.current), factor, pointer));
  };

  const size = view.zoom === null ? 'fit' : view.zoom === 1 ? 'actual' : 'zoom';
  const said = verdictWord?.(item) ?? null;


  const sheet = (
    <div
      ref={dialog}
      className={css.lightbox}
      data-media-lightbox=""
      {...(surface ? { 'data-media-surface': surface } : {})}
      data-media-index={String(at)}
      data-media-count={String(total)}
      data-media-size={size}
      data-media-zoom={view.zoom === null ? 'fit' : String(view.zoom)}
      data-media-fill={fill ? 'on' : 'off'}
      data-media-pan={view.zoom === null
        ? 'none'
        : `${Math.round(view.x)},${Math.round(view.y)}`}
      data-media-verdicts={onVerdict === undefined ? 'off' : 'on'}
      data-media-verdict={said ?? ''}
      /* THE SOURCE THAT BELONGS TO THIS FRAME, said on the sheet. Nothing draws
       * it yet: the flip, the wipe and the loupe are phase two. It is read
       * here so that a set whose frames lost their own sources fails a test
       * rather than being discovered the day somebody builds the flip. */
      data-media-compare={item.compare?.src ?? ''}
      role="dialog"
      aria-modal="true"
      aria-label={item.alt || 'Picture'}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      /* A PRESS AND A RELEASE, BOTH ON THE GROUND. The shared hook is the
       * estate's law about backdrop dismissal: a drag that began on the
       * picture and ended past its edge is a pan that overshot, not a request
       * to close. */
      {...backdrop}
    >
      <div
        ref={frame}
        className={css.frame}
        data-media-item={item.id}
        onWheel={onWheel}
        onMouseDown={(event) => {
          if (view.zoom === null) return;
          drag.current = { x: event.clientX, y: event.clientY };
          event.preventDefault();
        }}
      >
        {item.src === undefined
          ? (item.error !== undefined
            ? (
              <span className={css.refusal} data-media-refusal="" data-media-still-failed={item.id} role="status">
                {item.error}
              </span>
            )
            : <span className={css.waiting} data-media-waiting="">Loading the picture.</span>)
          : item.kind === 'video'
            ? (
              

              <Film
                key={item.id}
                item={item}
                onPlayer={(el) => { player.current = el; }}
              />
            )
            : item.kind === 'audio'
              ? (
                <Sound
                  key={item.id}
                  item={item}
                  onPlayer={(el) => { player.current = el; }}
                />
              )
              : (
                <Still
                  key={item.id}
                  item={item}
                  className={view.zoom === null ? css.fitted : css.zoomed}
                  {...(view.zoom === null ? {} : {
                    style: {
                      transform:
                        `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
                    },
                  })}
                  onPicture={(el) => { picture.current = el; }}
                  {...(closeOnGround && view.zoom === null ? { onGround: onClose } : {})}
                />
              )}
      </div>
      {/* THE CHROME, AND IT GETS OUT OF THE WAY. On hover, on focus, and never
          while the frame is filled. */}
      <div className={css.chrome} data-media-chrome={fill ? 'off' : 'on'} hidden={fill}>
        {counter && <span className={css.counter} data-media-counter="">{counter}</span>}
        {said !== null && (
          <span className={css.verdict} data-media-verdict-word="">{said}</span>
        )}
        <span className={css.caption} data-media-caption="">{item.alt}</span>
        {
}
        {item.sourcePath !== undefined && (
          <RevealInFinder
            serverPath={item.sourcePath}
            url={item.downloadUrl ?? null}
            caption={item.alt}
            surface="lightbox"
          />
        )}
        <button
          type="button"
          className={css.close}
          data-media-close=""
          aria-label="Close this picture"
          onClick={onClose}
        >
          x
        </button>
      </div>
    </div>
  );

  return createPortal(sheet, document.body);
}
