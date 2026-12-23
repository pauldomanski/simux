/* Every string the seats screens show (DESIGN.md S10, S11, S11b, S12 and the
 * recovery catalogue), word for word. A string the design lacked was written
 * for these screens and added to the design's own screen in the same commit.
 *
 * A machine is named two ways: `place` is the words after "on" in a running
 * sentence ("this Mac", or the server's name), and `name` is how a title or a
 * sentence's subject calls it ("This Mac", or the server's name). A sentence
 * says "on this Mac" only on This Mac.
 */

import type { SignInFault } from './signin';

export type Provider = 'claude' | 'codex';

export interface MachineWords {
  /** "This Mac", or the server's name. */
  name: string;
  /** "this Mac", or the server's name, for the middle of a sentence. */
  place: string;
  local: boolean;
}

export function providerName(provider: Provider): string {
  return provider === 'claude' ? 'Claude' : 'Codex';
}

export function toolName(provider: Provider): string {
  return provider === 'claude' ? 'Claude Code' : 'Codex';
}

/* ---------- S10 ---------- */

export const ADD_TITLE = 'Sign in to Claude or Codex';
export const addBody = (m: MachineWords): string =>
  `Your agents use your own subscription. Sign in once, and every agent on ${m.place} can use it.`;
export const CLAUDE_CARD = 'Claude Pro or Max, or an Anthropic Console account.';
export const CODEX_CARD = 'A ChatGPT plan that includes Codex.';
export const INSTALL_CODEX_FIRST = 'Install Codex first';
export const INSTALL_CLAUDE_FIRST = 'Install Claude Code first';
export const CHECKING_FOR_CODEX = 'Checking for Codex';
export const COULD_NOT_CHECK_CODEX = "SIMUX couldn't check for Codex";
export const SEAT_PANEL = 'SIMUX calls each sign in an account. Agents on an account share its usage limits, and each agent keeps the '
  + 'account it was added with.';
export const PAY_QUESTION = 'How do you pay for Claude?';
export const PAY_SUBSCRIPTION = 'Claude Pro or Max';
export const PAY_CONSOLE = 'Anthropic Console';
export const MACHINE_LABEL = 'MACHINE';
export const signInLabel = (provider: Provider): string => `SIGN IN TO ${providerName(provider).toUpperCase()}`;
export const alreadySignedIn = (m: MachineWords): string =>
  `You're already signed in to Claude Code on ${m.place}. SIMUX keeps a separate sign in, made through Claude Code's own, so it can show this account's usage; `
  + "your existing sign in doesn't change.";
export const NO_MACHINE = 'Add a machine first. An account signs in on a machine.';
export const MAKING_SEAT = 'Making a new account';
export const seatNotMade = (m: MachineWords): string => `SIMUX couldn't make a new account on ${m.place}.`;
export const toolMissing = (provider: Provider, m: MachineWords): string =>
  `${toolName(provider)} isn't installed on ${m.place}.`;
/** S11's isolation sentence, worded per machine. */
export const cannotSeparate = (provider: Provider, m: MachineWords): string =>
  `This version of ${toolName(provider)} can't keep separate sign ins on ${m.place}.`;
export const updateLabel = (provider: Provider): string => `UPDATE ${toolName(provider).toUpperCase()}`;

/* ---------- S11 ---------- */

export const macTitle = (provider: Provider): string =>
  `Finish signing in to ${providerName(provider)} in your browser`;
export const macBody = (provider: Provider): string => (provider === 'claude'
  ? "Your browser opened Claude's sign in page. Sign in there, then come back here."
  : 'Your browser opened the ChatGPT sign in page. Sign in there, then come back here.');


export const mailCodeHeadsUp = (provider: Provider): string => (provider === 'claude'
  ? 'Claude may first email you a code to confirm it is you, so keep your mail open.'
  : 'ChatGPT may first email you a code to confirm it is you, so keep your mail open.');
export const waitingLine = (elapsed: string): string => `Waiting for you to sign in · ${elapsed}`;
export const OPENING_SIGN_IN = 'Opening the sign in';
export const SHOW_TERMINAL = 'Show terminal';
export const HIDE_TERMINAL = 'Hide terminal';
export const terminalSentence = (m: MachineWords): string =>
  `This is the sign in running on ${m.place}. SIMUX doesn't see or save what you type here.`;
export const LINK_COPIED = 'Copied the link.';
export const CODE_COPIED = 'Copied the code.';
export const BROWSER_DID_NOT_OPEN = "Your browser didn't open.";

