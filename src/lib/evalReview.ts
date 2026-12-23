


import {
  composeAskReply, GALLERY_VERDICTS, markFor, OTHER, PAIR_VERDICTS, readSentReply, setMark, answerValue,
  type AskForm, type AskItem, type AskMarks, type AskPicks, type AskQuestion, type AskWords,
  type GalleryVerdict, type PairVerdict,
} from './ask';
import { mediaKeyAction } from './media';
import { isComposingKey } from './keyMap';
import { FINDER_WORDS } from './actWords';
import { macOffsetMs, macZoneWord } from './macClock';

/** Does this note ask for a review? A round of media, a single picture
 *  verdict or a pair to choose between makes it an eval, and an eval opens in
 *  its own tab. */
export function isEvalForm(form: Pick<AskForm, 'questions'> | null | undefined): boolean {
  return form?.questions.some((q) => q.kind === 'gallery' || q.kind === 'eval' || q.kind === 'pair') ?? false;
}

/** A verdict on anything the screen reviews: Pass or Fail on an item, and A, B
 *  or Neither on a pair. */
export type ReviewVerdict = GalleryVerdict | PairVerdict;

/** ONE THING UNDER REVIEW: a tile of a round, or the picture of a single
 *  picture verdict. One shape for both, so the stage, the strip and the keys
 *  never ask which kind of question an item came from. */
export interface ReviewItem {
  /** Unique across the whole note: a question id and a tile id share one name
   *  space in the grammar, and a single verdict has no tile. */
  key: string;
  question: AskQuestion;
  /** The round's tile, or null for a single picture verdict and for a pair. */
  item: AskItem | null;
  /** THE TWO SIDES OF A PAIR (2026-10-13), or null for everything else. A pair
   *  is ONE thing under review: one screen, one verdict, one cell of the strip
   *  and one in every count, never two pieces. */
  pair: { a: AskItem; b: AskItem } | null;
  

  kind: 'image' | 'video' | 'audio' | 'text' | 'page';
  /** The note's own numbers; zero where it gave none. */
  w: number;
  h: number;
  duration: number | null;
  /** What it is, in the lane's words. */
  caption: string;
}

/** The endings the media door serves as a sound or a film (its TYPES table,
 *  ~/.dmux/bin/media-door.py). Anything else is a picture, which is what a
 *  single verdict always was. */
const SOUND_ENDINGS = new Set(['wav', 'mp3', 'm4a', 'aac', 'flac', 'ogg']);
/* webm counts as a film here as it does in lib/impliedGallery (24 Nov 2026, the film rows fault): a lone .webm row was
 * handed to an <img>. */
const FILM_ENDINGS = new Set(['mp4', 'm4v', 'mov', 'webm']);

/** WHAT KIND OF FILE A SINGLE VERDICT'S ONE FILE IS, from its name alone
 *  (2026-09-30). The stage built a picture tile for it whatever it was, so a
 *  lone sound was handed to an <img>. A query or a fragment on an address is
 *  not part of the name. */
