


import { isMap, isScalar, isSeq, parseDocument, type Document, type Pair, type Scalar } from 'yaml';
import { answerHeader, unquoteScalar } from './answerHeader';
import type { MediaVerdict } from './media';
import { impliedGalleryForm } from './impliedGallery';

/** The nine question shapes, and no tenth.
 *
 *  `multi` and `single` draw the same full width rows and differ only in the
 *  mark and in how many may be on at once. `segment` is the two to four short
 *  choices in one pill row, which is the shape for a question whose answers are
 *  a scale rather than a list. `yesno` is that pill with two cells, `scale` is
 *  that pill with its rungs and a word at each end, and `text` is a box for the
 *  answer no option could carry. `eval` is one picture and a verdict on it, and
 *  `gallery` is a round of media, each tile with a verdict of its own. `pair`
 *  is one task written twice, the two pieces side by side, judged A, B or
 *  Neither (2026-10-13). */
export type AskKind = 'multi' | 'single' | 'segment' | 'yesno' | 'scale' | 'text' | 'eval' | 'gallery' | 'pair';



export interface AskOption {
  label: string;
  gloss: string | null;
  recommended?: true;
}





export type AskItemRefusal = 'unnamed' | 'unservable';

/** ONE MEDIA TILE ON A GALLERY QUESTION, as the note filed it.
 *
 *  The shape is the media door spec's section 7 and this reader mirrors
 *  ~/.dmux/bin/askform.py key for key, exactly as the rest of this file
 *  mirrors it: a field one of them reads and the other does not is a note that
 *  files on the estate and draws wrong here.
 *
 *  THE NUMBERS ARE THE POINT. `w` and `h` are the sidecar's, at filing time, so
 *  the grid holds every box before a byte of media loads and the bottom line
 *  never moves. `sha256` and `thumbSha256` are the door's own tokens: the full
 *  picture is `/m/<sha256>` and the tile is `/t/<thumbSha256>`, and nothing
 *  here builds a path out of `media`, which is a file name on another machine.
 *
 *  `refusal` is why this tile cannot be judged, decided once at read time, so
 *  the card draws words rather than a hole and the reply carries no line for a
 *  tile nothing could be said about. */
export interface AskItem {
  /** Stable, and never the sha. It leads this tile's own reply line. */
  id: string;
  /** The absolute path of the file, under a door root. Read for the caption's
   *  sake and never turned into a source: the bytes come through the door. */
  media: string;
  sha256: string;
  thumbSha256: string;
  /** A video's poster, which the door serves like a thumbnail. */
  posterSha256: string | null;
  w: number;
  h: number;
  

  kind: 'image' | 'video' | 'audio' | 'text' | 'page';
  /** A PAGE'S SIZE IN BYTES, from its sidecar at filing time. Only a page item
   *  carries it, as the estate's own reader writes it on a page and drops it on
   *  every other kind; absent everywhere else. */
  bytes?: number;
  duration: number | null;
  /** The caption, in words. Empty where the note wrote none. */
  alt: string;
  /** THE SOURCE THAT BELONGS TO THIS TILE, the product shot or the earlier
   *  version, with its own sha. It hangs on the item because a round is six
   *  frames and each one has its own. */
  compare: string | null;
  compareSha256: string | null;
  /** The lane's own machine checks, as short tokens. Drawn by nothing this
   *  round; the chips are phase three. */
  checks: string[];
  refusal: AskItemRefusal | null;
}



export const GALLERY_VERDICTS = ['Pass', 'Fail'] as const;

export type GalleryVerdict = (typeof GALLERY_VERDICTS)[number];



export function galleryVerdictWord(verdict: MediaVerdict): GalleryVerdict | null {
  if (verdict === 'pass') return 'Pass';
  if (verdict === 'fail') return 'Fail';
  return null;
}



export const PAIR_VERDICTS = ['A', 'B', 'Neither'] as const;

export type PairVerdict = (typeof PAIR_VERDICTS)[number];

/** Why a pair cannot be judged, as a word. The sentence each one becomes is
 *  {@link PAIR_REFUSALS}; it is written for the lane that asked. */
export type AskPairFault =
  | 'third-side' | 'side-missing' | 'options' | 'recommended' | 'side-key' | 'side-kind' | 'side-sha' | 'side-media';

/**
 * THE REFUSAL EACH WRONG PAIR GETS, ONE SENTENCE OF ITS OWN (2026-10-13). The
 * estate's writer refuses such a card at filing with the same meaning, so the
 * app only meets one composed by hand; it then drops the question and counts
 * it, as it does any form the canon would not have sent him. A BLIND ROUND
 * MUST NOT LEAN, which is why a pair takes no option list and no recommended
 * side.
 */
export const PAIR_REFUSALS: Record<AskPairFault, string> = {
  'third-side': 'A pair has exactly two sides, a and b; this one names a third.',
  'side-missing': 'A pair has exactly two sides, a and b; this one is missing a side.',
  options: 'A pair takes no option list; its verdicts are fixed: A, B and Neither.',
  recommended: 'A pair takes no recommended side; a blind round must not lean.',
  'side-key': 'A side of a pair carries media, sha256 and kind, and no other key.',
  'side-kind': 'A side of a pair is a piece of writing, kind text; this one names another kind or none.',
  'side-sha': 'A side of a pair carries the sha256 of its file, 64 characters of lowercase hex.',
  'side-media': 'A side of a pair names its media by the absolute path of the file.',
};

/** THE TWO SIDES OF A PAIR. Each is a media item read by the same field reader
 *  and judged by the same door rule as a gallery tile of kind text; its id is
 *  its letter, which is never part of the reply. */
export interface AskPair {
  a: AskItem | null;
  b: AskItem | null;
  /** Why this pair cannot be judged, or null when it can. */
  fault: AskPairFault | null;
}

/** One question, with the options it offers. */
export interface AskQuestion {
  

  id: string;
  /** The question itself, in bold on the card. */
  text: string;
  /** The muted line under it, or none. */
  help: string | null;
  /** A picture this question judges, by web address or file path. */
  image: string | null;
  /** The picture's plain text equivalent and failed-load fallback. */
  alt: string | null;
  

  copy: string | null;
  kind: AskKind;
  options: AskOption[];
  /** The tiles of a `gallery`, in the note's own order, which is the order the
   *  grid draws and the order his reply lines come back in. Empty on every
   *  other kind, the way `options` is empty on a `text`. */
  items: AskItem[];
  /** How many tiles this question declared past the cap. Counted rather than
   *  dropped in silence, the same rule the card's own dropped count keeps. */
  itemsDropped: number;
  /** A small heading drawn above this question when the word changes from the
   *  question before, for a card with many questions. */
  section: string | null;
   
  other: boolean;
  /** Start with the recommended option picked. Lawful only when the note says
   *  so; the default state of every card is nothing picked. */
  preselect: boolean;
  /** For `text`: one line, or a box that grows. */
  lines: 'one' | 'many';
  /** For `text` and the "Something else" box: the grey words in the empty box. */
  placeholder: string | null;
  /** For `scale`: the word under the first rung and under the last. */
  low: string | null;
  high: string | null;
  /** The two sides of a `pair`. Present on a pair and on no other kind, so
   *  every other question is exactly the shape it always was. */
  pair?: AskPair;
}

