


import { chromeActionable, chromeCopyMode, type ChromeScan } from './chrome';
import type { Runtime } from '../types/estate';
import { CARET_WALK_MAX_KEYS, caretWalkKeys } from './caretWalk';
import { DELETE_KEY } from './draftClear';
import { AGY_PAUSED_WORDS } from './agyBridge';
import { PRESS_COPY_NOT_SENT } from './pressCopy';

const PASTE_OPEN = '\u001b[200~';
const PASTE_CLOSE = '\u001b[201~';

/** Xterm's unmodified forward Delete spelling. */
export const FORWARD_DELETE_KEY = '\x1b[3~';



export const SUBMIT_SETTLE_MS = 250;



export const SEQUENCE_SETTLE_MS = 50;



export const SOFT_NEWLINE = '\x1b\r';



export const CLAUDE_NEWLINE = '\n';

/**
 * The soft-newline sequence for a lane's runtime, or '' where Enter is raw.
 *
 * CLAUDE CODE AND CODEX, and the shell's empty string is a decision rather than
 * a gap.
 *
 * CODEX WAS ADDED 2026-08-18 ON A MEASUREMENT, which is the thing the previous
 * revision of this comment asked for. It had searched the shipped Codex binary
 * for a `/terminal-setup` style binding, found none, and answered '' "until
 * something measured says otherwise". Reading the binary was the wrong probe:
 * Codex needs no such binding because ESC CR already reaches its editor as
 * Alt+Enter, and Alt+Enter is bound to `insert_newline` in its DEFAULT keymap.
 * No config carries this and none is written for it.
 *
 * WHAT WAS ACTUALLY RUN, on codex-cli 0.144.1, the standalone build the DMUX
 * booter resolves through `~/.local/bin/codex` and therefore the one a Codex
 * lane really launches. A scratch tmux server, a scratch CODEX_HOME, and the
 * bytes delivered with `tmux send-keys -H 1b 0d`:
 *
 *   control, typing `one` then `two` with no ESC CR between them
 *     the composer reads `> onetwo`, one line
 *   probe, the same two words with ESC CR between them
 *     the composer reads `> one` then `two`, two lines
 *
 * The captured panes are in `baton/.fw2-key-captures/`. The control is what
 * makes the probe mean anything: two lines with no control would only have
 * shown that the composer can hold two lines.
 *
 * THE SHELL STILL ANSWERS '', and the REASON is now measured rather than
 * assumed. The old comment guessed that ESC CR into a shell would be "an
 * escape followed by a submit". It is neither. An interactive `bash --norc
 * --noprofile` driven with those exact bytes between the words `one` and `two`
 * renders `one` `two` as `onetwo` on a single line: readline inserted no
 * newline and submitted nothing, so the sequence is simply swallowed.
 *
 * The answer stays '' anyway, and swallowing is exactly why. A key the shell
 * discards is not a soft newline; sending it would spend the press and give
 * the operator nothing back. A shell cannot be handed multiline semantics
 * merely by being handed a key it can tell apart, and getting there means
 * readline and ZLE bindings as their own piece of work, tested on their own.
 * Only bash was measured; zsh, and any shell under a different `inputrc`, were
 * not.
 */
export function softNewlineFor(runtime: Runtime): string {
  /* NAMED, not `!== 'Shell'`. `Runtime` is a closed union of three today, so
   * the two spellings agree; they stop agreeing the day a fourth runtime is
   * declared, and on that day the safe answer is raw Enter for a runtime whose
   * input layer nobody has measured yet.
   *
   * TWO RUNTIMES, TWO SPELLINGS, each the one measured for it: Claude Code
   * takes the one-byte newline (see CLAUDE_NEWLINE for the 2026-08-21
   * measurements and for why the two-byte sequence regressed on him twice),
   * Codex keeps the two-byte meta-return its own keymap was measured reading. */
  switch (runtime) {
    case 'Claude Code': return CLAUDE_NEWLINE;
    case 'Codex': return SOFT_NEWLINE;
    case 'Shell': return '';
    case 'Antigravity': return '';
  }
}

/**
 * May an option-click walk the caret in a lane of this runtime?
 *
 * CLAUDE CODE ONLY, from the same declared runtime `softNewlineFor` reads and
 * for a reason of the same kind: the walk is arithmetic over a composer box
 * that `scanChrome` proved, and `scanChrome` is the CLAUDE scanner. A Codex
 * lane is read by `scanCodexChrome`, which proves a status row at the bottom
 * edge and no composer box at all, so there is no draft region to click inside;
 * a shell lane is scanned by nothing at all, so no reading of it has ever
 * proven where a draft starts or where it ends.
 *
 * A SEPARATE ANSWER RATHER THAN `softNewline !== ''`, deliberately. The two
 * features happen to hold on the same runtime today, and reading one off the
 * other would turn the day Codex gains a soft newline into the day its lane
 * starts walking a caret through a geometry nobody proved for it.
 */
export function caretWalkFor(runtime: Runtime): boolean {
  return runtime === 'Claude Code';
}



export function ruleAnchoredFor(runtime: Runtime): boolean {
  switch (runtime) {
    case 'Claude Code': return true;
    case 'Codex': return false;
    case 'Shell': return false;
    case 'Antigravity': return false;
  }
}



export function clearDraftFor(runtime: Runtime): boolean {
  switch (runtime) {
    case 'Claude Code': return true;
    case 'Codex': return false;
    case 'Shell': return false;
    case 'Antigravity': return false;
  }
}



export function ctrlCClearsFor(runtime: Runtime): boolean {
  switch (runtime) {
    case 'Claude Code': return true;
    case 'Codex': return false;
    case 'Shell': return false;
    case 'Antigravity': return false;
  }
}



export function nativeComposerFor(runtime: Runtime): boolean {
  switch (runtime) {
    case 'Claude Code': return true;
    case 'Codex': return true;
    case 'Shell': return true;
    case 'Antigravity': return true;
  }
}

/** A selected draft span, expressed in the editor movements that consume it. */
export interface TypeoverSpan {
  /** Signed arrow count from the live caret to the chosen selection edge. */
  caretToEdge: number;
  /** Editor characters in the selected span. */
  deleteCount: number;
  /** Backspace from the end, or forward Delete from the start. */
  edge: 'start' | 'end';
}

/** The runtime facts that select the exact terminal key spellings. */
export interface TypeoverMode {
  /** The value recorded from {@link nativeComposerFor} for this lane. */
  nativeComposer: boolean;
  /** Xterm's public DECCKM value at the instant of the input. */
  applicationCursor: boolean;
}

/**
 * The replacement carried by one xterm onData chunk.
 *
 * Printable input and paste become the replacement tail. Backspace and Delete
 * have no tail, so both only remove the selected span. Named terminal keys,
 * control chords, and mouse reports return null and keep normal terminal
 * behavior. A bracketed paste is admitted as one unit even though its wrapper
 * contains ESC.
 */
function typeoverTail(data: string): string | null {
  if (data === DELETE_KEY || data === FORWARD_DELETE_KEY) return '';
  if (data.startsWith(PASTE_OPEN) && data.endsWith(PASTE_CLOSE)) return data;
  if (data.includes('\x1b')) return null;
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(data)) return null;
  if (!/[^\x00-\x1f\x7f-\x9f]/u.test(data)) return null;
  return data;
}

/**
 * Turn one proven selected span plus one input chunk into one atomic PTY write.
 *
 * The caller owns screen geometry. This function owns the editor grammar: walk
 * to one selection edge, delete exactly the span, then append typed or pasted
 * input. Null means pass the original chunk through unchanged. The whole plan
 * is capped by the caret walk budget, so a bad reading never sends half a
 * replacement into a live lane.
 */
