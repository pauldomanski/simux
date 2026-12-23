import { readModelPicker } from './modelPick';
/* THE USAGE WALL READING LIVES IN lib/usageWall, a pure module the Oracle's phone
 * API imports as it is (SPEC section 12 question 6). It is re-exported here so
 * every caller of lib/chrome is unchanged. */
import {
  CUT,
  FABLE_TOMB,
  NO_WINDOW,
  SEVEN_DAY_MINUTES,
  SEVEN_HEAD,
  type StatuslineWindow,
  percentIn,
  statuslineSegments,
  windowIn,
} from './usageWall';
export {
  CODEX_STATUS,
  isCodexStatusRow,
  liveWallNote,
  spentWallNote,
  statuslineRead,
  statuslineSeat,
  statuslineSegments,
  wallNote,
} from './usageWall';
export type {
  StatuslineRead,
  StatuslineRefusal,
  StatuslineWindow,
} from './usageWall';




/** What the scan concluded about the grid it was shown. */
/**
 * WHAT A SCAN PROVES ABOUT THE COMPOSER BOX the operator types into. The four
 * names are the complete vocabulary, exhaustive and mutually exclusive, which
 * is the whole point of the field: the measurement always had this truth
 * table, and the pair of booleans that used to carry it could also spell a
 * fifth state no scanner ever wrote.
 *
 * `unknown` means nothing proved this box: every refusal answers it, and a
 * gate reads it as no proof at all.
 *
 * `empty` means the box is PROVEN empty, either by a bare prompt or by the
 * pane's cell attributes identifying its own dim placeholder or prompt
 * suggestion (see {@link ChromeRow.afterPromptGhost}). It is the one name a
 * reply may submit over.
 *
 * `draft` means the box holds ink that is not the TUI's own furniture. A box
 * taller than its one-line resting height earns it even when the extra row is
 * blank, because that row is a parked soft newline and a command typed under
 * it would ride out mid-message and never execute.
 *
 * `ambiguous` means the row proves NEITHER, which is why this was never a
 * boolean. A known Claude hint or Codex placeholder in a string-only scan
 * carries bytes with no provenance: the TUI writes them while the box is
 * empty, and the operator can park the same words. A typed pick refuses over
 * it exactly as over a proven draft. Only the real pane's dim cell attribute
 * can promote those same bytes to proven furniture.
 */
export type ComposerState = 'unknown' | 'empty' | 'draft' | 'ambiguous';

export interface CliInputRows {
  top: number;
  bottom: number;
  gridRows: number;
  cols: number;
}

export interface ChromeScan {
  /** Scanner provenance for guarded Claude queue delivery. */
  family?: 'claude' | 'codex';
  /** Claude has queued messages and its one-row input is empty. */
  queued?: boolean;
  /** The queue's placeholder says Enter EDITS a queued message ("Press up to select a queued message, then Enter to edit
   *  it", CLI 2.1.314), so no Enter is pressed after a send to send the queue now (lib/composer deliverDraft). Absent on
   *  every other placeholder, which keeps that Enter as before. */
  queueEnterEdits?: boolean;
  /** An active Claude usage limit dialog, never a historical transcript line. */
  usageLimit?: { period: string; reset: string | null };
  /** Claude input borders only, excluding its status tail, in viewport coordinates. */
  cliInput?: CliInputRows;
  /** Rows newly proven, counted from the bottom. 0 supplies no new crop. */
  rows: number;
  /** The statusline's text, verbatim. A statusline the pane hard-wrapped is
   *  REJOINED EXACTLY - continuation rows concatenated in order, adding
   *  nothing, and removing only the cell the GRID strands in front of a
   *  two-cell glyph it could not fit (see {@link seamJoin}, which is where
   *  that is argued) - and only distinct statusline rows are joined with one
   *  space. Null when no statusline row is on screen. This is the lane's OWN
   *  read - seat, model, context, batteries - relayed rather than recomputed,
   *  so the dock and the lane cannot disagree about a number. */
  statusline: string | null;
  

  shells: string | null;
  /** The permissions/mode line (`⏵⏵ bypass permissions on · 1 monitor · …`).
   *  The TUI's monitor COUNT rides on this row, not on its own. */
  mode: string | null;
  /** The monitor and task rows the TUI stacks below the mode line, verbatim and
   *  in screen order. Empty when there are none. */
  tasks: string[];
  /** Tail rows the scanner recognised as the TUI's own but cannot NAME,
   *  verbatim and in screen order. Empty when there are none.
   *
   *  Relayed, never parsed, and deliberately not folded into {@link tasks}:
   *  `tasks` is COUNTED, and a row this app cannot name may be shown but may
   *  not be counted. Putting `🧩 sub-agent: codex` into the monitor tally would
   *  be the app inventing a fact about the lane. */
  notes: string[];
  /** A mode label from a trusted non-grid source, when one exists. The Claude
   *  grid scanner always answers null: its opening rule uses the same free-form
   *  byte shape for modes and session names, so text alone proves neither. */
  mark: string | null;
  /** The free-form label on a fully proven Claude opening rule. Never draw
   *  this directly. The dock must apply app-owned lane identity and supported
   *  badge policy first. Absent when the scan did not prove an opening rule. */
  ruleLabel?: string | null;
  /**
   * Why `rows` is what it is. Null on a clean full match.
   *
   * **`partial-tail` IS NOT A REFUSAL.** It carries `rows > 0` and means the
   * scan hid the proven run at the bottom and left one row it could not
   * classify visible. Every consumer must gate on `rows`, never on
   * `reason !== null`, or a partial reading is thrown away as if it were a
   * refusal and the whole band comes back.
   */
  reason:
    'no-prompt' | 'no-rule' | 'no-closing' | 'unknown-row' | 'overrun' | 'partial-tail' | null;
  /** The pane bottom cut a continued composer before its closing rule.
   *
   * Positive only on the narrow no-closing shape where the opening rule and
   * prompt were proven and at least one physical composer row follows the
   * prompt. A viewport that genuinely ends at the prompt stays false, so its
   * pane fault remains loud. The publish seam uses this to retain the last
   * good chrome while DMUX's own bottom edge covers the growing composer. */
  composerCovered?: boolean;
  /** A known dialog whose bottom rows need the operator now. Optional and false
   *  are one state. This bypasses every crop and display hold. */
  actionable?: boolean;
  

  choices?: readonly DialogChoice[];
  

  dialogLines?: readonly string[];
  /**
   * THE DIALOG ON SCREEN IS THE CLI'S OWN MODEL PICKER. Optional and false are
   * one state.
   *
   * Read for one caller and one decision (PICKCHORD item 2, 2026-08-23). The
   * estate's dialog law says this app may never answer another actor's
   * question, and the dock refuses every pick while any dialog stands. The
   * model picker is the one exception the evidence supports: the ONLY way that
   * screen exists is somebody asking for a model, and answering it is exactly
   * what the operator's press asked for. Every other dialog, a permission
   * question first of all, stays refused.
   *
   * TWO THINGS HAVE TO BE TRUE, and the second is the bound: the picker reads
   * off this window ({@link readModelPicker}, whose foot match is the proof
   * the screen is that picker), and the scan proved NO composer. A picker
   * shape on a screen whose composer is proven is a capture somebody pasted
   * into the conversation, and this flag stays absent there.
   */
  modelPicker?: boolean;
  

  laneExit?: boolean;
  /**
   * THE PANE IS HELD IN TMUX COPY MODE, proven by the position indicator tmux
   * paints over the TOP row of what every attached client sees. Optional and
   * absent are one state, and absent is the default, so no existing consumer
   * changes meaning: the veil, the clip, the lock and the dock all read
   * exactly the fields they read before this existed, and no refusal or crop
   * arithmetic consults it.
   *
   * POSITIVE KNOWLEDGE ONLY, from {@link isCopyModeTopRow}, which carries the
   * measurement (tmux 3.4, this server, 2026-08-24). A row that merely could
   * be copy mode leaves this absent.
   *
   * Read for one caller and one decision: `ctrlCEvent` in TerminalPane. Every
   * DMUX lane is a tmux client with `mouse on`, so a drag or a wheel puts the
   * PANE into copy mode; the highlight is painted SERVER side (xterm's
   * hasSelection() stays false throughout, tests/clipboard.test.ts records
   * the measurement), no client-side clear removes it, and while the mode
   * holds every key lands in tmux's copy-mode key table, so a released 0x03
   * is not an interrupt and an aimed clear types into a table that eats it.
   * The cancel this proof licenses is `q`, measured bound to
   * `send-keys -X cancel` in this server's copy-mode table (`tmux list-keys
   * -T copy-mode`, 2026-08-24, beside C-c and Escape).
   */
  copyMode?: boolean;
  /**
   * The furniture's OWN height in rows: the top of the proven chrome down to
   * the last NON-BLANK row of the grid, inclusive. 0 on every refusal.
   *
   * NOT {@link rows}, and the difference is the whole reason the veil's failure
   * 2 failed. `rows` is a DISTANCE TO THE GRID'S BOTTOM, blanks included, so it
   * moves one for one with any row count fed back into it; this is a HEIGHT and
   * does not move at all, because a TUI's chrome grows with its draft, with the
   * remote's own state and with COLUMNS, never with rows. The clip wants the
   * first. The RESIZE may only ever have the second
   * (baton/ROW-VEIL-decision.md section 10.4 and 10.5).
   */
  bandRows: number;
  

  tailRows: number;
  /**
   * The tail's OWN ink height, {@link tailRows} less the blanks the TUI left
   * under its last inked row. 0 on every refusal.
   *
   * WHAT THE RESIZE MAY HAVE, and it stands to {@link tailRows} exactly as
   * {@link bandRows} stands to {@link rows}: a distance fed back into a resize
   * has unit gain and runs away, a height has zero gain and settles in one
   * step (see src/lib/paneLock.ts's header). Since the cutover the pane lock
   * grows the grid by THIS number, because the rows that must fall below the
   * locked box are the tail's and no longer the whole chrome's: growing by the
   * whole band would push the composer under the card's own bottom edge, which
   * is the one thing stage A exists to stop.
   */
  tailBandRows: number;
  /**
   * A current upper bound on how many rows of an earlier tail proof may still
   * be retained while this scan refuses. Zero means reveal the earlier tail.
   *
   * This never authorises a new crop. A nonzero value comes only from a current
   * composer boundary or anchored footer suffix. A refusal with neither sets
   * zero, and the pane may use either value only to clamp an older proof
   * downward. That keeps a changed footer from turning yesterday's larger tail
   * into hidden operator draft rows.
   */
  retainedTailRows?: number;
  /** The ink-height counterpart of {@link retainedTailRows}, used only to
   * clamp the older height that holds the grid floor through the refusal. */
  retainedTailBandRows?: number;
  

  composer: ComposerState;
}

/** The tail's fields when there is no proven tail to read. Named so a new
 *  refusal path cannot forget a field and quietly relay the LAST scan's shells
 *  row over a screen that no longer has one.
 *
 *  `bandRows` rides here for exactly that reason: a refusal proved no
 *  furniture, so it may not hand the pane lock a height to grow by, and putting
 *  the 0 in this one object is what stops a new refusal path forgetting it.
 *
 *  `tailRows` and `tailBandRows` ride here for the same reason and it is the
 *  sharper one since the composer cutover: they are the numbers the CLIP and
 *  the RESIZE read, so a refusal path that forgot one of them would hide rows
 *  off a screen this scanner just said it could not read. Fail closed means
 *  hide NOTHING, and here that is spelled 0. */
export const NO_TAIL: Pick<
  ChromeScan,
  'shells' | 'mode' | 'tasks' | 'notes' | 'mark' | 'bandRows' | 'tailRows' | 'tailBandRows'
  | 'composer'
> = {
  shells: null, mode: null, tasks: [], notes: [], mark: null, bandRows: 0,
  tailRows: 0, tailBandRows: 0,
  /* `composer` rides here for the third reason: a refusal proved no composer
   * box, so it may not hand a pick a reading of one, and `unknown` is the word
   * for that. It was an absent field while the measurement was a pair of
   * optional booleans, which meant every refusal path stated it by saying
   * nothing; naming it here is what stops a new one saying something. */
  composer: 'unknown',
};

/** Blank rows at the very bottom of the grid, counted upward.
 *
 *  The one number that separates a chrome band's own HEIGHT from its DISTANCE
 *  to the grid's bottom, and it is shared by both scanners so the two cannot
 *  come to disagree about what a blank row is. A row is blank when it holds no
 *  ink at all: the grid pads with spaces and a padded row is an empty one.
 *
 *  Read over the WHOLE grid rather than over a scanner's own window, because
 *  the quantity is about where the TUI stopped drawing, and a window that ends
 *  above the last blank would under-count it. */
export function trailingBlankRows(grid: ChromeGrid): number {
  let blank = 0;
  for (let i = grid.length - 1; i >= 0; i -= 1) {
    const row = grid[i];
    if ((typeof row === 'string' ? row : row.text).trim() !== '') break;
    blank += 1;
  }
  return blank;
}

/** A proven crop's `rows` turned into the furniture's own ink height. Never
 *  negative, and never larger than the crop it came from. */
export function bandOf(grid: ChromeGrid, rows: number): number {
  return rows > 0 ? Math.max(0, rows - trailingBlankRows(grid)) : 0;
}

/** The label at the right-hand end of a PROVEN opening rule, or null.
 *
 *  The bytes alone do not prove whether this is a session name or a mode. The
 *  second argument is therefore mandatory for acceptance and is supplied only
 *  by the two scan returns that already proved the opening rule, prompt,
 *  bounded composer and closing rule. The returned label is evidence for the
 *  dock policy below, never a drawing instruction by itself. */
export function ruleMark(rule: string, proven = false): string | null {
  if (!proven) return null;
  const m = /[─━]\s+([^─━\s][^─━]*?)\s*[─━]*\s*$/.exec(rule);
  const label = m?.[1]?.trim();
  return label ? label : null;
}

export interface RuleMarkPolicy {
  mark: string | null;
  /** False means the rule label collided with app-owned identity and cannot
   *  retire the app's trusted session pick. */
  decisive: boolean;
}

const SUPPORTED_RULE_MARKS = new Set(['ultracode']);

/** Turn a proven rule label into dock evidence using facts outside the grid.
 *  Trusted non-grid marks retain their existing open vocabulary. Native rule
 *  labels are accepted only for supported badges, and every source is refused
 *  when it exactly matches the selected lane or seat identity. */
export function ruleMarkPolicy(
  trustedMark: string | null | undefined,
  ruleLabel: string | null | undefined,
  identities: readonly (string | null | undefined)[] = [],
): RuleMarkPolicy {
  const trusted = trustedMark?.trim() || null;
  const label = ruleLabel?.trim() || null;
  const candidate = trusted ?? label;
  if (candidate === null) return { mark: null, decisive: true };
  const key = candidate.toLowerCase();
  if (identities.some((identity) => identity?.trim().toLowerCase() === key)) {
    return { mark: null, decisive: false };
  }
  if (trusted !== null) return { mark: trusted, decisive: true };
  return {
    mark: SUPPORTED_RULE_MARKS.has(key) ? label : null,
    decisive: true,
  };
}



export const CHROME_SCAN_ROWS = 14;



export const COMPOSER_DRAFT_ROWS = 48;

/** The window {@link scanChrome} reads: the tail's own rows plus the draft's.
 *
 *  WIDENING IT ADDS PROOFS AND MOVES NONE, which is the property that makes it
 *  safe rather than merely bigger. The prompt is chosen as the BOTTOM-MOST
 *  prompt row in the window, so every grid that proves today picks the same row
 *  out of a taller window and answers exactly what it answered before; only a
 *  grid that used to refuse for want of a prompt or a rule above it can change.
 *  The dialogs the fail-closed law is about are in that unchanged set: a trust
 *  or login prompt is itself the bottom-most `❯` with no rule over it, so it
 *  still refuses at `no-rule`. A numbered question or confirm dialog is also
 *  marked actionable, which clears a caller's prior crop immediately. */
export const COMPOSER_SCAN_ROWS = CHROME_SCAN_ROWS + COMPOSER_DRAFT_ROWS;

/** The composer prompt glyph. `❯` is what the estate's TUIs render; `›` is
 *  kept because the operator's own screenshot of the same row shows it, and a
 *  scanner that recognises only one spelling goes quietly blind on the other
 *  terminal font. */
