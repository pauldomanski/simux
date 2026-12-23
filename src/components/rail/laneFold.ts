


export interface LaneFoldReading {
  /** The lane is the one in front of him. */
  active: boolean;
  /** How many notes are for him in this lane (rail/railNotes, a need included). Zero means every note is read. */
  notes: number;
}

/** The fold after a reading, from the reading before it. A lane in front is never folded; a note for him brings the full
 *  row back; leaving a lane with nothing unread folds it. Anything else leaves it exactly as it was. */
export function nextLaneFold(was: boolean, before: LaneFoldReading, now: LaneFoldReading): boolean {
  if (now.active || now.notes > 0) return false;
  if (before.active) return true;
  return was;
}
