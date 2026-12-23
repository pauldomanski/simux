/** The CLI effort ladder still uses the scan seam. Model changes never do.
 * Task 259: the status bar calls the estate command in laneModelCommand.
 */

import { LADDER_KEYS, LADDER_MAX_STEPS, ladderKey, readEffortLadder } from './effortPick';
import { witnessEffortLadder } from './effortSupport';
import { clearLoginLink, runLoginLink } from './loginLink';

/** How long the picker may take to appear and be driven. The terminal input
 *  queue may hold a chord for 12 seconds, then the picker gets 6 seconds to
 *  paint. Past this bound, not one key goes out. */
export const MODEL_PICK_WINDOW_MS = 18_000;



export const PICK_KEYS = {
  down: '\u001b[B',
  up: '\u001b[A',
  session: 's',
  cancel: '\u001b',
} as const;

/** Claude's own key hint for returning a history view to the live bottom. */
export const MODEL_PICK_BOTTOM_KEY = '\u001b[1;5F';



export const MODEL_PICKER_CHORD = '\u001bp';



export const PICKER_EFFORT_KEYS = LADDER_KEYS;

/** One row of the picker, as measured: an optional `❯` caret, a number, a
 *  name run, then everything the row carries after it. */
const PICKER_ROW = /^([❯↑↓]\s+)?(\d+)\.\s+(\S+)(.*)$/;

/** A windowed picker states how many model rows remain below its preview. */
const PICKER_MORE = /…\s*\+(\d+)\s+models?/i;

/** Every measured Claude picker from 2.1.239 through 2.1.257 has five base rows. */
const PICKER_BASE_ROWS = 5;

/** Claude's visible history notice names the key that returns to live output. */
const SCROLLED_UP = /\b\d+\s+new messages?\s+\(ctrl\+End\)/;