export function typeoverPtyWrites(
  span: TypeoverSpan,
  data: string,
  mode: TypeoverMode,
): readonly string[] | null {
  if (!mode.nativeComposer) return null;
  const { caretToEdge, deleteCount, edge } = span;
  if (!Number.isInteger(caretToEdge) || !Number.isInteger(deleteCount)) return null;
  if (deleteCount <= 0) return null;
  if (Math.abs(caretToEdge) + deleteCount > CARET_WALK_MAX_KEYS) return null;
  const tail = typeoverTail(data);
  if (tail === null) return null;
  const walk = caretWalkKeys(caretToEdge, mode.applicationCursor);
  if (caretToEdge !== 0 && walk === '') return null;
  const erase = edge === 'end' ? DELETE_KEY : FORWARD_DELETE_KEY;
  return [walk + erase.repeat(deleteCount) + tail];
}

/**
 * May an Enter over this lane's proven composer be read as a typed model
 * command (`/model fable --effort extra`, lib/modelCommand) and answered by
 * the app instead of the TUI?
 *
 * CLAUDE CODE ONLY, on three facts, each measured on that runtime and on no
 * other:
 *
 *   - The hazard the intercept exists for is Claude's. `/model <word>` into
 *     that CLI saves the pick as the home's default (2.1.239, lib/modelPick's
 *     header), and the home's settings reprogram every lane on the seat.
 *   - The safe channels the intercept substitutes are Claude's: the picker
 *     chord plus a driven row, and the CLI's own `/effort <word>`, both
 *     proven by the dock's menu path.
 *   - The read that makes the intercept possible is Claude's: the command
 *     line is lifted off a composer region only `scanChrome` proves, the
 *     same reading `caretWalkFor` and `clearDraftFor` stand on. Codex's
 *     scanner proves a status row and no composer box; a shell is scanned by
 *     nothing. And Codex's own `/model` picker is safe to leave alone: it
 *     opens a menu rather than writing a settings file, so there is nothing
 *     there to intercept.
 *
 * A SEPARATE ANSWER RATHER THAN READING `clearDraftFor`, by this file's
 * standing rule: the intercept CLEARS the command line with that feature's
 * recipe, so the two are true together today, but one asks whether a draft
 * can be emptied and this asks whether an Enter may be answered by the app,
 * and a future runtime could split them.
 */
export function typedCommandFor(runtime: Runtime): boolean {
  switch (runtime) {
    case 'Claude Code': return true;
    case 'Codex': return false;
    case 'Shell': return false;
    case 'Antigravity': return false;
  }
}



export function queueRetractFor(runtime: Runtime): boolean {
  switch (runtime) {
    case 'Claude Code': return true;
    case 'Codex': return false;
    case 'Shell': return false;
    case 'Antigravity': return false;
  }
}

/* WHAT MAY NOT TRAVEL INSIDE THE PASTE, and why each class is refused.
 *
 * C0 controls except \n and \t, and DEL. The measured half: an ESC that
 * survived into the payload could close the bracket early and put the rest of
 * the message on the terminal's command plane, which is a crafted draft typing
 * keystrokes at the TUI. Tabs stay, because they are text.
 *
 * The C1 block, U+0080 to U+009F, on the same reasoning one layer out. U+009B
 * is CSI spelled as one code point rather than as ESC and a bracket, and
 * whether the program on the far side decodes that block as controls or prints
 * it is the far side's business - which is exactly why this end may not gamble
 * on it. Nothing a person types into a message box lives in that block, so
 * refusing it costs a draft nothing and closes the only other door into the
 * command plane.
 *
 * VT and FF are inside that C0 class and never arrive at it: `LINE_BREAK`
 * below turns them into newlines first, beside CR, NEL, LS and PS. The class
 * stays complete anyway, because it states what may not travel rather than
 * what happens to reach it.
 *
 * Unpaired surrogates, because half a character is not text and the transport
 * cannot carry it. `writePty` serialises the draft as JSON for a Rust command
 * whose parameter is a `String`, and a `String` cannot hold half a character,
 * so the far end of that bridge either substitutes or refuses; neither is the
 * operator's message, and a clipboard cut through the middle of an emoji is all
 * it takes to make one. Repaired here to the same replacement glyph every other
 * program shows for the same bytes, which keeps the failure channel for
 * failures. Repaired AFTER the strip, on purpose: a control character sitting
 * between the two halves of one emoji leaves a real pair behind it, and
 * repairing first would have condemned both halves for the crime of the byte
 * between them.
 */
const FORBIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
const SURROGATE = /[\uD800-\uDFFF]/g;
const REPLACEMENT = '\uFFFD';

/* EVERY LINE TERMINATOR BECOMES THE ONE NEWLINE, and this set is Unicode's own
 * newline function (LF, VT, FF, CR, CRLF, NEL, LS, PS) rather than a taste.
 *
 * It was `\r\n?` alone, and the other five met the strip above instead, which
 * DELETED them: `a\u0085b` left this app as `ab`, and three lines joined by NEL
 * arrived as one run of joined words with nothing where the breaks had been.
 * U+2028 failed the other way round, passing through unstripped AND unwrapped,
 * so the draft box showed two lines while the payload carried a break the paste
 * was never opened for. Three policies for one question is two too many: every
 * terminator becomes the newline the rest of this module is built on, before
 * anything is stripped, wrapped or counted.
 *
 * CRLF IS FIRST IN THE ALTERNATION on purpose. A bare character class would
 * turn one Windows line ending into two newlines.
 */
const LINE_BREAK = /\r\n|[\r\u000b\u000c\u0085\u2028\u2029]/g;

function pastable(draft: string): string {
  const stripped = draft.replace(LINE_BREAK, '\n').replace(FORBIDDEN, '');
  /* No `test` pre-check in front of this replace, and that is the second draft
   * of this function rather than an omission. `test` on a /g regex parks
   * `lastIndex` past its match, and this regex is module state, so the guard
   * against the NEXT draft being scanned from an offset was three lines that a
   * mutation run then proved could not fail: `replace` sets `lastIndex` to 0
   * itself, and a failed `test` sets it to 0 too, so the window the guard
   * watched does not exist. Dead code holding a false claim is worse than
   * neither, and one unconditional replace has no `lastIndex` question in it. */
  return stripped.replace(SURROGATE, (unit, at: number) => {
    const code = unit.charCodeAt(0);
    if (code <= 0xdbff) {
      const low = stripped.charCodeAt(at + 1);
      return low >= 0xdc00 && low <= 0xdfff ? unit : REPLACEMENT;
    }
    const high = stripped.charCodeAt(at - 1);
    return high >= 0xd800 && high <= 0xdbff ? unit : REPLACEMENT;
  });
}

/** The text a draft becomes in the lane's box: line terminators normalised to
 *  LF and control characters removed, exactly what [ptyWrites] types (its
 *  payload without the paste wrapper). The send record files THIS text, so the
 *  estate's sweeper compares like with like. Empty when nothing is sendable. */
export function typedTextOf(draft: string): string {
  return pastable(draft);
}

