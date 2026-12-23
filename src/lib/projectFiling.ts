/* A PROJECT'S FILING RECORD, MADE FROM ITS LANES' OWN NOTES (files ask 14d2e8, 16 Nov 2026; the files design of 15 Nov
 * 2026, section 2: "A thing is a slot with a stable name per project ... Each delivery of it is one filing; the current
 * version is the newest filing").
 *
 * NO CORE KEEPS A FILING RECORD YET, so the app makes one from what it can already read: every note the project's lanes
 * filed (lib/projectFolder reads them through the inbox's own lane read, by host and lane), each `delivers` row one
 * filing. Pure: the rows in, the record lib/projectRecord `driveFromRecord` draws out, and the counts that say how it was
 * made. Nothing here reads a Mac path, a clock or a locale.
 *
 * WHICH ROWS ARE FILED. A row with a file or a web address. Never a status note (its stated kind is progress) or a deploy.
 * A row whose lane named its thing (`thing:`, lib/answerFields) is always filed: the lane said what it is. Without that
 * word the canon's own rule decides ("Things, not news"): a note that asks him something keeps its rows in the inbox,
 * and a details page (the inbox's own page of a note, components/kinds/slug `isDetailsPage`) is filed only when its
 * label or its press names a living kind (an agenda, a brief, a proposal, a prototype, a report, a deck), as the
 * meeting agendas lanes send as details pages are.
 *
 * WHICH THING A ROW IS A VERSION OF, three rules and no more, in order:
 *   1. THE THING WORD: one thing per word per project, whatever lane wrote it.
 *   2. THE SAME FILE OR ADDRESS as a row filed before: the same document, sent again or rewritten in place.
 *   3. A SUPERSEDES LINK: the note says it replaces an earlier note of the same lane, and exactly one of that note's
 *      filed rows has the same delivery kind and the same press words. Several, or none: no join.
 * Otherwise it is a thing of its own. A kind word alone never joins two rows: read over two projects' real notes on 15
 * Nov, it folded 99 versions into one proposal and 33 into one agenda.
 *
 * THE SAME FILE SENT AGAIN IS NOT A NEW VERSION: the same file or address with the same words stands once, its newest
 * sending for it. The same file with new words is a new version, the file rewritten in place: the canon keeps its record
 * ("A file replaced in place keeps its record, even when its bytes are gone"), so it folds under the newest with its own
 * words, though only the newest bytes remain to open.
 *
 * WHERE A THING LIVES: the folder its newest row names (`folder:`); legal and financial papers in the folder kept apart,
 * shown by name only (the words below, read in the thing's name, its label and its file name, erring toward apart);
 * anything else in To file, for the Lead's tidy. A thing whose rows carry no thing word is marked `unfiled`, so the
 * folder can say it was not filed by its Lead.
 *
 * NAMES ARE THE LANES' OWN WORDS: the thing word, else the newest row's label, else the file's plain name, else what it
 * is. A NAME THE PROJECT DOES NOT GO BY IS NEVER DRAWN: a project whose machine id is not part of its own name (an old
 * private name) never shows that id in a thing's name or a version's line, and never gets a picture the app cannot read
 * first ({@link privateWordOf}). */
import {
  answerDelivers, answerKind, rowHeadText, type AnswerRowRead, type Delivery,
} from './answers';
import { topLevelValue } from './answerFields';
import { deliveryPath } from './deliveryPath';
import { filedAt, plainWords, sameAddress } from './laneFiles';
import { rowKind } from './noteKind';
import { isWebUrl } from './openTarget';
import { primaryDeliveryIndex } from './primaryAction';
import { prototypeAddress } from './protoPort';
import type { RecordFiling, RecordProject, RecordThing } from './projectRecord';
import { isDetailsPage, kindSlugOf } from '../components/kinds/slug';

/* ------------------------------------------------------------------------------------------------------------------
 * THE WORDS IT READS.
 * --------------------------------------------------------------------------------------------------------------- */

/** THE LIVING KINDS, in the order they are tried: a thing that keeps a current version and folds the older ones. */
export const LIVING_KINDS = ['agenda', 'brief', 'proposal', 'prototype', 'report', 'deck'] as const;

export type LivingKind = (typeof LIVING_KINDS)[number];

const LIVING_WORD: Readonly<Record<LivingKind, RegExp>> = {
  agenda: /\bagendas?\b/i,
  brief: /\bbriefs?\b/i,
  proposal: /\bproposals?\b/i,
  prototype: /\bprototypes?\b/i,
  report: /\breports?\b/i,
  deck: /\bdecks?\b/i,
};

