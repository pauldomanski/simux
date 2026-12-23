/* What a sign in terminal said, read without a person (DESIGN.md S11, S11b).
 *
 * `dmux-account login SEAT` runs the provider's own sign in in a terminal the
 * person can see, and always ends with one line the app reads:
 * `DMUX-SEAT-RESULT <json>`, the JSON `dmux-account bind` prints or its
 * refusal (host-runtime/README.md, the output rule). Everything else here is
 * what the provider prints on the way: the sign in page's address, a device
 * code, a code the CLI refused, a Keychain or network failure.
 *
 * Pure functions over the terminal's text, so every screen state is testable
 * without a terminal. Nothing here decides a success: only the marker line
 * does, and it is written after the provider's own status in the seat folder
 * named the account (a green mark is a measurement, DESIGN.md principle 4).
 */

export const SEAT_MARKER = 'DMUX-SEAT-RESULT ';

/** How long DMUX waits for a sign in before it stops it (DESIGN.md S11). */
export const SIGN_IN_TIMEOUT_MS = 10 * 60_000;

/* OSC sequences (a hyperlink, a window title), CSI sequences (colour, cursor),
 * then any other two byte escape. Carriage returns go too, so a PTY's \r\n is
 * one line break. */
const OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
const CSI = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const ESC = /\u001b[@-Z\\-_]/g;

export function stripAnsi(text: string): string {
  return text.replace(OSC, '').replace(CSI, '').replace(ESC, '').replace(/\r/g, '');
}

/** The marker line's JSON, from the last complete marker line, or null. A
 *  line still arriving (no line break yet) is never read half written. */
export function readSeatMarker(transcript: string): Record<string, unknown> | null {
  const text = stripAnsi(transcript);
  const complete = text.slice(0, text.lastIndexOf('\n') + 1);
  const lines = complete.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line.startsWith(SEAT_MARKER)) continue;
    try {
      const value: unknown = JSON.parse(line.slice(SEAT_MARKER.length));
      return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
    } catch {
      return null;
    }
  }
  return null;
}

const HYPERLINK = /\u001b\]8;[^;\u0007\u001b]*;([^\u0007\u001b]+)(?:\u0007|\u001b\\)/g;
const WEB_ADDRESS = /https:\/\/[^\s"'<>\u001b\u0007]+/g;

/** Every https address the terminal printed, in order: hyperlink targets
 *  first (a CLI that prints a link as a terminal hyperlink), then the text. */
function addresses(transcript: string): string[] {
  const found: string[] = [];
  for (const match of transcript.matchAll(HYPERLINK)) {
    const target = match[1].trim();
    if (/^https:\/\//.test(target) && !found.includes(target)) found.push(target);
  }
  for (const match of stripAnsi(transcript).matchAll(WEB_ADDRESS)) {
    const address = match[0].replace(/[.,;:)\]]+$/, '');
    if (!found.includes(address)) found.push(address);
  }
  return found;
}

/**
 * The sign in page's address, as the CLI printed it.
 *
 * Claude Code prints "If the browser didn't open, visit: <address>"; Codex
 * prints "navigate to this URL to authenticate:" and then the address. A
 * local callback address (Codex's own `http://localhost` server) is never the
 * page, and only https is read.
 */
export function readSignInUrl(transcript: string): string | null {
  return addresses(transcript)[0] ?? null;
}

/** Codex's device code sign in: the page to open and the code to type. */
export interface DeviceCode {
  address: string;
  code: string;
}

export function readDeviceCode(transcript: string): DeviceCode | null {
  const text = stripAnsi(transcript);
  const at = text.search(/one-time code/i);
  if (at < 0) return null;
  const code = /\b([A-Z0-9]{4,}(?:-[A-Z0-9]{4,})+)\b/.exec(text.slice(at));
  const address = addresses(transcript)[0];
  return code && address ? { address, code: code[1] } : null;
}

/** Claude Code refused a pasted code before trying it. It keeps waiting for
 *  another, so this is read from the text after the code was typed. */
export function saidBadCode(textAfterCode: string): boolean {
  return /Invalid code/i.test(stripAnsi(textAfterCode));
}

/** The CLI said it could not open the browser. The sign in still waits. */
export function saidBrowserFailed(transcript: string): boolean {
  return /Failed to open (?:the |your )?browser|Couldn't open your browser/i.test(stripAnsi(transcript));
}

function saidKeychain(text: string): boolean {
  return /keychain[^\n]*(?:fail|denied|error|couldn't|could not|not allowed)|(?:fail|error|denied)[^\n]*keychain/i.test(text);
}

function saidOffline(text: string): boolean {
  return /ENOTFOUND|EAI_AGAIN|ENETUNREACH|getaddrinfo|network is unreachable|internet connection appears to be offline/i
    .test(text);
}

/** Why a sign in did not end signed in, in the terms the screens word. */
export type SignInFault =
  | { code: 'start'; detail: string }
  | { code: 'timeout' }
  | { code: 'unfinished' }
  | { code: 'wrong_identity'; owner: string; other: string }
  | { code: 'shared' }
  | { code: 'keychain' }
  | { code: 'offline' }
  | { code: 'bad_code' }
  | { code: 'tool_missing' }
  | { code: 'other'; message: string };

export interface MarkerContext {
  /** This Mac, where the Keychain and the Mac's own network are the story. */
  local: boolean;
  /** A code was typed into the terminal (S11b, Claude on a server). */
  codeSubmitted: boolean;
}

/** What a marker line means: null when the seat is signed in and bound. */
export function faultOfMarker(
  marker: Record<string, unknown>,
  transcript: string,
  ctx: MarkerContext,
): SignInFault | null {
  if (marker.ok === true && marker.signedIn === true && typeof marker.email === 'string' && marker.email) return null;
  const code = typeof marker.code === 'string' ? marker.code : '';
  const text = stripAnsi(transcript);
  if (code === 'wrong_identity') {
    const owner = typeof marker.owner === 'string' ? marker.owner : '';
    const other = typeof marker.signedInAs === 'string' ? marker.signedInAs : '';
    if (owner && other) return { code: 'wrong_identity', owner, other };
  }
  if (code === 'tool_missing') return { code: 'tool_missing' };
  if (code === 'shared_sign_in') return { code: 'shared' };
  if (ctx.local && saidKeychain(text)) return { code: 'keychain' };
  if (ctx.local && saidOffline(text)) return { code: 'offline' };
  if (ctx.codeSubmitted && (code === 'not_signed_in' || saidBadCode(text))) return { code: 'bad_code' };
  if (code === 'not_signed_in' || marker.ok === true) return { code: 'unfinished' };
  const message = typeof marker.message === 'string' && marker.message.trim() ? marker.message.trim() : '';
  return message ? { code: 'other', message } : { code: 'unfinished' };
}

/** "1:05" for sixty five seconds: the elapsed time beside the waiting line. */
export function elapsedText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
