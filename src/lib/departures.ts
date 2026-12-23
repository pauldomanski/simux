


import {
  useCallback, useEffect, useReducer, useRef, type AnimationEventHandler,
} from 'react';

/** How long the exit runs. Must match --dur-exit in tokens.css, which the
 *  noDepartPop suite pins against this constant. */
export const EXIT_MS = 180;

/** The belt. Wider than the animation by design: a real animationend beats it
 *  every time, and reduced motion ends the animation in under a millisecond,
 *  so the belt only ever fires for a dropped event. */
export const EXIT_BELT_MS = 420;

/** The global class base.css dresses a departing element in. A string and not
 *  a module import because the keyframes and the class live on the app's own
 *  base sheet, beside the arrival grammar they play back. */
export const DEPARTING_CLASS = 'departing';

export interface DepartureRow<T> {
  key: string;
  item: T;
  departing: boolean;
}

interface Ghost<T> {
  item: T;
  /** The index the row held in the drawn list when it departed, so the ghost
   *  fades where the row stood instead of jumping to the end. */
  at: number;
  /** When the belt unmounts it, in Date.now terms. */
  until: number;
}

/** The attributes a departing element wears, spread onto the element itself so
 *  its identity survives (no remount, no re-run mount animation, no re-run
 *  effects). `inert` removes focus and the accessibility subtree in one
 *  attribute; React 18 passes the lowercase name through to the DOM.
 *  `aria-hidden` is the belt for readers that predate inert. The settle only
 *  answers the element's OWN animation: a child's animationend bubbles here
 *  with a different target and must not end the exit early. */
export function departingProps(settle: () => void): {
  'data-departing': string;
  'aria-hidden': 'true';
  inert: string;
  onAnimationEnd: AnimationEventHandler<HTMLElement>;
} {
  return {
    'data-departing': '',
    'aria-hidden': 'true',
    inert: '',
    onAnimationEnd: (e) => {
      if (e.target === e.currentTarget) settle();
    },
  };
}

/**
 * The list form: live rows in the source's own order, each recently departed
 * row held at the position it had, flagged `departing` until its exit ends.
 *
 * Bookkeeping runs in the render body on purpose: an effect would draw one
 * frame with the row already gone before the ghost existed, which is the pop
 * this file removes. The refs are only ever moved to the state the current
 * props imply, so StrictMode's double render lands on the same answer.
 */
export function useDepartures<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  scope: string,
): { rows: DepartureRow<T>[]; settle: (key: string) => void } {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const ghosts = useRef<Map<string, Ghost<T>>>(new Map());
  /* The rows the LAST render drew, liveness included. Liveness is the whole
   * point of remembering them: a row that was already departing and is now
   * absent has ENDED (settled or belted) and must never be re-detected as a
   * fresh departure, or a settled ghost would resurrect forever. Only a row
   * that was live last render and is gone now has departed. */
  const prevRows = useRef<DepartureRow<T>[]>([]);
  const prevScope = useRef(scope);

  if (prevScope.current !== scope) {
    prevScope.current = scope;
    ghosts.current.clear();
    prevRows.current = [];
  }

  const liveKeys = new Set(items.map(keyOf));
  /* A key that is live again takes its row back: the ghost yields at once, so
   * one thing is never drawn twice. */
  for (const key of liveKeys) ghosts.current.delete(key);
  const now = Date.now();
  prevRows.current.forEach((row, at) => {
    if (row.departing) return;
    if (!liveKeys.has(row.key) && !ghosts.current.has(row.key)) {
      ghosts.current.set(row.key, { item: row.item, at, until: now + EXIT_BELT_MS });
    }
  });

  const rows: DepartureRow<T>[] = items.map((item) => (
    { key: keyOf(item), item, departing: false }
  ));
  Array.from(ghosts.current.entries())
    .sort((a, b) => a[1].at - b[1].at)
    .forEach(([key, ghost]) => {
      rows.splice(Math.min(ghost.at, rows.length), 0, { key, item: ghost.item, departing: true });
    });

  prevRows.current = rows;

  /* The belt. Re-armed every render for the soonest deadline; the timeout
   * sweeps what is due and bumps, and the bump re-arms for whatever remains,
   * so one dropped event can never strand the rest. */
  useEffect(() => {
    if (ghosts.current.size === 0) return undefined;
    let soonest = Infinity;
    ghosts.current.forEach((ghost) => { soonest = Math.min(soonest, ghost.until); });
    const timer = window.setTimeout(() => {
      const cut = Date.now();
      ghosts.current.forEach((ghost, key) => {
        /* Due, or a backward clock has made the deadline unreadable: either
         * way the ghost goes, because a departed thing that lingers is worse
         * than one that pops. */
        if (ghost.until <= cut || ghost.until - cut > EXIT_BELT_MS) ghosts.current.delete(key);
      });
      bump();
    }, Math.max(0, soonest - Date.now()));
    return () => window.clearTimeout(timer);
  });

  const settle = useCallback((key: string) => {
    if (ghosts.current.delete(key)) bump();
  }, []);

  return { rows, settle };
}

const SLOT_KEY = 'slot';
const NO_ITEMS: never[] = [];
const slotKey = (): string => SLOT_KEY;

/**
 * The single slot form, for a thing that is either drawn or not: a count chip,
 * a pill run. When the slot empties, the last drawn value is held for the exit
 * and `departing` is true; the consumer keeps rendering the same element and
 * dresses it with `departingProps`, so identity survives and the mount fade
 * does not re-run.
 */
export function useExitSlot<T>(
  item: T | null,
  scope: string,
): { held: T | null; departing: boolean; settle: () => void } {
  const { rows, settle } = useDepartures<T>(
    item === null ? NO_ITEMS : [item],
    slotKey,
    scope,
  );
  const row = rows.length > 0 ? rows[0] : null;
  const settleSlot = useCallback(() => settle(SLOT_KEY), [settle]);
  return {
    held: row === null ? null : row.item,
    departing: row !== null && row.departing,
    settle: settleSlot,
  };
}
