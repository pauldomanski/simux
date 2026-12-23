


import { isTauri } from './pty';

/** What one badge write asks the platform for. Named so a test reads an
 *  intention rather than guessing at an argument list. */
export interface BadgeCall {
  /** The number of lanes waiting, or 0 to clear the badge entirely. */
  count: number;
}

/** The platform seam: what actually reaches the Dock. Replaced in tests. */
export interface BadgeSink {
  badge: (call: BadgeCall) => Promise<void>;
  bounce: () => Promise<void>;
}

/**
 * THE REAL SINK, and it is loaded lazily on purpose.
 *
 * `@tauri-apps/api/window` reaches `getCurrentWindow()`, which throws outside a
 * Tauri webview, so importing it at module scope would make this file
 * unimportable in jsdom and in the browser harness. Every call is already
 * guarded by {@link isTauri}; the dynamic import keeps the module itself out of
 * the graph until that guard has passed.
 */
const platform: BadgeSink = {
  badge: async ({ count }) => {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    /* UNDEFINED IS THE CLEAR, not zero: Tauri's own signature takes an optional
     * count and macOS draws a badge reading "0" for a literal zero, which is a
     * worse lie than no badge at all. */
    await getCurrentWindow().setBadgeCount(count > 0 ? count : undefined);
  },
  bounce: async () => {
    const { getCurrentWindow, UserAttentionType } = await import('@tauri-apps/api/window');
    

    await getCurrentWindow().requestUserAttention(UserAttentionType.Informational);
  },
};

let sink: BadgeSink = platform;

/** Point the Dock calls at a double. Returns the restore. */
export function setBadgeSink(next: BadgeSink): () => void {
  const was = sink;
  sink = next;
  return () => { sink = was; };
}

/** Put the Dock back on the platform. For a test's teardown. */
export function resetBadgeSinkForTest(): void {
  sink = platform;
}

/**
 * Carry this many waiting lanes on the Dock icon, or clear it at zero.
 *
 * NEVER THROWS. A Dock that refused a badge is a cosmetic loss, and it may not
 * cost the render that asked for it: the sweep that decided the count is the
 * same tick that draws the banner, which is the signal that matters.
 */
export async function setAskBadge(count: number): Promise<void> {
  if (!isTauri()) return;
  try {
    await sink.badge({ count: Math.max(0, Math.floor(count)) });
  } catch {
    /* Named nowhere on purpose: see above. */
  }
}

/** Bounce the Dock icon once. Same discipline as the badge. */
export async function bounceForAsk(): Promise<void> {
  if (!isTauri()) return;
  try {
    await sink.bounce();
  } catch {
    /* As above. */
  }
}

/**
 * WHICH ASKS ARE NEW, given what was already announced.
 *
 * KEYED BY LANE AND `seq`, which is the rail's own live-region discipline
 * (EstateRail's `announced` map) and it is the right key for the same reason:
 * `seq` is monotonic per lane, so one ask cannot bounce the Dock twice however
 * often a sweep repaints, and a lane that answers and asks again has a new seq
 * and is a new ask. A lane whose marker carries no seq keys on its own name
 * alone, so it bounces once and then stays quiet rather than bouncing on
 * every tick.
 */
export function newAsks(
  seen: ReadonlySet<string>,
  keys: readonly string[],
): string[] {
  return keys.filter((key) => !seen.has(key));
}
