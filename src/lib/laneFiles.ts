

import { useSyncExternalStore } from 'react';
import { answerAsk, OTHER, type AskForm } from './ask';
import {
  answerDelivers, answerGroups, answerId, answerKind, filingStampTime, groupFilings, isCleared, laneRows,
  rowCategory, rowFirstBullet, rowHeadText, rowHost, rowLeadSentence, struckAnswers,
  type AnswerMarks, type AnswerRowRead, type Delivery, type StatedKind,
} from './answers';
import { deliveryPath } from './artifactDelivery';
import { decisionQuestions, readSentAnswers, taskCount, taskSentence } from './evalReview';
import { rowTitle } from './inboxPanelLook';
import type { LaneAddress } from './laneMap';
import { rowKind } from './noteKind';
import { isWebUrl } from './openTarget';
import { primaryDeliveryIndex } from './primaryAction';
import { prototypeDeliveryOf } from './protoAddress';
import { isDetailsPage, kindSlugOf, type KindSlug } from '../components/kinds/slug';
import { openKindOf } from '../components/kinds/fold';
import { macZone, macZoneWord } from './macClock';

/** The words the key and its panel say, in one place. */
export const FILES_WORDS = {
  /** The key's name and its tip. */
  key: 'Files',
  title: 'Files from this agent',
  newest: 'Newest first',
  evals: 'Evals',
  pages: 'Pages',
  waiting: 'Waiting for you',
  passed: 'Passed',
  failed: 'Failed',
   
  answered: 'You answered',
  /** Put away without a reply. */
  notAnswered: 'Not answered',
  older: 'Show older',
  noEvals: 'No evals from this lane yet.',
  noPages: 'No pages from this lane yet.',
  /** The one list's own empty line. */
  nothing: 'Nothing from this lane yet.',
  aNote: 'A note from this lane',
  anEval: 'An eval from this lane',
  aPage: 'A page from this lane',
  /* ---- the filters, the scope and the search (ask 1cc7cd) ---- */
  /** The search field's name and the words in it while it is empty. */
  find: 'Find in this lane’s files',
  /** The two rows' names, for a screen reader. */
  filters: 'What it is',
  scopes: 'When',
  /** What a row is, for a prototype and a website. */
  prototype: 'Prototype',
  website: 'Website',
  /** The one press a prototype or a website row is: what it opens. */
  openLive: 'Open live',
  openSite: 'Open site',
  /** Said beside a row that is open now, and its mark's tip. */
  openNow: 'Open now',
  /** An ask with nothing back from him: said to a screen reader (an eval's own line says it already). */
  waitsOnYou: 'Waiting for you',
  /** A scope with nothing in it. */
  noneActive: 'Nothing here waits for you or is open now.',
  noneRecent: 'Nothing here from the last 7 days.',
  noneAll: 'Nothing here yet.',
  /* ---- pin in Files (ask 8b9ff3) ---- */
  /** A pinned row, said to a screen reader. */
  pinned: 'Pinned first',
  /** The order line while a pinned row leads the list: "Newest first" would not be true. */
  pinnedFirst: 'Pinned first, then newest',
} as const;

/** What one press on a row's pin key will do, with the row's name: its name for a screen reader and its tip. */
export function pinWords(title: string, pinned: boolean): string {
  return pinned ? `Unpin ${title}` : `Pin ${title} first`;
}

/** How many rows a group shows before "Show older". */
export const FILES_SHOWN = 20;

/* ------------------------------------------------------------------------------------------------------------------
 * PLAIN WORDS: never a file name, a path, an id or a code.
 * --------------------------------------------------------------------------------------------------------------- */

/** A token that begins a path: absolute, or rooted at a home. */
const PATH_TOKEN = /^~?\//;
/** A token that names a file by its ending. "Build 9.1" keeps its number: only the endings files carry are read. */
const FILE_TOKEN = /^[\w.-]+\.(?:html?|md|markdown|png|jpe?g|gif|webp|avif|svg|pdf|txt|json|ya?ml|toml|csv|tsv|zip|tar|gz|mp4|mov|m4v|webm|mp3|wav|m4a|aac|ogg|flac|pptx?|docx?|xlsx?|key|numbers|sh|py|rs|ts|tsx|js|mjs|cjs|css|log|conf)$/i;
/** A digest or a short hash: seven or more hex characters holding at least one digit and one letter. */
const DIGEST_TOKEN = /^(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,}$/i;
/** A filing stamp, the estate's id for a note ("20261021T0930Z"). */
const STAMP_TOKEN = /\d{8}T\d{4,6}Z/i;
/** An id or a code: three or more parts joined by hyphens or underscores, holding a digit ("ask-20261021-inbox-108f87",
 *  "R-UGC-01"), or any word joined by an underscore. */
