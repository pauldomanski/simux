


import { invoke } from '@tauri-apps/api/core';
import type { InboxTrigger } from './inboxCadence';
import { isTauri } from './pty';
import { inlineSourceText, parseMarkdown } from './markdown';
import { unmarkCut } from './cutMark';
import { blocksOnHim } from './answerTimeline';
import { answerHeader } from './answerHeader';
import { lastReadLine } from './answersLastGood';


import { answerAsk, isAsk, type AskForm } from './ask';
/* WHETHER A FORM IS AN EVAL, for the one place the inbox's grouping has to know
 * (groupKey). `lib/evalReview` reads only `lib/ask` and `lib/media`, neither of
 * which reads this file, so this is a plain edge and not a cycle. */
import { isEvalForm } from './evalReview';
/* WHETHER A DELIVERY CARRIES A DOOR, and the one reading this file borrows to
 * decide it. A promoted delivery keeps its row at the foot only when it hands
 * him something a headline cannot carry, and what counts as a path is
 * `lib/artifactDelivery`'s answer, not a second copy of it. That module reads
 * only `lib/termLinks`, which is below both, so this is a plain edge too. */
import { deliveryPath } from './artifactDelivery';
import { laneAddressKey, type LaneAddress } from './laneMap';
import { agentAddresses } from './laneNames';
import {
  ANSWERS_ROOT, answerPath, answersRoot, NO_SUMMARY_LINE, takePressAnswersRoot,
} from './replyGrammar';



export interface AnswerRowRead {
  /** The lane that filed it. Already whitelisted by the core, which is what
   *  makes it safe to build a path out of. */
  lane: string;
  /**
   * WHICH BOX THIS NOTE IS ON, and it is a value rather than a decoration: the
   * path a row opens, the delivery it hands over and the identity its read mark
   * is filed under all resolve against it.
   *
   * ABSENT AND BLANK BOTH MEAN THE ESTATE SERVER, exactly as `lane_host_or`
   * resolves an empty host field everywhere else in this app. Absent is what
   * every hand written feed in a test means and what a listing off the estate
   * carries, so nothing written before this field existed changed meaning; a
   * NAMED host is a client box, and the row wears its chip. Read it through
   * {@link rowHost} rather than off the field, so the two spellings of "the
   * estate" cannot come apart.
   */
  host?: string;
  /** The file's own name inside that lane's directory. */
  file: string;
  

  asked: string;
  

  question: string;
  /** The explicit catalogue category, when the listing carried one. It rides
   *  outside the body so a note over the preload ceiling keeps its true pill
   *  and filter before the on-demand read. */
  category?: AnswerCategory;
  /** The filename of the note this one REPLACES, inside the same lane's
   *  directory, or absent when it replaces nothing. Rides the listing rather
   *  than being parsed off the body, because a note over the size ceiling
   *  travels with no body and the strike must not depend on the preload. */
  supersedes?: string;
  /** THE WHOLE FILE, front matter and all, or absent when the core would not
   *  carry it: a note over its size ceiling, or a listing from a core that does
   *  not send bodies. The header is taken off HERE, by {@link answerBody}, and
   *  nowhere else. A row with no body is not a row with no answer: it keeps the
   *  on-demand read the surface has always had. */
  body?: string;
  

  reply?: string;
  /** THE FRONT MATTER ALONE, its opening `---` to its closing `---` and a
   *  newline, when the body did not travel (ship BT item 8b, 19 Oct 2026). An
   *  eval's form is its front matter, so the notes over the size ceiling are
   *  mostly forms, and a kind read off a row with no body made a large eval an
   *  update. Never present beside a body. Read it through {@link rowHeadText},
   *  never off the field. */
  frontMatter?: string;
  

  phoneMark?: { mark: 'cleared' | 'uncleared'; digest: string };
}

/** THE TEXT A NOTE'S HEADER IS READ FROM: the whole file when its body
 *  travelled, the front matter the core sent beside a row whose body stayed
 *  home, or null when the listing carried neither (an older core). Every reader
 *  of the header (`answerCategory`, `answerAsk`, `answerDelivers`) reads only
 *  between the two `---` lines, so a large note's kind is read by the same code
 *  as a small one's. Never a body: what is drawn as the note still waits for its
 *  read. */
export function rowHeadText(row: Pick<AnswerRowRead, 'body' | 'frontMatter'>): string | null {
  if (typeof row.body === 'string') return row.body;
  return typeof row.frontMatter === 'string' ? row.frontMatter : null;
}

/** The transport's answer, read field by field. An absence is a first-class
 *  answer with the reason named, exactly as `lib/laneGeometry` treats its
 *  reading and `lib/laneIntel` treats its files. */
export type AnswersFetch =
  | { kind: 'absent'; detail: string }
  | {
    kind: 'read';
    rows: AnswerRowRead[];
    refused: AnswerFault[];
    /** Did the core's own cap swallow refusals it could not relay? Absent is
     *  false, which is what an older core and every hand written feed in a
     *  test mean: the list is the whole list. See {@link AnswerFault}. */
    refusedMore?: boolean;
    /** SET ONLY ON A STAND IN (2026-09-25): this host's read failed, and these
     *  are the rows of its last good read, taken at this epoch millisecond. The
     *  footer draws it as "Last read HH:MM (SAST)" so an old list never passes
     *  for a fresh one. A fresh read never carries it. See
     *  `store/useStore.answersWithLastGood` and `lib/answersLastGood`. */
    lastRead?: number;
  };

/**
 * ONE FILE THE ESTATE COULD NOT SHOW HIM, IN PARTS AND IN ONE SENTENCE.
 *
 * REFUSAL COPY IS APP OWNED. The decoder keeps only known reason categories
 * and uses one fallback for everything else. Lane and file coordinates cross
 * only after their own narrow checks.
 *
 * OPENABILITY IS DECIDED ON THE FAR SIDE AND NORMALIZED HERE. A fault is either
 * a file carrying the complete remote target it may open, or a notice carrying
 * no target. That split keeps a host, lane, file and permission flag from
 * becoming four independent claims after the wire has been decoded.
 */
interface AnswerFaultWords {
  /** The lane that filed it, or absent when the core could not read it, or
   *  would not hand it back because the folder is not a lane. */
  lane?: string;
  /** The file's own name, or absent when the core could not read it. */
  file?: string;
  /** The clause on its own, drawn under the lane and the file the row already
   *  carries, so one row never says the file's name twice. */
  reason: string;
  /** The whole finished sentence, always. */
  sentence: string;
  

  stamp?: string;
}

/** One refused file with the one target its row may open. */
export interface AnswerFileFault extends AnswerFaultWords {
  kind: 'file';
  lane: string;
  file: string;
  target: { kind: 'remote'; host: string; path: string };
}

/** One refusal that may be shown and cleared but cannot offer an open door. */
export interface AnswerNoticeFault extends AnswerFaultWords {
  kind: 'notice';
  /** The source host is retained for the legacy fault key when a notice still
   * names a file. Blank or absent means the workspace server. */
  host?: string;
  /** SET ONLY ON A HOST ABSENCE (2026-09-28): a whole machine could not be
   *  reached, so this row is every message on that machine and not one message.
   *  `mergeAnswers` is its one writer and {@link isHostAbsence} its one reader,
   *  so the strip's heading tells the two apart by data rather than by matching
   *  the words of a sentence. Absent on every refusal the core sent. */
  unreachable?: true;
}

export type AnswerFault = AnswerFileFault | AnswerNoticeFault;

/** What the store holds. `unread` is "nothing has asked the estate yet", which
 *  is not the same claim as any of the others and is never drawn as an empty
 *  inbox: unknown is drawn as unknown, the rule the questions feed keeps. */
export type AnswersFeed = AnswersFetch | { kind: 'unread' };

/** The rows this feed can be drawn from, or none. A feed that could not answer
 *  has no rows and says so elsewhere; it never mints an empty list. */
export function feedRows(feed: AnswersFeed): AnswerRowRead[] {
  return feed.kind === 'read' ? feed.rows : [];
}

/* ------------------------------------------------------------------------------------------------------------------
 * THE NOTES A LANE'S OWN READ BROUGHT (lib/laneRead; ask 0635e2, 26 Oct 2026). A lane's Files panel reads that lane's
 * own folder as well as the listing, so it lists notes older than the listing's window. Such a note is in no listing,
 * so every surface that finds a note's row by its address (the stage's sheet, its card, the eval screen, a page's
 * view) would find nothing and draw "This could not be opened." These rows are held here, per lane, as the last read
 * of that lane brought them, and {@link noteRowOf} looks here after the listing. Nothing else reads them: the inbox,
 * its counts and its dots stay the listing's alone.
 * ---------------------------------------------------------------------------------------------------------------- */

const laneReadHeld = new Map<string, Map<string, AnswerRowRead>>();

function heldLaneKey(host: string, lane: string): string {
  return `${host}\u0000${lane}`;
}

/** Hold the rows one lane's own read brought, in place of what its last read held. */
export function holdLaneReadRows(host: string, lane: string, rows: readonly AnswerRowRead[]): void {
  laneReadHeld.set(heldLaneKey(host, lane), new Map(rows.map((row) => [row.file, row])));
}

/** A NOTE'S ROW BY ITS ADDRESS: the listing's own row while the listing holds it, else the row a lane's own read
 *  brought, else nothing. */
export function noteRowOf(
  feed: AnswersFeed, of: { host: string; lane: string; file: string },
): AnswerRowRead | undefined {
  return feedRows(feed).find((r) => r.lane === of.lane && r.file === of.file && rowHost(r) === of.host)
    ?? laneReadHeld.get(heldLaneKey(of.host, of.lane))?.get(of.file);
}

/** Tests only: no lane's read held. */
export function resetLaneReadRowsForTest(): void {
  laneReadHeld.clear();
}

/** The wire shape `answers_index` answers (dmux_pty::AnswersIndex, serde). */
interface RawAnswers {
  kind?: string;
  detail?: string;
  rows?: unknown;
  refused?: unknown;
  refusedMore?: unknown;
  pressRoot?: unknown;
}

/**
 * THE HARNESS'S OWN INBOX, and it is a FIXTURE saying so rather than a listing
 * answering.
 *
 * There is no estate link in a browser, so `fetchAnswers` cannot read anything
 * there and the inbox would be undrawable in the one place its dress is
 * reviewed: the contrast audit and the Playwright walk. `lib/attentionSweep`
 * already keeps this precedent for the asking lanes, with the rule that matters
 * most kept here too: this branch is on the harness side of `isTauri()`, so
 * nothing may seed a message in the shipped app.
 *
 * The seed is a JSON array of rows in this key, read on the sweep's own cadence
 * so a walk can put a note up and take it away without reloading. A key that is
 * absent, empty or unparseable seeds nothing at all, which is every ordinary
 * page load, and an unseeded page keeps the named absence it has always had.
 *
 * AND IT CAN SEED THE REFUSAL STRIP TOO, as `{ "rows": [...], "refused": [...] }`
 * where the bare array used to be. The bare array is not going anywhere: it is
 * what every existing walk writes, and it means rows and nothing refused. The
 * object form exists because the fault sheet is a surface with a dress, and a
 * dress this app cannot photograph is a dress nobody reviews.
 */
export const ANSWERS_HARNESS_KEY = 'dmux.answers.harness';

/**
 * How often the harness looks for its fixture.
 *
 * ONE SECOND, and it is not the estate's cadence because it is not the estate:
 * nothing crosses a link here, it is a `localStorage` read, and the walk that
 * writes the fixture is waiting on the paint. The shipped app never runs this
 * clock at all: `sweepAnswers` takes the estate path under Tauri and this one
 * only in a browser.
 */
export const ANSWERS_HARNESS_TICK_MS = 1_000;

/** The fixture's own bytes, or null where there is no storage to read. A page
 *  with storage denied is a page with no fixture, never a crash. */
export function answersFixture(): string | null {
  try {
    return window.localStorage.getItem(ANSWERS_HARNESS_KEY);
  } catch {
    return null;
  }
}

/** Whether this page can reach the estate at all. Spelled here so a caller that
 *  only ever talks to this module about the inbox does not have to import the
 *  pty layer to ask a question about the inbox. */
export function estateLinked(): boolean {
  return isTauri();
}

/** The harness's own reading, or null: not a harness page, or no fixture on it.
 *  The one door a caller needs, so nobody outside this module has to know that
 *  the fixture is a `localStorage` key. */
export function harnessFeed(): AnswersFetch | null {
  if (isTauri()) return null;
  return harnessAnswers(answersFixture());
}

/**
 * The fixture as a READING, or null when there is no fixture.
 *
 * NULL RATHER THAN AN EMPTY READ for an absent key, which is the attention
 * fixture's own rule: `{ kind: 'read', rows: [] }` is a RECEIPT, it says the
 * estate was asked and answered that nothing is filed, and no browser page has
 * ever been able to establish that. The caller keeps its named absence instead.
 *
 * THE ESTATE ONLY. A named host is a client box, and a fixture answering for one
 * would be this app claiming a machine it never asked.
 */
