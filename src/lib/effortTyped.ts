


import { reportFailure } from './alert';
import { boxEmpty, laneIdle, type DeliveryRead } from './confirmedDraft';
import { deliverSequence } from './composer';
import { requestPickRead } from './modelPick';



export const EFFORT_ANSWER_MS = 5_000;

/** How long the pre-type read may take to come back from the pane. A pane that
 *  never reads is not a pane this app may type into. */
export const EFFORT_READY_MS = 1_500;



export const EFFORT_HOLD_MS = 30 * 60_000;

/** The key that answers "Yes, switch to <level>". Measured: the digit picks the
 *  row outright, so the caret's position does not matter. */
export const EFFORT_CHOOSER_YES = '1';

/** The CLI's own reading beside the box: glyph, level, an optional ultracode
 *  mark, and its `/effort` hint. The glyph (`○ ◐ ● ◉ ◈`) is decoration and is
 *  not matched on. */
const INDICATOR = /^\s*\S\s+(low|medium|high|xhigh|max)((?:\s+·\s+ultracode)?)\s+·\s+\/effort\s*$/;

const CHOOSER_HEAD = /^\s*Change effort level\?\s*$/;
const CHOOSER_YES = /^\s*(❯\s+)?1\.\s+Yes, switch to (\S+)\s*$/;
const CHOOSER_NO = /^\s*(❯\s+)?2\.\s+No, go back\s*$/;

export interface EffortReading {
  level: string;
  ultracode: boolean;
}

/** The CLI's own effort reading beside the box, the lowest one on screen, or
 *  null when this frame carries none. */
export function readEffortIndicator(lines: readonly string[]): EffortReading | null {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = INDICATOR.exec(lines[i]);
    if (m) return { level: m[1], ultracode: m[2] !== '' };
  }
  return null;
}

/** The "Change effort level?" question, and the word its Yes row names. */
export function readEffortChooser(lines: readonly string[]): { word: string } | null {
  if (!lines.some((l) => CHOOSER_HEAD.test(l))) return null;
  if (!lines.some((l) => CHOOSER_NO.test(l))) return null;
  for (const line of lines) {
    const m = CHOOSER_YES.exec(line);
    if (m) return { word: m[2].toLowerCase() };
  }
  return null;
}

/** What the lane should read once the lines land. `ultracode` null means this
 *  pick says nothing about the mode. */
interface Wanted {
  level: string;
  ultracode: boolean | null;
}

/** The lines one pick types, in order, and what they leave the lane on.
 *
 *  THE LEVEL GOES LAST, because only a level change can raise the CLI's
 *  question, and a line typed after an open question would land inside it. */
export function effortCommandLines(
  word: string,
  ultracodeOn: boolean,
): { lines: string[]; wanted: Wanted } {
  const w = word.trim().toLowerCase();
  if (w === 'ultracode') {
    return { lines: ['/effort ultracode', '/effort xhigh'], wanted: { level: 'xhigh', ultracode: true } };
  }
  if (ultracodeOn) {
    return { lines: ['/effort ultracode off', `/effort ${w}`], wanted: { level: w, ultracode: false } };
  }
  return { lines: [`/effort ${w}`], wanted: { level: w, ultracode: null } };
}

/** How a pick ended. `pressed` is the only one the lane's record may follow. */
export type EffortEnd = 'pressed' | 'refused' | 'unchanged' | 'torn';

/** The band's plain line while a pick is held. */
export const effortHeldLine = (word: string): string =>
  `Effort goes to ${levelName(word)} when this lane pauses.`;

