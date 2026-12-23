


import {
  answerDelivers, answerKind, rowCategory, rowHeadText, type AnswerRowRead, type Delivery, type StatedKind,
} from '../../lib/answers';
import { answerAsk, type AskForm, type AskQuestion } from '../../lib/ask';
import { deliveryPath } from '../../lib/artifactDelivery';
import { isEvalForm } from '../../lib/evalReview';
import { kindOf, noteFacts } from '../../lib/noteKind';
import { extensionOf } from '../../lib/openTarget';
import { detailsPageRunsNothing } from '../../lib/pagePolicy';
import { primaryDeliveryIndex } from '../../lib/primaryAction';
import { prototypeAddress } from '../../lib/protoAddress';

/** Every type of message, in the order a legend draws them: the things he judges, the things he is handed, the things
 *  he answers, then the rest. */
export const KIND_SLUGS = [
  'picture', 'gallery', 'film', 'sound', 'page', 'document', 'writing', 'pair',
  'question', 'decision', 'action', 'update', 'file', 'link',
] as const;

export type KindSlug = (typeof KIND_SLUGS)[number];

/** Each type's plain word, for a screen reader and a legend. */
export const KIND_SLUG_WORDS: Readonly<Record<KindSlug, string>> = {
  picture: 'A picture',
  gallery: 'Pictures to judge',
  film: 'A film',
  sound: 'A sound',
  page: 'A page',
  document: 'A document',
  writing: 'Writing to judge',
  pair: 'Two to compare',
  question: 'A question',
  decision: 'A decision',
  action: 'A step to take',
  update: 'An update',
  file: 'A file',
  link: 'A link',
};

const PICTURE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg']);
const FILM = new Set(['mp4', 'mov', 'm4v', 'webm']);
const SOUND = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac']);
const PAGE = new Set(['html', 'htm']);

/** The type of the first thing a judged form puts in front of him. */
function judgedSlug(form: Pick<AskForm, 'questions'>): KindSlug {
  const judged = form.questions.filter((q) => q.kind === 'gallery' || q.kind === 'eval' || q.kind === 'pair');
  if (judged.some((q) => q.kind === 'pair')) return 'pair';
  const first: AskQuestion | undefined = judged[0];
  if (first === undefined) return 'gallery';
  if (first.kind === 'eval') return first.image === null && first.copy !== null ? 'writing' : 'gallery';
  const item = first.items[0];
  if (item === undefined) return 'gallery';
  if (item.kind === 'video') return 'film';
  if (item.kind === 'audio') return 'sound';
  if (item.kind === 'text') return 'writing';
  if (item.kind === 'page') return 'page';
  return 'gallery';
}

/** Is this path one of the estate's own details pages? */
export function isDetailsPage(path: string): boolean {
  return /\/inbox-details\//.test(path);
}

/** Is this path an HTML page (by its extension)? */
export function isPagePath(path: string): boolean {
  return PAGE.has(extensionOf(path));
}




/** The meta line the estate's details page generator is asked to write into every page's head. */
export const DETAILS_PAGE_META = '<meta name="simux-page" content="details">';

