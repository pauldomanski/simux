


import type { Project } from '../types/estate';
import { feedRows, rowHost, type AnswersFeed } from './answers';
import { laneSeat, type LaneMapFeed } from './laneMap';
import { projectHost } from './lanes';
import { laneNamer, type LaneNamer } from './laneNames';
import type { RequestsFeed } from './requestsFeed';
import { answerPath } from './replyGrammar';
import {
  AMEND_SCHEMA,
  CLOSED_WORDS,
  REQUESTS_OTHER,
  type PressTarget,
  type RequestAsk,
  type RequestProof,
  type RequestView,
  type RequestsView,
  type RequestsWire,
  type RequestsWireRow,
  type RequestsWireSkip,
} from './requestsTypes';

/** An open ask with no new row for this long is stuck, unless its due stamp is
 *  still ahead. 24 hours exactly is stuck; one minute less is not. */
export const STUCK_AFTER_MS = 24 * 60 * 60 * 1000;

/* ==========================================================================
 * STAGE ONE: FOLD THE ROWS
 * ========================================================================== */

/** What stage one makes of the rows: the asks, newest asked first, and every
 *  line that parsed as an object but is not an ask. */
export interface ReducedAsks {
  asks: readonly RequestAsk[];
  /** The reducer's own skips, by line. The wire's skips are the core's and
   *  travel beside these, never inside them. */
  skipped: readonly RequestsWireSkip[];
}



const STAMP = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:Z|([+-])(\d{2}):?(\d{2}))$/;

/** A stamp in ms, or null when it is not one. */
export function stampMs(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const m = STAMP.exec(value.trim());
  if (m === null) return null;
  const [year, month, day, hour, minute] = [m[1], m[2], m[3], m[4], m[5]].map(Number);
  const second = m[6] === undefined ? 0 : Number(m[6]);
  const milli = m[7] === undefined ? 0 : Number(`${m[7]}00`.slice(0, 3));
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
  const local = Date.UTC(year, month - 1, day, hour, minute, second, milli);
  if (new Date(local).getUTCDate() !== day) return null;
  if (m[8] === undefined) return local;
  const offsetHours = Number(m[9]);
  const offsetMinutes = Number(m[10]);
  if (offsetHours > 23 || offsetMinutes > 59) return null;
  const sign = m[8] === '-' ? -1 : 1;
  return local - sign * (offsetHours * 60 + offsetMinutes) * 60_000;
}

/** A string with something in it, or null. */
function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** The fields an ask cannot be drawn without, in the order a skip names them. */
const REQUIRED = ['id', 'asked_at', 'words', 'owner', 'status', 'updated_at'] as const;

/** One row that is an ask, with its stamps read. */
interface AskRow {
  line: number;
  row: Record<string, unknown>;
  id: string;
  askedAt: string;
  askedAtMs: number;
  updatedAtMs: number;
  

  amend: boolean;
  /** Whether the row also carries the writer's status fields, so it can be the
   *  latest row of its ask. Every ordinary row does; an amendment may not. */
  carries: boolean;
  /** The moment the amendment was made, in ms (amendments only). */
  amendedAtMs: number;
}

/** Read an amendment row: its own words field and the stamps it carries. */
function readAmendRow(wire: RequestsWireRow): AskRow | string {
  const row = wire.row;
  for (const field of ['id', 'asked_at', 'amended_words'] as const) {
    if (text(row[field]) === null) return `missing ${field}`;
  }
  const askedAtMs = stampMs(row.asked_at);
  if (askedAtMs === null) return 'asked_at does not parse';
  const amendedAtMs = stampMs(row.amended_at) ?? stampMs(row.updated_at) ?? askedAtMs;
  const carries = ['owner', 'status', 'updated_at'].every((field) => text(row[field]) !== null)
    && stampMs(row.updated_at) !== null;
  return {
    line: wire.line,
    row,
    id: (row.id as string).trim(),
    askedAt: (row.asked_at as string).trim(),
    askedAtMs,
    updatedAtMs: carries ? stampMs(row.updated_at) as number : amendedAtMs,
    amend: true,
    carries,
    amendedAtMs,
  };
}

