

import {
  boxHoldsHisPlaceholder, boxShowsStart, laneIdle, readDeliveryReceipt, recordProves, type DeliveryRead,
} from './confirmedDraft';
import { onPaneScanChange, paneScan, paneScanAt } from './veil';

/** HOW LONG AFTER ITS ENTER AN ATTEMPT MAY BE GIVEN ITS LATE ENTER: one minute, the same minute a message box send is
 *  given to prove itself before it reads Not confirmed (lib/queuedMessages CONFIRM_WINDOW_MS). */
export const LATE_ENTER_MS = 60_000;
/** The least time between two readings a moving screen may ask for, so a lane that repaints every frame is not read at
 *  every frame. */
export const LATE_ENTER_READ_GAP_MS = 1_000;

/** What one reading says: press the one Enter now, wait for a later reading, or the window is over. */
export type LateLook = 'press' | 'wait' | 'over';

/**
 * THE RULE AS ONE READING SEES IT. `enterAt` is when this app pressed the attempt's own Enter, `sentAt` when its words
 * went (a record row this old, less the two clocks' slack, is a row of it), `now` this app's clock at the reading's
 * answer. A reading with no record proves no absence of a row, so it never presses.
 */
export function lateEnterLook(
  read: DeliveryRead | null, message: string, o: { enterAt: number; sentAt: number; now?: number },
): LateLook {
  const now = o.now ?? Date.now();
  if (now - o.enterAt > LATE_ENTER_MS) return 'over';
  if (!read?.history) return 'wait';
  if (!laneIdle(read)) return 'wait';
  if (!boxShowsStart(read, message, false) && !boxHoldsHisPlaceholder(read, message)) return 'wait';
  /* No target: a row found here is not claimed for this send, so the road's own proof still finds it. */
  if (recordProves(read, message, o.sentAt)) return 'wait';
  return 'press';
}

/** One attempt's late Enter as its road keeps it. */
export interface LateEnterLedger {
  /** This attempt already had its late Enter, this run or an earlier one, as its outbox record says. */
  given(): boolean;
  /** The road's one extra Enter for this attempt already went. */
  extraUsed(): boolean;
  /** Take the road's one extra Enter and write the stamp into the outbox record, before the key. True only once the
   *  record holds it; false presses nothing. The taking must happen before its first await. */
  give(at: number): Promise<boolean>;
}

export interface LateEnterWatch {
  target: { host: string; lane: string };
  /** The pane whose scan wakes the watch: the pane's live pty. */
  pty: () => string;
  /** The words exactly as typed (the payload, or the reply's framed words). */
  message: string;
  /** When the attempt's own Enter went, and when its words went. */
  enterAt: number;
  sentAt: number;
  /** Still this attempt's to confirm: false once anything proved it, removed it, or a newer attempt owns it. */
  still: () => boolean;
  ledger: LateEnterLedger;
  /** The one Enter, on the lane's own delivery queue. */
  press: () => Promise<unknown>;
  /** Told once the Enter went, with when. */
  onPressed?: (at: number) => void;
  /** Where the lane is read; the real reading unless a test hands its own. */
  read?: typeof readDeliveryReceipt;
}

/**
 * WATCH ONE ATTEMPT FOR ITS LATE PASTE until it presses, the window closes, or `still` says it is no longer the
 * attempt's to confirm. Answers the stop.
 */
export function watchLateEnter(w: LateEnterWatch): () => void {
  const read = w.read ?? readDeliveryReceipt;
  let done = false;
  let reading = false;
  let again = false;
  let lastRead = -Infinity;
  let gapTimer: ReturnType<typeof setTimeout> | null = null;
  const stopScan = onPaneScanChange(() => { look(); });
  const end = setTimeout(() => { stop(); }, Math.max(0, w.enterAt + LATE_ENTER_MS - Date.now()));
  function stop(): void {
    if (done) return;
    done = true;
    stopScan();
    clearTimeout(end);
    if (gapTimer !== null) clearTimeout(gapTimer);
    gapTimer = null;
  }
  function over(): boolean {
    if (done) return true;
    if (Date.now() - w.enterAt > LATE_ENTER_MS || !w.still() || w.ledger.given() || w.ledger.extraUsed()) {
      stop();
      return true;
    }
    return false;
  }
  /** A scan read after the Enter that shows a draft in the box: the only screen worth a reading. */
  function draftShown(): boolean {
    const pty = w.pty();
    const at = paneScanAt(pty);
    return at !== null && at >= w.enterAt && paneScan(pty)?.composer === 'draft';
  }
  function look(): void {
    if (over() || !draftShown()) return;
    if (reading) { again = true; return; }
    const wait = lastRead + LATE_ENTER_READ_GAP_MS - Date.now();
    if (wait > 0) {
      if (gapTimer === null) gapTimer = setTimeout(() => { gapTimer = null; look(); }, wait);
      return;
    }
    void readOnce();
  }
  async function readOnce(): Promise<void> {
    reading = true;
    again = false;
    lastRead = Date.now();
    let now: DeliveryRead | null = null;
    try { now = await read(w.target.host, w.target.lane); } catch { now = null; }
    reading = false;
    if (over()) return;
    const verdict = lateEnterLook(now, w.message, { enterAt: w.enterAt, sentAt: w.sentAt });
    if (verdict === 'over') { stop(); return; }
    if (verdict === 'press') {
      const at = Date.now();
      /* The ledger is written before the key; the watch ends here whatever the write or the key come to. */
      stop();
      if (!await w.ledger.give(at)) return;
      try { await w.press(); } catch { /* the road's own reads find what it did */ }
      w.onPressed?.(at);
      return;
    }
    if (again) look();
  }
  look();
  return stop;
}