/** The whole form a note is asking. */
export interface AskForm {
  title: string;
  intro: string | null;
  /** What the lane does on "Send my answers", in the note's own words, or none. */
  onSend: string | null;
  /** What the lane does on "Decide the rest for me", or none. */
  onDecide: string | null;
  questions: AskQuestion[];
  

  dropped: number;
  

  unread?: string[];
}



export type AskPicks = Record<string, readonly string[]>;



export type AskWords = Record<string, string>;



export interface AskMark {
  verdict: GalleryVerdict | null;
  note: string;
}

/** Every tile he has touched, by question and then by tile.
 *
 *  KEPT APART FROM THE PICKS AND THE WORDS, which hold one answer per question.
 *  A gallery is one question with as many answers as it has tiles, so folding
 *  it into either map would mean inventing a composite key and then teaching
 *  every reader of those maps to take it apart again. */
export type AskMarks = Record<string, Record<string, AskMark>>;

/** The mark on one tile, or the empty one. Never null, so a card reading a
 *  tile nobody has touched writes no branch of its own. */
export const NO_MARK: AskMark = { verdict: null, note: '' };

export function markFor(marks: AskMarks, questionId: string, itemId: string): AskMark {
  return marks[questionId]?.[itemId] ?? NO_MARK;
}

/** One tile's mark, changed, with everything else left exactly as it was. */
export function setMark(
  marks: AskMarks,
  questionId: string,
  itemId: string,
  change: Partial<AskMark>,
): AskMarks {
  const held = markFor(marks, questionId, itemId);
  return {
    ...marks,
    [questionId]: { ...(marks[questionId] ?? {}), [itemId]: { ...held, ...change } },
  };
}

/** Every mark on one question, cleared: the per question skip, for a grid. */
export function clearMarks(marks: AskMarks, questionId: string): AskMarks {
  const next = { ...marks };
  delete next[questionId];
  return next;
}



export const OTHER = '\u0000other';

/** The label the "Something else" row wears. One spelling, here, so the card
 *  and the tests cannot drift on it. */
export const OTHER_LABEL = 'Something else';

/** The trailer line that carries his explicit word for what he skipped. The
 *  estate's reader (~/.dmux/bin/askform.py) matches this exact line. */
export const DECIDE_LINE = 'Decide the rest for me.';

/** The count in words, One to Twenty, then digits, the estate's own ladder. */
const WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight',
  'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen', 'Twenty'];

export function countWords(n: number): string {
  return n >= 0 && n < WORDS.length ? WORDS[n] : String(n);
}



export function introLine(form: Pick<AskForm, 'intro' | 'questions'>): string {
  if (form.intro !== null) return form.intro;
  const n = form.questions.length;
  if (n === 1) return "One call; skip it and I'll decide.";
  return `${countWords(n)} calls; skip whatever you don't care about and I'll decide.`;
}

const KINDS: readonly AskKind[] = ['multi', 'single', 'segment', 'yesno', 'scale', 'text', 'eval', 'gallery', 'pair'];

function asKind(word: string | null): AskKind {
  return (KINDS as readonly string[]).includes(word ?? '') ? (word as AskKind) : 'multi';
}

function blankQuestion(id: string): AskQuestion {
  return {
    id, text: '', help: null, image: null, alt: null, copy: null, kind: 'multi', options: [],
    items: [], itemsDropped: 0, section: null,
    other: false, preselect: false, lines: 'one', placeholder: null, low: null, high: null,
  };
}

/** The keys one tile carries, in the order the note writes them, mirroring
 *  `_ITEM_KEYS` in the estate's own reader. A key neither of them reads is
 *  ignored rather than guessed at. `bytes` joined on 15 Oct 2026 (ask c6b0f7):
 *  the sidecar's byte count, which only a page item carries. */
const ITEM_KEYS = ['id', 'media', 'sha256', 'bytes', 'w', 'h', 'kind', 'thumb_sha256',
  'poster_sha256', 'duration', 'alt', 'compare', 'compare_sha256', 'checks'] as const;

/** A LIVE PAGE'S DESIGN SIZE WHEN THE NOTE GAVE NONE (MEDIA-DOOR-SPEC.md,
 *  sections 6 and 7): the card draws the page as laid out at 1440 by 900. */
export const PAGE_DESIGN_SIZE = { w: 1440, h: 900 } as const;

/** The fields a page item may NOT carry, each refused by the estate's reader
 *  because the tile frames the page itself. */
const PAGE_REFUSED_KEYS = ['thumb_sha256', 'poster_sha256', 'duration'] as const;

function blankItem(id: string): AskItem {
  return {
    id, media: '', sha256: '', thumbSha256: '', posterSha256: null, w: 0, h: 0,
    kind: 'image', duration: null, alt: '', compare: null, compareSha256: null,
    checks: [], refusal: null,
  };
}

/** The door's own token: sixty four characters of lowercase hex, and nothing
 *  else is ever put in a media address. */
function isSha(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value);
}

/** A whole number of pixels above zero, or none. */
function wholeAbove(value: string): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const n = Number(value.trim());
  return n > 0 ? n : null;
}



function readChecks(value: string): string[] {
  const inner = value.trim().replace(/^\[/, '').replace(/\]$/, '');
  return inner.split(',')
    .map((one) => one.trim())
    .filter((one) => /^[a-z0-9][a-z0-9-]{0,31}$/.test(one));
}

/** WHAT EACH TILE'S NOTE ACTUALLY WROTE, key by key, as written. A page is
 *  judged on the presence of a key and not only on its value (a page that
 *  names a thumbnail at all is refused, and so is a `w` that is not a whole
 *  number above zero, where an absent one takes the design size), and the
 *  typed fields cannot tell an absent key from a refused value. Held beside the
 *  tile rather than on it, so the tile's shape is unchanged for every reader. */
const itemSaid = new WeakMap<AskItem, Map<string, string>>();

/** One field of one tile, in the type the grammar judges it in. */
function readItemField(item: AskItem, key: string, value: string): void {
  const said = itemSaid.get(item) ?? new Map<string, string>();
  said.set(key, value);
  itemSaid.set(item, said);
  switch (key) {
    case 'id': item.id = value; return;
    case 'media': item.media = value; return;
    case 'sha256': item.sha256 = value; return;
    case 'bytes': {
      /* A whole number of bytes, zero or more; anything else is left unread
         and refused on a page by `itemRefusal`. */
      const text = value.trim();
      if (/^\d+$/.test(text) && Number.isSafeInteger(Number(text))) item.bytes = Number(text);
      return;
    }
    case 'thumb_sha256': item.thumbSha256 = value; return;
    case 'poster_sha256': item.posterSha256 = value; return;
    case 'w': item.w = wholeAbove(value) ?? 0; return;
    case 'h': item.h = wholeAbove(value) ?? 0; return;
    

    case 'kind': {
      const word = value.trim().toLowerCase();
      item.kind = word === 'video' ? 'video' : word === 'audio' ? 'audio' : word === 'text' ? 'text'
        : word === 'page' ? 'page' : 'image';
      return;
    }
    case 'duration': {
      const seconds = Number(value.trim());
      item.duration = Number.isFinite(seconds) && seconds > 0 ? seconds : null;
      return;
    }
    case 'alt': item.alt = value; return;
    case 'compare': item.compare = value; return;
    case 'compare_sha256': item.compareSha256 = value; return;
    case 'checks': item.checks = readChecks(value); return;
    default:
  }
}

