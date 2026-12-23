


import {
  bandOf,
  CHROME_SCAN_ROWS,
  CODEX_STATUS,
  COMPOSER_DRAFT_ROWS,
  COMPOSER_SCAN_ROWS,
  isCodexStatusRow,
  NO_TAIL,
  scanChrome,
  type ChromeGrid,
  type ChromeScan,
  type ScanGeometry,
} from './chrome';
import type { Runtime } from '../types/estate';

/** The Codex prompt glyph. `›` is what the lane renders (U+203A, verified in
 *  bytes); `❯` is kept for the same terminal-font reason `scanChrome` keeps
 *  both spellings - a scanner that knows only one goes quietly blind on the
 *  other font. */
const PROMPT_CHARS = ['›', '❯'];

/** A draft may occupy the shared composer allowance plus its separator row. */
const MAX_PROMPT_DISTANCE = COMPOSER_DRAFT_ROWS + 1;

export interface CodexPager {
  /** The pager exactly as tmux painted it at the right edge. */
  text: string;
  /** The proven copy-mode history offset. */
  offset: number;
  /** The proven copy-mode history extent. */
  total: number;
}

export type CodexPresentation =
  | {
    state: 'prompt';
    prompt: string;
    status: 'present';
    toolFrames: string[];
    elisions: string[];
    pager: CodexPager | null;
  }
  | {
    state: 'approval';
    question: string;
    command: string;
    status: 'absent';
    pager: null;
  }
  | {
    state: 'copy-history';
    status: 'absent';
    pager: CodexPager;
  }
  | {
    state: 'transcript';
    marker: string;
    /** WHICH PROOF REACHED THIS PRESENTATION, so the pane can say the true one.
     *  `terminal-exit` is the PTY exit event TerminalPane witnessed: the attach
     *  itself ended. `attach-receipt` is the lane host's answer that no Codex
     *  process is running in the pane, which is the only proof available for a
     *  run that ended before this app opened - and on such a pane the attach is
     *  alive, so a cover reading TERMINAL EXITED would be a false claim in the
     *  one place the operator is looking. See {@link codexEndedWord}. */
    proof: 'terminal-exit' | 'attach-receipt';
    body: string[];
    elided: boolean;
    /** The exact bottom suffix the calm cover may occupy. */
    coverRows: number;
    status: 'absent';
    pager: null;
  };

type CodexScan = ChromeScan & {
  pagerAtBottom?: string;
  codexPresentation?: CodexPresentation;
};

export type CodexScanGeometry = ScanGeometry & {
  screen?: 'alternate' | 'normal';
  /** True only after TerminalPane receives this PTY's exit event. */
  terminalExited?: boolean;
  /** True only while the lane host's attach-time receipt says no Codex process
   *  is running in this pane. The other half of the same fact `terminalExited`
   *  carries: this run is over. See `lib/runtimeExit` for the receipt and for
   *  why an absent answer never sets this. */
  runtimeExited?: boolean;
};

/* tmux copy mode paints this fragment over the top row of the Codex grid.
 * The live AUDITOR stream showed it flush with the right edge, while tmux
 * reported copy mode at scroll position 0. Zero means the history view has
 * returned to the live bottom, so its next honest state is the active prompt.
 * The whole fragment is retained as text. Offset and total are parsed only
 * after the full-width right-edge proof, and no transcript row is rewritten. */
const COPY_PAGER = /(?:^|\s{2,})((?:(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\d{1,2}|\d{2}:\d{2}:\d{2})\s+)?\[(\d+)\/(\d+)\])$/;

function copyModePager(lines: readonly string[], geometry?: ScanGeometry): CodexPager | null {
  const cols = Math.floor(geometry?.cols ?? 0);
  if (cols <= 0 || lines.length === 0 || lines[0].length !== cols) return null;
  const matched = COPY_PAGER.exec(lines[0]);
  if (!matched) return null;
  return {
    text: matched[1],
    offset: Number.parseInt(matched[2], 10),
    total: Number.parseInt(matched[3], 10),
  };
}

/**
 * What a finished run is CALLED, in the words each proof has earned.
 *
 * One place rather than two, because the scanner writes the phrase into its
 * notes and the pane paints it onto the transcript cover, and those two saying
 * different things about one pane is exactly the defect class this repo keeps
 * being bitten by. A witnessed PTY exit means the ATTACH ended, which is a true
 * and bigger fact than the run ending. An attach-time receipt proves only that
 * the runtime is not in the pane; the attach is alive and still typing distance
 * from the lane.
 */