/* ---------- S11b ---------- */

export const serverTitle = (provider: Provider, m: MachineWords): string =>
  `Sign in to ${providerName(provider)} for ${m.name}`;
export const serverBody = (provider: Provider, m: MachineWords): string => (provider === 'claude'
  ? `Claude Code runs on ${m.name}, so you sign in in your browser and paste a code back here.`
  : `Codex runs on ${m.name}, so you sign in in your browser with a one time code.`);
export const CODE_LABEL = 'CODE';
export const CODE_HINT = 'The code Claude shows after you sign in.';
export const deviceLine = (address: string): string => `Go to ${address} and enter this code:`;
export const gettingLink = (m: MachineWords): string => `Getting the sign in link from ${m.name}`;
export const gettingCode = (m: MachineWords): string => `Getting a code from ${m.name}`;
export const CHECKING_CODE = 'Checking the code';

/* ---------- S12 ---------- */

export const readyTitle = (email: string): string => `Signed in as ${email}.`;
export const planLine = (plan: string): string => `Plan: ${plan}`;
export const USAGE_LABEL = 'Usage:';
export const USAGE_CHECKING = 'Usage: checking.';
export const USAGE_NOT_READ = 'Usage: not read yet. SIMUX checks every few minutes.';
export const USAGE_NOT_READ_MAC = 'Usage: not read yet. SIMUX reads it once an agent runs on this account.';
export const USAGE_OUT_OF_DATE = 'Usage: the last reading is out of date. SIMUX checks every few minutes.';
export const atLimit = (seat: string): string => `${seat} has reached its limit.`;
export const signInAgain = (seat: string): string => `The account ${seat} needs you to sign in again.`;
export const SHARES_LIMITS = 'Every agent on this account shares these limits.';
export const ADD_ANOTHER = 'Add another account';
export const windowLabel = (key: '5h' | '7d', left: number): string =>
  `${key === '5h' ? '5H' : '7D'} ${Math.round(left)}% left`;

/* ---------- buttons ---------- */

export const CONTINUE = 'CONTINUE';
export const CANCEL = 'CANCEL';
export const TRY_AGAIN = 'TRY AGAIN';
export const INSTALL = 'INSTALL';
export const ADD_MACHINE = 'ADD MACHINE';
export const OPEN_AGAIN = 'OPEN THE PAGE AGAIN';
export const OPEN_SIGN_IN_PAGE = 'OPEN THE SIGN IN PAGE';
export const OPEN_THE_PAGE = 'OPEN THE PAGE';
export const SUBMIT_CODE = 'SUBMIT CODE';
export const COPY_CODE = 'COPY CODE';
export const COPY_LINK = 'COPY LINK';
export const GET_NEW_CODE = 'GET A NEW CODE';
export const addAsNewSeat = (other: string): string => `ADD ${other} AS A NEW ACCOUNT`;

/* ---------- recovery (DESIGN.md S11 and section 8) ---------- */

export const TIMED_OUT = 'Sign in timed out.';
export const DID_NOT_FINISH = "Sign in didn't finish.";
export const wrongIdentity = (owner: string, other: string): string =>
  `This account belongs to ${owner}, but you signed in as ${other}.`;
export const KEYCHAIN_REFUSED = "macOS didn't let Claude Code save your sign in.";
export const MAC_OFFLINE = 'This Mac is offline. Connect to the internet, then try again.';
export const BAD_CODE = "The code didn't work. Codes expire after a few minutes.";
export const couldNotStart = (m: MachineWords): string => `SIMUX couldn't start the sign in on ${m.place}.`;

/** The one sentence a sign in fault shows. Its actions belong to the screen,
 *  because they move between screens. */
export function faultSentence(fault: SignInFault, provider: Provider, m: MachineWords): string {
  switch (fault.code) {
    case 'start': return couldNotStart(m);
    case 'timeout': return TIMED_OUT;
    case 'unfinished': return DID_NOT_FINISH;
    case 'wrong_identity': return wrongIdentity(fault.owner, fault.other);
    case 'shared': return cannotSeparate(provider, m);
    case 'keychain': return KEYCHAIN_REFUSED;
    case 'offline': return MAC_OFFLINE;
    case 'bad_code': return BAD_CODE;
    case 'tool_missing': return toolMissing(provider, m);
    case 'other': return fault.message;
    default: return DID_NOT_FINISH;
  }
}