/**
 * WHY THIS TILE CANNOT BE JUDGED, or none, decided once when the note is read.
 *
 * It mirrors the refusals in the estate writer's own `_gallery`, which stops
 * such a note at filing, so this only ever meets a note composed by hand. What
 * it does NOT do is drop the tile: a grid quietly one tile short is a grid he
 * would have to compare against a file he cannot see, so the tile is drawn with
 * words in it instead, and it carries no reply line because there is nothing
 * to say about it.
 *
 * A VIDEO IS REFUSED THIS ROUND and that is a scope line rather than a defect.
 * The player is phase three; drawing a video's file into a picture element
 * would be the broken image the media contract refuses everywhere else.
 */
function itemRefusal(item: AskItem): AskItemRefusal | null {
  if (item.id.trim() === '' || item.id.includes(':')) return 'unnamed';
  if (!isSha(item.sha256)) return 'unservable';
  if (!item.media.startsWith('/')) return 'unservable';
  /* A SOUND HAS NO PICTURE AND NO SHAPE, so the two checks below would refuse
     every one of them. The door agrees: its thumb and poster loop skips an
     absent field, so an audio sidecar naming neither indexes cleanly and /t
     for it simply 404s. The tile draws its own mark instead of a picture
     nobody made. */
  if (item.kind === 'audio') return null;
  /* A PIECE OF WRITING HAS NO PICTURE AND NO SHAPE EITHER, for the same
     reason, and its bytes come through `/m` like a sound's. */
  if (item.kind === 'text') return null;
  

  if (item.kind === 'page') {
    if (!item.media.toLowerCase().endsWith('.html')) return 'unservable';
    const said = itemSaid.get(item);
    if (PAGE_REFUSED_KEYS.some((key) => said?.has(key) === true)) return 'unservable';
    for (const key of ['w', 'h'] as const) {
      const raw = said?.get(key);
      if (raw !== undefined && wholeAbove(raw) === null) return 'unservable';
    }
    if (said?.has('bytes') === true && item.bytes === undefined) return 'unservable';
    return null;
  }
  if (!isSha(item.thumbSha256)) return 'unservable';
  if (item.w <= 0 || item.h <= 0) return 'unservable';
  /* A FILM IS NO LONGER REFUSED. It has a poster to draw and a viewer that
     plays it with its sound, so it is an ordinary member of a round. */
  return null;
}

/** THE CANON'S FOUR NUMBERS, mirrored.
 *
 * ANSWERS-CONVENTION.md names them and every estate helper READS THEM AT
 * ENFORCEMENT TIME, out of the file itself, which is the only honest way for a
 * rule the steward can change without this code changing. A webview cannot do
 * that: there is no convention file inside a browser. So this reader carries
 * the numbers, and tests/askCanon.test.ts reads the live convention and fails
 * when the carried copy has drifted from it. A number moved in the canon is
 * then a failing test here rather than a card drawing a form the writer would
 * have refused.
 *
 * A SCALE'S CAP IS ITS OWN. Seven rungs is more than the six options any other
 * question may offer, because a rung is a step on one ladder and not a choice
 * competing with five others. */
export const ASK_LIMITS = {
  maxQuestions: 24,
  maxOptions: 6,
  maxSegmentOptions: 4,
  maxScaleSteps: 7,
} as const;

/** How many options this kind may carry at most. */
function optionCap(kind: AskKind): number {
  if (kind === 'scale') return ASK_LIMITS.maxScaleSteps;
  if (kind === 'segment') return ASK_LIMITS.maxSegmentOptions;
  if (kind === 'yesno' || kind === 'eval') return 2;
  return ASK_LIMITS.maxOptions;
}



export function askQuestionHolds(question: AskQuestion): boolean {
  if (question.text === '') return false;
  if ((question.image === null) !== (question.alt === null)) return false;
  if (question.kind === 'text') return true;
  /* A GALLERY HOLDS WHEN ONE TILE CAN BE JUDGED. It offers no options and needs
   * no recommendation, for the reason an eval needs none: its verdicts are
   * fixed and drawn by the card. A grid of nothing but refusals is not a
   * question, so it is dropped and counted like any other form the canon would
   * not have sent him. */
  if (question.kind === 'gallery') {
    return question.items.some((item) => item.refusal === null);
  }
  /* A PAIR HOLDS WHEN BOTH SIDES CAN BE SHOWN and nothing on it leans. One
   * piece with no rival is not a choice between two. */
  if (question.kind === 'pair') {
    const pair = question.pair;
    return pair !== undefined && pair.fault === null && pair.a?.refusal === null && pair.b?.refusal === null;
  }
  const count = question.options.length;
  if (count < 2 || count > optionCap(question.kind)) return false;
  if (question.kind === 'yesno' && count !== 2) return false;
  if (question.kind === 'eval') {
    const helpWords = question.help?.trim().split(/\s+/u).filter(Boolean).length ?? 0;
    const image = question.image?.trim() ?? '';
    const alt = question.alt?.trim() ?? '';
    const imageIsAllowed = image !== ''
      && (!image.includes('://') || /^https:\/\//iu.test(image));
    return imageIsAllowed
      && alt !== ''
      && helpWords >= 12
      && helpWords <= 16
      && question.options[0]?.label === 'Pass'
      && question.options[1]?.label === 'Fail';
  }
  const drawsGloss = question.kind === 'multi' || question.kind === 'single';
  for (const option of question.options) {
    const has = option.gloss !== null && option.gloss.trim() !== '';
    if (drawsGloss !== has) return false;
  }
  return question.options.filter((o) => o.recommended === true).length === 1;
}

/** Is this question one that draws options at all? A text question draws a box
 *  and a gallery draws a grid of tiles. */
export function isChoice(question: Pick<AskQuestion, 'kind'>): boolean {
  return question.kind !== 'text' && question.kind !== 'gallery';
}

/** Is this question drawn as one pill row of cells rather than as rows? */
export function isPill(question: Pick<AskQuestion, 'kind'>): boolean {
  return question.kind === 'segment' || question.kind === 'yesno'
    || question.kind === 'scale' || question.kind === 'eval';
}

/**
 * THE ASK A NOTE IS CARRYING, or none.
 *
 * The block is read out of the FRONT MATTER and nowhere else, `answerDelivers`'
 * own rule: a `questions:` line in the body is a lane writing prose, and a
 * reader that took it would put a form on a card nobody asked for.
 *
 * A LINE BACK AT THE LEFT MARGIN ENDS THE BLOCK, because front matter keys are
 * top level, so an unindented line is the next key rather than a malformed item.
 * Reading on would fold `supersedes:` into the last option's label.
 *
 * IT RETURNS NOTHING RATHER THAN SOMETHING BROKEN. A block with no title, or
 * with no question that carries an option, is not a form: it is a note that
 * would draw a heading and no way to answer it, which is the dead control this
 * app refuses to ship. The row then behaves exactly as it did before asks
 * existed, and its plain reply box is still there.
 */
export function answerAsk(text: string): AskForm | null {
  

  return readAsk(text).form ?? impliedGalleryForm(text);
}

/** WHY EACH WRONG PAIR ON A NOTE WAS REFUSED, by question id, in the note's
 *  own order: the word, and its sentence from {@link PAIR_REFUSALS}. Empty for
 *  a note whose pairs all hold, and for a note with none. */
export function pairRefusals(text: string): { id: string; fault: AskPairFault; sentence: string }[] {
  return readAsk(text).refused;
}

/** What the walk learned about one question that only a pair is judged on. */
interface PairSeen {
  a: AskItem | null;
  b: AskItem | null;
  third: boolean;
  strayKey: boolean;
  recommended: boolean;
  /** The sides whose `kind` line named a piece of writing. */
  kindSaid: Set<AskItem>;
  /** The sides whose `kind` line named anything else. */
  kindWrong: Set<AskItem>;
}

function pairFault(seen: PairSeen | undefined, options: number): AskPairFault | null {
  if (seen?.third === true) return 'third-side';
  if (seen === undefined || seen.a === null || seen.b === null) return 'side-missing';
  if (options > 0) return 'options';
  if (seen.recommended) return 'recommended';
  if (seen.strayKey) return 'side-key';
  for (const side of [seen.a, seen.b]) {
    if (seen.kindWrong.has(side) || !seen.kindSaid.has(side)) return 'side-kind';
    if (!isSha(side.sha256)) return 'side-sha';
    if (!side.media.startsWith('/')) return 'side-media';
  }
  return null;
}

/** THE ASK BLOCK'S OWN LINES: `ask:` at the left margin, and every line after it up to the next line that starts at
 *  the left margin, which is the next front matter key. A YAML parse of these lines alone means a stray colon in
 *  `question:` or a delivers row can never take the card down with it. Null when the note has no ask block. */
export function askBlockLines(text: string): string[] | null {
  const lines = answerHeader(text).split('\n');
  const start = lines.findIndex((line) => /^ask:[ \t]*$/.test(line));
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && (lines[end].trim() === '' || /^\s/.test(lines[end]))) end += 1;
  return lines.slice(start, end);
}