const CODE_TOKEN = /^(?=.*\d)[a-z0-9]+(?:[-_][a-z0-9]+){2,}$/i;
const UNDERSCORE_TOKEN = /[a-z0-9]_[a-z0-9]/i;
/** The marks a token may stand between in a sentence, taken off before it is judged. */
const EDGE_MARKS = /^[\s"'([{“‘]+|[\s"')\]},.;:!?”’]+$/g;

/** Is this one token something a person does not read as a word? */
function operatorToken(raw: string): boolean {
  const token = raw.replace(EDGE_MARKS, '');
  if (token === '') return false;
  return PATH_TOKEN.test(token) || FILE_TOKEN.test(token) || DIGEST_TOKEN.test(token) || STAMP_TOKEN.test(token)
    || CODE_TOKEN.test(token) || UNDERSCORE_TOKEN.test(token);
}

/** THE WORDS, when every token in them reads as a word; null when any is a path, a file name, an id or a code, or when
 *  there are no words at all. The whole line goes rather than a line this app edited. */
export function plainWords(text: string | null | undefined): string | null {
  const words = (text ?? '').replace(/\s+/g, ' ').trim();
  if (words === '') return null;
  return words.split(' ').some(operatorToken) ? null : words;
}

/* ------------------------------------------------------------------------------------------------------------------
 * WHEN IT CAME, on the Mac's own clock: "09:42" today, "Yesterday 17:05", "Mon 16:20" this week, "9 Oct" before that.
 * --------------------------------------------------------------------------------------------------------------- */

/* Every time here is on the Mac's own clock, with its own zone word. */
const CLOCK = { format: (at: number): string => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: macZone() }).format(at) };
const WEEKDAY = { format: (at: number): string => new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: macZone() }).format(at) };
const DAY_MONTH = { format: (at: number): string => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: macZone() }).format(at) };
const DATE_KEY = { format: (at: number): string => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: macZone() }).format(at) };
const DAY_MS = 86_400_000;

/** Whole days between the two dates in his zone, `at`'s date before `now`'s. */
function daysBefore(at: number, now: number): number {
  const day = (ms: number): number => {
    const [y, m, d] = DATE_KEY.format(ms).split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d) / DAY_MS;
  };
  return day(now) - day(at);
}

/** The time a row shows on its right. Empty for a stamp that does not read. */
export function cameWhen(at: number | null, now: number): string {
  if (at === null || !Number.isFinite(at)) return '';
  const days = daysBefore(at, now);
  if (days <= 0) return CLOCK.format(at);
  if (days === 1) return `Yesterday ${CLOCK.format(at)}`;
  if (days < 7) return `${WEEKDAY.format(at)} ${CLOCK.format(at)}`;
  return DAY_MONTH.format(at);
}

/** The same moment in full, with the zone in brackets, for the row's tip and its name to a screen reader. */
export function cameFull(at: number | null): string {
  if (at === null || !Number.isFinite(at)) return '';
  return `${DAY_MONTH.format(at)} at ${CLOCK.format(at)} (${macZoneWord(at)})`;
}

const FILE_STAMP = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?Z/;

/** When a note came: its filing stamp, as the inbox panel reads it (`asked`), else the stamp its file is named by. */
export function filedAt(row: Pick<AnswerRowRead, 'asked' | 'file'>): number | null {
  const asked = filingStampTime(row.asked);
  if (asked !== null) return asked;
  const m = FILE_STAMP.exec(row.file);
  if (m === null) return null;
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), m[6] ? Number(m[6]) : 0);
  return Number.isFinite(at) ? at : null;
}

/* ------------------------------------------------------------------------------------------------------------------
 * HIS VERDICT, IN PLAIN WORDS.
 * --------------------------------------------------------------------------------------------------------------- */

 
function pickedWords(label: string): string | null {
  const words = plainWords(label);
  if (words === null) return null;
  return /^[A-Z]$/.test(words) ? words : `“${words}”`;
}



export function verdictWords(form: Pick<AskForm, 'questions'> | null, reply: string | undefined): string | null {
  if (typeof reply !== 'string' || reply.trim() === '') return null;
  if (form === null) return FILES_WORDS.answered;
  const sent = readSentAnswers(form, reply);
  if (sent === null) return FILES_WORDS.answered;
  let picked: string | null = null;
  for (const question of decisionQuestions(form)) {
    if (question.kind !== 'single' && question.kind !== 'segment' && question.kind !== 'yesno') continue;
    const label = (sent.picks[question.id] ?? []).find((l) => l !== OTHER);
    const words = label === undefined ? null : pickedWords(label);
    if (words !== null) { picked = `You picked ${words}`; break; }
  }
  const count = taskCount(form, sent);
  if (count.only !== null && picked === null) {
    const { pair, verdict } = count.only;
    if (pair && (verdict === 'A' || verdict === 'B')) return `You picked ${verdict}`;
    if (pair && verdict === 'Neither') return 'You picked neither';
    if (verdict === 'Pass') return FILES_WORDS.passed;
    if (verdict === 'Fail') return FILES_WORDS.failed;
  }
  if (picked !== null) return picked;
  if (count.total === 0 || count.left === count.total) return FILES_WORDS.answered;
  if (count.passed === count.total) return FILES_WORDS.passed;
  if (count.failed === count.total) return FILES_WORDS.failed;
  return taskSentence(count).replace(/\.$/, '');
}

/* ------------------------------------------------------------------------------------------------------------------
 * THE TWO GROUPS.
 * --------------------------------------------------------------------------------------------------------------- */

/** One eval in the panel. */
export interface LaneEval {
  /** For the list's own bookkeeping only; never drawn. */
  key: string;
  /** The filing a press opens: the newest of the eval's copies. */
  row: AnswerRowRead;
  title: string;
  at: number | null;
   