export function harnessAnswers(raw: string | null, host = ''): AnswersFetch | null {
  if (host.trim() !== '' || raw === null || raw.trim() === '') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  /* TWO SHAPES, ONE READER. A bare array is rows and nothing refused, which is
   * what every walk written before the fault sheet could be photographed
   * writes. An object names both lists; a missing list is an empty one. */
  const seed = seedLists(parsed);
  if (!seed) return null;
  const rows: AnswerRowRead[] = [];
  for (const item of seed.rows) {
    const row = readRow(item);
    if (row) rows.push(row);
  }
  /* THE REFUSALS GO THROUGH THE WIRE'S OWN READER, so a fixture cannot seed a
   * fault shape the estate could never send. One it cannot read is dropped
   * rather than turned into this app's own "couldn't read the reason" row: a
   * fixture is written by hand here, and a silent substitution would make a
   * walk photograph the wrong sentence. */
  const refused: AnswerFault[] = [];
  for (const item of seed.refused) {
    const fault = readFault(item);
    if (fault) refused.push(fault);
  }
  return { kind: 'read', rows, refused };
}

/** The two lists a fixture names, or null for a fixture that names neither.
 *
 *  A BARE ARRAY IS ROWS, which is the shape every walk written before the fault
 *  sheet could be photographed writes, and it means nothing refused. An OBJECT
 *  names either list or both. An object naming neither is a mangled key rather
 *  than an empty inbox, and seeds nothing at all: that is the rule this module
 *  has always kept for an absent key, for the same reason, and `{}` establishes
 *  no more about the estate than a missing key does. */
function seedLists(parsed: unknown): { rows: unknown[]; refused: unknown[] } | null {
  if (Array.isArray(parsed)) return { rows: parsed, refused: [] };
  if (!parsed || typeof parsed !== 'object') return null;
  const raw = parsed as { rows?: unknown; refused?: unknown };
  const rows = Array.isArray(raw.rows) ? raw.rows : null;
  const refused = Array.isArray(raw.refused) ? raw.refused : null;
  if (rows === null && refused === null) return null;
  return { rows: rows ?? [], refused: refused ?? [] };
}



export { ANSWERS_ROOT };

/** How many rows one listing asks for. Matches the core's own ceiling. */
export const ANSWERS_LIMIT = 120;

/**
 * The slow tick.
 *
 * A filed answer is a file that was written seconds ago and will still be there
 * tomorrow, so nothing here needs to be quick: 45 seconds is the cadence the
 * geometry acknowledgement already runs at, and it is one ssh. NEVER A HOT LOOP,
 * and never a poll per seat: this is one estate-wide read whatever the rail
 * holds.
 */
export const ANSWERS_TICK_MS = 45_000;



export const ANSWERS_READ_MAX = 10_000;

/** Which box a row is on, blank for the estate. ONE READING of a field that has
 *  two spellings for the same machine, absent and empty, so no caller has to
 *  remember which one it was handed. */
export function rowHost(row: Pick<AnswerRowRead, 'host'>): string {
  return typeof row.host === 'string' ? row.host.trim() : '';
}

/** Read a filing stamp only when it uses the inbox convention. */
export function filingStampTime(value: string): number | null {
  const stamp = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?Z)?$/.exec(stamp);
  if (!match) return null;
  const time = Date.parse(stamp);
  if (!Number.isFinite(time)) return null;
  const date = new Date(time);
  const expected = [
    Number(match[1]), Number(match[2]), Number(match[3]),
    Number(match[4] ?? 0), Number(match[5] ?? 0), Number(match[6] ?? 0),
  ];
  const actual = [
    date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(),
    date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(),
  ];
  return expected.every((part, index) => part === actual[index]) ? time : null;
}



export function answerId(lane: string, file: string, host = ''): string {
  const key = `${lane}/${file}`;
  const named = host.trim();
  return named === '' ? key : `${named}::${key}`;
}

/** One listed row's identity, host and all. The form every caller with a row in
 *  hand should use, so the host cannot be dropped by accident. */
export function rowId(row: AnswerRowRead): string {
  return answerId(row.lane, row.file, rowHost(row));
}

/** Where that answer lives on the estate host. A `~/` path, which the core's
 *  `remote_path` expands OUTSIDE the quotes against the far side's own HOME.
 *  That is why this is a tilde path rather than an absolute one: the home it
 *  names belongs to the workspace server, and this Mac cannot know it. */
export { answerPath };

/* THE PRESS ANSWERS ROOT (2026-09-26) lives in lib/replyGrammar beside
 * answerPath, whose path it moves, and is re-exported here unchanged; the
 * listing below still takes it from the core's reply. */
export { answersRoot, takePressAnswersRoot };



export type AnswerDisposition = 'unread' | 'read' | 'cleared';



export type AnswerMarks = Record<string, AnswerDisposition>;

/** One id's disposition, prototype safe. A key spelled `constructor` is answered
 *  by Object.prototype with a function rather than a disposition, so only the two
 *  values this map ever stores are trusted and everything else, a prototype hit
 *  or a mangled mark from a hand edited file, reads as `unread`. An inbox that
 *  let either mark a row read or cleared would hide it, which is the one failure
 *  this surface exists to end. */
export function dispositionOf(marks: AnswerMarks, id: string): AnswerDisposition {
  const d = marks[id];
  return d === 'read' || d === 'cleared' ? d : 'unread';
}



export function isRead(marks: AnswerMarks, row: AnswerRowRead): boolean {
  return dispositionOf(marks, rowId(row)) !== 'unread';
}



export function isCleared(marks: AnswerMarks, row: AnswerRowRead): boolean {
  return dispositionOf(marks, rowId(row)) === 'cleared';
}



export interface AnswerGroup {
  /** The identity the filings share. Opaque; only {@link groupKey} mints it. */
  key: string;
  /** The newest filing, which is the one a row leads with. Under the cause
   *  above the newest is very often the CORRECTED one, so newest first is the
   *  useful choice rather than an arbitrary one. */
  head: AnswerRowRead;
  /** The older filings of the same answer, newest first, and usually none. */
  repeats: AnswerRowRead[];
}

/** The identity two filings of one answer share. Joined with a newline because
 *  no field can contain one: the convention writes `lane:` and `question:` as
 *  single front matter lines, and a host field the core would put in an argv
 *  cannot hold a newline either, so nothing can forge the boundary between them.
 *
 *  THE HOST IS IN IT for the reason it is in {@link answerId}: two boxes may
 *  both hold a lane called `forge`, and collapsing their notes into one row
 *  would be this app claiming two machines said one thing. */
export function groupKey(row: AnswerRowRead): string {
  const answer = `${rowHost(row)}\n${row.lane}\n${row.question}`;
  const own = evalIdentity(row);
  return own === null ? answer : `${answer}\neval\n${own}`;
}



const evalIdentities = new WeakMap<AnswerRowRead, string | null>();
function evalIdentity(row: AnswerRowRead): string | null {
  if (typeof row.body !== 'string') return null;
  const held = evalIdentities.get(row);
  if (held !== undefined) return held;
  const form = rowEvalForm(row);
  const title = form === null ? null : form.title.trim();
  const own = title === null ? null : title !== '' ? `title\n${title}` : `file\n${row.file}`;
  evalIdentities.set(row, own);
  return own;
}



const evalForms = new WeakMap<AnswerRowRead, AskForm | null>();
export function rowEvalForm(row: AnswerRowRead): AskForm | null {
  if (typeof row.body !== 'string') return null;
  const held = evalForms.get(row);
  if (held !== undefined) return held;
  const form = answerAsk(row.body);
  const own = form !== null && isEvalForm(form) ? form : null;
  evalForms.set(row, own);
  return own;
}

/**
 * The rows, collapsed into one group per answer.
 *
 * ORDER IS THE ESTATE'S, TWICE OVER. The groups come out in the order their
 * newest filing appeared, and each group's filings keep the order they were
 * listed in. The core lists by the filesystem's own mtime, which the answers
 * convention never edits, so first seen is newest and this function sorts
 * nothing: a sort over a stamp an agent typed would be this app second-guessing
 * the one authority that cannot be typed wrong.
 */
export function answerGroups(rows: readonly AnswerRowRead[]): AnswerGroup[] {
  const out: AnswerGroup[] = [];
  const held = new Map<string, AnswerGroup>();
  for (const row of rows) {
    const key = groupKey(row);
    const group = held.get(key);
    if (group) {
      group.repeats.push(row);
      continue;
    }
    const fresh: AnswerGroup = { key, head: row, repeats: [] };
    held.set(key, fresh);
    out.push(fresh);
  }
  return out;
}

/** Every filing in one group, newest first. The head is a filing like any
 *  other; it is only the one the row leads with. */
export function groupFilings(group: AnswerGroup): AnswerRowRead[] {
  return [group.head, ...group.repeats];
}

/** THE ANSWER AS THE LISTING STANDS NOW, by its key, or the reading the caller
 *  last held when the listing no longer carries it. A reply lands after the
 *  paint that drew its card, so a filing that arrived meanwhile is in the
 *  listing's group and must leave with it; a sweep that came back absent, or
 *  without this host, proves nothing about the filings, so the held reading
 *  stands in. The one reading every tick of a sent reply takes: the inbox
 *  pane, the tray and the store's {@link tickAnswerGroup} all come here. */
export function currentGroup(
  rows: readonly AnswerRowRead[], key: string, known?: AnswerGroup,
): AnswerGroup | undefined {
  return answerGroups(rows).find((group) => group.key === key) ?? known;
}

/** Has he read this answer? EVERY filing has to be read, because a group that
 *  dropped off the list while one of its filings was still unread would be the
 *  collapse hiding an answer rather than tidying one. */
export function groupRead(marks: AnswerMarks, group: AnswerGroup): boolean {
  return groupFilings(group).every((row) => isRead(marks, row));
}



export function groupCleared(marks: AnswerMarks, group: AnswerGroup): boolean {
  return groupFilings(group).every((row) => isCleared(marks, row));
}

/** The groups he has not finished with, for exactly the rows a caller supplies.
 *  Agent row marks pass `laneRows`, so their figure belongs to one lane. */
export function unreadGroups(
  rows: readonly AnswerRowRead[],
  marks: AnswerMarks,
): AnswerGroup[] {
  const struck = struckAnswers(rows);
  return answerGroups(rows).filter((group) => !groupReadForCount(marks, group, struck));
}



export function groupStruck(
  group: AnswerGroup,
  struck: ReadonlySet<string>,
): boolean {
  return groupFilings(group).every((row) => struck.has(rowId(row)));
}



export function groupFinished(
  marks: AnswerMarks,
  group: AnswerGroup,
  struck: ReadonlySet<string>,
): boolean {
  return groupCleared(marks, group) || groupStruck(group, struck);
}



export function groupReadForCount(
  marks: AnswerMarks,
  group: AnswerGroup,
  struck: ReadonlySet<string>,
): boolean {
  return groupFilings(group).every((row) => isRead(marks, row) || struck.has(rowId(row)));
}



export function sweepMayTake(
  marks: AnswerMarks,
  group: AnswerGroup,
  struck: ReadonlySet<string>,
): boolean {
  if (!groupFilings(group).some(asksOperator)) return true;
  return groupReadForCount(marks, group, struck);
}



export type OvernightGroupItem =
  | { kind: 'group'; key: string; group: AnswerGroup }
  | {
    kind: 'overnight';
    key: string;
    address: LaneAddress;
    groups: AnswerGroup[];
    /** Set for the folded inbox's bundle of one agent's unread updates (lib/inboxBundle, 12 Nov 2026); absent for the
     *  overnight fold. */
    bundle?: 'updates';
  };

/** The hour on the Mac's own clock, so the overnight fold follows the person's night wherever they are. */
const operatorHourFormat = (): Intl.DateTimeFormat => new Intl.DateTimeFormat('en-GB', {
  timeZone: macZone(),
  hour: '2-digit',
  hourCycle: 'h23',
});


function filedAt(row: AnswerRowRead): number | null {
  const found = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?Z/.exec(row.file);
  if (!found) return null;
  const second = found[6] ? Number(found[6]) : 0;
  const at = Date.UTC(
    Number(found[1]), Number(found[2]) - 1, Number(found[3]),
    Number(found[4]), Number(found[5]), second,
  );
  return Number.isFinite(at) ? at : null;
}



export function rowArrivedAt(row: AnswerRowRead): number | null {
  return filedAt(row) ?? filingStampTime(row.asked);
}



function operatorHour(row: AnswerRowRead): number | null {
  const at = filedAt(row);
  if (at === null) return null;
  const part = operatorHourFormat().formatToParts(at).find((item) => item.type === 'hour');
  const hour = Number(part?.value);
  return Number.isInteger(hour) ? hour : null;
}

