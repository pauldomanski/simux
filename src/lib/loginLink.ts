



/** The command typed at the lane's composer. Bare, never with an argument. */
export const LOGIN_COMMAND = '/login';

/** How long after `/login` went out the screen may take to show the link.
 *  Past it the plan ends with a sentence naming what it saw instead. Twenty
 *  seconds is generous for a picker and a URL that appear within a second of
 *  each other on the captures; the cost of waiting is only that a refused
 *  screen is reported later. */
export const LOGIN_LINK_WINDOW_MS = 20_000;

/** The hosts a sign in link may name, EXACTLY. `claude.com` is what 2.1.245
 *  prints; `claude.ai` is what the estate expected. A subdomain, a suffix
 *  (`claude.com.evil`) or a userinfo trick (`claude.com@evil`) all parse to
 *  another hostname and are refused by the comparison, not by a regex. */
export const LOGIN_LINK_HOSTS: readonly string[] = ['claude.com', 'claude.ai'];

/** The sentence the CLI prints above the URL, matched on either clause so a
 *  narrow pane that wraps it between the two still anchors. */
const LINK_ANCHOR = /Browser didn't open\?|Use the url below/;

/** The method picker's header, measured on both captures. */
const PICKER_HEAD = /Select login method:/;

/** The subscription row: an optional caret, a printed digit, the row's own
 *  words. The digit is captured because it is the key; a row without one
 *  does not match and the picker reads as unpressable. */
const SUBSCRIPTION_ROW = /^\s*(?:❯\s+)?(\d+)\.\s+Claude account with subscription\b/;

/** The CLI's paste prompt, which is what stands after the URL. Read only to
 *  name the screen in a timeout sentence; nothing is typed at it. */
const PASTE_PROMPT = /Paste code here if prompted/;




export interface LoginMethodRead {
  /** The digit the dialog printed beside the subscription row, which is the
   *  one key this app may press into it. */
  digit: string;
  /** The row the digit was read off, verbatim, for the record. */
  row: string;
}

/**
 * Read the `Select login method:` picker off a viewport, or null when this
 * screen is not that picker or its subscription row prints no digit.
 *
 * Both conditions are the reader's, deliberately. A screen that mentions the
 * header in someone's prose but lists no numbered subscription row is not a
 * dialog this app may press keys into, and a picker that lists the row with no
 * number beside it offers no key this app is allowed to send.
 */
export function readLoginMethodPicker(lines: readonly string[]): LoginMethodRead | null {
  if (!lines.some((l) => PICKER_HEAD.test(l))) return null;
  for (const line of lines) {
    const m = SUBSCRIPTION_ROW.exec(line);
    if (m) return { digit: m[1], row: line.trim() };
  }
  return null;
}

/**
 * Read the sign in URL off a viewport, reassembled across the rows the CLI
 * wrapped it over, or null when no link this app trusts is on screen.
 *
 * THE ANCHOR COMES FIRST. The URL is looked for only BELOW the CLI's own
 * `Browser didn't open?` sentence, so a link somebody pasted into the
 * conversation above a composer is never read as the CLI's. After the anchor,
 * blank rows are skipped, the first inked row must begin with `https://`, and
 * every following row that is inked and carries no whitespace is a
 * continuation: that is exactly the shape of Ink's hard wrap on the 100 column
 * capture (rows cut at the width, no hyphen, no space) and of xterm's own soft
 * wrap. The join stops at the first blank row or the first row with a space in
 * it, which on both captures is the blank row before `Paste code here`.
 *
 * THEN IT IS PARSED, NOT PATTERN MATCHED. `new URL` decides what the hostname
 * is, and the hostname must be one of {@link LOGIN_LINK_HOSTS} exactly, over
 * `https:`. Anything else answers null, whatever it looked like on screen.
 */
export function readLoginLink(lines: readonly string[]): string | null {
  const anchor = lines.findIndex((l) => LINK_ANCHOR.test(l));
  if (anchor < 0) return null;
  let i = anchor + 1;
  while (i < lines.length && lines[i].trim() === '') i += 1;
  if (i >= lines.length) return null;
  const first = lines[i].trim();
  if (!first.startsWith('https://') || /\s/.test(first)) return null;
  let joined = first;
  for (i += 1; i < lines.length; i += 1) {
    const row = lines[i].trim();
    if (row === '' || /\s/.test(row)) break;
    joined += row;
  }
  return trustedLoginLink(joined) ? joined : null;
}

/** Is this string an `https://` URL on one of the exact hosts the CLI's sign
 *  in uses? Exported so the handoff can refuse the same way the reader does,
 *  and so a test can pin the lookalikes by name. */
export function trustedLoginLink(candidate: string): boolean {
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && LOGIN_LINK_HOSTS.includes(url.hostname);
}

