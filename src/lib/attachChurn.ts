


/** How many short attaches in a row before a pane stops trying. Three, because
 *  two is a coincidence a flaky tunnel can produce on its own and this must not
 *  fire on a lane that is merely being restarted underneath. */
export const CHURN_TRIES = 3;

/** What counts as "the child died almost immediately". The measured cycle ran
 *  at about five attaches every four seconds, so a second is generous by an
 *  order of magnitude, and a lane that stayed up four seconds and then died is
 *  a different fault that this must not swallow. */
export const CHURN_SHORT_MS = 4_000;

/** How long a short attach stays on the record. A pane that churned this
 *  morning and works this afternoon is not churning, and nothing here may make
 *  it look like it is. */
export const CHURN_WINDOW_MS = 60_000;

/** One attach that ended, and what the far side had said by then. */
interface Ended {
  /** When the child exited. The start is not kept: `lived` is the reading. */
  at: number;
  /** How long the child lived, in ms. */
  lived: number;
  /** The last thing the pane drew before the exit, trimmed, or null when the
   *  far side said nothing at all. */
  said: string | null;
}

interface Record {
  /** When the attach in flight began, or null between attaches. */
  started: number | null;
  /** Ended attaches, oldest first, pruned to {@link CHURN_WINDOW_MS}. */
  ended: Ended[];
}

const RECORDS = new Map<string, Record>();

function recordFor(paneId: string): Record {
  let rec = RECORDS.get(paneId);
  if (!rec) {
    rec = { started: null, ended: [] };
    RECORDS.set(paneId, rec);
  }
  return rec;
}

/** This pane is attaching now. Called at the spawn, before any await, so the
 *  clock covers the whole attach rather than the part after the preflight. */
export function noteAttachStarted(paneId: string, at: number): void {
  recordFor(paneId).started = at;
}

/**
 * The child on this pane exited.
 *
 * `said` is the far side's own words, which the caller reads off the terminal
 * buffer. It is kept only for a SHORT attach: a lane that ran for an hour and
 * then exited has a last line too, and it is scrollback rather than a reason.
 *
 * An exit with no matching start is dropped rather than guessed at. It happens
 * on a pane this module was mounted beside rather than through, and a made up
 * lifetime is exactly the kind of number that later reads as a measurement.
 */
export function noteAttachEnded(paneId: string, at: number, said: string | null): void {
  const rec = recordFor(paneId);
  if (rec.started === null) return;
  const lived = at - rec.started;
  rec.started = null;
  if (lived >= CHURN_SHORT_MS) {
    /* A LONG ATTACH CLEARS THE RECORD, and it has to. Two short attaches, one
     * good hour, then a third short one is not three in a row, and a counter
     * that only ever pruned by clock would call it one. */
    rec.ended = [];
    return;
  }
  rec.ended.push({ at, lived, said: said?.trim() ? said.trim() : null });
  if (rec.ended.length > CHURN_TRIES) rec.ended.splice(0, rec.ended.length - CHURN_TRIES);
}

/** Why this pane is not being attached again, or null when it may be. */
export interface ChurnRefusal {
  /** How many short attaches stand behind the stop. */
  tries: number;
  /** How long the last child lived, in ms, for the sentence. */
  lived: number;
  

  said: string | null;
}

/**
 * Should this pane stop attaching?
 *
 * The reading is the LAST {@link CHURN_TRIES} ended attaches: every one short,
 * and all of them inside {@link CHURN_WINDOW_MS} of now. Anything else is null,
 * which means attach.
 */
export function churnRefusal(paneId: string, now: number): ChurnRefusal | null {
  const rec = RECORDS.get(paneId);
  if (!rec) return null;
  const recent = rec.ended.filter((e) => now - e.at <= CHURN_WINDOW_MS);
  if (recent.length < CHURN_TRIES) return null;
  const last = recent[recent.length - 1];
  /* The words are taken from the most recent attach that HAD any. A refusal
   * line is printed by the far side's launcher on every cycle, but a transport
   * that dropped mid-line can leave the newest record blank, and showing
   * nothing when a reason was captured one second earlier is the failure this
   * module exists to end. */
  const said = [...recent].reverse().find((e) => e.said !== null)?.said ?? null;
  return { tries: recent.length, lived: last.lived, said };
}



export function forgetChurn(paneId: string): void {
  RECORDS.delete(paneId);
}

/** The sentence a stopped pane wears, in two parts for a {@link BootResult}.
 *  Said here so the pane, the boot journal and the tests cannot drift on a
 *  word. */
export function churnSentence(lane: string, refusal: ChurnRefusal): { headline: string; detail: string } {
  const secs = Math.max(1, Math.round(refusal.lived / 1000));
  return {
    headline: `${lane} keeps closing as soon as it opens · nothing is being retried`,
    detail: refusal.said === null
      ? `The last ${refusal.tries} attaches each ended within ${secs}s and the far side printed nothing. `
        + 'Run the lane\'s own launch line on its host to see why.'
      : `The last ${refusal.tries} attaches each ended within ${secs}s. The far side said: ${refusal.said}`,
  };
}