function filedOvernight(row: AnswerRowRead): boolean {
  const hour = operatorHour(row);
  return hour !== null && (hour >= 22 || hour < 7);
}

/** Does this note carry a decision or a question? These are never put inside
 *  the overnight fold. A question mark protects older untyped notes,
 *  `kind: decision` is the legacy spelling, and `type:` is the catalogue. */
function needsOwnRow(row: AnswerRowRead): boolean {
  if (row.question.includes('?')) return true;
  /* A NOTE WHOSE BODY DID NOT TRAVEL IS NOT KNOWN TO BE ROUTINE (a note over `ANSWERS_BODY_MAX` travels without its
   * body: an eval card of 8,260 bytes, filed at 00:24 (SAST) on 13 Oct 2026, was folded behind "Show 1 overnight
   * note"). What the listing carries outside the body is read first: a category of DECISION, EVAL or QUESTION stands
   * alone whatever the body. With no body and no such category the row stands alone as well, so the fold only ever
   * holds notes whose bytes were read and found routine. A row WITH a body is judged exactly as before. */
  if (typeof row.body !== 'string') {
    if (row.category === 'DECISION' || row.category === 'EVAL' || row.category === 'QUESTION') return true;
    return true;
  }
  const type = rowType(row);
  if (type === 'qa' || type === 'ask' || type === 'decision') return true;
  return declaredDecision(row.body);
}

function declaredDecision(body: string): boolean {
  for (const line of answerHeader(body).split('\n')) {
    if (headerValue(line, 'kind')?.trim().toLowerCase() === 'decision') return true;
  }
  return false;
}



function asksOperator(row: AnswerRowRead): boolean {
  if (typeof row.body === 'string') {
    if (declaredDecision(row.body)) return true;
    const type = rowType(row);
    if (type !== null) return type === 'qa' || type === 'ask' || type === 'decision';
  }
  return row.question.includes('?');
}

function groupNeedsOwnRow(group: AnswerGroup): boolean {
  return groupFilings(group).some(needsOwnRow);
}

/** Fold routine notes filed from 22:00 through 06:59 in Johannesburg, one fold
 *  per host-qualified lane. The estate's newest-first order is kept for the
 *  fold and every note inside it. Reading a note does not make the row jump out
 *  of its fold. Decisions and questions stay ordinary rows wherever they land. */
export function foldOvernightGroups(
  groups: readonly AnswerGroup[],
): OvernightGroupItem[] {
  const out: OvernightGroupItem[] = [];
  const held = new Map<string, Extract<OvernightGroupItem, { kind: 'overnight' }>>();
  for (const group of groups) {
    if (!filedOvernight(group.head) || groupNeedsOwnRow(group)) {
      out.push({ kind: 'group', key: group.key, group });
      continue;
    }
    const address = { host: rowHost(group.head), lane: group.head.lane };
    const addressKey = laneAddressKey(address);
    const seen = held.get(addressKey);
    if (seen) {
      seen.groups.push(group);
      continue;
    }
    const fresh: Extract<OvernightGroupItem, { kind: 'overnight' }> = {
      kind: 'overnight',
      key: `overnight:${addressKey}`,
      address,
      groups: [group],
    };
    held.set(addressKey, fresh);
    out.push(fresh);
  }
  return out;
}




/** What a note is, to a man deciding whether to look up. */
export type Notice =
  /** It answers something he asked. */
  | 'ask'
  /** It is waiting on him, whatever prompted it. */
  | 'blocked'
  /** It reports on an order he gave, and nothing in it needs him. */
  | 'report';



const ORDER_OPENERS: readonly string[] = [
  'add', 'apply', 'book', 'bring', 'build', 'carry', 'check', 'clean', 'clear',
  'confirm', 'continue', 'deliver', 'deploy', 'do', 'draft', 'finish', 'fix',
  'get', 'give', 'handle', 'keep', 'make', 'merge', 'move', 'polish', 'prepare',
  'push', 'rebuild', 'remove', 'report', 'reserve', 'roll', 'run', 'send', 'set',
  'ship', 'sort', 'start', 'stop', 'take', 'update', 'work', 'write',
];

/**
 * Is this question line an order he gave, rather than a question he asked?
 *
 * THE QUESTION MARK WINS OVER EVERYTHING. A line carrying one is a question
 * whatever verb it opens with, which is what keeps "Should a healthy account row
 * also show its five hour rollover time?" out of this bucket.
 */
export function questionIsOrder(question: string): boolean {
  if (question.includes('?')) return false;
  const first = /^[\s"'([]*([A-Za-z-]+)/.exec(question);
  if (!first) return false;
  return ORDER_OPENERS.includes(first[1].toLowerCase());
}

/**
 * What one filing is.
 *
 * BLOCKED IS READ OFF THE NOTE'S OWN BODY, through `lib/answerTimeline`, so a
 * lane that says it is stuck is heard whether it used the timeline marker or
 * the "Blocked on" bold point the estate has written for months. A row whose
 * body did not travel - a note over the core's size ceiling - is judged on its
 * question line alone, which is the honest answer rather than a read this
 * function has no way to make.
 */
/* ONE READING PER NOTE (perf round 1, 2026-09-24). Every rail mark, the top
 * bar and the inbox each ask this of every row, and the answer parses the whole
 * body, so one new note re-parsed every body once per surface. The answer
 * depends on the body and the question line alone, so it is kept against the
 * row and asked again only if either has changed. */
const noticeMemo = new WeakMap<AnswerRowRead, { body: string | undefined; frontMatter: string | undefined; question: string; notice: Notice }>();

export function rowNotice(row: AnswerRowRead): Notice {
  const kept = noticeMemo.get(row);
  if (kept && kept.body === row.body && kept.frontMatter === row.frontMatter && kept.question === row.question) return kept.notice;
  const notice = readRowNotice(row);
  noticeMemo.set(row, { body: row.body, frontMatter: row.frontMatter, question: row.question, notice });
  return notice;
}

function readRowNotice(row: AnswerRowRead): Notice {
  if (typeof row.body === 'string' && blocksOnHim(parseMarkdown(answerBody(row.body)))) {
    return 'blocked';
  }
  

  const head = rowHeadText(row);
  if (head !== null && answerDelivers(head).length > 0) return 'ask';
  

  if (isAsk(head ?? undefined)) return 'ask';
  return questionIsOrder(row.question) ? 'report' : 'ask';
}

/**
 * What one ANSWER is, across every filing of it.
 *
 * THE LOUDEST FILING RULES, because the group is one answer to him and a pile
 * that went quiet while one of its filings said BLOCKED would be the collapse
 * hiding the one sentence he needed. It is the same law `groupRead` keeps from
 * the other end.
 */
export function groupNotice(group: AnswerGroup): Notice {
  let notice: Notice = 'report';
  for (const row of groupFilings(group)) {
    const seen = rowNotice(row);
    if (seen === 'blocked') return 'blocked';
    if (seen === 'ask') notice = 'ask';
  }
  return notice;
}

/** May this answer interrupt him? */
export function notifies(group: AnswerGroup): boolean {
  return groupNotice(group) !== 'report';
}

/** The unread answers that are allowed to interrupt him. */
export function notifyingGroups(
  rows: readonly AnswerRowRead[],
  marks: AnswerMarks,
): AnswerGroup[] {
  return unreadGroups(rows, marks).filter(notifies);
}

/** The unread answers that are NOT: lanes reporting on his own orders. Listed,
 *  openable and counted in their own drawer; never on the badge. */
export function quietGroups(
  rows: readonly AnswerRowRead[],
  marks: AnswerMarks,
): AnswerGroup[] {
  return unreadGroups(rows, marks).filter((group) => !notifies(group));
}



export function notifyCount(
  rows: readonly AnswerRowRead[],
  marks: AnswerMarks,
): number {
  return inboxNewsCount(inboxNews(rows, marks));
}




/** One lane with new messages, as the dropdown draws it. */
export interface InboxLaneNews {
  /** An ordinary lane rollup, one protected decision or question, or one
   *  overnight lane fold. */
  kind: 'lane' | 'priority' | 'overnight';
  /** Stable inside one reading, including when one lane has more than one row. */
  key: string;
  /** The lane that filed them, which is also how the row finds the seat's own
   *  icon and the seat the row opens. */
  lane: string;
  /** The host-qualified lane this row opens. */
  address: LaneAddress;
  /** The newest message this lane has that is allowed to interrupt him. It is
   *  the one the row shows, because the dropdown is a notification list rather
   *  than a second inbox. */
  head: AnswerGroup;
  /** How many new messages this lane has, this one included. */
  n: number;
  

  groups: AnswerGroup[];
}

/**
 * WHAT THE ESTATE'S NEW MESSAGES ARE RIGHT NOW, or a named absence.
 *
 * `read` is the whole answer the mail icon and its dropdown draw from. `n` is
 * the total across `lanes` and can be zero, which is a PROVEN zero: the estate
 * answered and nothing is waiting. `unreadable` is the other thing entirely and
 * carries an app-owned reason.
 */
export type InboxRead =
  | { kind: 'read'; n: number; lanes: InboxLaneNews[] }
  | { kind: 'unreadable'; detail: string };

/** The reason an inbox reading gives before the first read of the estate has
 *  landed. It is a wait, not a failure, so the surfaces say it as one. */
export const INBOX_NOT_READ_YET = 'SIMUX has not read the estate yet';

/** THE ONE SENTENCE FOR AN INBOX THAT HAS NOTHING TO LIST YET (item 6 of the
 *  polish loop, 2026-09-25). The first read of the estate had not landed, and
 *  the drop and the mail icon said "Your messages can't be reached right now:
 *  DMUX has not read the estate yet." on every cold start, which calls a wait a
 *  failure. A wait reads as a wait; a real failure keeps its reason. */
export function inboxUnreadableSentence(detail: string): string {
  if (detail === INBOX_NOT_READ_YET) return 'Loading your messages.';
  return `Your messages can't be reached right now: ${detail}.`;
}

/** No lane is archived, which is what a caller that has not been told says.
 *  A frozen shared value so the default never allocates per render. */
const NO_ARCHIVED_LANES: ReadonlySet<string> = new Set<string>();

/** Build the notification rows once for the mail capsule, the drop and every
 *  rail badge. Routine daytime notes retain the existing lane rollup. A
 *  decision or question always stands alone. Each overnight lane
 *  fold contributes one to the number regardless of how many notes it holds. */
function inboxNews(rows: readonly AnswerRowRead[], marks: AnswerMarks): InboxLaneNews[] {
  const folded = foldOvernightGroups(notifyingGroups(rows, marks));
  const lanes: InboxLaneNews[] = [];
  const held = new Map<string, InboxLaneNews>();
  for (const item of folded) {
    if (item.kind === 'overnight') {
      const head = item.groups[0];
      lanes.push({
        kind: 'overnight',
        key: item.key,
        lane: item.address.lane,
        address: item.address,
        head,
        n: item.groups.length,
        groups: item.groups,
      });
      continue;
    }
    const group = item.group;
    const address = { host: rowHost(group.head), lane: group.head.lane };
    const addressKey = laneAddressKey(address);
    if (filedOvernight(group.head) && groupNeedsOwnRow(group)) {
      lanes.push({
        kind: 'priority',
        key: `priority:${rowId(group.head)}`,
        lane: address.lane,
        address,
        head: group,
        n: 1,
        groups: [group],
      });
      continue;
    }
    const seen = held.get(addressKey);
    if (seen) {
      seen.n += 1;
      seen.groups.push(group);
      continue;
    }
    const fresh: InboxLaneNews = {
      kind: 'lane',
      key: `lane:${addressKey}`,
      lane: address.lane,
      address,
      head: group,
      n: 1,
      groups: [group],
    };
    held.set(addressKey, fresh);
    lanes.push(fresh);
  }
  return lanes;
}

function inboxNewsCount(lanes: readonly InboxLaneNews[]): number {
  return lanes.reduce(
    (total, item) => total + (item.kind === 'overnight' ? 1 : item.n),
    0,
  );
}



export function inboxRead(
  feed: AnswersFeed,
  marks: AnswerMarks,
  archivedLanes: ReadonlySet<string> = NO_ARCHIVED_LANES,
): InboxRead {
  if (feed.kind === 'unread') {
    return { kind: 'unreadable', detail: INBOX_NOT_READ_YET };
  }
  if (feed.kind === 'absent') {
    return { kind: 'unreadable', detail: 'the message source did not answer' };
  }
  const rows = feed.rows.filter((row) => !archivedLanes.has(laneAddressKey({
    host: rowHost(row),
    lane: row.lane,
  })));
  const lanes = inboxNews(rows, marks);
  return { kind: 'read', n: inboxNewsCount(lanes), lanes };
}




/** Every filing id in these groups, for an arrival memory to hold. */
export function groupIds(groups: readonly AnswerGroup[]): string[] {
  return groups.flatMap((group) => groupFilings(group).map(rowId));
}

/** The ids in `now` that `seen` has never spoken for. Empty is the answer for a
 *  feed that brought nothing, which is why an absence cannot re-announce. */
export function arrivals(seen: ReadonlySet<string>, now: readonly string[]): string[] {
  return now.filter((id) => !seen.has(id));
}



export function unreadCount(
  rows: readonly AnswerRowRead[],
  marks: AnswerMarks,
): number {
  return unreadGroups(rows, marks).length;
}

/** The rows for one lane on one host, or all of them. A lane's rows are filed under every address its agent has had
 *  (lib/laneNames `agentAddresses`, 10 Nov 2026): a renamed agent's inbox lists the notes filed under its old address
 *  and its new one. */
export function laneRows(
  rows: readonly AnswerRowRead[],
  address: LaneAddress | null,
): AnswerRowRead[] {
  if (address === null) return [...rows];
  const names = agentAddresses(address.lane, address.host);
  return rows.filter((row) => rowHost(row) === address.host && (row.lane === address.lane || names.includes(row.lane)));
}

/** Every lane that has filed something, in the order it first appears, which is
 *  newest first because the rows are. */
export function lanesIn(rows: readonly AnswerRowRead[]): string[] {
  const seen: string[] = [];
  for (const row of rows) if (!seen.includes(row.lane)) seen.push(row.lane);
  return seen;
}

/** Every host-qualified lane in first-seen order. */
export function laneAddressesIn(rows: readonly AnswerRowRead[]): LaneAddress[] {
  const seen = new Set<string>();
  const addresses: LaneAddress[] = [];
  for (const row of rows) {
    const address = { host: rowHost(row), lane: row.lane };
    const key = laneAddressKey(address);
    if (seen.has(key)) continue;
    seen.add(key);
    addresses.push(address);
  }
  return addresses;
}

/** Today's UTC filing count for every estate or observed address. Zeroes stay
 *  visible because an absent lane must be visible as absent; the steward and
 *  DMUX agreed this on 2026-08-24. */
export function filedToday(
  rows: readonly AnswerRowRead[],
  estateAddresses: readonly LaneAddress[],
  now = Date.now(),
): { address: LaneAddress; count: number }[] {
  const stamp = new Date(now).toISOString().slice(0, 10).replaceAll('-', '');
  const counts = new Map<string, { address: LaneAddress; count: number }>();
  for (const address of estateAddresses) {
    counts.set(laneAddressKey(address), { address, count: 0 });
  }
  for (const row of rows) {
    const address = { host: rowHost(row), lane: row.lane };
    const key = laneAddressKey(address);
    const entry = counts.get(key) ?? { address, count: 0 };
    if (row.file.startsWith(stamp)) entry.count += 1;
    counts.set(key, entry);
  }
  return [...counts.values()].sort((a, b) =>
    b.count - a.count
    || a.address.lane.localeCompare(b.address.lane)
    || a.address.host.localeCompare(b.address.host));
}

/** The stamp part of an id, for the bound below: the FILE NAME, which is
 *  everything after the last slash. Read from the end rather than the front
 *  because a host word can carry slashes of its own (`ssh -i ~/.ssh/key
 *  user@box`) while a lane name and a file name cannot, so the last separator is
 *  the only one that reliably opens the stamp. */
function stampOf(id: string): string {
  const slash = id.lastIndexOf('/');
  return slash < 0 ? id : id.slice(slash + 1);
}



function boundMarks(marks: AnswerMarks, added?: string): AnswerMarks {
  const keys = Object.keys(marks);
  if (keys.length <= ANSWERS_READ_MAX) return marks;
  

  const room = added !== undefined && added in marks ? ANSWERS_READ_MAX - 1 : ANSWERS_READ_MAX;
  const rest = added === undefined ? keys : keys.filter((key) => key !== added);
  rest.sort((a, b) => stampOf(b).localeCompare(stampOf(a)));
  const kept: AnswerMarks = {};
  for (const key of rest.slice(0, room)) kept[key] = marks[key];
  if (added !== undefined && added in marks) kept[added] = marks[added];
  return kept;
}

/**
 * Mark one answer read, bounded.
 *
 * Pure, and the store's action is the only caller: the map goes to estate.json,
 * so the rule that decides what stays in it belongs beside the rule that names
 * it rather than inside a setter.
 *
 * A RAISE, NEVER A LOWER. An id already `read` is left alone; one already
 * `cleared` STAYS cleared, because opening a note he had finished with must not
 * quietly un-tick it. Only an `unread` id moves, up to `read`.
 */
export function markRead(marks: AnswerMarks, id: string): AnswerMarks {
  if (dispositionOf(marks, id) !== 'unread') return marks;
  return boundMarks({ ...marks, [id]: 'read' }, id);
}

/**
 * Mark one answer cleared, bounded, and `cleared` carries `read` inside it.
 *
 * This is the tick, and it lands the whole gesture in one value: a note he
 * dismisses off its question line without ever opening it goes straight to
 * `cleared`, which is why there is no separate write of a read mark the way the
 * two-map store needed. An id already `cleared` is left untouched.
 */
export function markCleared(marks: AnswerMarks, id: string): AnswerMarks {
  if (dispositionOf(marks, id) === 'cleared') return marks;
  return boundMarks({ ...marks, [id]: 'cleared' }, id);
}

/**
 * Put one answer back on the list: `cleared` steps down to `read`, and nothing
 * else moves.
 *
 * It is the tick's own inverse and nothing wider. Only a `cleared` id is
 * touched, and it lands on `read` rather than leaving the map, because the read
 * receipt stands, he has still read what he read, and unwriting it would put a
 * note he has seen back in bold. The map cannot grow here, so the bound is not
 * this function's concern.
 */
export function unclear(marks: AnswerMarks, id: string): AnswerMarks {
  if (dispositionOf(marks, id) !== 'cleared') return marks;
  return { ...marks, [id]: 'read' };
}

/* ==========================================================================
 * THE WIRE STAYS TWO MAPS, DECODED INTO ONE HERE
 * ==========================================================================
 *
 * estate.json keeps `answersRead` and `answersCleared` as separate boolean maps
 * (see `lib/persist`), and it keeps them on purpose. The file is read by older
 * builds and by the round trip's own tests, and a narrow codec at the boundary
 * buys the single in-memory disposition without a schema change every reader of
 * the file would have to learn. These three functions are that boundary:
 * {@link decodeMarks} in the read direction, {@link encodeRead} and
 * {@link encodeCleared} in the write direction.
 */

/**
 * The two on-disk maps, read into one disposition.
 *
 * CLEARED WINS, and this is where the old contradiction is finally closed. A
 * file that carried `cleared` without `read` for some id, whether hand edited or
 * left that way by a gap in the two-map build, decodes to a coherent `cleared`
 * disposition rather than the impossible state it names on disk. Every legacy
 * seed the persist reader applies still happens before this: `decodeMarks` reads
 * the two boolean maps it is handed and asks no questions about where they came
 * from.
 */
export function decodeMarks(
  read: Record<string, boolean>,
  cleared: Record<string, boolean>,
): AnswerMarks {
  const marks: AnswerMarks = {};
  for (const [id, v] of Object.entries(read)) if (v === true) marks[id] = 'read';
  for (const [id, v] of Object.entries(cleared)) if (v === true) marks[id] = 'cleared';
  return marks;
}

/** The read half of the wire: every note read OR cleared, since `cleared`
 *  carries `read`. This is what `answersRead` holds on disk, so an older build
 *  reading the file still sees a cleared note as one he has read. */
export function encodeRead(marks: AnswerMarks): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [id, d] of Object.entries(marks)) if (d === 'read' || d === 'cleared') out[id] = true;
  return out;
}