/** One `key: value` off a block line, quotes taken off: the hand reader's own, kept for a note whose ask block is not
 *  YAML. An empty value reads as none. */
function blockValue(line: string, key: string): string | null {
  const trimmed = line.trim().replace(/^-\s+/, '');
  if (!trimmed.startsWith(`${key}:`)) return null;
  const raw = trimmed.slice(key.length + 1).trim();
  if (raw === '') return null;
  const unquoted = unquoteScalar(raw);
  return unquoted === '' ? null : unquoted;
}

/** How far in a line is indented, in characters. */
function indentOf(line: string): number {
  const m = /^[ \t]*/.exec(line);
  return m ? m[0].length : 0;
}

/** A value SIMUX would otherwise draw as two stray characters: a YAML block mark with no block under it. */
const BARE_BLOCK_MARK = /^[|>][+-]?[0-9]?[+-]?$/;

/** The parsed ask blocks, newest last, so a list of four hundred rows parses each note once and not once a render. */
const parsedBlocks = new Map<string, Document.Parsed>();

function parseBlock(source: string): Document.Parsed {
  const held = parsedBlocks.get(source);
  if (held !== undefined) return held;
  /* FAILSAFE: every scalar is a string, as the lane wrote it, so `label: No` stays the word No and `w: 1080` stays
     the digits the tile reader judges. uniqueKeys off: a key written twice keeps its last value, as PyYAML does. */
  const doc = parseDocument(source, { schema: 'failsafe', uniqueKeys: false, prettyErrors: false });
  parsedBlocks.set(source, doc);
  if (parsedBlocks.size > 400) {
    const oldest = parsedBlocks.keys().next().value;
    if (oldest !== undefined) parsedBlocks.delete(oldest);
  }
  return doc;
}

/** WHICH LINES OF THE BLOCK THE WALK READ, so the lines it did not read are drawn rather than dropped. */
class BlockLines {
  readonly read = new Set<number>();
  /** Where a read is held while its owner may still be refused (an option with no label), or none. */
  sink: Set<number> | null = null;
  private readonly starts: number[] = [0];

  constructor(source: string) {
    for (let i = 0; i < source.length; i += 1) if (source[i] === '\n') this.starts.push(i + 1);
  }

  lineOf(offset: number): number {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid]! <= offset) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  /** Every line from a node's first character to its value's last one. */
  take(node: { range?: [number, number, number] | null } | null | undefined): void {
    const range = node?.range;
    if (!range) return;
    const first = this.lineOf(range[0]);
    const last = this.lineOf(Math.max(range[0], range[1] - 1));
    const into = this.sink ?? this.read;
    for (let line = first; line <= last; line += 1) into.add(line);
  }
}

/** A pair's key, as text, or empty for a key that is not a plain word. */
function keyOf(pair: Pair): string {
  return isScalar(pair.key) ? String(pair.key.value ?? '') : '';
}

/** A pair's value as the words the lane wrote, marking its lines read: null for an empty value, undefined for a
 *  value that is not words at all (a list or a mapping where words belong) or is a bare block mark, whose lines then
 *  stay unread and are drawn as they stand. */
function wordsOf(pair: Pair, seen: BlockLines): string | null | undefined {
  const value = pair.value;
  if (value !== null && value !== undefined && !isScalar(value)) return undefined;
  const words = isScalar(value) ? String(value.value ?? '') : '';
  if (BARE_BLOCK_MARK.test(words.trim())) return undefined;
  seen.take(pair.key as Scalar);
  seen.take(value as Scalar | null);
  return words === '' ? null : words;
}

/** The pairs of a mapping, or none for anything else. */
function pairsOf(node: unknown): Pair[] {
  return isMap(node) ? (node.items as Pair[]) : [];
}

/** The items of a list, or none for anything else. */
function itemsOf(node: unknown): unknown[] {
  return isSeq(node) ? node.items : [];
}

/** The common left margin of the lines it is given, taken off, so the unread lines read as written. */
function unindent(lines: string[]): string[] {
  const margin = Math.min(...lines.map((line) => /^[ \t]*/.exec(line)![0].length));
  return lines.map((line) => line.slice(Number.isFinite(margin) ? margin : 0));
}