const PROMPT_CHARS = ['❯', '›'];

/** Leading glyphs of a statusline row, including the wrapped continuations a
 *  narrow pane produces: the operator's screenshot shows the 5H battery
 *  starting its own row. `🪫` is not decoration - the statusline swaps the
 *  full battery for it when a window runs low, so a scanner that only knows
 *  `🔋` goes blind at exactly the moment the reading matters most (measured
 *  live: `🪫 5H ░░░░░░░░ 8%`). `→` opens the router's "next seat" segment.
 *
 *  `🔄` is the compaction badge the estate appends INSIDE the CTX segment, and
 *  it is in this list for the same reason `🪫` is: on a narrow pane the CTX
 *  segment wraps and the badge starts its own row, so a scanner that does not
 *  know the glyph drops the count at exactly the width where the row is
 *  hardest to read. Joined with the row above it, the badge lands back in the
 *  CTX segment it belongs to and `compactionsIn` finds it there.
 *
 *  `⛔` is the OTHER spelling of the row's last segment, and it was the one
 *  glyph the script prints as a segment head that this list did not carry.
 *  The estate's cap-escalation hint has two spellings and the script picks by
 *  how spent the window is: `→ next: <seat>` at 80 percent used, and
 *  `⛔ capped → /login <email>` at 99 (`statusline-command.sh`, the
 *  cap-escalation block). The grammar arbiter below already spells both
 *  ({@link G_ROUTER}), so the code and its own grammar disagreed: with only
 *  `→` listed, a pane repainting row by row - which sets no wrap flag - could
 *  not claim a `⛔`-led row as the statusline's, the region closed mid-row,
 *  and the arbiter walked the release loop back to a LAWFUL PREFIX. Measured
 *  through a real xterm grid at 54 cells: the mirror collapsed to
 *  `👤 … │ 🤖 Fabl` and the dock typeset the model as `Fabl`, a name no lane
 *  ever printed. Both spellings are now the same row class.
 *
 *  NONE OF THESE OPENS A STATUSLINE BLOCK ON ITS OWN. They classify
 *  continuation and distinct-status rows below a head the scan has already
 *  accepted; the head itself is {@link STATUS_HEAD}, and that anchoring is
 *  the 2026-08-15 adversarial round's D3 fix - a prose paragraph opening
 *  with `→` or `⏳` used to be swallowed as the statusline, nulling the
 *  seat. */
const STATUS_CHARS = [
  '\u{1F464}', '\u{1F916}', '\u{1F9E0}', '\u{1F50B}', '\u{1FAAB}', '\u{1F504}', '⏳', '→', '⛔',
];

/** The one glyph that OPENS a Claude statusline block: the seat segment's
 *  person head. The estate's own script assembles the row as
 *  `email_seg │ model_seg │ ctx │ 5H │ 7D` with `👤` first, always - every
 *  fixture in this repo and both live captures in
 *  baton/.statusline-fable5-captures/ open with it. Anchoring the block head
 *  here is what keeps a `→`- or `⏳`-led prose paragraph from being read AS
 *  the statusline; the rest of STATUS_CHARS still classifies the rows a
 *  wrapped or multi-part statusline stacks BELOW that head. */
const STATUS_HEAD = '\u{1F464}';

function isStatusHead(trimmed: string): boolean {
  return trimmed.startsWith(STATUS_HEAD);
}

/** Leading glyph of the shells row. */
const SHELL_CHAR = '\u{1F41A}';

/** Leading glyphs of the permissions line: `⏵⏵ bypass permissions on`,
 *  `⏸ manual mode on`, and the mode variants between them. */
const PERMISSION_CHARS = ['⏵', '⏸'];

/** Leading glyphs of the monitor/task rows the TUI stacks BELOW the
 *  permissions line (`◯ warden-helpers-round3  Adversarially re-review…`,
 *  measured live on the system lane). These only ever classify in the tail,
 *  after the rule-prompt-rule structure has been proven, where the TUI is the
 *  only writer - a bullet in conversation content can never reach here.
 *
 *  THE SPINNER'S STAR FRAMES ARE IN (ENTRYBARS, 2026-08-24). A running row's
 *  leading glyph is a SPINNER, and the list knew two of its frames. Measured
 *  live off the dmux lane's own working turn on 2.1.241, sampled at 300ms:
 *  the cycle is `· ✢ ✳ ✶ ✻ ✽ *`. A monitor row wearing an unlisted frame
 *  refuses the whole scan, so a spinning tail row flipped the band between
 *  proven and refused at spinner cadence. The three stars join their two
 *  listed siblings; `·` and `*` DO NOT, and the reason is a measured
 *  collision rather than doubt about the spinner: the statusline's own
 *  separator is `·`, a hard wrap breaks anywhere, and the tear sweep proved
 *  a width-21 continuation row opening with a byte this list claims is a row
 *  the mirror can no longer rejoin. A star cannot open a continuation
 *  because the statusline never prints one; the two ambiguous frames stay
 *  out until the walk can tell a row's position from its bytes. */
const TASK_CHARS = ['◯', '●', '◉', '○', '✻', '✽', '✢', '✳', '✶'];

/** A horizontal rule: a run of `─`. The TUI can label its top rule, so the run
 *  only has to open the row, not fill it. The prefix proves the crop regardless
 *  of the label. The label itself proves no meaning and is never relayed. */
const RULE = /^[─━]{8}/;



const MAX_COMPOSER_ROWS = COMPOSER_DRAFT_ROWS;






const COMPOSER_HINTS: readonly string[] = [
  'Press up to edit queued messages',
  'Press up to edit queued messages, Enter to send them immediately:',
  'Press up to edit queued messages, Enter to send them immediately',
  'Press up to select a queued message to edit, or Enter to send them now',
  'Press up to select a queued message, then Enter to edit it',
];

/** The placeholders whose own words say Enter edits a queued message rather than sending the queue. Measured from the
 *  2.1.314 bundle's words only; what Enter does there on an empty box with nothing selected was not run, so SIMUX
 *  presses no extra Enter on it (ALL MACS point 3: a key is only pressed on a CLI state proven to take it). */
const QUEUE_ENTER_EDITS: readonly string[] = ['Press up to select a queued message, then Enter to edit it'];

/** Is this the whole of a box's words when Claude Code shows its own queue placeholder? (lib/confirmedDraft reads the
 *  same list for a lane read from its host.) */
export function isQueuePlaceholder(words: string, anyCase = false): boolean {
  const said = words.trim();
  return anyCase ? COMPOSER_HINTS.some((hint) => hint.toLowerCase() === said.toLowerCase()) : COMPOSER_HINTS.includes(said);
}



const COMPOSER_SUGGESTION = /^Try ".*"$/;

/** The composer measurement of a proven Claude box, as one name from
 *  {@link ComposerState}: a box taller than its one-line resting height holds
 *  draft rows (a blank trailing row is a parked soft newline and counts,
 *  because a command typed under it would ride out mid-message and never
 *  execute); a bare one-line prompt row is a proven empty box; a one-line row
 *  with an exact queue marker is empty; a box whose every row is the TUI's
 *  own ghost ink, proven by cell attribute, is empty whatever it says; a
 *  suggestion without dim cell proof stays ambiguous. Any other ink is a
 *  draft.
 *
 *  IT USED TO RETURN TWO BOOLEANS computed together, precisely because they
 *  are not complements (the hint collision above). One name carries the same
 *  four answers, and the reader no longer has to hold two fields in mind to
 *  learn that the third row proves nothing. */
function composerMeasure(
  trimmed: readonly string[],
  prompt: number,
  closing: number,
  rows: readonly ChromeRow[] = [],
): ComposerState {
  const promptRow: ChromeRow | undefined = rows[prompt];
  if (composerGhost(trimmed, prompt, closing, rows)) return 'empty';
  if (closing - prompt > 1) return 'draft';
  const rest = trimmed[prompt].slice(1).trim();
  if (rest === '') return 'empty';
  // Exact queue markers are empty in captures. Explicit ordinary ink refuses.
  if (COMPOSER_HINTS.includes(rest) && promptRow?.afterPromptDim !== false) return 'empty';
  if (COMPOSER_HINTS.includes(rest) || COMPOSER_SUGGESTION.test(rest)) {
    return promptRow?.afterPromptDim === true ? 'empty' : 'ambiguous';
  }
  return 'draft';
}

/** Is every row of the box Claude Code's own ghost, a prompt suggestion or a
 *  placeholder, and none of it his ink? MEASURED BY CELL ATTRIBUTE ALONE, never
 *  by wording, because a suggestion is whatever the model guessed he would say
 *  next ("yes, change it to du" on linnet, 2026-09-23) and no list or shape of
 *  words can hold it. A ghost is an EMPTY box: typing into it replaces the
 *  suggestion, and nothing of his is there to park, save or type back.
 *
 *  The prompt row may carry the inverse caret over its first letter; a row the
 *  suggestion wrapped onto is dim throughout. A blank row inside the box is a
 *  parked soft newline, which is his, so it is never a ghost. A string only
 *  grid carries no attributes and proves nothing here. */
function composerGhost(
  trimmed: readonly string[],
  prompt: number,
  closing: number,
  rows: readonly ChromeRow[],
): boolean {
  if (closing - prompt < 1) return false;
  if (trimmed[prompt].slice(1).trim() === '') return false;
  if (rows[prompt]?.afterPromptGhost !== true && rows[prompt]?.afterPromptDim !== true) return false;
  for (let i = prompt + 1; i < closing; i += 1) {
    if (rows[i]?.afterPromptDim !== true) return false;
  }
  return true;
}

function startsWithAny(text: string, heads: readonly string[]): boolean {
  return heads.some((h) => text.startsWith(h));
}

/** Does this row open with a horizontal rule?
 *
 *  EXPORTED for the paint's frame-true anchor, for the same stated reason
 *  {@link isPrompt} is exported for the caret walk: `ruleTailRows` in
 *  TerminalPane asks where the composer's closing rule stands ON THE PAINTED
 *  FRAME, and it must ask with the scanner's own predicate so the paint and the
 *  scan can never come to disagree about what a rule is. */
export function isRule(trimmed: string): boolean {
  return RULE.test(trimmed);
}

/** Does this row open with the composer's prompt glyph?
 *
 *  EXPORTED for the caret walk, which needs the prompt row's own text column to
 *  know where a wrapped draft row's text starts (see `draftGeometry` in
 *  TerminalPane and `DraftGeometry.textLeft`). It reads the glyph's position off
 *  the same row this proves, through this test, so the walk and the scan can
 *  never come to disagree about which glyph opens a composer. */
export function isPrompt(trimmed: string): boolean {
  return startsWithAny(trimmed, PROMPT_CHARS);
}

function isStatus(trimmed: string): boolean {
  return startsWithAny(trimmed, STATUS_CHARS);
}

/**
 * A tail row this scanner cannot NAME but can still recognise as the TUI's own:
 * a pictographic glyph, then whitespace, then a label.
 *
 * THIS IS THE FIX FOR THE DEFECT THAT COST FOUR DESIGN ROUNDS. The statusline
 * script prints `🧩 sub-agent: ...` only while a Codex sub-agent runs, and that
 * one unlisted glyph made `isChromeTail` reject, which made the whole scan
 * return `rows: 0`, which stood the veil all the way down. Proven both ways
 * against a live pane: without that row `rows=7`, with it `rows=0`.
 *
 * A list of NAMES was the wrong altitude, and this file had already paid for
 * that lesson once: `🔄` leads a wrapped context row on a narrow pane and is
 * equally absent from every list here. The next TUI release will add a third.
 * So this matches the SHAPE of a status row instead of enumerating its authors.
 *
 * It is still a rail, not a shrug. Conversation prose does not open with a
 * pictographic glyph followed by a space, so an unknown PROSE row below the
 * closing rule still stands the scan down; only rows that look like the TUI's
 * own furniture are accepted.
 */
const TAIL_SHAPE = /^\p{Extended_Pictographic}️?\s/u;

function isTailShaped(trimmed: string): boolean {
  return TAIL_SHAPE.test(trimmed);
}

/** May this row sit BELOW the composer's closing rule? The tail of the chrome
 *  is the statusline, the shells row, the permissions line, another rule,
 *  blank padding and any row the shape rail above recognises as the TUI's own.
 *  One row none of these accept is the scan's cue that it is looking at
 *  something it does not understand.
 *
 *  Exported for tests/scannerGlyphs.test.ts, which reads the estate's own
 *  statusline script and asserts every glyph it can emit as a row leader is
 *  classified here - the harness that goes red when the target moves, instead
 *  of a fixture list that goes quietly green. */
export function isChromeTail(trimmed: string): boolean {
  return (
    trimmed === '' ||
    isRule(trimmed) ||
    isStatus(trimmed) ||
    trimmed.startsWith(SHELL_CHAR) ||
    startsWithAny(trimmed, PERMISSION_CHARS) ||
    startsWithAny(trimmed, TASK_CHARS) ||
    isTailShaped(trimmed)
  );
}

/** The widest a hint may measure and still read as furniture.
 *  Claude Code 2.1.237 ships footer rows measured at 38, 49 and 64 cells. 96
 *  leaves room above that observed floor without accepting an arbitrary line.
 *
 *  WHAT IT REFUSES IS LENGTH AND PUNCTUATION, and that is the whole of it. Text
 *  over 96 cells fails here; a prompt glyph or the statusline's `│` fails in the
 *  predicate below. There is no label grammar and no sentence grammar in either,
 *  so a short right-aligned sentence measuring under 96 cells is accepted like
 *  any other short row: this bound cannot tell a label from a sentence. The
 *  right-alignment and the leading-blank half are what carry the claim that the
 *  TUI wrote the row, not its wording. */
const HINT_CELLS = 96;



export function isRightAlignedHint(
  row: string, cols: number | undefined, rightEdgeSlack?: number, inkCells?: number,
): boolean {
  // No geometry, no claim: without the pane width there is no half to be in.
  if (cols === undefined || cols <= 0) return false;
  const text = row.trim();
  if (text === '') return false;
  /* A blank is one cell, so counting the leading characters counts the leading
   * cells. The ink has to start past the middle of the pane. */
  const lead = row.length - row.trimStart().length;
  if (lead * 2 < cols) return false;
  if (cellWidth(text) > HINT_CELLS) return false;
  // Above the input, require the footer's actual right edge as well as its
  // indent. The optional bound leaves the existing below-input rail intact.
  if (rightEdgeSlack !== undefined) {
    const gap = cols - lead - (inkCells ?? cellWidth(text));
    if (gap < 0 || gap > rightEdgeSlack) return false;
  }
  /* The composer's own punctuation, on a row that would then not be a hint: a
   * prompt glyph is the box itself and `│` is the statusline's separator, and
   * each of those rows is classified by its own rule above. */
  return !PROMPT_CHARS.some((c) => text.includes(c)) && !text.includes('│');
}



/** The smallest run of blanks that can separate two writers on one grid row.
 *  The estate's statusline script single-spaces everything it prints, inside a
 *  segment and around its `│`, so two blanks in a row are already not its
 *  doing. Measured against the live rows in baton/.system-footer-captures and
 *  against the 239 column capture in {@link parkedHint}'s note. */
const HINT_GAP_CELLS = 2;



export function parkedHint(
  row: string, cols: number | undefined, edgeRow = row,
): { head: string; hint: string } | null {
  // No geometry, no claim: without the pane width there is no right edge to be
  // parked against, which is the whole of the evidence.
  if (cols === undefined || cols <= 0) return null;
  const painted = row.trimEnd();
  /* The logical row may span several grid rows. Its final physical row still
   * has to reach the pane edge, which is the geometry that proves the token was
   * parked rather than ordinary statusline text. */
  if (painted === '' || cellWidth(edgeRow.trimEnd()) < cols - 1) return null;
  // The estate's own complete statusline mirror, and nothing else.
  if (!isStatusHead(painted.trim())) return null;
  // The LAST gap on the row, so the head keeps every gap inside its own text.
  const at = new RegExp(`^(.*\\S)( {${HINT_GAP_CELLS},})(\\S.*)$`, 'u').exec(painted);
  if (!at) return null;
  const hint = at[3];
  if (cellWidth(hint) > HINT_CELLS) return null;
  /* The composer's own punctuation, on a tail that would then not be a hint:
   * the same two the whole-row rule refuses, for the same reason. */
  if (PROMPT_CHARS.some((c) => hint.includes(c)) || hint.includes('│')) return null;
  return { head: at[1], hint };
}