/** The cleared half of the wire: only the notes he has finished with. This is
 *  what `answersCleared` holds on disk. */
export function encodeCleared(marks: AnswerMarks): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [id, d] of Object.entries(marks)) if (d === 'cleared') out[id] = true;
  return out;
}

/**
 * THE NOTE'S OWN BODY: everything the lane wrote under the front matter.
 *
 * THE FRONT MATTER IS THE LISTING'S, and the listing already drew it. The
 * convention's shape is `---`, `lane:`, `asked:`, `question:`, `---`, and the
 * row above the expansion is built out of exactly those fields, so rendering
 * them again inside it would print the question twice and the lane three times.
 * What is left is the answer, which is what he opened the row to read.
 *
 * IT IS TAKEN OFF THE TOP AND NOWHERE ELSE. The block has to open on the file's
 * first line and close on the next `---` alone on a line; anything else is a
 * note without front matter and is returned whole, because a rule in the middle
 * of an answer is a rule in the middle of an answer.
 */

/** The front matter block, or empty when the note has none.
 *
 *  Shares {@link answerBody}'s reading exactly, including its refusal: an opener
 *  with no closer is NOT front matter, so this returns nothing rather than
 *  swallowing the note as a header. */


export { NO_SUMMARY_LINE };

export function rowLead(row: AnswerRowRead): string {
  const asked = rowWords(row.question.trim());
  if (asked !== '') return asked;
  if (typeof row.body !== 'string') return NO_SUMMARY_LINE;
  const first = answerBody(row.body)
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '');
  return first === undefined ? NO_SUMMARY_LINE : rowWords(first);
}

/** ONE ANSWER PER ROW OBJECT (speed wave 2, cards). Every word a row draws is a pure reading of the row's own bytes, and
 *  rows are never edited once listed, so a reading is held against the row object and made once, not on every render of
 *  every card (an inbox of 321 notes re-read them all on one note press). A refreshed listing brings new row objects,
 *  which are read fresh. */
export function readOncePerRow<T>(read: (row: AnswerRowRead) => T): (row: AnswerRowRead) => T {
  const held = new WeakMap<object, T>();
  return (row) => {
    if (held.has(row)) return held.get(row) as T;
    const value = read(row);
    held.set(row, value);
    return value;
  };
}



function rowWords(line: string): string {
  return line === '' ? '' : inlineSourceText(line).trim();
}

export { answerHeader } from './answerHeader';

/* The pure front matter readers live in lib/answerFields, below lib/ask, and are re-exported here unchanged. */
import {
  answerCategory, answerDelivers, answerKind, answerOptions, ANSWER_CATEGORIES, categoryValue, deliveryKind,
  headerValue, STATED_KINDS, topLevelValue,
  type AnswerCategory, type Delivery, type DeliveryKind, type StatedKind,
} from './answerFields';
import { macZone } from './macClock';
export {
  answerCategory, answerDelivers, answerKind, answerOptions, ANSWER_CATEGORIES, deliveryKind, STATED_KINDS,
};
export type { AnswerCategory, Delivery, DeliveryKind, StatedKind };


/** The destination lane named by a filed note, or null when its envelope does
 * not carry one. This reads the same top-level value the filer builds on. */
export function answerLane(text: string): string | null {
  for (const line of answerHeader(text).split('\n')) {
    const found = headerValue(line, 'lane');
    if (found) return found;
  }
  return null;
}



export function answerSupersedes(text: string): string | null {
  for (const line of answerHeader(text).split('\n')) {
    const found = headerValue(line, 'supersedes');
    if (found) return found;
  }
  return null;
}



export function supersedesList(value: string | null): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** The note a listed row replaces, by filename: the wire field first, then
 *  the preloaded body for a listing from a core that does not send the field.
 *  Null replaces nothing. */
export function rowSupersedes(row: AnswerRowRead): string | null {
  if (row.supersedes) return row.supersedes;
  if (typeof row.body === 'string') return answerSupersedes(row.body);
  return null;
}

/** The notes a row WITHDRAWS: `withdraws: <file>, <file>`, the same list form as `supersedes:`. A name counts only when
 *  the same row's supersedes line names it too (the caller reads both). Read off the body, or the front matter alone
 *  when the body did not travel; a row with neither withdraws nothing, which fails safe (his question stays). */
export function rowWithdraws(row: AnswerRowRead): string[] {
  const head = rowHeadText(row);
  if (head === null) return [];
  const named = new Set(supersedesList(rowSupersedes(row)));
  return supersedesList(topLevelValue(head, 'withdraws')).filter((name) => named.has(name));
}



function rowIsEvalNote(row: AnswerRowRead): boolean {
  if (rowCategory(row) === 'EVAL') return true;
  if (typeof row.body === 'string') return rowEvalForm(row) !== null;
  /* A note over the preload ceiling: its form is read off the front matter that came with its row. */
  const head = rowHeadText(row);
  return head !== null && isEvalForm(answerAsk(head));
}

/** Does this row wait on him in the app's terms (a question, a decision or an eval)? The same test as the inbox
 *  panel's Waiting on you (lib/inboxPanelLook rowWaitsOnHim), held here because that file imports this one. */
export function rowWaitsOnHimNow(row: AnswerRowRead): boolean {
  const category = rowCategory(row);
  return category === 'QUESTION' || category === 'DECISION' || category === 'EVAL' || rowIsEvalNote(row);
}