  verdict: string;
  /** Nothing from him yet and not put away: the gold dot. */
  waiting: boolean;
}

/** One page in the panel. */
export interface LanePage {
  /** For the list's own bookkeeping only; never drawn. */
  key: string;
  /** The note that sent it, at its newest filing. */
  row: AnswerRowRead;
  delivery: Delivery;
  name: string;
  /** One line of what it is, or null when its note says nothing more in plain words. */
  about: string | null;
  at: number | null;
}

export interface LaneFiles {
  evals: LaneEval[];
  pages: LanePage[];
}

/** Is this delivery a page? A delivers row of kind html, or a file row whose path ends in .html. */
export function isPageDelivery(item: Delivery): boolean {
  const path = deliveryPath(item);
  if (path === null) return false;
  if ((item.kindWord ?? '').trim().toLowerCase() === 'html') return true;
  return item.kind === 'file' && /\.html?$/i.test(path);
}

/** Newest first; a row whose time does not read goes last, in the listing's own order. */
function newestFirst<T extends { at: number | null }>(list: T[]): T[] {
  return list
    .map((item, i) => ({ item, i }))
    .sort((a, b) => (b.item.at ?? -Infinity) - (a.item.at ?? -Infinity) || a.i - b.i)
    .map(({ item }) => item);
}

/** Two lines say the same thing when their words match, case and end marks aside. */
function same(a: string, b: string): boolean {
  const even = (s: string): string => s.toLowerCase().replace(/[.!?…]+$/, '').replace(/\s+/g, ' ').trim();
  return even(a) === even(b);
}

/** The lane's rows the panel may show: the inbox's own lane filter, less the notes the lane superseded. */
function shownRows(rows: readonly AnswerRowRead[], address: LaneAddress): AnswerRowRead[] {
  const mine = laneRows(rows, address);
  const struck = struckAnswers(mine);
  return mine.filter((row) => !struck.has(answerId(row.lane, row.file, rowHost(row))));
}

/** The lane's evals, newest first. */
export function laneEvals(rows: readonly AnswerRowRead[], address: LaneAddress, marks: AnswerMarks = {}): LaneEval[] {
  const evals = shownRows(rows, address).filter((row) => rowKind(row) === 'eval');
  const out: LaneEval[] = [];
  for (const group of answerGroups(evals)) {
    const filings = groupFilings(group);
    const newest = newestFirst(filings.map((row) => ({ row, at: filedAt(row) })))[0]!;
    const head = rowHeadText(newest.row);
    const form = head === null ? null : answerAsk(head);
    const reply = filings.find((row) => typeof row.reply === 'string' && row.reply.trim() !== '')?.reply;
    const said = verdictWords(form, reply);
    const cleared = filings.some((row) => isCleared(marks, row));
    const title = plainWords(form?.title) ?? plainWords(rowTitle(newest.row)) ?? FILES_WORDS.anEval;
    out.push({
      key: group.key,
      row: newest.row,
      title,
      at: newest.at,
      verdict: said ?? (cleared ? FILES_WORDS.notAnswered : FILES_WORDS.waiting),
      waiting: said === null && !cleared,
    });
  }
  return newestFirst(out);
}

/** The lane's pages, newest first, one row per page at its newest filing. */
export function lanePages(rows: readonly AnswerRowRead[], address: LaneAddress): LanePage[] {
  const byPath = new Map<string, LanePage>();
  for (const row of shownRows(rows, address)) {
    const head = rowHeadText(row);
    if (head === null) continue;
    const at = filedAt(row);
    for (const delivery of answerDelivers(head)) {
      if (!isPageDelivery(delivery)) continue;
      const path = deliveryPath(delivery)!;
      const was = byPath.get(path);
      if (was !== undefined && (was.at ?? -Infinity) >= (at ?? -Infinity)) continue;
      const name = plainWords(delivery.label) ?? plainWords(rowTitle(row)) ?? FILES_WORDS.aPage;
      const about = [rowLeadSentence(row), rowFirstBullet(row)]
        .map((line) => plainWords(line))
        .find((line): line is string => line !== null && !same(line, name)) ?? null;
      byPath.set(path, { key: `${rowHost(row)}\u0000${path}`, row, delivery, name, about, at });
    }
  }
  return newestFirst([...byPath.values()]);
}

/** Both groups for one lane. */
export function laneFilesOf(rows: readonly AnswerRowRead[], address: LaneAddress, marks: AnswerMarks = {}): LaneFiles {
  return { evals: laneEvals(rows, address, marks), pages: lanePages(rows, address) };
}

/* ------------------------------------------------------------------------------------------------------------------
 * THE ONE LIST: EVERYTHING THE LANE SENT HIM (ask 0635e2).
 * --------------------------------------------------------------------------------------------------------------- */

 
export interface LaneFile {
  /** For the list's own bookkeeping only; never drawn. */
  key: string;
  /** How a press opens it: an eval on the eval screen, a page by its card's door, a web address by the card's own link
   *  door (ask 1cc7cd: a website or a prototype at an address is one press away), any other note where the inbox opens
   *  it. */
  opens: 'eval' | 'page' | 'link' | 'note';
  /** The filing a press opens. */
  row: AnswerRowRead;
  /** The page a page row opens, or the address a link row opens; null for any other row. Never drawn. */
  delivery: Delivery | null;
   