/** Read one row, or say in a few words why it is not an ask. */
function readAskRow(wire: RequestsWireRow): AskRow | string {
  const row = wire.row;
  if (!row || typeof row !== 'object' || Array.isArray(row)) return 'not a JSON object';
  if (row.schema === AMEND_SCHEMA) return readAmendRow(wire);
  for (const field of REQUIRED) {
    if (text(row[field]) === null) return `missing ${field}`;
  }
  const askedAtMs = stampMs(row.asked_at);
  if (askedAtMs === null) return 'asked_at does not parse';
  const updatedAtMs = stampMs(row.updated_at);
  if (updatedAtMs === null) return 'updated_at does not parse';
  return {
    line: wire.line,
    row,
    id: (row.id as string).trim(),
    askedAt: (row.asked_at as string).trim(),
    askedAtMs,
    updatedAtMs,
    amend: false,
    carries: true,
    amendedAtMs: updatedAtMs,
  };
}

/** The shape a lane name must have to be built into a path: the core's own
 *  `is_shell_safe` rule, letters, digits, dash and underscore, up to 40. */
const LANE_NAME = /^[A-Za-z0-9_-]{1,40}$/;

/** A single file name the core would accept inside a directory: no slash, no
 *  leading dot, no `..`. */
const FILE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,159}$/;

/** A row's own `proof` field, or null when absent or of no shape this reads. */
function readProof(value: unknown): RequestProof | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const kind = raw.kind;
  const ref = text(raw.ref);
  if (ref === null) return null;
  if (kind !== 'file' && kind !== 'card' && kind !== 'receipt') return null;
  return { kind, ref: ref.trim() };
}

/** The prefix that marks a `waiting_on` as a person outside the estate. */
const OUTSIDE = 'outside:';



function readWaitingOn(value: unknown): string | null {
  const raw = text(value);
  if (raw === null) return null;
  const word = raw.trim();
  const lower = word.toLowerCase();
  if (lower === 'none') return null;
  if (lower.startsWith(OUTSIDE)) return `${OUTSIDE}${word.slice(OUTSIDE.length).trim()}`;
  return lower === 'operator' ? 'operator' : word;
}



