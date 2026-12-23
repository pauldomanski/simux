

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { rowHost, type AnswerRowRead, type Delivery } from '../../../lib/answers';
import { deliveryTarget } from '../../../lib/artifactDelivery';
import { pressDeliveryDoor } from '../../../lib/deliveryPress';
import { stagePresentation } from '../../../lib/stageMedia';
import { useTip } from '../../../lib/tips';
import { HandedPictureKey } from '../../prototype/PrototypeKey';
import DocActions from '../DocActions';
import type { KindProps } from '../types';
import HandedInline from '../HandedInline';
import { noteWords } from './noteWords';
import { keepPictureSize, usePictureSrc } from './usePictureSrc';
import { PICTURE_WORDS, pictureFacts, pictureView, scrollToKeep, type PictureMode, type Size } from './view';
import css from './Picture.module.css';

/** How far the picture stands in from its room's edges, in points. */
export const ROOM_PAD = 32;

/** A press that moves further than this is a drag, not a press. */
const DRAG_SLOP = 4;

/** A picture whose size is not known yet: read, but out of the room's layout. */
const HIDDEN = { position: 'absolute', width: '1px', height: '1px' } as const;

/** The arrow keys, as the way each looks around a picture larger than the room. */
const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

/** The room an element offers, kept current as the stage resizes. */
function useRoom(): [RefObject<HTMLDivElement>, Size | null] {
  const ref = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return undefined;
    const read = (): void => {
      const next = { width: el.clientWidth, height: el.clientHeight };
      setRoom((was) => (was !== null && was.width === next.width && was.height === next.height ? was : next));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, room];
}

/* ---- THE DOORS, in the sheet's head -------------------------------------------------------------------------------- */

type Door = 'view' | 'download';

/** How long a key says what its press came to, in ms, before it reads View or Download again. */
const SAID_MS = 4_000;

/** VIEW AND DOWNLOAD, THE ONE PAIR (../DocActions), in the sheet's head beside Close, as calm outlines like the head's
 *  other doors. View opens the picture in its own app on his Mac, as a document's View does (../document `MainDoors`);
 *  Download saves it to his Downloads. Each key says what its press came to in its own word for a few seconds, with the
 *  whole sentence in its tip, and neither takes a second press while a door is at work. */
function Doors({ slot, delivery, host, name }: {
  slot: HTMLElement | null;
  delivery: Delivery;
  host: string;
  name: string;
}): JSX.Element | null {
  const tip = useTip();
  const [busy, setBusy] = useState<Door | null>(null);
  const [said, setSaid] = useState<Partial<Record<Door, { words: string; tip: string }>>>({});
  const timers = useRef<number[]>([]);
  useEffect(() => () => { for (const t of timers.current) window.clearTimeout(t); }, []);
  const press = (door: Door): void => {
    void pressDeliveryDoor(door === 'view' ? 'app' : 'download', delivery, host, {
      report: (step) => {
        if (step.kind === 'working') {
          setBusy(door);
          /* At work, the key says Opening or Saving itself (../DocActions); its tip says how far the door has got. */
          const text = step.said?.text ?? null;
          setSaid((was) => ({ ...was, [door]: text === null ? undefined : { words: '', tip: text } }));
          return;
        }
        setBusy(null);
        const ok = step.said.tone !== 'fault';
        const words = !ok ? PICTURE_WORDS.couldNot : door === 'download' ? step.said.text : PICTURE_WORDS.opened;
        setSaid((was) => ({ ...was, [door]: { words, tip: step.said.text } }));
        timers.current.push(window.setTimeout(() => setSaid((was) => ({ ...was, [door]: undefined })), SAID_MS));
      },
    });
  };
  if (slot === null) return null;
  const word = (door: Door): string | undefined => (said[door]?.words ?? '') || undefined;
  

  return createPortal(
    <DocActions
      head
      name={name}
      busy={busy}
      labels={{ view: word('view'), download: word('download') }}
      onOpen={() => press('view')}
      onDownload={() => press('download')}
      attrs={{
        view: { 'data-stage-media-door': 'view', 'data-tip': tip(said.view?.tip ?? PICTURE_WORDS.viewTip) },
        download: { 'data-stage-media-door': 'download', 'data-tip': tip(said.download?.tip ?? PICTURE_WORDS.downloadTip) },
      }}
    />,
    slot,
  );
}