/**
 * A draft as the ORDERED PTY WRITES that deliver it. Each element is one
 * write; the caller must never join them back into one.
 *
 * TWO WRITES FOR ANYTHING THERE IS TO SEND: the payload, then the bare submit
 * CR. The one draft that gets neither is the draft that is nothing at all, and
 * the last paragraph here is about that one. Otherwise it is the whole
 * rule and it carries no length clause, because the defect it answers has
 * none - see the header's second and third measured facts. A CR sharing a
 * write with the text in front of it can be drained by the TUI's read loop in
 * the same chunk and spent as a keystroke, and that is as true of 155
 * unwrapped characters (R13-P1-5) as it was of a bracketed paste. The old
 * one-write single line was "the shape that was measured working", but it had
 * only ever been measured on SHORT lines; length was the variable nobody had
 * moved, and when round 13 moved it the send stopped submitting.
 *
 * WHAT DIFFERS BY DRAFT IS THE PAYLOAD, NEVER THE COUNT. A multiline draft's
 * payload is the whole bracketed paste, because newlines written raw SUBMIT at
 * every break and would fragment one message into several. A single-line
 * payload stays UNWRAPPED: not every program in a pane speaks bracketed paste
 * - a plain shell lane may not - and a bare line is correct on all of them,
 * while the wrap is only NEEDED when there is a newline to protect.
 *
 * Control characters are stripped before anything is wrapped, because the
 * draft travels INSIDE a bracketed paste: an ESC that survived into it could
 * close the bracket early and leave the rest of the message on the terminal's
 * command plane. Tabs stay (they are text); EVERY line terminator normalises to
 * LF first, so a pasted Windows file does not smuggle its `\r`s through as
 * submits - which is also what makes the CR this function appends the ONLY one
 * in the sequence - and a line broken by NEL, VT, FF, LS or PS is a line here
 * rather than a deleted byte with its two words run together.
 * The exact classes, and half a character as a third class beside them, are on
 * `pastable` above.
 *
 * AND A DRAFT THAT CLEANS DOWN TO NOTHING SENDS NOTHING: no payload, and no CR
 * behind it either. This used to answer `['', '\r']`, and a bare carriage
 * return is a keystroke into whatever program the pane runs, spent on whatever
 * that program already had in its own box. The send gate refuses an empty draft
 * long before this function is reached (`sendBlock`'s `empty`, and
 * `messageWithAttachments` trims what it is given), so the hole was covered
 * rather than closed - and a draft of nothing but control characters cleans
 * down to exactly this case, which is the shape that reaches it.
 */
export function ptyWrites(draft: string): readonly string[] {
  const clean = pastable(draft);
  if (clean === '') return [];
  const payload = clean.includes('\n') ? `${PASTE_OPEN}${clean}${PASTE_CLOSE}` : clean;
  return [payload, '\r'];
}



export function restoreWrites(draft: string): readonly string[] {
  if (draft === '') return [];
  if (pastable(draft) !== draft) return [];
  return [draft.includes('\n') ? `${PASTE_OPEN}${draft}${PASTE_CLOSE}` : draft];
}

/** Which write failed, when one did. `payload` means nothing reached the lane
 *  and the draft is safe to put back; `submit` means the text landed in the
 *  TUI's box and only the CR was lost, so putting the draft back would double
 *  it. The caller's restore decision hangs on exactly this split - and since
 *  every send now has both writes, a single-line send can reach the `submit`
 *  stage too, where it previously could only fail whole. That is the same
 *  restore rule, not a new one: the question was always "did the text land",
 *  and it is now asked of every draft rather than only of the wrapped ones. */
export interface DeliveryFailure {
  stage: 'payload' | 'submit';
  error: unknown;
}

/* ---- ONE QUEUE PER LANE, AND WHAT BOUNDS THE WAIT ON IT ----
 *
 * The tail of each lane's delivery queue, keyed by the lane the bytes are for,
 * and absent when that lane has nothing in flight. Module state on purpose:
 * what is being serialised is the ORDER OF BYTES into a pty, which belongs to
 * the transport and not to any one component instance.
 *
 * KEYED, and that is a correction rather than a refinement. The note here read
 * "one queue for the app is also one queue per pane, since a pane can only be
 * sent to through this function", and the second clause does not imply the
 * first: the queue keyed on NOTHING. One write that never answered on one pane
 * therefore held every later message to every OTHER pane behind it, for the
 * life of the window. Serialising bytes into one pty is the entire reason this
 * queue exists, and serialising a second pty behind the first buys that pty
 * nothing while costing it its message.
 *
 * A CALLER THAT NAMES NO LANE shares one queue with every other caller that
 * names none, which is exactly the behaviour a caller passing no `lane` had
 * before this. OWED, and it is one line in `ComposerDock`'s `send`: hand
 * `{ lane: ptyId }` over beside the message. Delete this paragraph when it
 * lands.
 */
const tails = new Map<string, Promise<void>>();

/** The queue shared by every caller that does not name a lane. */
const UNNAMED_LANE = '';

/** Whether a delivery sent to this lane now would wait behind bytes already
 *  in flight. The composer's queued pill lists such a message while it waits. */
export function laneDeliveryBusy(lane: string): boolean {
  return tails.has(lane);
}

/**
 * How long ONE write may go unanswered before this module stops waiting on it.
 *
 * `writePty` is a two-stage Tauri exchange: a synchronous command fixes byte
 * order by enqueueing, then a worker-thread command waits for the writer. A
 * child that stops draining can still leave that answer pending until the core
 * deadline, and a promise that neither resolves nor rejects is not a slow
 * transport but a stopped one. This outer bound keeps even a broken bridge from
 * withholding the operator's message without a report.
 *
 * Eight seconds is thousands of times any answer a healthy write gives, and
 * still inside the time an operator sits looking at a lane before deciding the
 * app is broken.
 */
export const WRITE_ANSWER_MS = 8_000;

/**
 * How long a delivery may wait for the deliveries in front of it on its lane.
 *
 * Comfortably past {@link WRITE_ANSWER_MS} and a settle, so a merely slow write
 * is never overtaken by this bound. What it catches is a queue held by a write
 * that has stopped answering altogether, and what it does about it is FAIL the
 * waiting delivery loudly rather than let it wait out the window in silence.
 * The bytes still never go around the stuck write: see {@link deliverDraft}.
 */
export const QUEUE_WAIT_MS = 12_000;

/* The sentences a give-up carries. Plain, because each one reaches the operator
 * through the dock's fault channel as the detail under its title. */
const NO_ANSWER = 'the lane did not answer';
const QUEUE_STUCK = 'an earlier message to this lane never finished';
const NOTHING_SENDABLE = 'the message was only characters a lane may not be sent';

/** What a deadline hands back when it, rather than the work, won. */
const TIMED_OUT = Symbol('timed out');

/** `work`, or {@link TIMED_OUT} when it has not answered inside `ms`. The timer
 *  is cleared either way, so a settled race leaves nothing pending behind it. */
function withDeadline<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  return Promise.race([work, expiry]).finally(() => { clearTimeout(timer); });
}

/** The parts of a delivery that are not the message. All optional, and the
 *  defaults are the production ones. */
export interface DeliveryOptions {
  /** Whose byte order is being serialised: the pty these writes are for. Two
   *  lanes are two queues, and neither can hold the other up. */
  lane?: string;
  /** Override {@link WRITE_ANSWER_MS}, for a test that has to reach the bound
   *  without waiting out a real one. */
  writeAnswerMs?: number;
  /** Override {@link QUEUE_WAIT_MS}, for the same reason. */
  queueWaitMs?: number;
  /** The TUI's measured submit key. Enter remains the universal default;
   * Codex Working is the one caller that proves Tab means queue. */
  submit?: '\r' | '\t';
  /** Read once after submit settles, while this send still owns the lane. */
  claudeQueueScan?: () => ChromeScan | null;
  /** A SERVER LANE'S "READY TO SUBMIT": whether the lane's own screen, as this
   *  Mac holds it, shows THIS paste in the lane's box on a read taken at or
   *  after `pastedAt` (the moment the paste was written). Given, the Enter
   *  waits for no settle: it goes the moment this says shown, and at the
   *  latest {@link SUBMIT_READY_CAP_MS} after the core acknowledged the
   *  paste's write (lib/composerOutbox's check then repairs a lost one). A look
   *  that cannot prove the paste shown says false, so the Enter waits for the
   *  cap and never goes with no gap behind the paste. Never given for a box
   *  lane, whose own read before the Enter already does this (lib/confirmedDraft
   *  `confirmedWrite`), nor for a lane with no screen to read (Codex, a shell),
   *  whose Enter keeps {@link SUBMIT_SETTLE_MS}. */
  submitReady?: (pastedAt: number) => boolean;
}



export const SUBMIT_READY_CAP_MS = 300;
/** How often the Enter looks at the pane's screen again while it waits: a fortieth of a second, so a paste the pane
 *  shows is seen within one frame and a half of the scan that shows it. */
export const SUBMIT_READY_POLL_MS = 25;