/** A note that STILL ASKS HIM, from the row alone: it asks a question or a decision (an eval does not: its answer is
 *  a verdict) and he has sent no reply. His tick is not known to a row, see {@link stillAsksHim}. */
export function rowStillAsksHim(row: AnswerRowRead): boolean {
  return (rowCategory(row) === 'QUESTION' || rowCategory(row) === 'DECISION') && !rowIsEvalNote(row)
    && row.reply === undefined;
}

/** The same test for a group, with his ticks: some filing still asks him and he has not ticked it. struckAnswers has
 *  no marks where it runs, so it uses {@link rowStillAsksHim} alone; a ticked note is finished and leaves his list
 *  either way, the difference is only that it is no longer drawn struck through. */
export function stillAsksHim(group: AnswerGroup, marks: AnswerMarks): boolean {
  return groupFilings(group).some((row) => rowStillAsksHim(row) && !isCleared(marks, row));
}


/** THE CUTOVER of the still-asks rule (ruling of 10 Nov 2026 18:18Z): the same instant as STILL_ASKS_SINCE in the
 *  server's note check (bin/answers-shape-check.py). The rule bites only a superseding note filed at or after it, so a
 *  note filed before the ruling keeps the verdict it had; without this the app would bring old struck questions back
 *  into his waiting list on the day he updates (145 older strikes measured on the real inbox on 11 Nov). */
export const STILL_ASKS_SINCE = '2026-11-10T18:18Z';

/** Does the still-asks rule bite for this superseding row? Its OWN filing stamp must be at or after the cutover. The
 *  stamp is read as the app reads every row's filing time: the row's `asked` through filingStampTime, else the
 *  `asked:` or `delivered:` front matter line (the server check anchors on those two lines). The file name's stamp is
 *  not used: it is the lane's clock at naming and the row's asked is what the rest of the app orders by. A stamp that
 *  cannot be read means no (strike as before, the safe side for an old note). */
function stillAsksBites(row: AnswerRowRead): boolean {
  const head = rowHeadText(row);
  const candidates = [row.asked ?? '', head === null ? '' : (topLevelValue(head, 'asked') ?? ''),
    head === null ? '' : (topLevelValue(head, 'delivered') ?? '')];
  let at: number | null = null;
  for (const one of candidates) { at = filingStampTime(one); if (at !== null) break; }
  const since = filingStampTime(STILL_ASKS_SINCE);
  return at !== null && since !== null && at >= since;
}



export function struckAnswers(rows: readonly AnswerRowRead[]): Set<string> {
  /* ONE SET PER ROWS ARRAY (speed wave 2, cards): the listing's array is replaced, never edited, and a caller only reads
   * the set, so every reader of one listing shares the one pass. */
  const held = STRUCK_OF.get(rows);
  if (held) return held;
  const out = new Set<string>();
  /* A REPORT NEVER STRIKES A NOTE THAT STILL ASKS HIM (ruling of 10 Nov 2026 18:18Z, task 595). Built only when a
   * supersedes line exists: the listed rows by id, to look a target up. */
  let byId: Map<string, AnswerRowRead> | null = null;
  for (const row of rows) {
    const targets = supersedesList(rowSupersedes(row));
    if (targets.length === 0) continue;
    const bites = stillAsksBites(row);
    /* The two cases that strike as before: the superseding note itself asks him (a card replacing a card, his question
     * lives on under the new card), and the names it withdraws in its own words. */
    const carriesQuestion = rowWaitsOnHimNow(row);
    const withdrawn = carriesQuestion ? [] : rowWithdraws(row);
    for (const target of targets) {
      if (target === row.file) continue;
      const id = answerId(row.lane, target, rowHost(row));
      if (bites && !carriesQuestion && !withdrawn.includes(target)) {
        if (byId === null) byId = new Map(rows.map((one) => [rowId(one), one]));
        const named = byId.get(id);
        if (named !== undefined && rowStillAsksHim(named)) continue;
      }
      out.add(id);
    }
  }
  STRUCK_OF.set(rows, out);
  return out;
}
const STRUCK_OF = new WeakMap<readonly AnswerRowRead[], Set<string>>();


export function answerBody(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[0]?.trim() !== '---') return text;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '---') return lines.slice(i + 1).join('\n').replace(/^\n+/, '');
  }
  /* An opener with no closer is not front matter this reader can take off: the
   * whole file is the answer, and showing it whole beats showing nothing. */
  return text;
}



export type AnswerType =
  | 'statement' | 'bullets' | 'qa' | 'decision' | 'reading' | 'list' | 'ask';

const TYPES: readonly AnswerType[] = [
  'statement', 'bullets', 'qa', 'decision', 'reading', 'list', 'ask',
];

/** The catalogue type a note declares, or null for a note that declares none
 *  and for a word this app does not know. */
export function answerType(text: string): AnswerType | null {
  for (const line of answerHeader(text).split('\n')) {
    const found = headerValue(line, 'type');
    if (!found) continue;
    const word = found.trim().toLowerCase();
    return (TYPES as readonly string[]).includes(word) ? word as AnswerType : null;
  }
  return null;
}

/** The explicit question a note filed, or null when it filed no ask. */
export function answerQuestion(text: string): string | null {
  for (const line of answerHeader(text).split('\n')) {
    const found = headerValue(line, 'question');
    if (found) return found.trim();
  }
  return null;
}

/** The type of a listed row, off its own bytes. A row whose body did not travel
 *  has no type here, which is the honest answer: the type is in the file. */
export function rowType(row: AnswerRowRead): AnswerType | null {
  return typeof row.body === 'string' ? answerType(row.body) : null;
}

/**
 * THE TYPES WHOSE OWN QUESTION IS THEIR HEADLINE, and the one reader of that
 * rule so no surface can answer it differently.
 *
 * `qa` and `ask` are the two shapes a lane files when it needs an answer from
 * him, and the question is the whole of what such a note is for. The estate's
 * checker refused an ask carrying `delivers:` until 2026-09-16, so only a `qa`
 * note ever reached the delivers reading and gating on `qa` alone was enough.
 * From that morning an ask may carry up to four doors and lanes are told to put
 * their links there rather than inline in the body, which walked the first
 * delivers label straight into the slot his question stands in. A link's name
 * never replaces the question it answers.
 */
export function typeAsksHim(type: AnswerType | null): boolean {
  return type === 'qa' || type === 'ask';
}

/** The explicit ask of a row that leads with its question, or null when
 *  today's fallback should lead. */
export function rowQaQuestion(row: AnswerRowRead): string | null {
  return typeAsksHim(rowType(row)) && typeof row.body === 'string'
    ? answerQuestion(row.body)
    : null;
}




export const ANSWER_PILLS = [
  'DECISION', 'EVAL', 'QUESTION', 'NEWS', 'RECOMMENDATION', 'ALERT',
] as const;

export type AnswerPill = typeof ANSWER_PILLS[number];


/* THE UPDATE CLASS DRAWS NO PILL (audit cut 6, 4 Oct 2026). UPDATE, SHIP,
 * DIGEST, FINDING and STATUS all wore "UPDATE", which was 184 of 302 notes, so
 * a pill said nothing. They keep their category, their filter and every count;
 * only the pill goes. */
const CATEGORY_PILLS: Readonly<Record<AnswerCategory, AnswerPill | null>> = {
  DECISION: 'DECISION',
  EVAL: 'EVAL',
  QUESTION: 'QUESTION',
  UPDATE: null,
  NEWS: 'NEWS',
  RECOMMENDATION: 'RECOMMENDATION',
  ALERT: 'ALERT',
  SHIP: null,
  DIGEST: null,
  FINDING: null,
  STATUS: null,
};

/** The title pill for a category, or null for the update class, which draws
 *  none. Internal derivation stays intact. */
export function answerPill(category: AnswerCategory): AnswerPill | null {
  return CATEGORY_PILLS[category];
}




/** The category of a listed row, including filename and lane rules. A row
 *  whose body stayed home is read off the front matter that came with it. */
export const rowCategory = readOncePerRow((row: AnswerRowRead): AnswerCategory => {
  return row.category ?? answerCategory(rowHeadText(row) ?? '', row.file, row.lane);
});




/** True when the note carries a top level `moot:` line with a reason, the
 *  mark answers-retire.sh reads (the answer is no longer needed). */
export function answerMoot(text: string): boolean {
  const moot = topLevelValue(text, 'moot');
  return moot !== null && moot !== '';
}

/** THE ONE QUESTION A NOTE OFFERS HIM, or null.
 *
 *  Kept only when it is a question (it ends in "?") and the note is not a
 *  decision or a question card, because the canon says their recommendation
 *  already is the offer. "Question card" is the checker's own reading: the
 *  type `qa` or `ask`, or a category that makes the note a DECISION or a
 *  QUESTION, so a note the checker would refuse an offer on never draws one
 *  here either. */
export function answerOffer(text: string, category?: AnswerCategory): string | null {
  const offer = topLevelValue(text, 'offer');
  /* A MOOT NOTE OFFERS NOTHING: its own `moot:` line says why his answer is no
   * longer needed, and the reply API refuses a reply to it, so a Yes would
   * only bounce. */
  if (answerMoot(text)) return null;
  if (offer === null || offer === '' || !offer.endsWith('?')) return null;
  const type = answerType(text);
  if (type === 'decision' || typeAsksHim(type)) return null;
  const card = category ?? answerCategory(text);
  if (card === 'DECISION' || card === 'QUESTION') return null;
  return offer;
}

/** True only for `important: true`, bare or quoted, in any case the checker
 *  admits. "yes", 1, an empty value and everything else read as false. */
export function answerImportant(text: string): boolean {
  return topLevelValue(text, 'important')?.toLowerCase() === 'true';
}



export function answerDefault(text: string, options: number): number | null {
  const said = topLevelValue(text, 'default');
  if (said === null || !/^\d+$/.test(said)) return null;
  const number = Number(said);
  return number >= 1 && number <= options ? number - 1 : null;
}

/** THE DECISION'S DEADLINE, `deadline: 2026-10-15T13:00Z`, as epoch ms, or
 *  null. Only a full UTC stamp in the filing convention counts: a bare date
 *  names no hour, so it is no deadline, and nothing here ever throws. */
export function answerDeadline(text: string): number | null {
  const said = topLevelValue(text, 'deadline');
  if (said === null || !said.includes('T')) return null;
  return filingStampTime(said);
}

/** WHEN THE AGENT TOOK THE DEFAULT, `defaulted: 2026-10-15T13:00:12Z`, as
 *  epoch ms, or null. Only `dmux-inbox due` writes the line, once, when the
 *  deadline passed with no answer, and the checker refuses it in a note, so
 *  this is the one record the card may say "the agent took" on. */
export function answerDefaultTaken(text: string): number | null {
  const said = topLevelValue(text, 'defaulted');
  if (said === null || !said.includes('T')) return null;
  return filingStampTime(said);
}

/** The offer of a listed row, off its own bytes. A row whose body did not
 *  travel has none here; the open note reads it when the body lands. */
export function rowOffer(row: AnswerRowRead): string | null {
  return typeof row.body === 'string' ? answerOffer(row.body, rowCategory(row)) : null;
}

/** WHETHER A HELPER FILED IT (the folded project's inbox, 12 Nov 2026: "From Site, by its helper"): a note says so at
 *  column zero, `helper: true` or the helper's own name. Absent, empty, `false` or `no` read as its agent's own note. No
 *  note carries the key yet; a helper files under its agent's lane, and this is the one place that reads it. */
export function rowByHelper(row: Pick<AnswerRowRead, 'body' | 'frontMatter'>): boolean {
  const head = rowHeadText(row);
  if (head === null) return false;
  const said = topLevelValue(head, 'helper')?.trim().toLowerCase() ?? '';
  return said !== '' && said !== 'false' && said !== 'no';
}

/** Whether a listed row is marked important, off its own bytes. */
export function rowImportant(row: AnswerRowRead): boolean {
  return typeof row.body === 'string' && answerImportant(row.body);
}

/** WHETHER HIS NEWEST REPLY TO A NOTE WAS A YES, read off the reply file the
 *  listing carries (`row.reply`). The front matter is taken off the way
 *  lib/ask's readSentReply takes it off, and only a body that is the one word
 *  yes counts, so a reply he typed in other words never draws as a yes he did
 *  not give. */
export function replySaidYes(reply: string | undefined): boolean {
  if (typeof reply !== 'string') return false;
  const text = reply.replace(/\r\n/g, '\n');
  let body = text;
  if (text.startsWith('---\n')) {
    const close = text.indexOf('\n---\n', 3);
    if (close < 0) return false;
    body = text.slice(close + 5);
  }
  return /^yes[.!]?$/i.test(body.trim());
}