/* ---- THE PICTURE ON THE STAGE -------------------------------------------------------------------------------------- */

/** Is this key press one the picture may take? Never a chord, a held key, a composing press, or a key meant for a
 *  button, a link or a field the press landed on. */
function pictureKey(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return false;
  const at = event.target instanceof Element ? event.target : null;
  return at === null || at.closest('button, a, input, textarea, select, [contenteditable="true"]') === null;
}

export function StagePicture({ row, delivery, doorsSlot }: { row: AnswerRowRead; delivery: Delivery; doorsSlot: HTMLElement | null }): JSX.Element {
  const host = rowHost(row);
  const target = useMemo(() => deliveryTarget(delivery, '~', host), [delivery, host]);
  const words = useMemo(() => noteWords(row), [row]);
  const read = usePictureSrc(target, PICTURE_WORDS.miss);
  const src = read.kind === 'picture' ? read.src : null;
  const [own, setOwn] = useState<Size | null>(read.kind === 'picture' ? read.own : null);
  useEffect(() => {
    if (read.kind === 'picture') setOwn(read.own);
    else setOwn(null);
  }, [read]);
  const [roomRef, room] = useRoom();
  const [mode, setMode] = useState<PictureMode>('whole');
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const inner = room === null ? null : { width: room.width - 2 * ROOM_PAD, height: room.height - 2 * ROOM_PAD };
  const view = own === null || inner === null ? null : pictureView(own, inner, ratio, mode);
  const zoom = view?.zoom ?? null;

  /* WHERE THE ZOOM KEEPS HIS POINT: the share of the picture he pressed and where his pointer was, applied once the new
   * box is laid out. A key zoom keeps the middle. */
  const anchor = useRef<{ at: { x: number; y: number }; pointer: { x: number; y: number } } | null>(null);
  const toggle = useCallback((at?: { x: number; y: number }, pointer?: { x: number; y: number }) => {
    if (zoom === null) return;
    const el = roomRef.current;
    anchor.current = {
      at: at ?? { x: 0.5, y: 0.5 },
      pointer: pointer ?? { x: (el?.clientWidth ?? 0) / 2, y: (el?.clientHeight ?? 0) / 2 },
    };
    setMode((was) => (was === 'whole' ? 'near' : 'whole'));
  }, [zoom, roomRef]);
  useLayoutEffect(() => {
    const el = roomRef.current;
    if (el === null || view === null || room === null) return;
    if (!view.scrolls) {
      el.scrollLeft = 0;
      el.scrollTop = 0;
      anchor.current = null;
      return;
    }
    const keepAt = anchor.current;
    if (keepAt === null) return;
    anchor.current = null;
    const to = scrollToKeep(keepAt.at, keepAt.pointer, view.box, room, ROOM_PAD);
    el.scrollLeft = to.left;
    el.scrollTop = to.top;
  }, [mode, view?.scrolls, view?.box.width, view?.box.height]); // eslint-disable-line react-hooks/exhaustive-deps

  /* A PRESS ZOOMS, A DRAG LOOKS AROUND. */
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean; id: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || view === null) return;
    const el = roomRef.current;
    if (el === null) return;
    drag.current = { x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false, id: event.pointerId };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const now = drag.current;
    const el = roomRef.current;
    if (now === null || el === null || now.id !== event.pointerId || view === null || !view.scrolls) return;
    const dx = event.clientX - now.x;
    const dy = event.clientY - now.y;
    if (!now.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
    if (!now.moved) {
      now.moved = true;
      setDragging(true);
      try { el.setPointerCapture(event.pointerId); } catch { /* a pointer the page no longer holds */ }
    }
    el.scrollLeft = now.left - dx;
    el.scrollTop = now.top - dy;
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const now = drag.current;
    drag.current = null;
    setDragging(false);
    if (now === null || now.moved || now.id !== event.pointerId) return;
    const el = roomRef.current;
    const img = el?.querySelector('img');
    if (el === null || img === null || img === undefined) return;
    const box = img.getBoundingClientRect();
    const onPicture = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    /* Whole, only a press on the picture zooms; near, a press anywhere in the room brings it back. */
    if (mode === 'whole' && !onPicture) return;
    const roomBox = el.getBoundingClientRect();
    toggle(
      { x: box.width > 0 ? (event.clientX - box.left) / box.width : 0.5, y: box.height > 0 ? (event.clientY - box.top) / box.height : 0.5 },
      { x: event.clientX - roomBox.left, y: event.clientY - roomBox.top },
    );
  };

  /* THE KEYS, while the keyboard is on the sheet: Space zooms and brings back, Escape brings a zoomed picture back
   * before it closes the sheet, the arrows look around a picture larger than the room. Heard on the sheet itself, so a
   * key reaches the picture without a press on it first, ahead of the sheet's own Escape. */
  const rootRef = useRef<HTMLDivElement>(null);
  const keyState = useRef({ mode, zoom, scrolls: view?.scrolls ?? false, toggle });
  keyState.current = { mode, zoom, scrolls: view?.scrolls ?? false, toggle };
  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return undefined;
    const sheet = root.closest<HTMLElement>('[data-lane-sheet]') ?? root;
    const onKey = (event: KeyboardEvent): void => {
      if (!pictureKey(event)) return;
      const now = keyState.current;
      if ((event.key === ' ' || event.key === 'z' || event.key === 'Z') && now.zoom !== null) {
        if (event.repeat) { event.preventDefault(); return; }
        event.preventDefault();
        now.toggle();
        return;
      }
      if (event.key === 'Escape' && now.mode === 'near') {
        event.preventDefault();
        event.stopPropagation();
        now.toggle();
        return;
      }
      const step = ARROWS[event.key];
      const el = roomRef.current;
      if (step !== undefined && now.scrolls && el !== null) {
        event.preventDefault();
        const by = event.shiftKey ? 240 : 64;
        el.scrollBy({ left: step[0] * by, top: step[1] * by });
      }
    };
    sheet.addEventListener('keydown', onKey);
    return () => sheet.removeEventListener('keydown', onKey);
  }, [roomRef]);

  const at = view === null ? null : view.scrolls ? 'true' : mode === 'near' ? 'enlarged' : view.scale >= 0.995 ? 'true' : 'fit';
  /* The pointer says what a press does: on the whole picture it zooms; near, the room looks around or brings it back. */
  const roomCursor = view === null || zoom === null || mode === 'whole' ? '' : view.scrolls ? (dragging ? css.grabbing : css.grab) : css.zoomOut;
  const pictureCursor = view !== null && zoom !== null && mode === 'whole' ? css.zoomIn : '';
  const tip = useTip();
  const name = words.caption ?? delivery.label ?? '';
  return (
    <div ref={rootRef} className={css.stage} data-stage-note="picture" data-stage-media="picture" data-picture-mode={mode}>
      <Doors slot={doorsSlot} delivery={delivery} host={host} name={name} />
      {/* PROTOTYPE THIS (lib/prototypeThis), first in the head, when the media door serves the picture. */}
      <HandedPictureKey row={row} delivery={delivery} caption={name} doorsSlot={doorsSlot} />
      <div className={css.layout}>
        <div
          ref={roomRef}
          className={`${css.room} ${view?.scrolls ? css.roomScroll : ''} ${roomCursor}`}
          data-stage-picture-room=""
          data-stage-picture-at={at ?? ''}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => { drag.current = null; setDragging(false); }}
        >
          {src !== null && (
            <img
              className={`${css.picture} ${view !== null ? css.pictureShown : ''} ${pictureCursor}`}
              src={src}
              alt={name}
              draggable={false}
              data-stage-picture=""
              data-stage-picture-size={view === null ? '' : `${view.box.width}x${view.box.height}`}
              /* Until its own size is known it is read out of sight, so a large picture never pushes the room. */
              style={view === null ? HIDDEN : { width: `${view.box.width}px`, height: `${view.box.height}px` }}
              onLoad={(event) => {
                const img = event.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  const size = { width: img.naturalWidth, height: img.naturalHeight };
                  setOwn((was) => (was !== null && was.width === size.width && was.height === size.height ? was : size));
                  if (target !== null) keepPictureSize(target, img.currentSrc || img.src, size);
                }
              }}
            />
          )}
          {target === null && <p className={css.miss} data-stage-media-miss="">{PICTURE_WORDS.noFile}</p>}
          {target !== null && read.kind === 'reading' && (
            <span className={css.waiting} aria-label={PICTURE_WORDS.reading} data-stage-media-waiting="" />
          )}
          {read.kind === 'miss' && <p className={css.miss} data-stage-media-miss="">{read.detail}</p>}
        </div>
        <aside className={css.label} data-stage-media-caption="" aria-label={PICTURE_WORDS.kicker}>
          <div className={css.labelInner}>
            <p className={css.kicker}>{PICTURE_WORDS.kicker}</p>
            {name !== '' && <h2 className={css.caption} data-picture-caption="">{name}</h2>}
            {/* THE PICTURE'S OWN FACTS AND ITS ONE ZOOM, each on a line that keeps its height while the picture is read,
                so nothing in the label moves when it arrives. */}
            <p className={css.facts} data-stage-picture-facts="">
              {own !== null && view !== null ? pictureFacts(own, view.scale) : read.kind === 'miss' ? '' : PICTURE_WORDS.reading}
            </p>
            <div className={css.zoomRow}>
              {zoom !== null && (
                <button
                  type="button"
                  className={css.zoom}
                  data-picture-zoom={zoom}
                  aria-keyshortcuts="Space"
                  data-tip={tip(`${PICTURE_WORDS.zoom[zoom]} (${PICTURE_WORDS.zoomKey})`)}
                  onClick={() => toggle()}
                >
                  {PICTURE_WORDS.zoom[zoom]}
                  <span className={css.key} aria-hidden="true">{PICTURE_WORDS.zoomKey}</span>
                </button>
              )}
            </div>
            {(words.lead !== null || words.points.length > 0) && (
              <div className={css.words} data-picture-words="">
                {words.lead !== null && <p className={css.lead}>{words.lead}</p>}
                {words.more.map((line, i) => <p key={`m${i}`} className={css.more}>{line}</p>)}
                {words.points.length > 0 && (
                  <ul className={css.points}>
                    {words.points.map((line, i) => <li key={`p${i}`} className={css.point}>{line}</li>)}
                  </ul>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

/* ---- THE TYPE'S PRESENTER ------------------------------------------------------------------------------------------ */

export default function PicturePresenter({ where, row, today, doorsSlot }: KindProps): JSX.Element {
  const presented = useMemo(() => (row === null ? null : stagePresentation(row)), [row]);
  

  if (where === 'inline') return <HandedInline row={row} slug="picture" today={today} />;
  if (where !== 'stage' || row === null || presented === null || presented.look !== 'picture' || presented.delivery === null) {
    return <>{today}</>;
  }
  return <StagePicture row={row} delivery={presented.delivery} doorsSlot={doorsSlot} />;
}