  word: string;
  title: string;
  /** An eval's verdict, else one line of what it is, or null when it says nothing more in plain words. */
  line: string | null;
  at: number | null;
  /** Nothing has come back from him and it is not put away: an eval, a question, a decision or steps. The gold dot. */
  waiting: boolean;
  /** What it is, by the panel's filters (ask 1cc7cd): one of the five, or Everything alone. */
  filter: FileFilter;
  /** Open now: on the lane's stage, in a tab, or a browser standing at its address. */
  open: boolean;
  /** The one press a prototype or a website row is, in words ("Open live", "Open site"); null for any other row. */
  door: string | null;
}

/* ------------------------------------------------------------------------------------------------------------------
 * WHAT A THING IS: THE FILTERS (ask 1cc7cd).
 * --------------------------------------------------------------------------------------------------------------- */

/** The filters, in the order the row draws them: Everything last. */
export const FILE_FILTERS = ['prototypes', 'designs', 'websites', 'documents', 'media', 'everything'] as const;

export type FileFilter = (typeof FILE_FILTERS)[number];

 
export const FILTER_WORDS: Readonly<Record<FileFilter, string>> = {
  prototypes: 'Prototypes',
  designs: 'Designs',
  websites: 'Websites',
  documents: 'Documents',
  media: 'Media',
  everything: 'Everything',
};

/** EVERY TYPE OF MESSAGE UNDER EXACTLY ONE FILTER (components/kinds/slug's fourteen). The looks he judges are Designs
 *  (pictures to judge, two to compare); films and sounds, judged or handed, are Media, as a picture handed to him is; a
 *  page that runs is a Website ("pages and live sites"), and a page that reads, a PDF, a sheet or a deck, writing to
 *  judge and a report's page are Documents; a web address is a Website. A question, a decision and steps ask him for
 *  something: they are messages, not things, and stand under Everything alone. A prototype is found by the readings
 *  after this one (the note's stated kind, the lane's prototype, the delivery's own words). */
export const KIND_FILTERS: Readonly<Record<KindSlug, FileFilter>> = {
  picture: 'media',
  gallery: 'designs',
  film: 'media',
  sound: 'media',
  page: 'websites',
  document: 'documents',
  writing: 'documents',
  pair: 'designs',
  question: 'everything',
  decision: 'everything',
  action: 'everything',
  update: 'documents',
  file: 'documents',
  link: 'websites',
};

/** WHAT A NOTE'S OWN STATED KIND SAYS (law 14), where it names a thing; the rest (done, report, progress, words,
 *  judge, steps, question, decision) leave it to the type. */
const STATED_FILTERS: Readonly<Partial<Record<StatedKind, FileFilter>>> = {
  prototype: 'prototypes',
  website: 'websites',
  looks: 'designs',
  document: 'documents',
  media: 'media',
  sound: 'media',
};

/** The words that name a prototype or a site, in a press's words, a label or an address. */
const PROTOTYPE_WORDS = /\bprototyp/i;
const SITE_WORDS = /\b(?:web ?)?sites?\b/i;

/** Is this delivery a web address? */
function isLinkDelivery(item: Delivery): boolean {
  return item.kind === 'url' || isWebUrl(item.href ?? '');
}

/** THE MAIN THING A NOTE HANDS HIM: the delivery its card's one press names (lib/primaryAction), else its first web
 *  address; null when it hands him nothing he can open. */
export function mainDelivery(delivers: readonly Delivery[]): Delivery | null {
  const at = primaryDeliveryIndex(delivers);
  if (at >= 0) return delivers[at] ?? null;
  return delivers.find(isLinkDelivery) ?? null;
}

/** WHAT THE DELIVERY'S OWN WORDS SAY IT IS: its press's words first (the lane's `action:`), then, for a web address, its
 *  label and the address itself. A page's label is not read: a report about a prototype is a document. Exported for the
 *  folder's reading of one delivery (lib/laneSaved `keptKindOfDelivery`). */
export function deliveryWordsSay(item: Delivery | null): FileFilter | null {
  if (item === null) return null;
  const action = item.action ?? '';
  if (PROTOTYPE_WORDS.test(action)) return 'prototypes';
  if (SITE_WORDS.test(action)) return 'websites';
  if (isLinkDelivery(item) && PROTOTYPE_WORDS.test(`${item.label ?? ''} ${item.href ?? ''}`)) return 'prototypes';
  return null;
}

/** What the reading of a row needs that only the app has: the lane's prototype (lib/laneProto), the page reader's word
 *  on a page it has read (components/kinds/page/pageDoc `handedPageRead`), and what is open now. All optional. */
export interface LaneFileReading {
  proto?: { host: string; lane: string; file: string } | null;
  reads?: (row: AnswerRowRead) => 'document' | 'page' | undefined;
  open?: OpenNow;
}

/** What is open now, as the app holds it. */
export interface OpenNow {
  /** Notes on the lane's stage or in a tab, by their id (lib/answers `answerId`). */
  notes: ReadonlySet<string>;
  /** Files open in a tab, by their path. */
  paths: ReadonlySet<string>;
  /** Addresses a browser stands at. */
  urls: ReadonlySet<string>;
}

