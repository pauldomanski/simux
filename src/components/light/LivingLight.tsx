

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { rimPath, type RimPath } from '../../lib/rimPath';
import css from './LivingLight.module.css';

/**
 * HER SPEED, IN POINTS A SECOND: one lap of her 694.32 point rim in 36 seconds, the speed the card beside her film
 * recommended (the film itself laps in 24 seconds, 28.93 points a second). On a bar 1432 points wide one lap takes
 * about two and a half minutes. His pick of a speed changes this one number.
 */
export const LIVING_LIGHT_SPEED_PTS = 19.29;

export interface LivingLightProps {
  /** Lit: the light fades in and travels. Unlit: it holds where it is and fades out. */
  on: boolean;
  /** Points a second along the rim. Default {@link LIVING_LIGHT_SPEED_PTS}. */
  speed?: number;
}

/** The box the light runs round, in points: the root's own size and the corner it takes from its parent. */
interface Box {
  width: number;
  height: number;
  radius: number;
}

const REDUCE = '(prefers-reduced-motion: reduce)';

/** The Reduce Motion query, or null where the engine has no matchMedia. */
function reduceQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  try {
    return window.matchMedia(REDUCE) ?? null;
  } catch {
    return null;
  }
}

/** Does he ask for less motion? An engine with no matchMedia has not asked. */
function readReduced(): boolean {
  return reduceQuery()?.matches === true;
}

/** Is the window hidden right now? The page's own reading, never a guess. */
function readHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden === true;
}

/** Can this engine run a Web Animation? Without it the light stands still as her still rim. */
function readAnimates(): boolean {
  return typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';
}

/** Does this engine say it has no container units? The sheet sizes the colour by them, and only an engine that answers
 *  no is sized from here. A page with no CSS.supports at all (a test's page) has not answered and is left to the sheet. */
function lacksContainerUnits(): boolean {
  try {
    return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && !CSS.supports('width', '1cqw');
  } catch {
    return false;
  }
}

/** The root's box, or null while it has no area (not laid out yet, or hidden), when no light can run round it. */
function measure(root: HTMLElement): Box | null {
  const rect = root.getBoundingClientRect();
  if (!(rect.width > 0) || !(rect.height > 0)) return null;
  const radius = Number.parseFloat(String(window.getComputedStyle(root).borderTopLeftRadius ?? ''));
  return { width: rect.width, height: rect.height, radius: Number.isFinite(radius) && radius > 0 ? radius : 0 };
}

function sameBox(a: Box | null, b: Box | null): boolean {
  if (a === null || b === null) return a === b;
  return Math.abs(a.width - b.width) < 0.01 && Math.abs(a.height - b.height) < 0.01 && Math.abs(a.radius - b.radius) < 0.01;
}

/** A length for a transform, to a thousandth of a point. */
function px(value: number): string {
  return `${Math.round(value * 1000) / 1000}px`;
}

/** The path as keyframes: the window rides the stops (+1), its colour rides them back (-1). Transform alone. */
function frames(path: RimPath, sign: 1 | -1): Keyframe[] {
  return path.stops.map((stop) => ({ offset: stop.offset, transform: `translate(${px(sign * stop.x)}, ${px(sign * stop.y)})` }));
}

/** He asked for less motion, read while the light is on and heard when he changes it. */
function useReducedMotion(active: boolean): boolean {
  const [reduced, setReduced] = useState(readReduced);
  useEffect(() => {
    if (!active) return undefined;
    const query = reduceQuery();
    setReduced(query?.matches === true);
    if (query === null) return undefined;
    const hear = () => setReduced(query.matches === true);
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', hear);
      return () => query.removeEventListener?.('change', hear);
    }
    if (typeof query.addListener === 'function') {
      query.addListener(hear);
      return () => query.removeListener?.(hear);
    }
    return undefined;
  }, [active]);
  return reduced;
}

