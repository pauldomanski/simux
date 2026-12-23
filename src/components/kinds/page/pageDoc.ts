

import { useSyncExternalStore } from 'react';
import { answerBody, answerKind, rowHeadText, rowHost, type AnswerRowRead, type Delivery } from '../../../lib/answers';
import { deliveryTarget } from '../../../lib/artifactDelivery';
import { unmarkCut } from '../../../lib/cutMark';
import { deliveredName } from '../../../lib/deliveryDownload';
import { loadDoc, type DocLoad } from '../../../lib/doc';
import { fetchWhy } from '../../../lib/docFetch';
import type { HtmlNode } from '../../../lib/html';
import { doorServesPath } from '../../../lib/livePage';
import { stagePresentation } from '../../../lib/stageMedia';
import { documentKey, type ReadableLocation } from '../../../types/estate';
import { foldOf } from '../fold';
import { handedPageReads, isDetailsPage, kindSlugOf } from '../slug';

/* ---- WHICH PAGE A NOTE HANDS HIM ------------------------------------------------------------------------------------ */

/** The page a note hands him: its delivery, where it lives, and the words that name it. */
export interface PageHanded {
  delivery: Delivery;
  target: ReadableLocation;
  /** The lane's own name for the page (the delivery's label), or its file's name. */
  title: string;
}

/** The page a note hands him, as the stage presents it (lib/stageMedia): its main delivery, an HTML page. Null for a
 *  note that hands him no page. */
export function pageHandedOf(row: AnswerRowRead | null): PageHanded | null {
  if (row === null) return null;
  const presented = stagePresentation(row);
  if (presented.look !== 'page' || presented.delivery === null) return null;
  const target = deliveryTarget(presented.delivery, '~', rowHost(row));
  if (target === null) return null;
  const label = (presented.delivery.label ?? '').trim();
  return { delivery: presented.delivery, target, title: label !== '' ? label : deliveredName(target.path) };
}

/* ---- THE ONE READ, KEPT --------------------------------------------------------------------------------------------- */

/** How many pages are kept read: the newest go on, the oldest go first. */
export const PAGE_DOCS_KEPT = 24;

const read = new Map<string, Extract<DocLoad, { kind: 'html' }>>();
const reading = new Map<string, Promise<DocLoad>>();




/** How many words are kept: one a page, the newest kept, the oldest go first. */
export const PAGE_WORDS_KEPT = 200;

const words = new Map<string, 'document' | 'page'>();
const wordListeners = new Set<() => void>();
let wordsSaid = 0;

/** Whoever draws by the word draws again. Called only from a read's answer or a press, never inside a draw. */
function tellWords(): void {
  wordsSaid += 1;
  for (const listen of [...wordListeners]) listen();
}

function sayWord(key: string, word: 'document' | 'page'): void {
  const was = words.get(key);
  words.delete(key);
  words.set(key, word);
  while (words.size > PAGE_WORDS_KEPT) {
    const oldest = words.keys().next().value;
    if (oldest === undefined) break;
    words.delete(oldest);
  }
  if (was === word) return;
  tellWords();
}

function subscribeWords(listen: () => void): () => void {
  wordListeners.add(listen);
  return () => { wordListeners.delete(listen); };
}

/** The rule's word on the page an unasked note hands him, or undefined while it is unread (kinds/slug `kindSlugOf`). */
export function handedPageRead(row: AnswerRowRead | null): 'document' | 'page' | undefined {
  const handed = pageHandedOf(row);
  return handed === null ? undefined : words.get(docKey(handed.target));
}

/** A PAGE THAT IS STILL UNREAD, which the rule will judge when it is (no word yet, and a word would change how the note
 *  opens): the stage draws its neutral loading state for it, never the reader's or the page's own frame, so the first
 *  frame drawn is already the right one or none. Only a details page under inbox-details/ is such a page (a report until
 *  a word 'page' makes it a prototype); an HTML file anywhere else is a page from the first frame, read or not (pages
 *  wave 8, 19 Nov 2026). Always false once a word is said, for a page that could not be read
 *  ({@link handedPageReadFailed}), and for a note the rule never reaches (a lane's live prototype at its own address, a
 *  note that asks him something). */
export function handedPageAwaits(row: AnswerRowRead | null): boolean {
  if (row === null || handedPageRead(row) !== undefined || pageHandedOf(row) === null) return false;
  /* A PAGE THAT COULD NOT BE READ IS NOT STILL "OPENING" (the checker's probes A and A2, 18 Nov 2026): the stage's loading
   * line would stand for ever; it ends here, and the reader says in plain words that the page could not be read. */
  if (handedPageReadFailed(row)) return false;
  return kindSlugOf(row, 'page') !== kindSlugOf(row);
}

