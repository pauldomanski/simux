/* CODE MODE BURSTS (Claude Code 2.1.327, measured 18 Nov 2026).
 *
 * The REPL tool runs code that calls the other tools. Its row is answered at once with "(dispatched #N)" (the result's
 * evalId is N), the code runs, and when it settles the CLI queues an event for it (an enqueue row, then a poll_events
 * attachment) whose tag carries eval="N" status="settled". Right after that attachment the CLI writes the calls the code
 * made, in one burst of virtual rows, the first one parented to that attachment.
 *
 * So a burst names its own REPL call: by its first row's parent (the poll_events row), else by the newest settled event
 * read since the last burst. First in, first out was wrong (the checker's probes F, G and H): a REPL call whose code made
 * no call writes no burst at all, and two bursts can land back to back with only queue and attachment rows between.
 * When no link names a call, nothing is taken away: work drawn twice is better than work he cannot see.
 *
 * Both readers use this: the chat (laneChat, where each call is held with its turn) and the session follower
 * (SessionTranscript). NO DASHES IN ANYTHING THIS FILE WRITES (canon 17a).
 */

/** One REPL call, from its row until its burst lands or its code settles with none. */
export interface ReplCall<T> {
  id: string;
  /** Its code run's number, from its result; null until the result is read. */
  run: number | null;
  /** Where its step is drawn (the chat's turn). */
  where: T;
  /** Its burst has landed, so its step has given way to the inner steps. */
  landed: boolean;
  /** Its code settled and the model went on with no burst: it keeps its own step and no later burst is guessed onto it. */
  quiet: boolean;
}

export interface ReplTrack<T> {
  calls: ReplCall<T>[];
  /** The poll_events rows read, by uuid, with the runs each delivered (a burst's first row is parented to one). */
  polls: Map<string, number[]>;
  /** The runs of the newest settled event read since the last burst began. */
  last: number[];
  /** The runs settled since the model last spoke. */
  settled: Set<number>;
  /** The burst being read now, with the call it belongs to (null when no link named one), or null between bursts. */
  burst: { call: ReplCall<T> | null; where: T } | null;
}

/** How many calls and poll rows are kept: far more than one run makes, so a long session stays small. */
const KEPT = 64;

