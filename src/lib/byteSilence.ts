/* The pane's own proof of life is its byte stream (SIZEHOLD, punchlist 19).
 *
 * WHAT THIS MODULE HOLDS, and it is one fact per pane: when this PTY last
 * handed the app bytes. The presence reader proves the AGENT's life on its own
 * ssh channel; nothing proves the PANE's attach except the stream itself. His
 * 13:24Z recording on 2026-08-23 is the gap between those two: the rail
 * flipping IDLE and WORKING off a live presence channel while the pane drew
 * nothing for 42 seconds, and no surface saying so.
 *
 * WHAT A SILENCE MAY CLAIM, which is the whole design: only itself. A pane
 * whose stream has been quiet for {@link FREEZE_SILENCE_MS} while the rail
 * says WORKING has the evidence for exactly one sentence, "no bytes for Ns",
 * and for one offer, the reattach the dead state already has. It must never
 * claim the lane died (the presence reader owns that) and never claim the
 * attach died (the exit event owns that). A quiet pane beside an IDLE rail is
 * not evidence of anything: an idle agent says nothing, and silence is what
 * idle looks like.
 *
 * ONE WRITER. TerminalPane stamps (its spawn and its data subscription are
 * where the bytes are) and reads; nothing else writes here. Same
 * one-channel-and-a-version shape as lib/veil, for the stated reason.
 */

/** How long a working pane's stream may be silent before the pane says so.
 *  Punchlist 19's own number: start at 20. */
export const FREEZE_SILENCE_MS = 20_000;

/** The last moment each PTY handed the app bytes; the spawn stamps the attach
 *  moment so a pane that never produced counts its silence from birth. */
const lastBytes = new Map<string, number>();

const subs = new Set<() => void>();

function bump(): void {
  subs.forEach((cb) => cb());
}

/**
 * Bytes arrived, or the attach was born. `at` exists for tests; production
 * callers pass nothing.
 *
 * THE BUMP IS ONLY ON THE CROSSING, on purpose. A chunk arrives many times a
 * second on a busy pane, and re-rendering every frame for a stamp nobody can
 * see would be a poll loop by another name. The one moment a byte is NEWS is
 * when it ends a silence the surface may be naming: then the card must clear
 * THE INSTANT the bytes arrive, not a tick later, so the crossing bumps.
 */
export function noteBytes(ptyId: string, at = Date.now()): void {
  if (!ptyId) return;
  const prior = lastBytes.get(ptyId);
  lastBytes.set(ptyId, at);
  if (prior !== undefined && at - prior >= FREEZE_SILENCE_MS) bump();
}

/** Teardown: a pane that is gone holds no silence. */
export function dropBytes(ptyId: string): void {
  lastBytes.delete(ptyId);
}

/** Tests and surfaces: the raw stamp, or null where nothing was stamped. */
export function lastBytesAt(ptyId: string): number | null {
  return lastBytes.get(ptyId) ?? null;
}

/**
 * The one reading the card draws from: how many whole seconds this pane's
 * stream has been silent, when that silence is long enough to name AND the
 * rail says the agent is working. Null is "nothing to say", and it is the
 * answer for an unstamped pane (no attach, no evidence), a fresh stream, and
 * every rail state but `working`: an idle agent's silence is not a freeze,
 * and a `waiting` agent is waiting on HIM, which the pane already shows.
 */
export function frozenSeconds(ptyId: string, status: string, now = Date.now()): number | null {
  if (status !== 'working') return null;
  const at = lastBytes.get(ptyId);
  if (at === undefined) return null;
  const quiet = now - at;
  if (quiet < FREEZE_SILENCE_MS) return null;
  return Math.floor(quiet / 1000);
}

/** The frame subscribes so a byte that ends a named silence clears the card
 *  in the same instant it lands. */
export function onByteSilenceChange(cb: () => void): () => void {
  subs.add(cb);
  return () => subs.delete(cb);
}

/** Tests only, the same courtesy lib/veil extends. */
export function resetByteSilenceForTest(): void {
  lastBytes.clear();
  subs.clear();
}
