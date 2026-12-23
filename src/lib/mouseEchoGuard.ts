


/** How long a sent report can still be echoed back and be believed. */
export const ECHO_WINDOW_MS = 2000;
/** The ring is a few entries: reports a burst of motion sends arrive faster than they echo. */
const RING_MAX = 8;

/** SGR motion with no button held: 32 (motion) plus 3 (no button). */
const MOTION_NO_BUTTON = /\x1b\[<35;\d+;\d+[Mm]/g;

/** The one sentence, exactly as the lead wrote it. */
export const ECHO_SENTENCE = "This agent's terminal is showing your keys instead of reading them. Relaunch the agent to fix it.";

/** The program switching any motion mouse mode on: the moment motion is wanted again. */
const ANY_MOTION_ON = '\x1b[?1003h';

export interface MouseEchoGuard {
  ring: { report: string; at: number }[];
  /** True once an echo was seen: motion reports with no button held are no longer forwarded. */
  tripped: boolean;
  /** The end of the previous output chunk when it stopped part way into the mode string, so a
   *  mode string split across two reads is still seen. Empty otherwise, which is nearly always. */
  tail: string;
}

export function newMouseEchoGuard(): MouseEchoGuard {
  return { ring: [], tripped: false, tail: '' };
}

/** What may be forwarded of one outgoing chunk. Records the motion reports it lets through. When
 *  the guard has tripped the motion reports are dropped and the rest of the chunk is untouched. */
export function guardOutgoing(guard: MouseEchoGuard, data: string, now: number): string {
  if (!data.includes('\x1b[<35;')) return data;
  if (guard.tripped) return data.replace(MOTION_NO_BUTTON, '');
  for (const m of data.matchAll(MOTION_NO_BUTTON)) {
    guard.ring.push({ report: m[0], at: now });
  }
  while (guard.ring.length > RING_MAX) guard.ring.shift();
  return data;
}

/** Is any motion report sent in the last 2 seconds shown back in this output as caret text?
 *  Trips the guard and returns true once per trip. Output that switches any motion mouse mode on
 *  re-arms the guard after the echo check on what came before it, so the next fault is said again. */
export function noteOutput(guard: MouseEchoGuard, chunk: string, now: number): boolean {
  const seen = guard.tail === '' ? chunk : guard.tail + chunk;
  guard.tail = unfinishedModeString(seen);
  const on = seen.lastIndexOf(ANY_MOTION_ON);
  const echoed = echoIn(guard, on < 0 ? chunk : seen.slice(0, on), now);
  if (on >= 0) {
    guard.tripped = false;
    guard.ring = [];
  }
  return echoed;
}

/** The end of this text when it is the start of the mode string and not the whole of it. The mode
 *  string holds one ESC, at its start, so only the last ESC in the final few characters can begin it. */
function unfinishedModeString(text: string): string {
  for (let at = text.length - 1; at >= Math.max(0, text.length - (ANY_MOTION_ON.length - 1)); at -= 1) {
    if (text[at] === '\x1b') {
      const rest = text.slice(at);
      return ANY_MOTION_ON.startsWith(rest) ? rest : '';
    }
  }
  return '';
}

function echoIn(guard: MouseEchoGuard, text: string, now: number): boolean {
  if (guard.tripped || guard.ring.length === 0 || !text.includes('^[')) return false;
  const live = guard.ring.filter((entry) => now - entry.at <= ECHO_WINDOW_MS);
  guard.ring = live;
  for (const entry of live) {
    if (text.includes(`^[${entry.report.slice(1)}`)) {
      guard.tripped = true;
      guard.ring = [];
      return true;
    }
  }
  return false;
}