/** One delivery, start to finish, with no idea that a queue exists. It never
 *  rejects: every failure, including one thrown building the writes and one the
 *  transport never answers, comes back as a {@link DeliveryFailure} value.
 *
 *  `hold` is handed every raw write promise, so the caller can keep the lane's
 *  queue behind bytes that may still land even after this function has given up
 *  waiting for them and answered. */
async function deliverOnce(
  write: (data: string) => Promise<void>,
  message: string,
  submit: '\r' | '\t',
  wait: (ms: number) => Promise<void>,
  answerMs: number,
  hold: (settled: Promise<unknown>) => void,
  ready?: (pastedAt: number) => boolean,
): Promise<DeliveryFailure | null> {
  let writes: readonly string[];
  try {
    const normal = ptyWrites(message);
    writes = submit === '\r' || normal.length === 0
      ? normal
      : [...normal.slice(0, -1), submit];
  } catch (error) {
    /* Not a write failure, but the caller only has two stages to act on and
     * this one is honest on both counts: nothing reached the lane, so the draft
     * is safe to put back. */
    return { stage: 'payload', error };
  }
  if (writes.length === 0) {
    /* A DRAFT THAT CLEANED DOWN TO NOTHING IS NOT A SENT MESSAGE. This resolved
     * null, which is the word for "every write landed", and the caller reads
     * that as a success: the box cleared, no bytes went out, no fault was
     * reported, and the operator's text was simply gone. `String.trim` removes
     * no C0, no C1 and no DEL, so the send gate upstream never sees a draft of
     * those as empty and this is the layer that meets it. `payload` is exactly
     * true here - the lane received nothing - so the draft comes back and the
     * refusal is named.
     *
     * A message that was EMPTY BEFORE CLEANING still resolves null: nothing was
     * lost, so there is nothing to report and nothing to put back. */
    return message === '' ? null : { stage: 'payload', error: new Error(NOTHING_SENDABLE) };
  }
  return deliverWrites(write, writes, wait, answerMs, hold, SUBMIT_SETTLE_MS, ready);
}

/** The write loop itself, shared by a draft's `[payload, CR]` pair and a key
 *  sequence's pieces: each element is ONE raw write, in order, with
 *  {@link SUBMIT_SETTLE_MS} between - and that settle is load-bearing for a
 *  sequence, not politeness. Measured on the codex TUI (0.144.1, 2026-08-22):
 *  the same bytes handed over as one indivisible burst are folded into the
 *  composer as pasted text, and the keys after the first CR never reach the
 *  picker they were for. Separate writes with the settle between are what make
 *  each piece a keypress. One draft's Enter is the exception, and only with
 *  `ready` (a server lane, {@link DeliveryOptions.submitReady}): it waits for its
 *  paste to show, up to {@link SUBMIT_READY_CAP_MS}, in place of the settle. */
async function deliverWrites(
  write: (data: string) => Promise<void>,
  writes: readonly string[],
  wait: (ms: number) => Promise<void>,
  answerMs: number,
  hold: (settled: Promise<unknown>) => void,
  settleMs: number,
  ready?: (pastedAt: number) => boolean,
): Promise<DeliveryFailure | null> {
  let pastedAt = 0;
  for (let i = 0; i < writes.length; i += 1) {
    const stage: DeliveryFailure['stage'] = i === 0 ? 'payload' : 'submit';
    try {
      /* INSIDE the try, which is the whole of the settle fix. An interrupted
       * settle used to throw straight out of this function. */
      if (ready && i > 0 && i === writes.length - 1) {
        /* A SERVER LANE'S ENTER WAITS FOR ITS PASTE TO SHOW, and for nothing
         * else (SUBMIT_READY_CAP_MS, silk build S7): no settle, the paste's
         * write already answered by the core, the cap counted from that answer.
         * A look that throws proves nothing, so it waits for the cap like any
         * other look that cannot say: his Enter is never held past the cap, and
         * never sent with no gap behind his paste. */
        const shown = () => { try { return ready(pastedAt); } catch { return false; } };
        let waited = 0;
        while (!shown() && waited < SUBMIT_READY_CAP_MS) {
          const step = Math.min(SUBMIT_READY_POLL_MS, SUBMIT_READY_CAP_MS - waited);
          await wait(step);
          waited += step;
        }
      } else if (i > 0) {
        await wait(settleMs);
      }
      if (i === 0) pastedAt = Date.now();
      const attempt = write(writes[i]);
      hold(attempt);
      const answered = await withDeadline(attempt, answerMs);
      if (answered === TIMED_OUT) {
        /* `submit`, WHICHEVER WRITE WENT UNANSWERED, and the stage means what it
         * has always meant: do not put the draft back. A write that never
         * answered never said its bytes were refused - they may be sitting in
         * the lane's own box this second - and restoring on top of that doubles
         * the message. What IS certain is that no CR went out behind it, which
         * is the other half of what `submit` says. */
        return { stage: 'submit', error: new Error(NO_ANSWER) };
      }
    } catch (error) {
      return { stage, error };
    }
  }
  return null;
}

/**
 * Deliver one message as its write sequence: each of {@link ptyWrites}'s
 * elements as its OWN write, in order, with {@link SUBMIT_SETTLE_MS} between
 * writes. Resolves null when every write landed, and the failed stage when one
 * did not; the writes after a failure are not attempted, because a CR fired
 * after a failed payload would submit whatever half-state the lane holds. A
 * message that was empty to begin with writes nothing and resolves null; a
 * message that CLEANED down to nothing writes nothing and resolves a
 * payload-stage failure, because a draft was lost and somebody has to say so.
 *
 * THE LOOP IS THE UNIVERSAL RULE, and it always was: it never counted the
 * writes or asked what kind of draft it was carrying, so the settle appeared
 * between a payload and its CR the moment {@link ptyWrites} stopped exempting
 * short lines. Nothing there changed for R13-P1-5.
 *
 * IT NEVER REJECTS. Every failure is a returned value, because the caller reads
 * the resolved value and nothing else: `ComposerDock` does
 * `void deliverDraft(...).then(...)` with no catch beside it, so a rejection
 * here is an unhandled rejection over there - no report, no restore, and the
 * operator's text sitting in the TUI's box with nothing on screen saying so.
 * That was live for the settle: an interrupted wait threw out of the loop it
 * was not guarded by.
 *
 * A FAILED SETTLE IS A FAILED SUBMIT, and the CR does not go out after it. The
 * settle is the only thing keeping the CR out of the payload's read(), so
 * writing it early is byte-for-byte the measured defect (the header's second
 * and third facts) rather than a best effort. The stage is `submit` because the
 * payload DID land, and restoring the draft on top of it would double the
 * message.
 *
 * DELIVERIES TO ONE LANE ARE SERIALISED, one queue each, and that is the answer
 * to a second Enter inside the first send's settle. Two overlapping deliveries
 * interleaved: measured 25ms apart, the writes left in the order `payload one`,
 * `payload two`, `\r`, `\r`, which concatenates two messages in the TUI's box,
 * spends the first CR submitting BOTH as one, and spends the second on an empty
 * box. Queued, the second send costs two settles of latency and nothing else.
 *
 * A QUEUED DELIVERY SETTLES BEFORE ITS FIRST WRITE, which is the second of
 * those two settles and the same law as the first. Measured on this queue with
 * only the one settle in it, the boundary between one message's submit CR and
 * the next message's payload was ZERO ms, against 50ms between a payload and
 * its own CR - so the queue built, between two messages, exactly the write
 * adjacency it exists to prevent inside one. A TUI read loop that can drain a
 * payload and its CR in one read() can drain a CR and the paste behind it just
 * as easily, and then message two arrives inside message one's submit.
 *
 * A WRITE THAT NEVER ANSWERS STILL HOLDS THE LANE'S QUEUE, and that is the
 * deliberate half of the same choice. Going around a stuck payload would put
 * the next message's bytes into the lane in front of bytes that may still land,
 * mangling two messages instead of delaying one.
 *
 * BUT NOTHING WAITS ON IT IN SILENCE, which is the half that was missing. The
 * queue was unbounded and unkeyed, so one unanswered write destroyed every
 * later message in the whole app: box cleared, no writes, no report, an enabled
 * send button, forever. Two bounds close that without ever overtaking the stuck
 * bytes. This delivery gives up on its own write after {@link WRITE_ANSWER_MS}
 * and answers `submit`; a delivery waiting for its turn gives up after
 * {@link QUEUE_WAIT_MS} and answers `payload`, having written nothing, so its
 * draft comes back. The lane's tail is held by the BYTES rather than by either
 * answer, so a wedged lane fails every later send loudly and still never writes
 * around what it is wedged on.
 *
 * `write` and `wait` are arguments so the sequence is a fact a test can pin
 * without a PTY or a real clock. Production hands it `writePty` and the
 * default timer.
 */
