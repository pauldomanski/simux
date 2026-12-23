

import { answerDelivers, rowHeadText, rowLeadSentence, type AnswerRowRead, type Delivery } from './answers';
import { deliveryPath } from './artifactDelivery';
import type { AskItem } from './ask';
import { rowTitle } from './inboxPanelLook';
import { deliveryWordsSay, fileFilterOf, mainDelivery, plainWords, sameAddress } from './laneFiles';
import type { LaneAddress } from './laneMap';
import { rowKind } from './noteKind';
import { extensionOf, isWebUrl } from './openTarget';
import { isWebPageMedia, prototypeDeliveryOf } from './protoAddress';
import { sastWhen } from './requestsQueue';
import { isDetailsPage, kindSlugOf } from '../components/kinds/slug';
import { useStore } from '../store/useStore';
import { documentKey, type DocSourceBase, type ReadableLocation } from '../types/estate';

/* ------------------------------------------------------------------------------------------------------------------
 * THE RECORD.
 * --------------------------------------------------------------------------------------------------------------- */



export const KEPT_KINDS = ['page', 'prototype', 'document', 'picture', 'film', 'eval', 'note', 'pdf', 'sound', 'file', 'link'] as const;

export type KeptKind = (typeof KEPT_KINDS)[number];

/** A page running on the stage, as the door serves it: enough to put it up again (lib/stagePage `openPageOnStage`). Its
 *  sha may be older than the page by the time he opens it; the live page asks the door for the newest by itself
 *  (lib/livePage). */
export interface KeptPage {
  id: string;
  media: string;
  sha256: string;
  w: number;
  h: number;
  alt: string;
}

/** HOW A KEPT THING OPENS AGAIN, exactly as it opened:
 *   note  a note on its lane's stage: its own card (a document read in SIMUX's type, a picture, a PDF, a question), or
 *         the eval screen
 *   page  a note's page running on the stage, the prototype window (lib/stagePage)
 *   doc   a file or a page the lane opened, on its stage, by the place the chat's door named (the store's `openDoc`)
 *   web   an address in the lane's browser, on its stage (lib/laneStageDoor `openBrowserOnStage`) */
export type KeptRef =
  | { kind: 'note'; host: string; lane: string; file: string; as: 'card' | 'eval' }
  | { kind: 'page'; host: string; lane: string; file: string; page: KeptPage }
  | { kind: 'doc'; location: ReadableLocation }
  | { kind: 'web'; address: string };

/** What a surface hands the folder when he presses Keep. */
export interface KeptThing {
  kind: KeptKind;
  /** Its name in plain words: never a path, a file name, an id or a code. */
  title: string;
  ref: KeptRef;
}

/** One thing in a lane's folder. */
export interface KeptEntry extends KeptThing {
  /** Its reference as one word ({@link keptId}): for the folder's own bookkeeping, never drawn. */
  id: string;
  /** When he kept it, in epoch ms. */
  savedAt: number;
}

/** Every lane's folder, by {@link laneKeptKey}, newest kept first. Never mutated: a change is a new map. */
export type LaneKept = Readonly<Record<string, readonly KeptEntry[]>>;

/** The row estate.json carries: the lane's box and name, and the thing. The id is worked out again on the read. */
export interface SavedKept {
  host: string;
  lane: string;
  kind: KeptKind;
  title: string;
  ref: KeptRef;
  savedAt: number;
}

/** The most things one lane's folder keeps. */
export const KEPT_MAX = 200;

const NONE: readonly KeptEntry[] = Object.freeze([]);

/** One lane's folder in the map: its box and its name. */
export function laneKeptKey(address: LaneAddress): string {
  return `${address.host}\u0000${address.lane}`;
}

/** A thing's id: its reference as one word. A page keeps one id across its versions (its path, never its sha); an
 *  address is compared as a browser holds it (lib/laneFiles `sameAddress`). A lane's live prototype at its own address
 *  is one thing whichever note brought it (the header): its lane and its address, the note left out. */