/** The explicit decision options on a listed row, or none. */
export function rowOptions(row: AnswerRowRead): string[] {
  return typeof row.body === 'string' ? answerOptions(row.body) : [];
}

/** The default of a listed row, off its own bytes, or null when the body did
 *  not travel (the open note reads it when the body lands). */
export function rowDefault(row: AnswerRowRead): number | null {
  return typeof row.body === 'string' ? answerDefault(row.body, answerOptions(row.body).length) : null;
}

/** The deadline of a listed row, off its own bytes, or null. */
export function rowDeadline(row: AnswerRowRead): number | null {
  return typeof row.body === 'string' ? answerDeadline(row.body) : null;
}

/** When the agent took a listed row's default, off its own bytes, or null. */
export function rowDefaultTaken(row: AnswerRowRead): number | null {
  return typeof row.body === 'string' ? answerDefaultTaken(row.body) : null;
}



export function headlineDelivery(text: string): Delivery | null {
  return answerDelivers(text).find((d) => d.label !== null && d.label.trim() !== '') ?? null;
}

/** The same reading for a listed row, or null when the body did not travel. */
export function rowHeadlineDelivery(row: AnswerRowRead): Delivery | null {
  return typeof row.body === 'string' ? headlineDelivery(row.body) : null;
}

/**
 * THE ONE LINE A ROW LEADS WITH, on both surfaces.
 *
 * A note that asks him leads with its question. A delivery leads with its
 * lead sentence, and with its first delivers label only when it has no lead
 * sentence at all (audit cut 9, 2026-10-04; see {@link headlineDelivery}).
 * Everything else leads with {@link rowLead}. This is the reading that keeps
 * the pane and the dropdown from drawing two different headlines for one note.
 */
export function rowHeadline(row: AnswerRowRead): string {
  const question = rowWords(rowQaQuestion(row) ?? '');
  if (question) return question;
  const promoted = rowHeadlineDelivery(row);
  const label = rowWords(promoted?.label?.trim() ?? '');
  if (label === '') return rowLead(row);
  return rowLeadSentence(row) ?? label;
}

/**
 * THE QUESTION A ROW REALLY CARRIES, in its own words, or '' when it carries
 * none.
 *
 * A DELIVERY HAS NO QUESTION: `delivered:` replaces `asked:` and `question:`.
 * The core's listing fills the row's question slot anyway, with the first
 * delivers label or, failing that, the note's first body line (lib.rs, the
 * listing's `question=label` fallback), because the slot used to be the
 * row's heading. That fill is a heading, not an ask, so it is never drawn as
 * the line under the lead (audit cut 9, 2026-10-04). Read off the note's own
 * header when the body travelled; a row whose body did not travel keeps its
 * slot, which is all this side has of it.
 */
const rowAsked = readOncePerRow((row: AnswerRowRead): string => {
  const own = rowQaQuestion(row);
  if (own !== null) return rowWords(own);
  if (typeof row.body === 'string' && answerQuestion(row.body) === null
    && /^delivers:[ \t]*$/m.test(answerHeader(row.body))) return '';
  return rowWords(row.question.trim());
});

/** The subline one promoted delivery is worth, or null.
 *
 *  NULL WHEN IT WOULD REPEAT SOMETHING ALREADY ON SCREEN, which is the whole
 *  law of this round: a detail equal to the label says nothing twice as loudly,
 *  and a detail that IS the delivery's path is already drawn as the door. */
export function deliverySubline(promoted: Delivery | null): string | null {
  const detail = rowWords(promoted?.detail?.trim() ?? '');
  if (!promoted || detail === '') return null;
  if (detail === rowWords(promoted.label?.trim() ?? '')) return null;
  return detail === deliveryPath(promoted) ? null : detail;
}

/** THE DELIVERY WHOSE LABEL THE ROW ACTUALLY LEADS WITH, or null.
 *
 *  Since audit cut 9 (2026-10-04) that is only a note with no lead sentence,
 *  whose first labelled delivery names the row: the pane draws that label once,
 *  as the headline, and keeps its detail in the attached list. With the lead
 *  sentence leading, no delivery is promoted and each is listed under its own
 *  label. Read against the headline the row drew, so the pane never treats a
 *  label as said when the row did not show it. */
export function leadingDelivery(delivers: readonly Delivery[], headline: string): Delivery | null {
  const first = delivers.find((d) => d.label !== null && d.label.trim() !== '') ?? null;
  const label = rowWords(first?.label?.trim() ?? '');
  return first !== null && label !== '' && label === unmarkCut(headline).trim() ? first : null;
}






function leadLine(line: string): string {
  return line.trim();
}

const BULLET_LINE = /^\s*[-*+]\s+(.*)$/;

/** THE NOTE'S LEAD SENTENCE: the first non empty body line before the first
 *  bullet, whole, or null when the note opens on its bullets
 *  or carries no body at all. Headings are stepped over rather than read, so a
 *  note that titles itself still finds its own answer. */
export function answerLeadSentence(text: string): string | null {
  for (const raw of answerBody(text).split('\n')) {
    const line = raw.trim();
    if (line === '') continue;
    if (line.startsWith('#')) continue;
    if (BULLET_LINE.test(line)) return null;
    /* THE WORDS FIRST, THE SENTENCE SECOND. The bullet and heading tests above
     * read the RAW line because they are about markdown structure; the sentence
     * is about what he reads, so the inline source is resolved before it is
     * cut. */
    const said = leadLine(rowWords(line));
    return said === '' ? null : said;
  }
  return null;
}

/** The note's first bullet, without its marker, or null when it has none. */
export function answerFirstBullet(text: string): string | null {
  for (const raw of answerBody(text).split('\n')) {
    const found = raw.match(BULLET_LINE);
    const said = found === null ? undefined : rowWords(found[1].trim());
    if (said !== undefined && said !== '') return said;
  }
  return null;
}

/** The same two readings for a listed row. A row whose body did not travel has
 *  neither, which is the honest answer rather than an invented line. */
export const rowLeadSentence = readOncePerRow((row: AnswerRowRead): string | null => {
  return typeof row.body === 'string' ? answerLeadSentence(row.body) : null;
});

export const rowFirstBullet = readOncePerRow((row: AnswerRowRead): string | null => {
  return typeof row.body === 'string' ? answerFirstBullet(row.body) : null;
});



export const rowAnswerHeadline = readOncePerRow((row: AnswerRowRead): string => {
  return rowLeadSentence(row) ?? rowHeadline(row);
});

/** THE SUBHEADLINE BENEATH IT: the ask this note answers when the answer is the
 *  headline, the note's first bullet when it is not, and the lane beside
 *  either. Never the same sentence twice: a note whose ask and answer resolve
 *  to one line shows the lane alone rather than saying it again. */
export const rowAnswerSubheadline = readOncePerRow((row: AnswerRowRead): string => {
  const headline = rowAnswerHeadline(row).trim();
  const lead = rowLeadSentence(row);
  /* THE ASK THIS ANSWER ANSWERS, in the note's own words. A note that leads
   * with its question, which is `qa` and `ask`, carries the full ask in its
   * body; every other note carries the compressed one the listing relays. */
  const asked = rowAsked(row) || null;
  const said = lead ? (asked ?? '') : (rowFirstBullet(row) ?? '');
  /* NEVER THE SAME SENTENCE TWICE. A note whose ask and answer come out as one
   * line, which is what a delivery does, shows the lane alone rather than
   * saying the headline again one size smaller. */
  /* THE MARK IS NOT PART OF THE SENTENCE, so the never-twice test reads past
   * it on both sides: a headline cut at its first sentence is still the same
   * line as the ask it answers, and marking it must not make the row start
   * saying that line twice. */
  const detail = said === '' || unmarkCut(said) === unmarkCut(headline)
    || said === NO_SUMMARY_LINE ? '' : said;
  

  return detail;
});

/** A distinct question paired with an answer, in the existing muted line. */
export const rowQuestionLine = readOncePerRow((row: AnswerRowRead): string | null => {
  const asked = rowAsked(row);
  const normalized = (text: string) => unmarkCut(text).replace(/[.!?]+$/, '');
  if (!rowLeadSentence(row) || !asked || asked === NO_SUMMARY_LINE
    || normalized(asked) === normalized(rowAnswerHeadline(row))) return null;
  return rowAnswerSubheadline(row);
});



export function remainingDelivers(delivers: readonly Delivery[], promoted: Delivery | null): Delivery[] {
  return delivers.filter((d) => d !== promoted || deliveryPath(d) !== null || d.href !== null);
}

/**
 * WHICH OPTION THE RECOMMENDATION NAMES, as an index, or null.
 *
 * The catalogue's decision type closes with a line that begins "I recommend",
 * and the estate writes that line in WORDS: "I recommend the third, because
 * last night two of your three largest rows were one word from vanishing."
 * So the mark beside the option is read out of his own sentence rather than out
 * of a field the convention does not have.
 *
 * A LINE THIS READER CANNOT PLACE MARKS NOTHING, which is the safe direction: an
 * unmarked pick list is a list, and a mark on the wrong option would be this app
 * inventing a decision.
 */
const ORDINALS: readonly string[] = ['first', 'second', 'third', 'fourth'];

export function recommendedOption(options: number, line: string): number | null {
  const said = line.toLowerCase();
  if (!said.startsWith('i recommend')) return null;
  if (/\bthe last\b/.test(said)) return options > 0 ? options - 1 : null;
  for (let i = 0; i < ORDINALS.length; i += 1) {
    if (new RegExp(`\\bthe ${ORDINALS[i]}\\b`).test(said)) return i < options ? i : null;
  }
  return null;
}

/** Whether a line is the decision's closing recommendation. */
export function isRecommendation(line: string): boolean {
  return line.trim().toLowerCase().startsWith('i recommend');
}

/**
 * THE FILE A LIST ITEM POINTS AT, or null.
 *
 * The catalogue's list type is "for names, paths and figures", and a long set
 * "points at a file". A path written into a sentence is openable and is not
 * distinguishable from a path being talked about, so the pointer is drawn as a
 * DOOR only when the reader can be sure: an absolute estate path or a home
 * relative one, ending in a name with an extension.
 *
 * A markdown link is already a door through the pane's own inline drawing and
 * is deliberately not matched here, so one path can never grow two doors.
 */
const PATH_IN_TEXT = /(^|[\s(])((?:\/|~\/)[A-Za-z0-9._~/-]*\/[A-Za-z0-9._-]+\.[A-Za-z0-9]{1,8})(?=$|[\s,;.)])/;

export function pathPointedAt(said: string): string | null {
  const found = PATH_IN_TEXT.exec(said);
  return found ? found[2] : null;
}






export type AnswerFaultMarks = Record<string, boolean>;

/** How many cleared marks are kept. The strip itself is capped at fifty rows
 *  per listing; this is a memory of everything he has ever put away, so it is
 *  bounded here the way {@link ANSWERS_READ_MAX} bounds the read receipts. */
export const FAULTS_CLEARED_MAX = 200;

/**
 * The identity of one fault, for the purpose of clearing it.
 *
 * FOUR PARTS AND A SEPARATOR THAT CANNOT APPEAR IN THEM. The host is an ssh
 * target, the lane is a directory name, the file is a file name and the stamp
 * is digits; the newline separates them because none of the four can hold one,
 * so no two different faults can build the same key by accident.
 *
 * A fault with no file has no such identity and takes its sentence instead, on
 * its own line under a marker that a file name can never produce.
 */
export function faultKey(fault: AnswerFault): string {
  if (!fault.file) return `said\n${fault.sentence}`;
  const host = fault.kind === 'file' ? fault.target.host : fault.host ?? '';
  return ['file', host, fault.lane ?? '', fault.file, fault.stamp ?? ''].join('\n');
}

/** Has he cleared this one? `=== true` and never a truthiness read: this
 *  decides whether a message is drawn at all, so a string or a number arriving
 *  in the slot from a hand edited estate file must read as no. */
export function faultCleared(marks: AnswerFaultMarks, fault: AnswerFault): boolean {
  return marks[faultKey(fault)] === true;
}

/**
 * The bound, applied to the one map.
 *
 * THE NEWEST CLEARS SURVIVE, by insertion order, which JavaScript keeps for
 * string keys. There is no time in a key to sort on and inventing one would be
 * this app writing down a date nobody established, so what is dropped is what
 * he cleared longest ago. A dropped mark puts its row back, which is the right
 * direction for the one surface built so nothing goes missing quietly.
 */
function boundFaults(marks: AnswerFaultMarks): AnswerFaultMarks {
  const keys = Object.keys(marks);
  if (keys.length <= FAULTS_CLEARED_MAX) return marks;
  const kept: AnswerFaultMarks = {};
  for (const key of keys.slice(keys.length - FAULTS_CLEARED_MAX)) kept[key] = marks[key];
  return kept;
}

/** Put one fault away. Pure, and the store's action is the only caller: the map
 *  goes to estate.json, so the rule that bounds it belongs beside the rule that
 *  names it rather than inside a setter. A fault already cleared is left
 *  untouched, so re-clearing one cannot move it to the front of the bound. */