const RC_PILL_TAIL = new RegExp(
  String.raw` +(/rc(?: +(?:active|connecting(?:\u2026|\.\.\.)|failed|reconnecting))?)$`,
  'u',
);

export function splitRcPill(row: string): { head: string; hint: string } | null {
  const painted = row.trimEnd();
  const at = RC_PILL_TAIL.exec(painted);
  if (!at) return null;
  const head = painted.slice(0, at.index);
  // The row IS the pill: another rule owns it, and an empty head is not a row.
  if (head.trim() === '') return null;
  return { head, hint: at[1] };
}

export function isFooterHint(row: string): boolean {
  const text = row.trim();
  if (text === '') return false;
  // The TUI's own indent. Conversation prose starts at the left margin, and a
  // row flush at column 0 is not this remote's furniture on any capture taken.
  if (row.length === row.trimStart().length) return false;
  if (cellWidth(text) > HINT_CELLS) return false;
  /* A question, numbered choice, or confirm/cancel instruction belongs to a
   * dialog, never to the footer allowance. This runs before the structural row
   * count so a stale statusline above a newly painted question cannot license
   * that question as furniture. */
  if (/^(?:[❯›]\s*)?\d+\.\s+\S/u.test(text)) return false;
  if (/\?$/u.test(text) || /\b(?:enter to confirm|esc to cancel)\b/i.test(text)) return false;
  return !PROMPT_CHARS.some((c) => text.includes(c)) && !text.includes('│');
}

/** Claude may stack several measured footer instructions below its statusline. */
const FOOTER_HINTS_BELOW = 3;
/** One measured footer instruction may be printed before the statusline. */
const FOOTER_HINTS_ABOVE = 1;

/** Everything below the composer's closing rule, split into the three things
 *  the dock's second line shows. It receives the proven composer tail and
 *  relays only rows its named or shape branches accept; on a partial scan the
 *  caller passes the WHOLE tail, one unaccepted stray included, and the stray
 *  matches no branch here and is ignored.
 *
 *  That restriction is the whole reason this reads the tail rather than
 *  filtering the window the way the statusline does: `TASK_CHARS` are bullets,
 *  and a bullet in conversation content is not a monitor. Below the proven
 *  rule-prompt-rule structure the TUI is the only writer, so a row there is the
 *  TUI's; anywhere else it is the lane talking, and relaying that as estate
 *  state would put a model's prose in the app's status bar. */
function readTail(
  tail: readonly string[],
  mirrored: readonly boolean[],
  /** The rows the crop hides without naming: right-aligned hints and bounded
   *  footer hints. All are relayed as notes below. */
  furniture: readonly boolean[],
  /** What another writer parked at the right-hand end of a logical statusline
   *  block, recorded on that block's final physical row. */
  parked: readonly (string | null)[],
): Pick<ChromeScan, 'shells' | 'mode' | 'tasks' | 'notes'> {
  let shells: string | null = null;
  let mode: string | null = null;
  const tasks: string[] = [];
  const notes: string[] = [];
  for (let i = 0; i < tail.length; i += 1) {
    const row = tail[i];
    /* THE PARKED HINT IS RELAYED FROM ITS OWN ROW'S PLACE, ahead of every test
     * below, because the row it was parked on is usually the statusline's and
     * the mirror rule two lines down would skip it. It is the same relay a hint
     * on a row of its own gets, so the dock reads one kind of note whichever
     * width the TUI drew at. */
    const hint = parked[i];
    if (hint) notes.push(hint);
    if (!row) continue;
    /* A row the mirror already carried - the relayed statusline's own rows and
     * every continuation joined onto them - is the statusline's bytes, carried
     * whole by the rejoin; reading one here as a shells row or a note would
     * relay it twice under two names. The question is what the mirror TOOK,
     * never what the row looks like: a status-SHAPED row no mirror carried is
     * a row this scanner is about to hide, and it has to come out somewhere. */
    if (mirrored[i]) continue;
    if (row.startsWith(SHELL_CHAR)) shells = row;
    else if (startsWithAny(row, PERMISSION_CHARS)) mode = row;
    else if (startsWithAny(row, TASK_CHARS)) tasks.push(row);
    /* Recognised as the TUI's by shape, claimed by no named branch. Kept apart
     * from `tasks` on purpose: `tasks` is what the strip COUNTS, and a row this
     * app cannot name may be relayed but must never be tallied.
     *
     * `furniture[i]` is the right-aligned hint row (`/rc`) and, since
     * 2026-08-19, the bounded footer hints (`paste again to expand` among them).
     * These are here because of the law at the top of this file rather than for what
     * they say: the scan HIDES those rows, and a hidden row relayed nowhere is
     * the one thing the law forbids. They arrive trimmed, like every other
     * note, so the strip shows the label and not the 139 blanks the pane pushed
     * the right-aligned one out with. */
    else if (!isRule(row) && (isTailShaped(row) || furniture[i])) notes.push(row);
  }
  return { shells, mode, tasks, notes };
}

/* ---------- the wrapped statusline, rejoined exactly ----------
 *
 * THE 2026-08-15 ROOT DEFECT LIVED HERE, in the join, not in the parser. The
 * mirror used to keep only wrapped-statusline rows that OPENED with a known
 * STATUS_CHARS head and glued the survivors with one space. A hard wrap breaks
 * anywhere, so continuation rows opening with `│`, `▓`, a bare digit or a
 * letter silently dropped, and the surviving prefix of a cut token could spell
 * a lawful reading: the sweep over baton/.statusline-fable5-captures/ shows
 * `Wed 4:00am` relaying as `W`, `We`, `Wed 4:0`, `Wed 4:00a` and `51h19m` as
 * `51h`, `51h19` at pane widths 144-152, and whole windows vanishing
 * head-and-tail at 34, 79-80, 107-108 and 128-138. The cure is to reassemble
 * the row's own bytes; the parse-time rails further down are defence in depth
 * against the next join defect, not the fix for this one.
 *
 * Two ways a row is known to continue the one above it, tried in this order:
 *
 *   1. THE TERMINAL'S OWN WORD. xterm marks a buffer line that overflowed into
 *      the next with `isWrapped`, and `viewportLines` relays that flag here as
 *      {@link ChromeRow.wrapped}. When it is set, the join is not a guess.
 *      What earns that trust is width agreement: tmux paints the statusline's
 *      glyphs (👤 🤖 🧠 🔋 🪫 ⏳ ...) two cells wide, and TerminalPane makes
 *      the app's grid count the same - @xterm/addon-unicode11's table with
 *      `🪫` U+1FAAB corrected to two cells, which that Unicode 11 table
 *      undersizes because the glyph is a Unicode 13.0 addition. Under
 *      the default UnicodeV6 table those glyphs measured ONE cell, tmux's
 *      write-through wraps landed one cell later per preceding emoji and
 *      absorbed the next fragment's leading bytes, and per-row repaints then
 *      left the absorbed bytes behind as stale flagged tails - which this
 *      join faithfully concatenated into a row the lane never printed. That
 *      is the 2026-08-15 adversarial round's root defect, closed in
 *      TerminalPane, and the recorded-stream replays in
 *      tests/tmuxStreamReplay.test.ts are what pin it closed, one of them on
 *      a stream carrying the low-battery glyph.
 *   2. POSITION, ARBITRATED BY GRAMMAR. tmux mixes write-through wraps, which
 *      DO reach the grid as `isWrapped` rows, with per-row cursor-addressed
 *      repaints, which never set the flag - so the flag's absence proves
 *      nothing. A hard wrap only ever happens off a FULL row, so when the
 *      caller says how wide the pane is ({@link ScanGeometry.cols}), a row
 *      below a full statusline row is a continuation CANDIDATE - but only a
 *      candidate. Fullness is a coincidence one row in `cols` can stage, so
 *      the positional claim is a GUESS, and a guess must become proof or be
 *      dropped: the whole joined mirror has to still parse as lawful
 *      statusline content ({@link lawfulStatuslineMirror} - every segment in
 *      the grammar the estate's own script prints). If it does not, the
 *      trailing guessed rows are released, stay visible, and cost
 *      `partial-tail` under the module law above. A candidate that opens with
 *      a STATUS_CHARS head is never width-claimed at all: a status-HEAD-shaped
 *      row is a distinct status row first (one-space join), so the router's
 *      `→ next:` row below a coincidentally full statusline can no longer be
 *      fused onto it byte-to-byte.
 *
 * Proven or arbitrated continuations are concatenated with NOTHING inserted,
 * because a hard wrap inserts nothing: `⏳ 5` + `4m` reassembles to `⏳ 54m`,
 * the bytes the lane printed. The one thing the seam REMOVES is the cell the
 * grid itself stranded in front of a two-cell glyph that would not fit - see
 * {@link seamJoin}, which is the whole of that argument and its bound.
 *
 * Plain-string callers with no geometry get neither mechanism and keep the
 * head-shape behaviour the legacy fixtures pin, now anchored: a block OPENS
 * only on a person-glyph row, and STATUS_CHARS rows below it join as distinct
 * rows. */

/** One viewport row as the read path hands it over: the text, plus xterm's
 *  own word for whether this row CONTINUES the row above it
 *  (BufferLine.isWrapped). Plain strings stay accepted everywhere and read as
 *  unwrapped rows. */
export interface ChromeRow {
  text: string;
  wrapped: boolean;
  /** Whether every inked cell after the prompt's two cell lead is dim.
   *
   * Positive knowledge only. Undefined means there was no ink after the lead
   * or the terminal could not expose cell attributes. False means at least
   * one inked cell is ordinary. The scanners consult this only after proving
   * the row is their prompt, so prose rows never acquire composer meaning. */
  afterPromptDim?: boolean;
  

  afterPromptGhost?: boolean;
}

/** What a scanner reads: the viewport, top to bottom. */
export type ChromeGrid = readonly (string | ChromeRow)[];

/** Grid facts the rows alone do not carry. `cols` is the pane width in cells,
 *  which the join's position fallback needs to prove a row FULL. Only a
 *  positive count is geometry: 0 and negatives are refused at the gate below,
 *  because against them every row measures "full" and the fallback would glue
 *  the whole tail. */
export interface ScanGeometry {
  /** Set by the pane arm from its declared runtime, never inferred from text. */
  declaredClaude?: boolean;
  terminalExited?: boolean;
  runtimeExited?: boolean;
  /** Visible cursor coordinates, used only for a viewport-clipped input box. */
  cursor?: { row: number; col: number } | null;
  cols?: number;
  /**
   * ROWS THE PANE LOCK HAS GROWN THIS GRID BY AND THE REMOTE HAS NOT YET
   * ABSORBED - `term.rows` minus the locked box, which `TerminalPane`'s
   * `displacedRows` measures at the arm site. Absent is 0, which is the
   * un-grown pane and the behaviour every fixture written before 2026-08-17
   * pins. IT USED TO BE `LockState.overgrow` FLAT, and that was the same number
   * for as long as the grid was exactly `boxRows + overgrow`; the grid floor
   * (`paneLock`'s `GRID_FLOOR_ROWS`) can stand a grid above that sum with an
   * overgrow of 0, and it is the DISPLACEMENT this window has to slide past.
   *
   * WHY THE WINDOW HAS TO KNOW. The lock resizes the grid to `boxRows +
   * overgrow` and xterm pushes that many BLANK rows onto the bottom of the
   * alternate screen. Until the remote repaints at the new bottom, the
   * furniture sits `overgrow` rows higher than it did, and a window anchored to
   * the grid's last row loses the opening rule out of the top of itself: the
   * scan then REFUSES. The last-proof fallback now keeps that crop and grid
   * stable, but the scanner still cannot replace the proof until the remote
   * redraws. Measured in round one with the real scanner
   * and the real damper against the 14 row window of the day: whenever
   * `2 * bandRows` exceeded it the overgrow flapped between the band and zero
   * forever, 36 resizes in 50s, with the whole band painted inside the locked
   * card on 90 of 200 ticks. The reachable trigger is redraw LATENCY, not an
   * exotic remote: a re-anchoring remote settles in one resize up to 1200ms and
   * cycles from 1600ms up. THE WINDOW THIS COMPENSATES IS WIDER NOW
   * ({@link COMPOSER_SCAN_ROWS}, 2026-08-19), which moves that trigger further
   * out of reach and cannot bring it closer: the same displacement is being
   * slid past inside a taller window.
   *
   * SLIDING PAST BLANKS ADMITS NOTHING, which is `scanCodexChrome`'s own
   * argument for the same move: a blank row is provably empty, so skipping it
   * costs the scan no evidence, and the window is still its own whole count of
   * the grid's own TEXT. Prose above the chrome is as far out of reach as it
   * was.
   *
   * BOUNDED BY WHAT WE OURSELVES DISPLACED, which is why this is a caller's
   * number rather than an unbounded slide like the Codex scanner's. `scanChrome`
   * reads a Claude lane, whose TUI IS bottom-anchored: trailing blanks under its
   * chrome are the lock's own doing and nothing else's. Compensating exactly
   * that displacement keeps the un-grown pane byte-identical to before (the
   * refusal past the window is still pinned, tests/chrome.test.ts), and it can
   * never widen the window on a pane the lock has not grown.
   */
  grownRows?: number;
}

/** A row's width in terminal cells: pictographic heads (👤 🔋 🪫 ⏳ ...) paint
 *  two cells, everything else on these rows paints one.
 *
 *  That two-cell rule is the REMOTE truth: tmux paints every pictographic
 *  glyph the estate's statusline script can emit two cells wide (measured on
 *  this server, tmux 3.4, all ten of them). The app grid agrees with it, but
 *  not by sharing a table with tmux - tmux is on no Unicode 11 table, and the
 *  Unicode 11 table TerminalPane starts from misses `🪫` U+1FAAB (a Unicode
 *  13.0 addition) and would measure it ONE. The grids agree because
 *  TerminalPane registers that table with U+1FAAB overridden to two and
 *  activates it (`dmuxUnicodeProvider`), so this function and the pane's grid
 *  measure the same row the same way for every glyph the script can print.
 *  Held there by tests/glyphWidthParity.test.ts.
 *
 *  Before any of that, on xterm's default UnicodeV6 table, ALL of these
 *  glyphs measured one cell and the two grids disagreed about where every
 *  emoji-bearing row wraps, which is where the 2026-08-15 stale-tail defect
 *  lived. Used only to prove a row full, never to place anything. */
function cellWidth(text: string): number {
  let cells = 0;
  for (const ch of Array.from(text)) {
    cells += /\p{Extended_Pictographic}/u.test(ch) ? 2 : 1;
  }
  return cells;
}

/**
 * Concatenate a proven continuation onto the row it continues, dropping the
 * cell the GRID inserted and no byte the lane printed.
 *
 * A HARD WRAP INSERTS NOTHING; A TERMINAL GRID PADS. When the next glyph is
 * two cells wide and one cell is left, the terminal cannot split it: it leaves
 * that last cell unused and starts the glyph on the next row. `translateToString`
 * reads an unused cell back as a SPACE, so a byte-to-byte concatenation of the
 * two rows lands a space the lane never printed in the middle of the mirror.
 * Measured through a real xterm grid on the shipped width table (2026-08-16,
 * the probe that became the shape matrix in tests/statuslineWrapSweep.test.ts):
 * 584 of the 18492 rendered (shape, width, mechanism) cells carried the
 * stranded space, at every wrap boundary that falls in front of
 * `👤 🤖 🧠 🔄 🔋 🪫 ⏳`, which is every segment head the estate's script can
 * print.
 *
 * WHAT MAKES THE DROP PROVABLE RATHER THAN COSMETIC. Only a two-cell glyph can
 * strand a cell, and it can strand at most ONE, so at a seam whose continuation
 * opens two cells wide the head row's trailing run is the lane's own space (at
 * most one - this row is `│`-separated segments with single spaces inside them,
 * and it prints no double space anywhere) plus at most one stranded cell.
 * Collapsing that run to a single space is therefore the lane's own byte, and
 * nothing else moves: a continuation opening one cell wide is concatenated
 * untouched, and so is a head row with no trailing space at all.
 *
 * THE ONE SHAPE IT WOULD GET WRONG is a two-cell glyph printed immediately
 * after a non-space, wrapped exactly at that glyph: the stranded cell is then
 * the only trailing space and this keeps it. The estate's script prints no
 * such row - every glyph head is either the row's first character or follows
 * ` │ ` or a space - and the sweep enumerates the script's grammar, so the day
 * one appears the sweep is where it shows up.
 *
 * WHERE THE PROOF ENDS: THE WRITER HAS TO RE-EMIT THE BLANK. Everything above
 * reads the head row's trailing run off the grid, so it is only the lane's own
 * byte plus the stranded cell while the WRITER puts them there. tmux does:
 * the recorded stream in baton/.tmux-stream-fable5-captures/stream-50x12.bin
 * emits `…🤖 ` and only then addresses the next row, and `viewportLines`
 * hands written blanks back untrimmed (a never-written cell is what
 * `translateToString(true)` drops). A writer that TRIMMED the trailing blank
 * before clearing the line would hand this function a head one cell short, and
 * the two seams part company: at a stranded seam the row falls below the
 * position rule's `cols - 1` and the guess is released, visible, costing
 * `partial-tail`; at a seam whose last cell was the lane's OWN space the guess
 * still stands and this function, finding nothing to collapse, concatenates
 * `│` onto `🤖` and relays a byte-run the lane never printed.
 *
 * NOTHING GUESSES THAT BLANK BACK, deliberately. No capture on this estate
 * shows such a writer, and the repair would have to key on the pane width
 * (insert one space when the head measures `cols - 1`, ends non-space, and the
 * continuation opens two cells wide) - a rule that is a no-op against every
 * writer measured so far and therefore proves nothing when it is green. The
 * shape matrix in tests/statuslineWrapSweep.test.ts says the same thing from
 * the test side, and its `repainted` mechanism is documented as the
 * padding-faithful writer it actually models.
 */
