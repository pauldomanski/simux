


/** One note, by its box, lane and file: the inbox row it is filed as. */
export interface PageNoteOf {
  host: string;
  lane: string;
  file: string;
}

/** A bound on memory only: the oldest answers go first. */
export const PAGE_READ_ONLY_KEEP = 200;

const known = new Set<string>();

function keyOf(of: PageNoteOf): string {
  return `${of.host}\u0000${of.lane}\u0000${of.file}`;
}

/** True when the door has said this note's page is read only: no live prototype behind it. */
export function pageNoteReadOnly(of: PageNoteOf): boolean {
  return known.has(keyOf(of));
}

/** The door has said this note's page is read only. */
export function notePageReadOnly(of: PageNoteOf): void {
  const key = keyOf(of);
  if (known.has(key)) return;
  known.add(key);
  while (known.size > PAGE_READ_ONLY_KEEP) {
    const oldest = known.values().next().value;
    if (oldest === undefined) break;
    known.delete(oldest);
  }
}

/** The page runs live after all (its lane put a sidecar on it since, or the door has healed): its press takes the stage
 *  again, as every page the door serves does. */
export function forgetPageReadOnly(of: PageNoteOf): void {
  known.delete(keyOf(of));
}

/* ---- THE ASKS UNDER WAY, AHEAD OF A PRESS ---------------------------------------------------------------------------- */

const asking = new Map<string, Promise<void>>();

/** AN ASK OF THE DOOR IS UNDER WAY for this note's page (./askAhead): `ask` settles when the door has answered and its
 *  answer is remembered. What a press waits for is that, or `boundMs`, whichever comes first, and the ask is let go
 *  here the moment before that wait ends, so the press made again after it finds no ask and goes ahead. */
export function holdPageAsk(of: PageNoteOf, ask: Promise<unknown>, boundMs: number): Promise<void> {
  const key = keyOf(of);
  let ended = false;
  let held: Promise<void> | null = null;
  held = new Promise<void>((resolve) => {
    const end = (): void => {
      if (ended) return;
      ended = true;
      if (asking.get(key) === held) asking.delete(key);
      resolve();
    };
    const timer = setTimeout(end, boundMs);
    void ask.then(end, end).finally(() => { clearTimeout(timer); });
  });
  asking.set(key, held);
  return held;
}

/** The wait for this note's ask under way, or null when none is. */
export function pageNoteAsking(of: PageNoteOf): Promise<void> | null {
  return asking.get(keyOf(of)) ?? null;
}

/** Every answer forgotten, and every ask under way let go, for a test. */
export function resetPageReadOnlyForTest(): void {
  known.clear();
  asking.clear();
}