export function outsideName(waitingOn: string | null): string | null {
  if (waitingOn === null || !waitingOn.toLowerCase().startsWith(OUTSIDE)) return null;
  const words = waitingOn.slice(OUTSIDE.length).replace(/_/g, ' ').split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'someone outside the estate';
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

/** A label row's fields for one ask, newest nonempty word of each kind. */
interface Labelled {
  title: string | null;
  topic: string | null;
}

/** The labels sidecar, keyed `${id}@${asked_at}`: per field the newest nonempty
 *  value wins (by its `at` stamp, a tie to the later line). A row that is not a
 *  label for an ask is ignored. */
export function readLabels(rows: readonly RequestsWireRow[] | undefined): Map<string, Labelled> {
  const found: { key: string; at: number; line: number; title: string | null; topic: string | null }[] = [];
  for (const wire of rows ?? []) {
    const row = wire.row;
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const id = text(row.id)?.trim();
    const askedAt = text(row.asked_at)?.trim();
    if (!id || !askedAt) continue;
    found.push({
      key: `${id}@${askedAt}`,
      at: stampMs(row.at) ?? 0,
      line: wire.line,
      title: text(row.title)?.trim() ?? null,
      topic: text(row.topic)?.trim() ?? null,
    });
  }
  found.sort((a, b) => a.at - b.at || a.line - b.line);
  const labels = new Map<string, Labelled>();
  for (const item of found) {
    const held = labels.get(item.key) ?? { title: null, topic: null };
    labels.set(item.key, { title: item.title ?? held.title, topic: item.topic ?? held.topic });
  }
  return labels;
}

/** Fold one key's rows, already ordered oldest first, into one ask. The rows
 *  hold at least one that is not an amendment. */
function foldAsk(group: readonly AskRow[], label: Labelled | undefined): RequestAsk {
  const plain = group.filter((r) => !r.amend);
  const rows = group.filter((r) => !r.amend || r.carries);
  const earliest = plain[0];
  const latest = rows[rows.length - 1];
  const amends = group.filter((r) => r.amend)
    .sort((a, b) => a.amendedAtMs - b.amendedAtMs || a.line - b.line);
  const amendedWords = amends.length === 0
    ? null
    : (amends[amends.length - 1].row.amended_words as string);
  const rowTitle = text(earliest.row.title)?.trim() ?? null;
  const title = label?.title ?? rowTitle;
  const topic = label?.topic ?? text(earliest.row.topic)?.trim() ?? null;
  const first = earliest.row;
  const last = latest.row;
  const dueAt = text(last.due_at)?.trim() ?? null;
  const dueAtMs = dueAt === null ? null : stampMs(dueAt);
  const expectedAt = text(last.expected_at)?.trim() ?? null;
  const expectedAtMs = expectedAt === null ? null : stampMs(expectedAt);
  const project = text(last.project)?.trim() ?? null;
  

  const ref = text(first.ref)?.trim() || text(last.ref)?.trim() || null;
  return {
    key: `${latest.id}@${latest.askedAt}`,
    id: latest.id,
    askedAt: latest.askedAt,
    askedAtMs: latest.askedAtMs,
    words: first.words as string,
    channel: text(first.channel)?.trim() ?? null,
    status: (last.status as string).trim().toLowerCase(),
    owner: (last.owner as string).trim(),
    evidence: text(last.evidence),
    updatedAt: (last.updated_at as string).trim(),
    updatedAtMs: latest.updatedAtMs,
    updatedBy: text(last.updated_by)?.trim() ?? null,
    waitingOn: readWaitingOn(last.waiting_on),
    dueAt: dueAtMs === null ? null : dueAt,
    dueAtMs,
    expectedAt: expectedAtMs === null ? null : expectedAt,
    expectedAtMs,
    project,
    proof: readProof(last.proof),
    ...(title === null ? {} : { title, titleSource: label?.title ? 'label' as const : 'row' as const }),
    ...(topic === null ? {} : { topic }),
    ...(amendedWords === null ? {} : { amendedWords }),
    ...(ref === null ? {} : { ref }),
  };
}



export function reduceAsks(
  rows: readonly RequestsWireRow[],
  labelRows?: readonly RequestsWireRow[],
): ReducedAsks {
  const labels = readLabels(labelRows);
  const skipped: RequestsWireSkip[] = [];
  const groups = new Map<string, AskRow[]>();
  for (const wire of rows) {
    const read = readAskRow(wire);
    if (typeof read === 'string') {
      skipped.push({ line: wire.line, why: read });
      continue;
    }
    const key = `${read.id}@${read.askedAt}`;
    const group = groups.get(key);
    if (group) group.push(read);
    else groups.set(key, [read]);
  }
  const asks: RequestAsk[] = [];
  for (const [key, group] of groups) {
    group.sort((a, b) => a.updatedAtMs - b.updatedAtMs || a.line - b.line);
    if (group.every((r) => r.amend)) {
      for (const r of group) skipped.push({ line: r.line, why: 'amendment with no ask' });
      continue;
    }
    asks.push(foldAsk(group, labels.get(key)));
  }
  asks.sort((a, b) => b.askedAtMs - a.askedAtMs
    || compare(a.id, b.id)
    || compare(a.key, b.key));
  return { asks, skipped };
}

/** Plain code point order, the same on every machine and locale. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Stage one on the same rows answers the same fold, so a render that did not
 *  bring a new read does not fold again. */
const folded = new WeakMap<readonly RequestsWireRow[], { labels: readonly RequestsWireRow[] | undefined; made: ReducedAsks }>();

function reduceAsksOnce(rows: readonly RequestsWireRow[], labels?: readonly RequestsWireRow[]): ReducedAsks {
  const held = folded.get(rows);
  if (held && held.labels === labels) return held.made;
  const made = reduceAsks(rows, labels);
  folded.set(rows, { labels, made });
  return made;
}

/* ==========================================================================
 * STAGE TWO: JUDGE THE ASKS
 * ========================================================================== */

/** What stage two reads besides the asks and the clock. */
export interface RequestsRail {
  /** The rail's projects, for the chips and the owner's seat. */
  projects: readonly Project[];
  /** The estate's lane mapping, the first rung of `laneSeat`. */
  laneMap: LaneMapFeed;
  /** The inbox listing the store has already loaded, read only to find which
   *  lane filed a card the evidence names by slug. Absent reads as no rows. */
  answers?: AnswersFeed;
}

/** The rows as stage two judges them, and the counts the door and the headline
 *  need. */
export interface JudgedAsks {
  asks: readonly RequestView[];
   
  stuck: number;
  /** Asks that have not landed, stuck ones included. */
  open: number;
   
  waitsOnYou: number;
}

/**
 * THE JUDGED WORD, lowercased.
 *
 * - `landed` is landed and never stuck.
 * - `stuck` is stuck.
 * - Any other word, the four open words and a word written by hand alike, is
 *   stuck once 24 hours pass with no new row and no due stamp still ahead, and
 *   otherwise keeps its own word.
 */
export function effectiveStatus(ask: RequestAsk, now: number): string {
  if (ask.status === 'landed' || ask.status === 'stuck' || isClosed(ask.status)) return ask.status;
  const quiet = now - ask.updatedAtMs >= STUCK_AFTER_MS;
  const due = ask.dueAtMs === null || ask.dueAtMs <= now;
  return quiet && due ? 'stuck' : ask.status;
}

/** Whether a status word CLOSES the ask without landing it. */
export function isClosed(status: string): boolean {
  return (CLOSED_WORDS as readonly string[]).includes(status);
}

/** How a judged word is dressed. A closed ask is dressed as landed: it is not
 *  open, never stuck and never nudged, and the Queue files it under done. */
function toneOf(effective: string): RequestView['tone'] {
  if (effective === 'stuck') return 'stuck';
  if (effective === 'landed' || isClosed(effective)) return 'landed';
  return 'open';
}

/**
 * STAGE TWO, pure, at render. One view per ask, in stage one's order, plus the
 * counts.
 *
 * - The chip: the ask's own `project` when it names a project on the rail, else
 *   the owner's project through `laneSeat` (the estate mapping, then the
 *   workspace, then a unique id), else {@link REQUESTS_OTHER}.
 * - The lane: the seat's rail name when the owner maps to a seat, else the
 *   owner as written.
 * - The press: {@link pressTarget}.
 */
export function judgeAsks(
  asks: readonly RequestAsk[],
  now: number,
  rail: RequestsRail,
  namer: LaneNamer = laneNamer(),
): JudgedAsks {
  const views: RequestView[] = [];
  let stuck = 0;
  let open = 0;
  let waitsOnYou = 0;
  for (const ask of asks) {
    if (ask.status === 'removed') continue;
    const effective = effectiveStatus(ask, now);
    const tone = toneOf(effective);
    const waitsOnOperator = ask.waitingOn === 'operator';
    const waitsOnOutside = outsideName(ask.waitingOn);
    const { seat, project } = laneSeat(rail.projects, rail.laneMap, ask.owner);
    const own = ask.project !== null && rail.projects.some((p) => p.id === ask.project)
      ? ask.project
      : null;
    const bucket = own ?? project?.id ?? REQUESTS_OTHER;
    const seatId = seat?.id ?? null;
    views.push({
      ...ask,
      effective,
      tone,
      waitsOnOperator,
      waitsOnOutside,
      bucket,
      lane: namer.name(ask.owner, seat?.name ?? ask.owner, project ? projectHost(project) : undefined),
      seatId,
      press: pressTarget(ask, seatId, rail),
    });
    if (tone !== 'landed') open += 1;
    if (tone === 'stuck') {
      stuck += 1;
      if (waitsOnOperator) waitsOnYou += 1;
    }
  }
  return { asks: views, stuck, open, waitsOnYou };
}

/* ==========================================================================
 * THE PRESS TARGET
 * ========================================================================== */

type FileTarget = Extract<PressTarget, { kind: 'file' }>;

/** A file on the workspace server, found by one rung. */
function fileAt(path: string, from: FileTarget['from']): FileTarget {
  return { kind: 'file', location: { kind: 'remote', host: '', path }, from };
}

/** The receipts folder, where a receipt name resolves. */
const RECEIPTS = '~/.dmux/receipts';

/** An inbox card's path from its lane and slug, `.md` added when missing. */
function cardPath(lane: string, slug: string): string | null {
  if (!LANE_NAME.test(lane)) return null;
  const file = slug.endsWith('.md') ? slug : `${slug}.md`;
  if (!FILE_NAME.test(file) || file.includes('..')) return null;
  return answerPath(lane, file);
}

/** A server path a writer may put in `proof.ref`: a `~/` or absolute path with
 *  no line break in it. */
function serverPath(ref: string): string | null {
  if (/[\r\n\0]/.test(ref)) return null;
  if (ref.startsWith('~/') && ref.length > 2) return ref;
  if (ref.startsWith('/') && ref.length > 1) return ref;
  return null;
}

/** Rung 1: the row's own `proof` field. */
function proofField(proof: RequestProof | null): FileTarget | null {
  if (proof === null) return null;
  switch (proof.kind) {
    case 'file': {
      const path = serverPath(proof.ref);
      return path === null ? null : fileAt(path, 'proof');
    }
    case 'card': {
      const cut = proof.ref.indexOf('/');
      if (cut <= 0) return null;
      const path = cardPath(proof.ref.slice(0, cut), proof.ref.slice(cut + 1));
      return path === null ? null : fileAt(path, 'proof');
    }
    case 'receipt': {
      if (!FILE_NAME.test(proof.ref) || proof.ref.includes('..')) return null;
      return fileAt(`${RECEIPTS}/${proof.ref}`, 'proof');
    }
    default:
      return null;
  }
}

/** Where a path in the evidence may start: the server home spelled out, or a
 *  tilde path, at the start or after a character that cannot be part of a path. */
const PATH_START = /(^|[^A-Za-z0-9_.~/-])(\/home\/operator\/|~\/)/;

/** Where a path in prose ends: whitespace, a comma, a semicolon, a bracket, a
 *  quote or a backtick. */
const PATH_END = /[\s,;()[\]{}<>"'`]/;

/** The last part of a path that names a file: something, a dot, and an
 *  extension of one to five letters or digits. */
const FILE_PART = /^.+\.[A-Za-z0-9]{1,5}$/;

/**
 * Rung 2: the first server path in the evidence that names a file.
 *
 * Each candidate is cut at the first character that ends a path in prose,
 * loses any trailing `.`, `:` or `)`, and is kept only when its last part has
 * an extension. A directory (`/home/operator/queen/venv-voice`) is passed
 * over, and when no candidate names a file the rung falls through.
 */
export function evidencePath(evidence: string): string | null {
  let from = 0;
  while (from < evidence.length) {
    const m = PATH_START.exec(evidence.slice(from));
    if (m === null) return null;
    const start = from + m.index + m[1].length;
    let end = start + m[2].length;
    while (end < evidence.length && !PATH_END.test(evidence[end])) end += 1;
    const path = evidence.slice(start, end).replace(/[.:)]+$/, '');
    const last = path.slice(path.lastIndexOf('/') + 1);
    if (path.length > m[2].length && FILE_PART.test(last)) return path;
    /* A directory or a bare prefix: look again after it, never inside it. */
    from = end;
  }
  return null;
}

/** An inbox card slug: a filing stamp and a name, at the start or after a
 *  character that cannot be part of one. */
const CARD_SLUG = /(^|[^A-Za-z0-9])(\d{8}T\d{4}Z-[a-z0-9-]+)/;

/** `<lane> inbox card ` right before the slug. */
const LANE_INBOX_CARD = /(?:^|[^A-Za-z0-9_-])([A-Za-z0-9_-]{1,40}) inbox card $/;

/** `card <lane>/` right before the slug. */
const CARD_LANE = /(?:^|[^A-Za-z0-9_-])card ([A-Za-z0-9_-]{1,40})\/$/;

/** The one estate lane whose listing holds a note of this file name, or null
 *  when none does or more than one does. */
function listedLane(answers: AnswersFeed | undefined, file: string): string | null {
  if (!answers) return null;
  const lanes = new Set<string>();
  for (const row of feedRows(answers)) {
    if (row.file === file && rowHost(row) === '') lanes.add(row.lane);
  }
  return lanes.size === 1 ? [...lanes][0] : null;
}

/**
 * Rung 3: an inbox card slug in the evidence. Its lane comes from
 * `<lane> inbox card <slug>`, then `card <lane>/<slug>`, then the one estate
 * listing row of that file name in the answers the store already holds, then
 * the owner. The path goes through `answerPath`, so a press root is honoured.
 */
export function evidenceCard(
  evidence: string,
  owner: string,
  answers?: AnswersFeed,
): string | null {
  const m = CARD_SLUG.exec(evidence);
  if (m === null) return null;
  const slug = m[2].replace(/-+$/, '');
  const before = evidence.slice(0, m.index + m[1].length);
  const lane = LANE_INBOX_CARD.exec(before)?.[1]
    ?? CARD_LANE.exec(before)?.[1]
    ?? listedLane(answers, `${slug}.md`)
    ?? owner;
  return cardPath(lane, slug);
}

/** A receipt name, at the start or after a character that cannot be part of
 *  one. */
const RECEIPT_NAME = /(^|[^A-Za-z0-9_-])(operator-order-[a-z0-9-]+\.md)/;

/** Rung 4: a receipt name in the evidence, as a path under the receipts. */
export function evidenceReceipt(evidence: string): string | null {
  const m = RECEIPT_NAME.exec(evidence);
  return m === null ? null : `${RECEIPTS}/${m[2]}`;
}

/**
 * THE PROOF OF AN ASK, down the four rungs: the `proof` field, a server path in
 * the evidence that names a file, an inbox card slug, a receipt name. Bare xlane
 * ids and URLs are not resolved (a delivered file's name carries a suffix only
 * a directory listing can supply), so they fall through. Null when no rung
 * answers.
 */
export function proofTarget(ask: RequestAsk, answers?: AnswersFeed): FileTarget | null {
  const field = proofField(ask.proof);
  if (field) return field;
  const evidence = ask.evidence;
  if (evidence === null) return null;
  const path = evidencePath(evidence);
  if (path !== null) return fileAt(path, 'path');
  const card = evidenceCard(evidence, ask.owner, answers);
  if (card !== null) return fileAt(card, 'card');
  const receipt = evidenceReceipt(evidence);
  if (receipt !== null) return fileAt(receipt, 'receipt');
  return null;
}

/**
 * WHAT A PRESS ON THE ROW DOES. A landed ask opens its proof, falling back to
 * its lane; any other ask opens its lane, falling back to its proof. With
 * neither, the row unfolds its evidence in place, and with no evidence either
 * the press does nothing.
 */
export function pressTarget(
  ask: RequestAsk,
  seatId: string | null,
  rail: Pick<RequestsRail, 'answers'>,
): PressTarget {
  const proof = proofTarget(ask, rail.answers);
  const lane: PressTarget | null = seatId === null ? null : { kind: 'lane', seatId };
  const first = ask.status === 'landed' ? proof ?? lane : lane ?? proof;
  if (first) return first;
  if (ask.evidence !== null) return { kind: 'evidence', text: ask.evidence };
  return { kind: 'none' };
}

/* ==========================================================================
 * THE WHOLE VIEW AND ITS SENTENCE
 * ========================================================================== */

type WireRead = Extract<RequestsWire, { kind: 'read' }>;

/**
 * What the feed hands the view: its latest answer and the last answer that was
 * a read, each with when it arrived. The feed keeps the last read across failed
 * reads, so a dropped link draws the rows it had, marked stale, rather than a
 * blank tray.
 */
export interface RequestsFeedState {
  /** The latest answer, or null before the first read settles. */
  wire: RequestsWire | null;
  /** When the latest answer arrived, in ms, or null. */
  receivedAt: number | null;
  /** The last answer that was a `read`, or null before any. It may be the same
   *  answer as `wire`. */
  lastRead?: WireRead | null;
  /** When `lastRead` arrived, in ms, or null. */
  lastReadAt?: number | null;
}

/** The feed hook's holding, in the shape {@link requestsView} reads. The two
 *  slices named the latest answer differently (`latest` in lib/requestsFeed,
 *  `wire` here); this is the one place they meet. It lived in the top bar's
 *  cluster until the Queue moved into each lane's inbox (1 Oct). */
export function requestsFeedState(feed: RequestsFeed): RequestsFeedState {
  return { wire: feed.latest, receivedAt: feed.receivedAt, lastRead: feed.lastRead, lastReadAt: feed.lastReadAt };
}

/** Why the latest read failed, for the tip. */
function failDetail(wire: RequestsWire): string | null {
  if (wire.kind === 'unavailable') return wire.detail;
  if (wire.kind === 'transportMissing') return 'No link to the workspace server yet.';
  return null;
}

/** A view with nothing to draw. */
function emptyView(state: RequestsView['state'], detail: string | null): RequestsView {
  return {
    state, detail, stale: false, readAt: null, asks: [], stuck: 0, open: 0, waitsOnYou: 0, skipped: 0,
  };
}

/** The rows of one read, through both stages. */
function readView(
  wire: WireRead,
  readAt: number | null,
  stale: boolean,
  detail: string | null,
  now: number,
  rail: RequestsRail,
): RequestsView {
  const reduced = reduceAsksOnce(wire.rows, wire.labels);
  const judged = judgeAsks(reduced.asks, now, rail);
  return {
    state: 'read',
    detail,
    stale,
    readAt,
    asks: judged.asks,
    stuck: judged.stuck,
    open: judged.open,
    waitsOnYou: judged.waitsOnYou,
    skipped: wire.skipped.length + reduced.skipped.length,
    ...(wire.topics === undefined ? {} : { topics: wire.topics }),
  };
}

/**
 * THE WHOLE TRAY, from what the feed said, the clock and the rail.
 *
 * - Nothing yet: `loading`.
 * - A read: its rows, fresh.
 * - `absent`: the file does not exist, so nothing is kept to draw.
 * - `transportMissing` or `unavailable`: the last read's rows, marked stale,
 *   with the reason as `detail`; with no read ever, `unreadable`.
 */
export function requestsView(
  feed: RequestsFeedState,
  now: number,
  rail: RequestsRail,
): RequestsView {
  const { wire } = feed;
  const kept = feed.lastRead ?? null;
  const keptAt = feed.lastReadAt ?? null;
  if (wire === null) {
    return kept ? readView(kept, keptAt, false, null, now, rail) : emptyView('loading', null);
  }
  if (wire.kind === 'read') return readView(wire, feed.receivedAt, false, null, now, rail);
  if (wire.kind === 'absent') return emptyView('absent', null);
  const detail = failDetail(wire);
  return kept ? readView(kept, keptAt, true, detail, now, rail) : emptyView('unreadable', detail);
}

/** "1 request is stuck." or "3 requests are stuck." */
function stuckWords(n: number): string {
  return n === 1 ? '1 request is stuck.' : `${n} requests are stuck.`;
}

/**
 * THE TRAY'S ONE SENTENCE ANSWER, the `waitingHeadline` pattern.
 *
 * - loading: "Loading your requests."
 * - unreadable: "Your requests can't be reached right now."
 * - absent, or a read that holds no ask: "No requests are kept yet."
 * - anything stuck: "2 requests are stuck. 10 are still open."
 * - anything open: "Nothing is stuck. 10 requests are still open."
 * - otherwise: "Every request has landed."
 */
export function requestsHeadline(
  view: Pick<RequestsView, 'state' | 'asks' | 'stuck' | 'open'>,
): string {
  switch (view.state) {
    case 'loading': return 'Loading your requests.';
    case 'unreadable': return "Your requests can't be reached right now.";
    case 'absent': return 'No requests are kept yet.';
    default: break;
  }
  if (view.asks.length === 0) return 'No requests are kept yet.';
  if (view.stuck > 0) {
    const open = view.open === 1 ? '1 is still open.' : `${view.open} are still open.`;
    return `${stuckWords(view.stuck)} ${open}`;
  }
  if (view.open > 0) {
    return view.open === 1
      ? 'Nothing is stuck. 1 request is still open.'
      : `Nothing is stuck. ${view.open} requests are still open.`;
  }
  return 'Every request has landed.';
}