function seamJoin(head: string, cont: string): string {
  const first = Array.from(cont)[0] ?? '';
  if (!/\p{Extended_Pictographic}/u.test(first)) return head + cont;
  const kept = head.replace(/ +$/u, '');
  return kept === head ? head + cont : `${kept} ${cont}`;
}

/** Is this trimmed row claimed by a row class that is NOT the statusline?
 *  The shells row, the permissions line, a rule, a task bullet, a shaped note
 *  and blank padding all END the statusline, so the position fallback never
 *  even considers them. What this list does NOT do is prove the opposite: a
 *  row in no class here is not thereby a continuation - prose is in no class
 *  either, and gluing it on would hide a row never proven chrome. So passing
 *  this gate only makes a row a CANDIDATE; the claim stands or falls with the
 *  grammar arbitration in {@link lawfulStatuslineMirror}. */
function claimedByOtherClass(trimmed: string): boolean {
  return (
    trimmed === '' ||
    isRule(trimmed) ||
    isPrompt(trimmed) ||
    trimmed.startsWith(SHELL_CHAR) ||
    startsWithAny(trimmed, PERMISSION_CHARS) ||
    startsWithAny(trimmed, TASK_CHARS) ||
    (!isStatus(trimmed) && isTailShaped(trimmed))
  );
}

/* ---------- the positional join's grammar arbiter ----------
 *
 * The 2026-08-15 adversarial round's D2: the position fallback used to treat
 * "no other class claims it" as proof, so a prose row below a coincidentally
 * full statusline fragment was glued into the mirror AND hidden by the crop -
 * a row never proven chrome, hidden, which the module law at the top of this
 * file forbids outright. A positional claim is a GUESS, and these shapes are
 * how a guess becomes proof: the whole joined mirror must still read as
 * statusline content the estate's own script
 * (~/.claude/statusline-command.sh) can print. Shape only, values untouched -
 * an impossible 51h19m on the 5H window is grammatically a duration and
 * reassembles intact, so the parse-time rails below keep sole custody of
 * refusing VALUES; this arbiter only decides whether guessed BYTES may join
 * the row at all. Strictness costs the right thing: a shape this list does
 * not know stays an unclaimed, visible row (partial-tail), never a hidden
 * one. */

/** A reset tail as the script spells it: a countdown (`54m`, `4h6m`,
 *  `51h19m`, `2d3h`) or the day-named clock (`Wed 4:00am`). */
const G_TAIL = '(?:(?=\\d)(?:\\d+d)?(?:\\d+h)?(?:\\d+m)?'
  + '|(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \\d{1,2}:\\d{2}(?:am|pm))';

/** The router's cap-escalation hint, either spelling the script prints. It
 *  rides as its own `│` piece on a wide row and as a distinct status row's
 *  one-space join on a narrow one, so it appears both standalone and as a
 *  battery piece's suffix below. */
const G_ROUTER = '(?:→ next: .+|⛔ capped → .+)';

/** Every glyph that HEADS a piece of this row. One of them inside another
 *  piece's body means the `│` between them was lost, which is the tear the
 *  free-text pieces below are otherwise blind to. */
const PIECE_HEADS = '\u{1F464}\u{1F916}\u{1F9E0}\u{1F504}\u{1F50B}\u{1FAAB}\u{1F4C1}⏳→⛔';

/** Every `│`-separated piece the estate's statusline row can carry, whole.
 *  Spacing after a glyph head is optional (`👤claude-gamma`, `⏳4h36m` - the
 *  operator's own narrow-font capture prints them tight). */
const MIRROR_PIECES: readonly RegExp[] = [
  // Seat: `👤 name · email`, free text - the seat body is not enumerable.
  new RegExp(`^${STATUS_HEAD} ?[^│]+$`, 'u'),
  /* Model: `🤖 Fable 5`, `🤖 Opus 5`, `🤖 Opus 5 (1M context)`. FREE TEXT, on
   * the same argument the seat piece is: the body is `.model.display_name`
   * relayed by the estate's script out of the harness's own JSON, so this app
   * cannot enumerate it and must not try. It DID try - `[\w .+-]+`, a class
   * with no bracket and no parenthesis in it - and the model this very estate
   * runs (`Opus 5 (1M context)`) fell outside it: the arbiter refused the
   * whole mirror, released the positional guesses, and settled on the lawful
   * PREFIX `🤖 Op`, which the dock typeset as the model name. Measured through
   * a real xterm grid repainting row by row (2026-08-16): across the two
   * punctuated model spellings and the `⛔` row that fails the same way, 238
   * of the rendered cells came back a truncated mirror and 35 of those spelled
   * a model name no lane printed. A name is a relay; a relay this app narrows
   * is a relay it eventually fabricates.
   *
   * Bounded by what a TEAR looks like rather than by what a name looks like:
   * no `│` (the piece split already owns that) and no other segment's head
   * glyph inside the body.
   *
   * WHAT THAT BOUND CANNOT DO, said plainly, because widening this piece
   * widened what the crop may hide with it. A free-text body accepts any prose
   * without a separator glyph, so when the model piece is the row's LAST piece
   * - the shape the script prints whenever the harness supplies no context
   * window and no rate limits - this arbiter cannot tell a genuine wrap from a
   * conversation row glued on below a coincidentally full row. Two of the
   * three ways that happened are now closed upstream, where the evidence
   * actually is: a row the TUI CUT admits no positional continuation at all
   * (the `…` guard in scanChrome, which is what the 26 measured widths were),
   * and the terminal's own wrap flag is proof rather than a guess. What is
   * left is the 1-in-`cols` coincidence of a COMPLETE row painted to exactly
   * the pane width under a per-row repaint, and it is irreducible here: the
   * router hint (`→ next: …`, `⛔ capped → …`) is free text at the row's end
   * too, and the sweep pins that a router-terminated row must rejoin at every
   * width, so a rail against free-text tails would break the join it is
   * standing next to. The cost is bounded to the model NAME - the seat, the
   * batteries and the reset tails are all closed grammars that refuse the
   * same bytes. */
  new RegExp(`^\u{1F916} ?[^│${PIECE_HEADS}]+$`, 'u'),
  // CTX with its bar and the optional compaction badge.
  /^\u{1F9E0} ?CTX(?: [▓░]+)? ?\d{1,3}%(?: \u{1F504} ?\d+)?$/u,
  // The badge alone: the script emits it as the whole ctx piece when the
  // context figure itself is unavailable.
  /^\u{1F504} ?\d+$/u,
  // A battery window, with the folded Fable run (sample, `~`-aged sample or
  // `⋯` tombstone), the reset tail, and the router hint a narrow pane's
  // distinct-row join lands on the row's end.
  new RegExp(
    `^[\u{1F50B}\u{1FAAB}] ?(?:5H|7D)(?: [▓░]+)? ?\\d{1,3}%`
    + '(?: ƒ(?: [━─]+)? ?(?:\\d{1,3}%~?|⋯))?'
    + `(?: ⏳ ?${G_TAIL})?`
    + `(?: ${G_ROUTER})?$`,
    'u',
  ),
  new RegExp(`^${G_ROUTER}$`, 'u'),
  

  new RegExp(`^\u{1F4C1} ?[^│${PIECE_HEADS}]+$`, 'u'),
];

/** A piece head the TUI's own `…` cut may leave unfinished. The cut is the
 *  row running out of pane, so the bytes before it are the estate's own and
 *  the head is the only shape left to check. */
const MIRROR_PIECE_HEAD =
  /^(?:\u{1F464}|\u{1F916}|\u{1F9E0}|\u{1F504}|[\u{1F50B}\u{1FAAB}]|\u{1F4C1}|→|⛔)/u;

/** Does this joined mirror still parse as lawful statusline content? True
 *  exactly when every `│` piece matches the script's own grammar, whole or
 *  ended by the TUI's `…` cut on the last piece. The width fallback's
 *  arbiter: a guessed row whose join fails this stays unclaimed and visible. */
function lawfulStatuslineMirror(mirror: string): boolean {
  // `split` always yields at least one piece, `''` for an empty mirror, and
  // an empty first piece is not a status head - so the head test alone is the
  // whole gate.
  const pieces = mirror.split('│').map((p) => p.trim());
  if (!isStatusHead(pieces[0])) return false;
  for (let i = 0; i < pieces.length; i += 1) {
    const piece = pieces[i];
    if (piece === '') return false;
    if (i === pieces.length - 1 && piece.endsWith(CUT)) {
      if (MIRROR_PIECE_HEAD.test(piece)) continue;
      return false;
    }
    if (!MIRROR_PIECES.some((shape) => shape.test(piece))) return false;
  }
  return true;
}

/** A Claude dialog with numbered choices and either its question or confirm
 * instruction visible. Both anchors are required so numbered conversation
 * prose cannot clear a stable crop. */
function actionableDialog(rows: readonly string[]): boolean {
  const text = rows.map((row) => row.trim()).filter((row) => row.length > 0);
  const choices = text.filter((row) => CHOICE_ROW.test(row));
  if (choices.length < CHOICE_FLOOR) return false;
  return text.some((row) => /\?$/u.test(row))
    || text.some((row) => /\b(?:enter to confirm|esc to cancel)\b/i.test(row));
}




/** A numbered chooser row: an optional cursor glyph, the number, a dot, and
 *  words. */
const CHOICE_ROW = /^(?:([❯›])\s*)?(\d+)\.\s+(\S.*)$/u;

/** How many numbered rows make a chooser rather than numbered prose. */
export const CHOICE_FLOOR = 2;

/** One numbered row of a CLI chooser, exactly as the pane painted it. */
export interface DialogChoice {
  /** The row's own number, which is also the key that picks it. */
  n: number;
  /** The row's words, with the cursor glyph and the number taken off. */
  label: string;
  /** The TUI's own cursor is on this row (`❯` or `›`). Drawn, never pressed:
   *  a cursor is where an Enter would land, and nothing in this app sends one
   *  to a dialog it did not open. */
  selected: boolean;
}

/**
 * The chooser rows in a run of screen text, or none.
 *
 * THE LAST RUN WINS. A conversation that quotes a numbered list above a live
 * chooser puts two runs in one window, and the operator is being asked about
 * the bottom one. A run must be NUMBERED FROM ONE and rise by one, which is
 * what a chooser does and what quoted prose usually does not, and it must
 * reach {@link CHOICE_FLOOR}.
 *
 * A BLANK ROW DOES NOT BREAK A RUN, because the CLI paints air between its
 * options. A row with ink on it that is not a numbered row does.
 */


/**
 * A row without the part tmux painted OUTSIDE a narrower window.
 *
 * When a lane's tmux window is narrower than the view DMUX draws it in, tmux ends each row
 * at the window with its border (`│`, or `┘` on the bottom rule) and fills the rest with
 * dots. None of that is the lane's ink. P0 route A run 6, 2026-09-28 13:15Z: the composer
 * measure took `│····…` after an empty prompt for typed words and read "draft" at every
 * medium reading, before anything was typed; see tests/chromeWindowFill.test.ts.
 *
 * NARROW ON PURPOSE: only a run of three or more fill dots that reaches the row's end, and
 * only when a window edge stands in front of it or the row is nothing but dots. A single
 * separator dot, or words ending in dots after a space, stay the lane's own. A row with no
 * fill comes back byte for byte: a wrapped statusline's trailing space is how its rows join.
 */
export function stripWindowFill(row: string): string {
  const fill = /(?:[│┘]|^)·{3,}$/u;
  return fill.test(row) ? row.replace(fill, '').trimEnd() : row;
}

export function trimRowFill(words: string): string {
  return words.replace(/\s[·⋅.\-─━│┃|]{4,}\s*$/u, '').replace(/\s*[│┃|]\s*$/u, '').trim();
}

export function readChoiceRows(text: readonly string[]): readonly DialogChoice[] {
  return readChoiceRun(text).rows;
}

/**
 * The chooser's rows and where its run starts in `text`, or no rows and -1.
 *
 * ONE PASS, ONE GRAMMAR: {@link readChoiceRows} is this pass with the start
 * dropped, so the rows a surface offers and the rows the dialog's own words
 * are read above can never be two different runs.
 */
export function readChoiceRun(text: readonly string[]): { rows: readonly DialogChoice[]; start: number } {
  let run: DialogChoice[] = [];
  let runStart = -1;
  let best: DialogChoice[] = [];
  let bestStart = -1;
  const close = (): void => {
    if (run.length >= CHOICE_FLOOR && run[0].n === 1) {
      best = run;
      bestStart = runStart;
    }
    run = [];
    runStart = -1;
  };
  text.forEach((raw, index) => {
    const trimmed = raw.trim();
    const m = CHOICE_ROW.exec(trimmed);
    if (!m) {
      if (trimmed !== '') close();
      return;
    }
    const n = Number.parseInt(m[2], 10);
    if (run.length > 0 && n !== run[run.length - 1].n + 1) close();
    if (run.length === 0) runStart = index;
    run.push({ n, label: trimRowFill(m[3]), selected: m[1] !== undefined });
  });
  close();
  return { rows: best, start: bestStart };
}

/** The most rows of a dialog's own words the scan carries above its choices. */
export const DIALOG_LINES_MAX = 6;

/** A row that ends the dialog's words going up: a rule (three box drawing or upper one eighth block
 *  strokes), a bare prompt, or the CLI's mode row. */
const DIALOG_STOP = /^(?:[─━═╌╍┄┅┈┉╭╮╰╯┌┐└┘▔]{3}|[❯›]$|[⏵⏸])/u;

/**
 * The dialog's own words above the chooser whose run starts at `start`, in
 * screen order, or none.
 *
 * Read upwards from the row over the first choice: blank rows are dropped, and
 * the first rule, bare prompt, mode row or statusline row (a row with a column
 * stroke in it, once the window's own border is taken off) ends the words. At
 * most {@link DIALOG_LINES_MAX} rows, the ones nearest the choices, are kept.
 */
export function readDialogLines(text: readonly string[], start: number): readonly string[] {
  if (start <= 0) return [];
  const out: string[] = [];
  for (let index = start - 1; index >= 0 && out.length < DIALOG_LINES_MAX; index -= 1) {
    const row = trimRowFill(stripWindowFill(text[index] ?? ''));
    if (row === '') continue;
    if (DIALOG_STOP.test(row) || /[│┃]/u.test(row)) break;
    out.unshift(row);
  }
  return out;
}

/** True only when the Claude scanner proved a dialog needs the operator now. */
export function chromeActionable(scan: ChromeScan | null): boolean {
  return scan?.actionable === true;
}



