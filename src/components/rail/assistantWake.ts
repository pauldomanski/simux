

import { useEffect, useRef, useState } from 'react';

/** How long her call stands: Silk light's call settles by 4.8 seconds (org-b-NOTE.md, "settled by 4.8 s"), and a second
 *  message inside it joins the call that is running. */
export const ASSISTANT_WAKE_MS = 4800;
/** Note ids remembered at most; past it the memory starts again from the listing in hand, as the inbox sound's does. */
const NOTES_MEMORY_MAX = 2000;

/** What her row has already told him. */
export interface WakeMemory {
  /** The last line of her own her row showed him; null before the first. */
  line: string | null;
  /** Every note of hers already spoken for; null before the first healthy listing. */
  notes: ReadonlySet<string> | null;
}

export const WAKE_MEMORY_START: WakeMemory = { line: null, notes: null };

/** One reading of her row. */
export interface WakeReading {
  /** The line of her own her row shows now; null while it shows other words (her ladder's) or her fallback. */
  line: string | null;
  /** Her notes' filing ids in a healthy listing; null while the feed has not answered. */
  notes: readonly string[] | null;
}

/** One step, pure: the memory after a reading, and whether the reading calls. */
export function wakeStep(memory: WakeMemory, reading: WakeReading): { memory: WakeMemory; wake: boolean } {
  let wake = false;
  let line = memory.line;
  if (reading.line !== null) {
    if (line !== null && reading.line !== line) wake = true;
    line = reading.line;
  }
  let notes = memory.notes;
  if (reading.notes !== null) {
    if (notes === null) {
      notes = new Set(reading.notes);
    } else {
      const known = notes;
      const fresh = reading.notes.filter((id) => !known.has(id));
      if (fresh.length > 0) {
        wake = true;
        const next = new Set(known);
        for (const id of fresh) next.add(id);
        notes = next.size > NOTES_MEMORY_MAX ? new Set(reading.notes) : next;
      }
    }
  }
  return { memory: { line, notes }, wake };
}

/** True while her call runs: from a reading that calls until {@link ASSISTANT_WAKE_MS} of him not being away later. */
export function useAssistantWake(reading: WakeReading, held: boolean): boolean {
  const memory = useRef<WakeMemory>(WAKE_MEMORY_START);
  const [waking, setWaking] = useState(false);
  const notesKey = reading.notes === null ? null : reading.notes.join('\n');
  useEffect(() => {
    const step = wakeStep(memory.current, reading);
    memory.current = step.memory;
    if (step.wake) setWaking(true);
    // The reading is read through its two keys: a new array with the same notes is the same reading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reading.line, notesKey]);
  useEffect(() => {
    if (!waking || held) return undefined;
    const timer = window.setTimeout(() => setWaking(false), ASSISTANT_WAKE_MS);
    return () => window.clearTimeout(timer);
  }, [waking, held]);
  return waking;
}
