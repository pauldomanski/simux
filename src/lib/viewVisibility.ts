


import { frameFitDelay } from './layoutPulse';
import { meterSpan } from './mainThreadMeter';
import { backgroundAllows, onBackgroundEnd } from './backgroundCadence';

/** True only when the engine says this view is off screen. Never a guess: an
 *  engine that does not answer reads as visible, so a caller gated on this
 *  keeps working wherever the signal is absent. */
export function viewIsHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden === true;
}

const shownListeners = new Set<() => void>();
let shownInstalled = false;
let shownQueued = false;
let shownGeneration = 0;
let stopShownReturn: (() => void) | null = null;

function queueViewShown(): void {
  if (shownQueued) return;
  shownQueued = true;
  const generation = shownGeneration;
  queueMicrotask(() => {
    if (generation !== shownGeneration) return;
    shownQueued = false;
    for (const listener of [...shownListeners]) listener();
  });
}

function viewFocused(): void {
  queueViewShown();
}

function visibilityChanged(): void {
  if (!viewIsHidden()) queueViewShown();
}

/**
 * Hear one shown event when focus or visibility returns to this window.
 *
 * Browser window restoration commonly reports both events in one task. The
 * microtask boundary folds that pair into one notification, and the listener
 * pair exists only while at least one domain is listening.
 */
export function onViewShown(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => undefined;
  shownListeners.add(listener);
  if (!shownInstalled) {
    shownInstalled = true;
    window.addEventListener('focus', viewFocused);
    document.addEventListener('visibilitychange', visibilityChanged);
    /* AND THE RETURN FROM BACKGROUND (lib/backgroundCadence): five minutes with no focus and no input ended by a key
     * press, a pointer press or a wheel turn that came with no focus event. Folded into the same microtask as a focus,
     * so the focus that ends background is ONE shown event and one read, not two. */
    stopShownReturn = onBackgroundEnd(queueViewShown);
  }
  return () => {
    shownListeners.delete(listener);
    if (shownListeners.size > 0 || !shownInstalled) return;
    shownInstalled = false;
    shownQueued = false;
    shownGeneration += 1;
    window.removeEventListener('focus', viewFocused);
    document.removeEventListener('visibilitychange', visibilityChanged);
    stopShownReturn?.();
    stopShownReturn = null;
  };
}

export type SweepCadenceReason = 'start' | 'shown' | 'tick';

export interface SweepCadenceOptions {
  every: number;
  run: (reason: SweepCadenceReason) => void | Promise<void>;
  /** True while the sweep is OWED even with the view hidden (an attach waiting on a read). Asked at each tick; a
   *  throw or a missing answer reads as not owed, so a hidden view stays quiet by default. */
  owedWhileHidden?: () => boolean;
}

/** Give one sweep its own clock, hidden pause, background gate and in-flight slot.
 *
 *  IN BACKGROUND (lib/backgroundCadence) every sweep here crosses to a host: one faster than ten seconds issues at
 *  most one read per thirty seconds, one from ten seconds up to a minute at most one a minute, and a slower one keeps
 *  its own clock. The clock itself is unchanged, so a foreground sweep ticks exactly as before. The return from
 *  background is a shown event (see {@link onViewShown}), so every sweep reads at once when he is back. */
export function sweepCadence({ every, run, owedWhileHidden }: SweepCadenceOptions): () => void {
  if (typeof window === 'undefined') {
    void run('start');
    return () => undefined;
  }
  let stopped = false;
  let inFlight = false;
  let lastIssued = 0;

  const issue = (reason: SweepCadenceReason): void => {
    if (stopped || inFlight) return;
    inFlight = true;
    lastIssued = Date.now();
    try {
      const pending = meterSpan('sweep-poll', () => run(reason));
      if (pending && typeof pending.then === 'function') {
        void Promise.resolve(pending).then(
          () => { inFlight = false; },
          () => { inFlight = false; },
        );
      } else {
        inFlight = false;
      }
    } catch (error) {
      inFlight = false;
      throw error;
    }
  };

  const stopShown = onViewShown(() => { issue('shown'); });
  const timer = window.setInterval(() => {
    const owed = (): boolean => {
      try { return owedWhileHidden?.() === true; } catch { return false; }
    };
    if ((!viewIsHidden() || owed()) && backgroundAllows(lastIssued, every)) issue('tick');
  }, every);
  issue('start');

  return () => {
    if (stopped) return;
    stopped = true;
    window.clearInterval(timer);
    stopShown();
  };
}

/** A debounced piece of work that will not run into a hidden view. */
export interface VisibleSchedule {
  /** Something changed: run the work once the debounce expires, or once the
   *  view is back if it is off screen when that moment arrives. */
  schedule(): void;
  /** Drop the pending work and stop listening. Idempotent. */
  stop(): void;
}

