/* THE LEDGER: the frozen record, per LANE.
 *
 * The freezer proves what left the top of the conversation region; this is
 * where the proof is kept. Append only, grow only, one writer per lane, read
 * through a version counter and a subscription, the exact shape
 * `useSyncExternalStore` wants and the exact pattern src/lib/veil.ts already
 * runs. No DOM, no React, no store, no terminal: a pure module the surface
 * reads and the pane's freezer writes.
 *
 * KEYED ON THE LANE, NOT ON THE PTY, and that is the whole reason it survives.
 * A PTY dies on rotation, on reattach and on every pane dispose; the lane is
 * the thing the operator means by "this agent's history". So the record
 * outlives the terminal that produced it and is dropped only when the lane is
 * explicitly retired ({@link retireLedger}), never on pane dispose.
 *
 * ONE WRITER. A lane's entries come from that lane's freezer and from nothing
 * else. Two writers on one append only log is how the record would come to
 * carry the same rows twice, or carry two panes' screens interleaved as if
 * they were one conversation. The writer claims the lane by name
 * ({@link claimLedger}) and every append names itself; an append from anyone
 * else is refused and counted, not silently merged.
 *
 * MARKERS ARE CHROME, NOT TERMINAL TEXT. A break and a gap are entries in
 * their own right, carrying their reason and their arithmetic, so the surface
 * can draw them visibly distinct from rows. Nothing in this module ever
 * writes a marker as a row of fake terminal text.
 *
 * THE RING IS A CAP, NOT A SHORTENING. Past {@link LEDGER_RING_ENTRIES} the
 * oldest entries are evicted and COUNTED ({@link ledgerStats}.evicted), so the
 * surface can say what it no longer holds instead of pretending the record
 * starts there. Disk spill is stage 6 and is not in this module.
 *
 * SEQUENCE NUMBERS GROW FOREVER within a lane, evictions included: they are
 * the stable keys the virtualized surface needs, and a key that is reused is a
 * row that jumps.
 */

import type { FreezeEvent } from './freezer';

/** A frozen conversation row. `text` is verbatim, exactly as the grid held it;
 *  `runs` and `cols` are the styled runs and the width the row was stamped at,
 *  carried for the surface and never interpreted here. */
export interface LedgerRow {
  seq: number;
  kind: 'row';
  text: string;
  runs?: readonly unknown[];
  cols?: number;
  /** False for a row the freezer saw only once. The surface draws the
   *  difference; it is never dropped and never promoted. */
  confirmed: boolean;
}

/** Continuity broke here, and the freezer could name the cause. */
export interface LedgerBreak {
  seq: number;
  kind: 'break';
  reason: 'scan-refused' | 'geometry' | 'ambiguous';
  ticks: number;
}

/** Continuity could not be proven here. How many rows passed unseen is
 *  unknown; `regionRows` and `ticks` are the honest bound. */
export interface LedgerGap {
  seq: number;
  kind: 'gap';
  reason: 'unproven';
  regionRows: number;
  ticks: number;
}

export type LedgerEntry = LedgerRow | LedgerBreak | LedgerGap;

/**
 * The hot ring, in entries per lane.
 *
 * 20,000, the default the design names. Rows dominate the count; markers are
 * rare by construction and are capped by the same number rather than by one of
 * their own, because a record that evicted rows to keep markers would be
 * keeping the punctuation of a story it had thrown away.
 */
export const LEDGER_RING_ENTRIES = 20000;

interface LaneLedger {
  entries: LedgerEntry[];
  writer: string | null;
  seq: number;
  evicted: number;
  refused: number;
  rows: number;
  confirmed: number;
  breaks: number;
  gaps: number;
}

const lanes = new Map<string, LaneLedger>();
const subs = new Set<() => void>();
let version = 0;

function bump(): void {
  version += 1;
  subs.forEach((cb) => cb());
}

function laneOf(lane: string): LaneLedger {
  let held = lanes.get(lane);
  if (!held) {
    held = {
      entries: [], writer: null, seq: 0, evicted: 0, refused: 0,
      rows: 0, confirmed: 0, breaks: 0, gaps: 0,
    };
    lanes.set(lane, held);
  }
  return held;
}