/** An address as a browser holds it, so a trailing slash or a fragment never hides that it is open. */
export function sameAddress(href: string): string {
  return href.trim().replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();
}

/** The type of the thing a row stands for: the note's own for its main delivery or a note, and for any other page the
 *  page's own (a details page is a report's, any other an unread page, a document). */
function thingSlug(row: AnswerRowRead, item: Delivery | null, reading: LaneFileReading): KindSlug {
  const head = rowHeadText(row);
  const main = head === null ? null : mainDelivery(answerDelivers(head));
  if (item !== null && main !== null && deliveryPath(item) !== deliveryPath(main)) {
    return isDetailsPage(deliveryPath(item) ?? '') ? 'update' : 'document';
  }
  return kindSlugOf(row, reading.reads?.(row));
}

/** WHICH FILTER A ROW STANDS UNDER, by the reading in this file's head. `item` is the page or address the row opens,
 *  else null. */
export function fileFilterOf(row: AnswerRowRead, item: Delivery | null, reading: LaneFileReading = {}): FileFilter {
  const slug = thingSlug(row, item, reading);
  

  if (slug === 'page' && openKindOf(row, reading.reads?.(row)) === 'prototype') return 'prototypes';
  const base = KIND_FILTERS[slug];
  if (base === 'everything') return base;
  const head = rowHeadText(row);
  const stated = head === null ? null : answerKind(head);
  /* A question asks him whatever kind it states: shipped's reading lets a stated kind choose the presenter, so the
   * category is read here, and a question's prototype words never move it. */
  if (rowKind(row) !== 'eval' && rowCategory(row) === 'QUESTION') return 'everything';
  const said = stated === null ? undefined : STATED_FILTERS[stated];
  if (said !== undefined) return said;
  /* A LANE'S LIVE PROTOTYPE AT ITS OWN ADDRESS is a prototype whatever else the note says (lib/protoAddress): it runs on
   * the prototype stage, its chat beside it. */
  if (prototypeDeliveryOf(row) !== null) return 'prototypes';
  const proto = reading.proto ?? null;
  if (proto !== null && proto.file === row.file && proto.lane === row.lane && proto.host === rowHost(row)) return 'prototypes';
  if (rowKind(row) !== 'eval') {
    const thing = item ?? (head === null ? null : mainDelivery(answerDelivers(head)));
    const words = deliveryWordsSay(thing);
    if (words !== null) return words;
    /* A report says nothing about what the thing is: one that hands him a web address is a Website. */
    if (stated === 'report' && thing !== null && isLinkDelivery(thing)) return 'websites';
    /* A report that hands him nothing he can open is a message: Everything alone. */
    if (slug === 'update' && thing === null) return 'everything';
  }
  return base;
}

/** The kind's word for a row under a filter: an eval stays an Eval whatever it judges; a prototype and a website say so. */
function thingWord(filter: FileFilter, opens: LaneFile['opens'], fallback: string): string {
  if (opens === 'eval') return 'Eval';
  if (filter === 'prototypes') return FILES_WORDS.prototype;
  if (filter === 'websites') return FILES_WORDS.website;
  return fallback;
}

/** The one press a row is, in words, for a prototype or a website the press opens itself. */
function doorWords(filter: FileFilter, opens: LaneFile['opens']): string | null {
  if (opens !== 'page' && opens !== 'link') return null;
  if (filter === 'prototypes') return FILES_WORDS.openLive;
  if (filter === 'websites') return FILES_WORDS.openSite;
  return null;
}

/** Is it open now? Its note on the stage or in a tab, its file in a tab, or a browser at its address. */
function openNow(row: AnswerRowRead, item: Delivery | null, open: OpenNow | undefined): boolean {
  if (open === undefined) return false;
  if (open.notes.has(answerId(row.lane, row.file, rowHost(row)))) return true;
  if (item === null) return false;
  const path = deliveryPath(item);
  if (path !== null && open.paths.has(path)) return true;
  return item.href !== null && open.urls.has(sameAddress(item.href));
}



export const FILE_WORDS: Readonly<Record<KindSlug, string>> = {
  picture: 'Picture',
  gallery: 'Eval',
  film: 'Film',
  sound: 'Sound',
  page: 'Page',
  document: 'Document',
  writing: 'Eval',
  pair: 'Eval',
  question: 'Question',
  decision: 'Decision',
  action: 'Steps',
  update: 'Report',
  file: 'File',
  link: 'Link',
};

/** The kind's word for one note. An eval says Eval whatever it judges; a handed page says Page, which is what the
 *  panel opens it as, though SIMUX reads an unrun page as a document until its reader has looked. */
export function fileWord(row: AnswerRowRead): string {
  if (rowKind(row) === 'eval') return 'Eval';
  return FILE_WORDS[kindSlugOf(row)];
}

/** THE LISTING AND THE LANE'S OWN READ, AS ONE: every note once, the listing's own row where both carry it (it is the
 *  row the inbox draws, and the newer of the two), then what only the lane's read brought. */
export function unionRows(listing: readonly AnswerRowRead[], read: readonly AnswerRowRead[]): AnswerRowRead[] {
  const seen = new Set<string>();
  const out: AnswerRowRead[] = [];
  for (const row of [...listing, ...read]) {
    const id = answerId(row.lane, row.file, rowHost(row));
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(row);
  }
  return out;
}

