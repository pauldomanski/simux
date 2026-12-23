/* THE USAGE WALL, READ OFF ONE SCREEN: the pure half of lib/chrome.
 *
 * ONE PURE MODULE, SHARED, lib/replyGrammar's pattern. DMUX reads a lane's
 * usage wall here (is this row the CLI's wall banner, and does the same
 * screen's statusline prove it spent or live), and the Oracle's phone API
 * imports this same file to decide `walled` (oracle-build/phone-api/SPEC.md,
 * section 12 question 6, answered yes by dmux on 2026-09-26). So nothing here
 * may reach for React, Tauri, the file system, the network, a clock or a
 * window, and it imports nothing at all: tests/usageWall.test.ts fails on any
 * import that appears.
 *
 * IT WAS LIFTED, NOT WRITTEN. Every declaration below is the code that stood in
 * lib/chrome at base 2a9e2beb, moved verbatim by a syntax tree walk that took
 * the three wall judgements ({@link wallNote}, {@link spentWallNote},
 * {@link liveWallNote}) and everything they reach, which is the statusline
 * reader ({@link statuslineRead}) and its private helpers. lib/chrome
 * re-exports the public names, so no caller changed, and imports the few
 * helpers its own remaining readers share (exported here for that reason
 * alone). src/lib/usageWall.fixtures.json is the output of lib/chrome's
 * functions before the move, asserted exactly after it.
 *
 * FOR THE PHONE API: a lane is walled when a wall banner row on its screen is
 * proved live by the same screen's statusline, `liveWallNote(row, statusline)`;
 * `spentWallNote` answers the other question, whether a banner may be hidden,
 * and fails open. Read the notes on each before choosing.
 */

/** The statusline, split on the TUI's own `│` separators into segments the
 *  dock can typeset. Presentation only: every character shown came off the
 *  grid, so no number here can disagree with the lane. */
export function statuslineSegments(statusline: string): string[] {
  return statusline
    .split('│')
    .map((s) => trimSegment(s.trim()))
    .filter((s) => s.length > 0);
}

