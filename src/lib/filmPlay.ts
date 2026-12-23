


import { noteBoot } from './bootJournal';
import { filmKey } from './filmCache';

/** The part of a media element this file touches, so a test hands a fake. */
export interface PlayableLike {
  play: () => Promise<void> | void;
  readyState: number;
  addEventListener: (type: string, listener: () => void, options?: { once?: boolean }) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

/** HAVE_FUTURE_DATA: the element can play on from here. */
const CAN_PLAY = 3;

const pressedAt = new WeakMap<object, number>();
const waiting = new WeakSet<object>();

function clock(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Remember the moment he pressed, for the journal line. A second press before the first frame keeps the first. */
export function notePress(el: object | null): void {
  if (el === null || pressedAt.has(el)) return;
  pressedAt.set(el, clock());
}

/**
 * START IT NOW. Call it in the press handler. A rejection while the film is still arriving plays it once when
 * `canplay` fires; a refusal for want of a gesture is left alone, because asking again would be refused the same way.
 */
export function pressPlay(el: PlayableLike): void {
  notePress(el);
  let playing: Promise<void> | void;
  try {
    playing = el.play();
  } catch {
    playing = undefined;
  }
  if (playing === undefined || playing === null || typeof (playing as Promise<void>).catch !== 'function') return;
  (playing as Promise<void>).catch((error: unknown) => {
    const name = (error as { name?: string } | null)?.name;
    if (name === 'NotAllowedError') return;
    if (el.readyState >= CAN_PLAY || waiting.has(el) || typeof el.addEventListener !== 'function') return;
    waiting.add(el);
    const again = (): void => {
      el.removeEventListener('canplay', again);
      waiting.delete(el);
      try {
        const next = el.play();
        if (next !== undefined && typeof (next as Promise<void>).catch === 'function') {
          (next as Promise<void>).catch(() => undefined);
        }
      } catch {
        /* A film that cannot play says so through its own error event. */
      }
    };
    el.addEventListener('canplay', again, { once: true });
  });
}

/** Play when paused, pause when playing. The play half is a press (see {@link pressPlay}). */
export function togglePlay(el: PlayableLike & { paused: boolean; pause: () => void }): void {
  if (el.paused) pressPlay(el);
  else el.pause();
}

/** The first frame is on the screen: write the one line, if he pressed. */
export function notePlaying(el: object, src: string | undefined): void {
  const from = pressedAt.get(el);
  if (from === undefined) return;
  pressedAt.delete(el);
  const key = src === undefined ? '' : filmKey(src);
  const sha = /^[0-9a-f]{64}$/.test(key) ? key.slice(0, 7) : 'other';
  const route = src !== undefined && src.startsWith('blob:') ? 'blob' : 'door stream';
  const ms = Math.max(0, Math.round(clock() - from));
  try {
    noteBoot('film-start', `${sha} ${route} ${ms} ms to first frame`);
  } catch {
    /* A journal that throws must never cost the film anything. */
  }
}

/** Seconds as the row says them: 0:03, 12:07. */
export function clockWords(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '0:00';
  const whole = Math.floor(seconds);
  const s = whole % 60;
  return `${Math.floor(whole / 60)}:${s < 10 ? '0' : ''}${s}`;
}
