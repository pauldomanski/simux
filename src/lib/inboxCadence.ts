import { cadenceFor, onBackgroundEnd } from './backgroundCadence';
import { meterSpan } from './mainThreadMeter';

export type InboxTrigger = 'tick' | 'focus' | 'visible' | 'online' | 'pageshow' | 'wake' | 'first';

/** A read that has been in flight this long no longer holds back a tick: the listing's native deadline is 40 s, and
 *  a hung read must never stop the clock (see the stuck read test). */
export const INBOX_READ_STALE_MS = 30_000;

/** A read some signal of a person's or the machine's started (a focus, a wake, a coming online) covers a second such
 *  signal this soon after it, which is how a wake's burst of events becomes one read and not eleven stacked ones. */
export const INBOX_SIGNAL_COVER_MS = 10_000;

const SIGNALS: ReadonlySet<InboxTrigger> = new Set(['focus', 'visible', 'online', 'pageshow', 'wake', 'first']);

/** The running cadence's own way to read once at once (a watched lane's turn ended), or null when none runs. */
let readNow: (() => void) | null = null;
/** Read the inbox once now, as a focus does (single flight and the cover of a read just started still apply). */
export function readInboxNow(): void {
  readNow?.();
}

/** Inbox delivery continues while hidden. Each read has a native deadline;
 * the store's generation check prevents older completions replacing new ones. */
export function inboxCadence({ every, run }: {
  every: number;
  run: (trigger: InboxTrigger) => void | Promise<void>;
}): () => void {
  let stopped = false;
  let queued = false;
  let lastTick = Date.now();
  let lastRead = lastTick;
  /* SINGLE FLIGHT (speed build, rank 3.2, 17 Oct 2026). Reads used to stack up to eleven deep after a wake, because
   * nothing asked whether the last read had ended. One read is in flight at a time: a tick that finds one fresh
   * skips (the next tick comes anyway), and a person's or the machine's signal that finds a fresh signal read in
   * flight leaves ONE follow-up for when it ends. A read in flight past INBOX_READ_STALE_MS holds nothing back, a
   * wake always reads, and a signal that finds a tick's read in flight reads too, so a hung listing never blocks
   * a return. A read that finishes synchronously is never "in flight". */
  let flightId = 0;
  let flightAt = 0;
  let flightSignal = false;
  let again: InboxTrigger | null = null;
  const flying = (): boolean => flightId !== 0 && Date.now() - flightAt < INBOX_READ_STALE_MS;
  const issue = (trigger: InboxTrigger): void => {
    if (stopped) return;
    if (trigger === 'tick' && flying()) return;
    if (trigger !== 'tick' && trigger !== 'wake' && flying() && flightSignal
      && Date.now() - flightAt < INBOX_SIGNAL_COVER_MS) {
      again ??= trigger;
      return;
    }
    lastRead = Date.now();
    // Fetches publish named failures. A rejection must not stop the clock.
    let result: void | Promise<void>;
    /* The synchronous part of each read is timed as the 'inbox-poll' span (lib/mainThreadMeter); meterSpan returns
     * run()'s value and rethrows its throw, so single flight sees the same result. */
    try { result = meterSpan('inbox-poll', () => run(trigger)); } catch { return; /* Retry next tick. */ }
    if (!result || typeof (result as Promise<void>).then !== 'function') return;
    const mine = (flightId += 1);
    flightAt = lastRead;
    flightSignal = SIGNALS.has(trigger);
    const done = (): void => {
      if (flightId !== mine) return; // a later read took over: this one holds nothing
      flightId = 0;
      const next = again;
      again = null;
      if (next !== null) issue(next);
    };
    (result as Promise<void>).then(done, done);
  };
  const refresh = (trigger: InboxTrigger): void => {
    if (stopped || queued) return;
    queued = true;
    // The first event in a coalesced burst owns its attribution.
    queueMicrotask(() => { queued = false; issue(trigger); });
  };
  const focus = () => refresh('focus');
  readNow = focus;
  const visible = () => { if (!document.hidden) refresh('visible'); };
  const online = () => refresh('online');
  const pageshow = () => refresh('pageshow');
  window.addEventListener('focus', focus);
  document.addEventListener('visibilitychange', visible);
  window.addEventListener('online', online);
  window.addEventListener('pageshow', pageshow);
  /* THE RETURN FROM BACKGROUND (lib/backgroundCadence) reads the inbox at once, like a focus: a key press after five
   * quiet minutes may come with no focus event. Folded with a focus in the same microtask, so one return is one read.
   * IN BACKGROUND the tick waits a minute, not its own 45 seconds (the lead's ruling, 7 Oct); only the tick is
   * slowed, so a focus, a wake, a page show or coming online still reads at once. */
  const stopReturn = onBackgroundEnd(() => refresh('focus'));
  // A resumed Mac need not emit focus if the same window kept focus during
  // sleep. Detect the wall-clock jump on the first timer after resumption.
  const heartbeat = Math.min(1000, every);
  const timer = window.setInterval(() => {
    const now = Date.now();
    if (now < lastTick || now - lastTick > heartbeat * 5) issue('wake');
    else if (now - lastRead >= cadenceFor(every)) issue('tick');
    lastTick = now;
  }, heartbeat);
  issue('first');
  return () => {
    stopped = true;
    if (readNow === focus) readNow = null;
    window.clearInterval(timer);
    window.removeEventListener('focus', focus);
    document.removeEventListener('visibilitychange', visible);
    window.removeEventListener('online', online);
    window.removeEventListener('pageshow', pageshow);
    stopReturn();
  };
}