/** A PAGE DRAWN AHEAD OF ITS READ: unread, drawn as the page meanwhile, while its bytes, once read, could make it
 *  something else. Read it behind the page, so the bytes still decide (the folding inbox, 13 Nov 2026: the kinds are
 *  SIMUX's, never a lane's). It reads NOTHING for a page outside inbox-details/ (task 848): that page's word comes from
 *  bytes SIMUX fetches anyway ({@link prototypeControlsShown}), so no read is added to its first open, as on c9bc5d01f.
 *  It reads only as the one read without a press does (see the rule at the top). */
export function readPageBehind(row: AnswerRowRead | null): void {
  if (row === null || handedPageRead(row) !== undefined) return;
  const handed = pageHandedOf(row);
  if (handed === null || !isDetailsPage(handed.target.path) || kindSlugOf(row, 'document') === kindSlugOf(row)) return;
  void readPageDoc(handed.target);
}




/** THE PROTOTYPE'S OWN CONTROLS MAY STAND for this note's page (see the rule above): false only while the page's word
 *  could still make the note the report and has not said 'page'. Pure: reads the word held here and the note. */
export function prototypeControlsShown(row: AnswerRowRead | null): boolean {
  if (row === null) return true;
  if (handedPageRead(row) === 'page') return true;
  return kindSlugOf(row, 'document') === kindSlugOf(row, 'page');
}

/** THE PAGE'S OWN TEXT, FETCHED ANYWAY, SAYS WHAT IT IS (rule 2 above): the running frame's copy of the note's own page,
 *  from the door. Only for the page the note hands him, and only from the fetch's answer, never inside a draw. */
export function sayHandedPageBytes(row: AnswerRowRead | null, path: string, text: string): void {
  const handed = pageHandedOf(row);
  if (handed === null || handed.target.path !== path) return;
  sayWord(docKey(handed.target), handedPageReads(text, handed.target.path));
}

/** The same word, drawn again whenever a read gives a new one. */
export function useHandedPageRead(row: AnswerRowRead | null): 'document' | 'page' | undefined {
  useSyncExternalStore(subscribeWords, () => wordsSaid, () => wordsSaid);
  return handedPageRead(row);
}

function docKey(target: ReadableLocation): string {
  return documentKey(target);
}

/** The pages that could not be read on their last press: they end on words, and nothing reads them until a press. */
const ended = new Set<string>();

/** True when the page's last read could not read it and no word is said: it reads "could not be read" in the reader, in
 *  plain words, and is read again only on the next press, which puts "Opening <its name>" up while it reads. */
export function handedPageReadFailed(row: AnswerRowRead | null): boolean {
  const handed = pageHandedOf(row);
  if (handed === null) return false;
  const key = docKey(handed.target);
  return !words.has(key) && ended.has(key);
}

/** The page as last read, or null when it has not been read here yet. */
export function pageDocNow(target: ReadableLocation): Extract<DocLoad, { kind: 'html' }> | null {
  return read.get(docKey(target)) ?? null;
}

/** A number a page's key moves up each time its held bytes change, so a view reads them again. */
const versions = new Map<string, number>();
const versionListeners = new Set<() => void>();

function subscribeVersions(listen: () => void): () => void {
  versionListeners.add(listen);
  return () => { versionListeners.delete(listen); };
}

/** The page's own version here: moves when a read brought bytes other than those held. */
export function usePageDocVersion(target: ReadableLocation): number {
  const key = docKey(target);
  return useSyncExternalStore(subscribeVersions, () => versions.get(key) ?? 0, () => versions.get(key) ?? 0);
}

function keep(key: string, load: Extract<DocLoad, { kind: 'html' }>): void {
  read.delete(key);
  read.set(key, load);
  while (read.size > PAGE_DOCS_KEPT) {
    const oldest = read.keys().next().value;
    if (oldest === undefined) break;
    read.delete(oldest);
  }
}

const FAILED: DocLoad = { kind: 'failed', detail: 'The page could not be read.' };

async function loadOnce(target: ReadableLocation): Promise<DocLoad> {
  try {
    return await loadDoc(target, 'html');
  } catch {
    return FAILED;
  }
}



export const PAGE_BUSY_RETRY_MS: readonly number[] = [2_000, 5_000, 10_000];

function againLater(load: DocLoad): boolean {
  if (load.kind !== 'failed') return false;
  const why = fetchWhy(load.detail);
  return why === 'busy' || why === 'stalled';
}