/** The living kind a text names, the first in {@link LIVING_KINDS}' order; null when it names none. */
export function livingKindIn(text: string | null | undefined): LivingKind | null {
  const said = text ?? '';
  if (said.trim() === '') return null;
  return LIVING_KINDS.find((kind) => LIVING_WORD[kind].test(said)) ?? null;
}

/** LEGAL AND FINANCIAL PAPERS, by their words: kept apart and shown by name only. The files prototype's own list (its
 *  server kept every such paper off the page by it), read in the thing's name, its label and its file name. */
export const APART_WORDS = /agreement|invoice|contract|privacy|signed|\bnda\b|quotation|\bquotes?\b|receipt|payment|bank|offer letter|\blease\b|statement|\btax\b|payslip|salary/i;

/** The folder kept apart, by the name a lane writes. */
const APART_FOLDER_NAME = /^\s*legal and financial\s*$/i;

/** To file, by the name a lane writes. */
const TO_FILE_NAME = /^\s*to file\s*$/i;

/** A PROJECT'S PRIVATE OLD NAME, as a pattern: its machine id when that id is not part of the name SIMUX shows ("an old
 *  name the client asked not to carry"), letter by letter with an optional space or soft hyphen between; null when the id
 *  is part of the shown name, or too short to tell. The rule the files prototype made its pictures by. */
export function privateWordOf(projectId: string, projectName: string): RegExp | null {
  const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const id = norm(projectId);
  if (id.length < 4 || norm(projectName).includes(id)) return null;
  return new RegExp(id.split('').join('[\\s\\u00ad-]?'), 'i');
}

/** Words that carry the private name are not drawn: null for them. */
function shown(words: string | null, privateWord: RegExp | null): string | null {
  if (words === null) return null;
  return privateWord !== null && privateWord.test(words) ? null : words;
}

/** A file's name as words: its folder and its ending gone, separators as spaces, a trailing stamp or version gone. */
function fileWords(path: string): string | null {
  const base = path.replace(/\/+$/, '').split('/').pop() ?? '';
  const stem = base.replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+(?:\d{8}(?:t\d{4,6}z?)?|v\d+|\d{4} \d{2} \d{2})(?=\s|$)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (stem === '') return null;
  return plainWords(`${stem.charAt(0).toUpperCase()}${stem.slice(1)}`);
}

