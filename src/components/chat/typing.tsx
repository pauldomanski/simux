/* The typing: the thread streams at the browser's paint cadence.
 *
 * CHAT INTERACTION CANON, 2026-08-24. Provider deltas join one queue. A
 * requestAnimationFrame loop drains a small budget when the queue is short
 * and a larger capped budget under a burst. No full burst lands in one paint.
 * The steady half-cell caret rides the growing tail.
 *
 * WHAT PACES AND WHAT DOES NOT. Every LIVE text block is paced, and only the
 * last one carries the caret. History renders whole. A run settles only after
 * every live queue has shown its last word.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { registerLiveTextDrain } from '../../services/chat/stream';
import { StreamingMarkdownBody } from './Markdown';
import css from './ProjectChat.module.css';

/** Four characters keeps a short queue near the measured reading cadence.
 * Every further 24 queued characters earns one more character this frame,
 * capped so even a large provider chunk arrives across several paints. */
export const FRAME_MIN_CHARS = 4;
export const FRAME_BACKLOG_DIVISOR = 24;
export const FRAME_MAX_CHARS = 24;
/** A finished provider stream may catch up faster, but still crosses frames. */
export const SETTLE_FRAME_MIN_CHARS = 24;
export const SETTLE_FRAME_MAX_CHARS = 96;
/** The donor's thinking clock: a tenth of a second per tick. */
export const CLOCK_MS = 100;
/** A quiet beat after the last visible character means the turn is waiting
 * for its next token, rather than still landing text. */
export const CARET_LANDING_MS = 80;

/** The stream tail in either prose or code. Text changes hold it steady;
 * once the visible tail is quiet it blinks until another change arrives. */
export function StreamCaret({ text }: { text: string }): JSX.Element {
  const previousRef = useRef<string | null>(null);
  const [landing, setLanding] = useState(false);

  useLayoutEffect(() => {
    if (previousRef.current === text) return undefined;
    previousRef.current = text;
    if (text.length === 0) {
      setLanding(false);
      return undefined;
    }
    setLanding(true);
    const timer = window.setTimeout(() => setLanding(false), CARET_LANDING_MS);
    return () => window.clearTimeout(timer);
  }, [text]);

  return (
    <span
      className={css.streamCaret}
      data-stream-caret=""
      data-stream-caret-state={landing ? 'landing' : 'waiting'}
      aria-hidden="true"
    />
  );
}

/** The character allowance for one animation frame. */
export function frameBudget(backlog: number, settling = false): number {
  const queued = Math.max(0, Math.floor(backlog));
  if (queued === 0) return 0;
  if (settling) {
    return Math.min(
      SETTLE_FRAME_MAX_CHARS,
      Math.max(SETTLE_FRAME_MIN_CHARS, Math.ceil(queued / FRAME_BACKLOG_DIVISOR)),
    );
  }
  return Math.min(
    FRAME_MAX_CHARS,
    Math.max(FRAME_MIN_CHARS, Math.ceil(queued / FRAME_BACKLOG_DIVISOR)),
  );
}

/** Advance one paint, never beyond the current provider text. */
export function drainFrame(shown: number, total: number, settling = false): number {
  const held = Math.max(0, Math.floor(shown));
  const target = Math.max(0, Math.floor(total));
  if (target <= held) return target;
  return Math.min(target, held + frameBudget(target - held, settling));
}

/** The live turn's last text block. Provider text may arrive at any cadence,
 * but the DOM changes only on animation frames. Closed markdown regions stay
 * memoized in StreamingMarkdownBody while its tail keeps the caret. */
export function PacedText({ text, onReveal, caret = true }: {
  text: string;
  onReveal?: () => void;
  caret?: boolean;
}): JSX.Element {
  const [shownLength, setShownLength] = useState(0);
  const shownRef = useRef(0);
  const targetRef = useRef(text);
  const frameRef = useRef<number | null>(null);
  const scheduleRef = useRef<() => void>(() => undefined);
  const notifiedRef = useRef(0);
  const settlingRef = useRef(false);
  const settleResolveRef = useRef<(() => void) | null>(null);
  const settlePaintRef = useRef<number | null>(null);
  targetRef.current = text;

  useEffect(() => {
    let live = true;
    const finishAfterPaint = (): void => {
      if (settlePaintRef.current !== null) return;
      settlePaintRef.current = window.requestAnimationFrame(() => {
        settlePaintRef.current = null;
        settlingRef.current = false;
        const resolve = settleResolveRef.current;
        settleResolveRef.current = null;
        resolve?.();
      });
    };
    const schedule = (): void => {
      if (!live || frameRef.current !== null) return;
      frameRef.current = window.requestAnimationFrame(() => {
        frameRef.current = null;
        if (!live) return;
        const next = drainFrame(
          shownRef.current,
          targetRef.current.length,
          settlingRef.current,
        );
        if (next !== shownRef.current) {
          shownRef.current = next;
          setShownLength(next);
        }
        if (next < targetRef.current.length) schedule();
        else if (settlingRef.current) finishAfterPaint();
      });
    };
    scheduleRef.current = schedule;
    const unregister = registerLiveTextDrain(() => new Promise<void>((resolve) => {
      settlingRef.current = true;
      settleResolveRef.current = resolve;
      if (shownRef.current < targetRef.current.length) schedule();
      else finishAfterPaint();
    }));
    schedule();
    return () => {
      live = false;
      unregister();
      scheduleRef.current = () => undefined;
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
      if (settlePaintRef.current !== null) window.cancelAnimationFrame(settlePaintRef.current);
      frameRef.current = null;
      settlePaintRef.current = null;
      settleResolveRef.current?.();
      settleResolveRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (shownRef.current > text.length) {
      shownRef.current = text.length;
      setShownLength(text.length);
    }
    scheduleRef.current();
  }, [text]);

  useLayoutEffect(() => {
    if (shownLength === notifiedRef.current) return;
    notifiedRef.current = shownLength;
    onReveal?.();
  }, [shownLength, onReveal]);

  const shown = text.slice(0, Math.min(text.length, shownLength));

  return (
    <StreamingMarkdownBody
      text={shown}
      caret={caret
        ? <StreamCaret text={shown} />
        : null}
    />
  );
}



export const WAITING_WORD = 'Working';

/** The live fold's label: `Thinking · 1.2s`, the tenth measured from when the
 *  pass appeared, ticking at the donor's 100ms. The waiting row runs the same
 *  clock under its own word, so the two states share one dress and one
 *  cadence while reading as the two different things they are. */
export function ThinkingClock({ word = 'Thinking' }: { word?: string } = {}): JSX.Element {
  const [tenths, setTenths] = useState(0);
  const bornRef = useRef<number | null>(null);

  useEffect(() => {
    bornRef.current = Date.now();
    const timer = window.setInterval(() => {
      const born = bornRef.current;
      if (born !== null) setTenths(Math.floor((Date.now() - born) / CLOCK_MS));
    }, CLOCK_MS);
    return () => window.clearInterval(timer);
  }, []);

  return <span data-thinking-label="">{`${word} · ${(tenths / 10).toFixed(1)}s`}</span>;
}