function readAsk(text: string): {
  form: AskForm | null;
  refused: { id: string; fault: AskPairFault; sentence: string }[];
} {
  const refused: { id: string; fault: AskPairFault; sentence: string }[] = [];
  const block = askBlockLines(text);
  if (block === null) return { form: null, refused };
  const source = `${block.join('\n')}\n`;
  const doc = parseBlock(source);
  const seen = new BlockLines(source);
  seen.read.add(0);
  let title = '';
  let intro: string | null = null;
  let onSend: string | null = null;
  let onDecide: string | null = null;
  const questions: AskQuestion[] = [];
  let dropped = 0;
  const pairs = new Map<AskQuestion, PairSeen>();
  const seenFor = (q: AskQuestion): PairSeen => {
    let held = pairs.get(q);
    if (held === undefined) {
      held = { a: null, b: null, third: false, strayKey: false, recommended: false, kindSaid: new Set(), kindWrong: new Set() };
      pairs.set(q, held);
    }
    return held;
  };
  const root = pairsOf(doc.contents).find((pair) => keyOf(pair) === 'ask');
  const askMap = root?.value;

  /* ONE OPTION: a label and its gloss, and the word saying it is the asker's pick. An option with no label has
     nothing to press, so it is not drawn, and its lines are left unread so the card shows them. */
  const readOption = (q: AskQuestion, node: unknown): void => {
    const fields = pairsOf(node);
    const option: AskOption = { label: '', gloss: null };
    const lines = new Set<number>();
    seen.sink = lines;
    let recommendedSaid = false;
    let recommendedOn = false;
    for (const pair of fields) {
      const key = keyOf(pair);
      if (key !== 'label' && key !== 'gloss' && key !== 'recommended') continue;
      const words = wordsOf(pair, seen);
      if (words === undefined) continue;
      if (key === 'label') option.label = words ?? '';
      else if (key === 'gloss') option.gloss = words;
      else { recommendedSaid = true; recommendedOn = (words ?? '').trim().toLowerCase() === 'true'; }
    }
    seen.sink = null;
    if (option.label === '') return;
    if (recommendedOn) option.recommended = true;
    if (recommendedSaid) seenFor(q).recommended = true;
    for (const line of lines) seen.read.add(line);
    q.options.push(option);
  };

  /* ONE TILE: the keys the estate's reader reads, each in the type its grammar judges. A tile with no id is still a
     tile, kept and refused in words, because it has a picture and a caption. */
  const readTile = (q: AskQuestion, node: unknown): void => {
    if (!isMap(node)) return;
    const tile = blankItem('');
    for (const pair of pairsOf(node)) {
      const key = keyOf(pair);
      if (key === 'fps') { wordsOf(pair, seen); continue; }
      if (!(ITEM_KEYS as readonly string[]).includes(key)) continue;
      if (key === 'checks' && isSeq(pair.value)) {
        seen.take(pair.key as Scalar);
        seen.take(pair.value);
        const tokens = pair.value.items.map((one) => (isScalar(one) ? String(one.value ?? '') : '')).join(', ');
        readItemField(tile, key, `[${tokens}]`);
        continue;
      }
      const words = wordsOf(pair, seen);
      if (words === undefined || words === null) continue;
      readItemField(tile, key, words);
    }
    q.items.push(tile);
  };

  /* A SIDE OF A PAIR: media, sha256 and kind text, and no other key; a key it should not carry is remembered so the
     pair is refused in its own sentence. */
  const readSide = (q: AskQuestion, letter: string, node: unknown): void => {
    const held = seenFor(q);
    const side = blankItem(letter);
    if (letter === 'a' || letter === 'b') {
      if (held[letter] !== null) held.third = true;
      held[letter] = side;
    } else {
      held.third = true;
    }
    for (const pair of pairsOf(node)) {
      const key = keyOf(pair);
      const words = wordsOf(pair, seen);
      if (key === 'media' || key === 'sha256') readItemField(side, key, words ?? '');
      else if (key === 'kind') {
        side.kind = 'text';
        if ((words ?? '').trim().toLowerCase() === 'text') held.kindSaid.add(side);
        else held.kindWrong.add(side);
      } else {
        held.strayKey = true;
      }
    }
  };

  const QUESTION_WORDS = ['id', 'text', 'help', 'image', 'alt', 'section', 'placeholder', 'low', 'high'] as const;
  

  const DOOR_NUMBERS = ['w', 'h'] as const;

  const readQuestion = (node: unknown): void => {
    if (!isMap(node)) return;
    const q = blankQuestion('');
    questions.push(q);
    for (const pair of pairsOf(node)) {
      const key = keyOf(pair);
      if ((QUESTION_WORDS as readonly string[]).includes(key)) {
        const words = wordsOf(pair, seen);
        if (words === undefined || words === null) continue;
        q[key as (typeof QUESTION_WORDS)[number]] = words;
        continue;
      }
      if ((DOOR_NUMBERS as readonly string[]).includes(key)) {
        wordsOf(pair, seen);
        continue;
      }
      if (key === 'copy') {
        /* THE COPY BLOCK keeps its exact behaviour: the payload whole, its blank lines its paragraphs, its edges
           trimmed of empty lines; an empty block leaves copy null, which is the door's own refusal. */
        const words = wordsOf(pair, seen);
        if (words === undefined || words === null) continue;
        const copy = words.replace(/^\n+/, '').replace(/\n+$/, '');
        if (copy !== '') q.copy = copy;
        continue;
      }
      if (key === 'kind' || key === 'other' || key === 'preselect' || key === 'lines') {
        const words = wordsOf(pair, seen);
        if (words === undefined || words === null) continue;
        const word = words.trim().toLowerCase();
        if (key === 'kind') q.kind = asKind(word);
        else if (key === 'lines') q.lines = word === 'many' ? 'many' : 'one';
        else q[key] = word === 'true';
        continue;
      }
      /* A RECOMMENDED SIDE WRITTEN ON THE QUESTION ITSELF is remembered, so a pair that leans is refused in its own
         sentence; no other kind reads it. */
      if (key === 'recommend' || key === 'recommended') {
        seen.take(pair.key as Scalar);
        seen.take(pair.value as Scalar | null);
        seenFor(q).recommended = true;
        continue;
      }
      if (key === 'options' && isSeq(pair.value)) {
        seen.take(pair.key as Scalar);
        for (const one of itemsOf(pair.value)) readOption(q, one);
        continue;
      }
      if (key === 'items' && isSeq(pair.value)) {
        seen.take(pair.key as Scalar);
        for (const one of itemsOf(pair.value)) readTile(q, one);
        continue;
      }
      /* THE SIDES OF A PAIR. A one letter key holding a block, or nothing, opens a side: `a` and `b` are the two, and
         any other letter is a third, remembered so the pair is refused in its own sentence. Read on every question,
         because `kind: pair` may be written after its sides; dropped at the end from a question that is not one. */
      if (/^[a-z]$/.test(key) && (isMap(pair.value) || (isScalar(pair.value) && String(pair.value.value ?? '') === '')
        || pair.value === null)) {
        seen.take(pair.key as Scalar);
        readSide(q, key, pair.value);
      }
    }
  };

  

  const walkByHand = (): void => {
    let mode: 'form' | 'questions' | 'options' | 'items' | 'side' = 'form';
    let side: AskItem | null = null;
    let sideIndent = -1;
    let questionIndent = -1;
    let current: AskQuestion | null = null;
    let option: AskOption | null = null;
    let item: AskItem | null = null;
    /** A field's words as a person wrote them: a bare block mark is no words, so its line stays unread. */
    const valueOf = (line: string, key: string): string | null => {
      const value = blockValue(line, key);
      return value !== null && BARE_BLOCK_MARK.test(value.trim()) ? null : value;
    };
    for (let i = 1; i < block.length; i += 1) {
      const line = block[i]!;
      if (line.trim() === '') continue;
      const trimmed = line.trim();
      const indent = indentOf(line);
      const took = (): void => { seen.read.add(i); };
      if (trimmed === 'questions:') { mode = 'questions'; took(); continue; }
      if (trimmed === 'options:') {
        if (current) mode = 'options';
        took();
        continue;
      }
      if (trimmed === 'items:') {
        if (current) mode = 'items';
        took();
        continue;
      }
      if (trimmed.startsWith('- ')) {
        const nested = indent > questionIndent;
        if (mode === 'options' && nested) {
          option = { label: blockValue(trimmed, 'label') ?? '', gloss: null };
          if (option.label === '') { option = null; continue; }
          current?.options.push(option);
          took();
          continue;
        }
        if (mode === 'items' && nested) {
          item = blankItem(blockValue(trimmed, 'id') ?? '');
          current?.items.push(item);
          took();
          continue;
        }
        mode = 'questions';
        questionIndent = indent;
        option = null;
        item = null;
        side = null;
        current = blankQuestion(valueOf(trimmed, 'id') ?? '');
        questions.push(current);
        took();
        continue;
      }
      if (current && /^[a-z]:$/.test(trimmed) && indent > questionIndent) {
        const held = seenFor(current);
        const letter = trimmed[0]!;
        if (letter === 'a' || letter === 'b') {
          if (held[letter] !== null) held.third = true;
          side = blankItem(letter);
          held[letter] = side;
        } else {
          held.third = true;
          side = blankItem(letter);
        }
        mode = 'side';
        sideIndent = indent;
        took();
        continue;
      }
      if (mode === 'side') {
        if (current && side && indent > sideIndent) {
          const held = seenFor(current);
          const key = /^([A-Za-z_][A-Za-z0-9_]*):/.exec(trimmed)?.[1] ?? '';
          const value = key === '' ? null : blockValue(trimmed, key);
          if (key === 'media' || key === 'sha256') readItemField(side, key, value ?? '');
          else if (key === 'kind') {
            side.kind = 'text';
            if ((value ?? '').trim().toLowerCase() === 'text') held.kindSaid.add(side);
            else held.kindWrong.add(side);
          } else held.strayKey = true;
          took();
          continue;
        }
        mode = 'questions';
        side = null;
      }
      if (mode === 'items' && item) {
        const tile = item;
        for (const key of [...ITEM_KEYS, 'fps']) {
          const value = valueOf(trimmed, key);
          if (value === null) continue;
          if (key !== 'fps') readItemField(tile, key, value);
          took();
          break;
        }
        continue;
      }
      if (mode === 'options' && option) {
        const gloss = valueOf(trimmed, 'gloss');
        if (gloss !== null) { option.gloss = gloss; took(); continue; }
        const recommended = blockValue(trimmed, 'recommended');
        if (recommended !== null) {
          if (recommended.toLowerCase() === 'true') option.recommended = true;
          if (current) seenFor(current).recommended = true;
          took();
          continue;
        }
        const label = blockValue(trimmed, 'label');
        if (label !== null) { option.label = label; took(); }
        continue;
      }
      if (current) {
        const q = current;
        if (trimmed === 'copy: |' || trimmed === 'copy: |-') {
          const copyLines: string[] = [];
          let blockIndent = -1;
          let j = i + 1;
          for (; j < block.length; j += 1) {
            const raw = block[j]!;
            if (raw.trim() === '') { copyLines.push(''); continue; }
            const ind = indentOf(raw);
            if (blockIndent < 0) {
              if (ind <= indent) break;
              blockIndent = ind;
            }
            if (ind < blockIndent) break;
            copyLines.push(raw.slice(blockIndent));
          }
          const copy = copyLines.join('\n').replace(/^\n+/, '').replace(/\n+$/, '');
          if (copy !== '') q.copy = copy;
          for (let k = i; k < j; k += 1) seen.read.add(k);
          i = j - 1;
          continue;
        }
        if (/^recommend(ed)?:/.test(trimmed)) { seenFor(q).recommended = true; took(); continue; }
        const keys = ['id', 'text', 'help', 'image', 'alt', 'copy', 'kind', 'section', 'other', 'preselect',
          'lines', 'placeholder', 'low', 'high'] as const;
        for (const key of keys) {
          const value = valueOf(trimmed, key);
          if (value === null) continue;
          if (key === 'kind') q.kind = asKind(value.toLowerCase());
          else if (key === 'other' || key === 'preselect') q[key] = value.toLowerCase() === 'true';
          else if (key === 'lines') q.lines = value.toLowerCase() === 'many' ? 'many' : 'one';
          else q[key] = value;
          took();
          break;
        }
        if (!seen.read.has(i) && /^(w|h):/.test(trimmed)) took();
        continue;
      }
      const gotTitle = valueOf(trimmed, 'title');
      if (gotTitle !== null) { title = gotTitle; took(); continue; }
      const gotIntro = valueOf(trimmed, 'intro');
      if (gotIntro !== null) { intro = gotIntro; took(); continue; }
      const gotSend = valueOf(trimmed, 'on_send');
      if (gotSend !== null) { onSend = gotSend; took(); continue; }
      const gotDecide = valueOf(trimmed, 'on_decide');
      if (gotDecide !== null) { onDecide = gotDecide; took(); }
    }
  };

  const notYaml = doc.errors.length > 0;
  if (notYaml) walkByHand();
  else for (const pair of pairsOf(askMap)) {
    const key = keyOf(pair);
    if (key === 'title' || key === 'intro' || key === 'on_send' || key === 'on_decide') {
      const words = wordsOf(pair, seen);
      if (words === undefined || words === null) continue;
      if (key === 'title') title = words;
      else if (key === 'intro') intro = words;
      else if (key === 'on_send') onSend = words;
      else onDecide = words;
      continue;
    }
    if (key === 'questions' && isSeq(pair.value)) {
      seen.take(pair.key as Scalar);
      for (const one of itemsOf(pair.value)) readQuestion(one);
    }
  }

  /* PART OF THIS CARD COULD NOT BE READ: every line the walk did not read, drawn under the card as they stand. When
     the block is not YAML the walk is the hand reader's, and the lines it skipped are the ones drawn. Never a blank, never a
     stray mark. A comment is YAML's own and is not the card's words. */
  const unreadLines = block.filter((line, index) => (
    line.trim() !== '' && !line.trim().startsWith('#') && !seen.read.has(index)));
  const unread = unreadLines.length > 0 ? unindent(unreadLines) : [];

  /* A YES OR NO SPELLS ITSELF. The pair is fixed, so a note that wrote neither
   * cell gets both, and a note that wrote only the one it recommends gets its
   * opposite. That second case is the useful one: the canon asks every choice
   * question to name a default, and this lets a note do it in three lines
   * without spelling a cell whose words could only ever be No. */
  for (const q of questions) {
    if (q.kind === 'yesno') {
      const said = new Set(q.options.map((o) => o.label));
      for (const label of ['Yes', 'No']) {
        if (!said.has(label)) q.options.push({ label, gloss: null });
      }
      q.options.sort((a, b) => (a.label === 'Yes' ? -1 : 1) - (b.label === 'Yes' ? -1 : 1));
    }
    if (q.kind === 'eval' && q.options.length === 0) {
      q.options = [
        { label: 'Pass', gloss: null },
        { label: 'Fail', gloss: null },
      ];
    }
    if (q.kind === 'text') q.options = [];
    if (q.kind === 'gallery') q.options = [];
    if (q.kind !== 'gallery') q.items = [];
    /* A PAIR'S VERDICTS ARE FIXED AND DRAWN BY THE SCREEN, like an eval's two:
     * A, B and Neither, with nothing recommended and nothing picked for him.
     * What the note wrote in their place is judged first, then replaced. */
    if (q.kind === 'pair') {
      const seen = pairs.get(q);
      const fault = pairFault(seen, q.options.length);
      for (const one of [seen?.a, seen?.b]) if (one) one.refusal = itemRefusal(one);
      q.pair = { a: seen?.a ?? null, b: seen?.b ?? null, fault };
      q.options = PAIR_VERDICTS.map((label) => ({ label, gloss: null }));
      q.other = false;
      q.preselect = false;
      if (fault !== null) refused.push({ id: q.id === '' ? q.text : q.id, fault, sentence: PAIR_REFUSALS[fault] });
    }
  }
  /* HIS REPLY NAMES THE TILE, NOT THE QUESTION, so a tile id and a question id
   * share one name space and a clash is a line the asking lane reads as the
   * wrong answer. The estate's writer refuses such a note at filing; here the
   * tile keeps its picture and loses its verdict, which is the same rule a
   * nameless tile follows. A tile repeated inside the card is the same defect
   * one line later. */
  const spoken = new Set(questions.map((q) => q.id).filter((id) => id !== ''));
  for (const q of questions) {
    if (q.kind !== 'gallery') continue;
    /* THE CAP IS THE QUESTIONS' OWN, which is what the canon says and what the
     * writer enforces: a round is at most as long as a card. The tail is cut
     * and counted, never cut in silence. */
    if (q.items.length > ASK_LIMITS.maxQuestions) {
      q.itemsDropped = q.items.length - ASK_LIMITS.maxQuestions;
      q.items = q.items.slice(0, ASK_LIMITS.maxQuestions);
    }
    for (const tile of q.items) {
      tile.refusal = itemRefusal(tile);
      /* A PAGE THE NOTE GAVE NO SIZE IS LAID OUT AT THE DESIGN SIZE, read here
         once so every surface that holds a box from `w` and `h` holds the same. */
      if (tile.kind === 'page') {
        if (tile.w <= 0) tile.w = PAGE_DESIGN_SIZE.w;
        if (tile.h <= 0) tile.h = PAGE_DESIGN_SIZE.h;
      } else {
        /* ONLY A PAGE CARRIES ITS BYTES, as only a page's are written by the
           estate's reader; on every other kind the field is dropped. */
        delete tile.bytes;
      }
      if (tile.refusal !== null) continue;
      if (spoken.has(tile.id)) tile.refusal = 'unnamed';
      else spoken.add(tile.id);
    }
  }
  const drawable = questions.filter((q) => {
    const ok = askQuestionHolds(q);
    if (!ok) dropped += 1;
    return ok;
  }).filter((_, i) => {
    /* A FORM PAST THE CANON'S LENGTH keeps its first questions and drops the
     * rest, counted. The writer refuses such a form outright, so this only
     * ever meets a note composed by hand, and dropping the tail is better
     * than drawing a card the canon says he should never have been sent. */
    const ok = i < ASK_LIMITS.maxQuestions;
    if (!ok) dropped += 1;
    return ok;
  });
  /* An id is what the reply's line leads with, so a question that named none
   * borrows its own text. That is a readable key and it is the lane's own
   * words, which is better than a number this app invented. */
  for (const q of drawable) if (q.id === '') q.id = q.text;
  

  if (title === '' && unread.length === 0) return { form: null, refused };
  /* AN ASK BLOCK WHOSE TITLE COULD NOT BE READ IS STILL A CARD (23 Oct 2026): measured on the notes filed since
   * 1 Oct, 29 cards whose title held a colon and a space (`title: Order the kit: two shops, three boxes`) are not
   * YAML, and returning null for them would hide every word of the card behind a plain note. So the form stands
   * with no title and its unread lines carry the rest, the title line among them, drawn as written. */
  /* `unread` rides only when there is something in it, so a card whose every line was read is the very form it was
   * before this reader (src/lib/replyGrammar.fixtures.json holds that, byte for byte). */
  return {
    form: { title, intro, onSend, onDecide, questions: drawable, dropped, ...(unread.length > 0 ? { unread } : {}) },
    refused,
  };
}

