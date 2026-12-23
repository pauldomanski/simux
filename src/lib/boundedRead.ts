import type { DocLoad } from './doc';

/** How long one read of a note, a delivery or a picture may stay unsettled before it counts as failed. */
export const READ_LIMIT_MS = 20_000;

const TIMED_OUT: DocLoad = { kind: 'failed', detail: 'The read took too long.' };

/**
 * A read with a time limit. A read that never settles turns into the failed state when the limit
 * passes, and one that failed (or timed out) is asked once more on its own before the failure is
 * kept. A late answer from an attempt that was given up on is dropped, because the promise race
 * has already settled.
 */
export async function readBounded(
  read: () => Promise<DocLoad>,
  limitMs: number = READ_LIMIT_MS,
  retries = 1,
): Promise<DocLoad> {
  let last: DocLoad = TIMED_OUT;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<DocLoad>((resolve) => {
      timer = setTimeout(() => resolve(TIMED_OUT), limitMs);
    });
    try {
      last = await Promise.race([
        read().catch((): DocLoad => ({ kind: 'failed', detail: 'The read failed.' })),
        limit,
      ]);
    } finally {
      clearTimeout(timer);
    }
    if (last.kind !== 'failed') return last;
  }
  return last;
}