/** WHICH OF THE CLI'S OWN SIGN IN SCREENS IS STANDING, in the order the sign
 *  in moves through them. `none` is every other screen. */
export type LoginScreen = 'none' | 'picker' | 'link' | 'code';

/**
 * Read the sign in screen off a viewport.
 *
 * WHY THIS EXISTS (Codex's read of 12b5000, refusal 4). After a link is copied
 * the CLI stands on its own `Paste code here` prompt, and picking a different
 * account is the natural correction for a wrong pick. That screen has no
 * composer box, so the chrome scanner refuses it and reads `unknown` with no
 * dialog: nothing in a ChromeScan says "a sign in is open here". This app put
 * those screens on the lane, so it can recognise them by the CLI's own words,
 * and lib/loginHandoff refuses a new account over one rather than typing
 * `/login` into a code field.
 *
 * The order is the sign in's own and is shared with {@link
 * describeLoginScreen} so the two can never disagree about which screen is
 * standing: the picker draws first, the link replaces it, and the paste prompt
 * stands under the link and outlives it.
 */
export function readLoginScreen(lines: readonly string[]): LoginScreen {
  if (lines.some((l) => PICKER_HEAD.test(l))) return 'picker';
  if (lines.some((l) => LINK_ANCHOR.test(l))) return 'link';
  if (lines.some((l) => PASTE_PROMPT.test(l))) return 'code';
  return 'none';
}



export function describeLoginScreen(lines: readonly string[]): string {
  switch (readLoginScreen(lines)) {
    case 'picker':
      return readLoginMethodPicker(lines)
        ? 'the login method picker still open'
        : 'a login method picker with no numbered subscription row';
    case 'link':
      return 'the sign in prompt without a link this app could read';
    case 'code':
      return 'the paste prompt with no link above it';
    default:
      return 'no sign in screen';
  }
}

/* ------------------------------------------------------------------------ */
/* The plan registry: one armed sign in per pane, driven by the scan seam.    */
/* ------------------------------------------------------------------------ */

/** How one plan ended. Every plan ends in exactly one of these. */
export type LoginLinkEnd =
  /** The link was read off the lane's screen. It is not yet on the clipboard:
   *  that is the handoff's act, after this answer. */
  | { kind: 'link'; url: string }
  /** The window ran out with no link. `saw` names the screen, in words. */
  | { kind: 'timeout'; saw: string }
  /** The pane was torn down, or a newer sign in replaced this one. Silent. */
  | { kind: 'torn' };

interface LoginPlan {
  seat: string;
  armedAt: number;
  

  pressed: boolean;
  /** What the last scanned frame showed, in words, so a plan that expires on a
   *  clock rather than on a scan can still name what it saw. */
  saw: string;
}

const plans = new Map<string, LoginPlan>();
const waiters = new Map<string, ((end: LoginLinkEnd) => void)[]>();
/* THE PANE'S CLAIM: the seat one hand off is running for, held from BEFORE its
 * first byte until its last card. The plan registry below cannot answer that
 * question, and its gap is where Codex's refusal 3 lived: a plan is armed
 * AFTER the delivery, so a second pick landing during the first delivery saw
 * no plan, sent a second `/login`, and replaced the first plan with one that
 * ended `torn` and said nothing. One name for the whole of a hand off's life
 * closes it. See lib/loginHandoff, which is the only claimant. */
const claims = new Map<string, string>();
/* WHAT THE PANE'S LAST SCAN SAW OF A SIGN IN, noted every tick by
 * {@link runLoginLink} whether or not anything is armed. The pane is the only
 * place these screens appear and the scan seam is the only reader of its
 * viewport, so this is where a gate that runs on a PRESS (lib/loginHandoff)
 * can learn that a sign in is already standing. Absent is `none`. */
const screens = new Map<string, LoginScreen>();
/* THE TEARDOWN FENCE, lib/modelPick's own (r16 finding P2-2), for the same
 * race: the handoff arms in the continuation of an asynchronous delivery, so a
 * pane torn down between the click and the arm would get a plan back with no
 * scanner left to expire it. Every clear moves the generation; an arm
 * presenting a stale fence is refused. */
const generations = new Map<string, number>();

function settle(ptyId: string, end: LoginLinkEnd): void {
  plans.delete(ptyId);
  const list = waiters.get(ptyId);
  if (!list) return;
  waiters.delete(ptyId);
  for (const resolve of list) resolve(end);
}

/** Take this pane for a hand off, or answer false because one is already
 *  running on it. Taken before the first byte, released when the hand off
 *  ends, whichever way it ends. */
export function claimLoginLink(ptyId: string, seat: string): boolean {
  if (!ptyId || claims.has(ptyId)) return false;
  claims.set(ptyId, seat);
  return true;
}

/** The seat a hand off is running for on this pane, or null. */
export function loginLinkClaim(ptyId: string): string | null {
  return (ptyId && claims.get(ptyId)) || null;
}

