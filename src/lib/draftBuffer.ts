/* THE WORDS NOT YET WRITTEN TO THE STORE (speed build, 17 Oct 2026).
 *
 * The draft box keeps what he types in its own state and writes it through to the store a moment later, so a key no
 * longer wakes every subscriber of `composerDrafts`. The words wait here meanwhile, keyed by pane, and the store's
 * own setter takes them first, so any other writer (a held send coming home, a queued reply restored, the stage's
 * first letter) builds on the words as typed and never on a stale copy. Nothing is ever dropped: the box flushes on
 * blur, send, a lane switch, unmount and the window going away. */
const held = new Map<string, string>();

/** Hold the words typed into `key` that the store has not seen yet. */
export function holdDraft(key: string, text: string): void {
  held.set(key, text);
}

/** Take (and forget) the held words for `key`, or null when none are held. */
export function takeHeldDraft(key: string): string | null {
  const text = held.get(key);
  if (text === undefined) return null;
  held.delete(key);
  return text;
}

/** Whether words for `key` are waiting. */
export function hasHeldDraft(key: string): boolean {
  return held.has(key);
}

export function resetDraftBufferForTest(): void {
  held.clear();
}
