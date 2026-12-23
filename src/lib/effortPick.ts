


/** The keys the effort row answers to, and they are the row's own printed
 *  hint (`←/→ to adjust`). They were named in lib/modelPick for a year only so
 *  they could be kept OUT of its key table; they are pressed now, for the two
 *  rungs whose commit writes nothing, and lib/modelPick's plan is what gates
 *  which rung a press may land on. */
export const LADDER_KEYS = {
  /** Left: one rung back down the cycle. */
  lower: '\u001b[D',
  /** Right: one rung further up it. */
  higher: '\u001b[C',
} as const;

/**
 * The ladder in the CLI's own cycle order, which is the order Right walks.
 *
 * MEASURED by pressing Right seven times off a session sitting on High and
 * reading the row after each press: High, xHigh, Max, Ultracode, Low, Medium,
 * High, xHigh. So the cycle is Low, Medium, High, xHigh, Max, Ultracode and it
 * WRAPS, and one Left off xHigh came back to High. The wrap is load bearing:
 * it is what makes the walk from Low to Ultracode one press rather than five,
 * and {@link ladderKey} counts both ways round because of it.
 *
 * `name` is the word the ROW PRINTS, matched case insensitively; `word` is the
 * vendor level that name stands for. They differ only in case today, but the
 * two are kept apart because the app's own menu calls `xhigh` "Extra High" and the
 * row calls it "xHigh", and a reader that assumed one spelling served both
 * would break on the rung this round is here for.
 */
export const EFFORT_LADDER: readonly { name: string; word: string }[] = [
  { name: 'low', word: 'low' },
  { name: 'medium', word: 'medium' },
  { name: 'high', word: 'high' },
  { name: 'xhigh', word: 'xhigh' },
  { name: 'max', word: 'max' },
  { name: 'ultracode', word: 'ultracode' },
];

/** The row, when the caret's model has an effort ladder. The rung name is the
 *  capture; the glyph is consumed but never read, and the `(default)` tail is
 *  optional because it rides whichever rung the model defaults to. */
const LADDER_ROW = /^\s*\S\s+(\S+)\s+effort(\s+\(default\))?\s+←\/→\s+to\s+adjust\s*$/;

/** The row a model with no effort support draws instead. It is read so a
 *  refusal can name the model the CLI named, rather than saying the ladder is
 *  missing when the CLI said something more useful. */
const LADDER_UNSUPPORTED = /^\s*\S\s+Effort not supported for (.+?)\s*$/;

export interface LadderRead {
  /** The vendor word the row is sitting on, or null when the caret's model
   *  carries no ladder at all. */
  word: string | null;
  /** The model the CLI named in its own refusal row, when it drew that row. */
  unsupportedFor: string | null;
}

/**
 * Read the effort row off a viewport, or null when this screen carries none.
 *
 * Null and `{word: null}` are different answers and callers depend on the
 * difference: null means "no effort row on this screen", which is every screen
 * that is not the picker and also a picker drawn too short to show its foot;
 * `{word: null, unsupportedFor: 'Haiku'}` means the row IS there and the
 * caret's model has no ladder, which is a refusal with a reason in it.
 */
export function readEffortLadder(lines: readonly string[]): LadderRead | null {
  for (const line of lines) {
    const off = LADDER_UNSUPPORTED.exec(line);
    if (off) return { word: null, unsupportedFor: off[1] };
    const on = LADDER_ROW.exec(line);
    if (!on) continue;
    const name = on[1].toLowerCase();
    const rung = EFFORT_LADDER.find((r) => r.name === name);
    /* A RUNG THIS APP HAS NEVER HEARD OF STILL READS AS A ROW, with its word
     * relayed as printed. The vendor may add a level, and a reader that
     * answered null for it would tell the driver there is no ladder on a
     * screen that plainly has one, which is the absence-manufacturing shape
     * this repo keeps finding. The DRIVER refuses to walk to a rung it cannot
     * name; the READER just says what it sees. */
    return { word: rung?.word ?? name, unsupportedFor: null };
  }
  return null;
}

/**
 * The one arrow that takes the ladder from `from` towards `to`, or null when
 * it is already there or either word is off the ladder.
 *
 * THE SHORT WAY ROUND, because the ladder wraps. From Ultracode to Low the
 * forward distance is one press and the backward distance is five, so the
 * walk goes Right and off the end. A driver that only ever pressed Right
 * would still arrive, but it would spend up to five presses doing it and
 * every extra press is another frame in which the operator's own key can land
 * in a dialog this app opened.
 *
 * A TIE GOES FORWARD. On a six rung cycle the only tie is three presses each
 * way, and picking one deterministically matters more than which one it is:
 * the caller spends a press only on an OBSERVED move, so an oscillating
 * choice would walk back and forth over the same two rungs until the budget
 * ran out.
 */
export function ladderKey(from: string, to: string): string | null {
  const a = EFFORT_LADDER.findIndex((r) => r.word === from.trim().toLowerCase());
  const b = EFFORT_LADDER.findIndex((r) => r.word === to.trim().toLowerCase());
  if (a < 0 || b < 0 || a === b) return null;
  const n = EFFORT_LADDER.length;
  const forward = (b - a + n) % n;
  const backward = (a - b + n) % n;
  return forward <= backward ? LADDER_KEYS.higher : LADDER_KEYS.lower;
}

/** The most presses a walk can ever need: half the cycle, rounded down, which
 *  is three on a six rung ladder. The driver's budget is this plus a margin
 *  for a frame that repaints without moving, and past it the pick stops and
 *  leaves the dialog whole rather than pressing on blind. */
export const LADDER_MAX_STEPS = Math.floor(EFFORT_LADDER.length / 2);