async function loadPatiently(target: ReadableLocation): Promise<DocLoad> {
  let load = await loadOnce(target);
  for (const wait of PAGE_BUSY_RETRY_MS) {
    if (!againLater(load)) break;
    await new Promise<void>((done) => { setTimeout(done, wait); });
    load = await loadOnce(target);
  }
  return load;
}

/** A good read: held, its word said, and every view told when its bytes are not the ones held. */
function took(key: string, target: ReadableLocation, load: Extract<DocLoad, { kind: 'html' }>): Extract<DocLoad, { kind: 'html' }> {
  const was = read.get(key);
  ended.delete(key);
  if (was !== undefined && was.text === load.text) {
    keep(key, was);
    sayWord(key, handedPageReads(was.text, target.path));
    return was;
  }
  keep(key, load);
  sayWord(key, handedPageReads(load.text, target.path));
  versions.set(key, (versions.get(key) ?? 0) + 1);
  for (const listen of [...versionListeners]) listen();
  return load;
}

/** THE ONE READ OF A PAGE, started by a press or by the one read without a press, and shared by everyone who asks while
 *  it goes on. With bytes held it is one read behind them; with none, a failure ends the page on words. */
function startRead(key: string, target: ReadableLocation): Promise<DocLoad> {
  const going = reading.get(key);
  if (going !== undefined) return going;
  const endedBefore = ended.has(key);
  const asked = (async (): Promise<DocLoad> => {
    const load = await loadPatiently(target);
    if (load.kind === 'html') return took(key, target, load);
    /* BEHIND HELD BYTES a failed read leaves them as they are, and says no word. */
    const held = read.get(key);
    if (held !== undefined) return held;
    ended.add(key);
    return load;
  })().finally(() => {
    reading.delete(key);
    /* A page that ended on words, or stopped ending: whoever draws by it draws again (the loading line gives way to the
     * words). A new word is told by `sayWord` and new bytes by their version; the same bytes tell no one. Always from the
     * read's own answer, never inside a draw. */
    if (ended.has(key) !== endedBefore) tellWords();
  });
  reading.set(key, asked);
  return asked;
}

/** READ THE PAGE FOR A VIEW, which reads nothing that is held or ended (see the rule at the top): the held bytes, the read
 *  going on, the ending of a page that could not be read, or, for a page with nothing held and no ending, the one read
 *  without a press. `fresh` is the reader's own RELOAD button, which is a press. */
export function readPageDoc(target: ReadableLocation, opts?: { fresh?: boolean }): Promise<DocLoad> {
  if (opts?.fresh === true) return pressPageDoc(target);
  const key = docKey(target);
  const held = read.get(key);
  if (held !== undefined) return Promise.resolve(held);
  const going = reading.get(key);
  if (going !== undefined) return going;
  if (ended.has(key)) return Promise.resolve(FAILED);
  return startRead(key, target);
}

/** Read the page now, ahead of any draw, when the note hands a page the rule has not judged and nothing is held or ended
 *  (the stage, askAhead and the hover on its row call this). It starts only the one read without a press and tells no
 *  one anything while it is called, so it is safe beside a draw. Returns the read going on, or null when none. */
export function readPageAhead(row: AnswerRowRead | null): Promise<DocLoad> | null {
  const handed = pageHandedOf(row);
  if (handed === null) return null;
  const key = docKey(handed.target);
  const going = reading.get(key);
  if (going !== undefined) return going;
  if (!handedPageAwaits(row) || read.has(key) || ended.has(key)) return null;
  return startRead(key, handed.target);
}

/** A PRESS ON A PAGE (see the rule at the top): the held bytes stand, and ONE read goes behind them; a page with nothing
 *  held, or one that ended on words, is read afresh. A read already going on is the press's read. Call it from the
 *  press's own event, never from a draw. */
export function pressPageDoc(target: ReadableLocation): Promise<DocLoad> {
  const key = docKey(target);
  const going = reading.get(key);
  if (going !== undefined) return going;
  /* A page that had ended on words is opening again: "Opening <its name>" stands while it reads, told from the press's own
   * event, never from a draw. */
  const wasEnded = ended.delete(key);
  const asked = startRead(key, target);
  if (wasEnded) tellWords();
  return asked;
}

/** A PRESS ON A NOTE: the page it hands him, if any, is pressed ({@link pressPageDoc}) when it is held or ended here. A page
 *  never read is left to the one read without a press, by whatever first draws it, so a press reads no page nothing
 *  shows. */