/** Does this note ask him for something? Then it opens as the note it is, whatever it carries. */
function asksHim(row: AnswerRowRead): boolean {
  const slug = kindSlugOf(row);
  return slug === 'question' || slug === 'decision' || slug === 'action';
}

/** EVERYTHING THE LANE SENT HIM, newest first: its evals as the Evals group read them, its pages as the Pages group
 *  read them, and every other note it filed, each named as its inbox row names it, with its kind's word and its lead
 *  line. `rows` is the union of the listing and the lane's own read ({@link unionRows}). */
export function laneFileList(
  rows: readonly AnswerRowRead[], address: LaneAddress, marks: AnswerMarks = {}, reading: LaneFileReading = {},
): LaneFile[] {
  const out: LaneFile[] = [];
  for (const item of laneEvals(rows, address, marks)) {
    const filter = fileFilterOf(item.row, null, reading);
    out.push({
      key: `eval\u0000${item.key}`, opens: 'eval', row: item.row, delivery: null, word: 'Eval', title: item.title,
      line: item.verdict, at: item.at, waiting: item.waiting, filter, open: openNow(item.row, null, reading.open), door: null,
    });
  }
  const shown = shownRows(rows, address).filter((row) => rowKind(row) !== 'eval');
  const paged = new Set<AnswerRowRead>();
  for (const page of lanePages(shown, address)) {
    if (asksHim(page.row)) continue;
    paged.add(page.row);
    const filter = fileFilterOf(page.row, page.delivery, reading);
    out.push({
      key: `page\u0000${page.key}`, opens: 'page', row: page.row, delivery: page.delivery,
      word: thingWord(filter, 'page', 'Page'), title: page.name, line: page.about, at: page.at, waiting: false, filter,
      open: openNow(page.row, page.delivery, reading.open), door: doorWords(filter, 'page'),
    });
  }
  for (const row of shown) {
    if (paged.has(row)) continue;
    /* A note whose page is listed at a newer filing is that page's older copy: the page's row stands for it. */
    const head = rowHeadText(row);
    const asks = asksHim(row);
    if (!asks && head !== null && answerDelivers(head).some(isPageDelivery)) continue;
    /* A WEB ADDRESS IT HANDS HIM, ONE PRESS AWAY (ask 1cc7cd): a note whose one door is an address opens it, named by its
     * label, as a page row is. Any other note opens where the inbox opens it. */
    const link = !asks && kindSlugOf(row, reading.reads?.(row)) === 'link' && head !== null
      ? answerDelivers(head).find(isLinkDelivery) ?? null
      : null;
    const noteTitle = plainWords(rowTitle(row)) ?? plainWords(row.question) ?? FILES_WORDS.aNote;
    const title = (link === null ? null : plainWords(link.label)) ?? noteTitle;
    const line = [rowLeadSentence(row), rowFirstBullet(row)]
      .map((text) => plainWords(text))
      .find((text): text is string => text !== null && !same(text, title)) ?? null;
    const opens: LaneFile['opens'] = link === null ? 'note' : 'link';
    const filter = fileFilterOf(row, link, reading);
    const replied = typeof row.reply === 'string' && row.reply.trim() !== '';
    /* Open now by its note, or by the thing it hands him: an address, or a file open in a tab. */
    const thing = link ?? (head === null ? null : mainDelivery(answerDelivers(head)));
    out.push({
      key: `note\u0000${answerId(row.lane, row.file, rowHost(row))}`, opens, row, delivery: link,
      word: thingWord(filter, opens, fileWord(row)), title, line, at: filedAt(row),
      waiting: asks && !replied && !isCleared(marks, row), filter, open: openNow(row, thing, reading.open),
      door: doorWords(filter, opens),
    });
  }
  return newestFirst(out);
}

/* ------------------------------------------------------------------------------------------------------------------
 * THE SCOPE, THE SEARCH, THE COUNTS, AND THE FILTER IT OPENS ON (ask 1cc7cd).
 * --------------------------------------------------------------------------------------------------------------- */

/** The scopes, in the order the second row draws them. */
export const FILE_SCOPES = ['active', 'recent', 'all'] as const;

export type FileScope = (typeof FILE_SCOPES)[number];

 
export const SCOPE_WORDS: Readonly<Record<FileScope, string>> = { active: 'Active', recent: 'Recent', all: 'All' };

/** What Recent reaches back to, in days. */
export const RECENT_DAYS = 7;
const RECENT_MS = RECENT_DAYS * DAY_MS;

/** How many of the lane's newest things say what it is working on now. */
export const LEAD_SAMPLE = 5;

/** Is this row in the scope? */
export function inScope(file: LaneFile, scope: FileScope, now: number): boolean {
  if (scope === 'all') return true;
  if (scope === 'active') return file.waiting || file.open;
  return file.at !== null && now - file.at <= RECENT_MS;
}

/** Text as the search compares it: case, accents and curly marks aside. */
function folded(text: string): string {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').toLowerCase();
}

/** DOES THE ROW'S OWN WORDING HOLD EVERY WORD HE TYPED? Its name, what it is and its line, case and accents aside (never
 *  the press SIMUX draws beside it, which every prototype shares); nothing typed matches every row. */
