/* THE CORE'S WIRE GATE ANSWERS IN TWO FIXED OPENINGS (crates/dmux-pty/src/wire_gate.rs: NEVER_STARTED and
 * SERVER_BUSY). Both mean the server is there, it was too busy, nothing was changed, and a try again is safe. A person
 * never reads the raw text; every screen that shows an error from a click passes it through here. */

/** The one line a person reads when the server was too busy. */
export const SERVER_BUSY_LINE = 'The server is busy right now. Try again in a moment.';

/* A pasted picture's failure carries the core's own opening, "The picture did not reach <machine>: ", before the
 * gate's words (crates/dmux-pty/src/pasted_upload.rs), so the gate opening is also read right behind it (ask f881ef). */
const GATE_OPENING = /^(?:The picture did not reach .+?: )?(never started|server busy)(?![A-Za-z0-9_])/;

function textOf(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
    return (error as { message: string }).message;
  }
  return '';
}

/** The plain line when the error's text opens with a gate opening (also wrapped as "Error: ..."), else null. */
export function wireFaultLine(error: unknown): string | null {
  const text = textOf(error).trimStart().replace(/^Error:\s*/, '').trimStart();
  return GATE_OPENING.test(text) ? SERVER_BUSY_LINE : null;
}

/** The plain line for a gate error, or the original text for any other error. */
export function plainFaultText(error: unknown): string {
  return wireFaultLine(error) ?? textOf(error);
}