export function deliverDraft(
  write: (data: string) => Promise<void>,
  message: string,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => { setTimeout(r, ms); }),
  opts: DeliveryOptions = {},
): Promise<DeliveryFailure | null> {
  const lane = opts.lane ?? UNNAMED_LANE;
  const answerMs = opts.writeAnswerMs ?? WRITE_ANSWER_MS;
  const queueMs = opts.queueWaitMs ?? QUEUE_WAIT_MS;
  return throughLaneQueue(lane, queueMs, wait, async (hold) => {
    const failed = await deliverOnce(write, message, opts.submit ?? '\r', wait, answerMs, hold, opts.submitReady);
    if (failed || !opts.claudeQueueScan || !message) return failed;
    try {
      await wait(SUBMIT_SETTLE_MS);
      const scan = opts.claudeQueueScan();
      if (scan?.family !== 'claude' || !scan.queued || scan.queueEnterEdits === true || scan.composer !== 'empty'
        || chromeActionable(scan) || chromeCopyMode(scan) || scan.usageLimit) return null;
      const attempt = write('\r');
      hold(attempt);
      const answered = await withDeadline(attempt, answerMs);
      return answered === TIMED_OUT
        ? { stage: 'submit', error: new Error(NO_ANSWER) } : null;
    } catch (error) {
      return { stage: 'submit', error };
    }
  });
}

/**
 * A MEASURED KEY SEQUENCE, delivered on the same per-lane queue a draft rides.
 *
 * Each piece is one raw write, in order, with the settle between - see
 * {@link deliverWrites} for why the split is load-bearing. The pieces are
 * app-authored keys off a measured table (a slash command, a CR, a picker
 * digit), never operator text, so nothing here is cleaned or wrapped: the
 * bytes ARE the message, and a layer that "tidied" them would be rewriting a
 * key sequence a real pty was measured accepting.
 *
 * The queue is the same one `deliverDraft` uses, keyed on the same lane, so a
 * sequence can never interleave with a draft's own payload-and-CR pair - the
 * exact hazard for bytes whose meaning is positional.
 */
export function deliverSequence(
  write: (data: string) => Promise<void>,
  pieces: readonly string[],
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => { setTimeout(r, ms); }),
  opts: DeliveryOptions = {},
): Promise<DeliveryFailure | null> {
  const lane = opts.lane ?? UNNAMED_LANE;
  const answerMs = opts.writeAnswerMs ?? WRITE_ANSWER_MS;
  const queueMs = opts.queueWaitMs ?? QUEUE_WAIT_MS;
  const keys = pieces.filter((p) => p !== '');
  /* No pieces is no delivery: nothing to send, nothing to report. */
  if (keys.length === 0) return Promise.resolve(null);
  return throughLaneQueue(lane, queueMs, wait, (hold) =>
    deliverWrites(write, keys, wait, answerMs, hold, SEQUENCE_SETTLE_MS));
}

/** The per-lane order guarantee, shared by every delivery shape: wait for the
 *  bytes already in flight, settle, run, and leave this delivery's own bytes
 *  as the tail the next one waits on. Extracted verbatim from `deliverDraft`,
 *  which is the behaviour every note below describes. */
function throughLaneQueue(
  lane: string,
  queueMs: number,
  wait: (ms: number) => Promise<void>,
  run: (hold: (settled: Promise<unknown>) => void) => Promise<DeliveryFailure | null>,
): Promise<DeliveryFailure | null> {
  const ahead = tails.get(lane) ?? null;

  /* Every raw write promise this delivery starts, chained in the order it
   * started them. */
  let drained: Promise<void> = Promise.resolve();
  const hold = (settled: Promise<unknown>): void => {
    const quiet = settled.then(() => undefined, () => undefined);
    drained = drained.then(() => quiet);
  };

  const delivery: Promise<DeliveryFailure | null> = ahead === null
    ? run(hold)
    : (async (): Promise<DeliveryFailure | null> => {
      const turn = await withDeadline(ahead, queueMs);
      if (turn === TIMED_OUT) {
        /* Nothing of THIS delivery has been written - `run` and its write
         * loop are never reached - so `payload` is exactly true and a draft
         * is safe to put back. The lane's tail is untouched by this give-up: the link
         * built below still waits on `ahead`, so the next send queues behind
         * the stuck write rather than around it. */
        return { stage: 'payload', error: new Error(QUEUE_STUCK) };
      }
      try {
        await wait(SUBMIT_SETTLE_MS);
      } catch (error) {
        return { stage: 'payload', error };
      }
      return run(hold);
    })();

  /* THE TAIL IS THE BYTES, not the answer. Everything ahead of this delivery,
   * and then whatever this delivery handed the transport, whether or not it
   * ever heard back. A delivery that gave up contributes its still-pending
   * write here, which is what keeps the next message off a lane that is not
   * draining, and a delivery that gave up WAITING contributes nothing but the
   * predecessor it was waiting on.
   *
   * The tail is dropped by whichever delivery is still holding it when it
   * settles, so an idle composer's next send starts SYNCHRONOUSLY: its payload
   * write leaves inside the Enter keydown rather than a microtask later. */
  const link: Promise<void> = Promise.all([
    ahead ?? Promise.resolve(),
    delivery.then(() => drained, () => drained),
  ]).then(() => undefined);
  const release = (): void => {
    if (tails.get(lane) === link) tails.delete(lane);
  };
  void link.then(release, release);
  tails.set(lane, link);
  return delivery;
}

/** The message a send actually delivers: the draft, then each uploaded file's
 *  remote path on its own line. The lane runs on the server, so the path that
 *  goes into the message is the SERVER path the upload came back with - a Mac
 *  path would name a file the lane cannot open. */
export function messageWithAttachments(draft: string, remotePaths: readonly string[]): string {
  const text = draft.trim();
  if (!remotePaths.length) return text;
  const listing = remotePaths.join('\n');
  return text ? `${text}\n${listing}` : listing;
}

/** Everything the send gate needs to know, stated as facts rather than
 *  handed over as a verdict, so the tests can pin each refusal to its cause. */
export interface SendFacts {
  /** Is there a PTY host at all? False in the browser harness. */
  tauri: boolean;
  /** Does the focused pane exist? */
  hasPane: boolean;
  /** Does that pane carry a composer at all? A chooser, a doc pane and a web
   *  pane are panes, and none of them is a lane. See `paneHasComposer` in
   *  types/estate, which is where the app already answers this question. */
  composer: boolean;
  /** Has that pane's lane attached (a PTY id is known)? */
  attached: boolean;
  /** Has the lane's attach process exited? */
  exited: boolean;
  /**
   * Has this seat's session been PROVEN gone on its own host?
   *
   * A receipt, never an inference: a sighted listing of that host that lacks the
   * name, or a point probe answering `running: false`. A host that did not
   * answer is blind, and blind is false here: silence is not absence, and a
   * blind host might be holding a perfectly live lane.
   *
   * Absent means nothing has been proven, which is why it is optional: a caller
   * that has no presence reader wired yet gets exactly today's behaviour rather
   * than a silent refusal.
   */
  sessionAbsent?: boolean;
  /**
   * Did the spawn FAIL, as against still being on its way?
   *
   * The two were indistinguishable here until `TerminalPane.paneBoot` was
   * exported: both read `attached: false`, so a permanently failed attach was
   * told "yet" forever. See `laneLife`'s note.
   */
  spawnFailed?: boolean;
  