export const LANE_EXIT_CHOICES: readonly (readonly (string | RegExp)[])[] = [
  ['Exit and stop tasks', 'Move to background and exit', 'Stay'],
  ['Exit and stop tasks', 'Stay'],
  [/^Background anyway \((?:(?:\d+ )?tasks? will be stopped|\d+ subagents? restarts?)\)$/u, 'Stay'],
  ['Background', 'Stay'],
];

/** Whether a chooser's rows are exactly one of the CLI's own exit or background
 *  choosers. See {@link LANE_EXIT_CHOICES} and ChromeScan.laneExit. */
export function isLaneExitChooser(rows: readonly DialogChoice[]): boolean {
  return LANE_EXIT_CHOICES.some((labels) => labels.length === rows.length
    && labels.every((label, i) => rows[i].n === i + 1
      && (typeof label === 'string' ? rows[i].label === label : label.test(rows[i].label))));
}



export function chromeAsksOperator(scan: ChromeScan | null): boolean {
  return chromeActionable(scan) && scan?.laneExit !== true && !chromeUsageLimitChooser(scan);
}



export const USAGE_LIMIT_ROWS = /^(?:stop and wait for (?:the )?limit to reset|wait here,? then continue automatically|switch to usage credits)\b/i;

/** The same words anywhere in a line of text, for a reading that carries the rows joined (the estate scanner's marker
 *  evidence, lane-attention-watch.sh, joins the dialog's last four rows with " | "), and the CLI's own headline. */
export const USAGE_LIMIT_WORDS = /stop and wait for (?:the )?limit to reset|wait here,? then continue automatically|switch to usage credits|you've hit your (?:[\w-]+\s*)*limit/i;

/** Whether this screen is Claude Code's usage limit chooser: an actionable dialog the scanner proved, read by its
 *  headline (`usageLimit`) or by one of its own rows. Never true on a screen with no proven dialog. */
export function chromeUsageLimitChooser(scan: ChromeScan | null): boolean {
  if (!chromeActionable(scan) || !scan) return false;
  if (scan.usageLimit) return true;
  return (scan.choices ?? []).some((choice) => USAGE_LIMIT_ROWS.test(choice.label.trim()));
}




/** The copy-mode position fragment at the END of the row: an optional
 *  measured timestamp or day prefix, then `[offset/extent]`. The `^|\s{2,}`
 *  guard is what refuses prose: the indicator either owns the row or sits
 *  past a gap no single writer of one row leaves. A real top row whose
 *  underlying text runs right up to the overlay is refused by it too, which
 *  is the fail-closed direction: absent proof costs nothing but today's
 *  behaviour. */
const COPY_MODE_POSITION =
  /(?:^|\s{2,})(?:(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\d{1,2}|\d{2}:\d{2}:\d{2})\s+)?\[(\d+)\/(\d+)\]$/;

/**
 * Does the scanned viewport's TOP row prove tmux copy mode?
 *
 * POSITIVE KNOWLEDGE ONLY. Three measured facts have to agree, and a row that
 * merely could be copy mode answers false:
 *
 *   - geometry: without the pane width there is no right edge to be flush
 *     against, and the whole claim is that tmux painted this at the edge;
 *   - the row reaches the edge EXACTLY: tmux overlays the fragment so its
 *     last cell is the pane's last cell, so after the grid's own end-trim the
 *     row still measures the full width. `cellWidth` undercounts glyphs the
 *     app cannot size (CJK, unlisted wide glyphs), and an undercount refuses,
 *     never accepts;
 *   - the fragment parses, and its offset does not exceed its extent, which
 *     no real indicator's does (`scroll_position` is bounded by
 *     `history_size` in tmux itself).
 */
export function isCopyModeTopRow(row: string, cols: number | undefined): boolean {
  if (cols === undefined || cols <= 0) return false;
  const painted = row.trimEnd();
  if (painted === '' || cellWidth(painted) !== cols) return false;
  const m = COPY_MODE_POSITION.exec(painted);
  if (!m) return false;
  return Number.parseInt(m[1], 10) <= Number.parseInt(m[2], 10);
}

/** True only when the scan proved tmux copy mode off its own top row. The
 *  same shape as {@link chromeActionable}, for the same caller discipline:
 *  optional and false are one state, and null scans answer false. */
export function chromeCopyMode(scan: ChromeScan | null): boolean {
  return scan?.copyMode === true;
}

/** tmux's DEFAULT status row, both ends anchored. See {@link isTmuxStatusRow}.
 *
 *  Left: status-left `[#{session_name}] ` cut to its default 10 columns, so a
 *  name of up to 7 characters keeps `] `, a name of 8 keeps `]` alone and a
 *  longer one keeps 9 characters and no bracket at all; the window list follows
 *  at once, its first entry `#{window_index}:#{window_name}#{window_flags}`.
 *  Right: status-right `"#{=21:pane_title}" %H:%M %d-%b-%y`, after the padding;
 *  tmux 3.4 puts `[x,y] ` in front of the title while the window is bigger
 *  than the client, and the free middle takes it. `%b` is the locale's
 *  abbreviated month, so it is any three letters. */
const TMUX_STATUS_ROW = new RegExp(
  String.raw`^\[(?:[^\s\]]{1,7}\] |[^\s\]]{8}\]|[^\s\]]{9})\d+:\S`
  + String.raw`.*\s"[^"]{0,21}" (?:[01]\d|2[0-3]):[0-5]\d (?:0[1-9]|[12]\d|3[01])-\p{L}{3}-\d{2}$`,
  'u',
);

/**
 * Is this row tmux's own status row, in tmux's DEFAULT format?
 *
 * MEASURED ON THE HUB PRESS OF 4 OCT 2026 (run p8s1), and on the 3 Oct press
 * (run p8m10) before it: a session created with tmux's status on paints
 * `[pp-builde0:Python*`, padding and `"✳ Claude Code" 14:39 04-Oct-26` on the
 * pane's last row, under Claude Code's own chrome. The scan read that row as
 * an unknown row on the last line, refused (`unknown-row`, composer
 * `unknown`), and the onboarding row sat at Starting over an idle prompt.
 * dmux's ruling of 4 Oct 2026, 12:48Z: the cure is lane-lifecycle.py's create
 * turning status off on the session it makes, and this is the guard beside
 * it, because a stranger's own tmux config can turn the row back on after
 * create and the public edition must not stall on that.
 *
 * NARROW ON PURPOSE. Both ends must match ({@link TMUX_STATUS_ROW}): the `[`
 * at column 0 with a session part and a window entry, and the quoted title,
 * the clock and the date at the end. A custom status format, a tmux message
 * over the row, or agent output such as `[INFO] 0:done` answers false, and
 * the scan reads that row exactly as before. {@link scanChrome} consults this
 * for the grid's last row only, which is where tmux paints the row at its
 * default position, so the same text on any other row (a status row at the
 * top included) is never consulted and is read as before too.
 */
export function isTmuxStatusRow(row: string): boolean {
  return TMUX_STATUS_ROW.test(row.trimEnd());
}

/** The grid with tmux's status row, when it is the grid's last row, made
 *  blank. BLANKED, NOT DROPPED: every number a scan hands back (`rows`,
 *  `tailRows`, `cliInput.gridRows`) is measured against the grid the pane
 *  passed in, and TerminalPane keeps the input box only while
 *  `cliInput.gridRows` equals the terminal's own row count. A blank row is
 *  furniture every rail already accepts below the closing rule, it falls inside
 *  the crop's distance, and the heights the pane lock grows by count no blank,
 *  so the tmux row is hidden with the tail and grows nothing. */
function blankTmuxStatusRow(lines: ChromeGrid): ChromeGrid {
  const last = lines.length - 1;
  if (last < 0) return lines;
  const row = lines[last];
  if (!isTmuxStatusRow(typeof row === 'string' ? row : row.text)) return lines;
  return [...lines.slice(0, last), typeof row === 'string' ? '' : { text: '', wrapped: false }];
}

/**
 * Scan the visible grid for the TUI's bottom chrome.
 *
 * `lines` is the viewport, top to bottom, one row per entry: a plain string,
 * or a {@link ChromeRow} carrying the terminal's own wrap flag (trailing
 * blanks trimmed or not - the scan trims, and keeps the raw bytes for the
 * wrap join). `geometry.cols` is the pane width, feeding the join's position
 * fallback. The shape it accepts as chrome, top to bottom, is exactly what
 * the measurement recorded:
 *
 *     rule            ── ... ─ ultracode ─
 *     prompt          ❯ <draft, first line>
 *     echo rows       <draft continuation - anything, bounded>
 *     rule            ── ... ──
 *     tail rows       👤 statusline · 🐚 shells · ⏵⏵ permissions · blanks
 *
 * Anything less returns `rows: 0` and says why. The trust and login dialogs put
 * a `❯` on screen with no rule above it (refused at `no-rule`), and a full-screen
 * picker has no prompt row at all (refused at `no-prompt`). A bounded numbered
 * question or confirm grammar marks those scans actionable so the pane clears
 * any earlier crop in the same tick.
 */
export interface ClaudeInputCandidate {
  top: number;
  prompt: number | null;
  bottom: number | null;
  reason: string | null;
}

export interface ClaudeScanTrace {
  structureReason?: ChromeScan['reason'];
  candidates: ClaudeInputCandidate[];
}

/** Box ownership is independent of how well the tail vocabulary parses.
 * A side panel can continue below the closing rule without owning the input.
 * Candidate rows use viewport coordinates, including in the diagnostic. */
function claudeInputBox(
  lines: ChromeGrid, geometry: ScanGeometry | undefined, scan: ChromeScan,
  trace?: ClaudeScanTrace,
): CliInputRows | undefined {
  const text = lines.map((line) => (typeof line === 'string' ? line : line.text).trim());
  const from = Math.max(0, lines.length - COMPOSER_SCAN_ROWS
    - Math.min(Math.max(0, geometry?.grownRows ?? 0), trailingBlankRows(lines)));
  let box: CliInputRows | undefined;
  for (let top = text.length - 1; top >= from; top -= 1) {
    if (!isRule(text[top])) {
      if (isPrompt(text[top]) && (top === 0 || !isRule(text[top - 1]))) {
        trace?.candidates.push({ top: top - 1, prompt: top, bottom: null, reason: 'no-opening-rule' });
      }
      continue;
    }
    const prompt = top + 1;
    let bottom = -1;
    let reason: string | null = null;
    if (!isPrompt(text[prompt] ?? '')) reason = 'no-prompt-after-rule';
    else {
      bottom = text.findIndex((row, i) => i > prompt && isRule(row));
      if (bottom < 0) {
        const cursor = geometry?.cursor;
        const cursorInBox = cursor && Number.isInteger(cursor.row) && Number.isInteger(cursor.col)
          && cursor.row >= prompt && cursor.row < lines.length && cursor.col >= 0
          && cursor.col < (geometry?.cols ?? 0);
        const clipped = geometry?.declaredClaude === true && cursorInBox
          && text.slice(prompt + 1).every((row) => row === '' || !isChromeTail(row));
        if (clipped) bottom = lines.length - 1;
        else reason = 'no-closing-or-declared-cursor-proof';
      }
      if (bottom - prompt > MAX_COMPOSER_ROWS) reason = 'draft-overrun';
      if (bottom >= 0 && text.slice(bottom + 1).some(isPrompt)) reason = 'prompt-below-box';
      if (scan.reason !== null && geometry?.declaredClaude !== true) {
        reason ??= 'tail-unproven-without-declared-runtime';
      }
      if (scan.actionable || actionableDialog(text.slice(bottom >= 0 ? bottom + 1 : prompt))) {
        reason = 'actionable-dialog';
      }
      if (scan.copyMode) reason = 'copy-mode';
      if (geometry?.terminalExited || geometry?.runtimeExited) reason = 'runtime-exited';
    }
    trace?.candidates.push({ top, prompt: prompt < text.length ? prompt : null,
      bottom: bottom >= 0 ? bottom : null, reason: reason ?? (box ? 'newer-box-selected' : null) });
    if (!reason && !box) box = { top, bottom, gridRows: lines.length, cols: geometry?.cols ?? 0 };
  }
  return box;
}

export function scanChrome(grid: ChromeGrid, geometry?: ScanGeometry, trace?: ClaudeScanTrace): ChromeScan {
  /* TMUX'S OWN STATUS ROW IS CHROME, not the agent's: when the grid's last row
   * is that row in tmux's default shape, it is blanked before any other
   * reading, so every read below sees one grid. See `isTmuxStatusRow`. */
  const lines = blankTmuxStatusRow(grid);
  let scan: ChromeScan = { ...scanChromeStructure(lines, geometry), family: 'claude' };
  /* THE CHOOSER'S ROWS RIDE THE PROOF THAT THERE IS A CHOOSER, and only that
   * proof. `actionable` is set inside the structure scan on the window that
   * proved it; the rows are read here, once, off the same window the structure
   * scan looked at, so a new refusal path cannot forget to clear them: a scan
   * that is not actionable never reaches this line. See ChromeScan.choices. */
  if (scan.actionable === true) {
    const from = Math.max(0, lines.length - COMPOSER_SCAN_ROWS);
    const text = lines.slice(from).map((l) => (typeof l === 'string' ? l : l.text));
    const run = readChoiceRun(text);
    

    if (isLaneExitChooser(run.rows)) {
      scan = { ...scan, laneExit: true };
    } else if (run.rows.length > 0) {
      scan = { ...scan, choices: run.rows };
      /* The dialog's own words ride the same run, off the same window. See
       * ChromeScan.dialogLines. */
      const said = readDialogLines(text, run.start);
      if (said.length > 0) scan = { ...scan, dialogLines: said };
    }
  }
  

  const top = lines.length === 0 ? ''
    : typeof lines[0] === 'string' ? lines[0] : lines[0].text;
  if (isCopyModeTopRow(top, geometry?.cols)) scan = { ...scan, copyMode: true };
  /* THE PICKER MEASUREMENT RIDES ON TOP OF THE STRUCTURE, and it is gated on
   * that structure refusing: `rows === 0` is a screen with no proven
   * composer, which is what a full screen picker is. See ChromeScan.modelPicker
   * for the whole of the argument, including the pasted capture this bound
   * exists to refuse. The window is the scan's own, never the whole grid. */
  if (trace) trace.structureReason = scan.reason;
  const cliInput = claudeInputBox(lines, geometry, scan, trace);
  if (cliInput) {
    // A tail refusal does not revoke the mode row below a proven closing rule.
    // Read only its existing grammar; never assume a Claude pane uses bypass.
    const tail = lines.slice(cliInput.bottom + 1).map((line) =>
      (typeof line === 'string' ? line : line.text).trim());
    const mode = tail.find((row) => startsWithAny(row, PERMISSION_CHARS));
    scan = { ...scan, cliInput, mode: scan.mode ?? mode ?? null };
  }
  if (cliInput && scan.composer === 'empty' && !scan.actionable && !scan.copyMode) {
    const row = lines[cliInput.top + 1];
    const text = (typeof row === 'string' ? row : row?.text ?? '').trim();
    if (cliInput.bottom === cliInput.top + 2 && COMPOSER_HINTS.includes(text.slice(1).trim())) {
      scan = { ...scan, queued: true, ...(QUEUE_ENTER_EDITS.includes(text.slice(1).trim()) ? { queueEnterEdits: true } : {}) };
    }
  }
  if (scan.actionable && !cliInput && !scan.copyMode) {
    const text = lines.slice(-COMPOSER_SCAN_ROWS)
      .map((row) => typeof row === 'string' ? row : row.text).join('\n');
    const limit = /You've hit your (?:(weekly|session|[\d-]+\s*hour) )?limit(?:[^\n]*?resets\s+([^\n]+))?/i.exec(text);
    if (limit && /Stop and wait for limit to reset|Switch to usage credits/.test(text)) {
      scan = { ...scan, usageLimit: { period: limit[1] ?? 'session', reset: limit[2]?.trim() ?? null } };
    }
  }
  if (scan.rows !== 0) return scan;
  const from = Math.max(0, lines.length - COMPOSER_SCAN_ROWS);
  const text = lines.slice(from).map((l) => (typeof l === 'string' ? l : l.text));
  return readModelPicker(text) ? { ...scan, modelPicker: true } : scan;
}

/** Recover readings from a complete earlier footer, never its crop geometry.
 * Each candidate must pass the same rule, prompt and tail proof as a viewport.
 * Rejoin xterm hard wraps, then walk logical rows from newest to oldest.
 */