/** The hand off ended. The next pick may take the pane. */
export function releaseLoginLink(ptyId: string): void {
  claims.delete(ptyId);
}

/** The fence for a sign in about to start its delivery: taken before the
 *  write, presented at the arm. */
export function loginLinkFence(ptyId: string): number {
  return generations.get(ptyId) ?? 0;
}

/** Arm the scan for this pane.
 *
 *  A newer arm still replaces the old plan and ends its waits `torn`, and that
 *  is now the TEARDOWN path only: a second pick can no longer reach this
 *  function while a hand off is running, because the claim above refuses it
 *  before any byte goes out (Codex's read of 12b5000, refusal 3). Replacing a
 *  plan silently was the mechanism that left a pick with no word at all. */
export function armLoginLink(ptyId: string, seat: string, now = Date.now(), fence?: number): void {
  if (!ptyId) return;
  if (fence !== undefined && fence !== loginLinkFence(ptyId)) return;
  settle(ptyId, { kind: 'torn' });
  plans.set(ptyId, { seat, armedAt: now, pressed: false, saw: 'no sign in screen' });
}

/** The pane died or rebound: whatever was planned for it is over, and the
 *  generation moves so a pending arm cannot bring it back. The screen note
 *  goes with it, because a dead pane is showing nothing. */
export function clearLoginLink(ptyId: string): void {
  settle(ptyId, { kind: 'torn' });
  screens.delete(ptyId);
  if (ptyId) generations.set(ptyId, (generations.get(ptyId) ?? 0) + 1);
}

/** Note what this pane's viewport shows of a sign in. Called on every scan
 *  tick, armed or not, because the screen outlives the plan: the paste prompt
 *  is still there long after the link was copied. */
export function noteLoginScreen(ptyId: string, lines: readonly string[]): void {
  if (!ptyId) return;
  const screen = readLoginScreen(lines);
  if (screen === 'none') screens.delete(ptyId);
  else screens.set(ptyId, screen);
}

/** The sign in screen this pane's last scan saw, or `none`. */
export function loginScreenOn(ptyId: string): LoginScreen {
  return (ptyId && screens.get(ptyId)) || 'none';
}

/** Is a sign in armed on this pane right now? */
export function loginLinkArmed(ptyId: string): boolean {
  return plans.has(ptyId);
}

/** Wait for the plan on this pane to end, whichever way. With no plan there
 *  is nothing to wait for and the answer is `torn` at once. */
export function loginLinkSettled(ptyId: string): Promise<LoginLinkEnd> {
  if (!ptyId || !plans.has(ptyId)) return Promise.resolve({ kind: 'torn' });
  return new Promise<LoginLinkEnd>((resolve) => {
    const list = waiters.get(ptyId) ?? [];
    list.push(resolve);
    waiters.set(ptyId, list);
  });
}



export function expireLoginLink(ptyId: string): void {
  const plan = plans.get(ptyId);
  if (!plan) return;
  settle(ptyId, { kind: 'timeout', saw: plan.saw });
}

export interface LoginLinkStep {
  /** The one key to type into the pane this tick, or null. Only ever the
   *  digit the method picker printed beside its subscription row. */
  key: string | null;
}

const NO_STEP: LoginLinkStep = { key: null };

/**
 * One scan tick against the plan registry, with the viewport just read. At
 * most ONE key, and only the printed digit.
 *
 * The order is the sign in's own. The window is checked first so no key can
 * go out past it. Then the link: once it is on screen the plan ends `link`
 * whatever else the frame shows. Then the picker: its digit is pressed once
 * and never again. A frame with none of those is waited out.
 */
export function runLoginLink(ptyId: string, lines: readonly string[], now = Date.now()): LoginLinkStep {
  /* NOTED FIRST, AND WITHOUT A PLAN. The screens outlive the hand off that
   * caused them, and the gate that needs to know they are standing runs on a
   * later press. See {@link noteLoginScreen}. */
  noteLoginScreen(ptyId, lines);
  const plan = ptyId ? plans.get(ptyId) : undefined;
  if (!plan) return NO_STEP;
  plan.saw = describeLoginScreen(lines);
  if (now - plan.armedAt > LOGIN_LINK_WINDOW_MS) {
    settle(ptyId, { kind: 'timeout', saw: plan.saw });
    return NO_STEP;
  }
  const url = readLoginLink(lines);
  if (url !== null) {
    settle(ptyId, { kind: 'link', url });
    return NO_STEP;
  }
  if (plan.pressed) return NO_STEP;
  const picker = readLoginMethodPicker(lines);
  if (!picker) return NO_STEP;
  plan.pressed = true;
  return { key: picker.digit };
}

/** Test seam. */
export function resetLoginLinksForTest(): void {
  plans.clear();
  waiters.clear();
  generations.clear();
  claims.clear();
  screens.clear();
}
