import { laneWakeTypedWords } from './laneWake';
import { invoke } from '@tauri-apps/api/core';
import { chromeActionable, chromeCopyMode, isPrompt, isQueuePlaceholder, isRule, scanChrome } from './chrome';
import {
  deliverDraft, deliverSequence, ptyWrites, type DeliveryFailure, type DeliveryOptions,
} from './composer';
import { sayKey } from './laneChat';
import { isFileOnlyMessage } from './chatPaths';
import { isImagePath } from './pastedPill';
import { laneChatHeard, laneHeardRow, laneSessionsSince, readLaneSessions } from './laneChatFollow';
import { heldLaneTranscript } from './laneWork';
import type { QueuedRecheck, QueuedVerdict } from './queuedMessages';

export const UNCONFIRMED_DRAFT = 'The lane has not confirmed receipt. Your message is kept here.';
export interface TurnReceipt {
  session: string; path: string; device: string; inode: string; size: number;
  turns: Array<{ id: string; text: string; start: number }>;
}



export interface PromptRecord {
  display: string;
  at: number;
  pasted: Readonly<Record<string, string>>;
}

export interface DeliveryRead {
  pane: string; at: number; screen: string[]; turnReceipt: TurnReceipt;
  /** The lane's own prompt history, oldest first. Absent when its home could
   *  not be read (the pane holds no one Claude process). */
  history?: readonly PromptRecord[];
  /** What the lane's own CLI says it is doing ({@link LaneStatus}). Absent when the lane host sent none: an older
   *  CLI, a host whose reader does not send it yet, or no one Claude process in the pane. */
  laneStatus?: LaneStatus;
}

/**
 * THE LANE'S OWN WORD ON ITS TURN (task 88; the godwit send of 25 Oct 2026, read idle at 13:40:58Z while
 * its reply's turn ran from 13:40:42Z to 13:42:53Z). Claude Code keeps `<CLAUDE_CONFIG_DIR>/sessions/<pid>.json` for
 * every interactive session, and writes into it `status` with `statusUpdatedAt`: "busy" from the moment a prompt is
 * submitted until the turn ends (its own `isLoading`), "waiting" while a question or permission prompt is up, "idle"
 * or "shell" at rest (2.1.310, read from its code and from this server's 106 records on 25 Oct, each busy flip
 * checked landing at its turn's first transcript row). The lane host's read sends it beside the screen, from the same
 * file it already opens for the live session. It is written by the lane itself and read on the lane's host, so it
 * says the same thing to every Mac.
 */
export interface LaneStatus {
  status: string;
  /** `statusUpdatedAt`, ms since the epoch on the lane host's clock, or null when the record carries none. */
  at: number | null;
}

/** The statuses a lane at rest writes. Anything else, a status this app does not know included, is not rest. */
const LANE_AT_REST = new Set(['idle', 'shell']);

function laneStatusOf(raw: unknown): LaneStatus | undefined {
  const v = raw as { status?: unknown; at?: unknown } | null;
  if (!v || typeof v !== 'object' || typeof v.status !== 'string' || v.status === '') return undefined;
  return { status: v.status, at: typeof v.at === 'number' && Number.isFinite(v.at) ? v.at : null };
}

/**
 * HOW LONG A DELIVERY READ MAY WAIT FOR ITS HOST. A client box answers slowly
 * (about 22 s measured on the Acme box, 23 Sep), and every read here runs in
 * the background, so a late answer is worth waiting for: the composer never
 * waits on it, and a record row is judged by when the lane took the prompt,
 * never by when the answer arrived. The native side clamps this to 10 to 30 s.
 */
export const DELIVERY_READ_PATIENCE_MS = 30_000;

/** A transcript DMUX could not read, when the lane's record could be. Two of
 *  these are the same session, and it proves no turn. */
const NO_TRANSCRIPT: TurnReceipt = {
  session: '', path: '', device: 'missing', inode: 'missing', size: 0, turns: [],
};

function validReceipt(r: unknown): r is TurnReceipt {
  const t = r as TurnReceipt | null;
  return !!t && typeof t === 'object'
    && [t.session, t.path, t.device, t.inode].every((v) => typeof v === 'string' && !!v)
    && Number.isSafeInteger(t.size) && t.size >= 0 && Array.isArray(t.turns)
    && t.turns.every((turn) => !!turn && typeof turn.id === 'string' && !!turn.id
      && typeof turn.text === 'string' && Number.isSafeInteger(turn.start)
      && turn.start >= 0 && turn.start < t.size);
}

/** The record as the wire carried it, or null when it is not a record at all.
 *  A row that does not read is left out; the rest still prove what they say. */
function historyOf(raw: unknown): PromptRecord[] | null {
  if (!Array.isArray(raw)) return null;
  const rows: PromptRecord[] = [];
  for (const row of raw as Array<Partial<PromptRecord> | null>) {
    if (!row || typeof row.display !== 'string' || typeof row.at !== 'number' || !Number.isFinite(row.at)) continue;
    const pasted: Record<string, string> = {};
    if (row.pasted && typeof row.pasted === 'object') {
      for (const [id, text] of Object.entries(row.pasted)) if (typeof text === 'string') pasted[id] = text;
    }
    rows.push({ display: row.display, at: row.at, pasted });
  }
  return rows;
}

/** Recent reads can settle an earlier send without holding up its box for a new read. */
const recentHistory = new Map<string, readonly PromptRecord[]>();
export function recentRecordProof(
  host: string, lane: string, words: string, since: number, used: ReadonlySet<string>,
): string | null {
  for (const row of recentHistory.get(`${host}\u0000${lane}`) ?? []) {
    const key = `${row.at}\u0000${row.display}`;
    if (row.at >= since - RECORD_CLOCK_SLACK_MS && !used.has(key) && submitted(recordWords(row)) === submitted(words)) return key;
  }
  return null;
}