export function pressPageOf(row: AnswerRowRead | null | undefined): void {
  const handed = pageHandedOf(row ?? null);
  if (handed === null || row === null || row === undefined) return;
  const key = docKey(handed.target);
  /* A PAGE THE DOOR SERVES ON THE DESIGN STAGE, held and judged, is kept fresh by the door, never by a read (the rule at
   * the top): its second open reads nothing, as c9bc5d01f did. */
  if (read.has(key) && !ended.has(key) && pageDoorRunsOnStage(row, key, handed.target.path)) return;
  if (read.has(key) || ended.has(key) || reading.has(key)) void pressPageDoc(handed.target);
}

/** A PAGE THE DOOR SERVES ON THE DESIGN STAGE (lib/protoStage `pageNoteAsksDoor` reads the same two facts): the door has
 *  said it serves this path, and the note runs as a prototype, by its own word (`kind: prototype`) or by its kind's fold
 *  with the page's word as read. Its frame is the door's own address, so a read of its bytes draws nothing. A details
 *  page or a report the door serves folds as itself, never to the stage's chat, and so is not one. */
function pageDoorRunsOnStage(row: AnswerRowRead, key: string, path: string): boolean {
  if (doorServesPath(path) !== true) return false;
  const head = rowHeadText(row);
  if (head !== null && answerKind(head) === 'prototype') return true;
  return foldOf(row, words.get(key)).opens === 'chat';
}

/** HIS ROW PRESSED AGAIN ON A NOTE STILL STANDING (the lead's call of 18 Nov 2026, striking "a note left standing never
 *  re-reads": a lane that republishes its page at the same path never reached a note he had open, and the reader's Reload
 *  sits in a menu or is not drawn at all): the kept frame stands at once, with no loading line, and ONE silent read goes
 *  behind it. New bytes move the page's version and redraw in place; the same bytes change nothing. Only a page held
 *  here is read: a page that ended on words stays on them until a press, and a page never read is left to the one read
 *  without a press. No other return (the terminal, another lane, HQ, another project) reads anything. */
export function rereadStandingPageOf(row: AnswerRowRead | null | undefined): void {
  const handed = pageHandedOf(row ?? null);
  if (handed === null || row === null || row === undefined) return;
  const key = docKey(handed.target);
  /* ONLY A PAGE THE READER DRAWS: a page the door serves on the design stage reads nothing on his row pressed again, as
   * c9bc5d01f did (the lead's call of 18 Nov 2026, pages wave 5). */
  if (pageDoorRunsOnStage(row, key, handed.target.path)) return;
  if (read.has(key) && !ended.has(key) && !reading.has(key)) void startRead(key, handed.target);
}

/** A PRESS ON ONE OF A NOTE'S DOORS: the note's page is pressed when that door is its page. */
export function pressPageOfDelivery(row: AnswerRowRead, item: Delivery): void {
  const handed = pageHandedOf(row);
  if (handed === null) return;
  const target = deliveryTarget(item, '~', rowHost(row));
  if (target !== null && docKey(target) === docKey(handed.target)) pressPageOf(row);
}

/** Every page forgotten, for a test. */
export function resetPageDocsForTest(): void {
  read.clear();
  reading.clear();
  versions.clear();
  words.clear();
  ended.clear();
  wordsSaid += 1;
}

/* ---- THE PAGE AS A DOCUMENT ----------------------------------------------------------------------------------------- */

/** A page shaped as a document: its title, the paragraph that leads it, and its blocks in reading order. */
export interface PageDoc {
  title: string | null;
  lede: HtmlNode[] | null;
  body: HtmlNode[];
}

const INLINE = new Set<HtmlNode['t']>(['text', 'mark', 'code', 'link', 'break', 'image']);