export function claudeHistoryReadings(grid: ChromeGrid, cols: number): Pick<ChromeScan, 'mode' | 'statusline'> {
  const lines: string[] = [];
  for (const row of grid) {
    const text = typeof row === 'string' ? row : row.text;
    if (typeof row !== 'string' && row.wrapped && lines.length) {
      lines[lines.length - 1] = seamJoin(lines[lines.length - 1], text);
    } else lines.push(text);
  }
  for (let end = lines.length; end > 0; end -= 1) {
    const text = lines[end - 1].trim();
    if (!startsWithAny(text, PERMISSION_CHARS) && !isStatusHead(text)) continue;
    const reading = scanChrome(lines.slice(Math.max(0, end - COMPOSER_SCAN_ROWS), end), { cols });
    if (reading.reason !== null || reading.actionable || reading.copyMode || !reading.cliInput) continue;
    if (reading.mode || reading.statusline) {
      return { mode: reading.mode, statusline: reading.statusline };
    }
  }
  return { mode: null, statusline: null };
}

function scanChromeStructure(lines: ChromeGrid, geometry?: ScanGeometry): ChromeScan {
  /* THE ANCHOR SLIDES UP PAST BLANKS THE LOCK ITSELF PUSHED THERE, and no
   * further. `grownRows` is the rows the pane lock is standing above its own
   * box; the slide is the lesser of it and the blanks actually at the bottom,
   * so an un-grown pane takes exactly the window it always took. See
   * ScanGeometry.grownRows for the
   * measurement this exists for. The window still ENDS at the grid's last row,
   * so `rows` below stays a distance to the grid's BOTTOM, which is the one
   * thing the clip may read it as. */
  const grown = Math.max(0, Math.floor(geometry?.grownRows ?? 0));
  const slide = grown > 0 ? Math.min(grown, trailingBlankRows(lines)) : 0;
  const from = Math.max(0, lines.length - COMPOSER_SCAN_ROWS - slide);
  /* tmux's fill outside a narrower window is not the lane's ink; see `stripWindowFill`. */
  const rows: ChromeRow[] = lines.slice(from).map((l) => (
    typeof l === 'string'
      ? { text: stripWindowFill(l), wrapped: false }
      : { ...l, text: stripWindowFill(l.text) }
  ));
  const cols = geometry?.cols;
  /* Keep every physical byte until the logical statusline row is assembled.
   * A parked token can ride the continuation row after a wrap, where that
   * physical row has no person glyph and cannot prove ownership by itself. */
  const raw = rows.map((r) => r.text);
  const window = raw.map((l) => l.trimEnd());
  const trimmed = window.map((l) => l.trim());

  /* WHICH ROWS ARE THE WRAPPED STATUSLINE'S OWN. `statusAt[i]` says row i
   * belongs to a statusline; `statusCont[i]` says it continues the row above
   * BYTE-TO-BYTE, by the terminal's own wrap flag or by a positional claim
   * the grammar arbiter upheld - see the join block above. Four claims, in
   * order:
   *
   *   - the wrap flag, on a row already inside a statusline: a proven
   *     continuation;
   *   - a person-glyph head on an UNFLAGGED row opens a block. The flag
   *     guard covers exactly the rows the terminal itself marked wrapped - a
   *     conversation row that wrapped onto a quoted `👤` head reaches the
   *     grid flagged and never opens a block - and it covers no more than
   *     that: an unflagged row opening with the person glyph reads as a
   *     head, and the crop's own rails are what bound that exposure;
   *   - a STATUS_CHARS head below a statusline is a DISTINCT status row (the
   *     wrapped battery of the operator's screenshot, the router's `→ next:`
   *     line), claimed by its head shape BEFORE the width rule is consulted;
   *   - position: an unclassed row below a full statusline row is a
   *     continuation GUESS, held only until the region's joined mirror is
   *     arbitrated against the statusline grammar when the region closes. */
  const statusAt: boolean[] = new Array<boolean>(rows.length).fill(false);
  const statusCont: boolean[] = new Array<boolean>(rows.length).fill(false);
  const guessed: boolean[] = new Array<boolean>(rows.length).fill(false);

  /* The rejoin over one span of rows: continuations are concatenated onto
   * their block with NOTHING BUT THE GRID'S OWN PADDING REMOVED, off the RAW
   * row text so the bytes at the wrap seam survive; distinct statusline rows
   * keep the one-space join. Because a status-HEAD-shaped row is distinct by
   * the claim order above, the one-space join is also what the router's
   * `→ next:` row gets when it sits below a statusline row painted to the last
   * cell - the width rule never sees it, so the 1-in-cols coincidence can no
   * longer fuse the two rows byte-to-byte and feed the digits to a refusal. */
  type MirrorBlock = { text: string; hint: string | null; row: number };
  const runBlocks = (from: number, to: number): MirrorBlock[] => {
    const blocks: MirrorBlock[] = [];
    let open: string | null = null;
    let openRow = -1;
    const closeBlock = (): void => {
      if (open === null || openRow < 0) return;
      /* Split only now, with the whole logical row available. `edgeRow` keeps
       * the physical right-edge proof that the joined mirror alone cannot. */
      const split = parkedHint(open, cols, raw[openRow]);
      let text = (split?.head ?? open).trim();
      let hint = split?.hint ?? null;
      /* THE NAMED SCRUB RUNS BEHIND THE GEOMETRY RULE (PICKCHORD item 6). It
       * is asked only when the geometry found no parked token, because a row
       * carries one tail and `parkedHint` is the better instrument whenever
       * its evidence is on the row. See splitRcPill for why the geometry can
       * be absent while the pill is not. */
      if (hint === null) {
        const rc = splitRcPill(text);
        if (rc) { text = rc.head.trim(); hint = rc.hint; }
      }
      if (text.length > 0) blocks.push({ text, hint, row: openRow });
      open = null;
      openRow = -1;
    };
    for (let i = from; i < to; i += 1) {
      if (!statusAt[i]) continue;
      if (statusCont[i] && open !== null) {
        open = seamJoin(open, raw[i]);
        openRow = i;
      }
      else {
        closeBlock();
        open = raw[i];
        openRow = i;
      }
    }
    closeBlock();
    return blocks;
  };
  const runMirror = (from: number, to: number): string => (
    runBlocks(from, to).map((block) => block.text).join(' ')
  );

  /* THE ARBITRATION, at region close: every positional guess in the run must
   * be vouched by the joined mirror still parsing as lawful statusline
   * content, or the guessed row - and everything the region stacked after
   * it - is released, stays visible, and costs partial-tail. Judged on the
   * WHOLE region's mirror rather than guess by guess because mid-assembly a
   * lawful row's prefix is not itself lawful (`🧠 CTX ▓▓▓` promises a
   * percentage it has not received yet); shape only, so a row that refuses
   * on VALUES (the impossible 51h19m on 5H) still reassembles byte-for-byte
   * and refuses as itself. */
  const arbitrate = (from: number, to: number): void => {
    let end = to;
    for (;;) {
      let lastGuess = -1;
      for (let i = end - 1; i >= from; i -= 1) {
        if (guessed[i]) { lastGuess = i; break; }
      }
      if (lastGuess < 0) return;
      if (lawfulStatuslineMirror(runMirror(from, end))) return;
      for (let i = lastGuess; i < end; i += 1) {
        statusAt[i] = false;
        statusCont[i] = false;
        guessed[i] = false;
      }
      end = lastGuess;
    }
  };

  /** Every contiguous run of statusline rows in the window, in screen order.
   *  A run is one PRINTED row and the rows it wrapped or stacked onto; two
   *  runs are two different printed rows, and on this screen that means two
   *  different writers. */
  const regions: [number, number][] = [];
  let regionStart = -1;
  const closeRegion = (endExclusive: number): void => {
    if (regionStart >= 0) {
      arbitrate(regionStart, endExclusive);
      regions.push([regionStart, endExclusive]);
    }
    regionStart = -1;
  };
  

  const flagStale = (i: number): boolean => {
    if (claimedByOtherClass(trimmed[i])) return true;
    if (cols === undefined || cols <= 0) return false;
    return cellWidth(window[i - 1]) < cols - 2;
  };
  for (let i = 0; i < rows.length; i += 1) {
    const prevStatus = i > 0 && statusAt[i - 1];
    const byFlag = rows[i].wrapped && !(prevStatus && flagStale(i));
    if (prevStatus && byFlag) {
      statusAt[i] = true;
      statusCont[i] = true;
    } else if (!byFlag && isStatusHead(trimmed[i])) {
      statusAt[i] = true;
    } else if (prevStatus && !byFlag && isStatus(trimmed[i])) {
      statusAt[i] = true;
    } else if (
      prevStatus && !byFlag
      // `cols > 0` and not merely "given": against 0 every row measures
      // "full" (the width test collapses to `>= -1`) and the fallback would
      // glue the whole tail under a geometry nobody has.
      && cols !== undefined && cols > 0
      && cellWidth(raw[i - 1]) >= cols - 1
      /* A ROW THE TUI CUT HAS NO CONTINUATION, and that is the one thing the
       * width test cannot see. `…` is the TUI running out of pane and
       * TRUNCATING the row; a hard wrap runs out of pane and CARRIES the rest
       * onto the next row. Both leave the row above painted to the last cell,
       * so the width test says "full" for a truncation exactly as loudly as
       * for a wrap - and the grammar arbiter cannot refuse what follows,
       * because the last piece a cut lands in is `👤` or `🤖`, whose bodies
       * are free text this app must not narrow (see MIRROR_PIECES). Measured
       * 2026-08-16 on a real xterm grid, the canonical row cut to the pane
       * width with `Context left until auto-compact: 23%` under it: 26 of the
       * widths 24..200 glued that conversation row onto the mirror AND hid
       * it, and the dock typeset the model as
       * `Opus 5 (1M con…Context left until auto-compact: 23%`. Refusing the
       * claim below a cut costs the join nothing it ever had: there is no
       * remainder to rejoin. The terminal's own wrap flag is untouched by
       * this - if the grid says a row wrapped, it wrapped, whatever bytes the
       * lane happened to print at the seam. */
      && !window[i - 1].endsWith(CUT)
      && !claimedByOtherClass(trimmed[i])
    ) {
      statusAt[i] = true;
      statusCont[i] = true;
      guessed[i] = true;
    }
    if (statusAt[i]) {
      if (regionStart < 0) regionStart = i;
    } else {
      closeRegion(i);
    }
  }
  closeRegion(rows.length);

  /* Relay each split token from the final physical row of its logical block.
   * This is computed after arbitration, so a released positional guess cannot
   * donate a token to a mirror that did not keep its bytes. */
  const parkedTails: (string | null)[] = rows.map(() => null);
  for (const [start, end] of regions) {
    for (const block of runBlocks(start, end)) {
      if (block.hint) parkedTails[block.row] = block.hint;
    }
  }

  /* THE MIRROR IS ONE PRINTED ROW'S REGION, NEVER THE WINDOW'S HARVEST.
   *
   * This used to be `runMirror(0, rows.length)`: every statusline-shaped run
   * anywhere in the window, joined with a space. On this estate that is a
   * seat-swapping defect, not a theoretical one. Agents paste
   * `tmux capture-pane` output of OTHER lanes into their own conversation all
   * day, and a captured pane carries that lane's statusline. Measured through
   * a real xterm grid: a quoted `👤 claude-alpha …` row eight lines above the
   * composer fused with this lane's own row at 178 of 201 widths, and
   * `statuslineSeat` - which takes the FIRST person segment - then named
   * claude-alpha as the seat this pane is on. That reading drives the account
   * switcher's "you are leaving" confirmation, so the app was one paste away
   * from naming the wrong account at a rotation.
   *
   * The rule that fixes it is the module's own law, applied one line earlier:
   * below the composer's proven closing rule the TUI is the only writer. So a
   * proven chrome relays the LAST region that starts below that rule and
   * nothing else, and a chrome with no statusline row of its own relays NULL -
   * which is true, and which the dock already draws.
   *
   * A screen whose structure is NOT proven (a dialog, a full-screen picker,
   * a shape this scanner has never seen) has no closing rule to reason from,
   * and the read is still worth relaying there - "the auditor is not giving a
   * read" is half of what the strip is for. Those paths take the BOTTOM-MOST
   * region instead: the lowest statusline-shaped row on the screen is the one
   * closest to where the TUI draws its own, and joining it with rows further
   * up the conversation could only ever add another writer's numbers.
   *
   * NOT ACROSS CONVERSATION, and that bound is the 2026-08-16 round's cure.
   * "Bottom-most" alone covered the proven path's danger and left the refusal
   * path holding the same one: on a grid whose only status-shaped row is a
   * PASTED `tmux capture-pane` of another lane, with the trust dialog several
   * rows under it, the bottom-most region IS the foreign row, and
   * `statuslineSeat` then named claude-alpha as this pane's seat - straight
   * into `AccountSwitcher`'s "you are leaving" confirmation, on the one
   * screen where a rotation actually happens.
   *
   * The only landmark a refusal has is the prompt row, so the rule is written
   * against it, in the order the evidence supports:
   *
   *   - a region BELOW the prompt is where the TUI draws its own chrome, so
   *     the bottom-most of those is relayed, unconditionally;
   *   - a region ABOVE the prompt is what a repaint leaves behind, and it is
   *     the lane's own only while nothing but BLANKS separates it from the
   *     prompt. Conversation in that gap is proof another writer has been on
   *     screen since, and the honest answer is null;
   *   - with no prompt on screen at all (the full-screen picker) there is no
   *     landmark to reason from, and the bottom-most region relays as before.
   *
   * WHAT THIS DOES NOT CLOSE, said out loud: a foreign row pasted so that it
   * sits directly above the dialog with only blanks between still relays.
   * Nothing in the bytes separates that from the lane's own last frame, and
   * "blind is not empty" (the refusal still relaying, pinned in
   * tests/chrome.test.ts) is the behaviour the operator asked for. The Codex
   * scanner draws its version of the same line from the other side - its
   * anchor must be the bottom edge with nothing but blanks below it
   * (`scanCodexChrome`). */
  const regionMirror = (region: [number, number] | undefined): string | null => {
    if (!region) return null;
    const joined = runMirror(region[0], region[1]);
    if (!joined.length) return null;
    /* A LAST ROW THAT FILLS THE PANE IS A ROW THE PANE CUT. On a narrow lane
     * (a 100 column pane) the estate statusline runs to the last cell, and a
     * one to three cell disagreement upstream tears its tail mid figure with
     * no cut mark, which the reader refuses whole (torn-row). A row painted to
     * the full grid width is the pane running out, exactly what the cut mark
     * already excuses, so the mark is added and only the last piece is cut.
     * Fires only on the region's LAST physical row, and only with a positive
     * width. Cosmetic cost: a row whole at exactly the width marks its last
     * window cut. */
    /* A region is RECORDED with the end it reached before the arbiter ran, so
     * on a real screen its last row can be the CLI's own footer hint ("paste
     * again to expand") that was claimed as a wrap and released. The row that
     * decides is the last one the mirror actually carries (`statusAt` or
     * `statusCont` survived the arbitration), not region[1] - 1. */
    let lastRow = region[1] - 1;
    /* Only footer hints may be skipped: a released PROSE row below a full row
     * is conversation, and says nothing about the statusline having been cut. */
    while (
      lastRow > region[0] && !statusAt[lastRow] && !statusCont[lastRow]
      && isFooterHint(window[lastRow] ?? '')
    ) lastRow -= 1;
    if (
      cols !== undefined && cols > 0
      && !joined.endsWith(CUT)
      // A row whose right edge carries a parked token (the CLI's own pill) is
      // full because of that token, not because the pane cut the statusline.
      && parkedTails[lastRow] === null
      && cellWidth(window[lastRow] ?? '') >= cols
    ) return `${joined}${CUT}`;
    return joined;
  };

  // Prefer a ruled prompt enclosing the last prompt glyph in a multiline
  // draft. A later prompt outside that box still belongs to a dialog.
  // Statusline continuations cannot be prompts: their bytes are the mirror's.
  let prompt = -1;
  for (let i = trimmed.length - 1; i >= 0; i -= 1) {
    if (statusCont[i] || !isPrompt(trimmed[i])) continue;
    if (prompt < 0) prompt = i;
    if (i > 0 && isRule(trimmed[i - 1])) {
      const closing = trimmed.findIndex((row, index) => index > i && isRule(row));
      if (i === prompt || closing > prompt) { prompt = i; break; }
    }
  }
  /* Only the bottom dialog-sized window participates. Conversation further up
   * can contain numbered prose and is never an actionable signal. */
  const actionable = actionableDialog(trimmed.slice(Math.max(
    0,
    (prompt < 0 ? trimmed.length : prompt + 1) - 8,
  )));

  /** What the refusal paths relay: the bottom-most region below the prompt,
   *  or the bottom-most region above it when only blanks stand between. */
  const refusalRegion = ((): [number, number] | undefined => {
    const below = prompt < 0
      ? undefined
      : [...regions].reverse().find(([start]) => start > prompt);
    if (below) return below;
    const bottom = regions[regions.length - 1];
    if (!bottom) return undefined;
    if (prompt < 0) return bottom;
    return trimmed.slice(bottom[1], prompt).every((t) => t === '') ? bottom : undefined;
  })();
  const statusline = regionMirror(refusalRegion);

  if (prompt < 0) {
    return {
      rows: 0,
      statusline,
      ...NO_TAIL,
      retainedTailRows: 0,
      retainedTailBandRows: 0,
      reason: 'no-prompt',
      actionable,
    };
  }

  // The rule directly above the prompt is what separates the chrome from the
  // conversation. A `❯` without it is a dialog's selection arrow, not the
  // composer - the trust prompt renders exactly that.
  const above = prompt - 1;
  if (above < 0 || !isRule(trimmed[above])) {
    return {
      rows: 0,
      statusline,
      ...NO_TAIL,
      retainedTailRows: 0,
      retainedTailBandRows: 0,
      reason: 'no-rule',
      actionable,
    };
  }

  // The composer's closing rule, below whatever draft is echoed in the box.
  let closing = -1;
  for (let i = prompt + 1; i < trimmed.length; i += 1) {
    if (!statusCont[i] && isRule(trimmed[i])) { closing = i; break; }
  }
  

  if (closing < 0) {
    return {
      rows: 0,
      statusline,
      ...NO_TAIL,
      retainedTailRows: 0,
      retainedTailBandRows: 0,
      reason: 'no-closing',
      actionable,
      ...(prompt < trimmed.length - 1 ? { composerCovered: true } : {}),
    };
  }
  /* Once the closing rule is known, a dialog below it outranks both a full
   * proof and the composer-safe bound used by an overrun refusal. */
  const tailActionable = actionableDialog(trimmed.slice(closing + 1));
  if (closing - prompt > MAX_COMPOSER_ROWS) {
    const retainedTailRows = window.length - (closing + 1);
    return {
      rows: 0,
      statusline,
      ...NO_TAIL,
      retainedTailRows,
      retainedTailBandRows: bandOf(lines, retainedTailRows),
      reason: 'overrun',
      actionable: actionable || tailActionable,
    };
  }
  /* Once the composer is proven, only rows below its closing rule can be a
   * dialog replacing the chrome. A numbered question in conversation above the
   * prompt is ordinary transcript and must not clear a stable crop. */
  /* THE CHROME'S OWN STATUSLINE, and no other writer's. Past this line the
   * structure is proven, so the module's law applies: below the closing rule
   * the TUI is the only writer. A region that starts above it is conversation
   * however much it looks like a status row, and null is the honest answer for
   * a chrome that carries no statusline of its own.
   *
   * THE FIRST REGION BELOW THE RULE, NOT THE LAST, and the estate's own script
   * is what settles the tiebreak: it prints the primary profile row, then the
   * shells row, then the sub-agent row, in that order
   * (`~/.claude/statusline-command.sh`, the assemble block - `emphasise "$out"`
   * first, `shell_seg` and `subagent_seg` after it). So when two regions do
   * open below the rule, the PRIMARY one is the first, and reversing the
   * search relayed the later one. No row the shipped script prints below row 1
   * opens with `👤`, so nothing reaches this today; the choice was made
   * without a rail on it, and this is the rail. Whichever region is not chosen
   * is still relayed - as an unnamed note, by `readTail` below - because a row
   * that is hidden and relayed nowhere is the one thing the module law at the
   * top of this file forbids. */
  const ownRegion = regions.find(([start]) => start > closing);
  const ownStatusline = regionMirror(ownRegion);

  /* WHICH ROWS THE MIRROR ALREADY CARRIED, which is what `readTail` needs in
   * order not to relay one row twice under two names - and, just as much, in
   * order not to drop a row it never carried at all. This used to be
   * `statusCont` plus an `isStatus` test inside `readTail`, and the test was
   * the wrong question: `isStatus` asks what a row LOOKS like, not whether
   * anything relayed it. Two rows fell through that gap. A second statusline
   * region below the rule (above) is status-shaped and unmirrored, so it was
   * hidden and said nowhere. And the cap-escalation row `⛔ capped → /login …`
   * became status-shaped the day `⛔` joined STATUS_CHARS, so an orphan one -
   * no statusline head above it to open a region - stopped being an unnamed
   * note and started being hidden in silence. Asking the mirror instead of the
   * glyph closes both. */
  /* AND IT ASKS `statusAt` WITHIN THE REGION, corrected 2026-08-19. A region is
   * recorded with the end it reached BEFORE the grammar arbiter ran, so a row
   * the arbiter RELEASED still lies inside those bounds while the mirror never
   * carried a byte of it. Claiming such a row as mirrored made `readTail` skip
   * it, which cost nothing while every released row stayed visible - and would
   * have hidden one in silence the moment the crop started hiding it (the
   * forgiven footer hint below). `runMirror` emits `statusAt` rows and only
   * those, so this now asks exactly what the mirror took. */
  const mirrored: boolean[] = statusCont.map((cont, i) => cont
    || (statusAt[i] && ownRegion !== undefined && i >= ownRegion[0] && i < ownRegion[1]));

  

  /* The right-aligned hint rows, measured off the UNTRIMMED window because the
   * evidence is the leading blank run the trim throws away. Consulted only
   * below the closing rule, by the walk and by `readTail`, both of which are
   * handed a slice that starts under it. */
  const hints: boolean[] = window.map((row) => isRightAlignedHint(row, cols));
  

  const forgiven: boolean[] = new Array<boolean>(rows.length).fill(false);
  

  let firstOwnStatusRow = -1;
  let lastOwnStatusRow = -1;
  for (let i = closing + 1; i < rows.length; i += 1) {
    if (!statusAt[i]) continue;
    if (firstOwnStatusRow < 0) firstOwnStatusRow = i;
    lastOwnStatusRow = i;
  }
  let spentBelow = 0;
  let spentAbove = 0;
  let stray = -1;
  for (let i = trimmed.length - 1; i > closing; i -= 1) {
    // A statusline continuation that still holds `statusCont` here is a
    // PROVEN one - the terminal's own wrap flag, or a positional claim the
    // grammar arbiter upheld - and is as much the chrome as its head row,
    // whatever glyph it happens to open with. A positional guess the arbiter
    // released no longer carries the flag and is judged as the ordinary
    // unrecognised row it always was: kept above the partial crop.
    if (statusCont[i] || isChromeTail(trimmed[i]) || hints[i]) continue;
    if (firstOwnStatusRow >= 0 && isFooterHint(window[i])) {
      if (i > lastOwnStatusRow && spentBelow < FOOTER_HINTS_BELOW) {
        forgiven[i] = true;
        spentBelow += 1;
        continue;
      }
      if (i < firstOwnStatusRow && spentAbove < FOOTER_HINTS_ABOVE) {
        forgiven[i] = true;
        spentAbove += 1;
        continue;
      }
    }
    stray = i;
    break;
  }
  /* Every row the crop hides without naming, which is what `readTail` relays as
   * notes: the right-aligned hint and the forgiven footer hint alike. */
  const furniture: boolean[] = hints.map((hint, i) => hint || forgiven[i]);
  if (stray >= 0) {
    const partial = window.length - (stray + 1);
    // A stray on the last row proves no new crop and leaves no known row below
    // it, so both the new crop and the retained older crop are zero.
    if (partial <= 0) {
      return {
        rows: 0,
        statusline,
        ...NO_TAIL,
        retainedTailRows: 0,
        retainedTailBandRows: 0,
        reason: 'unknown-row',
        actionable: tailActionable,
      };
    }
    return {
      rows: partial,
      // The crop's DISTANCE to the grid's bottom, less the blanks the TUI left
      // under its own last inked row. See `bandRows` on ChromeScan.
      bandRows: bandOf(lines, partial),
      /* THE PARTIAL CROP IS ALREADY TAIL ONLY, so the tail numbers ARE the crop
       * numbers here and are not measured again. The stray walk above starts at
       * `closing + 1`, so `partial` can never reach above the closing rule: the
       * stray is below it, and everything above the stray stays visible whether
       * or not the composer is what stands there. Stating them separately would
       * be a second arithmetic for one measured fact. */
      tailRows: partial,
      tailBandRows: bandOf(lines, partial),
      statusline: ownStatusline,
      mark: null,
      ruleLabel: ruleMark(trimmed[above], true),
      /* Read across the WHOLE tail, not just the hidden part. The closing rule
       * is what licenses tail reading at all, and one row this scanner cannot
       * name does not withdraw that proof. */
      ...readTail(
        trimmed.slice(closing + 1),
        mirrored.slice(closing + 1),
        furniture.slice(closing + 1),
        parkedTails.slice(closing + 1),
      ),
      reason: 'partial-tail',
      actionable: tailActionable,
      /* The stray is below the closing rule, so the composer above it is as
       * proven here as on the full path, and the pick's question deserves the
       * same answer. */
      composer: composerMeasure(trimmed, prompt, closing, rows),
    };
  }

  return {
    rows: window.length - above,
    // The same crop measured as a HEIGHT rather than as a distance, which is
    // the only one of the two the pane lock's resize may read.
    bandRows: bandOf(lines, window.length - above),
    /* THE TAIL, and this is the boundary the composer cutover moved. `above` is
     * the OPENING rule and `closing` is the composer's closing rule, so
     * `closing + 1` is the first row the TUI draws that is not part of the box
     * the operator types into. Measured from the same window and in the same
     * unit as `rows`, so the clip reads one kind of quantity whichever field it
     * is handed, and `tailRows <= rows` by construction. */
    tailRows: window.length - (closing + 1),
    tailBandRows: bandOf(lines, window.length - (closing + 1)),
    statusline: ownStatusline,
    // The opening rule is covered. Its label still needs app-owned policy.
    mark: null,
    ruleLabel: ruleMark(trimmed[above], true),
    // Read only now, past every rail above. A tail is only the TUI's once the
    // whole structure has been proven, and until then these three fields say
    // nothing rather than guessing.
    ...readTail(
      trimmed.slice(closing + 1),
      mirrored.slice(closing + 1),
      furniture.slice(closing + 1),
      parkedTails.slice(closing + 1),
    ),
    reason: null,
    ...(tailActionable ? { actionable: true } : {}),
    // Queue markers and drafts share the same composer measurement.
    composer: composerMeasure(trimmed, prompt, closing, rows),
  };
}

