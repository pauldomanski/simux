

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AssistantMode } from './assistantCornerState';
import { makeSilkFace, SILK_POINTS, SilkEngine, windowClock, type SilkFace } from './silkLight';
import rest1x from './assistant-silk/rest-1x.png?inline';
import rest2x from './assistant-silk/rest-2x.png?inline';
import css from './AssistantSilk.module.css';

const REDUCE = '(prefers-reduced-motion: reduce)';

/** Her face box on her row, in points on screen: her 40 point box drawn at 60 by her row's zoom (AssistantCorner). */
const ROW_FACE = 60;

/** The Reduce Motion query, or null where the engine has no matchMedia. */
function reduceQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  try {
    return window.matchMedia(REDUCE) ?? null;
  } catch {
    return null;
  }
}

/** True inside a frame (SIMUX's live eval), where a lost focus is only a click outside the frame. */
function inFrame(): boolean {
  try {
    return window.top !== window;
  } catch {
    return true;
  }
}

/** The screen's pixels per point. */
function pixelsPerPoint(): number {
  return typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
}

/** True while the page is hidden: the one pause her face takes inside a frame. */
function useDocumentHidden(): boolean {
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden === true);
  useEffect(() => {
    const sync = () => setHidden(document.hidden === true);
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);
  return hidden;
}

interface Props {
  /** Her state on the ladder. Her picture is the same in every state; her row's words and dot carry it. */
  mode: AssistantMode;
  /** The view is off screen, as her row reads it (`offScreen`: minimised, covered, another Space): at the top level, she
   *  holds her pose. A window that is only out of focus does not hold her. */
  held: boolean;
  /** He is away: the window is off screen or out of focus. A call that lands then waits and starts from its beginning
   *  when he is back. */
  away: boolean;
  /** She has just sent him something new: her call starts as this turns true (rail/assistantWake). */
  wake: boolean;
  /** Her face box in points on screen where nothing zooms her (the Meet Assistant step). Left out, she stands in her row's 40
   *  point box, drawn at 60 by her row's zoom. */
  box?: number;
}

function AssistantSilkBody({ mode, held, away, wake, box }: Props): JSX.Element {
  const markRef = useRef<HTMLSpanElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<SilkEngine | null>(null);
  const [still, setStill] = useState(false);
  const [ppp, setPpp] = useState(pixelsPerPoint);
  const docHidden = useDocumentHidden();
  /* HER CANVAS IN POINTS ON SCREEN: 68 on her row; 68 for every 60 of a face box the step names. */
  const points = box === undefined ? SILK_POINTS : (box * SILK_POINTS) / ROW_FACE;
  const pointsRef = useRef(points);
  pointsRef.current = points;
  const paused = inFrame() ? docHidden : held;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  /* HER FACE, built before the first paint so her row never shows her empty: her program, her loop, Reduce Motion read
     live, and her context lost and restored. */
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return undefined;
    let face: SilkFace | null = makeSilkFace(canvas);
    if (face === null) {
      setStill(true);
      return undefined;
    }
    face.size(pointsRef.current * pixelsPerPoint());
    const query = reduceQuery();
    const engine = new SilkEngine(face, windowClock(), { reduce: query?.matches === true, front: !pausedRef.current });
    engineRef.current = engine;
    engine.start();
    const onReduce = (e: MediaQueryListEvent) => engine.setReduce(e.matches);
    query?.addEventListener?.('change', onReduce);
    const onResize = () => {
      engine.resize(pointsRef.current * pixelsPerPoint());
      setPpp(pixelsPerPoint());
    };
    window.addEventListener('resize', onResize);
    const onLost = (e: Event) => {
      e.preventDefault();
      engine.setFace(null);
      face?.dispose();
      face = null;
      setStill(true);
    };
    const onRestored = () => {
      face = makeSilkFace(canvas);
      if (face === null) return;
      engine.setFace(face);
      engine.resize(pointsRef.current * pixelsPerPoint());
      setStill(false);
    };
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);
    return () => {
      query?.removeEventListener?.('change', onReduce);
      window.removeEventListener('resize', onResize);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      engine.dispose();
      face?.dispose();
      face = null;
      engineRef.current = null;
    };
  }, []);

  /* A face box named at a new size: her backing follows it, drawn again at once (a size unchanged draws nothing). */
  useEffect(() => {
    engineRef.current?.resize(points * pixelsPerPoint());
  }, [points]);

  /* Off screen she holds her pose; back on screen she carries on from it. */
  useEffect(() => {
    engineRef.current?.setFront(!paused);
  }, [paused]);

  /* HER CALL starts as her wake path turns true (rail/assistantWake) and he is not away, never from a timer of her own. A wake
     that stands while he is away fires once on his return, from its beginning. `woke` records only a call that fired and
     resets when the wake falls, so her next call fires. A second message while the wake path still stands joins the call
     that is running, as before. */
  const woke = useRef(false);
  useEffect(() => {
    if (!wake) {
      woke.current = false;
      return;
    }
    if (!away && !woke.current) {
      engineRef.current?.call();
      woke.current = true;
    }
  }, [wake, away]);

  /* HIS POINTER ANYWHERE ON HER ROW is one hover amount; her light leans along the line from her centre to it. */
  useEffect(() => {
    const mark = markRef.current;
    const row = mark?.closest<HTMLElement>('[data-assistant-corner]') ?? mark?.parentElement ?? null;
    if (!mark || !row) return undefined;
    const from = (e: PointerEvent): [number, number] => {
      const r = mark.getBoundingClientRect();
      return [e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2))];
    };
    const enter = (e: PointerEvent) => {
      const [x, y] = from(e);
      engineRef.current?.pointerEnter(x, y);
    };
    const move = (e: PointerEvent) => {
      const [x, y] = from(e);
      engineRef.current?.pointerMove(x, y);
    };
    const leave = () => engineRef.current?.pointerLeave();
    row.addEventListener('pointerenter', enter);
    row.addEventListener('pointermove', move);
    row.addEventListener('pointerleave', leave);
    return () => {
      row.removeEventListener('pointerenter', enter);
      row.removeEventListener('pointermove', move);
      row.removeEventListener('pointerleave', leave);
    };
  }, []);

  /* WHERE HER CANVAS STANDS for a face box the step names: centred on it, 4 points of feather for every 60 each side.
     Her row's stays in her sheet (AssistantSilk.module.css). */
  const placed = box === undefined ? undefined : {
    left: -(box * 4) / ROW_FACE, top: -(box * 4) / ROW_FACE, width: points, height: points,
  };
  return (
    <span
      ref={markRef}
      className={css.mark}
      data-assistant-mark="silk"
      data-mode={mode}
      data-still={paused ? '' : undefined}
      data-wake={wake ? '' : undefined}
      style={box === undefined ? { width: 40, height: 40 } : { width: box, height: box }}
      aria-hidden="true"
    >
      <canvas
        ref={canvasRef}
        className={css.face}
        data-assistant-silk=""
        style={still ? { ...placed, visibility: 'hidden' } : placed}
      />
      {still && (
        <span
          className={css.still}
          data-assistant-silk-still=""
          style={{ ...placed, backgroundImage: `url(${points * ppp > SILK_POINTS ? rest2x : rest1x})` }}
        />
      )}
    </span>
  );
}

export default memo(AssistantSilkBody);
