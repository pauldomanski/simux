

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { linkAnswered } from './linkHealth';
import { queuedMessages } from './queuedMessages';

/** A gap this long reads as slow, with its seconds counted. */
export const RECONNECT_SLOW_MS = 20_000;
/** How long "Back with" stands after the new link answers, before the line folds away. */
export const RECONNECT_BACK_MS = 2_000;

/** What a pane's line says, as the pane publishes it. */
export type PaneLine =
  /** The link is being rebuilt; `since` is when the gap opened (lib/linkHealth `linkDownSince`). */
  | { phase: 'down'; since: number }
  /** The new link answered at `at`; `held` are the ids of his messages that were waiting for it then. */
  | { phase: 'back'; since: number; at: number; held: readonly string[] };

/** The three states the line draws. */
export type LineStage = 'reconnecting' | 'slow' | 'back';

/** Which state a line is in at `now`. */
export function lineStage(line: PaneLine, now: number): LineStage {
  if (line.phase === 'back') return 'back';
  return now - line.since >= RECONNECT_SLOW_MS ? 'slow' : 'reconnecting';
}

/** A gap's age as the line counts it: "21 s", then "1 min 5 s", "2 min". */
export function lineSeconds(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m} min${r ? ` ${r} s` : ''}`;
}

/** The line's words: the lead in its strong voice, the rest after it, the seconds where they stand, and the sentence
 *  a screen reader hears, which keeps one wording a state so a ticking count is never read out every second. */
export interface LineWords { lead: string; rest: string; secs: string | null; spoken: string }

/** The words of one state. `name` is the lane's own name, as the box's placeholder says it; `went` is how many of his
 *  waiting messages are proved gone into the lane since it came back. */
export function lineWords(stage: LineStage, name: string | null, ageMs: number, went = 0): LineWords {
  const who = name !== null && name.trim() !== '' ? name.trim() : 'this agent';
  if (stage === 'back') {
    const rest = went === 0 ? 'Everything is as you left it.'
      : went === 1 ? 'Your waiting message went.' : `Your ${went} waiting messages went.`;
    return { lead: `Back with ${who}.`, rest, secs: null, spoken: `Back with ${who}.` };
  }
  if (stage === 'slow') {
    return {
      lead: `Still reconnecting to ${who}.`,
      rest: 'Slow, not lost. Your message is kept.',
      secs: lineSeconds(ageMs),
      spoken: `Still reconnecting to ${who}. Your typing is kept.`,
    };
  }
  return {
    lead: `Reconnecting to ${who}.`,
    rest: 'Keep typing, your message is kept.',
    secs: null,
    spoken: `Reconnecting to ${who}. Your typing is kept.`,
  };
}

/** How many of the messages that were waiting when the link came back are now proved gone into the lane: sent and
 *  being read off the lane's record, or delivered. A message still waiting, or one nothing proved, is not counted, so
 *  "went" is only ever said of a message that went. */
export function wentCount(held: readonly string[]): number {
  if (held.length === 0) return 0;
  const wanted = new Set(held);
  let n = 0;
  for (const m of queuedMessages()) {
    if (wanted.has(m.id) && (m.status === 'checking' || m.status === 'delivered')) n += 1;
  }
  return n;
}

/** The ids of his message box sends to this lane that are waiting right now. */
export function waitingFor(lane: string, host: string): string[] {
  if (lane === '') return [];
  return queuedMessages()
    .filter((m) => m.source === 'composer' && m.lane === lane && m.host === host && m.status === 'waiting')
    .map((m) => m.id);
}

/* ---- WHAT EACH PANE PUBLISHES, AND WHICH PANE THE BOX SPEAKS FOR ------------------------------------------------- */

const lines = new Map<string, PaneLine>();
let carried = '';
const subs = new Set<() => void>();

function bump(): void {
  subs.forEach((cb) => {
    try { cb(); } catch { /* A subscriber that throws must not cost the others their news. */ }
  });
}

/** The pane's line now, or null to take it down. */
export function publishPaneLine(paneId: string, line: PaneLine | null): void {
  if (!paneId) return;
  const was = lines.get(paneId) ?? null;
  if (was === line) return;
  if (line === null) lines.delete(paneId);
  else lines.set(paneId, line);
  bump();
}

/** The line a pane published, or null. */
export function paneLine(paneId: string): PaneLine | null {
  return paneId ? lines.get(paneId) ?? null : null;
}

/** The message box stands for this pane now ('' for none): it says the pane's line, and the pane says nothing. */
export function carryInBox(paneId: string): void {
  if (carried === paneId) return;
  carried = paneId;
  bump();
}

/** Whether the message box speaks for this pane. */
export function boxCarries(paneId: string): boolean {
  return paneId !== '' && carried === paneId;
}

export function onReconnectLine(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** The published line of one pane, kept current. */
export function usePaneLine(paneId: string): PaneLine | null {
  return useSyncExternalStore(onReconnectLine, () => paneLine(paneId));
}

/** Whether the box speaks for this pane, kept current. */
export function useBoxCarries(paneId: string): boolean {
  return useSyncExternalStore(onReconnectLine, () => boxCarries(paneId));
}

/** Tests only. */
export function resetReconnectLinesForTest(): void {
  lines.clear();
  carried = '';
  subs.clear();
}

/* ---- THE PANE'S HALF: when its line stands ------------------------------------------------------------------------ */

/**
 * THE LINE OF ONE LANE PANE, decided and published. `since` is when the gap opened, or null while the pane is in none
 * (the pane already accounts for the reattach face). BACK IS SAID ONLY ON EVIDENCE:
 * the gap closed and the pty this pane stands on now has answered with a byte. A gap that closed because the pane went,
 * the attach ended or the lane changed says nothing and the line simply goes.
 *
 * BACK IS DECIDED IN THE RENDER THE GAP CLOSES IN (React's own way of adjusting state when an input changes), so the
 * line goes from down to back with no render between. A null between the two, which an effect would publish first,
 * folds the row away and opens it again under "Back with" (tests/reconnectLineLookA counts the row's leaving mark).
 */
export function usePaneReconnect(
  paneId: string, ptyId: string, since: number | null, attachOver: boolean, lane: string, host: string,
): PaneLine | null {
  const [seen, setSeen] = useState<number | null>(since);
  const [back, setBack] = useState<PaneLine | null>(null);
  if (since !== seen) {
    setSeen(since);
    if (since === null && seen !== null && !attachOver && linkAnswered(ptyId)) {
      setBack({ phase: 'back', since: seen, at: Date.now(), held: waitingFor(lane, host) });
    } else if (back !== null) {
      setBack(null);
    }
  }
  useEffect(() => {
    if (back === null) return undefined;
    const timer = window.setTimeout(() => setBack(null), RECONNECT_BACK_MS);
    return () => window.clearTimeout(timer);
  }, [back]);
  const downLine = useMemo<PaneLine | null>(() => (since === null ? null : { phase: 'down', since }), [since]);
  const line = attachOver ? null : since !== null ? downLine : back;
  useEffect(() => {
    publishPaneLine(paneId, line);
  }, [paneId, line]);
  useEffect(() => () => publishPaneLine(paneId, null), [paneId]);
  return line;
}