export function codexEndedWord(proof: 'terminal-exit' | 'attach-receipt'): string {
  return proof === 'terminal-exit' ? 'TERMINAL EXITED' : 'RUN ENDED';
}

/** The exact copy-mode fragment a proven Codex scan found at history bottom. */
export function codexPagerAtBottom(scan: ChromeScan): string | null {
  const pager = (scan as CodexScan).pagerAtBottom;
  return typeof pager === 'string' ? pager : null;
}

/** The Codex-only proof carried beside the shared scanner contract. */
export function codexPresentation(scan: ChromeScan | null): CodexPresentation | null {
  if (!scan) return null;
  return (scan as CodexScan).codexPresentation ?? null;
}

/**
 * True only for a presentation the LIVE Codex TUI draws.
 *
 * The two states below are grammars a running Codex prints and nothing else
 * does: its own prompt row under its own status row, and its approval question
 * with all five anchors in order. `transcript` is a finished run by
 * construction, and `copy-history` is tmux's own overlay - the rows under it are
 * unclassified, so it proves nothing about the process and is not counted here.
 *
 * WHAT READS IT is the attach-time exit receipt's retirement (`lib/runtimeExit`,
 * `noteRuntimeLive`): a receipt is a fact about a moment that has passed, and
 * the pane's own screen outranks it the moment the screen proves the runtime
 * live. Nothing here changes what the scanner returns.
 */
export function codexRunning(scan: ChromeScan | null): boolean {
  const presentation = codexPresentation(scan);
  return presentation?.state === 'prompt' || presentation?.state === 'approval';
}

/** True only for a scanner-proven state whose bottom rows need the operator. */
export function codexActionable(scan: ChromeScan | null): boolean {
  const presentation = codexPresentation(scan);
  return presentation?.state === 'approval' || presentation?.state === 'copy-history';
}

function isPrompt(trimmed: string): boolean {
  /* A numbered selection caret is a dialog choice, not the composer. Unknown
   * dialogs stay visible even when a stale status row remains below them. */
  if (/^[›❯]\s*\d+\.\s+\S/u.test(trimmed)) return false;
  return PROMPT_CHARS.some((c) => trimmed.startsWith(c));
}

/** The Codex footer starts at its one separator row when that row is present.
 * Blank rows above it belong to the draft, including an active soft-newline
 * row whose caret has no ink. */
function footerStart(trimmed: string[], status: number, prompt = -1): number {
  return status - 1 > prompt && trimmed[status - 1] === '' ? status - 1 : status;
}

/**
 * Scan the visible grid for the Codex TUI's bottom chrome.
 *
 * Same contract as `scanChrome`: `lines` is the viewport top to bottom, the
 * return says how many rows off the BOTTOM are proven chrome, and `rows: 0`
 * with a reason means the crop must not run. The statusline is relayed even on
 * refusal, mirroring `scanChrome`: a status row on screen is a read worth
 * giving the dock whether or not the crop is provable, and "auditor is not
 * giving a read" is the half of this the operator actually asked for.
 */
