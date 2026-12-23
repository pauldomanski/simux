


export interface KeptReading {
  scope: string;
  /** The statusline a figure parsed out of, verbatim. */
  mirror: string;
  /** The chrome rule's mark read with it (see ComposerDock, THE HELD FRAME). */
  mark: string | null;
  /** When it was last known true: the last live read, or the moment the lane's link gap opened after it. */
  at: number;
  /** A gap is open and {@link at} already marks its start. */
  gap: boolean;
}

const kept = new Map<string, KeptReading>();

/** The dock read a figure off this lane's row: it is the lane's last reading now. */
export function keepLaneReading(laneKey: string, mirror: string, mark: string | null, at = Date.now(), scope = ''): void {
  if (!laneKey || !mirror) return;
  kept.set(laneKey, { mirror, mark, scope, at, gap: false });
}

/** This lane's link is between links: the first call of a gap stamps its start as the reading's age, later ones keep it. */
export function markLaneGap(laneKey: string, at: number = Date.now()): void {
  const rec = laneKey ? kept.get(laneKey) : undefined;
  if (!rec || rec.gap) return;
  rec.at = at;
  rec.gap = true;
}

/** This lane's last reading, or null for a lane this run of the app never read. */
export function laneKeptReading(laneKey: string): KeptReading | null {
  return (laneKey && kept.get(laneKey)) || null;
}

/** Discard the last reading for this lane. */
export function forgetLaneReading(laneKey: string): void {
  kept.delete(laneKey);
}

/** Lanes no longer on the rail lose their readings. */
export function forgetLanesExcept(live: ReadonlySet<string>): void {
  for (const key of [...kept.keys()]) if (!live.has(key)) kept.delete(key);
}

/** How old a kept reading is, in the bar's own short words: "6s old", then "3m old" and "2h old", the minutes and hours
 *  spelled as lib/seats `staleAgeWord` spells a stale meter's age (not imported, so lib/veil can reset this file). */
export function keptAgeWord(ageMs: number): string {
  const s = Math.max(0, Math.floor(ageMs / 1000));
  if (s < 60) return `${s}s old`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m old` : `${Math.floor(m / 60)}h old`;
}

/** Tests only. */
export function resetKeptReadingsForTest(): void {
  kept.clear();
}