/** Statusline segments before presentation removes any known detail. */
function relayedStatuslineSegments(statusline: string): string[] {
  return statusline
    .split('│')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

/**
 * One segment, tightened for a bar that has to fit.
 *
 * Only the seat segment is touched, and only to drop the email: the operator
 * asked for it gone by name ("I don't need Clore Gmail and then the email
 * address. To save space it should just show me Clore Gmail and Opus 5"). The
 * address is the same account the seat name already gives, said again at three
 * times the width, on the one line that has to hold the batteries too.
 *
 * Nothing else is rewritten. Every other character on this bar is the lane's
 * own statusline relayed verbatim, and that is what stops this surface and the
 * lane disagreeing about a number.
 */
function trimSegment(segment: string): string {
  if (!segment.startsWith('\u{1F464}')) return segment;
  const body = segment.slice('\u{1F464}'.length).trim();
  const seat = body.split('·')[0].trim();
  return seat ? `\u{1F464} ${seat}` : segment;
}

/* ---------- the same relay, one grain finer ----------
 *
 * Everything below reads text this module has ALREADY relayed off the grid, and
 * splits it into the fields the dock typesets. That is still relaying: no number
 * here is computed, derived, remembered or defaulted - each one is a run of
 * digits the lane itself printed, moved from a string into a field so the dock
 * can put a battery beside it.
 *
 * Two rules hold everywhere in here, and both have already cost this app once:
 *
 *   1. A SEGMENT THAT IS MISSING OR DOES NOT MATCH IS `null`, NEVER `0`. Blind
 *      and spent are different claims and they send the operator to different
 *      accounts (see lib/headroom's tone() and isSpent()).
 *   2. EVERY MATCH IS ANCHORED ON ITS SEGMENT'S HEAD. The router writes
 *      `→ next: claude-epsilon (100% lef…` onto this same statusline: it
 *      contains a percentage, it is not one, and it is about a DIFFERENT SEAT.
 *      A loose search would put another account's headroom on this lane's dock.
 */

/** One window as the lane's own statusline printed it. */
export interface StatuslineWindow {
  /** Percent REMAINING, or null when the segment was absent or unreadable.
   *  Never 0 on a failure to parse. */
  left: number | null;
  /** The `⏳` tail, verbatim, or null. Relayed as the TUI wrote it (`4h6m`,
   *  `Fri 1:00pm`) and never turned into a timestamp: there is no epoch on this
   *  row to turn it into, and headroom's resetText/untilText both take one.
   *  Verbatim is not unconditional: a tail no window of this span can carry is
   *  REFUSED to null rather than relayed (see {@link StatuslineRead.refused}),
   *  because a 51h19m countdown on a five hour battery is not a reading, it is
   *  proof the row under it was reassembled wrongly. */
  resetText: string | null;
  

  cut: boolean;
}

/** Why a read REFUSED its digits. Machine tokens for tests and surfaces, never
 *  prose: the dock draws refusals as the absent states it already has. */
export type StatuslineRefusal = 'impossible-tail' | 'torn-row';

/** The whole statusline, split into the fields the dock draws. */
/* The effort spellings a row can carry, mapped to the vendor's canonical
 * words. The shorts are the estate statusline's own map (`x-hi`, `hi`, `med`,
 * `lo`, `min` at statusline-command.sh); the long forms are claude 2.1.241's
 * own level array, re-measured 2026-08-24 by typing every word at a live
 * lane, which is now SEVEN words and not five: low, medium, high, xhigh, max,
 * ultracode and auto (the probe's own transcript is at
 * /home/operator/dmux-round-logs/effort/probe-a-typed-words.md). `ultra`
 * is a different vendor's word, the codex CLI's own top level (its 0.144.1
 * picker offers it on the two models that take it, measured live
 * 2026-08-22). Nothing outside these ever parses as an effort, so a model
 * word can never lose its tail to a guess.
 *
 * `auto` IS IN THIS TABLE, AND ONE MISSING KEY HERE COST TWO READINGS.
 * `/effort auto` is a real level the CLI takes, it deletes the seat's stored
 * level, and the estate statusline prints the word LITERALLY through the
 * catch-all branch at statusline-command.sh:1537. With no key for it the
 * lookup below missed, the whole segment stayed on the model, and the row
 * relayed the literal model `Fable 5 auto`: no effort caption at all AND no
 * model row wearing its tick in the menu, because the menu's current-model
 * compare tests that joined string against `fable 5`. The reader is
 * deliberately wider than any one writer for exactly this reason. */
const EFFORT_TOKENS: Record<string, string> = {
  low: 'low',
  lo: 'low',
  medium: 'medium',
  med: 'medium',
  high: 'high',
  hi: 'high',
  xhigh: 'xhigh',
  'x-hi': 'xhigh',
  'x-high': 'xhigh',
  max: 'max',
  ultra: 'ultra',
  ultracode: 'ultracode',
  auto: 'auto',
  minimal: 'minimal',
  min: 'minimal',
};

export interface StatuslineRead {
  /** True when the row printed the week and no five hour window, with no `…` cut to explain it: the provider omits
   *  the five hour window for this account (measured on every lane from 31 Oct 2026), so the dock draws no 5H slot. */
  fiveHourOmitted?: boolean;
  /**
   * WHICH TUI'S ROW THIS WAS, in the estate's own vocabulary for it: `claude` or
   * `codex`, the same word `scripts/seat-usage.py` is asked for and answers
   * with.
   *
   * It is here so a surface can tell a window that is ABSENT FROM THE ROW from
   * one the source does not have. Both come back `null` in the fields below and
   * they are not the same claim: a Claude row whose 5H segment did not parse is
   * a lane this app could not read, and `n/a` is the honest drawing of that; a
   * Codex row has no five-hour window to read, and `n/a` there would be DMUX
   * naming the absence of a thing that never existed. See `meteredWindows` in
   * lib/headroom, which is where the two are separated.
   *
   * A read of nothing is `claude`, and that is not a guess about an absent
   * lane: nothing draws windows off a blank read (the dock gates the whole
   * block on the statusline being on screen), and the fuller set is the safe
   * default for a shape this app has not measured.
   */
  family: 'claude' | 'codex';
  /** The Codex CLI version printed by the footer, or null when this footer
   * generation does not include one. A line shape never implies a version. */
  version: string | null;
  seat: string | null;
  model: string | null;
  

  effort: string | null;
  /**
   * The vendor's SERVICE TIER word off the model segment, or null. The codex
   * row's own triple is `gpt-5.6-sol high fast`, and `fast` is neither the
   * model nor the effort: it is `service_tier = "fast"` in the seat's own
   * config.toml, the one speed word the CLI's 0.144.1 picker table evidences
   * (`additional_speed_tiers: ["fast"]`). It rides its own field because
   * effort is a spend and speed is a lane, and folding one word into the
   * other would relabel the lane's own reading. No Claude row prints one, so
   * a Claude read always answers null here. */
  speed: string | null;
  /** Context REMAINING, per the estate's locked battery law. */
  ctx: number | null;
  /**
   * How many times this session has been compacted, off the `🔄 N` badge the
   * estate appends inside its own CTX segment. Null when the badge is not on
   * the row, NEVER 0.
   *
   * That distinction is the whole reason the field exists in this shape. The
   * estate prints the badge only above zero (`statusline-command.sh`, under its
   * own comment "Append compaction badge (🔄 N) to ctx_seg when counter > 0"),
   * and the count itself comes from a `PreCompact` hook that increments
   * `/tmp/claude_compact_<session id>` at the moment of compaction. So an absent
   * badge means "this lane has said nothing about compactions", which is not the
   * same claim as "this lane has compacted zero times" - and the design's own
   * rule ("the badge disappears at x0") means a badge drawn from a defaulted 0
   * would be indistinguishable from a real one.
   *
   * It is a RELAY like every other figure here: the digits are the estate's own,
   * moved out of a string and into a field.
   */
  compactions: number | null;
  fiveHour: StatuslineWindow;
  sevenDay: StatuslineWindow;
  /** The `ƒ` run that rides inside the 7D segment. */
  fable: StatuslineWindow;
  /**
   * The MONTHLY window, when the row named one, and `null` when it did not.
   *
   * NULL IS "THIS ROW HAS NO MONTHLY WINDOW", which is why this field is
   * nullable where the three above are always objects. Those three exist or not
   * by FAMILY - `meteredWindows` answers which windows a Claude or Codex seat
   * has at all, and an unreadable one is `{left: null}`, a named absence on a
   * window that exists. A monthly window is named by the ROW instead: one live
   * Codex seat prints `weekly 83% left` and another prints `monthly 98% left`,
   * so nothing but the row can say whether this seat has one. Present-but-
   * unreadable (`{left: null}`, a garbled `990%` refused by the range law) and
   * absent-from-the-row (`null`) are different claims and a surface must be
   * able to tell them apart.
   *
   * It NEVER carries the weekly figure and the weekly field never carries this
   * one: on a monthly row `sevenDay` stays `NO_WINDOW`, which is the honest
   * reading - that seat printed no weekly meter, and the absence is named as
   * itself rather than filled with the nearest number to hand.
   */
  monthly: StatuslineWindow | null;
  /** Known segments in source order, byte unchanged inside each segment. */
  relay: string | null;
  /** Segments outside this build's grammar, for the lane diagnostic log. */
  dropped: string[];
  /** True when NOTHING parsed out of a statusline that IS on screen. Unknown
   *  segments are listed in `dropped` for the lane log and never become a
   *  fallback drawing. Judged before any refusal below empties the fields, so
   *  understood then refused and never understood remain different claims. */
  unparsed: boolean;
  /**
   * Why every digit on this read is null while the row itself is on screen, or
   * null on a read whose shapes all held. THE PARSE-TIME SANITY RAIL, added for
   * the 2026-08-15 defect where a wrapped statusline was joined with its 7D
   * rows dropped and the orphaned 7D reset tail grafted onto the 5H segment, so
   * the dock typeset 5H 86% with a 51h19m countdown - structurally impossible
   * on a five hour window - beside a quiet 7D n/a and Fable n/a.
   *
   *   - `impossible-tail`: a reset tail its window cannot carry (a duration
   *     past the window's own span, or a day-named clock time on the five hour
   *     window). The lane never prints one, so the row was reassembled wrongly.
   *   - `torn-row`: a shape the estate does not print, proving the row was
   *     reassembled. The `…` cut excuses exactly these checks - a battery or
   *     CTX head with no percentage behind it, a trailing hourglass with no
   *     tail, a tail that stops partway through a spelling the script prints
   *     whole (`We`, `Wed 4:0`, `51h19`), and a battery window absent whole
   *     beside a neighbour that parsed - because on a row the TUI itself
   *     truncated, every one of those absences is the pane running out. The
   *     remaining checks fire with or without a cut: a tail of bare digits,
   *     two hourglasses in one segment, a model wearing a reset tail.
   *
   * A refusal empties EVERY digit (ctx, compactions, all three windows, both
   * tails), never just the field that tripped: on a row proven reassembled,
   * the survivors are exactly as unvouched as the casualty. Only segments
   * whose grammar still held remain in `relay`; refused segments move to
   * `dropped` and the lane log. Identity survives when its own grammar held.
   */
  refused: StatuslineRefusal | null;
}

/** The empty window. `cut: false` on purpose: nothing here was truncated, and
 *  an absence this app cannot blame on its own width is a plain absence. */
export const NO_WINDOW: StatuslineWindow = { left: null, resetText: null, cut: false };

/* ---------- the Codex status row ----------
 *
 * The Auditor lane runs the CODEX TUI, whose bottom row is nothing like
 * Claude's: bare text, no leading glyph, segments joined by ` · ` (U+00B7).
 * Captured live off the lane (2026-08-14):
 *
 *     gpt-5.6-sol high fast · Ready · Context 37% left · weekly 94% left
 *
 * Both percentage clauses spell their own direction - the row says `left`
 * twice - so the numbers are REMAINING, the same direction as the locked
 * battery law, with nothing inverted or inferred. The row is recognised by its
 * full usage shape, whole row consumed, because Codex prints no glyph
 * anchor: prose QUOTING such a row is only excluded by demanding the complete
 * shape, and `scanCodexChrome` additionally takes only the bottom-most match.
 *
 * THE FOURTH SEGMENT NAMES ITS OWN WINDOW, and it is not always `weekly`.
 * Measured on the second live Codex seat (R13-P1-4, real pixels, 2026-08-16):
 *
 *     gpt-5.5 xhigh · Ready · Context 100% left · monthly 98% left
 *
 * Same shape, same `left` direction, a different span - and the parser accepted
 * only the literal `weekly`, so this real row was read as no row at all: the
 * dock drew `NO STATUSLINE ON SCREEN` over a statusline that was on screen.
 * Both spellings are now the anchor, and WHICH one the row printed is carried
 * out as a fact of its own (see `monthly` on StatuslineRead). The two are never
 * merged: a monthly reading typeset under a `7D` label would be this app
 * relabelling the lane's own meter, and the weekly the row did not print stays
 * a named absence.
 */

/** The full shape, anchored on the literal clauses Codex prints. `\d{1,3}`
 *  rather than a 0..100 test, ON PURPOSE: the shape check accepts the row so
 *  it can be relayed verbatim, and `percentIn`'s range law then reads a
 *  garbled `990%` as null rather than rejecting the whole row or clamping.
 *
 *  Group 2 stays the state segment. Further named segments may stand between
 *  it and Context without becoming part of that state.
 *
 *  Group 4 is the WINDOW WORD, and it is an alternation of the two spellings
 *  measured on this estate rather than a `\w+`: the segment is what proves the
 *  span the digits belong to, and a wildcard there would let an unmeasured word
 *  put a number under a name this app cannot place. A third spelling is a row
 *  this parser has not seen, which is dropped and logged, not a reading.
 *
 *  Group 6 is the optional CLI version printed by 0.150.1's `codex-version`
 *  status item. It is data carried by the row, never a gate on the row: a
 *  future version that keeps this shape still reads, while a different shape
 *  stays unreadable. Further segments after it are accepted but not claimed. */
export const CODEX_STATUS =
  /^(\S.*?) · (\S(?:(?! · ).)*)(?: · \S(?:(?! · ).)*)* · Context (\d{1,3})% left · (weekly|monthly) (\d{1,3})% left(?: · (\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?))?(?: · \S(?:(?! · ).)*)*$/;

/**
 * Is this trimmed row the Codex TUI's status row and nothing else's?
 *
 * The Claude shape is refused STRUCTURALLY, not by luck: a Claude statusline
 * always carries `│` separators or a pictographic segment head, and Codex
 * prints bare ASCII text. So a mis-routed Claude row can never enter the Codex
 * read, symmetrically with `scanChrome`'s refusal of the Codex grid.
 */
export function isCodexStatusRow(trimmed: string): boolean {
  if (trimmed.includes('│')) return false;
  if (/\p{Extended_Pictographic}/u.test(trimmed)) return false;
  return CODEX_STATUS.test(trimmed);
}

/** A percentage claimed by a Codex clause, under the same law as `percentIn`:
 *  out of 0..100 is null, never clamped. */
function codexPercent(digits: string): number | null {
  const n = Number(digits);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

/** The service tier words a codex model segment may end in. Exactly one is
 *  evidenced: the CLI's own 0.144.1 picker table carries
 *  `additional_speed_tiers: ["fast"]` and nothing else, and the live row's
 *  `fast` is `service_tier = "fast"` in the seat's config.toml. A wildcard
 *  here would let an unmeasured word be claimed as a tier. */
const CODEX_SPEED_TIERS = new Set(['fast']);



function codexStatuslineRead(statusline: string): StatuslineRead | null {
  const row = statusline.trim();
  if (!isCodexStatusRow(row)) return null;
  const m = CODEX_STATUS.exec(row);
  if (!m) return null;
  const ctx = codexPercent(m[3]);
  /* The window word decides which field the digits land in, and the OTHER
   * field is left empty rather than defaulted: `{left: null}` on the window the
   * row named is "the digits did not read", `null` on the one it did not name
   * is "this row has no such window", and NO_WINDOW on the weekly of a monthly
   * row is the named absence the surface draws as `7D n/a`. */
  /* `cut: false`, and it is a measurement rather than a default: the row that
   * reached here FULL-matched the Codex shape, tail included, so nothing on it
   * was truncated. A cut Codex row does not match and never gets this far. */
  const long: StatuslineWindow = { left: codexPercent(m[5]), resetText: null, cut: false };
  const monthly = m[4] === 'monthly';
  /* The triple comes apart from the END, each word against its own table,
   * and only while more than one word remains: the row prints the model
   * first, so the last word standing is always the model's own. */
  let words = m[1].split(/\s+/);
  let speed: string | null = null;
  if (words.length > 1 && CODEX_SPEED_TIERS.has(words[words.length - 1].toLowerCase())) {
    speed = words[words.length - 1].toLowerCase();
    words = words.slice(0, -1);
  }
  const tail = words.length > 1
    ? EFFORT_TOKENS[words[words.length - 1].toLowerCase()]
    : undefined;
  const effort = tail ?? null;
  if (tail) words = words.slice(0, -1);
  const segments = row.split(' · ');
  const contextAt = segments.findIndex((segment) => segment === `Context ${m[3]}% left`);
  const windowAt = contextAt < 0 ? -1 : contextAt + 1;
  const known = new Set<number>([0, contextAt, windowAt]);
  if (segments[1] === 'Ready' || segments[1] === 'Working') known.add(1);
  if (m[6]) {
    const versionAt = segments.findIndex((segment, at) => at > windowAt && segment === m[6]);
    if (versionAt >= 0) known.add(versionAt);
  }
  known.delete(-1);
  const relayed = segments.filter((_segment, at) => known.has(at));
  const dropped = segments.filter((_segment, at) => !known.has(at));
  return {
    family: 'codex',
    version: m[6] ?? null,
    seat: null,
    model: words.join(' '),
    effort,
    speed,
    ctx,
    compactions: null,
    fiveHour: NO_WINDOW,
    sevenDay: monthly ? NO_WINDOW : long,
    fable: NO_WINDOW,
    monthly: monthly ? long : null,
    relay: relayed.join(' · ') || null,
    dropped,
    // The model segment is required by the shape, so a row that reached here
    // always carries at least that reading.
    unparsed: false,
    // The Claude rails read Claude furniture (battery heads, hourglass tails);
    // a row that full-matched the bare-text Codex shape has none of it.
    refused: null,
  };
}

/** The two battery glyphs, either of which may open a window segment. The low
 *  one is not decoration: the statusline swaps to it exactly when the reading
 *  matters most (measured live: `🪫 5H ░░░░░░░░ 8%`). */
const FIVE_HEAD = /^[\u{1F50B}\u{1FAAB}]\s*5H\b/u;
export const SEVEN_HEAD = /^[\u{1F50B}\u{1FAAB}]\s*7D\b/u;
const HOURGLASS = '⏳';
/** The scoped Fable window's own mark, `ƒ ━─── 25%`, inside the 7D segment. */
const FABLE_RUN = /ƒ[^%\d]*(\d{1,3})\s*%/u;




/** The character the TUI cuts with. */
export const CUT = '…';

/**
 * The one value in 0..100 that a truncated run of digits can have been, or null
 * when more than one could.
 *
 * The estate prints these figures as whole percentages with no leading zero, so
 * the candidates for a prefix are exactly the values of 0..100 whose decimal
 * spelling starts with it. `69` can only ever have been 69, because 690 and up
 * are not percentages. `10` could be 10 or 100 and is therefore refused, and so
 * is every single digit except `0`.
 *
 * Enumerated rather than reasoned about in arithmetic on purpose: the rule IS
 * "how many readings share this prefix", and counting them says so in one line
 * that cannot be off by one at a boundary.
 */
function forcedPercent(digits: string): number | null {
  let only: number | null = null;
  for (let v = 0; v <= 100; v += 1) {
    if (!String(v).startsWith(digits)) continue;
    if (only !== null) return null;
    only = v;
  }
  return only;
}

/** A percentage the TUI cut mid-number: digits with the ellipsis and nothing
 *  else after them. Anchored at the END because that is the only place the cut
 *  can be - it is the row running out of pane. */
const CUT_PERCENT = new RegExp(`(\\d{1,3})${CUT}\\s*$`);

/**
 * The first percentage in a piece of segment, or null.
 *
 * A value outside 0..100 is null and is NOT clamped. A number the lane could
 * not have meant is not a reading, and clamping it would turn a garbled row
 * into a confident 100%.
 *
 * The `%` is tried first and a CUT number only after it, so a row that printed
 * its percentage in full is never read through the weaker rule.
 */
export function percentIn(text: string): number | null {
  const m = /(\d{1,3})\s*%/.exec(text);
  if (m) {
    const n = Number(m[1]);
    return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
  }
  const cut = CUT_PERCENT.exec(text);
  return cut ? forcedPercent(cut[1]) : null;
}

/** The compaction badge's count, off the segment that carries it, or null.
 *
 *  Anchored on the glyph rather than on "the second number in the segment": the
 *  CTX segment is `🧠 CTX ▓▓▓░░ 62% 🔄 3`, and the bar itself can carry digits
 *  on some widths. Null when there is no badge, because the estate only prints
 *  one above zero and a missing badge is silence, not a zero. */
function compactionsIn(segment: string): number | null {
  const m = /\u{1F504}\s*(\d+)/u.exec(segment);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Everything the TUI wrote after the hourglass, verbatim. */
function hourglassTail(segment: string): string | null {
  const at = segment.indexOf(HOURGLASS);
  if (at < 0) return null;
  const tail = segment.slice(at + HOURGLASS.length).trim();
  return tail || null;
}

/** The Fable run cut mid-number by a narrow pane: `ƒ ━━── 69…` at the end of the
 *  row. Same anchor as `FABLE_RUN` so it can never reach across into another
 *  segment's digits. */
const FABLE_CUT = new RegExp(`ƒ[^%\\d]*(\\d{1,3})${CUT}\\s*$`, 'u');

/**
 * The Fable sub-window's percentage, out of the 7D segment that carries it.
 *
 * THREE STATES ON THE ROW, and only the first of them is a number. The estate's
 * `statusline-command.sh` names them under its own "THREE STATES, deliberately
 * distinct" heading:
 *
 *   `ƒ ━━── 32%`   a vouched sample
 *   `ƒ ⋯`          the pool exists and the number is currently unvouched
 *   (nothing)      no evidence this account has a Fable pool at all
 *
 * The last two are `null` here, and on an UNCUT row both draw as `n/a` in the
 * unknown tone, which is the correct reading of both: the app has no number.
 * Only the tombstone's meaning is lost by that collapse, and it is not lost
 * silently - the whole row hangs on the read block's `title`, where `ƒ ⋯` is
 * legible as itself.
 *
 * A FOURTH SHAPE IS NOT ON THIS LIST AND IS NOT THIS FUNCTION'S: a row the pane
 * cut before the figure. It is null here too, and `fableWindow` below is what
 * tells it apart from these two, because `n/a` would be this app calling its own
 * width an absent pool. See `StatuslineWindow.cut`.
 */
function fableIn(segment: string): number | null {
  const run = FABLE_RUN.exec(segment);
  if (run) {
    const n = Number(run[1]);
    return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
  }
  const cut = FABLE_CUT.exec(segment);
  return cut ? forcedPercent(cut[1]) : null;
}

/** The row's own truncation mark, and it can only be the LAST thing on the row:
 *  the TUI cuts its statusline to the pane width with a single U+2026. A `…` at
 *  the end of a segment is therefore the pane running out inside that segment,
 *  which is a different fact from a segment the lane never printed. */
const CUT_AT_END = new RegExp(`${CUT}\\s*$`);

/** The tombstone: `ƒ ⋯`, the estate's spelling for "the pool exists and the
 *  number is currently unvouched". U+22EF, and NOT the U+2026 the TUI truncates
 *  with; the two look alike and mean opposite things. */
export const FABLE_TOMB = /ƒ\s*\u{22EF}/u;

/**
 * The Fable sub-window, figure and cut together.
 *
 * THE TOMBSTONE OUTRANKS THE CUT, which is the one subtlety here. `ƒ ⋯` is a
 * reading in its own right - the lane says it has a pool and no vouched sample -
 * so a row that also ran out of pane somewhere further right has still told this
 * app what it knows about Fable, and the honest drawing of that stays `n/a`.
 * Only a row with no Fable figure AND no tombstone AND its own `…` at the end is
 * a Fable window this app lost to its own width. That covers both shapes
 * measured on 2026-08-17: the cut inside the number (`ƒ ━━── 5…`) and the cut
 * that fell before the `ƒ` ever arrived.
 */
function fableWindow(segment: string): StatuslineWindow {
  const left = fableIn(segment);
  return {
    left,
    // The scoped window has no reset of its own on this row; the `⏳` in this
    // segment belongs to 7D and is already relayed there.
    resetText: null,
    cut: left === null && !FABLE_TOMB.test(segment) && CUT_AT_END.test(segment),
  };
}




/** Either battery glyph opening a segment: a head that PROMISES a window. */
const BATTERY_HEAD = /^[\u{1F50B}\u{1FAAB}]/u;

/** A reset tail in the script's countdown spelling (`54m`, `4h6m`, `51h19m`,
 *  `2d3h`). Only a PURE duration is read, and only to bound it: a tail this
 *  does not match is not provably impossible and rides verbatim. */
const DURATION_TAIL = /^(?:(\d+)d\s*)?(?:(\d+)h\s*)?(?:(\d+)m)?$/;

/** A tail of digits and nothing else: a countdown the wrap cut mid-number
 *  (`⏳ 5` out of `⏳ 54m`). No spelling the lane prints. */
const BARE_DIGIT_TAIL = /^\d+$/;



/** A whole clock time with no day, which is what `format_reset_at` prints for
 *  a reset LATER TODAY (`%-I:%M%P`, with a leading-zero `%I` fallback). It is
 *  digit-led, so without this it reads as a countdown cut mid-token. */
const BARE_CLOCK = /^\d{1,2}:\d{2}(?:am|pm)$/;

/** The day-named clock spelling WHOLE, exactly as the script prints it
 *  (`format_reset_at`: `%a %-I:%M%P`, e.g. `Sun 11:59am`, and a `%I` fallback
 *  that allows a leading zero on the hour). */
const DAY_CLOCK = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}:\d{2}(?:am|pm)$/;

/** Any leading fragment of that spelling: `W`, `We`, `Wed`, `Wed 4:0`,
 *  `Wed 4:00a`. The whole spelling matches this too, so torn-ness is this
 *  matching AND {@link DAY_CLOCK} not matching. The script prints complete
 *  spellings only, so a tail that stops partway through one is a wrap cut,
 *  not a reading - the sweep evidence shows exactly these fragments relayed
 *  as 7D resets at pane widths 144-152 before the join was fixed. */
const DAY_CLOCK_TORN =
  /^(?:M(?:on?)?|T(?:ue?|hu?)?|W(?:ed?)?|F(?:ri?)?|S(?:at?|un?)?)(?: \d{0,2}(?::\d{0,2}(?:[ap]m?)?)?)?$/;

/** A tail the script has no spelling for, provably cut mid-token: a leading
 *  fragment of the day-named clock spelling, or a digit-led tail that is not
 *  a whole countdown (`51h19` out of `51h19m`). Tails carrying the TUI's own
 *  `…` cut are exempt - a truncated tail is the pane running out, relayed
 *  verbatim with its ellipsis - and a tail in neither family (a spelling this
 *  app has never seen) still rides verbatim rather than being refused. */
function tornTailSpelling(tail: string): boolean {
  if (tail.includes(CUT)) return false;
  if (DAY_CLOCK_TORN.test(tail) && !DAY_CLOCK.test(tail)) return true;
  // A WHOLE CLOCK TIME IS A READING, NOT A CUT. `5:10pm` is digit-led and is
  // not a duration, which is the same shape as `51h19` out of `51h19m`, so the
  // digit rail below refused it. The script prints this spelling for a reset
  // later today, so it is the commonest 5H tail there is.
  if (BARE_CLOCK.test(tail)) return false;
  return /^\d/.test(tail) && durationMinutes(tail) === null;
}

const FIVE_HOUR_MINUTES = 5 * 60;
export const SEVEN_DAY_MINUTES = 7 * 24 * 60;

/** The countdown a tail claims, in minutes, or null when the tail is not a
 *  pure duration and therefore proves nothing either way. */
function durationMinutes(tail: string): number | null {
  const m = DURATION_TAIL.exec(tail);
  if (!m || (m[1] === undefined && m[2] === undefined && m[3] === undefined)) return null;
  return Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

/** One window's read plus what its shapes proved about the row around it. */
interface WindowParse {
  win: StatuslineWindow;
  torn: boolean;
  impossible: boolean;
}

/** One window off its own segment. The percentage is read only from the part
 *  BEFORE the Fable run, so the 7D window can never pick up Fable's number.
 *
 *  `capMinutes` is the window's own span. There used to be a second parameter
 *  saying day names were impossible on the five hour window; it was true until
 *  2026-09-20 and is retired above with the reason.
 *
 *  WHAT THE `…` CUT EXEMPTS, exactly: the two head-promise checks (a battery
 *  or CTX head with no percentage behind it, and a trailing hourglass with no
 *  tail) and the tail-spelling completeness rail, because on a row the TUI
 *  itself truncated those absences are the pane running out. The
 *  double-hourglass and bare-digit-tail checks fire regardless of a cut - the
 *  cut is a single `…` at the row's END, and neither shape can be its work -
 *  and no cut can make an impossible tail possible. */
export function windowIn(segment: string, capMinutes: number): WindowParse {
  const fableAt = segment.search(/ƒ/u);
  const head = fableAt < 0 ? segment : segment.slice(0, fableAt);
  const left = percentIn(head);
  const cut = segment.includes(CUT);
  let resetText = hourglassTail(segment);
  // A battery head with no reading behind it, or a naked trailing hourglass:
  // the estate prints neither, so the row lost bytes mid-segment.
  let torn = !cut && (left === null || (segment.includes(HOURGLASS) && resetText === null));
  let impossible = false;
  if (resetText !== null) {
    if (resetText.includes(HOURGLASS) || BARE_DIGIT_TAIL.test(resetText)) {
      // Two windows' tails on one segment, or a countdown cut mid-number.
      resetText = null;
      torn = true;
    } else if (tornTailSpelling(resetText)) {
      // A fragment of a spelling the script only ever prints whole (`We`,
      // `Wed 4:0`, `51h19`): unreachable through the fixed join, kept so a
      // join regression refuses loudly instead of relaying a partial reading.
      resetText = null;
      torn = true;
    } else {
      const minutes = durationMinutes(resetText);
      

      if (minutes !== null && minutes > capMinutes) {
        resetText = null;
        impossible = true;
      }
    }
  }
  /* The window is CUT, not absent, when the pane ran out inside it: no figure
   * read, and the row's own truncation mark at the end of this very segment.
   * `left !== null` is never cut however the segment ends, because a figure
   * that read is a figure this app has. */
  return { win: { left, resetText, cut: left === null && CUT_AT_END.test(segment) }, torn, impossible };
}

/**
 * The statusline, read into fields.
 *
 * Called with whatever `ChromeScan.statusline` holds, which is the row the pane
 * is already showing. Every field is null until a segment says otherwise.
 */
export function statuslineRead(statusline: string | null): StatuslineRead {
  const blank: StatuslineRead = {
    family: 'claude', version: null, seat: null, model: null, effort: null, speed: null, ctx: null,
    compactions: null,
    fiveHour: NO_WINDOW, sevenDay: NO_WINDOW, fable: NO_WINDOW,
    /* Null, not NO_WINDOW: no Claude row names a monthly window, and an empty
     * window object here would put a `MONTHLY n/a` slot on every Claude lane -
     * a named absence for a meter that never existed, which is the same defect
     * `meteredWindows` exists to stop for 5H and Fable on a Codex row. */
    monthly: null,
    relay: null,
    dropped: [],
    unparsed: false, refused: null,
  };
  if (!statusline) return blank;

  /* The Codex branch, tried FIRST and entered only by a row with no Claude
   * segment head that full-matches the Codex shape. A Claude fixture always
   * carries a head or a `│`, so it can never land here; a Codex row carries
   * neither, so it would otherwise fall through every Claude anchor below and
   * come back `unparsed` when its numbers are sitting in plain text. */
  const codex = codexStatuslineRead(statusline);
  if (codex) return codex;

  const out: StatuslineRead = { ...blank };
  let torn = false;
  let impossible = false;
  let sawFive = false;
  let sawSeven = false;
  const relayed: string[] = [];
  const dropped: string[] = [];
  for (const rawSegment of relayedStatuslineSegments(statusline)) {
    const segment = trimSegment(rawSegment);
    let known = false;
    if (segment.startsWith('\u{1F464}')) {
      known = statuslineSeat(rawSegment) !== null;
    } else if (segment.startsWith('\u{1F916}')) {
      const model = segment.slice('\u{1F916}'.length).trim();
      known = model !== '' && !model.includes(HOURGLASS);
      // A model wearing a reset tail is an orphaned `⏳` row the join grafted
      // onto the identity segment: the name is not trustworthy through that.
      if (model.includes(HOURGLASS)) torn = true;
      else if (model) {
        

        const words = model.split(/\s+/);
        const tail = words.length > 1
          ? EFFORT_TOKENS[words[words.length - 1].toLowerCase()]
          : undefined;
        if (tail) {
          out.model = words.slice(0, -1).join(' ');
          out.effort = tail;
        } else {
          out.model = model;
        }
      }
    } else if (segment.startsWith('\u{1F9E0}') && segment.includes('CTX')) {
      known = true;
      /* `percentIn` takes the FIRST percentage in the segment, so the badge's
       * trailing `🔄 3` cannot be mistaken for the reading: it carries no `%`
       * and it comes after the one that does. */
      out.ctx = percentIn(segment);
      out.compactions = compactionsIn(segment);
      // The CTX head promises a percentage the same way a battery head does.
      if (out.ctx === null && !segment.includes(CUT)) torn = true;
    } else if (segment.startsWith('\u{1F504}')) {
      known = true;
      /* THE BADGE STANDING ALONE IS STILL THE COUNT. The estate appends
       * `🔄 N` to the CTX segment, but when the harness hands it no context
       * figure at all there is no CTX segment to append to and the script
       * makes the badge the whole piece (`statusline-command.sh`: "Append
       * compaction badge" - the `else` arm is `ctx_seg="$compact_badge"`).
       * The grammar arbiter above already knew that shape and this read did
       * not, so a compacted session with no context reading relayed its
       * compaction count nowhere: an absent badge and a badge the app skipped
       * are the same picture on the dock, and one of them is a lie. */
      out.compactions = compactionsIn(segment);
    } else if (FIVE_HEAD.test(segment)) {
      known = true;
      sawFive = true;
      const five = windowIn(segment, FIVE_HOUR_MINUTES);
      out.fiveHour = five.win;
      torn = torn || five.torn;
      impossible = impossible || five.impossible;
    } else if (SEVEN_HEAD.test(segment)) {
      known = true;
      sawSeven = true;
      const seven = windowIn(segment, SEVEN_DAY_MINUTES);
      out.sevenDay = seven.win;
      out.fable = fableWindow(segment);
      torn = torn || seven.torn;
      impossible = impossible || seven.impossible;
    } else if (BATTERY_HEAD.test(segment) && !segment.includes(CUT)) {
      // A battery glyph with neither window name behind it (`🔋` alone off a
      // 47..80 cell wrap): the head survived the join, the window did not.
      torn = true;
    }
    (known ? relayed : dropped).push(rawSegment);
  }

  out.relay = relayed.length > 0 ? relayed.join(' │ ') : null;
  out.dropped = dropped;

  /* THE LOUD REFUSAL for a window that vanished WHOLE. The estate's script
   * prints both battery windows on every Claude row, and only the TUI's own
   * `…` cut may remove one, so a row carrying exactly one window that parsed
   * while the other is absent head-and-tail, with no cut to excuse it, is a
   * reassembled row - the quiet-n/a half of the 09:47Z defect (whole windows
   * gone at widths 34, 79-80, 107-108, 128-138 beside healthy readings).
   * Unreachable through the fixed join; it exists so a join regression drops
   * the untrusted segment instead of typesetting `n/a` beside a battery nobody
   * should trust. */
  

  if (!statusline.includes(CUT) && sawFive && !sawSeven && out.fiveHour.left !== null) {
    torn = true;
  }
  if (!statusline.includes(CUT) && sawSeven && !sawFive) out.fiveHourOmitted = true;

  out.seat = statuslineSeat(statusline);

  /* Judged BEFORE the refusal empties the fields: `unparsed` answers "did the
   * parser understand this row", and a refused row was understood only too
   * well. Unknown segments stay in the diagnostic drop list either way. */
  out.unparsed = out.seat === null && out.model === null && out.ctx === null
    && out.fiveHour.left === null && out.sevenDay.left === null && out.fable.left === null
    && out.fiveHour.resetText === null && out.sevenDay.resetText === null;

  /* THE REFUSAL, whole or not at all: on a row proven reassembled, every digit
   * is as unvouched as the one that tripped the rail, so none of them may keep
   * a battery. Known identity segments may still relay, while the untrusted
   * segment stays in the diagnostic drop list. `impossible-tail` outranks
   * `torn-row`: it is the sharper claim about what happened. */
  out.refused = impossible ? 'impossible-tail' : torn ? 'torn-row' : null;
  if (out.refused) {
    out.ctx = null;
    out.compactions = null;
    out.fiveHour = NO_WINDOW;
    out.sevenDay = NO_WINDOW;
    out.fable = NO_WINDOW;
    /* Already null on every path that reaches here - the Claude branch never
     * names a monthly window - and cleared anyway so a refusal cannot become
     * the one place a window survives the emptying. */
    out.monthly = null;
  }
  return out;
}




/** The wall banner's two spellings, as the CLI paints them: the warning glyph
 *  then `Usage limit reached ...` on one row and `/usage-credits ...` on its
 *  companion. Case exact, because these are the CLI's own bytes and a row
 *  this test cannot name must keep drawing rather than be guessed spent. */
const WALL_NOTE = /^\u26A0\uFE0F?\s*(?:Usage limit reached\b|\/usage-credits\b)/u;

/** True for the CLI's usage-wall banner row itself, either spelling, with no
 *  judgement about whether it is spent. The statusline hold's emergency
 *  bypass (lib/veil, r16 finding P2-3) needs the RECOGNITION on its own: a
 *  scan carrying a live wall may not sit out the resize quiet window, so the
 *  regex is shared through this reader instead of being retyped there. */
export function wallNote(note: string): boolean {
  return WALL_NOTE.test(note.trim());
}

/** How much of a window must remain before a wall notice is called spent.
 *  A live wall sits at 0 percent; the floor is above the worst rounding the
 *  estate's script could print for a just-walled window, and far below any
 *  reading a lane that truly continued shows. Between the two, the banner
 *  draws: the cost of a stale banner is annoyance, the cost of a hidden live
 *  wall is a lane quietly grey. */
const WALL_SPENT_FLOOR = 5;

/**
 * True only for a usage-wall banner row that the same screen's statusline
 * refutes: every window the row proves reads at or above the floor. Everything
 * else - not a wall row, no statusline, an unparsed or refused read, a window
 * missing or unreadable or cut, any window under the floor - answers false and
 * the note is relayed as it always was.
 */
export function spentWallNote(note: string, statusline: string | null): boolean {
  if (!WALL_NOTE.test(note.trim())) return false;
  if (statusline === null) return false;
  const read = statuslineRead(statusline);
  if (read.unparsed || read.refused !== null) return false;
  /* Both metered windows must SPEAK. On a Codex-family row the five hour
   * window does not exist and this stays open, which is right: the banner
   * under test is the Claude CLI's, and a screen whose statusline cannot
   * vouch for the Claude windows cannot vouch the banner spent either. */
  if (read.fiveHour.left === null || read.sevenDay.left === null) return false;
  if (read.fiveHour.left < WALL_SPENT_FLOOR || read.sevenDay.left < WALL_SPENT_FLOOR) return false;
  /* The Fable pool rides the 7D segment on seats that have one. A figure the
   * pane CUT is not an absence: under the cut could sit a zero, and a zero
   * there is a wall this seat can really hit. An uncut row with no `f` run is
   * a seat with no such pool, and proves nothing about the banner. */
  if (read.fable.left !== null && read.fable.left < WALL_SPENT_FLOOR) return false;
  if (read.fable.left === null && read.fable.cut) return false;
  return true;
}

/**
 * POSITIVE proof of a LIVE wall on one screen (r17 finding P2-1, STALEWALL).
 *
 * `spentWallNote` answers a different question - "may this banner be HIDDEN"
 * - and it fails OPEN on purpose: a banner nothing refutes keeps drawing,
 * because the cost of a stale banner is annoyance and the cost of a hidden
 * live wall is a lane quietly grey. The statusline hold's emergency bypass
 * borrowed that fail-open answer, and inherited its direction backwards: a
 * STALE banner beside a null or torn statusline was "not refuted", so a mere
 * resize published the uncertain mirror at once and stood the old banner up
 * as a current emergency.
 *
 * A bypass is a claim that an emergency is KNOWN, and knowledge needs
 * corroboration, not the absence of refutation. This answers true only when
 * the row is the wall banner AND the same scan's statusline is on screen,
 * parsed, unrefused, and proves at least one metered window at the wall
 * (under {@link WALL_SPENT_FLOOR}) - the lane itself testifying that a
 * window is exhausted. Null, torn, cut or silent evidence answers false: the
 * hold then holds exactly as it does for every routine reading, and the
 * banner still draws through the ordinary note path, judged by
 * `spentWallNote` as always.
 *
 * THE PRICE, STATED. A REAL wall whose own scan's statusline is torn waits
 * out the hold like any reading - its banner may be filtered against the
 * held healthy mirror for at most the hold's settle - and surfaces the tick
 * the statusline reads clean, which for a genuine wall is the next whole
 * repaint. A REAL wall beside a readable walled statusline bypasses in its
 * own tick, which is the whole of r16 finding P2-3, kept.
 */
export function liveWallNote(note: string, statusline: string | null): boolean {
  if (!WALL_NOTE.test(note.trim())) return false;
  if (statusline === null) return false;
  const read = statuslineRead(statusline);
  if (read.unparsed || read.refused !== null) return false;
  const atWall = (left: number | null): boolean => left !== null && left < WALL_SPENT_FLOOR;
  return atWall(read.fiveHour.left) || atWall(read.sevenDay.left) || atWall(read.fable.left);
}

/**
 * The seat the lane says it is on, off its own statusline: the `👤` segment,
 * minus the glyph, minus the email. `claude-gamma` out of
 * `👤 claude-gamma · user@example.com`.
 *
 * Null when there is no such segment, and that null is the point. The account
 * switcher's confirmation names the seat the operator is LEAVING, and the only
 * truthful source for that is the lane itself - a seat read from DMUX's own
 * store would be the seat DMUX last asked for, which is exactly the reading
 * that goes stale when a rotation silently lands somewhere else. If the lane
 * has not said, the dialog says it does not know rather than guessing.
 */
export function statuslineSeat(statusline: string | null): string | null {
  if (!statusline) return null;
  const segment = statuslineSegments(statusline).find((s) => s.startsWith('\u{1F464}'));
  if (!segment) return null;
  const body = segment.slice('\u{1F464}'.length).trim();
  const seat = body.split('·')[0].trim();
  return seat || null;
}