export function matchesSearch(file: LaneFile, query: string): boolean {
  const terms = folded(query).split(/\s+/).filter((term) => term !== '');
  if (terms.length === 0) return true;
  const words = folded([file.title, file.word, file.line ?? ''].join(' '));
  return terms.every((term) => words.includes(term));
}

/** Is the row under this filter? Everything holds every row. */
export function inFilter(file: LaneFile, filter: FileFilter): boolean {
  return filter === 'everything' || file.filter === filter;
}

/** What the panel shows for one choice of filter, scope and search. */
export interface FilesView {
  /** The rows: the pinned first, in the order he pinned them, then the rest newest first. */
  rows: LaneFile[];
  /** How many rows each filter would show now, in this scope and search. */
  counts: Readonly<Record<FileFilter, number>>;
  /** The filters drawn: those the lane has anything under, in their order, and Everything always. */
  shown: FileFilter[];
  /** The keys of the rows pinned first. */
  pinned: ReadonlySet<string>;
}

/** CAN THIS ROW BE PINNED? A prototype (ask 8b9ff3: "pin a prototype so it stays first"). */
export function pinnable(file: Pick<LaneFile, 'filter'>): boolean {
  return file.filter === 'prototypes';
}

/** THE VIEW: the rows under one filter, in one scope, matching the search, with every filter's count. `pins` is the lane's
 *  pinned rows in the order he pinned them ({@link laneFilesPins}): a pinned row stands first and no scope hides it. */
export function filesView(
  files: readonly LaneFile[], filter: FileFilter, scope: FileScope, query: string, now: number, pins: readonly string[] = [],
): FilesView {
  const pinned = new Set(pins.filter((key) => files.some((file) => file.key === key && pinnable(file))));
  const kept = files.filter((file) => (pinned.has(file.key) || inScope(file, scope, now)) && matchesSearch(file, query));
  const counts = Object.fromEntries(FILE_FILTERS.map((f) => [f, kept.filter((file) => inFilter(file, f)).length])) as Record<FileFilter, number>;
  const shown = FILE_FILTERS.filter((f) => f === 'everything' || files.some((file) => file.filter === f));
  const under = kept.filter((file) => inFilter(file, filter));
  const first = pins.flatMap((key) => under.filter((file) => file.key === key && pinned.has(key)));
  const rest = under.filter((file) => !pinned.has(file.key));
  return { rows: [...first, ...rest], counts, shown, pinned };
}

/** Why the panel opened on its filter: the lane's newest work, his own choice, or no reason worth a line. */
export type OpeningWhy = 'lane' | 'chose' | null;

/** HIS CHOICE OF FILTER FOR A LANE, and when he made it. */
export interface FilterChoice {
  filter: FileFilter;
  at: number;
}

/** THE FILTER THE PANEL OPENS ON, by the order in this file's head: his choice while nothing newer has come from the
 *  lane; else the filter most of the lane's newest things of the last {@link RECENT_DAYS} days stand under, the newest
 *  breaking a tie; else his choice; else Everything. A choice whose filter the lane has nothing under no longer counts. */
export function openingFilter(files: readonly LaneFile[], chose: FilterChoice | null, now: number): { filter: FileFilter; why: OpeningWhy } {
  const things = newestFirst(files.filter((file) => file.filter !== 'everything'));
  const held = chose !== null && (chose.filter === 'everything' || things.some((file) => file.filter === chose.filter)) ? chose : null;
  const newest = things[0];
  if (held !== null && (newest === undefined || (newest.at ?? -Infinity) <= held.at)) return { filter: held.filter, why: 'chose' };
  const lead = things.filter((file) => file.at !== null && now - file.at <= RECENT_MS).slice(0, LEAD_SAMPLE);
  if (lead.length > 0) {
    const tally = new Map<FileFilter, number>();
    for (const file of lead) tally.set(file.filter, (tally.get(file.filter) ?? 0) + 1);
    /* The newest first in `lead`, so the first to reach the top count is the newest of the tied. */
    let best = lead[0]!.filter;
    for (const file of lead) if ((tally.get(file.filter) ?? 0) > (tally.get(best) ?? 0)) best = file.filter;
    return { filter: best, why: 'lane' };
  }
  if (held !== null) return { filter: held.filter, why: 'chose' };
  return { filter: 'everything', why: null };
}

/** THE SCOPE IT OPENS IN: his own for this lane, else Recent; where that shows nothing under the filter, Recent, then
 *  All, so the panel never opens on an empty list it could fill. */
export function openingScope(files: readonly LaneFile[], filter: FileFilter, chose: FileScope | null, now: number): FileScope {
  const wanted = chose ?? 'recent';
  for (const scope of [wanted, 'recent', 'all'] as const) {
    if (files.some((file) => inFilter(file, filter) && inScope(file, scope, now))) return scope;
  }
  return wanted;
}

/** The quiet line that says why the panel opened where it did. */
export function openingLine(filter: FileFilter, why: OpeningWhy): string | null {
  if (why === 'lane') return `This lane’s newest work is ${FILTER_WORDS[filter].toLowerCase()}.`;
  if (why === 'chose') return `${FILTER_WORDS[filter]}, as you left it.`;
  return null;
}