interface Plan {
  word: string;
  wanted: Wanted;
  stage: 'checking' | 'held' | 'sent';
  answered: boolean;
  ready: ((verdict: 'go' | 'busy' | 'draft') => void) | null;
  /** Starts the typing; set once the plan is checking, run by the first go. */
  proceed: (() => void) | null;
  onHold: ((held: boolean) => void) | null;
  /** The effort level before the pick, for the 30 minute sentence. */
  from: string | null;
  /** The last pre-type read that was not a go, kept so the deadline can say
   *  why nothing was typed. */
  lastRead: 'busy' | 'draft' | null;
  end: (end: EffortEnd) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

const plans = new Map<string, Plan>();

const LEVEL_NAME: Record<string, string> = {
  low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra High', max: 'Max', ultracode: 'Ultracode',
};
const levelName = (w: string): string => LEVEL_NAME[w] ?? w;

function finish(ptyId: string, plan: Plan, end: EffortEnd, line: string | null): void {
  if (plans.get(ptyId) !== plan) return;
  plans.delete(ptyId);
  if (plan.timer !== null) clearTimeout(plan.timer);
  plan.ready?.('busy');
  plan.ready = null;
  plan.proceed = null;
  if (plan.stage === 'held') plan.onHold?.(false);
  if (line !== null) reportFailure(line);
  plan.end(end);
}

/** The headline when nothing moved, one sentence, the same every time. */
export const effortUnchanged = (word: string): string =>
  `The effort level did not change to ${levelName(word)}.`;

export interface EffortCommandDeps {
  write(data: string): Promise<void>;
  lane?: string;
  ultracodeOn?: boolean;
  /** Called with true when the pick is held for a busy lane or a draft, and
   *  with false when it stops being held (typed, cancelled or ended). */
  onHold?: (held: boolean) => void;
  /** The level the lane reads now, for the 30 minute sentence. */
  fromLevel?: string | null;
  sequence?: typeof deliverSequence;
}

/**
 * Change this lane's effort level with the CLI's own command. Resolves once,
 * with how it ended; every ending other than `pressed` has already said ONE
 * plain sentence, and `torn` (a newer pick or a closed pane) says none.
 */
export function runEffortCommand(
  ptyId: string,
  word: string,
  deps: EffortCommandDeps,
): Promise<EffortEnd> {
  if (!ptyId || !word) return Promise.resolve('torn');
  const { lines, wanted } = effortCommandLines(word, deps.ultracodeOn === true);
  const older = plans.get(ptyId);
  if (older) finish(ptyId, older, 'torn', null);
  return new Promise<EffortEnd>((resolve) => {
    const plan: Plan = {
      word: word.trim().toLowerCase(), wanted, stage: 'checking', answered: false,
      ready: null, proceed: null, onHold: deps.onHold ?? null, from: deps.fromLevel ?? null,
      lastRead: null, end: resolve, timer: null,
    };
    plans.set(ptyId, plan);
    /* THE PRE-TYPE READ. The pane reads its own viewport and answers whether
     * the lane is at rest with an empty box; nothing is typed before a read
     * says so. The first read that does is the go. A read that does not is
     * kept and the reads go on until the deadline, because the typed door
     * clears its own line with keys just before it arms, and the frame that
     * shows the cleared box can come a paint or two after the arm. */
    const verdict = new Promise<'go' | 'busy' | 'draft' | 'unread'>((ok) => {
      plan.ready = ok;
      plan.timer = setTimeout(() => ok(plan.lastRead ?? 'unread'), EFFORT_READY_MS);
    });
    requestPickRead(ptyId);
    const send = (): void => {
      if (plans.get(ptyId) !== plan) return;
      if (plan.timer !== null) clearTimeout(plan.timer);
      plan.timer = null;
      plan.ready = null;
      plan.proceed = null;
      if (plan.stage === 'held') plan.onHold?.(false);
      plan.stage = 'sent';
      const pieces = lines.flatMap((l) => [l, '\r']);
      void (deps.sequence ?? deliverSequence)(deps.write, pieces, undefined, { lane: deps.lane }).then((failed) => {
        if (plans.get(ptyId) !== plan) return;
        if (failed) {
          finish(ptyId, plan, 'unchanged', `${effortUnchanged(plan.word)} The command did not reach the lane.`);
          return;
        }
        /* THE FIVE SECONDS START WHEN THE BYTES HAVE LEFT, not when they were
         * queued: the lane's own delivery queue may hold them behind a send. */
        plan.timer = setTimeout(() => {
          finish(ptyId, plan, 'unchanged', `${effortUnchanged(plan.word)} The lane did not confirm it within 5 seconds.`);
        }, EFFORT_ANSWER_MS);
      });
    };
    void verdict.then((v) => {
      if (plans.get(ptyId) !== plan) return;
      if (v === 'go') { send(); return; }
      if (v === 'unread') {
        /* A pane that never reads is not a pane this app may type into, and
         * there is nothing to wait on either. */
        finish(ptyId, plan, 'refused', `${effortUnchanged(plan.word)} The lane's screen could not be read; pick again.`);
        return;
      }
      /* BUSY OR DRAFT IS A WAIT, NOT A REFUSAL (brief v2). The same safety
       * reads decide the go; only the ending changed. */
      plan.stage = 'held';
      plan.proceed = send;
      plan.onHold?.(true);
      plan.timer = setTimeout(() => {
        const from = plan.from ? levelName(plan.from) : 'its old level';
        finish(ptyId, plan, 'unchanged', `Effort stayed at ${from}; the lane did not pause in 30 minutes. Pick again any time.`);
      }, EFFORT_HOLD_MS);
    });
  });
}

/**
 * One scan tick for this pane's effort pick. Returns at most one key: the
 * digit that answers the CLI's question, when it asks about this pick's word.
 */
export function runEffortTick(ptyId: string, lines: readonly string[]): string | null {
  const plan = ptyId ? plans.get(ptyId) : undefined;
  if (!plan) return null;
  if (plan.stage === 'checking' || plan.stage === 'held') {
    const read = { pane: '', at: 0, screen: [...lines] } as unknown as DeliveryRead;
    const now = !laneIdle(read) ? 'busy' : boxEmpty(read) ? 'go' : 'draft';
    if (now === 'go') {
      if (plan.stage === 'held') plan.proceed?.();
      else plan.ready?.('go');
    } else plan.lastRead = now;
    return null;
  }
  const chooser = readEffortChooser(lines);
  if (chooser) {
    if (plan.answered) return null;
    if (chooser.word !== plan.wanted.level) {
      finish(ptyId, plan, 'refused', `${effortUnchanged(plan.word)} The lane asked about ${levelName(chooser.word)} instead; its question is yours to answer.`);
      return null;
    }
    plan.answered = true;
    return EFFORT_CHOOSER_YES;
  }
  const reading = readEffortIndicator(lines);
  if (reading && reading.level === plan.wanted.level
    && (plan.wanted.ultracode === null || plan.wanted.ultracode === reading.ultracode)) {
    finish(ptyId, plan, 'pressed', null);
  }
  return null;
}

/** The band's statusline showed the level this pick asked for. */
export function confirmEffortCommand(ptyId: string): void {
  const plan = ptyId ? plans.get(ptyId) : undefined;
  if (plan && plan.stage === 'sent') finish(ptyId, plan, 'pressed', null);
}

/** Is a pick in flight on this pane, and for which word? */
export function effortCommandPending(ptyId: string): string | null {
  return plans.get(ptyId)?.word ?? null;
}

/** Cancel a held (or checking) pick: nothing is typed and no sentence is said. */
export function cancelEffortCommand(ptyId: string): void {
  const plan = plans.get(ptyId);
  if (plan && plan.stage !== 'sent') finish(ptyId, plan, 'torn', null);
}

/** The pane ended: its pick ends silently. */
export function clearEffortCommand(ptyId: string): void {
  const plan = plans.get(ptyId);
  if (plan) finish(ptyId, plan, 'torn', null);
}

/** Test seam. */
export function resetEffortCommandsForTest(): void {
  for (const [id, plan] of [...plans]) finish(id, plan, 'torn', null);
  plans.clear();
}