/** Known levels use the band's captions. Unknown words stay literal. */
const EFFORT_CAPTIONS: Record<string, string> = {
  low: 'LOW', medium: 'MEDIUM', high: 'HIGH', hi: 'HIGH', max: 'MAX',
  minimal: 'MINIMAL', ultra: 'ULTRA',
  xhigh: 'EXTRA',
  ultracode: 'ULTRACODE',
  auto: 'AUTO',
};

export function effortLabel(effort: string): string {
  return EFFORT_CAPTIONS[effort] ?? effort;
}

/**
 * THE COMPOSED ULTRACODE READING: the statusline row plus the chrome's own
 * opening rule, because neither one alone can say the word.
 *
 * MEASURED 2026-08-24 on 2.1.241 (probe B fact F22, at
 * /home/operator/dmux-round-logs/effort/probe-b-surfaces.md). Ultracode
 * is not a distinct effort VALUE: the binary defines it as `xhigh + dynamic
 * workflow orchestration (this session only)`, and a session confirmed onto
 * the ultracode rung printed `Sonnet 5 x-hi` on its statusline. So a lane
 * running ultracode relays `xhigh` and the row can never say more than that.
 *
 * The second reading is one the TUI can carry: it badges its opening rule
 * `──────── ultracode ─`. {@link ruleMark} reads that free-form label only
 * after the full composer proof, and {@link ruleMarkPolicy} then combines it
 * with app-owned identity before this composition accepts it.
 *
 * THE MARK MAY ONLY UPGRADE AN XHIGH ROW. It never invents an effort on a
 * row showing none, and it never overrides a different level: a rule badge
 * is a mode label the TUI happens to write, and a lane whose row says `med`
 * is at medium whatever else is painted above it. So the composition is one
 * narrow rule and its inputs are both relays.
 */
export function composedEffort(
  effort: string | null,
  mark: string | null,
  picked: string | null = null,
  /* Did the scan behind `mark` actually READ the chrome's opening rule? See
   * {@link ruleWasRead}, and the paragraph below for what it decides. */
  ruleRead = false,
): string | null {
  if (effort !== 'xhigh') return effort;
  const badge = (mark ?? '').trim().toLowerCase() === 'ultracode';
  

  if (badge) return 'ultracode';
  

  if (ruleRead) return effort;
  return (picked ?? '').trim().toLowerCase() === 'ultracode' ? 'ultracode' : effort;
}

/**
 * DID THIS SCAN READ THE CHROME'S OPENING RULE, which is what makes a null
 * {@link ChromeScan.mark} evidence rather than silence.
 *
 * `scanChrome` lifts `ruleLabel` off `trimmed[above]` on exactly two of its
 * returns, the whole read and the partial tail, and both name themselves in
 * `reason`. Every refusal omits that label because it never found a rule to
 * read at all, so a caller that treated those alike
 * would read a scanner's blindness as the CLI's own statement.
 */
export function ruleWasRead(scan: { reason: ChromeScan['reason'] } | null | undefined): boolean {
  if (!scan) return false;
  return scan.reason === null || scan.reason === 'partial-tail';
}



const FABLE_AGED = /ƒ[^%\d]*\d{1,3}\s*%\s*~/u;

/**
 * Did the estate mark this row's Fable sample as older than one collector cycle?
 *
 * False on a row with no Fable figure at all, which is the honest answer: an
 * absent sample is not an aged one, and `fableWindow` above has already drawn
 * that distinction as a null figure or a cut.
 */
export function fableAged(statusline: string | null): boolean {
  return statusline !== null && FABLE_AGED.test(statusline);
}



export function fableTombstoned(statusline: string | null): boolean {
  return statusline !== null && FABLE_TOMB.test(statusline);
}




/** What the dock's Codex worker line draws, all of it off one row. */
export interface CodexWorkerRead {
  /** The head's first clause, which is the worker's own name on a DETACHED
   *  round and the ACCOUNT on an in-session one. Kept because it is what the
   *  line drew before the fields below existed, and because it is the honest
   *  answer for a head this reader could not take apart. */
  name: string | null;
  /** Whatever the head said after the name, relayed verbatim. Still the
   *  fallback the line draws when the head does not match the estate's own
   *  grammar; the three fields below are that grammar read out. */
  detail: string | null;
  /** The Codex account the worker is running on (`codex-epsilon`), with no
   *  email on it. */
  account: string | null;
  

  email: string | null;
  /** The model and its effort, out of the head's trailing bracket
   *  (`SOL x-hi`). */
  model: string | null;
  /** The worker's own label, when the row carries one. Null on an in-session
   *  Codex sub-agent, whose head names the account and no worker. */
  worker: string | null;
  /** Context REMAINING for the worker, per the estate's battery law. */
  ctx: number | null;
  /** The `Σ ... tok` clause, verbatim. A token figure is not a percentage and
   *  this app does not re-typeset it. */
  tokens: string | null;
  /** The worker's own seven day window, with its reset tail. */
  sevenDay: StatuslineWindow;
  /** The row, verbatim, for the line's tooltip. The honesty anchor the read
   *  block already uses: a parse defect shows as the fields disagreeing with
   *  the text behind them. */
  row: string;
}

/** The head this row opens with, and the label the element may not repeat. */
const WORKER_HEAD = /^\u{1F9E9}\s*(?:sub-agent\s*:)?\s*/u;

/** The model and its effort, in the bracket the estate's script puts at the end
 *  of the head: `sa_head="${sa_head} $(printf '(%s)' "$sa_tag")"` where the tag
 *  is the session's own model plus effort, falling back to the profile name. */