/** Whether a note is an ask at all, for a caller that only wants the branch. */
export function isAsk(text: string | undefined): boolean {
  return typeof text === 'string' && answerAsk(text) !== null;
}

/** The recommended option's label, or none. */
export function recommendedLabel(question: Pick<AskQuestion, 'options'>): string | null {
  const found = question.options.find((o) => o.recommended === true);
  return found ? found.label : null;
}

/** THE PICKS A CARD OPENS WITH. Nothing, unless a question said `preselect`,
 *  and then exactly its recommended option. That is rule seven of the canon:
 *  a preselected answer is lawful only when the asker says so. */
export function initialPicks(form: Pick<AskForm, 'questions'>): AskPicks {
  const picks: AskPicks = {};
  for (const q of form.questions) {
    if (!q.preselect) continue;
    const label = recommendedLabel(q);
    if (label !== null) picks[q.id] = [label];
  }
  return picks;
}

/** The labels picked for one question, filtered to the options it actually
 *  offers and put back into the CARD'S OWN ORDER.
 *
 *  Both halves matter. A label that is not an option is a pick this app cannot
 *  account for, so it is dropped rather than sent to a lane as an answer it
 *  never offered. The order is the card's rather than the pressing order,
 *  because two operators pressing the same two rows in different orders mean
 *  the same thing and should file the same line.
 *
 *  A `single` or `segment` question keeps ONE label whatever it is handed: the
 *  card cannot produce two, and a reply that carried two would be this module
 *  telling the lane something the form could not have been used to say. The
 *  {@link OTHER} pick is not a label and is never in this list; see
 *  {@link otherOn}. */