const DETAILS_META = /<meta\b(?=[^>]*\bname\s*=\s*["']?simux-page["'\s>])(?=[^>]*\bcontent\s*=\s*["']?details["'\s/>])[^>]*>/i;
const DETAILS_EYEBROW = /<p class="eyebrow"><b>[^<]{1,12}<\/b> · (?:Details|Breakdown) · /;
const DETAILS_FOOT = /<footer class="foot"><p class="eyebrow">Rendered [^<]{1,120} from the lane(?:'|&#x27;|&#39;)s own notes<\/p><\/footer>/;

/** True when a page's own bytes are the estate's own details page: sealed, and the generator's meta line or both of its
 *  fixed markers. Pure string reads, no DOM. */
export function isEstateDetailsPage(markup: string): boolean {
  const headEnd = /<\/head\s*>/i.exec(markup);
  const head = headEnd === null ? markup.slice(0, 8_192) : markup.slice(0, headEnd.index + headEnd[0].length);
  /* THE SEAL: no script at all, or (since the details tool's 17 Nov 2026 policy) the door's forwarder alone, by its hash
   * (lib/pagePolicy `detailsPageRunsNothing`). */
  if (!detailsPageRunsNothing(markup)) return false;
  if (DETAILS_META.test(head)) return true;
  return DETAILS_EYEBROW.test(markup) && DETAILS_FOOT.test(markup);
}

/** The type a note that asks nothing hands him, read off its main delivery (the one the card's one press names).
 *  `stated` is the note's own word, read for one tie alone: an address on the estate's own host on a port outside the
 *  prototype list (lib/protoPort). */
function handedSlug(delivers: readonly Delivery[], stated: StatedKind | null): KindSlug | null {
  

  if (delivers.some((item) => prototypeAddress(item.href, stated) !== null)) return 'page';
  const at = primaryDeliveryIndex(delivers);
  const delivery = at >= 0 ? delivers[at] ?? null : null;
  /* No file to open: a web address is the note's one door (the main delivery leaves web addresses out on purpose). */
  if (delivery === null) {
    return delivers.some((item) => item.kind === 'url' || (item.href ?? '') !== '') ? 'link' : null;
  }
  const path = deliveryPath(delivery);
  if (path === null) return null;
  const ext = extensionOf(path);
  if (PAGE.has(ext)) return isDetailsPage(path) ? 'update' : 'page';
  if (ext === 'pdf') return 'document';
  if (PICTURE.has(ext)) return 'picture';
  if (FILM.has(ext)) return 'film';
  if (SOUND.has(ext)) return 'sound';
  return 'file';
}




/** What the rule counts in a page's own bytes. */
export interface PageCount {
  /** Its own policy forbids every script. */
  sealed: boolean;
  /** Script elements that run (a data block, a template or an import map runs nothing), and inline handlers. */
  scripts: number;
  /** Form controls: input, textarea, select, button. */
  controls: number;
  /** Inner frames: iframe, frame, object, embed. */
  frames: number;
  canvases: number;
  /** Words of its body's own text, outside its scripts, styles, templates and comments. */
  words: number;
}

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const INERT = /\btype\s*=\s*["']?(?:application\/(?:ld\+)?json|text\/(?:template|x-template|html|plain)|importmap|speculationrules)/i;

/** Count what the rule reads in a page's own markup. */
export function countPage(markup: string): PageCount {
  /* SEALED: its policy forbids every script, or it is the estate's details page that lets only the door's Escape
   * forwarder run, by its hash, and holds no script of its own (lib/pagePolicy `detailsPageRunsNothing`, 17 Nov 2026). */
  const sealed = detailsPageRunsNothing(markup);
  /* Every opening tag counts, closed or not, so a page cut short still runs. */
  let scripts = 0;
  for (const found of markup.matchAll(/<script\b([^>]*)>/gi)) if (!INERT.test(found[1] ?? '')) scripts += 1;
  const bare = markup.replace(SCRIPT, ' ').replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const bodyAt = /<body\b[^>]*>/i.exec(bare);
  const body = bodyAt === null ? bare : bare.slice(bodyAt.index + bodyAt[0].length);
  const count = (pattern: RegExp): number => body.match(pattern)?.length ?? 0;
  scripts += count(/\son[a-z]+\s*=/gi) + count(/javascript:/gi);
  const text = body.replace(/<template\b[^>]*>[\s\S]*?<\/template\s*>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&[#A-Za-z0-9]+;/g, ' ');
  return {
    sealed,
    scripts,
    controls: count(/<(?:input|textarea|select|button)\b/gi),
    frames: count(/<(?:iframe|frame|object|embed)\b/gi),
    canvases: count(/<canvas\b/gi),
    words: text.match(/[A-Za-z0-9][A-Za-z0-9'\u2019]*/g)?.length ?? 0,
  };
}

/** THE RULE'S ONE READ OF A PAGE'S BYTES: 'document' for the estate's own report, 'page' for any page a lane made.
 *  Under inbox-details/ (or with no path) the seal alone makes the report, as since 14 Nov; anywhere else the page must
 *  carry the generator's whole signature ({@link isEstateDetailsPage}; ask 52dbd4, 16 Nov 2026). */
export function handedPageReads(markup: string, path?: string): 'document' | 'page' {
  if (path !== undefined && !isDetailsPage(path)) return isEstateDetailsPage(markup) ? 'document' : 'page';
  return countPage(markup).sealed ? 'document' : 'page';
}

/** THE NOTE'S MAIN DOOR IS AN HTML FILE OUTSIDE inbox-details/, and no door is a lane's live prototype at its address:
 *  a page whose own bytes say whether it is the estate's report or a page the lane made ({@link handedPageReads}). */
function handsLoosePage(delivers: readonly Delivery[], stated: StatedKind | null): boolean {
  if (delivers.some((item) => prototypeAddress(item.href, stated) !== null)) return false;
  const delivery = delivers[primaryDeliveryIndex(delivers)];
  const path = delivery === undefined ? null : deliveryPath(delivery);
  return path !== null && isPagePath(path) && !isDetailsPage(path);
}

/** THE ONE DECISION: the type of a listed note. A row whose body stayed home is read off the front matter the core
 *  sent beside it, as the inbox's own kind is (ship BT item 8b, 19 Oct 2026), so a large page eval is a page and folds
 *  the inbox as a small one does; a row with neither is read off its listed category alone, and reads in full once its
 *  body is there.
 *
 *  `reads` is the rule's word on the details page an unasked note hands him ({@link handedPageReads}), once the reader
 *  has read it (components/kinds/page/pageDoc `handedPageRead`). Left out while the page is unread, the note is the
 *  report it most often is; the word 'page' then sends a page the lane made there to the prototype. An HTML file
 *  outside inbox-details/ is a page from the first frame, read or not, so the stage never waits on its read (pages wave
 *  8, 19 Nov 2026); the word 'document' (its bytes are the estate's own details page) makes it the report (ask 52dbd4),
 *  and the prototype's own controls wait for the word 'page' instead of the stage (task 848, components/kinds/page/pageDoc
 *  `prototypeControlsShown`). A lane's live prototype at its own address is a page from the first frame, read or not. */
export function kindSlugOf(row: AnswerRowRead, reads?: 'document' | 'page'): KindSlug {
  /* Read once per row and body: the inbox asks on every draw of every row. */
  const known = READ.get(row);
  if (known !== undefined && known.body === row.body && known.front === row.frontMatter && known.reads === reads) return known.slug;
  const slug = readSlug(row, reads);
  READ.set(row, { body: row.body, front: row.frontMatter, reads, slug });
  return slug;
}

const READ = new WeakMap<AnswerRowRead, { body: unknown; front: unknown; reads: 'document' | 'page' | undefined; slug: KindSlug }>();



function readSlug(row: AnswerRowRead, reads: 'document' | 'page' | undefined): KindSlug {
  const category = rowCategory(row);
  const head = rowHeadText(row);
  if (head === null) {
    const kind = kindOf({ category, ask: null, delivers: [] });
    return kind === 'eval' ? 'gallery' : kind === 'delivery' ? 'update' : kind;
  }
  const facts = noteFacts(head, category);
  const { ask, delivers } = facts;
  const stated = answerKind(head);
  const handed = handedSlug(delivers, stated);
  

  const unasked = ask === null && category !== 'QUESTION' && category !== 'EVAL' && (facts.options ?? 0) === 0
    && (facts.steps ?? 0) === 0;
  /* THE ESTATE'S OWN DETAILS PAGE SAVED OUTSIDE inbox-details/ IS THE NOTE'S REPORT once bytes SIMUX holds say so (ask
   * 52dbd4, 16 Nov 2026; {@link isEstateDetailsPage}); any other page is the prototype. Unread, it is the page it most
   * often is, and nothing waits for the word (task 848: the 16 Nov rule held every such page's first frame for a read,
   * WebKit book first open 1316 ms against 852 ms); the prototype's own controls wait for it instead
   * (components/kinds/page/pageDoc `prototypeControlsShown`). A page that cannot be read says no word, and stays a page. */
  if (unasked && handed === 'page') return reads === 'document' && handsLoosePage(delivers, stated) ? 'update' : 'page';
  /* A DETAILS PAGE THE LANE MADE ITSELF, read off its bytes once the reader has them ({@link handedPageReads}): a page,
   * the prototype, as his brand board is; the estate's own sealed report stays the note's report (components/kinds/fold
   * `KIND_TIES`, `unread`). */
  if (unasked && handed === 'update' && reads === 'page') return 'page';
  const kind = kindOf(facts);
  if (kind === 'eval') return ask === null ? 'gallery' : judgedSlug(ask);
  if (kind === 'action' || kind === 'decision' || kind === 'question') return kind;
  return handed ?? 'update';
}




/** Which of SIMUX's readers turns a file into a page: Word, a spreadsheet, or a slide deck. */
export type PageReader = 'word' | 'sheet' | 'deck';

/** The files SIMUX turns into a page for its document reader, and the reader each goes to. */
const READ_AS_PAGE: ReadonlyMap<string, PageReader> = new Map<string, PageReader>([
  ['docx', 'word'], ['xlsx', 'sheet'], ['csv', 'sheet'], ['tsv', 'sheet'], ['pptx', 'deck'],
]);

/** The reader SIMUX reads this file with, or null when it opens the file on his Mac. */
export function pageReaderOf(path: string): PageReader | null {
  return READ_AS_PAGE.get(extensionOf(path)) ?? null;
}

/** True when SIMUX reads this file as a page in its document reader. */
export function readsAsPage(path: string): boolean {
  return pageReaderOf(path) !== null;
}

/** The reader the note's file goes to, when its type is a file and its main delivery is one SIMUX reads. */
function rowReader(row: AnswerRowRead): PageReader | null {
  if (kindSlugOf(row) !== 'file') return null;
  const head = rowHeadText(row);
  if (head === null) return null;
  const delivers = answerDelivers(head);
  const delivery = delivers[primaryDeliveryIndex(delivers)];
  const path = delivery === undefined ? null : deliveryPath(delivery);
  return path === null ? null : pageReaderOf(path);
}

/** True when the note hands him a file SIMUX reads as a page: its type is a file and its main delivery is a .docx. */
export function readsAsWordPage(row: AnswerRowRead): boolean {
  return rowReader(row) === 'word';
}

/** True when the note hands him a spreadsheet SIMUX reads as its sheets: a file whose main delivery is an .xlsx, a .csv
 *  or a .tsv. */
export function readsAsSheetPage(row: AnswerRowRead): boolean {
  return rowReader(row) === 'sheet';
}

/** True when the note hands him a slide deck SIMUX reads as its slides: a file whose main delivery is a .pptx. */
export function readsAsDeckPage(row: AnswerRowRead): boolean {
  return rowReader(row) === 'deck';
}




/** True when the note hands him a PDF to read: its type is a document, its main delivery a .pdf, and it is no eval. */
export function readsAsPdfDocument(row: AnswerRowRead): boolean {
  if (kindSlugOf(row) !== 'document') return false;
  const head = rowHeadText(row);
  if (head === null || isEvalForm(answerAsk(head))) return false;
  const delivers = answerDelivers(head);
  const delivery = delivers[primaryDeliveryIndex(delivers)];
  const path = delivery === undefined ? null : deliveryPath(delivery);
  return path !== null && extensionOf(path) === 'pdf';
}

/** The type a note on the stage stands as: a page running there is a page; else the note's own type. */
export function stageKindSlug(row: AnswerRowRead | null, stageKind: 'card' | 'eval' | 'page', reads?: 'document' | 'page'): KindSlug {
  if (stageKind === 'page') return 'page';
  if (row === null) return stageKind === 'eval' ? 'gallery' : 'update';
  return kindSlugOf(row, reads);
}