export function scanCodexChrome(lines: ChromeGrid, geometry?: CodexScanGeometry): ChromeScan {
  // Text only: the measured Codex status row fits on one line, so this
  // scanner has no wrap join for the flags to feed. `scanChrome`'s does.
  const text = lines.map((l) => (typeof l === 'string' ? l : l.text).trimEnd());
  const pager = copyModePager(text, geometry);

  /* A nonzero offset is operator-controlled history. Its pager is proven and
   * relayed exactly, but no row below it is active chrome and no key is sent.
   * The whole viewport therefore stays visible. */
  if (pager && pager.offset > 0) {
    return {
      rows: 0,
      statusline: null,
      ...NO_TAIL,
      reason: 'no-rule',
      notes: [pager.text],
      codexPresentation: {
        state: 'copy-history',
        status: 'absent',
        pager,
      },
    } as CodexScan;
  }

  /* Approval mode has no status row. All five anchors must be present in
   * order before the question and command are relayed. Nothing is hidden. */
  const approvalQuestion = text.findIndex(
    (row) => row.trim() === 'Would you like to run the following command?',
  );
  if (approvalQuestion >= 0) {
    const approvalTail = text.slice(approvalQuestion).map((row) => row.trim());
    const commandAt = approvalTail.findIndex((row) => row.startsWith('$ '));
    const yesAt = approvalTail.findIndex(
      (row) => /^›?\s*1\. Yes, proceed \(y\)$/.test(row),
    );
    const persistAt = approvalTail.findIndex(
      (row) => /^2\. Yes, and (?:don't|don’t) ask again\b/.test(row),
    );
    const noAt = approvalTail.findIndex((row) => /^3\. No, and tell Codex\b/.test(row));
    const confirmAt = approvalTail.indexOf('Press enter to confirm or esc to cancel');
    const ordered = commandAt > 0
      && yesAt > commandAt
      && persistAt > yesAt
      && noAt > persistAt
      && confirmAt > noAt;
    if (ordered) {
      const question = text[approvalQuestion].trim();
      const command = approvalTail[commandAt];
      return {
        rows: 0,
        statusline: null,
        ...NO_TAIL,
        reason: 'no-rule',
        notes: [question, command],
        codexPresentation: {
          state: 'approval',
          question,
          command,
          status: 'absent',
          pager: null,
        },
      } as CodexScan;
    }
  }

  

  const proof = geometry?.terminalExited === true
    ? 'terminal-exit' as const
    : geometry?.runtimeExited === true ? 'attach-receipt' as const : null;
  if (geometry?.screen === 'normal' && proof !== null) {
    const endedWord = codexEndedWord(proof);
    const marker = text.lastIndexOf('AUDIT-FINDINGS-END');
    if (marker >= 0) {
      const body = text.slice(marker + 1).filter((row) => row.trim() !== '');
      if (body.length > 0) {
        return {
          rows: 0,
          statusline: null,
          ...NO_TAIL,
          reason: 'no-rule',
          notes: [`${endedWord} · TRANSCRIPT COMPLETE`, 'AUDIT-FINDINGS-END'],
          codexPresentation: {
            state: 'transcript',
            marker: 'AUDIT-FINDINGS-END',
            proof,
            body,
            elided: marker > 0,
            coverRows: text.length - marker,
            status: 'absent',
            pager: null,
          },
        } as CodexScan;
      }
    }

    const tokensLabel = text.lastIndexOf('tokens used');
    const tokensValue = tokensLabel >= 0 ? text[tokensLabel + 1]?.trim() : '';
    let lastContent = text.length - 1;
    while (lastContent >= 0 && text[lastContent].trim() === '') lastContent -= 1;
    if (
      tokensLabel > 0
      && tokensLabel + 1 === lastContent
      && /^\d[\d,]*$/.test(tokensValue)
    ) {
      const bodyFrom = Math.max(0, tokensLabel - 3);
      const body = text.slice(bodyFrom, tokensLabel)
        .filter((row) => row.trim() !== '');
      if (body.length > 0) {
        return {
          rows: 0,
          statusline: null,
          ...NO_TAIL,
          reason: 'no-rule',
          notes: [`${endedWord} · TRANSCRIPT COMPLETE`, 'tokens used', tokensValue],
          codexPresentation: {
            state: 'transcript',
            marker: `tokens used ${tokensValue}`,
            proof,
            body,
            elided: tokensLabel > body.length,
            coverRows: text.length - bodyFrom,
            status: 'absent',
            pager: null,
          },
        } as CodexScan;
      }
    }
  }

  /* THE WINDOW ENDS AT THE LAST NON-BLANK ROW, not at the bottom of the grid,
   * and that is R13-P1-3 measured on real pixels: Codex A's live 165 x 30 TUI
   * carried an INTACT `gpt-5.6-sol max fast · Ready · Context 100% left ·
   * weekly 83% left` with SEVENTEEN blank rows under it. A fixed bottom window
   * of fourteen rows therefore landed entirely inside the blanks,
   * the anchor was never seen, and the dock drew `NO STATUSLINE ON SCREEN`. The
   * same lane at 165 x 19 read every digit; restoring 165 x 30 lost them again.
   * Pane height was deciding whether an on-screen row could be read.
   *
   * SLIDING PAST BLANKS ADMITS NOTHING. A blank row is provably empty - there
   * is no text in it for any check below to misread - so skipping it costs the
   * scan no evidence. The window now uses `COMPOSER_SCAN_ROWS`, the same bound
   * as Claude, so a visible draft cannot push its own prompt out of reach.
   * The slide is unbounded for the same reason. What it is NOT is a licence to
   * find a status row anywhere: every later rail is unchanged, so a non-blank
   * row below the anchor still stands the crop down.
   *
   * THE CROP STILL COUNTS FROM THE GRID'S BOTTOM (`window` runs to the last
   * row, blanks included), so those 17 blank rows are inside the returned
   * `rows` and the veil closes the terminal at the last conversation row -
   * which is the other half of what the finding saw ("the pane also retained a
   * large blank lower band"). */
  let lastText = text.length - 1;
  while (lastText >= 0 && text[lastText].trim() === '') lastText -= 1;
  const from = Math.max(0, lastText + 1 - COMPOSER_SCAN_ROWS);
  const window = text.slice(from);
  const trimmed = window.map((l) => l.trim());

  /* The anchor is the status row, bottom-most match. Codex rows carry no glyph
   * head, so the full four-segment shape is the whole defence against prose in
   * the scrollback QUOTING such a row - and taking the bottom-most match means
   * a quotation above the real one can never be the anchor. */
  let status = -1;
  for (let i = trimmed.length - 1; i >= 0; i -= 1) {
    if (isCodexStatusRow(trimmed[i])) { status = i; break; }
  }
  /* `no-rule` for a missing STATUS row, and the vocabulary is shared with
   * `scanChrome` rather than invented here: there, `no-prompt` means the prompt
   * row was not found and `no-rule` means the structure the prompt has to sit
   * inside was not. The Codex bottom draws its `- Worked for 11m 55s -----`
   * rule ABOVE the crop and deliberately outside it (see the measurement block
   * above), so nothing inside this crop is a rule and the STATUS row is the
   * structure the prompt sits against. This scanner takes the same word for the
   * same fact rather than minting a third one.
   * These two returns were the other way round, which had a grid with no prompt
   * reporting a missing structure and a grid with no structure reporting a
   * missing prompt - both readable, both wrong. */
  if (status < 0) return { rows: 0, statusline: null, ...NO_TAIL, reason: 'no-rule' };
  const statusline = trimmed[status];

  /* The status row must be the TUI's bottom edge: nothing below it but blanks.
   * A non-blank row below is a shape this scanner has not measured - or a
   * quoted status row with conversation under it - and unknown means visible. */
  for (let i = status + 1; i < trimmed.length; i += 1) {
    if (trimmed[i] !== '') {
      /* The taller window is licensed only by a composer prompt above the
       * status row. An unknown row below cannot use it to turn an old quoted
       * status into a read. Inside the original window the prior refusal and
       * relay remain unchanged. */
      const legacyFrom = Math.max(0, lastText + 1 - CHROME_SCAN_ROWS);
      return from + status >= legacyFrom
        ? { rows: 0, statusline, ...NO_TAIL, reason: 'unknown-row' }
        : { rows: 0, statusline: null, ...NO_TAIL, reason: 'no-rule' };
    }
  }

  /* Find the bottom-most prompt inside the shared draft allowance. Approval
   * mode was already handled by its complete grammar above, and numbered
   * selection carets are refused by `isPrompt`. The remaining bounded rows
   * between this prompt and the status are classified as draft, not tail. */
  let prompt = -1;
  for (let i = status - 1; i >= 0 && status - i <= MAX_PROMPT_DISTANCE; i -= 1) {
    if (isPrompt(trimmed[i])) { prompt = i; break; }
  }
  if (prompt < 0) {
    const retainedTailRows = window.length - footerStart(trimmed, status);
    return {
      rows: 0,
      statusline,
      ...NO_TAIL,
      retainedTailRows,
      retainedTailBandRows: bandOf(lines, retainedTailRows),
      reason: 'no-prompt',
    };
  }
  const tailStart = footerStart(trimmed, status, prompt);

  /* Proven: prompt, bounded draft, separator and status row at the bottom. The
   * crop starts at the one separator row. Every earlier row stays visible even
   * when it is blank, because a trailing soft newline is an operator draft row
   * with no ink. The state word (`Ready`) rides out on `mode`,
   * which is the field the dock's lower line draws for Claude too. Shells and
   * tasks stay empty because Codex prints none of them. Notes stay empty except
   * for an exact copy pager. */
  const m = CODEX_STATUS.exec(statusline);
  const promptText = trimmed[prompt];
  const promptRow = lines[from + prompt];
  const promptFurniture = typeof promptRow !== 'string'
    && promptRow?.afterPromptDim === true;
  const toolFrames: string[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const row = text[i].trim();
    if (!/^[•◦] (?:Ran\b|Running\b|Working \()/.test(row)) continue;
    toolFrames.push(row);
    const child = text[i + 1]?.trim();
    if (child?.startsWith('└ ')) toolFrames.push(child);
  }
  const elisions = text.map((row) => row.trim()).filter(
    (row) => /^… \+\d+ lines \(ctrl \+ t to view transcript\)$/.test(row),
  );
  return {
    rows: window.length - prompt,
    /* AND THIS IS WHERE THE TWO NUMBERS COME APART FURTHEST. `rows` runs from
     * the prompt to the grid's bottom, so on R13-P1-3's own layout - an intact
     * status row with seventeen blank rows under it - it is 28 of 30 rows.
     * `bandRows` is the furniture itself: prompt, blank, status. Three. That
     * pair is the whole argument of ROW-VEIL-decision.md section 10.4. */
    bandRows: bandOf(lines, window.length - prompt),
    

    tailRows: window.length - tailStart,
    tailBandRows: bandOf(lines, window.length - tailStart),
    statusline,
    shells: null,
    mode: m ? m[2] : null,
    tasks: [],
    notes: pager ? [pager.text] : [],
    /* NULL BECAUSE CODEX WRITES NO MODE LABEL, not because this scanner declines
     * to look. `mark` is lifted off the label at the right-hand end of the rule
     * that OPENS Claude's chrome (`─… ultracode ─`). The only rule near a Codex
     * bottom is `─ Worked for 11m 55s ───`, which is the stream's own progress
     * marker, sits ABOVE the crop and outside it by deliberate design (see the
     * measurement block at the head of this file), and names no mode. Relaying
     * "Worked for 11m 55s" into the dock's mode pill would be this app
     * inventing a state for the lane. */
    mark: null,
    reason: null,
    /* THE PARKED DRAFT, MEASURED WITHIN THIS SCANNER'S BOUND, and named in
     * the same vocabulary the Claude scanner uses (`ComposerState` in
     * lib/chrome) so one gate can read either lane's answer.
     *
     * A grown box (rows between the prompt and the footer) is a parked
     * multi-row draft, blank soft-newline rows included, and it refuses a
     * typed pick before the pick can submit it (PICKDRAFT, 2026-08-22).
     *
     * PROVEN EMPTY ON THE BARE GLYPH OR DIM PLACEHOLDER. A one-row box whose
     * prompt carries ink is either this TUI's own placeholder prose or the
     * operator's one-line draft, and bytes alone cannot tell them apart. The
     * real pane's cell attributes settle that exact question: all dim ink is
     * TUI furniture, while ordinary ink remains ambiguous and is refused.
     * String-only captures remain conservative because they lack that reading.
     *
     * THE THREE NAMES ARE THE PAIR OF BOOLEANS THIS RETURNED, unchanged in
     * meaning: a grown box was ink without free, the bare glyph was free
     * without ink, and any other one-row shape answered false to both, which
     * is what `ambiguous` has always meant on a Claude grid as well. */
    composer: tailStart - prompt > 1
      ? 'draft'
      : tailStart - prompt === 1 && PROMPT_CHARS.includes(promptText)
        ? 'empty'
        : promptFurniture ? 'empty' : 'ambiguous',
    ...(pager ? { pagerAtBottom: pager.text } : {}),
    codexPresentation: {
      state: 'prompt',
      prompt: promptText,
      status: 'present',
      toolFrames,
      elisions,
      pager,
    },
  } as CodexScan;
}

/** A scanner: the viewport, top to bottom, in - rows that may carry the
 *  terminal's own wrap flags, plus the pane's geometry - and a proven crop or
 *  a named refusal out. Both scanners in this app have this shape (the Codex
 *  one reads the column count to prove a full-width pager), which is what lets
 *  the arm site hold one of them in a variable. */
export type ChromeScanner = (lines: ChromeGrid, geometry?: ScanGeometry) => ChromeScan;

/**
 * Which scanner reads a runtime's bottom chrome, or null when this app has
 * measured none for it.
 *
 * NULL IS A REAL ANSWER AND THE DEFAULT. A shell lane draws whatever its
 * program draws, nobody has measured it, and running either TUI's scanner over
 * it would be a guess with a crop on the end of it. So a shell gets no scan at
 * all and the operator sees every row - the same failing-open the scanners
 * themselves do, one level up.
 *
 * The refusals make a mis-wire harmless rather than merely unlikely: a Claude
 * grid handed to `scanCodexChrome` can never match its anchor, and a Codex grid
 * handed to `scanChrome` is refused wholesale (both pinned, in
 * tests/codexChrome.test.ts). The rail that stops a Codex pane being cropped by
 * a Claude-shaped guess is those refusals, and this dispatch does not stand in
 * for it.
 */
export function chromeScanner(runtime: Runtime): ChromeScanner | null {
  switch (runtime) {
    case 'Claude Code': return scanChrome;
    case 'Codex': return scanCodexChrome;
    case 'Shell': return null;
    case 'Antigravity': return null;
  }
}