export function pickedLabels(question: AskQuestion, picks: AskPicks): string[] {
  const chosen = new Set(picks[question.id] ?? []);
  const kept = question.options
    .map((option) => option.label)
    .filter((label) => chosen.has(label));
  return question.kind === 'multi' ? kept : kept.slice(0, 1);
}

/** Is the "Something else" row on for this question? */
export function otherOn(question: Pick<AskQuestion, 'id' | 'other'>, picks: AskPicks): boolean {
  return question.other && (picks[question.id] ?? []).includes(OTHER);
}



export function wordsFor(question: AskQuestion, picks: AskPicks, words: AskWords): string {
  const typed = words[question.id] ?? '';
  if (typed.trim() === '') return '';
  if (question.kind === 'text') return typed;
  if (question.kind === 'eval') return typed;
  if (question.kind === 'pair') return typed;
  return otherOn(question, picks) ? typed.trim() : '';
}



export function answerValue(question: AskQuestion, picks: AskPicks, words: AskWords): string {
  if (question.kind === 'text') {
    const text = wordsFor(question, picks, words);
    return text === '' ? '' : text.split('\n').join('\n  ');
  }
  const labels = pickedLabels(question, picks);
  

  if (question.kind === 'pair') {
    const verdict = labels[0] ?? null;
    const note = (words[question.id] ?? '').trim();
    if (verdict === null && note === '') return '';
    const head = verdict ?? note.split('\n')[0]!;
    const rest = verdict !== null
      ? note.split('\n').filter((line) => line !== '')
      : note.split('\n').slice(1);
    return rest.length > 0 ? `${head}\n  ${rest.join('\n  ')}` : head;
  }
  

  if (question.kind === 'eval') {
    const notes = wordsFor(question, picks, words);
    if (labels.length === 0) {
      if (notes === '') return '';
      const [first, ...more] = notes.trim().split('\n');
      return more.length > 0 ? `${first}\n  ${more.join('\n  ')}` : first!;
    }
    return notes === '' ? labels[0] : `${labels[0]}\n  ${notes.split('\n').join('\n  ')}`;
  }
  const own = wordsFor(question, picks, words);
  if (question.kind === 'scale' && labels.length === 1 && /^\d+$/.test(labels[0])) {
    return `${labels[0]} of ${question.options.length}`;
  }
  const parts = [...labels];
  if (own !== '') parts.push(own.split('\n').join(' '));
  return parts.join('; ');
}



