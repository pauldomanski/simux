

import { useEffect, type MouseEvent as ReactMouseEvent } from 'react';
import { armEscapeLayer } from '../../lib/escapeLayer';
import {
  addPoint, markersOn, PAGE_POINT_WORDS, percent, setPointing, togglePointing, usePagePoints, type PagePoint,
  type PointWidth,
} from '../../lib/pagePoint';
import { useTip } from '../../lib/tips';
import chip from '../chat/RefChip.module.css';
import css from './PagePoints.module.css';

/** A share of the page as a percentage for a style, to a thousandth of a point (no 55.00000000000001). */
function stylePercent(value: number): number {
  return Math.round(value * 100_000) / 1000;
}

/** Which corner of a pin stands on the spot: its foot on the left, unless the spot is near the right or the top edge. */
export function pinCorner(point: Pick<PagePoint, 'x' | 'y'>): 'bl' | 'br' | 'tl' | 'tr' {
  const right = point.x > 0.95;
  const top = point.y < 0.05;
  if (top) return right ? 'tr' : 'tl';
  return right ? 'br' : 'bl';
}

/** The marker's own small shape, for a chip or a tag: a pin with no number. */
export function PointMark({ className }: { className?: string }): JSX.Element {
  return <span className={`${css.mark} ${className ?? ''}`} aria-hidden="true" />;
}

/**
 * THE LAYER OVER THE PAGE. `layout` is the page's own view in its own pixels (the frame lays the page out at it), `sha`
 * the version on screen and `width` the page's width setting: the markers drawn are the points made on both. A press
 * while pointing is on keeps the keyboard where it is, drops a point and calls `onPointed`.
 */
export function PointLayer({ pointKey, sha, width, layout, onPointed }: {
  pointKey: string;
  sha: string;
  width: PointWidth;
  layout: { w: number; h: number };
  onPointed: () => void;
}): JSX.Element {
  const { on, points } = usePagePoints(pointKey);
  const markers = markersOn(points, sha, width);
  const press = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (!on || event.button !== 0) return;
    /* The keyboard stays in the chat's box: the press takes no focus of its own. */
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    addPoint(pointKey, {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
      w: layout.w,
      h: layout.h,
      width,
      sha,
    });
    onPointed();
  };
  return (
    <div
      className={on ? `${css.layer} ${css.layerOn}` : css.layer}
      data-point-layer={on ? 'on' : 'off'}
      onMouseDown={press}
      {...(on ? { role: 'application', 'aria-label': PAGE_POINT_WORDS.layer } : { 'aria-hidden': true })}
    >
      {markers.map((point) => (
        <span
          key={point.id}
          className={point.sent ? `${css.marker} ${css.markerSent}` : css.marker}
          style={{ left: `${stylePercent(point.x)}%`, top: `${stylePercent(point.y)}%` }}
          data-point-marker={point.n}
          data-point-sent={point.sent ? '' : undefined}
          data-point-corner={pinCorner(point)}
          role="img"
          aria-label={point.sent ? PAGE_POINT_WORDS.markerSent(point.n) : PAGE_POINT_WORDS.marker(point.n)}
        >
          {point.n}
        </span>
      ))}
    </div>
  );
}

/** THE CHIPS IN THE CHAT'S BOX: one for each point not sent yet, in the order he made them. `lane` is the lane's
 *  display name, which the chip's tip names. */
export function PointChips({ points, lane, onRemove }: {
  points: readonly PagePoint[];
  lane: string;
  onRemove: (id: number) => void;
}): JSX.Element {
  const tip = useTip();
  return (
    <>
      {points.map((point) => (
        <span
          key={point.id}
          className={`${chip.refChip} ${css.chip}`}
          data-point-chip={point.n}
          data-tip={tip(PAGE_POINT_WORDS.chipTip(point.n, percent(point.x), percent(point.y), lane))}
        >
          <PointMark className={css.chipMark} />
          <span className={chip.refChipLabel} data-point-chip-label="">{PAGE_POINT_WORDS.chip(point.n)}</span>
          <button
            type="button"
            className={chip.refChipDrop}
            aria-label={PAGE_POINT_WORDS.remove(point.n)}
            data-point-remove={point.n}
            onClick={() => onRemove(point.id)}
          >
            ✕
          </button>
        </span>
      ))}
    </>
  );
}



export function PointTags({ points, underPictures = false }: { points: readonly number[]; underPictures?: boolean }): JSX.Element | null {
  if (points.length === 0) return null;
  return (
    <span className={`${css.tags} ${underPictures ? css.tagsUnder : css.tagsOver}`} data-page-chat-points={points.join(' ')}>
      {points.map((n) => (
        <span key={n} className={css.tag} data-page-chat-point={n}>
          <PointMark className={css.tagMark} />
          {PAGE_POINT_WORDS.chip(n)}
        </span>
      ))}
    </span>
  );
}

/** A press of Command P, and nothing else: no other modifier, no held key, nothing mid composition. */
export function isPointChord(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'repeat' | 'isComposing'>): boolean {
  if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.repeat || event.isComposing) return false;
  return event.key.toLowerCase() === 'p';
}

/**
 * THE KEYS, while the page's window stands: Command P turns pointing on and off (free on both of the app's routes,
 * lib/shortcuts `readChord` and the native menu, src-tauri/src/menu.rs). Escape stops pointing first, from wherever the
 * keyboard is in the app, before the chat's box or the page's sheet takes it for the stage's way out
 * (lib/escapeLayer). Neither key reaches the app once he has pressed inside the page itself, whose sealed frame keeps
 * every key it is given; Point in the stage's head is the mouse's way. The window going takes pointing with it.
 */
export function usePointKeys(pointKey: string, keys = true): void {
  const { on } = usePagePoints(pointKey);
  useEffect(() => {
    /* No Point key while the page's own controls wait for its word (task 848, components/kinds/page/pageDoc). */
    if (!keys) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !isPointChord(event)) return;
      event.preventDefault();
      togglePointing(pointKey);
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, [pointKey, keys]);
  useEffect(() => {
    if (!on) return undefined;
    return armEscapeLayer(() => { setPointing(pointKey, false); });
  }, [on, pointKey]);
  useEffect(() => () => { setPointing(pointKey, false); }, [pointKey]);
}