export function freshReplTrack<T>(): ReplTrack<T> {
  return { calls: [], polls: new Map(), last: [], settled: new Set(), burst: null };
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

/** The run a settled code run event names, read from its own opening tag only (its body may quote other events). */
function settledRun(text: string): number[] {
  const tag = /^\s*<event\b[^>]*>/.exec(text)?.[0];
  if (tag === undefined || !/\bkind="repl-eval"/.test(tag) || !/\bstatus="settled"/.test(tag)) return [];
  const run = /\beval="(\d+)"/.exec(tag);
  return run === null ? [] : [Number(run[1])];
}

/** The runs a row reports settled: a queued event (enqueue) or the poll_events row that delivers events. A late
 *  output event, a remove row and every other row report none. */
export function settledRunsOf(row: Record<string, unknown>): number[] {
  if (row.type === 'queue-operation') {
    return row.operation === 'enqueue' && typeof row.content === 'string' ? settledRun(row.content) : [];
  }
  if (row.type !== 'attachment') return [];
  const attachment = object(row.attachment);
  if (attachment?.type !== 'poll_events' || !Array.isArray(attachment.envelopes)) return [];
  return attachment.envelopes.flatMap((envelope) => (typeof envelope === 'string' ? settledRun(envelope) : []));
}

/** The run number a REPL call's result gives: its words "(dispatched #N)" first, else the result's evalId. */
export function dispatchedRun(content: unknown, row: Record<string, unknown>): number | null {
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((value) => {
        const block = object(value);
        return block?.type === 'text' && typeof block.text === 'string' ? block.text : '';
      }).join('')
      : '';
  const said = /^\s*\(dispatched #(\d+)\)/.exec(text);
  if (said !== null) return Number(said[1]);
  const id = object(row.toolUseResult)?.evalId;
  return typeof id === 'number' && Number.isInteger(id) && id >= 0 ? id : null;
}

/** The newest call with this run number (a number read again belongs to the newest call that took it). */
function callFor<T>(track: ReplTrack<T>, run: number): ReplCall<T> | undefined {
  for (let i = track.calls.length - 1; i >= 0; i -= 1) if (track.calls[i].run === run) return track.calls[i];
  return undefined;
}

export function noteReplCall<T>(track: ReplTrack<T>, id: string, where: T): void {
  track.calls.push({ id, run: null, where, landed: false, quiet: false });
  if (track.calls.length > KEPT) track.calls.splice(0, track.calls.length - KEPT);
}

/** A tool result: when it answers a REPL call, that call learns its run number. */
export function noteReplResult<T>(track: ReplTrack<T>, toolUseId: string, content: unknown, row: Record<string, unknown>): void {
  for (let i = track.calls.length - 1; i >= 0; i -= 1) {
    const call = track.calls[i];
    if (call.id !== toolUseId) continue;
    if (call.run === null) call.run = dispatchedRun(content, row);
    return;
  }
}

/** A row that reports a REPL call's code settled ends any burst being read and names the run the next burst belongs
 *  to. True when the row was such a report. A run no REPL call here took (a helper's own result, measured as eval 2 on
 *  18 Nov) changes nothing. */
export function noteReplEvent<T>(track: ReplTrack<T>, row: Record<string, unknown>): boolean {
  const runs = settledRunsOf(row).filter((run) => callFor(track, run) !== undefined);
  if (runs.length === 0) return false;
  track.burst = null;
  track.last = runs;
  for (const run of runs) track.settled.add(run);
  if (row.type === 'attachment' && typeof row.uuid === 'string') {
    track.polls.set(row.uuid, runs);
    if (track.polls.size > KEPT) track.polls.delete(track.polls.keys().next().value as string);
  }
  return true;
}

/** Any row that is neither a call made from code nor its answer ends the burst being read. */
export function endReplBurst<T>(track: ReplTrack<T>): void {
  track.burst = null;
}

/** THE MODEL SPOKE: every run that settled since it last spoke and wrote no burst made no call (or left one running at
 *  script end). Its REPL call keeps its own step, and no later burst is guessed onto it. */
export function noteModelSpoke<T>(track: ReplTrack<T>): void {
  track.burst = null;
  for (const run of track.settled) {
    const call = callFor(track, run);
    if (call !== undefined && !call.landed) call.quiet = true;
  }
  track.settled.clear();
  track.last = [];
}

/**
 * THE FIRST ROW OF A BURST: the REPL call it belongs to, or null when no link names one (then nothing is taken away).
 * The strongest link is the row's own parent, the poll_events row that delivered its run's event; else the newest
 * settled event read since the last burst. An event read again for a run whose burst already landed can only belong
 * to the one call still waiting in that run's turn, so it is taken only when there is exactly one.
 */
export function beginReplBurst<T>(track: ReplTrack<T>, row: Record<string, unknown>, here: T): ReplCall<T> | null {
  const parent = typeof row.parentUuid === 'string' ? track.polls.get(row.parentUuid) : undefined;
  const runs = parent ?? track.last;
  track.last = [];
  const named = runs.map((run) => callFor(track, run)).filter((call): call is ReplCall<T> => call !== undefined);
  const open = named.filter((call) => !call.landed);
  let own: ReplCall<T> | null = null;
  if (open.length === 1) {
    own = open[0];
  } else if (open.length === 0 && named.length > 0) {
    const where = named[named.length - 1].where;
    const waiting = track.calls.filter((call) => call.where === where && !call.landed && !call.quiet);
    if (waiting.length === 1) own = waiting[0];
  }
  if (own !== null) {
    own.landed = true;
    if (own.run !== null) track.settled.delete(own.run);
  }
  track.burst = { call: own, where: own?.where ?? here };
  return own;
}