/** Active Claude turns paint a spinner row with an elapsed token count. */
const WORKING_ROW = /^\s*\S\s+.+…\s+\(\d+(?:h|m|s)(?:\s+\d+(?:m|s))*\s*·\s*↓\s*[\d.]+[kKmM]?\s+tokens\b/;

/** Claude's composer has a rule, a prompt, then another rule below a pasted picker. */
const COMPOSER_RULE = /^\s*[─━]{8}/;
const COMPOSER_PROMPT = /^\s*❯(?:\s|\u00a0)/;

/** The mark the picker puts on the row naming the model the session is
 *  ACTUALLY on, measured on both captures in tests/fixtures. */
const CURRENT_TICK = '✔';

/** The smallest run of blanks that separates a row's NAME FIELD from its
 *  description column, measured on both captures: the name field is single
 *  spaced inside itself (`Opus (1M context)`, `Opus ✔`) and the description
 *  starts after a run of blanks. */
const NAME_FIELD_GAP = / {2,}/;



const PICKER_HEAD = /^\s*Select model\s*$/;
const PICKER_BLURB = /Switch between Claude models\./;

export interface PickerRead {
  /** Row names in screen order, first token only (`Fable`, `Opus`,
   *  `Default`), which is the token the match rule reads. */
  rows: string[];
  /** The vendor row number paired with each visible name. */
  numbers: number[];
  /** The measured list length, including rows outside the visible window. */
  total: number;
  /** Index into {@link rows} of the row the caret stands on. */
  selected: number;
  /**
   * Index into {@link rows} of the row wearing the current-model tick, or
   * null when no row wears one.
   *
   * WHY IT IS READ, and it is not decoration. MEASURED on 2.1.241 (this box,
   * 2026-08-23, both captures in tests/fixtures): the picker's row count
   * MOVES. When the session's model is not spelled by one of the five listed
   * rows, the CLI appends a sixth row for it and puts the caret and the tick
   * there, so the list reads
   * `Default, Opus, Fable, Sonnet, Haiku, Opus ✔` and TWO rows answer to
   * `opus`. When the session's model IS one of the five, there are five rows
   * and the tick sits on one of them.
   *
   * The duplicate is reachable, and adopting a picker already on screen
   * (PICKCHORD item 2) is what makes it reachable: the caret can be anywhere
   * the operator left it. Without this field the first match wins and a pick
   * of the model the lane is ALREADY on lands on
   * `2. Opus (1M context)`, a different model. With it, a match on the
   * ticked row wins, which is the only reading of "pick the model I am on"
   * that is not a switch.
   */
  current: number | null;
}

/**
 * Read the Select model picker off a viewport, or null when this screen is
 * not that picker. Pure; the fixture is the live capture
 * (tests/fixtures/model-picker-2.1.239.txt), never retyped.
 */
export function readModelPicker(lines: readonly string[]): PickerRead | null {
  if (!lines.some((l) => PICKER_HEAD.test(l) || PICKER_BLURB.test(l))) return null;
  const rows: string[] = [];
  const numbers: number[] = [];
  let selected = -1;
  let current: number | null = null;
  let more = 0;
  for (const line of lines) {
    const hidden = PICKER_MORE.exec(line);
    if (hidden) more = Math.max(more, Number.parseInt(hidden[1], 10));
    const m = PICKER_ROW.exec(line.trim());
    if (!m) continue;
    if (m[1]?.trim() === '❯') selected = rows.length;
    /* THE TICK IS READ OFF THE NAME FIELD ALONE, never off the whole row:
     * the description column is free vendor prose and a tick appearing
     * there would name a row this app was not told to name. */
    if (m[4].split(NAME_FIELD_GAP)[0].includes(CURRENT_TICK)) current = rows.length;
    rows.push(m[3]);
    numbers.push(Number.parseInt(m[2], 10));
  }
  if (rows.length === 0 || selected < 0) return null;
  const highest = Math.max(...numbers);
  return {
    rows, numbers, selected, current,
    total: Math.max(PICKER_BASE_ROWS, highest + more),
  };
}



export function pickerClipped(lines: readonly string[]): boolean {
  if (readModelPicker(lines) !== null) return false;
  if (!lines.some((l) => PICKER_HEAD.test(l) || PICKER_BLURB.test(l))) return false;
  return lines.some((l) => PICKER_ROW.test(l.trim()));
}

/** Is a Select model dialog standing on this screen, readable or not? Half of
 *  the gate on every {@link PICK_KEYS.cancel}: this app sends Escape at a
 *  picker it can see and never at a bare composer, where Escape is the CLI's
 *  own interrupt. The other half is the plan's stage, which is what makes the
 *  dialog THIS APP'S: see `pickerIsOurs`. */
export function pickerStanding(lines: readonly string[]): boolean {
  return readModelPicker(lines) !== null || pickerClipped(lines);
}

/** Read only a live picker. A picker-shaped transcript above a proven
 *  composer is conversation text and must never be answered. */
function readVisibleModelPicker(lines: readonly string[]): PickerRead | null {
  const picker = readModelPicker(lines);
  if (!picker) return null;
  const head = lines.findIndex((line) => PICKER_HEAD.test(line) || PICKER_BLURB.test(line));
  if (head < 0) return null;
  const below = lines.slice(head + 1);
  const firstRule = below.findIndex((line) => COMPOSER_RULE.test(line));
  if (firstRule < 0) return picker;
  const afterRule = below.slice(firstRule + 1);
  const prompt = afterRule.findIndex((line) => COMPOSER_PROMPT.test(line));
  if (prompt < 0) return picker;
  return afterRule.slice(prompt + 1).some((line) => COMPOSER_RULE.test(line)) ? null : picker;
}

/** Does this row name the picked word? FIRST TOKEN ONLY, deliberately: the
 *  `Default (recommended)` row describes "the default model (currently Opus
 *  5)", so a substring match on `opus` would stop there and press `s` on a
 *  claim the operator did not pick. */
export function rowNamesWord(rowName: string, word: string): boolean {
  return rowName.toLowerCase() === word.trim().toLowerCase();
}

/**
 * The one row this plan may press `s` on, or -1 when the picker lists none.
 *
 * THE TICK BREAKS A TIE, and the 2.1.241 six row shape is why there is one
 * (see {@link PickerRead.current}). A picker whose appended current-model row
 * repeats a listed name answers `opus` twice: once at `2. Opus (1M context)`
 * and once at the ticked row for the model the session is actually on. The
 * first match is a DIFFERENT model, so a pick of the model the lane already
 * runs would quietly switch it. When one of the matches wears the tick, that
 * match wins; otherwise the first match does, exactly as before.
 */
export function pickTarget(picker: PickerRead, word: string): number {
  const matches: number[] = [];
  picker.rows.forEach((name, i) => { if (rowNamesWord(name, word)) matches.push(i); });
  if (matches.length === 0) return -1;
  if (picker.current !== null && matches.includes(picker.current)) return picker.current;
  return matches[0];
}

interface PickPlan {
  /** The effort rung to leave the ladder on. */
  effort: string;
  /** Opening is checked against the current grid before the chord can leave. */
  stage: 'opening' | 'bottoming' | 'picking';
  armedAt: number;
  /** Bound the effort ladder and spend a key only on an observed move. */
  ladderLeft: number;
  ladderAt: string | null;
  /** Set once `s` has gone out: the plan is spent whatever happens next. */
  confirmed: boolean;
  /** Set once a give-up has been reported, so the fault channel hears about
   *  one plan exactly once. */
  reported: boolean;
  /** When a CLIPPED picker was first read on this pane, or null while none
   *  has been. The grace is {@link PICKER_CLIP_MS}: the clipped shape is
   *  indistinguishable, on one frame, from a picker caught mid paint, and the
   *  paint was measured under 150 ms. */
  clippedAt: number | null;
}

const plans = new Map<string, PickPlan>();




/* THE INTENT FENCE. The dock arms a plan in the
 * continuation of an ASYNCHRONOUS delivery, so a pane torn down between the
 * click and the command's resolution used to get its plan back: teardown
 * deleted the map entry, then the late `armModelPick` recreated it, and with
 * no scanner left to process expiration the revenant sat armed until a later
 * scan of the same pty id - which a remount inside the window would answer
 * with `s`. Anchor 3 says the pane's teardown ends the plan; this counter
 * makes that END provable. Every clear and every accepted arm bumps the pty's
 * generation. The dock takes the fence before delivery; a late continuation
 * cannot revive a dead pane or replace a newer choice. */
const generations = new Map<string, number>();

/**
 * A pane scanner waiting on a static dialog needs one read when a plan arms.
 *
 * The picker can finish painting before the queued chord's write promise
 * resolves. The render-driven scanner then sees it while no plan exists, and
 * the later arm would otherwise wait for a render the finished dialog never
 * produces. This signal asks the owning pane to read its current viewport; it
 * carries no lines and presses no key itself.
 */
type ModelPickArmListener = (ptyId: string) => void;
const armListeners = new Set<ModelPickArmListener>();

export function onModelPickArmed(listener: ModelPickArmListener): () => void {
  armListeners.add(listener);
  return () => armListeners.delete(listener);
}

/** Ask the owning pane for one read of its viewport now. lib/effortTyped
 *  uses it for the read it takes before it types anything. */
export function requestPickRead(ptyId: string): void {
  if (!ptyId) return;
  for (const listener of armListeners) listener(ptyId);
}

/** The fence for a pick that is about to start its delivery. A teardown or a
 *  newer arm moves the generation, so a late continuation cannot replace the
 *  operator's newer choice. */
export function modelPickFence(ptyId: string): number {
  return generations.get(ptyId) ?? 0;
}

/** Arm an effort pick only. A named model is refused before any plan or key.
 * The model argument remains a guard for callers built against the old API.
 * A stale fence cannot recreate a plan after the pane ends. */
export function armModelPick(
  ptyId: string,
  word: string | null,
  now = Date.now(),
  fence?: number,
  effort: string | null = null,
  chordSent = false,
): void {
  if (!ptyId) return;
  /* A PLAN THAT ASKS FOR NOTHING IS NOT A PLAN. Both halves null would arm a
   * pick whose only act is an `s` on whatever the operator's own dialog was
   * already showing, which is the one press this module must never make. */
  if (word !== null || effort === null) return;
  if (fence !== undefined && fence !== modelPickFence(ptyId)) return;
  /* A NEWER PICK ENDS THE OLD ONE'S WAITS, silently: the newest pick is the
   * one the operator meant, and the act that was waiting behind the old one
   * has no picker of its own to wait for any more. */
  closing.delete(ptyId);
  settleWaits(ptyId, 'torn');
  generations.set(ptyId, modelPickFence(ptyId) + 1);
  plans.set(ptyId, {
    effort, stage: chordSent ? 'picking' : 'opening', armedAt: now,
    ladderLeft: LADDER_MAX_STEPS + 1, ladderAt: null,
    confirmed: false, reported: false, clippedAt: null,
  });
  for (const listener of armListeners) listener(ptyId);
}

/** The pane died or rebound: whatever was planned for it is over, and the
 *  generation moves so a pending arm cannot bring it back. */
export function clearModelPick(ptyId: string): void {
  plans.delete(ptyId);
  closing.delete(ptyId);
  settleWaits(ptyId, 'torn');
  if (ptyId) generations.set(ptyId, (generations.get(ptyId) ?? 0) + 1);
  /* The sign in link's plan rides this seam (see `runModelPick`), so the
   * pane's one teardown ends it here as well. */
  clearLoginLink(ptyId);
}

/**
 * HOW A SECOND ACT WAITS FOR THIS ONE, and why anything waits at all.
 *
 * A typed `/model fable --effort ultracode` is TWO acts on one lane: this
 * picker, and the CLI's own `/effort` command typed into the composer the
 * picker is standing on top of. Round 2's blocker was the app firing the
 * second act into the first one's dialog, and the cost of that mistake is not
 * a missed pick: the CR at the end of a typed line is the picker's ENTER, and
 * the picker's Enter SAVES the model as the home's default (this module's
 * header, measured 2.1.239). So the second act may not start on a clock or on
 * a promise that only means "the key was sent". It starts when a scan of the
 * lane's own screen PROVES the picker is gone.
 *
 * The proof rides the same seam every other rule here rides: the pane's scan
 * tick. `s` leaves the plan and opens a CLOSING record; the next tick that
 * reads no picker ends it `pressed`, and a picker still standing
 * {@link PICKER_CLOSE_MS} later ends it `open`, which is the one word for
 * "his dialog is up, type nothing into it". A pane that stops scanning
 * resolves nothing and nothing further is typed, which is the same trade the
 * plan's own window already makes: no scans, no keys.
 */
export type PickEnd =
  /** `s` went out and a later scan read no picker: the lane is at its own
   *  composer and the next act may type. */
  | 'pressed'
  

  | 'open'
  /** The window ran out with no picker ever read. What the chord did is
   *  unknown, so the next act does not run. */
  | 'expired'
  /** The pane was torn down, or a newer pick replaced this one. Silent: the
   *  intention ended and nobody needs a card about it. */
  | 'torn';

/** How long a scan has to prove the picker CLOSED after `s`. Past it the end
 *  is `open`: the key went out, the dialog did not go away, and the honest
 *  reading of that screen is that somebody's picker is still up. */
export const PICKER_CLOSE_MS = 3_000;

/** Panes whose `s` has gone out and whose picker has not yet been read gone,
 *  with the clock at the press. */
const closing = new Map<string, number>();
const waiters = new Map<string, ((end: PickEnd) => void)[]>();

/** End every wait standing on this pane, once. */
function settleWaits(ptyId: string, end: PickEnd): void {
  const list = waiters.get(ptyId);
  if (!list) return;
  waiters.delete(ptyId);
  for (const resolve of list) resolve(end);
}

/**
 * Wait for the plan standing on this pane to END, whichever way it ends.
 *
 * Called by lib/typedCommand between the two halves of a combined command.
 * With no plan and no closing record there is nothing to wait for and the
 * answer is `torn` at once, which is also the answer for an arm the teardown
 * fence refused.
 */
export function modelPickSettled(ptyId: string): Promise<PickEnd> {
  if (!ptyId) return Promise.resolve('torn');
  if (!plans.has(ptyId) && !closing.has(ptyId)) {
    return Promise.resolve('torn');
  }
  return new Promise<PickEnd>((resolve) => {
    const list = waiters.get(ptyId) ?? [];
    list.push(resolve);
    waiters.set(ptyId, list);
  });
}

/** Test seam. */
export function resetModelPicksForTest(): void {
  plans.clear();
  generations.clear();
  closing.clear();
  waiters.clear();
}

export interface PickStep {
  /** The one key to type into the pane, when there is one this tick. */
  key: string | null;
  /** A give-up sentence for the fault channel, reported exactly once. */
  fault: string | null;
}

const NO_STEP: PickStep = { key: null, fault: null };

/**
 * How long a CLIPPED picker may stand before this app closes it. The picker
 * was measured painting whole in under 150 ms on a real pty (2.1.258, this
 * box, 2026-09-02, twelve captures at 120 ms), so a frame that still shows a
 * title with rows and no caret a second and a half later is the vendor's
 * clipped shape and not a paint in flight. Under this bound the plan waits,
 * because a key sent into a half painted dialog is a key sent blind.
 */
export const PICKER_CLIP_MS = 1_500;



/**
 * IS THE PICKER ON THIS FRAME THIS APP'S TO CLOSE? The estate's dialog law
 * says the only dialog DMUX may answer is the provable consequence of the
 * operator's own pressed control, and Escape is an answer like any other key.
 *
 * The stage carries that proof and nothing else does. A plan reaches `picking`
 * exactly two ways: it sent {@link MODEL_PICKER_CHORD} itself, or it adopted a
 * picker that was already visible on the pane the operator just picked on
 * (PICKCHORD item 2). A plan still `opening` or `bottoming` has sent nothing
 * and adopted nothing, so a picker on its frame belongs to somebody else and
 * this app leaves it exactly where it found it. That is the case the working
 * lane refusal walks through, and it presses no key at all.
 */
function pickerIsOurs(plan: PickPlan, lines: readonly string[]): boolean {
  return plan.stage === 'picking' && pickerStanding(lines);
}

function giveUp(
  ptyId: string,
  plan: PickPlan,
  lines: readonly string[],
  end: PickEnd,
  fault: string,
): PickStep {
  plans.delete(ptyId);
  

  const ours = pickerIsOurs(plan, lines);
  settleWaits(ptyId, end);
  const key = ours ? PICK_KEYS.cancel : null;
  if (plan.reported) return { key, fault: null };
  plan.reported = true;
  return { key, fault };
}

/**
 * One scan tick against the plan registry. Called from the pane's own scan
 * (beside the Codex pager answer, which is this seam's precedent), with the
 * viewport it just read. Returns at most ONE key.
 */
export function runModelPick(
  ptyId: string,
  lines: readonly string[],
  now = Date.now(),
): PickStep {
  

  const login = runLoginLink(ptyId, lines, now);
  if (login.key !== null) return { key: login.key, fault: null };
  /* THE CLOSING PROOF COMES FIRST, and it presses nothing. A pane in this
   * state has already spent its `s`: all this tick does is read whether the
   * dialog is off the screen yet, so whatever waits behind this pick learns
   * that from the lane rather than from a clock (see {@link PickEnd}). */
  const shuttingAt = ptyId ? closing.get(ptyId) : undefined;
  if (shuttingAt !== undefined) {
    if (readModelPicker(lines) === null) {
      closing.delete(ptyId);
      settleWaits(ptyId, 'pressed');
    } else if (now - shuttingAt > PICKER_CLOSE_MS) {
      closing.delete(ptyId);
      settleWaits(ptyId, 'open');
    }
    return NO_STEP;
  }
  const plan = ptyId ? plans.get(ptyId) : undefined;
  if (!plan || plan.confirmed) return NO_STEP;
  /* THE WINDOW IS CHECKED FIRST, so no key can ever go out past it. An
   * expired plan whose picker never appeared ends silently: the TUI did
   * whatever it did in front of the operator, and a fault card about a
   * dialog that never existed would be noise. */
  if (now - plan.armedAt > MODEL_PICK_WINDOW_MS) {
    plans.delete(ptyId);
    settleWaits(ptyId, 'expired');
    

    

    if (pickerIsOurs(plan, lines)) {
      return giveUp(ptyId, plan, lines, 'expired',
        'The lane\'s model picker did not answer in time, so nothing was picked '
        + 'and the picker was closed.');
    }
    return plan.reported ? NO_STEP : {
      key: null,
      fault: 'The lane never showed a model picker this app could read, so nothing was pressed. '
        + 'Anything on the lane\'s screen is yours to answer.',
    };
  }
  const picker = readVisibleModelPicker(lines);
  const working = lines.some((line) => WORKING_ROW.test(line));
  if ((plan.stage === 'opening' || plan.stage === 'bottoming') && working) {
    return giveUp(ptyId, plan, lines, 'torn',
      'The lane is working. Wait for it to finish, then pick again.');
  }
  if (plan.stage === 'opening') {
    if (picker) {
      plan.stage = 'picking';
    } else if (lines.some((line) => SCROLLED_UP.test(line))) {
      plan.stage = 'bottoming';
      return { key: MODEL_PICK_BOTTOM_KEY, fault: null };
    } else {
      plan.stage = 'picking';
      plan.armedAt = now;
      return { key: MODEL_PICKER_CHORD, fault: null };
    }
  } else if (plan.stage === 'bottoming') {
    if (picker) {
      plan.stage = 'picking';
    } else if (lines.some((line) => SCROLLED_UP.test(line))) {
      return NO_STEP;
    } else {
      plan.stage = 'picking';
      plan.armedAt = now;
      return { key: MODEL_PICKER_CHORD, fault: null };
    }
  }
  if (!picker) {
    

    if (plan.stage === 'picking' && pickerClipped(lines)) {
      if (plan.clippedAt === null) plan.clippedAt = now;
      if (now - plan.clippedAt >= PICKER_CLIP_MS) {
        return giveUp(ptyId, plan, lines, 'open',
          'The lane\'s model picker did not fit the lane\'s screen, so nothing was picked '
          + 'and the picker was closed. Give the lane a wider pane and pick again.');
      }
    } else {
      plan.clippedAt = null;
    }
    return NO_STEP;
  }
  plan.clippedAt = null;

  /* THE LADDER, once the caret is where this plan wants it. */
  if (plan.effort !== null) {
    const ladder = readEffortLadder(lines);
    if (ladder === null) {
      /* The picker is up and carries no effort row at all. On 2.1.245 every
       * picker draws one, so this is a shape nobody has measured: the honest
       * act is to leave the dialog whole and say what was not found, never to
       * press `s` on a screen this app cannot read. */
      return giveUp(ptyId, plan, lines, 'open',
        'The model picker showed no effort row, so nothing was picked '
        + 'and the picker was closed.');
    }
    if (ladder.word === null) {
      /* THE CLI JUST SAID THIS MODEL TAKES NO LEVEL, so the menu is told, and
       * the next open draws those rungs closed with the reason instead of
       * earning this same refusal again (lib/effortSupport). The name comes
       * from the refusal row itself, which is the CLI's own word for the
       * model, never from anything this app was holding. */
      witnessEffortLadder(ladder.unsupportedFor, false);
      return giveUp(ptyId, plan, lines, 'open',
        `The lane's picker says effort is not supported for `
        + `${ladder.unsupportedFor ?? 'this model'}, so nothing was picked `
        + 'and the picker was closed.');
    }
    /* AND A LADDER THAT IS THERE IS THE SAME EVIDENCE THE OTHER WAY. The row
     * belongs to the model the CARET is standing on, so that is the model this
     * reading is about, and it re-opens a model an older measurement closed. */
    witnessEffortLadder(picker.rows[picker.selected] ?? null, true);
    if (ladder.word !== plan.effort) {
      /* The ladder's own observed-move latch, its own budget, and the same
       * refusal to press twice on one painted frame that the caret has. */
      if (plan.ladderAt !== null && plan.ladderAt === ladder.word) return NO_STEP;
      const key = ladderKey(ladder.word, plan.effort);
      if (key === null || plan.ladderLeft <= 0) {
        return giveUp(ptyId, plan, lines, 'open',
          `The effort ladder did not reach ${plan.effort}, so nothing was picked `
          + 'and the picker was closed.');
      }
      plan.ladderLeft -= 1;
      plan.ladderAt = ladder.word;
      return { key, fault: null };
    }
  }

  /* BOTH HALVES ARE WHERE THE PLAN WANTS THEM, so the one commit key goes
   * out. It is `s` and never Enter: Enter saves the pick as the home's
   * default and reprograms every lane on the seat. */
  plan.confirmed = true;
  plans.delete(ptyId);
  /* The key is out; the picker is not gone yet. The next tick that reads a
   * screen with no picker on it is what ends this pick for anything waiting
   * behind it. */
  closing.set(ptyId, now);
  return { key: PICK_KEYS.session, fault: null };
}