/**
 * Claim this lane's ledger for one writer.
 *
 * True when the claim holds: the lane was unclaimed, or this writer already
 * holds it (re-claiming is how a pane that re-attached keeps writing). False
 * when another writer holds it, and the caller must then not write. Claims are
 * released only by {@link releaseLedger} or by retiring the lane, so a pane
 * that dies without releasing keeps the lane until something says otherwise,
 * which is the safe direction: a refused append is a gap in the record and is
 * visible, a merged one is a lie that is not.
 */
export function claimLedger(lane: string, writer: string): boolean {
  if (!lane || !writer) return false;
  const held = laneOf(lane);
  if (held.writer === null || held.writer === writer) {
    held.writer = writer;
    return true;
  }
  return false;
}

/** Give the lane back, so another pane may claim it. A writer that does not
 *  hold the lane cannot release it. */
export function releaseLedger(lane: string, writer: string): boolean {
  const held = lanes.get(lane);
  if (!held || held.writer !== writer) return false;
  held.writer = null;
  return true;
}

/**
 * Append one tick's freeze events.
 *
 * Returns the number of entries appended, and 0 when the append was REFUSED
 * because another writer holds the lane. A refusal is counted
 * ({@link ledgerStats}.refused) rather than thrown: the freezer runs inside
 * the scan tick, and a throw there once turned a healthy spawn into a failed
 * attach (src/components/terminal/TerminalPane.tsx, `viewportLines`).
 */
export function appendFreeze(
  lane: string,
  writer: string,
  events: readonly FreezeEvent[],
): number {
  if (!lane || !writer) return 0;
  const held = laneOf(lane);
  if (held.writer !== null && held.writer !== writer) {
    held.refused += 1;
    return 0;
  }
  held.writer = writer;
  if (events.length === 0) return 0;
  for (const event of events) {
    held.seq += 1;
    if (event.kind === 'row') {
      held.entries.push({
        seq: held.seq,
        kind: 'row',
        text: event.row.text,
        runs: event.row.runs,
        cols: event.row.cols,
        confirmed: event.confirmed,
      });
      held.rows += 1;
      if (event.confirmed) held.confirmed += 1;
    } else if (event.kind === 'break') {
      held.entries.push({
        seq: held.seq, kind: 'break', reason: event.reason, ticks: event.ticks,
      });
      held.breaks += 1;
    } else {
      held.entries.push({
        seq: held.seq,
        kind: 'gap',
        reason: event.reason,
        regionRows: event.regionRows,
        ticks: event.ticks,
      });
      held.gaps += 1;
    }
  }
  if (held.entries.length > LEDGER_RING_ENTRIES) {
    const over = held.entries.length - LEDGER_RING_ENTRIES;
    held.entries.splice(0, over);
    held.evicted += over;
  }
  bump();
  return events.length;
}

/** Everything the lane still holds, oldest first. The array is the store's
 *  own and must not be mutated by a reader; it is replaced, never edited in
 *  place, everywhere except the ring eviction above. */
export function ledgerEntries(lane: string): readonly LedgerEntry[] {
  return lanes.get(lane)?.entries ?? [];
}

/** What the lane has recorded, counted over its whole life rather than over
 *  what survives the ring: the counts are the record's own arithmetic and the
 *  surface reports them, so an evicted row still shows in `rows`. */
export function ledgerStats(lane: string): {
  entries: number; rows: number; confirmed: number; breaks: number; gaps: number;
  evicted: number; refused: number; seq: number; writer: string | null;
} {
  const held = lanes.get(lane);
  if (!held) {
    return {
      entries: 0, rows: 0, confirmed: 0, breaks: 0, gaps: 0,
      evicted: 0, refused: 0, seq: 0, writer: null,
    };
  }
  return {
    entries: held.entries.length,
    rows: held.rows,
    confirmed: held.confirmed,
    breaks: held.breaks,
    gaps: held.gaps,
    evicted: held.evicted,
    refused: held.refused,
    seq: held.seq,
    writer: held.writer,
  };
}

/** Drop this lane's record. The ONE way a ledger is ever dropped, and it is
 *  named for what it means: the lane is retired, not the pane closed. */
export function retireLedger(lane: string): void {
  if (!lanes.delete(lane)) return;
  bump();
}

/** Subscribe, `useSyncExternalStore` shape. Returns the unsubscribe. */
export function onLedgerChange(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** Bumped on every append and every retirement, for the store snapshot. */
export function ledgerVersion(): number {
  return version;
}

/** Tests share one module instance; this is how a test starts clean. */
export function resetLedgerForTest(): void {
  lanes.clear();
  subs.clear();
  version = 0;
}