export async function readDeliveryReceipt(host: string, lane: string): Promise<DeliveryRead | null> {
  return (await readLane(host, lane)).read;
}



export async function readLaneSessionReady(
  host: string, lane: string,
): Promise<'ready' | 'asking' | 'not-ready' | 'unanswered'> {
  const { answered, read } = await readLane(host, lane);
  if (!answered) return 'unanswered';
  if (read === null) return 'not-ready';
  if (composer(read) !== null) return 'ready';
  const scan = scanChrome(read.screen);
  return chromeActionable(scan) || scan.usageLimit ? 'asking' : 'not-ready';
}

/** One read of the lane's pane: whether its host answered at all (a pane, or a named absence of the session), and the
 *  read when it carries the lane's transcript or record. */
async function readLane(host: string, lane: string): Promise<{ answered: boolean; read: DeliveryRead | null }> {
  let answered = false;
  try {
    const raw = await invoke<Omit<DeliveryRead, 'laneStatus'> & { kind: string; promptHistory?: unknown; laneStatus?: unknown }>('lane_pane_processes', {
      host, lane, patienceMs: DELIVERY_READ_PATIENCE_MS,
    });
    answered = raw?.kind === 'read' || raw?.kind === 'absent';
    const none = { answered, read: null };
    if (raw?.kind !== 'read' || typeof raw.pane !== 'string' || !raw.pane
      || !Number.isFinite(raw.at) || raw.at <= 0 || !Array.isArray(raw.screen)
      || raw.screen.some((row) => typeof row !== 'string')) return none;
    const receipt = validReceipt(raw.turnReceipt) ? raw.turnReceipt : null;
    const history = historyOf(raw.promptHistory);
    /* A read proves something only through the lane's transcript or its own
     * record; a screen alone is a picture, and a box lane is never written to
     * on a picture. */
    if (!receipt && !history) return none;
    if (history) {
      const key = `${host}\u0000${lane}`;
      recentHistory.delete(key);
      recentHistory.set(key, history);
      if (recentHistory.size > 32) recentHistory.delete(recentHistory.keys().next().value!);
    }
    const laneStatus = laneStatusOf(raw.laneStatus);
    return {
      answered,
      read: {
        pane: raw.pane, at: raw.at, screen: raw.screen, turnReceipt: receipt ?? NO_TRANSCRIPT,
        ...(history ? { history } : {}),
        ...(laneStatus ? { laneStatus } : {}),
      },
    };
  } catch { return { answered, read: null }; }
}

function composer(read: DeliveryRead): 'empty' | 'draft' | null {
  const scan = scanChrome(read.screen);
  return scan.rows && !chromeActionable(scan) && !chromeCopyMode(scan) && !scan.usageLimit
    && (scan.composer === 'empty' || scan.composer === 'draft') ? scan.composer : null;
}
function sameSession(a: DeliveryRead, b: DeliveryRead): boolean {
  return a.pane === b.pane && a.turnReceipt.session === b.turnReceipt.session
    && a.turnReceipt.path === b.turnReceipt.path
    && (a.turnReceipt.inode === 'missing' && a.turnReceipt.device === 'missing'
      || a.turnReceipt.device === b.turnReceipt.device && a.turnReceipt.inode === b.turnReceipt.inode)
    && b.turnReceipt.size >= a.turnReceipt.size;
}
function userText(text: string): string {
  // Claude's bracketed paste envelope is presentation, not the submitted text.
  const pasted = /^\n*<pasted_content id="[A-Za-z0-9_-]+">\n([\s\S]*)\n<\/pasted_content>\n*$/.exec(text);
  return submitted(pasted ? pasted[1] : text);
}


function submitted(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim();
}


function folded(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}


function heldInLaneQueue(before: DeliveryRead, after: DeliveryRead, sent: string): boolean {
  const now = scanChrome(after.screen);
  if (!now.queued || now.composer !== 'empty') return false;
  const head = folded(sent).slice(0, 48);
  /* The words in the lane's OWN INPUT BOX before the send are not a queue: a
   * retry that submits his text already sitting there starts from a screen
   * that shows it in the box, and only the rows outside the box say whether
   * the queue held it before. */
  return head.length > 0 && folded(after.screen.join('\n')).includes(head)
    && !folded(outsideComposer(before.screen).join('\n')).includes(head);
}

/** Where the lane's own input box sits on a captured Claude screen: the
 *  prompt row that opens right under a rule, down to the rule that closes it,
 *  or down to the pane's bottom when the pane cut the box off (`closed`
 *  false: linnet's pane was 25 rows tall on 29 Sep, and a long message ran
 *  past it). The bottom most such box, because the queue and the scrollback
 *  above it carry prompt glyphs of their own. Null when no box can be found. */
function boxRows(screen: readonly string[]): { from: number; to: number; closed: boolean } | null {
  for (let i = screen.length - 1; i > 0; i -= 1) {
    if (!isPrompt(screen[i].trimStart()) || !isRule(screen[i - 1].trim())) continue;
    let end = i + 1;
    while (end < screen.length && !isRule(screen[end].trim())) end += 1;
    return { from: i, to: end, closed: end < screen.length };
  }
  return null;
}

/** The box when its closing rule is on screen too; null otherwise. */
function composerBox(screen: readonly string[]): { from: number; to: number } | null {
  const box = boxRows(screen);
  return box?.closed ? box : null;
}

function outsideComposer(screen: readonly string[]): readonly string[] {
  const box = composerBox(screen);
  return box ? [...screen.slice(0, box.from), ...screen.slice(box.to)] : screen;
}

/** The rows of a box as words: every row, the prompt glyph taken off the first. */
function boxWords(screen: readonly string[], box: { from: number; to: number }): string {
  const rows = screen.slice(box.from, box.to);
  rows[0] = rows[0].trimStart().slice(1);
  return rows.join('\n');
}