  pressClosed?: boolean;
  /** An Antigravity lane whose bridge is not answering (lib/agyBridge): the one paused line, above every other clause. */
  agyPaused?: boolean;
  /** Is an upload still in flight? Sending now would reference a file that is
   *  not on the server yet. */
  uploading: boolean;
  /** Is there anything to send - a non-blank draft or a finished upload? */
  empty: boolean;
}

/**
 * The refusal for an empty draft, named rather than typed twice.
 *
 * It is the one refusal in this list that is not a fault: everything above it
 * is a broken lane the operator has to act on, while this one just means they
 * have not typed yet. The composer needs to tell the two apart to know whether
 * its placeholder should be a refusal or the design's own invitation - see the
 * placeholder in ComposerDock, which read `nothing to send` at rest because the
 * distinction did not exist.
 */
export const NOTHING_TO_SEND = 'nothing to send';
/** The send gate's word while an attachment is still crossing to the host. It
 *  stays the gate's reason (the Send tip reads it); the draft box never shows
 *  it, because the tray's tile carries a spinner for the same fact. */
export const STILL_UPLOADING = 'a file is still uploading';

/**
 * Null when sending would do something; otherwise the sentence the control
 * shows. Ordered from "there is no terminal anywhere" down to "you have not
 * typed anything", so the reason shown is always the one the operator can
 * actually act on.
 */
export function sendBlock(f: SendFacts): string | null {
  if (!f.tauri) return 'no PTY in the browser harness · SIMUX is a face, not a shell';
  if (!f.hasPane) return 'no pane to write to';
  /* AN ANTIGRAVITY LANE'S BRIDGE IS NOT ANSWERING (lib/agyBridge): its own one line, whatever else is true of the pane, so
   * the box and the send say the same calm words and nothing is sent. */
  if (f.agyPaused) return AGY_PAUSED_WORDS;
  /* ABOVE `attached`, and that order is the whole of a shipped regression. A
   * chooser and a doc pane are minted with `ptyId: ''` and nothing will ever
   * fill it in, so asking `attached` first answered every one of them with
   * "the lane has not attached yet" - a sentence that claims an attach is on
   * its way when none was ever started. `split` mints a chooser and focuses
   * it, so that was the ordinary state of the app. */
  if (!f.composer) return 'this pane is not a terminal · focus one to write';
  /* ABOVE `attached` AND ABOVE `exited`, and both halves of that order are
   * load-bearing.
   *
   * Above `attached` is what a proven absence has to outrank. A seat whose
   * session is gone has no PTY id either, so asking `attached` first answers
   * every one of them with "the lane has not attached yet" - a sentence that
   * promises an attach is on its way to a session that is not there. The dock
   * passes both facts (`ComposerDock` reads presence off the store and the boot
   * off the pane), so this clause is reachable in the shipped app.
   *
   * IT IS NOT THE MOUNT GATE. The gate is `Console.tsx`, which renders
   * `ComposerDock` only under `dockMounts(presence)` and therefore takes the
   * whole dock out of the tree the moment a seat stops being PRESENT: below
   * PRESENT there is no composer to refuse with. This clause is the BELT to
   * those braces and the frame it covers is real - presence can flip while a
   * dock is mounted (a cadence answer, an exit's re-probe) and React unmounts on
   * the NEXT render, so there is one frame in which a mounted dock is standing
   * over a seat that has just been proven gone. In that frame SEND refuses here,
   * with the sentence below, before the gate takes the surface away.
   *
   * (An older note here said the mount gate "is not built" and that nothing
   * stopped this dock mounting over an ABSENT seat. Both halves were true when
   * they were written and neither is now; `Console.tsx` cites this very clause
   * as its belt, and `tests/seatGate.test.tsx` pins the unmount.)
   *
   * Above `exited` is what keeps a proven absence from being described as a
   * connection fault. The exit clause below speaks about the ATTACH and offers
   * the reattach button, which is the right offer whenever the lane may still
   * be there. On a seat whose session is PROVEN gone that offer would send the
   * operator to press a control that cannot succeed, so the receipt outranks it
   * and names the absence instead. `starkdigital-sales` is the seat that bought
   * this order: it has no session on the estate host at all. The exit fires a
   * point probe (`TerminalPane`'s `reprobe`) and the answer is filed against
   * the seat. A host that did not answer proves nothing, so it keeps the exit
   * clause's own sentence, which claims nothing about the lane either way. */
  if (f.sessionAbsent) return 'this lane has no session on its host';
  if (f.spawnFailed) return 'the attach did not start';
  if (!f.attached) return 'the lane has not attached yet';
  

  if (f.exited) return 'this pane is not connected · press Attempt reattach';
  /* A PRESS COPY'S REAL LANE (ship BT, 19 Oct 2026, lib/pressCopy): the core attached it read only and refuses every
   * write to it, so the box says so quietly, as its placeholder, and Send sends nothing. Below every fault about the
   * lane itself, which is still the truer sentence while one stands, and above the empty draft, so the box shows it at
   * rest. */
  if (f.pressClosed) return PRESS_COPY_NOT_SENT;
  if (f.uploading) return STILL_UPLOADING;
  if (f.empty) return NOTHING_TO_SEND;
  return null;
}



export function draftPlaceholder(block: string | null, laneName?: string | null): string {
  if (block && block !== NOTHING_TO_SEND && block !== STILL_UPLOADING) return block;
  

  const name = laneName?.trim() ?? '';
  return name === '' ? 'Enter your message....' : `Message ${name}`;
}




/** live: the operator can type and the bytes reach a lane. pending: not yet, and
 *  waiting is the right action. unreachable: they cannot reach it through THIS
 *  pane, and whether the lane is alive is a separate question this fact cannot
 *  answer. dead: they cannot, and nothing done in this dock will change that.
 *
 *  UNREACHABLE IS THE FOURTH VALUE AND IT IS WHY THIS FILE CHANGED (REATTACH,
 *  2026-08-23). A pty transport that ends is evidence about the ATTACH: the
 *  local mosh process stopped, and it knows nothing about the tmux session on
 *  the far side. Folding that into `dead` is what let a band read
 *  `NO LIVE READ · LANE EXITED` over a lane that was verifiably running, which
 *  is the one class of sentence this app exists to refuse. Only the presence
 *  reader may answer `dead` for a lane, and it does so from a receipt. */
export type Life = 'live' | 'pending' | 'unreachable' | 'dead';

/** The life-bearing facts only. Deliberately a SUBSET of {@link SendFacts}: an
 *  upload in flight and an empty draft say nothing about whether a lane is
 *  there, so they are not offered here and cannot be mistaken for evidence. */
export interface LifeFacts {
  tauri: boolean;
  hasPane: boolean;
  composer: boolean;
  attached: boolean;
  exited: boolean;
  /**
   * This seat's presence on its OWN host, when a probe has answered.
   *
   * Only `'ABSENT'` changes anything here, and that is deliberate rather than
   * partial. ABSENT is the one receipt-proven death: a sighted listing that
   * lacks the name, or `running: false` from the lane host. BLIND is UNKNOWN and
   * may never be painted dead: a host that did not answer is holding seats that
   * might be perfectly alive, and reading silence as death is the estate's
   * oldest forbidden move. UNPROVEN is the state every launch begins in and says
   * nothing about anything.
   */
  presence?: 'UNPROVEN' | 'PRESENT' | 'ABSENT' | 'BLIND';
  /**
   * How the spawn went, from `TerminalPane.paneBoot`: null while it is still in
   * flight, `{ ok: false }` once it has failed.
   *
   * This is the reader the confession below asked for. Without it a failed spawn
   * and a spawn still starting are the same fact here, and the failed one is
   * told "yet" for the life of the window.
   */
  boot?: { ok: boolean } | null;
}

