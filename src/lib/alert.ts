


import { raiseNotice, resolveNotice, type NoticeDoor } from './notices';
import { plainFaultText } from './wireFault';

export interface OperatorFailure {
  /** Monotonic, so React keys are stable across re-renders. */
  id: number;
  /** One line, in the app's voice, naming the thing that actually failed. */
  headline: string;
  /** The underlying message, verbatim. Never rewritten, never trimmed to fit. */
  detail?: string;
  /**
   * A CONDITION rather than an event: it is true for as long as it is on
   * screen, so it carries no dismiss control and the operator cannot clear it.
   *
   * "estate.json cannot be saved" is the case this exists for. A dismissible
   * card for a condition that outlives the click is a failure the operator was
   * allowed to forget, which is the same lie as never showing it.
   *
   * The corollary, and the one this app got wrong (R10-P1-4): if the operator
   * cannot clear it, then whoever raised it MUST, the moment the condition
   * stops being true. A sticky card is a live claim about the world, so a
   * fault that has since recovered is now a false alarm the operator has no
   * way to silence, which is its own defect and not a smaller one. Raise it
   * with {@link reportFailure}, keep the returned object, and retract it with
   * {@link retractFailure} the moment the thing works again.
   */
  sticky?: true;
  /**
   * The neutral register: this card is a fact, not a fault. `FailureAlert`
   * drops the fault edge for it and announces it politely rather than
   * assertively. Never sticky, because a fact that has happened is an event
   * and the operator may always dismiss an event. Only {@link reportNotice}
   * sets it.
   */
  notice?: true;
}

type Sub = (failure: OperatorFailure) => void;
type Retraction = (id: number) => void;

const subs = new Set<Sub>();
const retractions = new Set<Retraction>();
let seq = 0;

/** Failures announced while nothing was listening yet.
 *
 * Persistence is read BEFORE the first paint, which is the whole point of
 * reading it there, so a failed estate read happens while `FailureAlert` does
 * not exist. Announcing into an empty subscriber set would be a report nobody
 * can ever see, which is indistinguishable from swallowing it. Held here and
 * handed to the first subscriber instead. */
const latched: OperatorFailure[] = [];
/** Bounded: a boot that fails many times must not grow without limit. */
const LATCH_LIMIT = 8;

/** Announce a failure. Returns what was announced, for tests and for callers
 *  that want to log the same object they showed. */
export function reportFailure(
  headline: string,
  detail?: string,
  sticky?: true,
  resolvedText?: string,
): OperatorFailure {
  /* THE CORE'S WIRE GATE SPOKE (lib/wireFault): a headline or detail that opens with its words reads as the plain line. */
  const failure: OperatorFailure = {
    id: nextId(),
    headline: plainFaultText(headline),
    detail: (detail && plainFaultText(detail)) || undefined,
  };
  if (sticky) failure.sticky = sticky;
  return announce(failure, resolvedText);
}

/**
 * Announce a neutral notice: a fact the operator asked for and got, through
 * the one channel that outlives a closed overlay. Same delivery, same latch,
 * same dismiss lifecycle as a failure; the card just does not read as one.
 * No sticky parameter on purpose, per the field's own note.
 */
export function reportNotice(headline: string, detail?: string, open?: NoticeDoor): OperatorFailure {
  return announce({
    id: nextId(), headline: plainFaultText(headline), detail: (detail && plainFaultText(detail)) || undefined, notice: true,
  }, undefined, open);
}

function nextId(): number {
  seq += 1;
  return seq;
}

/** Which notice line each card became, so a retraction by id reaches it. */
const noticeKeys = new Map<number, string>();

/** The notice line a card belongs to. Keyed by register and headline, never by
 *  id: the same failure from five lanes is one line with a count of five. */
export function noticeKeyFor(card: Pick<OperatorFailure, 'headline' | 'notice'>): string {
  return `${card.notice ? 'info' : 'problem'}:${card.headline}`;
}

/** One delivery path for both registers, so the boot latch cannot fork.
 *
 * EVERY CARD ALSO BECOMES A LINE IN THE NOTICE AREA (lib/notices), which is
 * the one surface that draws them since 2026-09-24. The subscription below is
 * kept for everything that listens without drawing (logs, tests). */
function announce(card: OperatorFailure, resolvedText?: string, open?: NoticeDoor): OperatorFailure {
  const key = noticeKeyFor(card);
  noticeKeys.set(card.id, key);
  raiseNotice({
    key,
    text: card.headline,
    tone: card.notice ? 'info' : 'problem',
    persistent: card.sticky === true,
    source: `card-${card.id}`,
    detail: card.detail,
    resolvedText,
    ...(open ? { open } : {}),
  });
  if (subs.size === 0) {
    latched.push(card);
    if (latched.length > LATCH_LIMIT) latched.shift();
  } else {
    subs.forEach((cb) => cb(card));
  }
  return card;
}

/**
 * Take back a failure that has stopped being true.
 *
 * Only the caller that raised it can know that, which is why this takes the id
 * `reportFailure` returned rather than a headline: a condition is retracted by
 * the code that owns the condition, never by a string match.
 *
 * A failure still sitting in the backlog is dropped outright. Replaying a fault
 * that has already recovered would put a card on screen that was false before
 * it was ever drawn.
 */
export function retractFailure(id: number): void {
  const key = noticeKeys.get(id);
  if (key !== undefined) {
    noticeKeys.delete(id);
    resolveNotice(key, `card-${id}`);
  }
  const at = latched.findIndex((f) => f.id === id);
  if (at >= 0) latched.splice(at, 1);
  retractions.forEach((cb) => cb(id));
}

/** Returns its own unsubscribe. Anything announced before the first subscriber
 *  arrived is delivered to it immediately, then cleared: a replay, not a log.
 *
 *  `onRetract` is optional so a listener that only wants to log failures does
 *  not have to care; the surface that DRAWS them does, because a card nobody
 *  can dismiss has to be taken down by the code that put it up. */
export function subscribeFailures(cb: Sub, onRetract?: Retraction): () => void {
  subs.add(cb);
  if (onRetract) retractions.add(onRetract);
  const backlog = latched.splice(0, latched.length);
  backlog.forEach((failure) => cb(failure));
  return () => {
    subs.delete(cb);
    if (onRetract) retractions.delete(onRetract);
  };
}

/** Pull the operator-facing sentence out of whatever was thrown. Tauri rejects
 *  a command with the bare `String` the Rust side returned, so a non-Error is
 *  the common case, not the exception. */
export function failureText(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string' && message.length > 0) return message;
  }
  return String(err);
}