export function keptId(ref: KeptRef): string {
  switch (ref.kind) {
    case 'note': return `note\u0000${ref.host}\u0000${ref.lane}\u0000${ref.file}`;
    case 'page':
      if (isWebPageMedia(ref.page.media)) return `page\u0000${ref.host}\u0000${ref.lane}\u0000\u0000${sameAddress(ref.page.media)}`;
      return `page\u0000${ref.host}\u0000${ref.lane}\u0000${ref.file}\u0000${ref.page.media}`;
    case 'doc': return `doc\u0000${documentKey(ref.location)}`;
    case 'web': return `web\u0000${sameAddress(ref.address)}`;
    default: return '';
  }
}

/** One lane's folder, newest kept first (an empty list for a lane that kept nothing). */
export function keptOf(map: LaneKept, address: LaneAddress): readonly KeptEntry[] {
  const key = laneKeptKey(address);
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key]! : NONE;
}

/** Whether this lane's folder holds the thing with this id. */
export function isKeptIn(map: LaneKept, address: LaneAddress, id: string): boolean {
  return keptOf(map, address).some((entry) => entry.id === id);
}

/** The map with this thing at the top of the lane's folder, kept at `at`. A thing already kept keeps one row, moved to the
 *  top with its new name and time. Past {@link KEPT_MAX}, the oldest goes. */
export function withKept(map: LaneKept, address: LaneAddress, thing: KeptThing, at: number): LaneKept {
  const id = keptId(thing.ref);
  const rest = keptOf(map, address).filter((entry) => entry.id !== id);
  const entry: KeptEntry = Object.freeze({ id, kind: thing.kind, title: thing.title, ref: thing.ref, savedAt: at });
  return { ...map, [laneKeptKey(address)]: Object.freeze([entry, ...rest].slice(0, KEPT_MAX)) };
}

/** The map without this id in the lane's folder; a folder left empty is dropped. The same map comes back when the id was
 *  not kept, so a press that changes nothing writes nothing. */
export function withoutKept(map: LaneKept, address: LaneAddress, id: string): LaneKept {
  if (!isKeptIn(map, address, id)) return map;
  const key = laneKeptKey(address);
  const next: Record<string, readonly KeptEntry[]> = { ...map };
  const list = keptOf(map, address).filter((entry) => entry.id !== id);
  if (list.length === 0) delete next[key];
  else next[key] = Object.freeze(list);
  return next;
}

/* ------------------------------------------------------------------------------------------------------------------
 * ESTATE.JSON: read defensively, written only while something is kept.
 * --------------------------------------------------------------------------------------------------------------- */