export function clearFault(marks: AnswerFaultMarks, fault: AnswerFault): AnswerFaultMarks {
  const key = faultKey(fault);
  if (marks[key] === true) return marks;
  return boundFaults({ ...marks, [key]: true });
}

/** Put the whole strip away, in one gesture and one write. It is CLEAR ALL, and
 *  it clears exactly the faults it was handed: the list in front of him, never
 *  a list the surface could not see. */
export function clearFaults(
  marks: AnswerFaultMarks,
  faults: readonly AnswerFault[],
): AnswerFaultMarks {
  let out = marks;
  let grew = false;
  for (const fault of faults) {
    const key = faultKey(fault);
    if (out[key] === true) continue;
    if (!grew) { out = { ...out }; grew = true; }
    out[key] = true;
  }
  return grew ? boundFaults(out) : marks;
}

/** The faults still standing: the listing's own list, minus what he has put
 *  away. Order is the listing's, untouched. */
export function liveFaults(
  faults: readonly AnswerFault[],
  marks: AnswerFaultMarks,
): AnswerFault[] {
  return faults.filter((fault) => !faultCleared(marks, fault));
}



/** Two readings of plain data are the same reading. Arrays and objects compare
 *  member by member; anything else by `Object.is`. */
function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    if (a.length !== other.length) return false;
    for (let i = 0; i < a.length; i += 1) if (!sameData(a[i], other[i])) return false;
    return true;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(right, key) || !sameData(left[key], right[key])) return false;
  }
  return true;
}

/**
 * DID THE ESTATE SAY ANYTHING NEW? (perf round 1, 2026-09-24.)
 *
 * The sweep lands a freshly decoded feed every tick, so an estate that filed
 * nothing since the last one still arrived as a new object, and every surface
 * that reads the answers (the whole inbox, every rail mark, the top bar)
 * re-rendered for it: measured at 481 component renders for one unchanged tick
 * with 300 notes and the inbox open. `setAnswers` keeps the feed it already has
 * when this answers true, so an unchanged tick draws nothing.
 */
export function sameAnswersFeed(a: AnswersFeed, b: AnswersFeed): boolean {
  return sameData(a, b);
}

export function pruneFaults(marks: AnswerFaultMarks, feed: AnswersFeed): AnswerFaultMarks {
  if (feed.kind !== 'read') return marks;
  const keys = Object.keys(marks);
  if (keys.length === 0) return marks;
  const live = new Set(feed.refused.map(faultKey));
  const kept: AnswerFaultMarks = {};
  let dropped = false;
  for (const key of keys) {
    if (live.has(key)) kept[key] = marks[key];
    else dropped = true;
  }
  return dropped ? kept : marks;
}

/** What the footer strip holds, as a SHAPE rather than as a list of lines.
 *  The three are mutually exclusive by construction, which is the point: the
 *  pane branches on the kind and can never draw a mark beside a sentence. */
export type AnswersFooterRead =
  | { kind: 'none' }
  | { kind: 'sentence'; text: string }
  /* `lastRead` is the stand in's "Last read HH:MM (SAST)" line, present only
   * when the list is a stand in that also carries refusals. */
  | { kind: 'faults'; faults: readonly AnswerFault[]; more: boolean; lastRead?: string };



export function answersFooter(
  feed: AnswersFeed,
  /** What he has already put away. The default is nothing cleared, which is
   *  what a feed read in a test means and what the app meant before the strip
   *  could be cleared at all. */
  cleared: AnswerFaultMarks = {},
): AnswersFooterRead {
  if (feed.kind === 'unread') {
    return { kind: 'sentence', text: 'Still loading your messages.' };
  }
  if (feed.kind === 'absent') {
    return { kind: 'sentence', text: "Your messages can't be reached right now." };
  }
  /* THE CLEARED ONES ARE TAKEN OFF HERE AND NOWHERE ELSE, which is what keeps
   * the mark, the sheet and the pane's own "is there a footer at all" from ever
   * disagreeing: all three read this one shape. A strip he has emptied is
   * `none`, so the mark disappears at nought and the pane closes the sheet
   * behind it. */
  const faults = liveFaults(feed.refused, cleared);
  

  const lastRead = feed.lastRead === undefined ? undefined : lastReadLine(feed.lastRead);
  if (faults.length === 0) {
    return lastRead === undefined ? { kind: 'none' } : { kind: 'sentence', text: lastRead };
  }
  /* AND `more` SURVIVES A CLEAR, because it is a fact about the LISTING and not
   * about the list: the core's cap swallowed refusals it could not relay, and
   * clearing the ones that did arrive does not make the swallowed ones exist. */
  const read: AnswersFooterRead = { kind: 'faults', faults, more: feed.refusedMore === true };
  if (lastRead !== undefined) read.lastRead = lastRead;
  return read;
}

/** Is this fault a WHOLE MACHINE that could not be reached, rather than one
 *  message? Read off the field `mergeAnswers` sets, never off the sentence. */
export function isHostAbsence(fault: AnswerFault): boolean {
  return fault.kind === 'notice' && fault.unreachable === true;
}

/** What the strip's one mark says and counts. */
export interface FaultMarkRead {
  /** The heading: one plain sentence, the mark's name and its hover. */
  heading: string;
  /** Messages that can't be shown: every fault that is not a machine. */
  messages: number;
  /** Machines that can't be reached: every host absence. */
  machines: number;
  /** The badge's number: every row the list behind the mark draws. */
  count: number;
  /** The badge's `+`: the core's cap swallowed more MESSAGES, so it is never
   *  drawn over machines alone. */
  countMore: boolean;
}



export function faultMarkRead(read: { faults: readonly AnswerFault[]; more: boolean }): FaultMarkRead {
  const absent = read.faults.filter(isHostAbsence);
  const machines = absent.length;
  const messages = read.faults.length - machines;
  const countMore = read.more && messages > 0;
  const messageClause = countMore
    ? `${messages} or more messages can't be shown`
    : messages === 1 ? "One message can't be shown" : `${messages} messages can't be shown`;
  let heading: string;
  if (machines === 0) heading = `${messageClause}.`;
  else if (messages === 0) {
    heading = machines === 1
      ? absent[0].sentence
      : `Messages on ${machines} machines can't be reached right now.`;
  } else {
    const machineClause = machines === 1
      ? "one machine can't be reached right now"
      : `${machines} machines can't be reached right now`;
    heading = `${messageClause}, and ${machineClause}.`;
  }
  return { heading, messages, machines, count: read.faults.length, countMore };
}

/** How many filed messages this lane's inbox is NOT showing him, so a narrow
 *  inbox never reads as an empty estate. It is a count and not a sentence
 *  because it lands ON the control that undoes the filter (the ALL MESSAGES
 *  door) rather than in a paragraph below the list. Zero on the estate view,
 *  which is the only condition under which that door does not render. */
export function hiddenElsewhere(feed: AnswersFeed, address: LaneAddress | null): number {
  if (address === null || feed.kind !== 'read') return 0;
  return feed.rows.length - laneRows(feed.rows, address).length;
}

/** One clause, drawn as a sentence: a capital at the front and a full stop at
 *  the end. It REWRITES NO WORDS and matches no phrases, so a clause the core
 *  edits tomorrow still comes out punctuated; it exists so the estate's
 *  punctuation law is one tested function rather than a habit spread over
 *  every surface that draws a reason. */
export function reasonSentence(reason: string): string {
  const text = reason.trim();
  if (text === '') return text;
  const opened = text[0].toUpperCase() + text.slice(1);
  return /[.!?]$/.test(opened) ? opened : `${opened}.`;
}

/** One row off the wire, or null. Field by field and strict, the same rule
 *  `lib/laneGeometry` keeps for its clients: a row this side cannot read is a
 *  row it must not draw, because a half read answer in an inbox is exactly the
 *  lost-in-the-scroll failure with a nicer frame around it. */
export function readRow(v: unknown): AnswerRowRead | null {
  const r = v as {
    lane?: unknown; file?: unknown; asked?: unknown; question?: unknown;
    category?: unknown; supersedes?: unknown; body?: unknown; reply?: unknown; frontMatter?: unknown;
    phoneMark?: unknown;
  };
  if (!r || typeof r !== 'object') return null;
  const lane = text(r.lane);
  const file = text(r.file);
  const asked = text(r.asked);
  const question = text(r.question);
  if (!lane || !file || !asked || !question) return null;
  const out: AnswerRowRead = { lane, file, asked, question };
  /* The indexed category is optional for compatibility with an older core.
   * Unknown words cost only this field; the body and legacy derivation still
   * decide the row as they did before the catalogue. */
  const category = categoryValue(text(r.category));
  if (category) out.category = category;
  /* The supersedes filename is read like the body: an absence costs nothing,
   * and a value this side cannot use is dropped rather than refused, because
   * the row it rides on is still an answer. */
  const supersedes = text(r.supersedes);
  if (supersedes) out.supersedes = supersedes;
  /* THE BODY IS THE ONE FIELD WHOSE ABSENCE COSTS NOTHING, and it is read the
   * same way the refusal list is: a preload this side cannot use is not worth
   * an absence, because the row's own read is still behind it. It is also the
   * one field NOT trimmed, because leading whitespace is markdown. */
  if (typeof r.body === 'string') out.body = r.body;
  /* The sent reply is read like the body: absent costs only the restore. */
  if (typeof r.reply === 'string' && r.reply.trim() !== '') out.reply = r.reply;
  /* The front matter is read only beside a missing body, so a small note's row
   * is exactly the row it was whatever a core sends. Not trimmed, as the body. */
  if (typeof r.body !== 'string' && typeof r.frontMatter === 'string' && r.frontMatter.trim() !== '') {
    out.frontMatter = r.frontMatter;
  }
  /* The phone's word is lenient like the body: a shape this side cannot read costs only the fold. */
  const pm = r.phoneMark as { mark?: unknown; digest?: unknown } | null | undefined;
  if (pm && typeof pm === 'object' && (pm.mark === 'cleared' || pm.mark === 'uncleared')
    && typeof pm.digest === 'string' && pm.digest.trim() !== '') {
    out.phoneMark = { mark: pm.mark, digest: pm.digest };
  }
  return out;
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}



export interface AnswersReadOutcome {
  readId: string;
  clientDurationMs: number;
  /** WHEN THIS READ ENDED, epoch ms on this Mac's clock (2026-10-01). A read that never reached a host leaves no row of
   *  its own, so its next read carries it with no time but this; the estate's inbox delivery watcher compares it with
   *  that next read's pollStartedAt (the same clock) to tell a wake hiccup, followed within 60 s, from a failed read. */
  finishedAt: number;
  /** WHICH DMUX MADE THIS READ, the word the core stamps on its own receipt rows ('mac' for his DMUX, 'agent' for the
   *  hub's agent instance; 'unknown' when the core could not say). Asked of the core once, at load (audit-20261001-13). */
  instance: AnswersReadInstance;
  timedOut: boolean;
  failed: boolean;
  shownCount: number;
  shownIds: string[];
  acknowledged: boolean;
}

export type AnswersReadInstance = 'mac' | 'agent' | 'unknown';

/** Asked once, in a microtask after load, so no read waits on it and no read's call order changes. */
const answersReadInstance: Promise<AnswersReadInstance> = Promise.resolve()
  .then(() => (isTauri() ? invoke<boolean>('dmux_agent_instance') : false))
  .then((agent): AnswersReadInstance => (agent === true ? 'agent' : 'mac'), (): AnswersReadInstance => 'unknown');

const previousAnswersReads = new Map<string, AnswersReadOutcome>();
const answersReadGeneration = new Map<string, number>();
const answersReadOutcomes = new WeakMap<AnswersFetch, AnswersReadOutcome>();
const pendingAnswersReads = new Set<symbol>();

interface AnswersReadContext {
  pollStartedAt: number;
  trigger: InboxTrigger;
  visibility: DocumentVisibilityState;
  focused: boolean;
  inFlight: number;
}

/** DID THE HOST ANSWER THAT NOTHING IS FILED? True only for an absence this
 *  module read off a real reply saying so, never for a failed read and never
 *  for a feed written by hand, so a stand in is never put over a true empty
 *  inbox and never withheld from a failed read (2026-09-25). */
export function answersReadEmpty(feed: AnswersFetch): boolean {
  if (feed.kind !== 'absent') return false;
  const outcome = answersReadOutcomes.get(feed);
  return outcome !== undefined && !outcome.failed;
}

/** DID THIS READ HIT THE LISTING'S DEADLINE? True only for a read this module made and saw time out, so the sweep can
 *  rest that host for one ordinary cycle on a slow line (19 Nov 2026). */
export function answersReadTimedOut(feed: AnswersFetch): boolean {
  return answersReadOutcomes.get(feed)?.timedOut === true;
}