const WORKER_MODEL = /\(([^()]+)\)\s*$/u;



function workerHead(body: string): {
  account: string | null; email: string | null; model: string | null; worker: string | null;
} {
  const none = { account: null, email: null, model: null, worker: null };
  const model = WORKER_MODEL.exec(body)?.[1]?.trim() || null;
  const withoutModel = model === null ? body : body.replace(WORKER_MODEL, '').trim();
  const clauses = withoutModel.split('·').map((c) => c.trim()).filter((c) => c !== '');
  const at = clauses.findIndex((c) => c.includes('@'));
  if (at < 1) return { ...none, model };
  return {
    account: clauses[at - 1] || null,
    email: clauses[at] || null,
    model,
    worker: at >= 2 ? clauses.slice(0, at - 1).join(' · ') || null : null,
  };
}
/** The token clause, the estate's own spelling. */
const WORKER_TOKENS = /^Σ\s/u;



export function codexWorkerRow(row: string | null | undefined): CodexWorkerRead | null {
  if (!row) return null;
  const text = row.trim();
  if (!WORKER_HEAD.test(text)) return null;
  const out: CodexWorkerRead = {
    name: null, detail: null, account: null, email: null, model: null, worker: null,
    ctx: null, tokens: null, sevenDay: NO_WINDOW, row: text,
  };
  const segments = statuslineSegments(text);
  for (const segment of segments) {
    if (WORKER_HEAD.test(segment)) {
      const body = segment.replace(WORKER_HEAD, '').trim();
      if (!body) continue;
      /* The name is the head's first clause and the rest is relayed as it
       * stands. `·` is the estate's own separator on this row and on the seat
       * segment of every statusline it writes. */
      const dot = body.indexOf('·');
      out.name = (dot < 0 ? body : body.slice(0, dot)).trim() || null;
      const rest = dot < 0 ? '' : body.slice(dot + 1).trim();
      out.detail = rest || null;
      const head = workerHead(body);
      out.account = head.account;
      out.email = head.email;
      out.model = head.model;
      out.worker = head.worker;
    } else if (segment.startsWith('\u{1F9E0}') && segment.includes('CTX')) {
      out.ctx = percentIn(segment);
    } else if (WORKER_TOKENS.test(segment)) {
      out.tokens = segment;
    } else if (SEVEN_HEAD.test(segment)) {
      /* The same window reader every 7D segment on this strip goes through, so
       * a worker's week and a lane's week can never be read by two different
       * grammars. Its `torn` and `impossible` verdicts are about a STATUSLINE's
       * completeness and are not spent here: this row carries one window by
       * design, and the fields it did not fill are drawn as the absences they
       * are. */
      out.sevenDay = windowIn(segment, SEVEN_DAY_MINUTES).win;
    }
  }
  return out;
}



export interface WorkTally {
  count: number;
  

  kind: 'shell' | 'monitor' | 'job';
}

/** The lane's working state, counted off the two rows that carry it. */
export interface WorkRead {
  /** What the shells row counted, with its own noun, or null when that row
   *  carried no count this reader could take. */
  tally: WorkTally | null;
  

  shells: number | null;
  /** That row verbatim when its count parsed, else null and logged as dropped. */
  shellsRow: string | null;
  

  agents: number | null;
  /** How many monitors the MODE row says are running.
   *
   *  It rides on the mode line and nowhere else. `ChromeScan.tasks.length` is
   *  NOT this number: the live capture shows `6 monitors` with a single monitor
   *  row listed under it, so counting the rows would under-report the estate by
   *  five and look authoritative doing it. */
  monitors: number | null;
  /** Known mode clauses after parsed counts have been lifted out. */
  mode: string | null;
  /** Footer segments outside this build's grammar, never drawing instructions. */
  dropped: string[];
}



const SHELL_COUNT = /^\u{1F41A}\s*(\d+)\s+(shells?|jobs?|monitors?)\b/u;
const MONITOR_CLAUSE = /^\s*(\d+)\s+monitors?\s*$/;
const WORK_SPLIT_CLAUSE = /^\s*(\d+)\s+shells?\s*,\s*(\d+)\s+monitors?\s*$/;


const SHELL_CLAUSE = /^\s*(\d+)\s+shells?\s*$/;


const AGENT_CLAUSE = /^\s*(\d+)\s+(?:sub-?)?agents?\s*$/;
const KNOWN_PERMISSION_CLAUSE =
  /(?:bypass permissions on|auto-accept edits|accept edits on|auto mode on|ask mode on|asks before every write|plan mode on|manual mode on)/i;
const KNOWN_CODEX_MODE = /^(?:Ready|Working)$/;
const KNOWN_MODE_HINT = /^(?:[\u2190\u2196]\s*for agents|\/tasks\s+to see subagents|(?:shift\+tab|⇧⇥)\s+to cycle(?: the mode)?)$/iu;
const KNOWN_LOGIN_CLAUSE = /^(?:Not logged in|Run \/login)$/i;

/** The shells row and mode row, filtered into parsed facts and dropped text. */
export function workRead(shells: string | null, mode: string | null): WorkRead {
  const shellsMatch = shells ? SHELL_COUNT.exec(shells) : null;
  /* THE NOUN COMES OFF THE SAME MATCH AS THE NUMBER. `SHELL_COUNT` will not
   * match without the word `shell` next to the digits, so a row that produced a
   * count here is a row that said what it was counting, and `kind` relays that
   * word rather than replacing it with a category of this app's own. */
  const tally: WorkTally | null = shellsMatch
    ? {
      count: Number(shellsMatch[1]),
      kind: shellsMatch[2].startsWith('job')
        ? 'job'
        : shellsMatch[2].startsWith('monitor') ? 'monitor' : 'shell',
    }
    : null;
  const processes = tally ? tally.count : null;

  let splitShells: number | null = null;
  let splitMonitors: number | null = null;
  let monitorOnly: number | null = null;
  let shellOnly: number | null = null;
  let agentOnly: number | null = null;
  let modeOut: string | null = null;
  const dropped: string[] = [];
  if (shells !== null && tally === null) dropped.push(shells);
  if (mode) {
    const parts = mode.split('·');
    const keep: string[] = [];
    for (const part of parts) {
      const split = WORK_SPLIT_CLAUSE.exec(part);
      const monitor = MONITOR_CLAUSE.exec(part);
      const shell = SHELL_CLAUSE.exec(part);
      const agent = AGENT_CLAUSE.exec(part);
      if (split && splitShells === null && monitorOnly === null && shellOnly === null) {
        splitShells = Number(split[1]);
        splitMonitors = Number(split[2]);
      } else if (monitor && monitorOnly === null && splitShells === null) {
        monitorOnly = Number(monitor[1]);
      } else if (shell && shellOnly === null && splitShells === null) {
        shellOnly = Number(shell[1]);
      } else if (agent && agentOnly === null) {
        agentOnly = Number(agent[1]);
      }
      else {
        const trimmed = part.trim();
        if (KNOWN_PERMISSION_CLAUSE.test(trimmed) || KNOWN_CODEX_MODE.test(trimmed)
          || KNOWN_MODE_HINT.test(trimmed) || KNOWN_LOGIN_CLAUSE.test(trimmed)) {
          keep.push(trimmed);
        } else if (trimmed !== '') {
          dropped.push(trimmed);
        }
      }
    }
    modeOut = keep.filter((p) => p.length > 0).join(' · ') || null;
  }

  const splitIsConsistent = splitShells !== null && splitMonitors !== null
    && (processes === null || splitShells + splitMonitors === processes);
  /* A standalone shells clause claims every process the aggregate row counted
   * except the monitors a standalone monitor clause claimed beside it, so it is
   * held to the same discipline as the comma split: when the aggregate row
   * speaks, the numbers must agree, and a clause that disagrees is lifted out
   * of the mode text but supplies no count - the aggregate's own tally draws
   * instead, and one screen never shows two disagreeing numbers for one thing. */
  const shellOnlyIsConsistent = shellOnly !== null
    && (processes === null || shellOnly + (monitorOnly ?? 0) === processes);

  return {
    tally,
    shells: splitIsConsistent ? splitShells : shellOnlyIsConsistent ? shellOnly : null,
    shellsRow: tally === null ? null : shells,
    /* The agents clause joins no consistency check: the shells row's tally
     * counts shells and monitors, never sub-agents, so there is no second
     * figure on these two rows for it to agree with. */
    agents: agentOnly,
    monitors: splitIsConsistent ? splitMonitors : splitShells === null ? monitorOnly : null,
    mode: modeOut,
    dropped,
  };
}




/** How many agents a workflow has finished, off its own `n/m agents done`. */
export interface AgentTally { done: number; total: number }

/** One workflow or task row, read into the fields it printed. */
export interface TaskRead {
  /** The TUI's own bullet, relayed. Null when the row opens with something
   *  else, in which case the whole row is the name. */
  bullet: string | null;
  /** The workflow's name: the first column. */
  name: string;
  /** The title line: the columns between the name and the status, joined with
   *  one space. Null when the row carries none. Every measured row has exactly
   *  one such column, so nothing is joined in practice; the whole row rides on
   *  {@link row} either way. */
  title: string | null;
  /** `3/4 agents done` as two numbers, or null when the row printed no such
   *  clause. Null is a row that does not say, never `0/0`. */
  agents: AgentTally | null;
  /** `2 failed`, when the row carries it. The TUI prints it only above zero, so
   *  null means the row said nothing and not "none failed". */
  failed: number | null;
  /** The elapsed field in the TUI's own spelling (`17m 19s`, `2h 3m 4s`, `45s`),
   *  verbatim. Null when no clause on the row is a duration. */
  elapsed: string | null;
  /** The token clause WHOLE, arrow included (`↓ 435.1k tokens`). Relayed rather
   *  than reduced to a number: the arrow is the TUI's own direction mark and the
   *  `435.1k` is its own rounding, and re-deriving either would be this app
   *  restating a figure it did not measure. */
  tokens: string | null;
  /** `2 queued`, the count the TUI prints for pending messages. Null when the
   *  row carries no such clause. */
  queued: number | null;
  /** Every status clause no field above claimed, verbatim and in screen order.
   *  Empty when the row was fully named. */
  rest: string[];
  /** The whole row, verbatim. The honesty anchor: a parse defect shows up as
   *  this disagreeing with the fields beside it. */
  row: string;
}

/** The TUI's clause separator on a status column: U+00B7 with a space each
 *  side, which is how `statusSegments` are joined. */
const TASK_CLAUSE = ' · ';

const AGENTS_CLAUSE = /^(\d+)\/(\d+) agents done$/;
const FAILED_CLAUSE = /^(\d+) failed$/;
const QUEUED_CLAUSE = /^(\d+) queued$/;
/** An arrow-led token count. Both arrows: the TUI writes `↓` when the last
 *  activity was inbound and `↑` when it was not, and the direction is the
 *  lane's word, so it is relayed rather than normalised away. */
const TOKENS_CLAUSE = /^[↓↑] .+ tokens$/u;

/** One unit of the TUI's duration spelling, largest first. A part is `13m` or
 *  `4s`, with an optional single tenth. The tenth is accepted on any unit and
 *  the formatter can only print one on the seconds - see {@link isDuration},
 *  which is where that looseness is argued rather than hidden. */
const DURATION_UNITS = ['d', 'h', 'm', 's'] as const;
const DURATION_PART = /^(\d+(?:\.\d)?)([dhms])$/;



function isDuration(clause: string): boolean {
  const parts = clause.split(' ');
  if (!parts.length || parts.some((p) => p === '')) return false;
  let at = -1;
  for (const part of parts) {
    const m = DURATION_PART.exec(part);
    if (!m) return false;
    const rank = DURATION_UNITS.indexOf(m[2] as typeof DURATION_UNITS[number]);
    if (rank <= at) return false;
    at = rank;
  }
  return true;
}

/**
 * The literal words the TUI's elapsed field carries INSTEAD of a duration, for a
 * task that is not running: queued behind something, finished and quiet, or
 * holding a plan for approval.
 *
 * ENUMERATED, and this file is on record that enumerating authors is the wrong
 * altitude for a SHAPE test (see TAIL_SHAPE). This is not a shape test. It
 * decides one thing only - whether a trailing column is the status column at all
 * - and a word it has never seen still relays: as part of the title when nothing
 * else claimed the column, in {@link TaskRead.rest} when something did. Nothing
 * is dropped on either path, so the list going stale costs a label and never a
 * fact.
 */
const STATE_WORDS = /^(?:waiting|idle|awaiting approval)$/;



export function taskState(task: TaskRead): string | null {
  return task.rest.find((clause) => STATE_WORDS.test(clause)) ?? null;
}

/** Checklist order is liveness, not the TUI's incidental row order: work in
 * progress, work waiting to start or resume, then completed work. */
export function taskLivenessRank(task: TaskRead): 0 | 1 | 2 {
  const state = (taskState(task) ?? '').toLowerCase();
  if ((task.agents !== null && task.agents.total > 0 && task.agents.done >= task.agents.total)
    || /^(?:done|complete|completed|idle)$/u.test(state)) return 2;
  if (task.queued !== null && task.queued > 0) return 1;
  if (/^(?:pending|waiting|awaiting approval|queued)$/u.test(state)) return 1;
  if (task.agents !== null && task.agents.done === 0 && task.elapsed === null) return 1;
  return 0;
}



export function isAgentRow(task: TaskRead): boolean {
  return task.title === null && task.agents === null && task.failed === null
    && task.elapsed === null && task.tokens === null && task.queued === null
    && task.rest.length === 0;
}



export function isSessionRow(task: TaskRead): boolean {
  return task.name === 'main' && !isWorkflowRow(task);
}



export function isWorkflowRow(task: TaskRead): boolean {
  return task.agents !== null || task.queued !== null || task.failed !== null;
}

/** Does this column read as the TUI's status column? True exactly when one of
 *  its clauses is a shape the TUI is known to print there. A column nothing
 *  claims is a TITLE, not a status nobody could parse: a workflow whose title
 *  happened to be the last column would otherwise lose its title AND gain a
 *  status of nothing. */
function isStatusColumn(column: string): boolean {
  return column.split(TASK_CLAUSE).some((clause) => (
    AGENTS_CLAUSE.test(clause) || FAILED_CLAUSE.test(clause)
    || QUEUED_CLAUSE.test(clause) || TOKENS_CLAUSE.test(clause)
    || STATE_WORDS.test(clause) || isDuration(clause)
  ));
}

/**
 * A monitor, task or workflow row, read into fields.
 *
 * A row this cannot split carries whole as the name, which is the same failure
 * mode the split has always had: the chip still says what the TUI wrote.
 */
export function taskRead(row: string): TaskRead {
  const head = Array.from(row)[0] ?? '';
  const isBullet = TASK_CHARS.includes(head);
  const body = (isBullet ? row.slice(head.length) : row).trim();
  const columns = body.split(/\s{2,}/).map((c) => c.trim()).filter((c) => c.length > 0);
  const out: TaskRead = {
    bullet: isBullet ? head : null,
    name: columns[0] || body,
    title: null,
    agents: null,
    failed: null,
    elapsed: null,
    tokens: null,
    queued: null,
    rest: [],
    row,
  };
  if (columns.length < 2) return out;

  const last = columns[columns.length - 1];
  const hasStatus = isStatusColumn(last);
  const titleTo = hasStatus ? columns.length - 1 : columns.length;
  const title = columns.slice(1, titleTo).join(' ');
  out.title = title || null;
  if (!hasStatus) return out;

  for (const clause of last.split(TASK_CLAUSE).map((c) => c.trim())) {
    if (!clause) continue;
    const agents = AGENTS_CLAUSE.exec(clause);
    if (agents && out.agents === null) {
      out.agents = { done: Number(agents[1]), total: Number(agents[2]) };
      continue;
    }
    const failed = FAILED_CLAUSE.exec(clause);
    if (failed && out.failed === null) { out.failed = Number(failed[1]); continue; }
    const queued = QUEUED_CLAUSE.exec(clause);
    if (queued && out.queued === null) { out.queued = Number(queued[1]); continue; }
    if (TOKENS_CLAUSE.test(clause) && out.tokens === null) { out.tokens = clause; continue; }
    if (isDuration(clause) && out.elapsed === null) { out.elapsed = clause; continue; }
    

    out.rest.push(clause);
  }
  return out;
}
