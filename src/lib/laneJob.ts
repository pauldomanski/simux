/* The agent's current or last job, read from its own chat: when it began and when it ended. */

/** One job: when it began and when it ended (ms since the epoch), the end null while it runs. */
export interface LaneJob {
  start: number;
  end: number | null;
}


/** THE JOB IN THE CHAT'S MODEL: the open turn while one is open, else the newest turn that began and ended; null with
 *  neither. A turn with no stamp is no job. */
export function laneJobOf(
  model: { open: boolean; since: number | null; turns: ReadonlyArray<{ startedAt: number | null; endedAt: number | null }> } | null,
): LaneJob | null {
  if (model === null) return null;
  if (model.open) return model.since !== null ? { start: model.since, end: null } : null;
  for (let i = model.turns.length - 1; i >= 0; i -= 1) {
    const { startedAt, endedAt } = model.turns[i];
    if (startedAt !== null && endedAt !== null && endedAt >= startedAt) return { start: startedAt, end: endedAt };
  }
  return null;
}