/** THE WORDS IN THE LANE'S OWN INPUT BOX, as the screen shows them: every row
 *  of the box, the prompt glyph taken off the first. Wrapping and indentation
 *  are the TUI's, so this is only ever compared with all whitespace removed. */
export function composerDraftText(screen: readonly string[]): string | null {
  const box = composerBox(screen);
  return box ? boxWords(screen, box) : null;
}

/** Claude Code's own stand ins for pasted content in its input box, as its
 *  2.1.282 binary spells them. */
const PASTE_STAND_IN = /\[(?:Pasted text #\d+(?: \+\d+ lines)?|Image #\d+|Audio #\d+|\.\.\.Truncated text #\d+ \+\d+ lines\.\.\.)\]/g;

/** What an empty box shows while the lane holds messages of its own: the scanner's own list (lib/chrome), so a lane
 *  read from its host and a pane on this Mac know the same placeholders. */
const QUEUE_HINT = { test: (words: string): boolean => isQueuePlaceholder(words, true) };

function squashed(text: string): string {
  return text.replace(/\s+/g, '');
}



export function holdsHisDraft(read: DeliveryRead, message: string, standIns = false): boolean {
  if (composer(read) !== 'draft') return false;
  const text = composerDraftText(read.screen);
  const sent = squashed(payloadOf(message));
  if (text === null || sent === '') return false;
  if (squashed(text) === sent) return true;
  if (!standIns) return false;
  const bare = text.replace(PASTE_STAND_IN, '');
  if (bare === text) return false;
  const rest = squashed(bare);
  return rest === '' || sent.includes(rest);
}

/** How much of his message a box cut off by the pane must show before it is
 *  taken for his: enough that another message cannot share it by chance. */
export const BOX_START_CHARS = 24;

/**
 * DOES THE LANE'S INPUT BOX SHOW THE START OF HIS MESSAGE, AND ONLY HIS?
 * (QUEUE.md section 2.) Either the box holds exactly his message
 * ({@link holdsHisDraft}), or the pane cut the box off at its bottom and every
 * word it does show is the start of his, at least {@link BOX_START_CHARS} of
 * it. The second case is linnet on 29 Sep: a 516 character message sat nine
 * minutes in a box its 25 row pane could not show whole, so an exact compare
 * never saw it and no Enter was ever pressed.
 */
export function boxShowsStart(read: DeliveryRead, message: string, standIns = false): boolean {
  if (holdsHisDraft(read, message, standIns)) return true;
  const box = boxRows(read.screen);
  if (!box || box.closed) return false;
  const scan = scanChrome(read.screen);
  if (chromeActionable(scan) || chromeCopyMode(scan) || scan.usageLimit) return false;
  let shown = boxWords(read.screen, box);
  if (standIns) shown = shown.replace(PASTE_STAND_IN, '');
  const visible = squashed(shown);
  const sent = squashed(payloadOf(message));
  return visible.length > 0 && sent.startsWith(visible) && visible.length >= Math.min(sent.length, BOX_START_CHARS);
}

/** Whether the lane's box reads empty: the scan proves it, or the box shows
 *  nothing but the lane's own queue hint. */
export function boxEmpty(read: DeliveryRead): boolean {
  const scan = scanChrome(read.screen);
  if (scan.composer === 'empty') return true;
  if (scan.composer === 'draft') return false;
  const box = boxRows(read.screen);
  if (!box) return false;
  const words = boxWords(read.screen, box).trim();
  return squashed(words) === '' || QUEUE_HINT.test(words);
}



export function boxHoldsHisWords(read: DeliveryRead, message: string): boolean {
  const box = boxRows(read.screen);
  if (!box) return false;
  const words = boxWords(read.screen, box);
  if (QUEUE_HINT.test(words.trim())) return false;
  const payload = payloadOf(message);
  const sent = squashed(payload);
  if (!sent) return false;
  const standIns = words.match(PASTE_STAND_IN) ?? [];
  const bare = squashed(words.replace(PASTE_STAND_IN, ''));
  if (standIns.length > 0) {
    const lines = String(payload.split('\n').length - 1);
    const his = standIns.every((s) => /^\[Pasted text #\d+ \+(\d+) lines\]$/.exec(s)?.[1] === lines);
    return his && (bare === '' || sent.includes(bare));
  }
  return bare.length > 0 && sent.includes(bare);
}



export function boxHoldsHisPlaceholder(read: DeliveryRead, message: string): boolean {
  if (!read.history || composer(read) !== 'draft') return false;
  const text = composerDraftText(read.screen);
  const payload = payloadOf(message);
  const sent = squashed(payload);
  if (text === null || !sent || QUEUE_HINT.test(text.trim())) return false;
  const standIns = text.match(PASTE_STAND_IN) ?? [];
  if (standIns.length === 0) return false;
  const lines = payload.split('\n');
  const breaks = String(lines.length - 1);
  const pictures = lines.filter((line) => PICTURE_LINE.test(line)).length;
  let images = 0;
  for (const s of standIns) {
    if (/^\[Image #\d+\]$/.test(s)) { images += 1; continue; }
    if (/^\[Pasted text #\d+ \+(\d+) lines\]$/.exec(s)?.[1] !== breaks) return false;
  }
  if (images > 0 && images !== pictures) return false;
  const bare = squashed(text.replace(PASTE_STAND_IN, ''));
  if (bare !== '') return sent.includes(bare);
   
  return images < standIns.length
    || squashed(lines.filter((line) => !PICTURE_LINE.test(line)).join('\n')) === '';
}



export function boxHoldsHisWordsBehindTaken(read: DeliveryRead, message: string, sentAt: number): boolean {
  if (!read.history || composer(read) !== 'draft') return false;
  const text = composerDraftText(read.screen);
  if (text === null || QUEUE_HINT.test(text.trim()) || (text.match(PASTE_STAND_IN) ?? []).length > 0) return false;
  const box = squashed(text);
  const sent = squashed(payloadOf(message));
  if (!sent || box.length <= sent.length) return false;
  const rests: string[] = [];
  if (box.startsWith(sent)) rests.push(box.slice(sent.length));
  if (box.endsWith(sent)) rests.push(box.slice(0, box.length - sent.length));
  if (rests.length === 0) return false;
  return read.history.some((row) => row.at >= sentAt - CARRIED_CLOCK_SLACK_MS
    && rests.includes(squashed(recordWords(row))));
}

/** A Claude turn in flight paints a spinner row above its box: a frame glyph,
 *  a word, an ellipsis, then its elapsed time ("✢ Zesting… (2m 59s · ↓ 4.6k
 *  tokens)", woodcock's own capture) or "(esc to interrupt)" on older builds.
 *  A finished turn's row ("✻ Churned for 1m 20s") carries no ellipsis. */
const WORKING_ROW = /^\s*[·✢✳✶✻✽*]\s+\S.*…\s*\((?:\d+[hms]\b|esc to interrupt)/u;
/** THE ROWS CLAUDE CODE 2.1.310 PAINTS THAT THE ONE ABOVE MISSES (task 88; tmux capture-pane of this server's lanes,
 *  read only, 25 Oct 2026 22:5xZ). Its bracket appears only once something goes in it (a timer past 16 s, tokens,
 *  thinking), so a turn's first seconds paint the glyph, the words and the ellipsis alone ("✻ Running Monday's
 *  two buys…", the hands lane 0.5 s to 2.0 s in); and while hooks run the bracket opens with the hook step
 *  ("✽ Watching for Sam's answer… (running PreToolUse hooks… 6/7 · 4s · ↓ 92 tokens)", egret). The ellipsis then
 *  the row's end or an opening bracket is a turn in flight; a finished row still has no ellipsis. A row read busy
 *  wrongly only makes a check wait, never a key go. */
const WORKING_ROW_BARE = /^\s*[·✢✳✶✻✽*]\s+\S.*…(?:\s*$|\s+\()/u;

/** How far above its box a lane's working line may sit: the queue it holds
 *  and a tip row come between them. */
const WORKING_ROWS_ABOVE = 16;

/**
 * IS THE LANE IDLE? Its own CLI does not say it is working, its box is on
 * screen, no working line stands above it, and no question, history view or
 * limit holds it. An Enter or a Ctrl+C is only ever pressed on an idle lane: a
 * Ctrl+C over a turn in flight interrupts the turn (measured 20 Aug on 2.1.237,
 * captures 12 and 13), and an Enter there is the lane's own business until its
 * step ends.
 *
 * THE LANE'S OWN WORD COMES FIRST (task 88, {@link LaneStatus}): a screen can look at rest while a turn runs (the
 * party lane at 13:40:58Z on 25 Oct, mid turn, its spinner row in a shape the screen rule did not know), so a status
 * other than rest is busy whatever the screen shows. A read with no status is judged by the screen alone, as before.
 */
export function laneIdle(read: DeliveryRead): boolean {
  if (read.laneStatus && !LANE_AT_REST.has(read.laneStatus.status)) return false;
  const box = boxRows(read.screen);
  if (!box) return false;
  const above = read.screen.slice(Math.max(0, box.from - 1 - WORKING_ROWS_ABOVE), Math.max(0, box.from - 1));
  if (above.some((row) => WORKING_ROW.test(row) || WORKING_ROW_BARE.test(row))) return false;
  const scan = scanChrome(read.screen);
  return !chromeActionable(scan) && !chromeCopyMode(scan) && !scan.usageLimit;
}



export const RECORD_MATCH_CHARS = 200;
/** A record row this much older than the send still counts, because the row
 *  carries the lane host's clock and the send the Mac's. */
export const RECORD_CLOCK_SLACK_MS = 2_000;

const PASTED_TEXT_IN_RECORD = /\[Pasted text #(\d+)(?: \+\d+ lines)?\]/g;
const IMAGE_IN_RECORD = /\[Image #\d+\]/g;
/** A picture DMUX adds to a message: its path alone on a line. Claude Code
 *  turns such a path into "[Image #N]" when it takes the prompt. */
const PICTURE_LINE = /^\s*(?:~|\/)\S*\.(?:png|jpe?g|gif|webp)\s*$/i;

/** The words a record row holds, each collapsed paste opened out and each
 *  picture taken away. */
function recordWords(row: PromptRecord): string {
  return row.display
    .replace(PASTED_TEXT_IN_RECORD, (all, id: string) => row.pasted[id] ?? all)
    .replace(IMAGE_IN_RECORD, ' ');
}



export const MERGED_MATCH_CHARS = BOX_START_CHARS;



function mergedInto(recorded: string, key: string): boolean {
  if (key.length < MERGED_MATCH_CHARS) return false;
  const head = key.slice(0, RECORD_MATCH_CHARS);
  for (let at = recorded.indexOf(head, 1); at > 0; at = recorded.indexOf(head, at + 1)) {
    if (key.startsWith(recorded.slice(at))) return true;
  }
  return false;
}

function recordMatches(row: PromptRecord, sent: string): boolean {
  const recorded = folded(recordWords(row));
  const lines = sent.split('\n');
  const words = folded(lines.filter((line) => !PICTURE_LINE.test(line)).join('\n'));
  const pictures = lines.filter((line) => PICTURE_LINE.test(line)).length;
  for (const key of new Set([folded(sent), words])) {
    if (key && recorded.startsWith(key.slice(0, RECORD_MATCH_CHARS))) return true;
    if (key && mergedInto(recorded, key)) return true;
  }
  

  const woke = laneWakeTypedWords(recordWords(row));
  if (woke !== null && folded(sent) !== '' && woke.split('\n').some((line) => folded(line) === folded(sent))) return true;
  /* A message of pictures alone is recorded as their stand ins alone. */
  return !words && pictures > 0 && recorded === '' && (row.display.match(IMAGE_IN_RECORD) ?? []).length === pictures;
}

/** Record rows already taken as one message's proof, per lane, so two sends
 *  of the same words each need a row of their own. */
const claimed = new Map<string, Set<string>>();
const CLAIMS_KEPT = 200;

/**
 * DOES THE LANE'S OWN RECORD SHOW THIS MESSAGE? A row taken at or after the
 * send (less {@link RECORD_CLOCK_SLACK_MS}) whose words start with the first
 * {@link RECORD_MATCH_CHARS} characters of his, or its collapsed paste or
 * picture form, whichever Claude Code wrote, or that ends with them after
 * another prompt taken in the same submit ({@link mergedInto}). The lane host
 * hands over the rows of every session of the lane, not only the live one
 * (crates/dmux-pty PANE_TURN_RECEIPT_PY), so a row a session took before a seat
 * move or a handoff still proves it. The earliest such row no other
 * message has claimed is this one's, and it is claimed for it.
 */
export function recordProves(
  read: DeliveryRead | null, message: string, sentAt: number, target?: { host: string; lane: string },
): boolean {
  return recordRow(read, message, sentAt, target) !== null;
}

/** The record row that proves this message, claimed for it, or null. */
function recordRow(
  read: DeliveryRead | null, message: string, sentAt: number, target?: { host: string; lane: string },
): PromptRecord | null {
  if (!read?.history) return null;
  const sent = payloadOf(message);
  if (!sent) return null;
  const key = target ? `${target.host}\u0000${target.lane}` : '';
  const taken = claimed.get(key) ?? new Set<string>();
  const row = [...read.history]
    .filter((r) => r.at >= sentAt - RECORD_CLOCK_SLACK_MS && !taken.has(`${r.at}\u0000${r.display}`))
    .sort((a, b) => a.at - b.at)
    .find((r) => recordMatches(r, sent));
  if (!row) return null;
  if (target) {
    taken.add(`${row.at}\u0000${row.display}`);
    if (taken.size > CLAIMS_KEPT) taken.delete(taken.values().next().value as string);
    claimed.set(key, taken);
  }
  return row;
}

/** Tests only: forget every claimed row. */
export function resetRecordClaimsForTest(): void {
  recentHistory.clear();
  claimed.clear();
}

/**
 * HOW MANY ENTERS ONE MESSAGE MAY BE GIVEN OVER ITS OWN TEXT: ONE (QUEUE.md
 * section 2, "Resend a lost Enter, once"). It is pressed when the record does
 * not show the message, the box shows its start and the lane is idle, and the
 * record is read again after it. Anything a single Enter does not clear goes
 * to "Needs a look", where Send again clears the box and sends it whole.
 * ({@link ENTER_RETRY_READS} reads in a row must agree first, because one read
 * can land between an Enter and the TUI taking it.)
 */
export const ENTER_RETRIES = 1;
export const ENTER_RETRY_READS = 2;

/** The one Enter a send may add, shared by every check of that send, so the
 *  checks in line and the later ones never add up to two. */
export interface EnterBudget { spent: number }

/** One more Enter, on the lane's own delivery queue so it can never land in
 *  the middle of another message's paste. */
function pressEnter(
  write: (data: string) => Promise<void>, lane: string | undefined,
  wait: (ms: number) => Promise<void>,
): Promise<DeliveryFailure | null> {
  return deliverSequence(write, ['\r'], wait, { lane });
}



export type ArrivedHow = 'taken' | 'queued';



function landedSince(
  before: DeliveryRead | null, after: DeliveryRead | null, message: string, sentAt: number,
  target?: { host: string; lane: string },
): number | null {
  return landedHow(before, after, message, sentAt, target)?.at ?? null;
}

/** {@link landedSince}, saying how the read proved it. */
function landedHow(
  before: DeliveryRead | null, after: DeliveryRead | null, message: string, sentAt: number,
  target?: { host: string; lane: string },
): { at: number; how: ArrivedHow } | null {
  if (!after) return null;
  const row = recordRow(after, message, sentAt, target);
  if (row) return { at: row.at, how: 'taken' };
  if (!before || !sameSession(before, after) || after.at <= before.at) return null;
  const sent = payloadOf(message);
  const oldIds = new Set(before.turnReceipt.turns.map((turn) => turn.id));
  if (after.turnReceipt.turns.some((turn) => turn.start >= before.turnReceipt.size
    && !oldIds.has(turn.id) && userText(turn.text) === submitted(sent))) return { at: after.at, how: 'taken' };
  return heldInLaneQueue(before, after, sent) ? { at: after.at, how: 'queued' } : null;
}



export type ProofLook = 'unanswered' | 'in-box' | 'not-shown' | 'absent';



export function proofLook(
  read: DeliveryRead | null, message: string, here?: { target: { host: string; lane: string }; sentAt: number },
): ProofLook {
  if (!read) return 'unanswered';
  if (boxShowsStart(read, message, true) || boxHoldsHisWords(read, message)) return 'in-box';
  const scan = scanChrome(read.screen);
  const absent = read.history && laneIdle(read) && scan.composer === 'empty' && !scan.queued && boxEmpty(read);
  if (!absent) return 'not-shown';
  if (here !== undefined && (!readsNamedSession(read, here.target)
    || transcriptCarries(here.target, message, here.sentAt) !== null)) return 'not-shown';
  return 'absent';
}

/** Does this read look at the session the dock names for the lane now? Yes when the dock has named none, or the read
 *  carries no transcript of its own to tell by. */
function readsNamedSession(read: DeliveryRead, target: { host: string; lane: string }): boolean {
  const named = heldLaneTranscript(target.host, target.lane);
  return named === null || read.turnReceipt.session === '' || read.turnReceipt.session === named.sessionId;
}

/** How far before the send a transcript row of his may be stamped and still carry this send: the lane's clock is not
 *  this Mac's (components/simple/LaneChat `ECHO_CLOCK_SLACK_MS`). */
export const CARRIED_CLOCK_SLACK_MS = 5 * 60_000;



export function transcriptCarries(target: { host: string; lane: string }, message: string, sentAt: number): number | null {
  return laneHeardRow(target.host, target.lane, sayKey(userText(payloadOf(message))), sentAt - CARRIED_CLOCK_SLACK_MS)?.at
    ?? null;
}



export function sendKey(message: string): string {
  const words = userText(payloadOf(message));
  return isFileOnlyMessage(words) && isImagePath(words) ? '' : sayKey(words);
}

/** The same key for a prompt as the lane itself reports taking it (S5's event, S12's typed row): Claude Code's stand in
 *  for each picture ("[Image #2]") taken off, as DMUX's own picture lines are taken off a send. */
export function promptKey(words: string): string {
  return sayKey(userText(words.replace(/\[Image #\d+\]/g, '\n')));
}

/**
 * THE ROWS OF HIS THIS MAC HAS ALREADY READ THAT CARRY THESE WORDS, in every session of the lane since `since` (silk
 * build S7). Taken at the send: a row already read when he pressed Enter can never be this send's, whatever its stamp,
 * so the same words sent twice are never proved by the first one's row.
 */
export function heardRowsNow(target: { host: string; lane: string }, key: string, since: number): Set<string> {
  const rows = new Set<string>();
  if (key === '') return rows;
  for (const ref of laneSessionsSince(target.host, target.lane, since)) {
    for (const h of laneChatHeard(target.host, ref) ?? []) if (h.match === key) rows.add(h.key);
  }
  return rows;
}

/**
 * THE CHAT'S OWN READ OF THE LANE'S TRANSCRIPT PROVES THE SEND (silk build S7; the brief's proof order: the lane's own
 * event first, then the follower's row, lane reads after 15 s, the late receipt unchanged). A row of his in any session
 * of the lane this Mac has read ({@link laneHeardRow}, no read of its own) whose words are this send's, stamped no
 * earlier than the send less the record's own clock slack ({@link RECORD_CLOCK_SLACK_MS}, not the chat's five minutes:
 * this proof comes first and alone, so a row of the same words sent a minute ago must never stand for it), and not in
 * `skip` (the rows already read at the send, {@link heardRowsNow}, and rows an earlier send was proved by).
 */
export function transcriptProves(
  target: { host: string; lane: string }, key: string, sentAt: number, skip: ReadonlySet<string>,
): { key: string; at: number } | null {
  if (key === '') return null;
  return laneHeardRow(target.host, target.lane, key, sentAt - RECORD_CLOCK_SLACK_MS, skip);
}



function queueHoldsHim(read: DeliveryRead, message: string): boolean {
  if (!scanChrome(read.screen).queued) return false;
  const head = folded(payloadOf(message)).slice(0, 48);
  return head.length > 0 && folded(outsideComposer(read.screen).join('\n')).includes(head);
}



export async function recheckQueued(
  target: { host: string; lane: string }, message: string, sentAt: number,
  deps: { read?: typeof readDeliveryReceipt; sessions?: typeof readLaneSessions } = {},
): Promise<{ verdict: QueuedVerdict; at?: number }> {
  try {
    await (deps.sessions ?? readLaneSessions)(target.host, target.lane, sentAt - CARRIED_CLOCK_SLACK_MS);
  } catch { /* a session that did not read is looked at on the next check */ }
  const carried = transcriptCarries(target, message, sentAt);
  if (carried !== null) return { verdict: 'taken', at: carried };
  let now: DeliveryRead | null = null;
  try { now = await (deps.read ?? readDeliveryReceipt)(target.host, target.lane); } catch { now = null; }
  if (!now) return { verdict: 'unknown' };
  const row = recordRow(now, message, sentAt, target);
  if (row) return { verdict: 'taken', at: row.at };
  if (queueHoldsHim(now, message)) return { verdict: 'queued' };
  const scan = scanChrome(now.screen);
  if (!boxRows(now.screen) || chromeActionable(scan) || chromeCopyMode(scan) || scan.usageLimit
    || boxHoldsHisWords(now, message)) return { verdict: 'unknown' };
  return { verdict: 'left' };
}



export function queuedRecheck(target: { host: string; lane: string }, message: string, sentAt: number): QueuedRecheck {
  return {
    carried: () => transcriptCarries(target, message, sentAt),
    check: () => recheckQueued(target, message, sentAt),
  };
}



function mayPress(before: DeliveryRead | null, now: DeliveryRead | null, message: string, standIns: boolean): boolean {
  return !!now && (!before || now.pane === before.pane && now.at > before.at)
    && (boxShowsStart(now, message, standIns) || boxHoldsHisPlaceholder(now, message)) && laneIdle(now);
}

function payloadOf(message: string): string {
  return (ptyWrites(message)[0] ?? '').replace(/^\x1b\[200~/, '').replace(/\x1b\[201~$/, '');
}



export type ConfirmedFailure = DeliveryFailure & {
  written: boolean; echoed: boolean; before: DeliveryRead | null; sentAt: number;
};

/** How many reads look for the paste in the box before its Enter, and for how
 *  long at most: a slow host gets its first read, never six slow ones. */
export const ECHO_READS = 6;
export const ECHO_WINDOW_MS = 40_000;
/** How many reads look for the message after its Enter while the lane's line
 *  waits, and for how long at most. Past either, the checks go on in the
 *  background ({@link awaitLateReceipt}) and his next message is not held. */
export const POST_SEND_READS = 6;
export const POST_SEND_IN_LINE_MS = 12_000;



export async function deliverConfirmedDraft(
  write: (data: string) => Promise<void>, message: string,
  target: { host: string; lane: string }, options: DeliveryOptions,
  deps: {
    read?: typeof readDeliveryReceipt;
    deliver?: typeof deliverDraft;
    wait?: (ms: number) => Promise<void>;
     
    onSent?: (at: number) => void;
    /** Still his to send: asked once the lane is read and its box is empty,
     *  right before the first byte goes. */
    proceed?: () => boolean;
    /** The one Enter, shared with the later checks of this send. */
    enters?: EnterBudget;
    /** Told when the message proved itself, with when it arrived and how. */
    onArrived?: (at: number, how: ArrivedHow) => void;
  } = {},
): Promise<ConfirmedFailure | null> {
  const read = deps.read ?? readDeliveryReceipt;
  const wait = deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const enters = deps.enters ?? { spent: 0 };
  let before: DeliveryRead | null = null;
  let written = false;
  let echoed = false;
  let sentAt = 0;
  const failure = (): ConfirmedFailure => ({
    stage: 'submit', error: new Error(UNCONFIRMED_DRAFT), written, echoed, before, sentAt,
  });
  try {
    before = await read(target.host, target.lane);
    const start = before;
    if (!start) return failure();
    const sent = payloadOf(message);
    if (!sent) return failure();
    if (composer(start) !== 'empty') return failure();
    /* The last gate before any byte goes: past it, the words are on their way
     * and no longer his to take back. */
    if (deps.proceed && !deps.proceed()) return failure();
    let payload = true;
    const confirmedWrite = async (data: string) => {
      if (payload) {
        sentAt = Date.now();
        deps.onSent?.(sentAt);
      }
      await write(data);
      written = true;
      if (!payload) return;
      payload = false;
      const began = Date.now();
      for (let attempt = 0; attempt < ECHO_READS && (attempt === 0 || Date.now() - began < ECHO_WINDOW_MS); attempt += 1) {
        await wait(1_000);
        const echo = await read(target.host, target.lane);
        

        if (echo && sameSession(start, echo) && echo.at > start.at
          && (composer(echo) === 'draft' || boxShowsStart(echo, message, true))) { echoed = true; return; }
      }
      throw new Error(UNCONFIRMED_DRAFT);
    };
    // The echo window, one read that was already out when it closed, and a settle.
    const failed = await (deps.deliver ?? deliverDraft)(confirmedWrite, message, undefined,
      { ...options, writeAnswerMs: ECHO_WINDOW_MS + DELIVERY_READ_PATIENCE_MS + 5_000 });
    if (failed) return { ...failed, written, echoed, before, sentAt };
    const began = Date.now();
    let still = 0;
    let pressed = 0;
    for (let look = 0; look < POST_SEND_READS + pressed * ENTER_RETRY_READS; look += 1) {
      if (look > 0 && Date.now() - began >= POST_SEND_IN_LINE_MS) break;
      await wait(1_000);
      const now = await read(target.host, target.lane);
      const arrived = landedHow(start, now, message, sentAt, target);
      if (arrived !== null) { deps.onArrived?.(arrived.at, arrived.how); return null; }
      if (!mayPress(start, now, message, true)) {
        still = 0;
        continue;
      }
      still += 1;
      if (still < ENTER_RETRY_READS || enters.spent >= ENTER_RETRIES) continue;
      still = 0;
      pressed += 1;
      enters.spent += 1;
      if (await pressEnter(write, options.lane, wait)) return failure();
    }
    return failure();
  } catch { return failure(); }
}



export const LATE_RECEIPT_EVERY_MS = 5_000;
export const LATE_RECEIPT_FOR_MS = 20 * 60_000;



export async function awaitLateReceipt(
  target: { host: string; lane: string }, before: DeliveryRead | null, message: string,
  still: () => boolean,
  deps: {
    read?: typeof readDeliveryReceipt; wait?: (ms: number) => Promise<void>;
    press?: () => Promise<DeliveryFailure | null>;
    /** When the payload went; the read before it when absent. */
    sentAt?: number;
    enters?: EnterBudget;
    onLook?: (now: DeliveryRead | null) => void;
    /** Told when the message proved itself, with when it arrived and how. */
    onArrived?: (at: number, how: ArrivedHow) => void;
     
    carries?: typeof transcriptCarries;
  } = {},
): Promise<boolean> {
  const read = deps.read ?? readDeliveryReceipt;
  const wait = deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const sentAt = deps.sentAt ?? before?.at ?? Date.now();
  const enters = deps.enters ?? { spent: 0 };
  if (!payloadOf(message)) return false;
  let seen = 0;
  for (let waited = 0; waited < LATE_RECEIPT_FOR_MS; waited += LATE_RECEIPT_EVERY_MS) {
    await wait(LATE_RECEIPT_EVERY_MS);
    if (!still()) return false;
    try {
      let now: DeliveryRead | null = null;
      try { now = await read(target.host, target.lane); } catch { now = null; }
      if (!still()) return false;
      const arrived = landedHow(before, now, message, sentAt, target);
      if (arrived !== null) { deps.onArrived?.(arrived.at, arrived.how); return true; }
      

      const carried = (deps.carries ?? transcriptCarries)(target, message, sentAt);
      if (carried !== null) { deps.onArrived?.(carried, 'taken'); return true; }
      deps.onLook?.(now);
      if (!deps.press || !mayPress(before, now, message, false)) {
        seen = 0;
        continue;
      }
      seen += 1;
      if (seen < ENTER_RETRY_READS || enters.spent >= ENTER_RETRIES) continue;
      seen = 0;
      enters.spent += 1;
      await deps.press();
    } catch { /* one unread moment is not an answer; keep looking */ }
  }
  return false;
}



export type StrandCheck = 'recorded' | 'queued' | 'clear' | 'submitted' | 'stranded' | 'unread';



function queuedOnScreen(read: DeliveryRead, message: string): boolean {
  const scan = scanChrome(read.screen);
  if (!scan.queued || scan.composer !== 'empty') return false;
  const head = folded(payloadOf(message)).slice(0, 48);
  return head.length > 0 && folded(outsideComposer(read.screen).join('\n')).includes(head);
}

/** How long a server lane send waits before it looks, and how many looks. */
export const STRAND_CHECK_MS = 1_500;
export const STRAND_CHECK_READS = 3;



export async function resubmitIfStranded(
  write: (data: string) => Promise<void>, message: string,
  target: { host: string; lane: string }, options: DeliveryOptions, standIns: boolean,
  deps: {
    read?: typeof readDeliveryReceipt; wait?: (ms: number) => Promise<void>;
    sentAt?: number; enters?: EnterBudget;
    /** Told the record's time when the record proved it, or the read's time
     *  when the lane's own queue did, and how. */
    onArrived?: (at: number, how: ArrivedHow) => void;
    

    onFirstRead?: (read: DeliveryRead) => void;
    /** Still this check's send to prove (silk build S7): false once something else proved it (the chat's read of the
     *  lane's transcript, the lane's own event), so no read is spent after that and no Enter is pressed. */
    still?: () => boolean;
  } = {},
): Promise<StrandCheck> {
  const read = deps.read ?? readDeliveryReceipt;
  const wait = deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const enters = deps.enters ?? { spent: 0 };
  const still = deps.still ?? (() => true);
  if (!payloadOf(message)) return 'clear';
  let seen = 0;
  let pressed = 0;
  let answered = false;
  for (let look = 0; look < STRAND_CHECK_READS + pressed * ENTER_RETRY_READS; look += 1) {
    await wait(STRAND_CHECK_MS);
    if (!still()) return answered ? 'stranded' : 'unread';
    let now: DeliveryRead | null = null;
    try { now = await read(target.host, target.lane); } catch { now = null; }
    if (!now) continue;
    if (!answered) deps.onFirstRead?.(now);
    answered = true;
    const row = deps.sentAt !== undefined ? recordRow(now, message, deps.sentAt, target) : null;
    if (row) { deps.onArrived?.(row.at, 'taken'); return 'recorded'; }
    if (!boxShowsStart(now, message, standIns) && !boxHoldsHisPlaceholder(now, message)) {
      if (queuedOnScreen(now, message)) { deps.onArrived?.(now.at, 'queued'); return 'queued'; }
      return pressed ? 'submitted' : 'clear';
    }
    if (!laneIdle(now)) { seen = 0; continue; }
    seen += 1;
    if (seen < ENTER_RETRY_READS || enters.spent >= ENTER_RETRIES) continue;
    seen = 0;
    /* Proved while this read was out (the chat's read, the lane's event): the Enter is no longer this check's to press. */
    if (!still()) return 'stranded';
    pressed += 1;
    enters.spent += 1;
    if (await pressEnter(write, options.lane, wait)) return 'stranded';
  }
  return answered ? 'stranded' : 'unread';
}

/** What his Send again found in the lane's box, and did about it. */
export type SendAgainClear =
  /** The lane's own record already shows it, from the earlier send: nothing
   *  is pasted, because a second paste is a second message. */
  | 'arrived'
  /** The box is empty: send it whole. */
  | 'empty'
   
  | 'cleared'
  /** The lane is at work, or shows a question, its history or its limit:
   *  nothing is pressed, and it goes in once the lane can take it. */
  | 'busy'
  /** The box holds words that are not his: never cleared, it waits. */
  | 'other'
  /** The lane could not be read: nothing is pressed. */
  | 'unread'
  /** The one Ctrl+C did not prove an empty box: nothing more is pressed. */
  | 'stuck';

/** Control-C, the key that empties Claude Code's box on an idle lane. */
export const CTRL_C = '\u0003';
/** How long the box is given to empty before it is read again. */
export const CLEAR_SETTLE_MS = 500;



export async function clearForSendAgain(
  write: (data: string) => Promise<void>, message: string,
  target: { host: string; lane: string }, options: DeliveryOptions,
  deps: {
    read?: typeof readDeliveryReceipt; wait?: (ms: number) => Promise<void>;
    /** When the earlier send went in; 0 or absent when it never did. */
    sentAt?: number;
    /** Told the record's time when the record proved the earlier send. */
    onArrived?: (at: number) => void;
  } = {},
): Promise<SendAgainClear> {
  const read = deps.read ?? readDeliveryReceipt;
  const wait = deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  let now: DeliveryRead | null = null;
  try { now = await read(target.host, target.lane); } catch { now = null; }
  if (!now) return 'unread';
  if (deps.sentAt) {
    const row = recordRow(now, message, deps.sentAt, target);
    if (row) { deps.onArrived?.(row.at); return 'arrived'; }
  }
  const scan = scanChrome(now.screen);
  if (chromeActionable(scan) || chromeCopyMode(scan) || scan.usageLimit) return 'busy';
  if (boxEmpty(now)) return 'empty';
   
  if (!boxHoldsHisWords(now, message)
    && !boxHoldsHisWordsBehindTaken(now, message, deps.sentAt || now.at)) return 'other';
  if (!laneIdle(now)) return 'busy';
  if (await deliverSequence(write, [CTRL_C], wait, { lane: options.lane })) return 'stuck';
  await wait(CLEAR_SETTLE_MS);
  let after: DeliveryRead | null = null;
  try { after = await read(target.host, target.lane); } catch { after = null; }
  return after && after.pane === now.pane && boxEmpty(after) ? 'cleared' : 'stuck';
}