export function composeAskReply(
  form: AskForm,
  picks: AskPicks,
  words: AskWords = {},
  decideRest = false,
  marks: AskMarks = {},
): string {
  const lines: string[] = [];
  for (const question of form.questions) {
    if (question.kind === 'gallery') {
      lines.push(...galleryLines(question, marks));
      continue;
    }
    const value = answerValue(question, picks, words);
    if (value === '') continue;
    lines.push(`${question.id}: ${value}`);
  }
  if (decideRest) lines.push(DECIDE_LINE);
  return lines.join('\n');
}



export function galleryLines(question: AskQuestion, marks: AskMarks): string[] {
  const lines: string[] = [];
  for (const item of question.items) {
    if (item.refusal !== null) continue;
    const mark = markFor(marks, question.id, item.id);
    const note = mark.note.trim();
    if (mark.verdict === null && note === '') continue;
    const head = mark.verdict ?? note.split('\n')[0];
    lines.push(`${item.id}: ${head}`);
    const rest = mark.verdict !== null || note === ''
      ? note.split('\n').filter((line) => line !== '')
      : note.split('\n').slice(1);
    if (rest.length > 0) lines.push(`  ${rest.join('\n  ')}`);
  }
  return lines;
}



export function marksWithPageWords(
  form: Pick<AskForm, 'questions'>,
  marks: AskMarks,
  pageWords: Readonly<Record<string, string>>,
): AskMarks {
  let next = marks;
  for (const question of form.questions) {
    if (question.kind !== 'gallery') continue;
    for (const item of question.items) {
      if (item.refusal !== null) continue;
      const words = (pageWords[item.id] ?? '').trim();
      if (words === '') continue;
      const held = markFor(next, question.id, item.id).note.trim();
      next = setMark(next, question.id, item.id, { note: held === '' ? words : `${held}\n${words}` });
    }
  }
  return next;
}

/** How many tiles of one round have something to say. The card's foot counts a
 *  gallery by its tiles rather than as one answer, because that is what he
 *  did: six verdicts is six answers, and a door saying it will send one would
 *  be describing a different reply from the one it holds. */
export function galleryMarked(question: AskQuestion, marks: AskMarks): number {
  return question.items.filter((item) => {
    if (item.refusal !== null) return false;
    const mark = markFor(marks, question.id, item.id);
    return mark.verdict !== null || mark.note.trim() !== '';
  }).length;
}

/** How many of this form's questions have an answer right now. The card's door
 *  reads it, because a door that sends nothing is a door that should say so
 *  rather than swallow the press. */
export function answeredCount(
  form: AskForm,
  picks: AskPicks,
  words: AskWords = {},
  marks: AskMarks = {},
): number {
  return form.questions.reduce((count, q) => {
    if (q.kind === 'gallery') return count + galleryMarked(q, marks);
    return count + (answerValue(q, picks, words) !== '' ? 1 : 0);
  }, 0);
}

/** Toggle one option, the way its own question allows.
 *
 *  `multi` adds and removes; every other choice kind REPLACES, and pressing the
 *  row that is already on clears it, because nothing is mandatory and a form
 *  with no way back out of a pick would make a mis-press permanent. The
 *  {@link OTHER} row toggles like any other label. */
export function togglePick(
  question: AskQuestion,
  picks: AskPicks,
  label: string,
): AskPicks {
  const had = picks[question.id] ?? [];
  const on = had.includes(label);
  if (question.kind === 'multi') {
    const next = on ? had.filter((l) => l !== label) : [...had, label];
    return { ...picks, [question.id]: next };
  }
  return { ...picks, [question.id]: on ? [] : [label] };
}

/** Clear one question entirely, picks and words both: the per question skip.
 *  It is the only way out of a preselect, and it is also what makes a
 *  mis-press on a preselected card cost one press to undo. */
export function clearQuestion(
  question: Pick<AskQuestion, 'id'>,
  picks: AskPicks,
  words: AskWords,
): { picks: AskPicks; words: AskWords } {
  const nextPicks = { ...picks };
  delete nextPicks[question.id];
  const nextWords = { ...words };
  delete nextWords[question.id];
  return { picks: nextPicks, words: nextWords };
}

 
export interface SentReply {
  /** The `replied:` stamp, relayed as written, or blank when it has none. */
  replied: string;
  /** Each gallery tile's verdict and note, as {@link galleryLines} wrote them. */
  marks: AskMarks;
  /** Each text question's words, as {@link composeAskReply} wrote them. */
  words: AskWords;
}



export function readSentReply(form: Pick<AskForm, 'questions'>, file: string): SentReply | null {
  const text = file.replace(/\r\n/g, '\n');
  let replied = '';
  let body = text;
  if (text.startsWith('---\n')) {
    const close = text.indexOf('\n---\n', 3);
    if (close < 0) return null;
    const header = text.slice(4, close);
    replied = /^replied:[ \t]*(.*)$/m.exec(header)?.[1]?.trim() ?? '';
    body = text.slice(close + 5);
  }
  const tiles = new Map<string, string>();
  const texts = new Set<string>();
  for (const question of form.questions) {
    if (question.kind === 'gallery') {
      for (const item of question.items) if (item.refusal === null) tiles.set(item.id, question.id);
    } else if (question.kind === 'text') {
      texts.add(question.id);
    }
  }
  let marks: AskMarks = {};
  const words: AskWords = {};
  let open: { kind: 'tile'; question: string; item: string } | { kind: 'text'; question: string } | null = null;
  for (const line of body.split('\n')) {
    if (line.startsWith('  ') && open !== null) {
      const more = line.slice(2);
      if (open.kind === 'text') {
        words[open.question] = `${words[open.question] ?? ''}\n${more}`;
      } else {
        const held = markFor(marks, open.question, open.item);
        marks = setMark(marks, open.question, open.item, { note: held.note === '' ? more : `${held.note}\n${more}` });
      }
      continue;
    }
    open = null;
    const found = /^([^\s:][^:]*):[ \t]?(.*)$/.exec(line);
    if (found === null) continue;
    const key = found[1]!.trim();
    const value = found[2] ?? '';
    const round = tiles.get(key);
    if (round !== undefined) {
      const verdict = (GALLERY_VERDICTS as readonly string[]).includes(value.trim())
        ? value.trim() as GalleryVerdict
        : null;
      marks = setMark(marks, round, key, verdict === null ? { verdict: null, note: value } : { verdict, note: '' });
      open = { kind: 'tile', question: round, item: key };
    } else if (texts.has(key)) {
      words[key] = value;
      open = { kind: 'text', question: key };
    }
  }
  if (Object.keys(marks).length === 0 && Object.keys(words).length === 0) return null;
  return { replied, marks, words };
}