/**
 * DEBOUNCE, THEN CHECK THE SCREEN, AND HOLD RATHER THAN DROP.
 *
 * The order is the whole design. Debouncing first is what collapses an
 * animation's or a drag's every step into one act. Checking the screen second
 * is what keeps that one act out of the window where the renderer is being
 * suspended. And HOLDING rather than dropping is what keeps the work honest:
 * the operator's geometry really did change, so the work is owed, it is only
 * owed at a moment when doing it means something.
 *
 * `held` IS WHAT STOPS THIS BECOMING A SCHEDULER OF ITS OWN. A bare
 * `visibilitychange` handler would fire the work every time the operator
 * switched back to the app, which on the fit path would buy the estate a full
 * remote repaint per app switch: a resize invented by the fix for a resize
 * storm. Nothing is re-scheduled unless a run was actually held.
 *
 * THE HELD RUN COMES BACK ON THE FULL DEBOUNCE, not immediately. A view can
 * become visible a frame before its layout settles, so running at once would
 * measure the transition's last frame and need a second run anyway. Waiting
 * the debounce again collapses the animation's final reports into the one run
 * that reads the geometry the window came to rest at.
 *
 * `delay` is read at schedule time rather than captured, so a caller whose
 * debounce depends on what the operator just did (see `frameFitDelay` and
 * lib/layoutPulse) still gets the choice its own act calls for.
 */
export function scheduleWhenVisible(
  run: () => void,
  delay: () => number = frameFitDelay,
): VisibleSchedule {
  let timer = 0;
  let held = false;

  const fire = (): void => {
    timer = 0;
    if (viewIsHidden()) {
      held = true;
      return;
    }
    held = false;
    run();
  };

  const schedule = (): void => {
    window.clearTimeout(timer);
    timer = window.setTimeout(fire, delay());
  };

  const onVisibility = (): void => {
    if (viewIsHidden() || !held) return;
    schedule();
  };

  const stopShown = onViewShown(onVisibility);

  return {
    schedule,
    stop(): void {
      window.clearTimeout(timer);
      timer = 0;
      held = false;
      stopShown();
    },
  };
}






export const FRAME_MIN_PX = 100;

/** What the rule below needs of a frame, and no more, so the decision can be
 *  driven directly rather than through a layout engine no jsdom run has. */
export interface FrameEvidence {
  /** The engine's own answer to "does this element render a CSS box", or null
   *  where the engine has no such method. Null is not "no". */
  rendered: boolean | null;
  /** Does this engine lay the document out at all? False under jsdom, where
   *  every box measures zero and a size test would condemn every pane. */
  laidOut: boolean;
  /** The host's border box, in CSS pixels. Meaningless unless `laidOut`. */
  width: number;
  height: number;
}

/** Gather what an engine will say about one element. Every read is guarded:
 *  an engine that answers nothing leaves the evidence empty, and the rule
 *  below then says the frame is measurable. */
export function frameEvidence(el: Element | null): FrameEvidence {
  const blank: FrameEvidence = { rendered: null, laidOut: false, width: 0, height: 0 };
  if (!el || typeof document === 'undefined') return blank;
  let rendered: boolean | null = null;
  const check = (el as { checkVisibility?: () => boolean }).checkVisibility;
  if (typeof check === 'function') {
    try {
      rendered = check.call(el);
    } catch {
      rendered = null;
    }
  }
  /* THE ONE ENGINE PROBE, and it is the document's own box rather than this
   * element's: an element measuring zero cannot tell "no layout engine" from
   * "no box", and the root can. Any engine that draws has a positive client
   * width here; jsdom has 0. */
  const root = document.documentElement;
  const laidOut = !!root && root.clientWidth > 0;
  let width = 0;
  let height = 0;
  if (laidOut && typeof el.getBoundingClientRect === 'function') {
    try {
      const rect = el.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
    } catch {
      return { rendered, laidOut: false, width: 0, height: 0 };
    }
  }
  return { rendered, laidOut, width, height };
}

/** THE RULE, pure. True means a proposal taken off this frame is a reading of
 *  something. Absent evidence reads as measurable; see the header. */
export function frameIsMeasurable(ev: FrameEvidence): boolean {
  if (ev.rendered === false) return false;
  if (!ev.laidOut) return true;
  return ev.width > FRAME_MIN_PX && ev.height > FRAME_MIN_PX;
}

/** The reader and the rule together, for the one caller that has an element. */
export function frameCanBeFitted(el: Element | null): boolean {
  return frameIsMeasurable(frameEvidence(el));
}
