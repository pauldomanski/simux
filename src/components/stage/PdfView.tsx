/* A PDF, FILLING THE ROOM IT IS GIVEN, EVERY PAGE IN ORDER, SCROLLED AND ZOOMED BY HIM (ask 083851; lib/pdfView says why
 * it is drawn this way, from WebKit's own source).
 *
 * ONE FRAME OF THE WHOLE FILE, drawn by the WebView's own PDF view, as wide as the room times his zoom and as tall as that
 * view lays out every page at that width, so its own fit is the full width and page 1 stands at the top. The ROOM scrolls
 * it, both ways once he has zoomed in; the frame itself never scrolls and takes no pointer.
 *
 * HIS ZOOM IS SIMUX'S, AND ZOOMS THE PDF ONLY. Command or Control with the wheel, and a trackpad pinch (WebKit sends a
 * pinch as gesture events, Chromium as a wheel with Control held), make the frame wider and taller about the point under
 * his pointer; the event is the PDF's, so the app itself never zooms. A plain wheel is left alone and scrolls the room.
 * A clear layer over the frame takes the pointer, because a frame's own document keeps its wheel to itself.
 *
 * ADAPTIVE: a new size (his zoom, the window, the stage) is drawn at once by scaling the frame already there, and once it
 * has held still the frame is laid out again at that size, a fresh frame over the old one until it has drawn. Fresh,
 * because a WebKit before 8 Aug 2026 keeps the first scale a frame's PDF chose for as long as the frame lives.
 *
 * A PDF WHOSE PAGES CANNOT BE COUNTED (its page tree packed into compressed streams) is framed at the room's own size,
 * takes the pointer and scrolls itself, as before. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  clampPdfZoom, pdfAddress, pdfCanvas, pdfFrameBox, pdfScrollKeeping, pdfWheelZoomFactor, PDF_SETTLE_MS, type PdfFrameBox,
} from '../../lib/pdfView';
import type { PdfFacts, Size } from '../../lib/stageMedia';
import { docPlaceSaver, readDocPlace } from '../../lib/docPlace';
import css from './PdfView.module.css';

/** How long a frame may take to say it has loaded before it is shown anyway. */
const FRAME_GRACE_MS = 1_200;
/** How long after a frame says it has loaded before it replaces the one under it, so its pages are drawn by then (a PDF
 *  view paints a moment after its frame says it has loaded, so a shorter wait shows a blank between the two). */
const FRAME_PAINT_MS = 350;

/** A pinch in WebKit, which sends gesture events rather than a wheel with Control. */
interface PinchEvent extends UIEvent {
  scale?: number;
  clientX?: number;
  clientY?: number;
}



const drawnPdfs = new Set<string>();

/** One frame as it was laid out: the box it was mounted at, and whether it has drawn. */
interface Laid {
  key: number;
  box: PdfFrameBox;
  ready: boolean;
}

export interface PdfViewProps {
  /** The file's address for a frame, or null while it is being read. */
  src: string | null;
  /** Why it will not be drawn, in words, or null. */
  miss: string | null;
  /** What the file says of itself (its pages and their size), or null while unknown. */
  facts: PdfFacts | null;
  /** Its name, for a screen reader. */
  label: string;
  /** What stands in the room until the first frame has drawn (a reading line, its name). */
  cover?: ReactNode;
  /** What stands in the room when it will not be drawn. Absent: the miss's own words. */
  missed?: ReactNode;
  /** The room's own class, so each place keeps its own ground and edge. */
  className?: string;
  /** Hooks the place that draws it keeps on the room. */
  roomAttrs?: Record<string, string | number | undefined>;
  

  placeKey?: string | null;
}

function same(a: Size, b: Size): boolean {
  return Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
}

/** A NEW FILE STARTS OVER: its own frames, at the room's width. */
export default function PdfView(props: PdfViewProps): JSX.Element {
  return <PdfRoom key={props.src ?? ''} {...props} />;
}