/** Only the store's winning sweep can acknowledge delivery to the inbox. */
export function acknowledgeAnswersRead(feed: AnswersFetch, shown: AnswersFetch = feed): void {
  const outcome = answersReadOutcomes.get(feed);
  if (!outcome || shown.kind !== 'read') return;
  outcome.shownIds = shown.rows.map((row) => `${row.lane}/${row.file}`);
  outcome.shownCount = outcome.shownIds.length;
  outcome.acknowledged = !outcome.failed;
}

export function resetAnswersReadsForTest(): void {
  previousAnswersReads.clear();
  answersReadGeneration.clear();
  pendingAnswersReads.clear();
}

export async function fetchAnswers(
  host = '', limit = ANSWERS_LIMIT, trigger: InboxTrigger = 'tick',
): Promise<AnswersFetch> {
  const readId = crypto.randomUUID();
  const started = performance.now();
  const previous = previousAnswersReads.get(host);
  const generation = (answersReadGeneration.get(host) ?? 0) + 1;
  answersReadGeneration.set(host, generation);
  const status = { empty: false };
  const readContext: AnswersReadContext = {
    pollStartedAt: Date.now(), trigger,
    visibility: document.visibilityState,
    focused: document.hasFocus(),
    inFlight: pendingAnswersReads.size,
  };
  const pending = Symbol();
  pendingAnswersReads.add(pending);
  let feed: AnswersFetch;
  try {
    feed = await fetchAnswersRead(host, limit, readId, status, readContext, previous);
  } finally {
    pendingAnswersReads.delete(pending);
  }
  const outcome: AnswersReadOutcome = {
    readId,
    clientDurationMs: Math.round(performance.now() - started),
    finishedAt: Date.now(),
    instance: await answersReadInstance,
    timedOut: feed.kind === 'absent' && /timed out|timeout/i.test(feed.detail),
    failed: feed.kind === 'absent' && !status.empty,
    shownCount: 0,
    shownIds: [],
    acknowledged: false,
  };
  if (answersReadGeneration.get(host) === generation) previousAnswersReads.set(host, outcome);
  answersReadOutcomes.set(feed, outcome);
  return feed;
}

async function fetchAnswersRead(
  host: string, limit: number, readId: string, status: { empty: boolean },
  readContext: AnswersReadContext, previous?: AnswersReadOutcome,
): Promise<AnswersFetch> {
  if (!isTauri()) {
    const seeded = harnessAnswers(answersFixture(), host);
    return seeded ?? { kind: 'absent', detail: 'no estate link in the browser harness' };
  }
  let raw: RawAnswers;
  try {
    raw = await invoke<RawAnswers>('answers_index', {
      limit, host, readId, previous: previous ?? null, readContext,
    });
  } catch (err) {
    return { kind: 'absent', detail: err instanceof Error ? err.message : String(err) };
  }
  if (!raw || typeof raw !== 'object') {
    return { kind: 'absent', detail: 'the estate host answered in a shape this app cannot read' };
  }
  if (raw.kind === 'transportMissing') {
    return {
      kind: 'absent',
      detail: host.trim() === ''
        ? 'ssh is not installed on this Mac, so the estate host cannot be reached'
        : 'ssh is not installed on this Mac, so that host cannot be reached',
    };
  }
  if (raw.kind !== 'read') {
    status.empty = raw.kind === 'absent';
    return { kind: 'absent', detail: raw.detail ?? 'the estate host said nothing' };
  }
  /* THE CONTAINER IS READ AS STRICTLY AS ITS ITEMS, the lesson `laneGeometry`
   * states in its own words: `Array.isArray(...) ? ... : []` turns a malformed
   * wire into a HEALTHY READ WITH ZERO ROWS, which is the one shape that means
   * "nothing has been filed anywhere" and is exactly what an absence should
   * have said instead. */
  if (!Array.isArray(raw.rows)) {
    return { kind: 'absent', detail: 'the estate host answered a listing this app cannot read' };
  }
  const named = host.trim();
  const rows: AnswerRowRead[] = [];
  for (const item of raw.rows) {
    const row = readRow(item);
    if (!row) {
      return { kind: 'absent', detail: 'the estate host answered a row this app cannot read' };
    }
    if (named !== '') row.host = named;
    rows.push(row);
  }
  

  const refused: AnswerFault[] = [];
  if (Array.isArray(raw.refused)) {
    for (const item of raw.refused) {
      refused.push(readFault(item, named) ?? unreadableFault(named));
    }
  }
  

  takePressAnswersRoot(raw.pressRoot);
  const out: AnswersFetch = { kind: 'read', rows, refused };
  /* Set only when TRUE, so an older core that does not send the field and a
   * core that sent `false` mean the same thing here, and so a feed written by
   * hand still equals one read off the wire. */
  if (raw.refusedMore === true) out.refusedMore = true;
  return out;
}

/** What the app says about a refusal it could not read at all. Its own words,
 *  because the core's did not survive the crossing. */
function unreadableFault(host: string): AnswerNoticeFault {
  return {
    kind: 'notice',
    reason: "One message can't be shown, and this app couldn't read the reason",
    sentence: "One message can't be shown, and this app couldn't read the reason.",
    ...(host === '' ? {} : { host }),
  };
}

const GENERIC_FAULT_WORDS = {
  reason: 'the message does not match the inbox format',
  sentence: "One message can't be shown because it does not match the inbox format.",
} as const;

const SAFE_FAULT_WORDS: Readonly<Record<string, AnswerFaultWords>> = {
  'it opens with no front matter': {
    reason: 'the filing header is missing',
    sentence: "One message can't be shown because its filing header is missing.",
  },
  'its front matter is never closed': {
    reason: 'the filing header is incomplete',
    sentence: "One message can't be shown because its filing header is incomplete.",
  },
  'its front matter is neither an answer nor a delivery': {
    reason: 'the filing header is not supported',
    sentence: "One message can't be shown because its filing header is not supported.",
  },
  'it is missing its question or stamp': {
    reason: 'the filing header is incomplete',
    sentence: "One message can't be shown because its filing header is incomplete.",
  },
  'that file is not readable': {
    reason: 'the message file could not be read',
    sentence: "One message can't be shown because its file could not be read.",
  },
  "it is inside a folder that isn't a lane": {
    reason: 'the filing location is not supported',
    sentence: "One message can't be shown because its filing location is not supported.",
  },
};

function safeFaultWords(reason: string): AnswerFaultWords {
  return SAFE_FAULT_WORDS[reason] ?? GENERIC_FAULT_WORDS;
}

function safeFaultLane(value: unknown): string | null {
  const lane = text(value);
  return /^[A-Za-z0-9_-]{1,40}$/.test(lane) ? lane : null;
}

function safeFaultFile(value: unknown): string | null {
  const file = text(value);
  return file.length <= 200 && /^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/.test(file) ? file : null;
}

/** One refusal off the wire, or null for an item of no shape this reader knows.
 * A legacy string still becomes one notice, but none of its words cross. */
function readFault(v: unknown, host = ''): AnswerFault | null {
  const named = host.trim();
  if (typeof v === 'string') {
    const sentence = v.trim();
    return sentence === '' ? null : {
      kind: 'notice', ...GENERIC_FAULT_WORDS, ...(named === '' ? {} : { host: named }),
    };
  }
  if (!v || typeof v !== 'object') return null;
  const r = v as {
    lane?: unknown; file?: unknown; reason?: unknown; sentence?: unknown;
    openable?: unknown; stamp?: unknown;
  };
  const sentence = text(r.sentence);
  /* THE SENTENCE IS THE ONE REQUIRED FIELD, for the reason it is required on
   * the far side: everything else is a nicety the row can be drawn without,
   * and the sentence is what the mark's own name says. */
  if (!sentence) return null;
  const rawLane = text(r.lane);
  const rawFile = text(r.file);
  const lane = safeFaultLane(r.lane);
  const file = safeFaultFile(r.file);
  const unsafeCoordinates = (rawLane !== '' && lane === null) || (rawFile !== '' && file === null);
  /* THE STAMP IS SET ONLY WHEN IT IS REALLY THERE, the rule `refusedMore` keeps
   * one field up: a fault written by hand in a test and one read off the wire
   * must compare equal, and `stamp: undefined` is not the same object as no
   * key at all. */
  const rawStamp = text(r.stamp);
  const stamp = /^\d{1,20}$/.test(rawStamp) ? rawStamp : '';
  const words = {
    ...(unsafeCoordinates ? GENERIC_FAULT_WORDS : safeFaultWords(text(r.reason))),
    ...(stamp ? { stamp } : {}),
  };
  /* ONLY A REAL TRUE WITH BOTH SAFE PATH PARTS MINTS A TARGET. All other wire
   * values become notices, so malformed permission values and incomplete file
   * coordinates cannot survive decoding as contradictory open rows. */
  if (!unsafeCoordinates && r.openable === true && lane && file) {
    return {
      kind: 'file',
      lane,
      file,
      target: { kind: 'remote', host: named, path: answerPath(lane, file) },
      ...words,
    };
  }
  return {
    kind: 'notice',
    ...(!unsafeCoordinates && lane ? { lane } : {}),
    ...(!unsafeCoordinates && file ? { file } : {}),
    ...(named === '' ? {} : { host: named }),
    ...words,
  };
}




/** One host's reading, with the word a person reads it by. */
export interface HostAnswers {
  /** The host field, blank for the workspace server. Keys every row it carries. */
  host: string;
  /** The short name the surface says: an ssh target, or a project's name. Used
   *  ONLY in the sentence a failure hands back, never as an identity. */
  name: string;
  feed: AnswersFetch;
}



function hostAbsence(reading: HostAnswers): AnswerNoticeFault {
  const reason = "can't be reached right now";
  return {
    kind: 'notice',
    reason,
    sentence: `Messages on ${reading.name} ${reason}.`,
    unreachable: true,
  };
}



export function mergeAnswers(readings: readonly HostAnswers[]): AnswersFetch {
  if (readings.length === 0) {
    return { kind: 'absent', detail: 'no host was asked for your messages' };
  }
  if (readings.length === 1) {
    const only = readings[0];
    if (only.feed.kind === 'absent') return only.feed;
  }
  const read = readings.filter((r) => r.feed.kind === 'read');
  if (read.length === 0) {
    const named = readings
      .map((r) => `${r.name}: ${r.feed.kind === 'absent' ? r.feed.detail : 'nothing'}`)
      .join('; ');
    return { kind: 'absent', detail: `no host answered (${named})` };
  }
  const rows: AnswerRowRead[] = [];
  const seen = new Set<string>();
  const refused: AnswerFault[] = [];
  let refusedMore = false;
  /* THE OLDEST STAND IN'S TIME, when any host's rows are a stand in, so the
   * footer never claims a fresher read than the stalest list on screen. */
  let lastRead: number | undefined;
  for (const reading of readings) {
    if (reading.feed.kind === 'absent') {
      refused.push(hostAbsence(reading));
      continue;
    }
    if (reading.feed.lastRead !== undefined) {
      lastRead = lastRead === undefined ? reading.feed.lastRead : Math.min(lastRead, reading.feed.lastRead);
    }
    for (const row of reading.feed.rows) {
      const id = rowId(row);
      if (seen.has(id)) continue;
      seen.add(id);
      rows.push(row);
    }
    for (const fault of reading.feed.refused) refused.push(fault);
    if (reading.feed.refusedMore === true) refusedMore = true;
  }
  const out: AnswersFetch = { kind: 'read', rows, refused };
  /* Set only when TRUE, the rule `fetchAnswers` keeps for the same reason: a
   * feed written by hand and one merged off the wire must compare equal. */
  if (refusedMore) out.refusedMore = true;
  if (lastRead !== undefined) out.lastRead = lastRead;
  return out;
}




/** Case and accent folded, so the query and the note are compared on one footing. */
export function searchFold(text: string): string {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** The query's words, folded. An empty or blank query has none, and none is no search. */
export function searchTerms(query: string): string[] {
  return searchFold(query).split(/\s+/).filter((term) => term !== '');
}

/* FOLDED ONCE PER ROW, not once per keystroke. The listing hands the pane the
 * same row objects until it refreshes, so a weak map keyed on the row holds the
 * folded text exactly as long as the row itself is alive, and a refreshed row is
 * a new key that folds afresh. */
const searchTexts = new WeakMap<AnswerRowRead, string>();

function rowSearchText(row: AnswerRowRead): string {
  const known = searchTexts.get(row);
  if (known !== undefined) return known;
  const text = searchFold([
    row.question,
    row.body === undefined ? '' : answerBody(row.body),
    row.file,
    row.lane,
  ].join('\n'));
  searchTexts.set(row, text);
  return text;
}

/** Does this note carry every one of the terms? No terms matches everything. */
export function rowMatchesSearch(row: AnswerRowRead, terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  const text = rowSearchText(row);
  return terms.every((term) => text.includes(term));
}