/** The line a list with nothing in it says. */
export function emptyLine(scope: FileScope, query: string): string {
  const typed = query.trim();
  if (typed !== '') return `Nothing here matches “${typed}”.`;
  return scope === 'active' ? FILES_WORDS.noneActive : scope === 'recent' ? FILES_WORDS.noneRecent : FILES_WORDS.noneAll;
}

/* HIS CHOICES, PER LANE, WHILE THE APP RUNS: the filter he pressed and when, and the scope. Never stored. */
const choices = new Map<string, { filter?: FilterChoice; scope?: FileScope }>();

function choiceKey(address: LaneAddress): string {
  return `${address.host}\u0000${address.lane}`;
}

/** His choices for a lane, or nulls. */
export function laneFilesChoice(address: LaneAddress): { filter: FilterChoice | null; scope: FileScope | null } {
  const held = choices.get(choiceKey(address));
  return { filter: held?.filter ?? null, scope: held?.scope ?? null };
}

/** He pressed a filter for this lane. */
export function chooseLaneFilesFilter(address: LaneAddress, filter: FileFilter, at: number = Date.now()): void {
  const key = choiceKey(address);
  choices.set(key, { ...choices.get(key), filter: { filter, at } });
}

/** He pressed a scope for this lane. */
export function chooseLaneFilesScope(address: LaneAddress, scope: FileScope): void {
  const key = choiceKey(address);
  choices.set(key, { ...choices.get(key), scope });
}

/* HIS PINS, PER LANE, WHILE THE APP RUNS (pin in Files, ask 8b9ff3): the rows he pinned, in the order he pinned them.
 * Never stored, as his filter and scope are not. */
const pins = new Map<string, readonly string[]>();
const NO_PINS: readonly string[] = Object.freeze([]);
let pinsVersion = 0;

/** The rows he pinned on this lane, the first pinned first. */
export function laneFilesPins(address: LaneAddress): readonly string[] {
  return pins.get(choiceKey(address)) ?? NO_PINS;
}

/** He pinned a row (it goes after those pinned before it), or unpinned it. */
export function pinLaneFile(address: LaneAddress, rowKey: string, pinned: boolean): void {
  const key = choiceKey(address);
  const was = pins.get(key) ?? NO_PINS;
  if (pinned === was.includes(rowKey)) return;
  pins.set(key, Object.freeze(pinned ? [...was, rowKey] : was.filter((k) => k !== rowKey)));
  pinsVersion += 1;
  listeners.forEach((fn) => fn());
}

/** This lane's pins, for a component: it redraws when they change. */
export function useLaneFilesPins(address: LaneAddress): readonly string[] {
  useSyncExternalStore(subscribe, () => pinsVersion, () => pinsVersion);
  return laneFilesPins(address);
}

/* THE KEY'S ONE DOT, read on every store change by every lane header's key, so it is worked out once per listing and
 * per set of marks and then only looked up. */
const waitingCache = new WeakMap<readonly AnswerRowRead[], { marks: AnswerMarks; lanes: Set<string> }>();

/** Does this lane hold an eval waiting for him? The gold dot on its Files key. */
export function laneHasWaitingEval(rows: readonly AnswerRowRead[], address: LaneAddress, marks: AnswerMarks = {}): boolean {
  let held = waitingCache.get(rows);
  if (held === undefined || held.marks !== marks) {
    const lanes = new Set<string>();
    const seen = new Set<string>();
    for (const row of rows) {
      const lane = `${rowHost(row)}\u0000${row.lane}`;
      if (seen.has(lane)) continue;
      seen.add(lane);
      if (laneEvals(rows, { host: rowHost(row), lane: row.lane }, marks).some((e) => e.waiting)) lanes.add(lane);
    }
    held = { marks, lanes };
    waitingCache.set(rows, held);
  }
  return held.lanes.has(`${address.host}\u0000${address.lane}`);
}

/* ------------------------------------------------------------------------------------------------------------------
 * WHICH LANE'S PANEL IS OPEN: one at a time, runtime only.
 * --------------------------------------------------------------------------------------------------------------- */

let openSeat: string | null = null;
const listeners = new Set<() => void>();

/** The seat whose Files panel is open, or null. */
export function laneFilesOpenSeat(): string | null {
  return openSeat;
}

/** Open one seat's panel (closing any other), or close it with null. */
export function setLaneFilesOpen(seat: string | null): void {
  if (openSeat === seat) return;
  openSeat = seat;
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Whether this seat's panel is open, for a component: it redraws when that changes. */
export function useLaneFilesOpen(seat: string): boolean {
  return useSyncExternalStore(subscribe, () => openSeat === seat, () => openSeat === seat);
}




let autoList = false;

/** Whether the folder key opens this old list (a test of it) instead of his folder. */
export function useLaneFilesAutoList(): boolean {
  return useSyncExternalStore(subscribe, () => autoList, () => autoList);
}

/** Tests of the old list only: the folder key opens it again, or his folder once more. */
export function setLaneFilesAutoListForTest(on: boolean): void {
  if (autoList === on) return;
  autoList = on;
  listeners.forEach((fn) => fn());
}

/** Tests only: every panel shut, every lane's choices and pins forgotten, and the key back on his folder. */
export function resetLaneFilesForTest(): void {
  openSeat = null;
  choices.clear();
  pins.clear();
  pinsVersion += 1;
  autoList = false;
  listeners.forEach((fn) => fn());
}