function PdfRoom({ src, miss, facts, label, cover, missed, className, roomAttrs, placeKey = null }: PdfViewProps): JSX.Element {
  const roomRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const el = roomRef.current;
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

  /* WHERE HE LEFT THIS FILE, read once as the view is drawn: his zoom is the first zoom, and his scroll is put back as
   * soon as the canvas stands (below), before the first paint. */
  const left = useRef(placeKey === null ? null : readDocPlace(placeKey));
  const [zoom, setZoom] = useState(() => clampPdfZoom(left.current?.zoom ?? 1));
  const target = pdfFrameBox(room, zoom, facts);
  const counted = target?.counted ?? false;

  /* THE FRAMES AS LAID OUT: the first at once, every new size once it has held still. */
  const [laid, setLaid] = useState<Laid[]>([]);
  const nextKey = useRef(1);
  const address = src === null ? null : pdfAddress(src);
  const shown = address !== null && miss === null;
  const targetKey = target === null ? '' : `${target.width}x${target.height}:${target.counted ? 1 : 0}`;
  useEffect(() => {
    if (!shown || target === null) return undefined;
    const lay = (): void => {
      setLaid((was) => {
        const newest = was[was.length - 1];
        if (newest !== undefined && same(newest.box, target) && newest.box.counted === target.counted) return was;
        const key = nextKey.current;
        nextKey.current += 1;
        /* The first frame of a PDF drawn before in this session stands at once: it is the same file at the same place. */
        return [...was, { key, box: target, ready: was.length === 0 && address !== null && drawnPdfs.has(address) }];
      });
    };
    if (laid.length === 0) {
      lay();
      return undefined;
    }
    const timer = window.setTimeout(lay, PDF_SETTLE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- laid out on the size alone; `laid` is read, not watched
  }, [shown, targetKey]);

  /* A FRAME THAT HAS DRAWN REPLACES EVERY FRAME UNDER IT. */
  const markReady = (key: number): void => {
    if (address !== null) drawnPdfs.add(address);
    setLaid((was) => {
      const at = was.findIndex((f) => f.key === key);
      if (at < 0 || was[at]!.ready) return was;
      return was.slice(at).map((f, i) => (i === 0 ? { ...f, ready: true } : f));
    });
  };
  const readyTimers = useRef(new Map<number, number>());
  useEffect(() => () => { for (const t of readyTimers.current.values()) window.clearTimeout(t); }, []);
  const soon = (key: number, ms: number): void => {
    if (readyTimers.current.has(key)) window.clearTimeout(readyTimers.current.get(key)!);
    readyTimers.current.set(key, window.setTimeout(() => { readyTimers.current.delete(key); markReady(key); }, ms));
  };
  const newestKey = laid.length === 0 ? null : laid[laid.length - 1]!.key;
  useEffect(() => {
    if (newestKey === null) return;
    soon(newestKey, FRAME_GRACE_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one grace per frame
  }, [newestKey]);

  /* HIS ZOOM, about the point under his pointer: the scroll that keeps it there is set once the new size has drawn. */
  const live = useRef({ zoom, room, target, counted });
  live.current = { zoom, room, target, counted };
  const pending = useRef<{ left: number; top: number } | null>(null);
  const zoomTo = (next: number, at?: { clientX: number; clientY: number }): void => {
    const el = roomRef.current;
    const now = live.current;
    if (el === null || now.room === null || now.target === null || !now.counted) return;
    const z = clampPdfZoom(next);
    if (Math.abs(z - now.zoom) < 0.0005) return;
    const after = pdfFrameBox(now.room, z, facts);
    if (after === null) return;
    const box = el.getBoundingClientRect();
    const place = at === undefined
      ? { x: now.room.width / 2, y: now.room.height / 2 }
      : { x: at.clientX - box.left, y: at.clientY - box.top };
    pending.current = pdfScrollKeeping(now.room, now.target, after, { left: el.scrollLeft, top: el.scrollTop }, place);
    setZoom(z);
  };
  useLayoutEffect(() => {
    const want = pending.current;
    const el = roomRef.current;
    if (want === null || el === null) return;
    pending.current = null;
    el.scrollLeft = want.left;
    el.scrollTop = want.top;
  });

  /* PUT HIS PLACE BACK once the canvas stands (the room can scroll only then), in the same commit and so before the first
   * paint. Nothing is saved before that, so the top the room opens at never overwrites the place he left. */
  const restored = useRef(left.current === null);
  const canvasUp = room !== null && target !== null && counted;
  useLayoutEffect(() => {
    const el = roomRef.current;
    const want = left.current;
    if (restored.current || !canvasUp || el === null || want === null) return;
    restored.current = true;
    el.scrollLeft = want.x;
    el.scrollTop = want.y;
  }, [canvasUp]);
  /* KEEP IT AS HE MOVES: the scroll, and the zoom, at most every 250 ms, and once more as the view goes. */
  const saver = useRef<ReturnType<typeof docPlaceSaver> | null>(null);
  useEffect(() => {
    if (placeKey === null) return undefined;
    const mine = docPlaceSaver(placeKey);
    saver.current = mine;
    return () => { mine.flush(); if (saver.current === mine) saver.current = null; };
  }, [placeKey]);
  const keep = (): void => {
    const el = roomRef.current;
    if (el === null || !restored.current || !live.current.counted) return;
    saver.current?.push({ x: el.scrollLeft, y: el.scrollTop, zoom: live.current.zoom });
  };
  useEffect(keep, [zoom]);
  useEffect(() => {
    const el = roomRef.current;
    if (el === null || placeKey === null) return undefined;
    el.addEventListener('scroll', keep, { passive: true });
    return () => el.removeEventListener('scroll', keep);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `keep` reads refs only
  }, [placeKey]);

  const tools = useRef({ zoomTo });
  tools.current = { zoomTo };
  useEffect(() => {
    const el = roomRef.current;
    if (el === null) return undefined;
    let pinch: { base: number } | null = null;
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return;
      if (!live.current.counted) return;
      /* The wheel is the PDF's: the app's own page never zooms under it. */
      event.preventDefault();
      if (pinch !== null) return;
      tools.current.zoomTo(live.current.zoom * pdfWheelZoomFactor(event.deltaY, event.deltaMode), {
        clientX: event.clientX, clientY: event.clientY,
      });
    };
    const onPinchStart = (event: Event): void => {
      if (!live.current.counted) return;
      event.preventDefault();
      pinch = { base: live.current.zoom };
    };
    const onPinch = (event: Event): void => {
      if (!live.current.counted) return;
      event.preventDefault();
      const gesture = event as PinchEvent;
      if (pinch === null || typeof gesture.scale !== 'number') return;
      const at = typeof gesture.clientX === 'number' && typeof gesture.clientY === 'number'
        ? { clientX: gesture.clientX, clientY: gesture.clientY }
        : undefined;
      tools.current.zoomTo(pinch.base * gesture.scale, at);
    };
    const onPinchEnd = (event: Event): void => {
      if (live.current.counted) event.preventDefault();
      pinch = null;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onPinchStart);
    el.addEventListener('gesturechange', onPinch);
    el.addEventListener('gestureend', onPinchEnd);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onPinchStart);
      el.removeEventListener('gesturechange', onPinch);
      el.removeEventListener('gestureend', onPinchEnd);
    };
  }, []);

  const canvas = room === null || target === null ? null : pdfCanvas(room, target);
  const anyReady = laid.some((f) => f.ready);
  /* A ROOM NOT YET MEASURED (hidden, or a test's document) still shows the file: one frame filling the room, until the
   * room has a size and the frame is laid out at it. */
  const unsized = shown && address !== null && canvas === null;
  return (
    <div
      ref={roomRef}
      className={`${css.room} ${counted ? css.roomScrolls : ''} ${className ?? ''}`}
      tabIndex={counted ? 0 : -1}
      data-pdf-room=""
      data-pdf-zoom={Math.round(zoom * 1000) / 1000}
      data-pdf-counted={counted ? 'yes' : 'no'}
      {...roomAttrs}
    >
      {canvas !== null && target !== null && (
        <div
          className={css.canvas}
          style={{ width: `${canvas.width}px`, height: `${canvas.height}px` }}
          data-pdf-canvas={`${canvas.width}x${canvas.height}`}
        >
          {shown && address !== null && laid.map((frame) => (
            <iframe
              key={frame.key}
              className={`${css.frame} ${frame.ready ? css.frameReady : ''} ${counted ? '' : css.frameOwn}`}
              style={{
                left: `${canvas.left}px`,
                width: `${frame.box.width}px`,
                height: `${frame.box.height}px`,
                transform: same(frame.box, target)
                  ? undefined
                  : `scale(${target.width / frame.box.width}, ${target.height / frame.box.height})`,
              }}
              src={address}
              /* ITS NAME IS THE FILE'S, for a screen reader; never a title, the app's one tooltip is data-tip. */
              aria-label={label}
              tabIndex={counted ? -1 : 0}
              data-pdf-frame={`${frame.box.width}x${frame.box.height}`}
              data-pdf-frame-state={frame.ready ? 'drawn' : 'drawing'}
              data-stage-pdf=""
              onLoad={() => soon(frame.key, FRAME_PAINT_MS)}
            />
          ))}
          {/* THE CLEAR LAYER that takes his pointer, so the wheel, a pinch and a press are the room's. */}
          {shown && counted && <div className={css.glass} aria-hidden="true" data-pdf-glass="" />}
        </div>
      )}
      {unsized && (
        <iframe
          className={`${css.frame} ${css.frameFill}`}
          src={address}
          aria-label={label}
          data-pdf-frame="fill"
          data-pdf-frame-state="drawing"
          data-stage-pdf=""
        />
      )}
      {(!shown || (!anyReady && !unsized)) && (
        <div className={css.cover} data-pdf-cover={miss !== null ? 'miss' : 'reading'}>
          {miss !== null ? (missed ?? <p className={css.miss} data-pdf-miss="">{miss}</p>) : cover}
        </div>
      )}
    </div>
  );
}