export interface LaneLife {
  /** live, pending or dead. TWO PAINTS FOR SIX WORDS: the paint follows this
   *  field and never the word beside it. */
  life: Life;
  /** The banner's state word. SEVEN, because seven different things are true: a
   *  lane that never existed, a pane that was never going to have one, a lane on
   *  its way, an attach that never started, an attach that has ended on evidence
   *  that says nothing about the lane, a pane whose attach has ended over a lane
   *  the reader proves is STILL THERE, and a session proven gone on a host that
   *  answered.
   *
   *  THE SEVENTH IS PANE UNREACHABLE (REATTACH, item 15, 2026-08-23). ATTACH
   *  ENDED and PANE UNREACHABLE are the same transport fact under two different
   *  presence readings, and they are separate words because only one of them
   *  may stand beside a lane the app knows is running. Neither is a claim about
   *  the lane's life; LANE GONE is the only word here that is, and only a
   *  receipt reaches it.
   *
   *  IT SAID FIVE while carrying six conditions, and the sixth wore a word that
   *  belonged to another fault: a failed spawn read NO LANE, which claims there
   *  is nothing there to attach to. The lane can be perfectly alive and the
   *  attach still fail - `mosh` missing from a Dock launch's PATH is the
   *  measured case, and the pane's own plaque names that binary. ATTACH FAILED
   *  says what was witnessed and nothing more; NO LANE is left to the state that
   *  really has no lane. */
  state:
    | 'NO AGENT' | 'NO COMPOSER' | 'ATTACHING' | 'ATTACH FAILED' | 'ATTACH ENDED'
    | 'PANE UNREACHABLE' | 'AGENT GONE'
    | null;
  /** WHY, and it is `sendBlock`'s own sentence rather than a paraphrase of it.
   *  Null only when the lane is live. */
  reason: string | null;
}

/**
 * Whether there is a lane to type into at all.
 *
 * The reason is taken from {@link sendBlock} rather than written again here, and
 * that is load bearing: those sentences are pinned by tests/composer.test.ts and
 * they are the sentences the SEND button already shows. Handing it
 * `uploading: false, empty: false` leaves only its first seven clauses reachable
 * - the harness, the pane, the pane kind, the proven absence, the failed spawn,
 * the attach and the exit - which are exactly the deadness clauses, so the
 * banner and the button can never drift into naming the same fault two
 * different ways.
 *
 * THE PANE KIND IS AN INPUT, and it is here because leaving it out shipped a
 * regression. `mkPane` gives every chooser, doc and web pane `ptyId: ''`, so
 * with only the four transport facts this function answered ATTACHING for all
 * of them - and `split` mints a chooser and focuses it, which made that the
 * app's most ordinary screen. `composer: false` is dead rather than pending,
 * because waiting is not the action: nothing about a doc pane is on its way.
 *
 * THE TWO CONFESSIONS THAT USED TO STAND HERE ARE CLOSED, and what closed them
 * is a reader in each case rather than a better guess:
 *   - a spawn that FAILED as against one still in flight. `TerminalPane` exports
 *     `paneBoot` beside `terminalExit`, so the two are separable and `boot`
 *     carries the answer. A failed spawn reads as failed, not as PENDING
 *     forever, and the pane fires a re-probe of its host on the way past.
 *   - whether the lane's tmux session exists on the host. `lib/presence` asks
 *     the seat's OWN host, and `presence` carries what it proved. The app used
 *     to fetch the very listing that proves a lane is gone and discard the name
 *     by design, through `freeWorkspaces`.
 *
 * AND THE SURFACE PASSES BOTH, which is a separate fact from the readers
 * existing and was false for a round. `ComposerDock` subscribes to the presence
 * evidence and reads `paneBoot` for its focused pane, so LANE GONE, ATTACH
 * FAILED and their two sentences are reachable in the shipped app rather than
 * only in this file's tests. A caller that passes neither still gets exactly the
 * behaviour it had - both fields are optional for that reason.
 *
 * WHAT IT STILL CANNOT SEE, recorded so nobody reads its `live` as a guarantee:
 * a session can die between a fresh proof and the mosh connect, and no
 * client-side machine can prevent that. What is guaranteed is that no live
 * surface is drawn that was not earned by a receipt, and a death in that gap
 * degrades to the exit plaque plus an immediate re-probe: a detected death,
 * never a lied-about one.
 *
 * BLIND IS NOT DEATH, and this function is one of the places that could most
 * easily make it so. A host that did not answer proves nothing at all, so it
 * changes nothing here; only ABSENT does.
 */
export function laneLife(f: LifeFacts): LaneLife {
  const sessionAbsent = f.presence === 'ABSENT';
  const spawnFailed = !!f.boot && !f.boot.ok;
  const reason = sendBlock({ ...f, sessionAbsent, spawnFailed, uploading: false, empty: false });
  if (reason === null) return { life: 'live', state: null, reason: null };
  /* Guarded by the clauses ABOVE it in `sendBlock` as well as by its own, so
   * the state word can never name a different fault from the reason beside it:
   * a doc pane in the browser harness is refused for the harness, and reads
   * NO LANE with the harness's sentence. */
  if (f.tauri && f.hasPane && !f.composer) {
    return { life: 'dead', state: 'NO COMPOSER', reason };
  }
  /* PROVEN GONE OUTRANKS THE EXIT, in the same order `sendBlock` refuses in.
   * An exit proves the attach ended; it never proves the lane died. When the
   * re-probe comes back `running: false` the stronger fact is the receipt, and
   * the word has to be the one that says a session is gone rather than the one
   * that says a process stopped. */
  if (sessionAbsent) return { life: 'dead', state: 'AGENT GONE', reason };
  

  if (f.exited) {
    return {
      life: 'unreachable',
      state: f.presence === 'PRESENT' ? 'PANE UNREACHABLE' : 'ATTACH ENDED',
      reason,
    };
  }
  /* A spawn that has failed is not on its way, and telling the operator to wait
   * for it is the PENDING-forever defect this reader exists to close.
   *
   * ITS OWN WORD, because the fault is its own. This branch answered NO LANE,
   * which asserts there is no lane there - and the comment right above it says
   * the opposite of that: the thing that was witnessed is a spawn that did not
   * start, and the lane on the far side may be sitting there perfectly alive
   * (the measured cause is `mosh` missing from a Dock launch's PATH, which is a
   * fact about this Mac). The sentence beside it has always been `the attach did
   * not start`; now the word agrees with it. */
  if (spawnFailed) return { life: 'dead', state: 'ATTACH FAILED', reason };
  // A lane on its way is the one non-fault in this list, and it gets its own
  // paint. It must never be drawn as death: reopening a pane that is still
  // spawning is the operator undoing work that was about to succeed.
  if (f.tauri && f.hasPane && !f.attached) {
    return { life: 'pending', state: 'ATTACHING', reason };
  }
  return { life: 'dead', state: 'NO AGENT', reason };
}




/**
 * The hard ceiling on the settle window, from the band keying to a lane until
 * its absences may be drawn regardless of what has landed.
 *
 * THE BELT THAT PROVES THE WINDOW ENDS. Every ordinary window closes earlier
 * through {@link bandSettled}'s knowledge arms: the first scan of the grid, a
 * spawn that failed, a run that exited, a proven absence, or a band whose
 * runtime will never be scanned. This clock exists for whatever those arms
 * cannot see: a host that never answers, a spawn failure recorded against a
 * pane the dock is not reading. A band that held its tongue forever would be
 * far worse than one that spoke early; four seconds is the estate's own
 * rhythm for bridging an unproven read (RELAY_GRACE_MS in lib/veil), and the
 * same figure is deliberately reused rather than a new one invented.
 */
export const SETTLE_MAX_MS = 4_000;

