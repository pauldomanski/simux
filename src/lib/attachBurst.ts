


/** The longest a preload waits for a burst that began, in milliseconds. */
export const ATTACH_BURST_CAP_MS = 30_000;

let beganAt: number | null = null;
let over = false;
const waiting = new Set<() => void>();

/** A lane's attach began: the burst is on, and its cap starts at the first. */
export function noteAttachBegan(): void {
  if (beganAt === null) beganAt = Date.now();
}

/** The queue ran dry with no attach in flight. */
export function noteAttachBurstOver(): void {
  if (beganAt === null || over) return;
  over = true;
  for (const run of [...waiting]) run();
}

/** Is a burst running now: begun, not over, inside its cap? */
export function attachBurstRunning(now = Date.now()): boolean {
  return beganAt !== null && !over && now - beganAt < ATTACH_BURST_CAP_MS;
}

export function resetAttachBurstForTest(): void {
  beganAt = null;
  over = false;
  waiting.clear();
}

function idle(run: () => void, ms: number): () => void {
  const w = typeof window === 'undefined' ? null : window;
  if (!w) return () => undefined;
  if (typeof w.requestIdleCallback === 'function') {
    const id = w.requestIdleCallback(run, { timeout: ms });
    return () => w.cancelIdleCallback(id);
  }
  const id = w.setTimeout(run, ms);
  return () => w.clearTimeout(id);
}

/**
 * Run `run` once, at an idle moment `idleMs` after the call at the soonest: at once then when no burst is running, else
 * when the burst ends or its cap passes. Answers the cancel. An `idleMs` of 0 with no burst running runs `run` in the
 * call itself, so a lane attached after the burst is asked its exit proof at attach, as it was before the speed pass.
 */
export function afterAttachBurst(run: () => void, idleMs: number): () => void {
  if (idleMs <= 0 && !attachBurstRunning()) {
    run();
    return () => undefined;
  }
  let done = false;
  let cancelIdle: () => void = () => undefined;
  let cancelCap: () => void = () => undefined;
  const fire = (): void => {
    if (done) return;
    done = true;
    waiting.delete(settle);
    cancelCap();
    run();
  };
  const settle = (): void => {
    if (done) return;
    cancelIdle = idle(fire, 200);
  };
  cancelIdle = idle(() => {
    if (!attachBurstRunning()) {
      fire();
      return;
    }
    waiting.add(settle);
    const w = window;
    const left = Math.max(0, ATTACH_BURST_CAP_MS - (Date.now() - (beganAt ?? Date.now())));
    const id = w.setTimeout(fire, left);
    cancelCap = () => w.clearTimeout(id);
  }, idleMs);
  return () => {
    done = true;
    cancelIdle();
    cancelCap();
    waiting.delete(settle);
  };
}
