


import { answerCategory, answerDelivers, answerKind, answerOptions, type Delivery } from './answerFields';
import { deliveryPath } from './deliveryPath';
import { askBlockLines, type AskForm, type AskQuestion } from './ask';
import { noteSteps } from './noteSteps';
import { prototypeAddress } from './protoPort';

/** The files that make a tile: pictures, then films. */
const PICTURE_ENDINGS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg']);
const FILM_ENDINGS = new Set(['mp4', 'mov', 'webm', 'm4v']);

/** THE TIE'S WORDS: what a lane may state to name the other thing a note hands beside its pictures as the thing handed
 *  (components/kinds/fold `KIND_TIES`, the `pictures` tie). Read only when the note does hand another thing. */
export const OTHER_THING_KINDS: ReadonlySet<string> = new Set(['prototype', 'document', 'website']);

/** Under this many pictures or films nothing is implied: a single picture stays a picture. */
export const IMPLIED_GALLERY_MIN = 2;

/** The line every implied tile carries under its name, in fourteen words, the length an eval question's help holds. */
const TILE_HELP = 'Press Pass if this is right, or Fail if it is not, then say why.';

function endingOf(path: string): string {
  const name = path.split(/[?#]/)[0]?.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
}

function stemOf(path: string): string {
  const name = path.split(/[?#]/)[0]?.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? name : name.slice(0, dot);
}

/** A file name in plain words: "pan-left_2" is "Pan left 2". */
function plainWords(stem: string): string {
  const words = stem.replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim();
  return words === '' ? 'Picture' : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** A tile id from a file name: lower case letters, digits and hyphens. */
function idStem(stem: string): string {
  const id = stem.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return id === '' ? 'item' : id;
}

/** The pictures and films a note hands him, each once, in the note's own order. */
function tilesOf(delivers: readonly Delivery[]): { path: string; label: string | null }[] {
  const seen = new Set<string>();
  const out: { path: string; label: string | null }[] = [];
  for (const delivery of delivers) {
    const path = deliveryPath(delivery);
    if (path === null || path.includes('://')) continue;
    const ending = endingOf(path);
    if (!PICTURE_ENDINGS.has(ending) && !FILM_ENDINGS.has(ending)) continue;
    if (seen.has(path)) continue;
    seen.add(path);
    const label = delivery.label?.trim() ?? '';
    out.push({ path, label: label === '' ? null : label });
  }
  return out;
}

/** The endings of the other things a note may hand beside its pictures: a page, a PDF, an office file. A details page
 *  (under inbox-details/) is only the note's own page, and is no other thing. */
const OTHER_ENDINGS = new Set(['html', 'htm', 'pdf', 'docx', 'xlsx', 'pptx', 'csv', 'tsv']);

/** DOES THE NOTE HAND ANOTHER THING TO OPEN beside its pictures and films: a web address, or a page or document file
 *  that is not its own details page. */
function handsAnotherThing(delivers: readonly Delivery[]): boolean {
  return delivers.some((delivery) => {
    const href = (delivery.href ?? '').trim();
    const path = deliveryPath(delivery);
    if (path === null || path.includes('://')) return /^https?:\/\//i.test(href) || delivery.kind === 'url';
    if (/\/inbox-details\//.test(path)) return false;
    return OTHER_ENDINGS.has(endingOf(path));
  });
}

/** THE GALLERY FORM A NOTE IMPLIES, or null: two or more picture or film deliveries, and nothing in the note that is a
 *  form of its own or says what the note is. */
export function impliedGalleryForm(text: string): AskForm | null {
  /* A cheap read first: this runs for every note the app reads a form from, and most hand no pictures. */
  if (!/\.(?:png|jpe?g|gif|webp|avif|bmp|svg|mp4|mov|webm|m4v)\b/i.test(text)) return null;
  if (askBlockLines(text) !== null) return null;
  const category = answerCategory(text);
  if (category === 'QUESTION' || category === 'DECISION') return null;
  if (answerOptions(text).length > 0) return null;
  if (noteSteps(text).length > 0) return null;
  const delivers = answerDelivers(text);
  const tiles = tilesOf(delivers);
  if (tiles.length < IMPLIED_GALLERY_MIN) return null;
  /* A LANE'S LIVE PROTOTYPE AT ITS OWN ADDRESS is the prototype, its pictures beside it, whatever the note says. */
  if (delivers.some((delivery) => prototypeAddress(delivery.href, answerKind(text)) !== null)) return null;
  /* THE TIE: another thing to open beside the pictures, named the thing handed by the lane's own word. */
  if (handsAnotherThing(delivers)) {
    const stated = answerKind(text);
    if (stated !== null && OTHER_THING_KINDS.has(stated)) return null;
  }
  const used = new Map<string, number>();
  const questions: AskQuestion[] = tiles.map((tile) => {
    const base = idStem(stemOf(tile.path));
    const count = (used.get(base) ?? 0) + 1;
    used.set(base, count);
    const words = tile.label ?? plainWords(stemOf(tile.path));
    return {
      id: count === 1 ? base : `${base}-${count}`,
      text: words,
      help: TILE_HELP,
      image: tile.path,
      alt: words,
      copy: null,
      kind: 'eval',
      options: [{ label: 'Pass', gloss: null }, { label: 'Fail', gloss: null }],
      items: [],
      itemsDropped: 0,
      section: null,
      other: false,
      preselect: false,
      lines: 'one',
      placeholder: null,
      low: null,
      high: null,
    };
  });
  return { title: 'Pictures to judge', intro: null, onSend: null, onDecide: null, questions, dropped: 0 };
}