export function singleFileKind(file: string | null): ReviewItem['kind'] {
  const name = (file ?? '').trim().split(/[?#]/)[0] ?? '';
  const dot = name.lastIndexOf('.');
  const ending = dot < 0 || dot < name.lastIndexOf('/') ? '' : name.slice(dot + 1).toLowerCase();
  if (SOUND_ENDINGS.has(ending)) return 'audio';
  if (FILM_ENDINGS.has(ending)) return 'video';
  return 'image';
}

/** Every item the screen reviews, in the note's own order. A tile the door
 *  refused is not asked about, so it is not here: the card's rule. */
export function reviewItems(form: Pick<AskForm, 'questions'>): ReviewItem[] {
  const out: ReviewItem[] = [];
  for (const question of form.questions) {
    if (question.kind === 'gallery') {
      for (const item of question.items) {
        if (item.refusal !== null) continue;
        out.push({
          key: `${question.id}/${item.id}`,
          question,
          item,
          pair: null,
          kind: item.kind,
          w: item.w,
          h: item.h,
          duration: item.duration,
          caption: item.alt.trim() === '' ? item.id : item.alt,
        });
      }
    } else if (question.kind === 'eval') {
      out.push({
        key: question.id,
        question,
        item: null,
        pair: null,
        kind: singleFileKind(question.image),
        w: 0,
        h: 0,
        duration: null,
        caption: question.alt?.trim() || question.text,
      });
    } else if (question.kind === 'pair') {
      const a = question.pair?.a ?? null;
      const b = question.pair?.b ?? null;
      if (a === null || b === null) continue;
      /* THE PAIR IS NAMED BY ITS TASK and by nothing of either file: no path,
       * no hash and no id is ever its caption, because the round is blind. */
      out.push({
        key: question.id, question, item: null, pair: { a, b }, kind: 'text', w: 0, h: 0, duration: null,
        caption: question.text,
      });
    }
  }
  return out;
}

/** The questions that are not verdicts: the calm panel beside the stage. */
export function decisionQuestions(form: Pick<AskForm, 'questions'>): AskQuestion[] {
  return form.questions.filter((q) => q.kind !== 'gallery' && q.kind !== 'eval' && q.kind !== 'pair');
}

 
export interface ReviewAnswers {
  picks: AskPicks;
  words: AskWords;
  marks: AskMarks;
}

/** The verdict on one item, or none. */
export function verdictOf(item: ReviewItem, answers: ReviewAnswers): ReviewVerdict | null {
  if (item.item !== null) return markFor(answers.marks, item.question.id, item.item.id).verdict;
  const label = answers.picks[item.question.id]?.[0];
  /* A PAIR HOLDS ITS VERDICT WHERE A SINGLE PICTURE DOES, as the one pick on
   * its question, and takes only its own three words. */
  if (item.pair !== null) return label === 'A' || label === 'B' || label === 'Neither' ? label : null;
  return label === 'Pass' || label === 'Fail' ? label : null;
}

 
export function noteOf(item: ReviewItem, answers: ReviewAnswers): string {
  if (item.item !== null) return markFor(answers.marks, item.question.id, item.item.id).note;
  return answers.words[item.question.id] ?? '';
}

/** One item's verdict, set or cleared, with everything else as it was. */
export function withVerdict(
  item: ReviewItem, answers: ReviewAnswers, verdict: ReviewVerdict | null,
): ReviewAnswers {
  if (item.item !== null) {
    /* A tile takes Pass or Fail and nothing else; a pair's word is not one. */
    if (verdict !== null && verdict !== 'Pass' && verdict !== 'Fail') return answers;
    return { ...answers, marks: setMark(answers.marks, item.question.id, item.item.id, { verdict }) };
  }
  return { ...answers, picks: { ...answers.picks, [item.question.id]: verdict === null ? [] : [verdict] } };
}

/** One item's words, changed, with everything else as it was. */
export function withNote(item: ReviewItem, answers: ReviewAnswers, note: string): ReviewAnswers {
  if (item.item !== null) {
    return { ...answers, marks: setMark(answers.marks, item.question.id, item.item.id, { note }) };
  }
  return { ...answers, words: { ...answers.words, [item.question.id]: note } };
}

/** THE NEXT ITEM NOT YET JUDGED after `from`, wrapping once, or null when every
 *  item carries a verdict. Pass moves him there; he does not judge in order. */
export function nextUnjudged(items: readonly ReviewItem[], from: number, answers: ReviewAnswers): number | null {
  for (let step = 1; step <= items.length; step += 1) {
    const at = (from + step) % items.length;
    const item = items[at];
    if (item !== undefined && verdictOf(item, answers) === null) return at;
  }
  return null;
}

/** The media's own width over height, or the film shape while it is unknown. */
export function itemRatio(item: Pick<ReviewItem, 'w' | 'h'>, loaded?: number): number {
  if (loaded !== undefined && loaded > 0 && Number.isFinite(loaded)) return loaded;
  return item.w > 0 && item.h > 0 ? item.w / item.h : 16 / 9;
}

/**
 * HOW LARGE THE HERO IS: the largest box the stage's hero area holds at the
 * media's own aspect. Measured off the real area, so a 16:9 film fills the
 * stage's width and a 9:16 film is bound by its height, and it is set from the
 * note's numbers before a byte loads, so nothing moves when the media lands.
 * Null while the area has no size (no layout engine, or not laid out yet).
 */
export function fitHero(area: { width: number; height: number }, ratio: number): { width: number; height: number } | null {
  if (!(area.width > 0) || !(area.height > 0) || !(ratio > 0) || !Number.isFinite(ratio)) return null;
  const width = Math.min(area.width, area.height * ratio);
  return { width: Math.floor(width), height: Math.floor(width / ratio) };
}




export interface Size {
  width: number;
  height: number;
}

/** The steps + and - walk, as multiples of the picture's own pixels. */
export const EVAL_ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;
export const EVAL_ZOOM_MIN = 0.25;
export const EVAL_ZOOM_MAX = 4;

/** The picture's own size: what the loaded file says, else the note's numbers,
 *  else unknown, which draws the picture as it always was, with no zoom. */
export function pictureSize(item: Pick<ReviewItem, 'w' | 'h'>, loaded?: Size): Size | null {
  if (loaded !== undefined && loaded.width > 0 && loaded.height > 0) return { width: loaded.width, height: loaded.height };
  return item.w > 0 && item.h > 0 ? { width: item.w, height: item.h } : null;
}



export const TALL_SHEET_MAX_RATIO = 1 / 3;

/** A TALL SHEET: more than three times as tall as wide, AND taller, for its width, than twice the stage's own aspect.
 *  Only a sheet opens at the stage's width and scrolls; every other picture opens whole. */
export function isTallSheet(room: Size, ratio: number): boolean {
  if (!(room.width > 0) || !(room.height > 0) || !(ratio > 0) || !Number.isFinite(ratio)) return false;
  return ratio < TALL_SHEET_MAX_RATIO && ratio < room.width / room.height / 2;
}

/** How far zoom may go for a picture that opens at `fit`: the steps' own ends,
 *  widened only so that where it opened is always inside them. */
export function zoomBounds(fit: number): { min: number; max: number } {
  const at = fit > 0 && Number.isFinite(fit) ? fit : 1;
  return { min: Math.min(EVAL_ZOOM_MIN, at), max: Math.max(EVAL_ZOOM_MAX, at) };
}

/** + and -: the next step past the scale drawn now, or the same scale when
 *  there is no step further that way. */
export function zoomStep(scale: number, direction: 1 | -1): number {
  if (direction > 0) return EVAL_ZOOM_STEPS.find((step) => step > scale * 1.001) ?? scale;
  return [...EVAL_ZOOM_STEPS].reverse().find((step) => step < scale * 0.999) ?? scale;
}

/** Ctrl or Cmd with the wheel, and a pinch: a smooth factor, held in bounds. */
export function zoomBy(scale: number, factor: number, fit: number): number {
  const { min, max } = zoomBounds(fit);
  const next = scale * (factor > 0 && Number.isFinite(factor) ? factor : 1);
  return Math.min(max, Math.max(min, next));
}

/** A wheel's turn as a zoom factor. A pinch arrives as a run of small turns and
 *  a mouse notch as one large one, so one event is held to about a quarter. */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  const held = Math.max(-25, Math.min(25, Number.isFinite(px) ? px : 0));
  return Math.exp(-held * 0.01);
}

/** How far Up or Down moves a picture that scrolls: a fifth of what shows. */
export function arrowScroll(shown: number): number {
  return Math.max(40, Math.round(shown * 0.2));
}

/** The zoom level as he reads it: "150%". */
export function zoomLabel(scale: number): string {
  return `${Math.round(scale * 100)}%`;
}

/** EVERYTHING THE VIEWER DRAWS FOR ONE PICTURE, from the stage's room, the
 *  picture's own size, the zoom (null where it opened) and the width of one
 *  scroll bar (zero where scroll bars float over the content). */
export interface PictureLayout {
  /** The hero's box: the fitted picture, or the whole room. */
  box: Size;
  tall: boolean;
  /** The scale the picture opens at, and the one 0 returns to. */
  fit: number;
  /** The scale it is drawn at now. */
  scale: number;
  /** Its drawn size, in CSS pixels. */
  drawn: Size;
  /** What the box shows once its scroll bars are paid for. */
  client: Size;
  /** The plane that scrolls: as large as the picture or what shows, whichever
   *  is larger, with the picture centred on it when it is the smaller. */
  canvas: { width: number; height: number; left: number; top: number };
  /** Does it scroll sideways, and up and down. */
  across: boolean;
  down: boolean;
}

/** `cap`, when given, is the most a picture OPENS at, in its own pixels per point: one over his screen's pixel ratio
 *  is true size, so a picture smaller than the room opens at his screen's own pixels and is never stretched (his 12 Oct
 *  pick, "Do only true size pictures"; ask 644bc9). Without it a picture opens as large as the room holds, as before. */
export function pictureLayout(room: Size, own: Size, zoom: number | null, scrollbar = 0, cap?: number): PictureLayout | null {
  if (!(own.width > 0) || !(own.height > 0)) return null;
  const ratio = own.width / own.height;
  const whole = fitHero(room, ratio);
  if (whole === null) return null;
  const capped = cap !== undefined && cap > 0 && Number.isFinite(cap) && whole.width > own.width * cap;
  const fitted = capped
    ? { width: Math.max(1, Math.floor(own.width * cap)), height: Math.max(1, Math.floor(own.height * cap)) }
    : whole;
  const tall = isTallSheet(room, ratio);
  if (zoom === null && !tall) {
    const fit = fitted.width / own.width;
    return {
      box: fitted, tall, fit, scale: fit, drawn: fitted, client: fitted,
      canvas: { width: fitted.width, height: fitted.height, left: 0, top: 0 }, across: false, down: false,
    };
  }
  const box = { width: Math.floor(room.width), height: Math.floor(room.height) };
  const bar = scrollbar > 0 && Number.isFinite(scrollbar) ? scrollbar : 0;
  const fit = tall ? Math.max(1, box.width - bar) / own.width : fitted.width / own.width;
  const scale = zoom ?? fit;
  const drawn = {
    width: Math.max(1, Math.floor(own.width * scale + 1e-6)),
    height: Math.max(1, Math.floor(own.height * scale + 1e-6)),
  };
  /* A SCROLL BAR ONE WAY TAKES ROOM FROM THE OTHER, so settle both. */
  let across = false;
  let down = false;
  for (let pass = 0; pass < 3; pass += 1) {
    const sideways: boolean = drawn.width > box.width - (down ? bar : 0);
    const upright: boolean = drawn.height > box.height - (sideways ? bar : 0);
    if (sideways === across && upright === down) break;
    across = sideways;
    down = upright;
  }
  const client = { width: box.width - (down ? bar : 0), height: box.height - (across ? bar : 0) };
  const canvas = {
    width: Math.max(drawn.width, client.width),
    height: Math.max(drawn.height, client.height),
    left: Math.max(0, Math.floor((client.width - drawn.width) / 2)),
    top: Math.max(0, Math.floor((client.height - drawn.height) / 2)),
  };
  return { box, tall, fit, scale, drawn, client, canvas, across, down };
}

/** THE POINT OF THE PICTURE under a place in what shows, in its own pixels. */
export function pictureAt(
  layout: Pick<PictureLayout, 'canvas' | 'scale'>, scroll: { left: number; top: number }, at: { x: number; y: number },
): { x: number; y: number } {
  return {
    x: (scroll.left + at.x - layout.canvas.left) / layout.scale,
    y: (scroll.top + at.y - layout.canvas.top) / layout.scale,
  };
}

/** THE SCROLL THAT KEEPS A POINT WHERE IT WAS after a zoom: the point of the
 *  picture back under the same place, held inside what can scroll, which is
 *  how a zoom about the pointer feels like a loupe rather than a jump. */
export function scrollKeeping(
  layout: Pick<PictureLayout, 'canvas' | 'scale' | 'client'>, point: { x: number; y: number }, at: { x: number; y: number },
): { left: number; top: number } {
  const most = { left: Math.max(0, layout.canvas.width - layout.client.width), top: Math.max(0, layout.canvas.height - layout.client.height) };
  const left = point.x * layout.scale + layout.canvas.left - at.x;
  const top = point.y * layout.scale + layout.canvas.top - at.y;
  return {
    left: Math.round(Math.min(most.left, Math.max(0, left))),
    top: Math.round(Math.min(most.top, Math.max(0, top))),
  };
}

/* ---------------- THE WORDS ---------------- */

const NUMBER_WORDS = [
  'no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
];

function numberWord(n: number): string {
  return Number.isInteger(n) && n >= 0 && n < NUMBER_WORDS.length ? NUMBER_WORDS[n]! : String(n);
}

function capital(text: string): string {
  return text === '' ? text : text[0]!.toUpperCase() + text.slice(1);
}

function listed(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** What one item is called, in a word. */
export function kindWord(kind: ReviewItem['kind'], many = false): string {
  /* A PIECE OF WRITING IS CALLED THAT, never a "text" (2026-10-12): the word
     reads as a message, and the blind round puts two pieces side by side. */
  if (kind === 'text') return many ? 'pieces of writing' : 'piece of writing';
  /* A LIVE PAGE IS AN ITEM (15 Oct 2026, ask c6b0f7): the word this screen
     already uses for a round of mixed things, so the page needs no new word. */
  if (kind === 'page') return many ? 'items' : 'item';
  const word = kind === 'video' ? 'film' : kind === 'audio' ? 'sound' : 'picture';
  return many ? `${word}s` : word;
}

/** Every word the screen and its inbox card draw, said once. */
export const EVAL_WORDS = {
  openEval: 'Open Eval',
  

  waiting: 'An eval to review.',
  loading: 'Loading this eval.',
  failed: 'This eval did not open.',
  tryAgain: 'Try again',
  gone: 'This eval is no longer in your inbox.',
  closeTab: 'Close tab',
  /** The note under Neither on a pair, which is where he gives feedback. */
  neitherPlaceholder: 'What is wrong with both?',
  notePlaceholder: 'A note on this one',
   
  whyOptional: 'Why? Optional',
  /** The cap on a verdict key while the caret is in the note, where the chord marks: "Cmd P". */
  chordCap: (cap: string): string => `Cmd ${cap}`,
  anythingElse: 'Anything else to say',
  send: 'Send',
  sending: 'Sending',
  nothing: 'Nothing to send yet.',
  notSent: 'This did not send. Your answers are kept.',
  sent: 'Sent.',
  change: 'Change my answers',
  recommend: "I'd pick this",
  other: 'Something else',
  ownWords: 'Say it here',
  prev: 'Previous',
  next: 'Next',
  strip: 'Everything in this eval',
  /** The public edition's word for the strip label. */
  stripPublic: 'Everything in this review',
  /** The word on the eval screen's download, drawn beside its mark. */
  download: 'Download',
  save: FINDER_WORDS.saveThenShow,
  saving: 'Saving to your Mac',
  saveFailed: 'This could not be saved to your Mac.',
  verdicts: 'Your verdict',
  hero: 'The item under review',
  questions: 'The questions',
  zoom: 'Zoom',
  zoomLevel: 'Zoom level',
  zoomIn: 'Zoom in',
  zoomInTip: 'Zoom in (+)',
  zoomOut: 'Zoom out',
  zoomOutTip: 'Zoom out (-)',
  fit: 'Fit to the screen',
  fitTip: 'Fit to the screen (0)',
  actual: 'Actual size',
  actualTip: 'Actual size (1)',
} as const;

/** Partial review counts belong on Send; decision questions do not count. */
export function sendLabel(form: Pick<AskForm, 'questions'>, answers: ReviewAnswers): string {
  const items = reviewItems(form);
  const judged = items.filter((item) => {
    const verdict = verdictOf(item, answers);
    return verdict === 'Pass' || verdict === 'Fail';
  }).length;
  return judged > 0 && judged < items.length ? `Send ${judged} of ${items.length}` : EVAL_WORDS.send;
}

/** At a question's end, name the unjudged items elsewhere in the same wrap order as nextUnjudged. */
export function leftElsewhere(
  form: Pick<AskForm, 'questions'>, answers: ReviewAnswers, itemOnStage: ReviewItem | undefined,
): { count: number; label: string; key: string } | null {
  if (itemOnStage === undefined) return null;
  const items = reviewItems(form);
  const at = items.findIndex((item) => item.key === itemOnStage.key);
  if (at < 0 || items.slice(at + 1).some((item) => item.question.id === itemOnStage.question.id)) return null;
  const elsewhere = [...items.slice(at + 1), ...items.slice(0, at)].filter((item) =>
    item.question.id !== itemOnStage.question.id && verdictOf(item, answers) === null);
  const first = elsewhere[0];
  if (first === undefined) return null;
  const count = elsewhere.length;
  const alt = first.item?.alt ?? first.question.alt;
  return {
    count,
    label: count === 1 ? `1 more: ${alt?.trim() ? alt : first.question.text}`
      : `${count} more to judge in another question`,
    key: first.key,
  };
}

/** "2 of 6", and nothing for a set of one. */
export function positionLine(at: number, total: number): string | null {
  return total <= 1 ? null : `${at + 1} of ${total}`;
}

/** HOW MANY ITEMS THE NOTE NAMED THAT CANNOT BE SHOWN: tiles the door refused
 *  and tiles past the round's cap. Said once, quietly, never dropped in silence. */
export function unshownCount(form: Pick<AskForm, 'questions'>): number {
  return form.questions.reduce((sum, q) => (q.kind !== 'gallery' ? sum
    : sum + q.itemsDropped + q.items.filter((item) => item.refusal !== null).length), 0);
}

/** The quiet line for {@link unshownCount}, or none. */
export function unshownLine(count: number): string | null {
  if (count <= 0) return null;
  return count === 1
    ? 'One item could not be shown, so it is not part of this eval.'
    : `${capital(numberWord(count))} items could not be shown, so they are not part of this eval.`;
}

/** What the stage says when nothing in the eval can be shown at all. */
export const NOTHING_TO_SHOW = 'Nothing in this eval can be shown. The questions beside it can still be answered.';

/** The hero's words when its media could not be shown yet. */
export function mediaMissLine(kind: ReviewItem['kind']): string {
  return `This ${kindWord(kind)} has not loaded yet.`;
}

/** THE INBOX CARD'S LINE when the note wrote no intro: what is in the eval. */
export function evalCountLine(form: Pick<AskForm, 'questions'>): string {
  const items = reviewItems(form);
  /* A PAIR IS ONE THING TO JUDGE (2026-10-13): eleven pairs are eleven, never
   * twenty two pieces; mixed with other items, each pair counts once. */
  const kinds = new Set(items.map((item) => (item.pair !== null ? 'pair' : item.kind)));
  const first = items[0];
  const what = kinds.size === 1 && first !== undefined
    ? `${numberWord(items.length)} ${first.pair !== null ? (items.length === 1 ? 'pair' : 'pairs') : kindWord(first.kind, items.length !== 1)}`
    : `${numberWord(items.length)} ${items.length === 1 ? 'item' : 'items'}`;
  const asks = decisionQuestions(form).length;
  const also = asks === 0 ? '' : ` and ${numberWord(asks)} ${asks === 1 ? 'question' : 'questions'}`;
  return `${capital(what)} to judge${also}.`;
}

/** Has one question an answer right now? The card's own reading of a line. */
function answered(question: AskQuestion, answers: ReviewAnswers): boolean {
  return answerValue(question, answers.picks, answers.words) !== '';
}

/* ---------------- THE COUNT, IN TASKS (2026-10-13) ---------------- */



export interface TaskCount {
  /** Everything there is to judge: every pair once, every other item once. */
  total: number;
  /** How many of them are pairs. */
  pairs: number;
  /** Pairs he picked A or B on. */
  picked: number;
  /** Pairs he said Neither on. */
  neither: number;
  passed: number;
  failed: number;
  /** Not judged yet, of either sort. */
  left: number;
  /** What the only thing is, when there is exactly one: for its own sentence. */
  only: { pair: boolean; kind: ReviewItem['kind']; verdict: ReviewVerdict | null } | null;
}

export function taskCount(form: Pick<AskForm, 'questions'>, answers: ReviewAnswers): TaskCount {
  const items = reviewItems(form);
  const count: TaskCount = { total: items.length, pairs: 0, picked: 0, neither: 0, passed: 0, failed: 0, left: 0, only: null };
  for (const item of items) {
    const verdict = verdictOf(item, answers);
    if (item.pair !== null) count.pairs += 1;
    if (verdict === 'A' || verdict === 'B') count.picked += 1;
    else if (verdict === 'Neither') count.neither += 1;
    else if (verdict === 'Pass') count.passed += 1;
    else if (verdict === 'Fail') count.failed += 1;
    else count.left += 1;
  }
  const first = items[0];
  if (items.length === 1 && first !== undefined) {
    count.only = { pair: first.pair !== null, kind: first.kind, verdict: verdictOf(first, answers) };
  }
  return count;
}

/**
 * THE SENTENCE FOR {@link taskCount}, or empty when there is nothing to judge.
 *
 *   "Four picked, one neither and six not judged yet."     eleven pairs
 *   "All eleven picked."   "None judged yet."   "Both passed."
 *   "Two picked, one passed, one failed and one not judged yet."   a mixed form
 *
 * A form with no pair reads exactly as it always did.
 */
export function taskSentence(count: TaskCount): string {
  if (count.total === 0) return '';
  if (count.only !== null) {
    const { pair, kind, verdict } = count.only;
    if (pair) {
      if (verdict === 'A' || verdict === 'B') return `You picked ${verdict}.`;
      return verdict === 'Neither' ? 'You picked neither.' : 'The pair is not judged yet.';
    }
    const noun = `The ${kindWord(kind)}`;
    return verdict === 'Pass' ? `${noun} passed.` : verdict === 'Fail' ? `${noun} failed.` : `${noun} is not judged yet.`;
  }
  const all = (word: string): string => (count.total === 2 ? `Both ${word}.` : `All ${numberWord(count.total)} ${word}.`);
  if (count.passed === count.total) return all('passed');
  if (count.failed === count.total) return all('failed');
  if (count.picked === count.total) return all('picked');
  if (count.left === count.total) return 'None judged yet.';
  const parts: string[] = [];
  if (count.picked > 0) parts.push(`${numberWord(count.picked)} picked`);
  if (count.neither > 0) parts.push(`${numberWord(count.neither)} neither`);
  if (count.passed > 0) parts.push(`${numberWord(count.passed)} passed`);
  if (count.failed > 0) parts.push(`${numberWord(count.failed)} failed`);
  if (count.left > 0) parts.push(`${numberWord(count.left)} not judged yet`);
  return `${capital(listed(parts))}.`;
}

/**
 * THE ONE SENTENCE BESIDE SEND, and it changes as he works: how the items
 * stand, then how the questions stand. Plain words, no counters in capitals.
 *
 *   "The film failed. Both questions answered."
 *   "Two passed, one failed and three not judged yet. One of two questions answered."
 */
export function sendSummary(form: Pick<AskForm, 'questions'>, answers: ReviewAnswers): string {
  const sentences: string[] = [];
  const judged = taskSentence(taskCount(form, answers));
  if (judged !== '') sentences.push(judged);
  const asks = decisionQuestions(form);
  if (asks.length > 0) {
    const done = asks.filter((q) => answered(q, answers)).length;
    if (asks.length === 1) sentences.push(done === 1 ? 'The question is answered.' : 'The question is not answered yet.');
    else if (done === asks.length) sentences.push(asks.length === 2 ? 'Both questions answered.' : `All ${numberWord(asks.length)} questions answered.`);
    else if (done === 0) sentences.push('No questions answered yet.');
    else sentences.push(`${capital(numberWord(done))} of ${numberWord(asks.length)} questions answered.`);
  }
  return sentences.join(' ');
}



export function sendHeldBecause(held: {
  hasWords: boolean; unchanged: boolean; sending: boolean; uploading: boolean; picking: boolean;
}): string | null {
  if (!held.hasWords) return null;
  if (held.sending) return 'Sending now.';
  if (held.uploading) return 'A file is still going up. Send works when it is done.';
  if (held.picking) return 'A file is being chosen. Send works when you have chosen.';
  if (held.unchanged) return 'These words were already sent. Change them to send again.';
  return null;
}



export function answeredOn(replied: string): string {
  const at = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(replied.trim());
  if (at === null) return 'You answered this.';
  const ms = Date.UTC(Number(at[1]), Number(at[2]) - 1, Number(at[3]), Number(at[4]), Number(at[5]));
  if (!Number.isFinite(ms)) return 'You answered this.';
  const sast = new Date(ms + macOffsetMs(ms));
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const clock = `${String(sast.getUTCHours()).padStart(2, '0')}:${String(sast.getUTCMinutes()).padStart(2, '0')}`;
  return `You answered this on ${sast.getUTCDate()} ${months[sast.getUTCMonth()]} at ${clock} (${macZoneWord(ms)}).`;
}

/* ---------------- WHAT HE ALREADY SENT ---------------- */

/** His sent answers, read back into the three maps the screen holds. */
export interface SentAnswers extends ReviewAnswers {
  replied: string;
}

/**
 * THE REPLY FILE, READ BACK WHOLE (2026-09-26).
 *
 * `lib/ask.readSentReply` restores a round's verdicts and a text question's
 * words, which is all the card draws back. The screen is read only once he has
 * answered, so it shows every answer he sent: this adds the choice lines
 * (`when: Hold it for launch week`), the "Something else" words that ride after
 * the labels (`text: It just feels weak ...`), a scale's `4 of 5`, and a single
 * picture's `Pass` with its notes under it. It is the inverse of
 * `composeAskReply`, so composing what it reads gives back the lines he sent.
 * Anything else in the file (the decide line, an attachment path, his free
 * words) restores nothing, which is never a wrong answer.
 */
export function readSentAnswers(form: Pick<AskForm, 'questions'>, file: string): SentAnswers | null {
  const base = readSentReply(form, file);
  const text = file.replace(/\r\n/g, '\n');
  let replied = base?.replied ?? '';
  let body = text;
  if (text.startsWith('---\n')) {
    const close = text.indexOf('\n---\n', 3);
    if (close < 0) return base === null ? null : { ...base, picks: {} };
    replied = replied || (/^replied:[ \t]*(.*)$/m.exec(text.slice(4, close))?.[1]?.trim() ?? '');
    body = text.slice(close + 5);
  }
  const choices = new Map<string, AskQuestion>();
  for (const question of form.questions) {
    if (question.kind !== 'gallery' && question.kind !== 'text') choices.set(question.id, question);
  }
  const picks: AskPicks = {};
  const words: AskWords = { ...(base?.words ?? {}) };
  let open: AskQuestion | null = null;
  for (const line of body.split('\n')) {
    if (line.startsWith('  ') && open !== null) {
      if (open.kind === 'eval' || open.kind === 'pair') {
        const more = line.slice(2);
        words[open.id] = words[open.id] === undefined || words[open.id] === '' ? more : `${words[open.id]}\n${more}`;
      }
      continue;
    }
    open = null;
    const found = /^([^\s:][^:]*):[ \t]?(.*)$/.exec(line);
    if (found === null) continue;
    const question = choices.get(found[1]!.trim());
    if (question === undefined) continue;
    const value = found[2] ?? '';
    open = question;
    if (question.kind === 'eval') {
      const verdict = value.trim();
      if ((GALLERY_VERDICTS as readonly string[]).includes(verdict)) picks[question.id] = [verdict];
      continue;
    }
    /* A PAIR'S LINE: one of its three words is the verdict and what is indented
     * under it is his note; any other value is a note with no verdict. */
    if (question.kind === 'pair') {
      const verdict = value.trim();
      if ((PAIR_VERDICTS as readonly string[]).includes(verdict)) picks[question.id] = [verdict];
      else if (verdict !== '') words[question.id] = value;
      continue;
    }
    if (question.kind === 'scale') {
      const rung = /^(\d+) of \d+$/.exec(value.trim())?.[1];
      const label = rung ?? value.trim();
      if (question.options.some((o) => o.label === label)) picks[question.id] = [label];
      continue;
    }
    

    const parts = value.split('; ');
    const labels: string[] = [];
    let at = 0;
    const room = question.kind === 'multi' ? Infinity : 1;
    while (at < parts.length && labels.length < room && question.options.some((o) => o.label === parts[at])) {
      labels.push(parts[at]!);
      at += 1;
    }
    const rest = parts.slice(at).join('; ').trim();
    if (rest !== '' && question.other) {
      picks[question.id] = [...labels, OTHER];
      words[question.id] = rest;
    } else if (labels.length > 0) {
      picks[question.id] = labels;
    }
  }
  const marks: AskMarks = base?.marks ?? {};
  if (Object.keys(marks).length === 0 && Object.keys(words).length === 0 && Object.keys(picks).length === 0) return null;
  return { replied, picks, words, marks };
}

/** The reply lines his sent answers compose to, for "is this still what he sent". */
export function sentLines(form: AskForm, sent: ReviewAnswers): string {
  return composeAskReply(form, sent.picks, sent.words, false, sent.marks);
}

/* ---------------- THE KEYS ---------------- */

export type EvalKey =
  | { kind: 'step'; step: -1 | 1 }
  | { kind: 'verdict'; verdict: ReviewVerdict }
  | { kind: 'note' }
  | { kind: 'play' }
  | { kind: 'send' }
  | { kind: 'leaveField' }
  | { kind: 'scroll'; by: -1 | 1 }
  | { kind: 'zoom'; zoom: 'in' | 'out' | 'fit' | 'actual' };



/** THE KEYS OF A PAIR, drawn on its three verdicts. N was taken: it opens the
 *  note on every item and on a pair too, so Neither is X, the nearest free
 *  letter that says "neither of these"; no existing key moved (2026-10-13). */
export const PAIR_KEYS: Record<PairVerdict, string> = { A: 'A', B: 'B', Neither: 'X' };

export function evalKey(
  event: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; isComposing?: boolean; keyCode?: number },
  inField: boolean,
  /** Is the item on the stage a pair? Then A, B and X judge it, and P and F,
   *  which are not its verdicts, do nothing. Every other key means what it did. */
  pair = false,
  

  note: 'empty' | 'words' | null = null,
): EvalKey | null {
  /* A press the input method is handling is its own, in either engine's shape (the key table, lib/keyMap; silk build
   * S11): an Escape that cancels a composition in the note never leaves the field, and no letter judges. */
  if (isComposingKey(event)) return null;
  const chord = event.metaKey === true || event.ctrlKey === true;
  if (chord && event.key === 'Enter') return { kind: 'send' };
  if (inField) {
    if (event.key === 'Escape') return { kind: 'leaveField' };
    if (note === null) return null;
    if (chord && event.altKey !== true && event.shiftKey !== true) {
      if (event.key === 'p' || event.key === 'P') return { kind: 'verdict', verdict: 'Pass' };
      if (event.key === 'f' || event.key === 'F') return { kind: 'verdict', verdict: 'Fail' };
    }
    if (note === 'empty' && !chord && event.altKey !== true && event.shiftKey !== true) {
      if (event.key === 'ArrowLeft') return { kind: 'step', step: -1 };
      if (event.key === 'ArrowRight') return { kind: 'step', step: 1 };
    }
    return null;
  }
  if (chord || event.altKey === true) return null;
  switch (event.key) {
    case 'ArrowUp': return { kind: 'scroll', by: -1 };
    case 'ArrowDown': return { kind: 'scroll', by: 1 };
    case '+':
    case '=': return { kind: 'zoom', zoom: 'in' };
    case '-': return { kind: 'zoom', zoom: 'out' };
    case '0': return { kind: 'zoom', zoom: 'fit' };
    case '1': return { kind: 'zoom', zoom: 'actual' };
    default: break;
  }
  if (pair && event.key.length === 1) {
    const letter = event.key.toUpperCase();
    for (const verdict of PAIR_VERDICTS) if (PAIR_KEYS[verdict] === letter) return { kind: 'verdict', verdict };
    if (letter === 'P' || letter === 'F') return null;
  }
  const action = mediaKeyAction(event.key, { verdicts: true });
  if (action === null) return null;
  if (action.kind === 'step') return { kind: 'step', step: action.step < 0 ? -1 : 1 };
  if (action.kind === 'size') return { kind: 'play' };
  if (action.kind === 'verdict') {
    if (action.verdict === 'pass') return { kind: 'verdict', verdict: 'Pass' };
    if (action.verdict === 'fail') return { kind: 'verdict', verdict: 'Fail' };
    return { kind: 'note' };
  }
  return null;
}

/** THE EVIDENCE OF A SEND (2026-11-06): how many items carry a verdict and how many are under review, over the same
 *  answers the send composes from. Counts only: no tile name and no word of his goes into it. A pair is one item. */
export function reviewTally(form: Pick<AskForm, 'questions'>, answers: ReviewAnswers): { judged: number; total: number } {
  const items = reviewItems(form);
  let judged = 0;
  for (const item of items) if (verdictOf(item, answers) !== null) judged += 1;
  return { judged, total: items.length };
}