/** The window is hidden, heard while the light is on; an unlit light is never held. */
function useWindowHidden(active: boolean): boolean {
  const [hidden, setHidden] = useState(readHidden);
  useEffect(() => {
    if (!active) return undefined;
    const read = () => setHidden(readHidden());
    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, [active]);
  return active && hidden;
}

function LivingLight({ on, speed = LIVING_LIGHT_SPEED_PTS }: LivingLightProps): JSX.Element {
  const rootRef = useRef<HTMLSpanElement>(null);
  const windowRef = useRef<HTMLElement>(null);
  const colourRef = useRef<HTMLElement>(null);
  const reduced = useReducedMotion(on);
  const hidden = useWindowHidden(on);
  const animates = readAnimates();
  const travels = !reduced && animates;
  const pace = Number.isFinite(speed) && speed > 0 ? speed : LIVING_LIGHT_SPEED_PTS;
  const playing = on && !hidden;
  const [box, setBox] = useState<Box | null>(null);
  const runs = useRef<Animation[]>([]);
  const playingNow = useRef(playing);

  /* THE BOX, READ ONLY WHILE ON: once when it is lit, then by one ResizeObserver until it is unlit, so a window that
   * changes width redraws the path. A box with no area runs nothing; the observer stays, so the box's first layout
   * brings the light up. Unlit, the last box is kept, so a light turned on again goes on from where it stopped. */
  useLayoutEffect(() => {
    if (!on) return undefined;
    const root = rootRef.current;
    if (!root) return undefined;
    const read = () => {
      const next = measure(root);
      setBox((prev) => (sameBox(prev, next) ? prev : next));
    };
    read();
    if (typeof ResizeObserver !== 'function') return undefined;
    const watch = new ResizeObserver(read);
    watch.observe(root);
    return () => watch.disconnect();
  }, [on]);

  /* The play state the runs below are made in, current before they are made. */
  useLayoutEffect(() => {
    playingNow.current = playing;
  });

  /* THE TWO RUNS: the window along the path and its colour back along it, linear and endless, one lap in length /
   * speed. Made for one box at one speed while motion is allowed; a new box, a new speed or Reduce Motion cancels
   * them, and so does leaving the page. */
  useLayoutEffect(() => {
    if (!box || !travels) return undefined;
    const win = windowRef.current;
    const colour = colourRef.current;
    if (!win || !colour || typeof win.animate !== 'function' || typeof colour.animate !== 'function') return undefined;
    if (lacksContainerUnits()) {
      colour.style.width = px(box.width);
      colour.style.height = px(box.height);
    }
    const path = rimPath(box.width, box.height, box.radius);
    const timing: KeyframeAnimationOptions = { duration: (path.length / pace) * 1000, iterations: Infinity, easing: 'linear' };
    const made = [win.animate(frames(path, 1), timing), colour.animate(frames(path, -1), timing)];
    runs.current = made;
    if (!playingNow.current) for (const run of made) run.pause();
    return () => {
      runs.current = [];
      for (const run of made) run.cancel();
    };
  }, [box, travels, pace]);

  /* PLAYING WHILE LIT AND IN FRONT, HELD OTHERWISE: hidden, or unlit and fading out, the light stays where it is. */
  useLayoutEffect(() => {
    for (const run of runs.current) {
      if (playing) run.play();
      else run.pause();
    }
  }, [playing]);

  const still = reduced ? 'reduce' : animates ? undefined : 'static';
  return (
    <span
      ref={rootRef}
      className={css.light}
      data-living-light={on ? 'on' : 'off'}
      data-light-still={still}
      data-light-held={hidden ? '' : undefined}
      aria-hidden="true"
    >
      <span className={css.ring}>
        <i ref={windowRef} className={css.window} data-light-window="">
          <i ref={colourRef} className={css.colour} data-light-colour="" />
        </i>
      </span>
      <span className={css.rim} data-light-rim="">
        <i className={css.rimLine} />
      </span>
    </span>
  );
}

export default memo(LivingLight);