/** A site's name for a web address with no words of its own. */
function siteWords(href: string): string | null {
  try {
    return new URL(href).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** A word folded for a key: lower case, accents gone, runs of anything else one hyphen. */
function keyWord(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** The press words as one key: case and spacing aside. */
function pressKey(action: string | null): string {
  return (action ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/* ------------------------------------------------------------------------------------------------------------------
 * WHEN A ROW WAS FILED: the note's own `delivered:` stamp, else the stamp its file is named by, else when it was asked.
 * A standing ask (the daily agenda) keeps one `asked:` for weeks, so asked alone would date every version alike.
 * --------------------------------------------------------------------------------------------------------------- */

const FILE_STAMP = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?Z/;

function fileStampTime(file: string): number | null {
  const m = FILE_STAMP.exec(file);
  if (m === null) return null;
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), m[6] ? Number(m[6]) : 0);
  return Number.isFinite(at) ? at : null;
}

/** When a note was filed, epoch ms, or null when nothing on it says. */
export function noteFiledAt(row: AnswerRowRead, head: string | null): number | null {
  const delivered = head === null ? null : topLevelValue(head, 'delivered');
  const at = delivered === null ? Number.NaN : Date.parse(delivered);
  if (Number.isFinite(at)) return at;
  return fileStampTime(row.file) ?? filedAt(row);
}

/* ------------------------------------------------------------------------------------------------------------------
 * THE FILING.
 * --------------------------------------------------------------------------------------------------------------- */

/** How the record was made, counted: for the folder's own tests and for whoever reads it against the notes. */
export interface FilingCounts {
  /** Notes read. */
  notes: number;
  /** Notes with no front matter to read (a listing row past its size ceiling). */
  unread: number;
  /** Status notes, never filed. */
  status: number;
  /** Rows with a file or an address. */
  rows: number;
  /** Rows filed. */
  filed: number;
  /** Rows filed by their thing word, a same file, or a supersedes link. */
  byWord: number;
  bySame: number;
  bySupersedes: number;
  /** Rows that began a thing of their own. */
  alone: number;
  /** Rows left in the inbox: on a note that asks him, or a details page that names no living kind. */
  asks: number;
  details: number;
  /** Things, those in To file, those kept apart. */
  things: number;
  toFile: number;
  apart: number;
}

function noCounts(): FilingCounts {
  return {
    notes: 0, unread: 0, status: 0, rows: 0, filed: 0, byWord: 0, bySame: 0, bySupersedes: 0, alone: 0, asks: 0,
    details: 0, things: 0, toFile: 0, apart: 0,
  };
}

/** One thing as it is gathered: its versions by their file or address, the newest sending of each. */
interface Gathered {
  id: string;
  word: string | null;
  versions: Map<string, { filing: RecordFiling; at: number; order: number; delivery: Delivery }>;
}

/** Does this note ask him something? Then its rows stay in the inbox unless a lane named their thing. */
function asksHim(row: AnswerRowRead): boolean {
  if (rowKind(row) === 'eval') return true;
  const slug = kindSlugOf(row);
  return slug === 'question' || slug === 'decision' || slug === 'action' || slug === 'gallery' || slug === 'pair'
    || slug === 'writing';
}

/** THE PROJECT'S RECORD FROM ITS NOTES. `rows` are every note the project's lanes filed, in any order; `host` is the
 *  machine they are on (blank: the workspace server). Rows of one note are filed in the order the lane wrote them; notes
 *  oldest first, so a later row joins an earlier one. */
export function fileProjectNotes(project: { id: string; name: string }, rows: readonly AnswerRowRead[], host = ''): {
  record: RecordProject;
  counts: FilingCounts;
} {
  const counts = noCounts();
  const privateWord = privateWordOf(project.id, project.name);
  const notes = rows.map((row, index) => {
    const head = rowHeadText(row);
    return { row, head, at: noteFiledAt(row, head), index };
  });
  notes.sort((a, b) => ((a.at ?? 0) - (b.at ?? 0)) || a.row.lane.localeCompare(b.row.lane) || a.row.file.localeCompare(b.row.file));

  const things = new Map<string, Gathered>();
  const byWord = new Map<string, string>();
  const bySame = new Map<string, string>();
  /** What each note filed, by its lane and file: for the supersedes link. */
  const byNote = new Map<string, Array<{ thing: string; kindWord: string; press: string }>>();
  let order = 0;

  for (const { row, head, at } of notes) {
    counts.notes += 1;
    if (head === null || at === null) { counts.unread += 1; continue; }
    if (answerKind(head) === 'progress') { counts.status += 1; continue; }
    const delivers = answerDelivers(head);
    const main = primaryDeliveryIndex(delivers);
    const stated = answerKind(head);
    const asks = asksHim(row);
    const filedHere: Array<{ thing: string; kindWord: string; press: string }> = [];
    delivers.forEach((delivery, index) => {
      if (delivery.kind === 'deploy') return;
      const path = deliveryPath(delivery);
      const href = path === null && delivery.href !== null && isWebUrl(delivery.href) ? delivery.href.trim() : null;
      if (path === null && href === null) return;
      counts.rows += 1;
      const word = plainWords(delivery.thing ?? null);
      if (word === null) {
        if (asks) { counts.asks += 1; return; }
        if (path !== null && isDetailsPage(path) && livingKindIn(`${delivery.label ?? ''} ${delivery.action ?? ''}`) === null) {
          counts.details += 1;
          return;
        }
      }
      const same = path !== null ? `p:${path}` : `a:${sameAddress(href!)}`;
      const kindWord = (delivery.kindWord ?? '').toLowerCase();
      const press = pressKey(delivery.action);
      /* WHICH THING: the word, else the same file or address, else one row of the note this one replaces. */
      let thing: string | null = null;
      if (word !== null) {
        thing = byWord.get(keyWord(word)) ?? `w:${keyWord(word)}`;
        byWord.set(keyWord(word), thing);
        counts.byWord += 1;
      } else if (bySame.has(same)) {
        thing = bySame.get(same)!;
        counts.bySame += 1;
      } else if (row.supersedes !== undefined) {
        const before = byNote.get(`${row.lane}/${row.supersedes}`) ?? [];
        const candidates = [...new Set(before.filter((f) => f.kindWord === kindWord && f.press === press).map((f) => f.thing))];
        if (candidates.length === 1) {
          thing = candidates[0]!;
          counts.bySupersedes += 1;
        }
      }
      if (thing === null) {
        thing = same;
        counts.alone += 1;
      }
      bySame.set(same, thing);
      counts.filed += 1;
      filedHere.push({ thing, kindWord, press });
      const gathered = things.get(thing) ?? { id: thing, word: null, versions: new Map() };
      /* A thing keeps the name its word was first written with; a later row in other capitals is the same thing. */
      if (word !== null && gathered.word === null) gathered.word = word;
      const label = shown(plainWords(delivery.label), privateWord);
      /* A PROTOTYPE, AS THE INBOX READS ONE (ask 0eb0ff): a lane's live prototype address (lib/protoPort, the note's own
       * kind read for a port off the list), or a page or an address on a note of kind prototype; never the estate's own
       * details page. */
      const prototype = prototypeAddress(delivery.href, stated) !== null || (stated === 'prototype'
        && (href !== null || (path !== null && /\.html?$/i.test(path) && !isDetailsPage(path))));
      const filing: RecordFiling = {
        name: label ?? '',
        lane: row.lane,
        time: new Date(at).toISOString(),
        path,
        address: href,
        note: row.file,
        deliveryKind: delivery.kindWord,
        host,
        main: index === main,
        action: delivery.action,
        ...(delivery.folder ? { folder: delivery.folder } : {}),
        ...(prototype ? { prototype: true } : {}),
      };
      /* THE SAME FILE WITH THE SAME WORDS IS ONE VERSION, its newest sending standing for it; new words are a new one. */
      gathered.versions.set(`${same}\u0000${(delivery.label ?? '').trim().toLowerCase()}`, { filing, at, order: order++, delivery });
      things.set(thing, gathered);
    });
    if (filedHere.length > 0) byNote.set(`${row.lane}/${row.file}`, filedHere);
  }

  const placed: RecordThing[] = [];
  const waiting: RecordThing[] = [];
  for (const gathered of things.values()) {
    const versions = [...gathered.versions.values()].sort((a, b) => (b.at - a.at) || (b.order - a.order));
    const newest = versions[0]!;
    const latest = newest.filing;
    const living = livingKindIn(gathered.word)
      ?? livingKindIn(newest.delivery.label) ?? livingKindIn(newest.delivery.action);
    const what = living ?? (latest.prototype === true ? 'prototype' : (latest.deliveryKind ?? 'file').toLowerCase());
    const named = shown(gathered.word, privateWord)
      ?? (latest.name !== '' ? latest.name : null)
      ?? shown(latest.path ? fileWords(latest.path) : latest.address ? siteWords(latest.address) : null, privateWord)
      ?? (living !== null ? `${living.charAt(0).toUpperCase()}${living.slice(1)}` : 'File');
    const folderWord = plainWords(newest.delivery.folder ?? null);
    const papers = `${gathered.word ?? ''} ${newest.delivery.label ?? ''} ${latest.path ?? ''}`;
    const apart = APART_WORDS.test(papers) || (folderWord !== null && APART_FOLDER_NAME.test(folderWord));
    const toFile = !apart && (folderWord === null || TO_FILE_NAME.test(folderWord));
    const thing: RecordThing = {
      id: gathered.id,
      thing: named,
      kind: what,
      folder: apart ? 'Legal and financial' : toFile ? 'To file' : folderWord!,
      latest,
      earlier: versions.slice(1).map((v) => v.filing),
      ...(apart ? { apart: true } : {}),
      ...(gathered.word === null ? { unfiled: true } : {}),
      /* A picture the app cannot read before drawing (a PDF's first page, a photo, a film) is not drawn for a project
       * with a private name; a page's first screen is read before it is drawn (components/projectDrive/PagePicture). */
      ...(privateWord !== null && !/\.html?$/i.test(latest.path ?? '') ? { noPicture: true } : {}),
    };
    if (toFile) waiting.push(thing);
    else placed.push(thing);
    if (apart) counts.apart += 1;
    if (toFile) counts.toFile += 1;
  }
  counts.things = placed.length + waiting.length;
  /* Newest change first, as the filer's record lists its things, so a folder the lanes name beyond the canon's stands
   * in the order its newest thing came. */
  const newestFirst = (a: RecordThing, b: RecordThing): number => b.latest.time.localeCompare(a.latest.time) || a.id.localeCompare(b.id);
  placed.sort(newestFirst);
  waiting.sort(newestFirst);
  return { record: { id: project.id, name: project.name, things: placed, toFile: waiting }, counts };
}