function text(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function filled(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}

function size(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}

function record(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null;
}

const BASE_FROM: ReadonlySet<DocSourceBase['from']> = new Set<DocSourceBase['from']>([
  'terminal working directory', 'document directory', 'answer note convention',
]);

/** A file's place as estate.json carries it: on this Mac by its path, or on a host by its host and path, with the base
 *  its path was read against when it has one. */
function readLocation(v: unknown): ReadableLocation | null {
  const o = record(v);
  if (o === null) return null;
  const path = filled(o.path);
  if (path === null) return null;
  if (o.kind === 'local') return { kind: 'local', path };
  if (o.kind !== 'remote') return null;
  const host = text(o.host);
  if (host === null) return null;
  const b = record(o.base);
  const basePath = b === null ? null : text(b.path);
  const from = b !== null && typeof b.from === 'string' && BASE_FROM.has(b.from as DocSourceBase['from'])
    ? b.from as DocSourceBase['from'] : null;
  return basePath !== null && from !== null
    ? { kind: 'remote', host, path, base: { path: basePath, from } }
    : { kind: 'remote', host, path };
}

function readPage(v: unknown): KeptPage | null {
  const o = record(v);
  if (o === null) return null;
  const id = filled(o.id);
  const media = filled(o.media);
  const sha256 = text(o.sha256);
  const w = size(o.w);
  const h = size(o.h);
  const alt = text(o.alt);
  if (id === null || media === null || sha256 === null || w === null || h === null || alt === null) return null;
  return { id, media, sha256, w, h, alt };
}

/** A reference as estate.json carries it, or null for one this build cannot open. */
export function readKeptRef(v: unknown): KeptRef | null {
  const o = record(v);
  if (o === null) return null;
  if (o.kind === 'note' || o.kind === 'page') {
    const host = text(o.host);
    const lane = filled(o.lane);
    const file = filled(o.file);
    if (host === null || lane === null || file === null) return null;
    if (o.kind === 'note') {
      return o.as === 'card' || o.as === 'eval' ? { kind: 'note', host, lane, file, as: o.as } : null;
    }
    const page = readPage(o.page);
    return page === null ? null : { kind: 'page', host, lane, file, page };
  }
  if (o.kind === 'doc') {
    const location = readLocation(o.location);
    return location === null ? null : { kind: 'doc', location };
  }
  if (o.kind === 'web') {
    const address = filled(o.address);
    return address !== null && isWebUrl(address.trim()) ? { kind: 'web', address: address.trim() } : null;
  }
  return null;
}

/** THE FOLDERS AN ESTATE FILE HOLDS, read defensively: a row that is not a whole thing (a lane, a known kind, a name in
 *  plain words, a reference this build can open, a real time) is dropped on its own, never the whole read. Each folder is
 *  newest kept first, one row per thing, capped as a keep is. Anything but a list reads as no folder at all. */
export function readLaneKept(raw: unknown): LaneKept {
  if (!Array.isArray(raw)) return {};
  const lists = new Map<string, KeptEntry[]>();
  for (const row of raw) {
    const o = record(row);
    if (o === null) continue;
    const host = text(o.host);
    const lane = filled(o.lane);
    const kind = typeof o.kind === 'string' && (KEPT_KINDS as readonly string[]).includes(o.kind) ? o.kind as KeptKind : null;
    const title = plainWords(text(o.title));
    const ref = readKeptRef(o.ref);
    const savedAt = typeof o.savedAt === 'number' && Number.isFinite(o.savedAt) && o.savedAt > 0 ? o.savedAt : null;
    if (host === null || lane === null || kind === null || title === null || ref === null || savedAt === null) continue;
    const key = laneKeptKey({ host, lane });
    const list = lists.get(key) ?? [];
    const id = keptId(ref);
    if (list.length >= KEPT_MAX || list.some((entry) => entry.id === id)) continue;
    list.push(Object.freeze({ id, kind, title, ref, savedAt }));
    lists.set(key, list);
  }
  const out: Record<string, readonly KeptEntry[]> = {};
  for (const [key, list] of lists) {
    out[key] = Object.freeze([...list].sort((a, b) => b.savedAt - a.savedAt));
  }
  return out;
}

/** estate.json's `laneKept`: every folder's rows, each lane's newest first, or null while no lane keeps anything (the key
 *  is then not written at all). */
export function savedLaneKept(map: LaneKept): SavedKept[] | null {
  const out: SavedKept[] = [];
  for (const [key, list] of Object.entries(map)) {
    const cut = key.indexOf('\u0000');
    if (cut < 0) continue;
    const host = key.slice(0, cut);
    const lane = key.slice(cut + 1);
    for (const entry of list) out.push({ host, lane, kind: entry.kind, title: entry.title, ref: entry.ref, savedAt: entry.savedAt });
  }
  return out.length === 0 ? null : out;
}

/* ------------------------------------------------------------------------------------------------------------------
 * THE WORDS: one place, in the app's voice, no dashes.
 * --------------------------------------------------------------------------------------------------------------- */

export const KEPT_WORDS = {
  /** The control in a surface's head, at rest and once pressed; a second press takes it out, and it says Save to folder
   *  again. */
  keep: 'Save to folder',
  kept: 'In folder',
  /** What one press does: the control's tip and its name for a screen reader, each opening with its visible words. */
  keepSay: 'Save to folder, so it stays in this lane',
  keptSay: 'In folder. Press to take it out',
  /** The folder key's name and tip, with how many it holds. */
  key: 'Folder',
  keyCount: (count: number): string => `Folder, ${count} saved`,
  /** The panel's title. */
  title: 'Saved in this agent',
  /** The empty folder's one line. */
  empty: 'Nothing saved yet. Press Save on anything you open to keep it here.',
  /** A row's remove control: its tip and its name. */
  remove: 'Take out of the folder',
  /** The word before a row's time ({@link keptWhen}). */
  when: 'saved',
   
  kinds: {
    page: 'Page',
    prototype: 'Prototype',
    document: 'Document',
    picture: 'Picture',
    film: 'Film',
    eval: 'Eval',
    note: 'Note',
    pdf: 'PDF',
    sound: 'Sound',
    file: 'File',
    link: 'Web link',
  } as Readonly<Record<KeptKind, string>>,
  /** A thing whose own name is not plain words. */
  unnamed: {
    page: 'A page from this lane',
    prototype: 'A prototype from this lane',
    document: 'A document from this lane',
    picture: 'A picture from this lane',
    film: 'A film from this lane',
    eval: 'An eval from this lane',
    note: 'A note from this lane',
    pdf: 'A PDF from this lane',
    sound: 'A sound from this lane',
    file: 'A file from this lane',
    link: 'A web link from this lane',
  } as Readonly<Record<KeptKind, string>>,
} as const;

/** When it was saved, as a row's line says it: "saved 14:05 (SAST)" today, "saved Wed 4 Nov, 21:00 (SAST)" before. */
export function keptWhen(at: number, now: number): string {
  return `${KEPT_WORDS.when} ${sastWhen(at, now)}`;
}




/** The most characters a name runs to: two lines of a folder row at the panel's narrowest. */
export const KEPT_TITLE_MAX = 90;

/** The endings files carry, read off a token so its words can stand. "Build 9.1" keeps its number. */
const FILE_ENDING = /\.(?:html?|md|markdown|png|jpe?g|gif|webp|avif|bmp|svg|pdf|txt|rtf|json|ya?ml|toml|csv|tsv|zip|tar|gz|mp4|mov|m4v|webm|mp3|wav|m4a|aac|ogg|flac|pptx?|docx?|xlsx?|odt|ods|odp|key|numbers|pages|sh|py|rs|ts|tsx|js|mjs|cjs|css|log|conf)$/i;
/** A date or a moment written as code: "2026-11-05", "2026-11-05T17:53Z". */
const ISO_STAMP = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:?\d{2}(?::?\d{2})?Z?)?$/i;
/** The arrows a door's words or a label may carry, and the marks that stand in for them. */
const ARROWS = /(?:->|=>|<-|[\u2190-\u21ff\u2794\u2798-\u27bf\u27f5-\u27ff\u2b05-\u2b07\u2b95\u203a\u2039\u00bb\u00ab])/g;
/** The words a door's own verb may be followed by, which mark it as the verb and not the start of a name. */
const DETERMINERS = new Set(['the', 'a', 'an', 'your', 'our', 'my', 'his', 'her', 'their', 'its', 'this', 'these', 'that', 'those']);
/** A closing clause that only says how long the thing is: ", two pages", "(12 slides)", ", six seconds". */
const LENGTH_CLAUSE = /\s*[,(]\s*(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)\s+(?:pages?|slides?|sheets?|seconds?|minutes?)\)?$/i;
/** A last word that ends with its own full stop, so the stop stays. */
const ABBREVIATION = /\b(?:Dr|Mr|Mrs|Ms|Mx|Prof|St|Jr|Sr|vs|etc|No|Co|Ltd|Inc)\.$/;
/** The marks a token may stand between in a sentence, taken off before it is judged. */
const TOKEN_EDGE = /^[\s"'([{\u201c\u2018]+|[\s"')\]},;:!?\u201d\u2019]+$/g;

/** A token's own words, or null when it is an id, a code, a stamp or a path to one, which no person reads as a name. A
 *  file's name reads as its words; a path reads as its file's name. */
function tokenWords(raw: string): string | null {
  const core = raw.replace(TOKEN_EDGE, '');
  if (core === '') return raw;
  const named = /^~?\//.test(core) ? core.slice(core.lastIndexOf('/') + 1) : core;
  if (ISO_STAMP.test(named.replace(/[.,]$/, ''))) return null;
  if (FILE_ENDING.test(named)) {
    const stem = named.replace(FILE_ENDING, '');
    /* A digit in a run of three or more joined parts is an id ("ask-20261021-inbox"), and so is any part that is one. */
    if (/\d/.test(stem) && stem.split(/[-_.]+/).filter(Boolean).length >= 3) return null;
    const words = stem.replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (words === '' || plainWords(words) === null) return null;
    return words;
  }
  if (named !== core) return plainWords(named) === null ? null : named;
  return plainWords(core) === null ? null : raw;
}

/** "Read Brief" reads "Brief" and "Open the roadmap" reads "The roadmap": a door's own verb before what it opens goes. A
 *  name that only starts with the word keeps it ("Open day plan"), and the verb alone is no name at all. */
function withoutDoorVerb(words: string): string {
  if (/^(?:read|open|view)$/i.test(words)) return '';
  const m = /^(?:read|open|view)\s+(\S+)(.*)$/i.exec(words);
  if (m === null) return words;
  const next = m[1]!;
  const rest = m[2]!.trim();
  return DETERMINERS.has(next.toLowerCase()) || rest === '' ? `${next}${rest === '' ? '' : ` ${rest}`}` : words;
}

/** A name that runs past two lines ends at its last clause before the limit, else its last whole word. Never dots. */
function withinTwoLines(words: string): string {
  if (words.length <= KEPT_TITLE_MAX) return words;
  const head = words.slice(0, KEPT_TITLE_MAX + 1);
  let cut = -1;
  for (const m of head.matchAll(/[,;:]\s|\s\(|[.!?]\s/g)) if ((m.index ?? 0) >= 24) cut = m.index!;
  if (cut < 0) cut = head.lastIndexOf(' ');
  return (cut > 0 ? head.slice(0, cut) : head.slice(0, KEPT_TITLE_MAX)).replace(/[\s,;:]+$/, '');
}

/** THE TITLE RULE, on any words: the name as the folder draws it, or '' when nothing of it reads as a name. */
export function cleanKeptTitle(raw: string | null | undefined): string {
  let words = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (words === '') return '';
  words = words.replace(ARROWS, ' ');
  /* No dash reaches him: one between words reads as a comma, one between two numbers as "to". */
  words = words.replace(/\s+[\u2013\u2014]\s+/g, ', ').replace(/(\d)\s*[\u2013\u2014]\s*(\d)/g, '$1 to $2').replace(/[\u2013\u2014]/g, ' ');
  words = words.split(' ').map(tokenWords).filter((token): token is string => token !== null && token !== '').join(' ');
  words = words.replace(/\s+/g, ' ').replace(/\s+([,;:.!?])/g, '$1').replace(/^[\s,;:.!?|/\\\-]+/, '').replace(/[\s,;:!?|/\\\-]+$/, '');
  words = withoutDoorVerb(words);
  if (words.endsWith('.') && !ABBREVIATION.test(words)) words = words.replace(/\.+$/, '');
  words = words.replace(LENGTH_CLAUSE, '');
  words = withinTwoLines(words.trim());
  /* A capital first letter, unless its first word carries its own (an "iPhone" stays one). */
  if (/^[a-z][a-z'’]*(?:\s|$)/.test(words)) words = `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
  return plainWords(words) ?? '';
}

/** A NAME IN PLAIN WORDS, or the kind's own words when there is none: the name as the title rule cleans it ("brand
 *  review.pdf" reads "Brand review"), else "A page from this lane". Never a path, a file name, a code or a dot cut. */
export function keptTitle(raw: string | null | undefined, kind: KeptKind): string {
  const said = cleanKeptTitle(raw);
  return said !== '' ? said : KEPT_WORDS.unnamed[kind];
}

/** WHAT A NOTE IS CALLED IN THE FOLDER, by the title rule: what it hands him, by that delivery's own label ("Monday brief
 *  for Dr. Pebble"), else the note's lead sentence, else the name its inbox row gives it (lib/inboxPanelLook
 *  `rowTitle`); the first that reads as a name once cleaned. A details page is the note's own account, never the thing it
 *  hands him, so its label is not the name. */
export function keptNoteTitle(row: AnswerRowRead, kind: KeptKind): string {
  const head = rowHeadText(row);
  /* A LANE'S LIVE PROTOTYPE AT ITS OWN ADDRESS is named by its own delivers row's label ("Orchard Prototype"), even
   * where the note also hands him a page (the header). */
  const proto = prototypeDeliveryOf(row);
  const main = proto !== null ? proto.delivery : head === null ? null : mainDelivery(answerDelivers(head));
  const label = main === null || isDetailsPage(deliveryPath(main) ?? '') ? '' : main.label ?? '';
  for (const said of [label, rowLeadSentence(row) ?? '', rowTitle(row)]) {
    const name = cleanKeptTitle(said);
    if (name !== '') return name;
  }
  return KEPT_WORDS.unnamed[kind];
}



export function keptKindOf(
  row: AnswerRowRead | null,
  as: 'card' | 'eval' | 'page',
  opts: { reads?: 'document' | 'page'; option?: boolean; address?: boolean } = {},
): KeptKind {
  if (as === 'eval') return 'eval';
  const filter = row === null ? null : fileFilterOf(row, null, { reads: () => opts.reads });
  if (as === 'page') return opts.option === true || opts.address === true || filter === 'prototypes' ? 'prototype' : 'page';
  if (row === null) return 'note';
  if (rowKind(row) === 'eval') return 'eval';
  const main = mainOf(row);
  switch (filter) {
    case 'prototypes': return 'prototype';
    /* A web address it hands him is a web link; a page the lane made is a page. */
    case 'websites': return main !== null && deliveryPath(main) === null && isWebUrl((main.href ?? '').trim()) ? 'link' : 'page';
    /* A PDF is a PDF; a file that opens in its own app (a sheet, a deck, a zip) is a file; the rest is read as a document. */
    case 'documents': {
      const path = main === null ? null : deliveryPath(main);
      if (path === null || isDetailsPage(path)) return 'document';
      const kind = keptKindOfFile(path, false);
      /* A page the lane made is a page (Evals' press, 6 Nov step-08b, read it as a document); a details page stays a document. */
      return kind === 'pdf' || kind === 'file' || kind === 'page' ? kind : 'document';
    }
    case 'designs': return 'eval';
    case 'media': {
      const slug = kindSlugOf(row, opts.reads);
      return slug === 'film' ? 'film' : slug === 'picture' ? 'picture' : slug === 'sound' ? 'sound' : 'note';
    }
    default: return 'note';
  }
}

/** The main thing a note hands him (lib/laneFiles `mainDelivery`), or null. */
function mainOf(row: AnswerRowRead): Delivery | null {
  const head = rowHeadText(row);
  return head === null ? null : mainDelivery(answerDelivers(head));
}

/** A running page as the folder keeps it. */
export function keptPageOf(item: Pick<AskItem, 'id' | 'media' | 'sha256' | 'w' | 'h' | 'alt'>): KeptPage {
  return { id: item.id, media: item.media, sha256: item.sha256, w: item.w, h: item.h, alt: item.alt };
}

/** The page again as the stage runs it: an ask item of kind page, as lib/stagePage builds one for a page door. */
export function askItemOf(page: KeptPage): AskItem {
  return {
    id: page.id, media: page.media, sha256: page.sha256, thumbSha256: '', posterSha256: null, w: page.w, h: page.h,
    kind: 'page', duration: null, alt: page.alt, compare: null, compareSha256: null, checks: [], refusal: null,
  };
}

/* ------------------------------------------------------------------------------------------------------------------
 * WHAT A SURFACE HANDS ITS KEEP CONTROL.
 * --------------------------------------------------------------------------------------------------------------- */

/** THE KEEP CONTROL'S BRIEF, from the surface that opened the thing: the open lane, whose folder it goes in, and the
 *  thing, read when he presses (so a name or a page that changed since it opened is kept as it is now). `id` is the
 *  thing's id for the control's pressed state; a browser's id follows its address, so it names the browser instead. */
export interface KeepSpec {
  host: string;
  lane: string;
  /** The thing's id ({@link keptId}), or null for a browser, whose id is its address now. */
  id: string | null;
  /** The browser's view name (lib/browserPage), for a page in the lane's browser: its address is read live. */
  browser?: string;
  /** The thing as it is at the press, or null when there is nothing to keep (a browser on a new tab). */
  thing: () => KeptThing | null;
}

/** A browser's thing at an address: a page, named by the page's own title, else its host. Null for no web address (a new
 *  tab), which has nothing to keep. */
export function webThing(address: string, title: string): KeptThing | null {
  const at = address.trim();
  if (!isWebUrl(at)) return null;
  let host = '';
  try { host = new URL(at).host; } catch { host = ''; }
  return { kind: 'page', title: keptTitle(title.trim() !== '' ? title : host, 'page'), ref: { kind: 'web', address: at } };
}

/** What a file opened on the stage can be, by its ending. */
const PICTURE_FILE = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg)$/i;
const FILM_FILE = /\.(?:mp4|mov|m4v|webm)$/i;
const SOUND_FILE = /\.(?:mp3|wav|m4a|aac|ogg|flac)$/i;
const PAGE_FILE = /\.(?:html?)$/i;
/** The endings read as words: notes, letters, briefs. Any other ending opens in its own app, a file. */
const WORDS_FILE = new Set(['md', 'markdown', 'txt', 'rtf', 'doc', 'docx', 'odt', 'pages']);

/** WHAT A FILE OR PAGE THE LANE OPENED IS, in the folder's words: a page for an HTML page, a picture, a film, a sound or
 *  a PDF by its ending, a document for words (a note, a brief, a letter), else a file that opens in its own app (a
 *  sheet, a deck, a zip). */
export function keptKindOfFile(path: string, html: boolean): KeptKind {
  if (html || PAGE_FILE.test(path)) return 'page';
  if (PICTURE_FILE.test(path)) return 'picture';
  if (FILM_FILE.test(path)) return 'film';
  if (SOUND_FILE.test(path)) return 'sound';
  const ending = extensionOf(path);
  if (ending === 'pdf') return 'pdf';
  return ending === '' || WORDS_FILE.has(ending) ? 'document' : 'file';
}

/** WHAT ONE FILE A NOTE HANDS HIM IS, in the folder's words (Save to folder on one door of a card, components/kinds/
 *  cardKeep `fileKeepOf`, and the file lines of a card of several files, components/kinds/DoorLooks): a web address
 *  a web link; a file by its kind and its ending ({@link keptKindOfFile}); a page the lane wrote, as the folder reads a
 *  note's own page: a prototype or a site when its door's words say so (lib/laneFiles `deliveryWordsSay`), else a
 *  document, which a plan, an agenda or a brief to read is. */
export function keptKindOfDelivery(item: Delivery): KeptKind {
  const path = deliveryPath(item);
  if (path === null) return 'link';
  const said = deliveryWordsSay(item);
  if (said === 'prototypes') return 'prototype';
  const kind = item.kindWord === 'pdf' ? 'pdf' : keptKindOfFile(path, item.kindWord === 'html');
  if (kind !== 'page') return kind;
  return said === 'websites' ? 'page' : 'document';
}

/** WHAT ONE FILE A NOTE HANDS HIM IS CALLED IN THE FOLDER, by the title rule: its delivers row's own label ("Agenda
 *  PDF"), else its file's name in words ("agenda.pdf" reads "Agenda"), else its door's words less their verb; the first
 *  that reads as a name once cleaned. */
export function keptFileTitle(item: Delivery, kind: KeptKind): string {
  const path = deliveryPath(item) ?? '';
  for (const said of [item.label ?? '', path.slice(path.lastIndexOf('/') + 1), item.action ?? '']) {
    const name = cleanKeptTitle(said);
    if (name !== '') return name;
  }
  return KEPT_WORDS.unnamed[kind];
}

/** THE KEEP BRIEF FOR A FILE OR PAGE THE LANE OPENED (a held piece on the stage): the place the chat's door named, named
 *  by its file's name in words. */
export function docKeep(address: LaneAddress, location: ReadableLocation, name: string, html: boolean): KeepSpec {
  const ref: KeptRef = { kind: 'doc', location };
  const kind = keptKindOfFile(location.path, html);
  return { host: address.host, lane: address.lane, id: keptId(ref), thing: () => ({ kind, title: keptTitle(name, kind), ref }) };
}

/* ------------------------------------------------------------------------------------------------------------------
 * THE HANDS AND THE HOOKS: the store holds the folders (`laneKept`), and every change is one write through it.
 * --------------------------------------------------------------------------------------------------------------- */

/** One lane's folder now. */
export function laneKept(address: LaneAddress): readonly KeptEntry[] {
  return keptOf(useStore.getState().laneKept, address);
}

/** Keep a thing in a lane's folder, at the top. */
export function keepThing(address: LaneAddress, thing: KeptThing, at: number = Date.now()): void {
  const st = useStore.getState();
  st.setLaneKept(withKept(st.laneKept, address, thing, at));
}

/** Take a thing out of a lane's folder. Nothing changes when it was not there. */
export function dropKept(address: LaneAddress, id: string): void {
  const st = useStore.getState();
  const next = withoutKept(st.laneKept, address, id);
  if (next !== st.laneKept) st.setLaneKept(next);
}

/** ONE PRESS OF KEEP: in the folder when it was not, out of it when it was. Answers whether it is kept now. */
export function toggleKept(address: LaneAddress, thing: KeptThing, at: number = Date.now()): boolean {
  const id = keptId(thing.ref);
  if (isKeptIn(useStore.getState().laneKept, address, id)) {
    dropKept(address, id);
    return false;
  }
  keepThing(address, thing, at);
  return true;
}

/** One lane's folder, for a component: it redraws when that folder changes, and for no other lane's. */
export function useLaneKept(address: LaneAddress): readonly KeptEntry[] {
  return useStore((s) => keptOf(s.laneKept, address));
}

/** How many things a lane's folder holds, for its key: a number, so a change elsewhere redraws nothing. */
export function useKeptCount(address: LaneAddress): number {
  return useStore((s) => keptOf(s.laneKept, address).length);
}

/** Whether this lane's folder holds the thing with this id (false for no id). */
export function useIsKept(address: LaneAddress, id: string | null): boolean {
  return useStore((s) => id !== null && isKeptIn(s.laneKept, address, id));
}