/**
 * The lane-level ceiling on a RUN of settle windows, from the FIRST
 * suppression of the run (r17 finding P2-2, REBIRTHBOUND).
 *
 * Each arrival generation gets its own {@link SETTLE_MAX_MS} window, which is
 * r16 P2-1's law: a rebirth may not inherit a spent deadline. But a window
 * per generation is unbounded when the generations themselves churn: a lane
 * thrashing through death and reattach cycles re-armed the clock before
 * every deadline, and a 23.94 second adversarial probe never saw NO LANE
 * ATTACHED. However many generations churn, the lane's absence suppression
 * now ends within this bound from the first window of the run.
 *
 * THE RUN ENDS ONLY ON KNOWLEDGE - a read, a fault, a proven end - never on
 * the belt itself: a run that reset when its own ceiling fired would hand
 * the next churn tick a fresh ceiling, which is the unbounded clock again
 * with one more step. After a knowledge settle the next suppression run
 * starts fresh, so an honest lane that settled cleanly and rebirths an hour
 * later still holds its full window.
 *
 * Three windows: two honest generations can complete in sequence before the
 * ceiling speaks over a third, and endless churn is bounded at twelve
 * seconds, which is the longest the operator can be shown a silent band
 * about a lane that keeps almost arriving.
 */
export const SETTLE_CEILING_MS = 3 * SETTLE_MAX_MS;

/** The facts {@link bandSettled} rules on. Every field is a fact the dock
 *  already holds; nothing is asked twice. */
export interface SettleFacts {
  /** Outside Tauri nothing will ever attach, so everything is knowable now. */
  harness: boolean;
  /** The band pane's grid has been read at least once (`paneScan` non-null).
   *  The first read is the moment the screen's absences become knowable. */
  read: boolean;
  /** The band has a PTY at all. */
  attached: boolean;
  /** The seat's runtime has a chrome scanner. An attached band whose runtime
   *  is never scanned (a Shell seat) has nothing more to wait for: no read is
   *  coming, and saying so is not a claim about a screen nobody has seen. */
  scannable: boolean;
  /** Some lane terminal in this window is still waiting for its spawn to
   *  answer: a pane with the lane target and no PTY id whose boot has not
   *  failed. While one is genuinely on its way, the window is assembling. */
  arriving: boolean;
  

  fault: boolean;
  /** The attach-time proof says the run in this pane ENDED (lib/runtimeExit).
   *  A finished run's pane may never render again, so no read is coming and
   *  the screen's absences are knowable now. */
  ended: boolean;
  /** {@link SETTLE_MAX_MS} has elapsed since this lane keyed the band. */
  deadline: boolean;
}

/**
 * Is the settle window over, so the band's honest absences may be drawn?
 *
 * PURE, one boolean of seven facts, so the whole law fits in a fixture. The
 * dock computes the facts, tests/settleWindow.test.tsx drives the surface,
 * and tests/composer.test.ts pins the arithmetic.
 */
export function bandSettled(f: SettleFacts): boolean {
  if (f.harness || f.fault || f.deadline) return true;
  if (f.read || f.ended) return true;
  if (f.attached && !f.scannable) return true;
  /* Attached and scannable but unread: the first look is coming (the scanner
   * arms on bind and reads at once), so the window holds for it. Unattached:
   * the window holds only while something is genuinely arriving. */
  if (f.attached) return false;
  return !f.arriving;
}




let composerArea: HTMLTextAreaElement | null = null;

/** The dock's draft box, handed in on mount and back out (null) on unmount so
 *  a torn-down dock can never be focused.
 *
 *  AT MOST ONE BOX, and since the composer cutover of 2026-08-17 sometimes NONE:
 *  a Claude Code lane's typing goes to the TUI's own composer inside the card,
 *  so the dock renders no draft box over it and hands null in
 *  (baton/COMPOSER-CUTOVER-decision.md). This line used to read "One box,
 *  because the app has one composer", and the registration that went with it ran
 *  once on mount; a dock that kept it would leave `focusComposer` answering true
 *  for the DETACHED textarea of the seat the operator left. */
export function trackComposerArea(el: HTMLTextAreaElement | null): void {
  composerArea = el;
}

/** Is this element the dock's draft box? The way back to the chat asks (lib/shortcuts): every other text field keeps
 *  its own Escape, and the message box is the one field Escape leaves for the chat from. */
export function isComposerArea(el: unknown): boolean {
  return composerArea !== null && el === composerArea;
}

/**
 * Put the caret in the composer's draft box, if there is one to put it in.
 *
 * False when there is no box or the box is disabled - a dead lane's composer
 * is deliberately not focusable ("the cursor is just kind of floating in the
 * middle of nowhere" was the readonly failure), and stealing focus to a
 * control that cannot take it would just blur the terminal for nothing.
 *
 * `preventScroll` is load-bearing: the return happens on wheel as well as on
 * click, and a focus that scrolled the composer into view would yank the
 * viewport mid-gesture. The composer dock is pinned on screen anyway, so
 * nothing is lost by never scrolling to it.
 */
export function focusComposer(): boolean {
  /* ONE BOX TO A LANE (lib/oneBox): while the message box is away, the way back to it lands on what stands in for it,
   * or nowhere; never on a box he cannot see. */
  if (composerAway) {
    const standIn = composerStandIn;
    if (standIn === null || !standIn.isConnected || (standIn as HTMLButtonElement).disabled === true) return false;
    if (typeof document !== 'undefined' && document.activeElement !== standIn) standIn.focus({ preventScroll: true });
    return true;
  }
  const area = composerArea;
  if (!area || area.disabled) return false;
  if (typeof document !== 'undefined' && document.activeElement === area) return true;
  area.focus({ preventScroll: true });
  return true;
}

/* ONE BOX TO A LANE ON SCREEN (lib/oneBox; 17 Oct 2026). While something on the stage holds the keyboard for the lane
 * in front (the page's chat open beside its page, an email sheet's Send it), the dock's message box steps out of the
 * way and says so here (`setComposerAway`), and the thing that holds the keyboard hands itself in as the stand in. */
let composerAway = false;
let composerStandIn: HTMLElement | null = null;

/** The dock's message box has stepped out of the way (true) or is the one box again (false). */
export function setComposerAway(away: boolean): void {
  composerAway = away;
}

/** Is the dock's message box away now? */
export function isComposerAway(): boolean {
  return composerAway;
}

/** What stands in for the message box while it is away: the page chat's box, or an email sheet's Send it. */
export function trackComposerStandIn(el: HTMLElement): void {
  composerStandIn = el;
}

/** Handed back on unmount; only the stand in that is still the current one is let go. */
export function releaseComposerStandIn(el: HTMLElement): void {
  if (composerStandIn === el) composerStandIn = null;
}

/**
 * Does a completed pointer gesture in a terminal hand the caret back?
 *
 * No whenever the gesture left a selection standing, in either selection
 * model: xterm's own (a range in its buffer, painted on canvas, invisible to
 * the DOM) or the document's (a plaque or a notice inside the pane). A drag
 * that selected is a copy in progress - the keyboard stays where it is so
 * that the cmd+C which follows still reads as "copy the focused terminal's
 * selection" - and moving focus under it would make copying output
 * impossible, which is the one cost this feature may never charge.
 *
 * Asked at MOUSEUP time, never at mousedown or click: the drag has to finish
 * before anyone can know whether it selected.
 */
export function caretReturns(xtermSelection: string, domSelection: string): boolean {
  return xtermSelection === '' && domSelection === '';
}

/** The kinds of input a caret types in. A checkbox or a button holds no words, so it keeps nothing. */
const TYPED_INPUTS = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number']);



export function keepsOwnCaret(el: Element | null): boolean {
  if (el === null || el.classList.contains('xterm-helper-textarea') || isComposerArea(el)) return false;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') return TYPED_INPUTS.has((el as HTMLInputElement).type);
  return (el as HTMLElement).isContentEditable === true || el.getAttribute('role') === 'textbox';
}