/** The words of a run of nodes, as one plain line. */
export function pageNodeWords(nodes: readonly HtmlNode[]): string {
  let out = '';
  for (const n of nodes) {
    if (n.t === 'text') out += n.v;
    else if (n.t === 'break') out += ' ';
    else if (n.t === 'image') out += n.alt;
    else if (n.t === 'pre') out += ` ${n.text} `;
    else if (n.t === 'rule') out += ' ';
    else if (n.t === 'list') out += ` ${n.items.map((item) => pageNodeWords(item)).join(' ')} `;
    else if (n.t === 'table') out += ` ${n.rows.map((r) => r.cells.map((c) => pageNodeWords(c.children)).join(' ')).join(' ')} `;
    else if (n.t === 'details') out += ` ${pageNodeWords(n.summary)} ${pageNodeWords(n.children)} `;
    else if (n.t === 'heading' || n.t === 'para' || n.t === 'block' || n.t === 'quote') out += ` ${pageNodeWords(n.children)} `;
    else out += pageNodeWords(n.children);
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** The page's blocks in reading order: its wrappers taken off, and loose words gathered into paragraphs. */
function flatten(nodes: readonly HtmlNode[], out: HtmlNode[]): HtmlNode[] {
  let run: HtmlNode[] = [];
  const endRun = (): void => {
    if (pageNodeWords(run) !== '' || run.some((n) => n.t === 'image')) out.push({ t: 'para', children: run });
    run = [];
  };
  for (const n of nodes) {
    if (INLINE.has(n.t)) { run.push(n); continue; }
    endRun();
    if (n.t === 'block') flatten(n.children, out);
    else out.push(n);
  }
  endRun();
  return out;
}

/** SHAPE THE PAGE: its first top heading is its title (what stands before it is the page's own masthead, and goes), the
 *  paragraph after the title is its lede, and the rest is its body. A page with no top heading keeps every block, under
 *  the title its head names. */
export function shapePageDoc(nodes: readonly HtmlNode[], fallbackTitle: string | null): PageDoc {
  const flat = flatten(nodes, []);
  const at = flat.findIndex((n) => n.t === 'heading' && n.level === 1);
  if (at < 0) return { title: fallbackTitle, lede: null, body: flat };
  const head = flat[at];
  const title = head !== undefined && head.t === 'heading' ? pageNodeWords(head.children) || fallbackTitle : fallbackTitle;
  let rest = flat.slice(at + 1);
  let lede: HtmlNode[] | null = null;
  const first = rest[0];
  if (first !== undefined && first.t === 'para') {
    lede = first.children;
    rest = rest.slice(1);
  }
  return { title, lede, body: rest };
}

/* ---- THE FEW LINES THE CHAT'S CARD SHOWS ---------------------------------------------------------------------------- */

/** A line as it is compared: its cut mark, its closing stop and its spacing taken off. */
export function plainLine(text: string): string {
  return unmarkCut(text).replace(/\s+/g, ' ').replace(/[.!?…]+$/, '').trim();
}

/** How many opening words two lines share before one is taken as the other said again: a page's lede that opens as the
 *  note's own line does ("Four SIMUX updates today, each tested on the hub ...") says it again, in other words. */
export const SAME_OPENING_WORDS = 6;

/** The first `n` words of a line, as compared: lower case, letters and digits only; null for a shorter line. */
function openingWords(text: string, n: number): string | null {
  const words = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w !== '');
  return words.length >= n ? words.slice(0, n).join(' ') : null;
}

/** True when a block says again one of the lines already shown: one holds the other, or both open with the same words. */
export function saysAgain(block: string, shown: readonly string[]): boolean {
  const plain = plainLine(block);
  if (plain === '') return false;
  const opening = openingWords(plain, SAME_OPENING_WORDS);
  return shown.some((line) => {
    const said = plainLine(line);
    if (said === '') return false;
    return plain.includes(said) || said.includes(plain) || (opening !== null && opening === openingWords(said, SAME_OPENING_WORDS));
  });
}



export function pagePreview(doc: PageDoc, said: readonly string[], limit = 360): string {
  const blocks: string[] = [];
  const take = (words: string): void => {
    const plain = words.replace(/\s+/g, ' ').trim();
    if (plain === '' || saysAgain(plain, said)) return;
    blocks.push(plain);
  };
  if (doc.lede !== null) take(pageNodeWords(doc.lede));
  for (const n of doc.body) {
    if (blocks.join(' ').length >= limit) break;
    if (n.t === 'para' || n.t === 'quote') take(pageNodeWords(n.children));
    else if (n.t === 'list') for (const item of n.items) take(pageNodeWords(item));
  }
  return blocks.join(' ');
}

/** WHAT THE NOTE ITSELF SAYS beyond its headline: its paragraphs and points as plain lines, for a page that could not be
 *  read here, so the card still says what the page is about. */
export function noteWordsOf(row: AnswerRowRead, said: readonly string[]): string {
  if (typeof row.body !== 'string') return '';
  const lines: string[] = [];
  for (const raw of answerBody(row.body).split('\n')) {
    const line = raw.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim();
    if (line === '' || line.startsWith('#') || saysAgain(line, said)) continue;
    lines.push(line);
  }
  return lines.join(' ');
}

/** True when the page's name is a line the chat already shows above its card: the card then leaves its own name out,
 *  and the note's head keeps it. */
export function titleSaid(title: string, said: readonly string[]): boolean {
  const plain = plainLine(title);
  return plain !== '' && said.some((line) => plainLine(line) === plain);
}
