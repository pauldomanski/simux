

import { answerAsk, markFor, OTHER_LABEL, type AskForm, type AskItem, type AskMarks, type AskQuestion } from '../../../lib/ask';
import type { AnswerRowRead } from '../../../lib/answers';

export interface SoundEntry {
  item: AskItem;
  /** Where in the app it plays, the words before the caption's colon when the set shares them, or blank. */
  place: string;
  /** The sound's own name, the words before the colon when no two sounds share them ("Dusk"), or blank. */
  name: string;
  /** What it is for: the moment ("Tapping the glass material"), or what the lane says of a named sound. */
  moment: string;
  /** All of it in one line, for a screen reader and a tip: "Dusk: a slow minor pad". */
  label: string;
  /** Its length in seconds, as the note filed it, or null. */
  seconds: number | null;
}

export interface SoundGroup {
  place: string;
  sounds: SoundEntry[];
}



export interface SoundList {
  /** The gallery they belong to: its id is the one his marks are held under. */
  question: AskQuestion;
  /** Every sound in the order the board draws them: group by group. The reply keeps the note's own order. */
  sounds: SoundEntry[];
  groups: SoundGroup[];
  /** All of them end to end, in seconds, or null when a length is missing. */
  total: number | null;
  /** The longest one, for the width each waveform is drawn at. */
  longest: number;
}

export interface SoundSet extends SoundList {
  form: AskForm;
  /** The one pick a set may end on ("Which one opens the mix?"): each a single choice, in the note's order. */
  choices: AskQuestion[];
}

/** "Creator: tapping the glass material" is the place Creator and the moment "Tapping the glass material". */
export function placeAndMoment(caption: string, fallback: string): { place: string; moment: string } {
  const words = caption.trim();
  const cut = words.indexOf(':');
  const place = cut > 0 && cut <= 40 ? words.slice(0, cut).trim() : '';
  const rest = (cut > 0 && cut <= 40 ? words.slice(cut + 1) : words).trim() || fallback;
  return { place, moment: rest.charAt(0).toUpperCase() + rest.slice(1) };
}

/** IS THE WORD BEFORE THE COLON A PLACE OR A NAME? A place is shared: the Kestrel set names "Creator" nine times. Where no
 *  two sounds share it ("Dusk: a slow minor pad", "Ember: ..."), it is each sound's own name, and the list draws the
 *  name first with what the lane says of it after, quieter, never three groups of one. */
function prefixesArePlaces(prefixes: readonly string[]): boolean {
  const seen = new Set<string>();
  for (const prefix of prefixes) {
    if (prefix === '') continue;
    if (seen.has(prefix)) return true;
    seen.add(prefix);
  }
  return false;
}

/** The set of sounds a note asks him to judge, or null when the note is not one the board can answer whole. */
export function soundSetOf(row: Pick<AnswerRowRead, 'body'> | null): SoundSet | null {
  if (row === null || typeof row.body !== 'string') return null;
  const form = answerAsk(row.body);
  if (form === null) return null;
  const galleries = form.questions.filter((q) => q.kind === 'gallery');
  if (galleries.length !== 1) return null;
  const question = galleries[0]!;
  if (question.items.length === 0 || !question.items.every((item) => item.kind === 'audio')) return null;
  

  const choices = form.questions.filter((q) => q !== question);
  if (!choices.every((q) => (q.kind === 'single' || q.kind === 'segment') && q.options.length >= 2
    && q.options.length <= 9)) return null;
  return { form, choices, ...soundListOf(question) };
}

/** THE SOUNDS OF ONE GALLERY, read for the rows: its sound items only, in the note's order, each with its place, name,
 *  moment and length. The board reads its whole set through this, and a card the board does not take reads the sounds
 *  of each gallery that holds any, so a sound is read one way and drawn one way wherever it stands. */
export function soundListOf(question: AskQuestion): SoundList {
  const groups: SoundGroup[] = [];
  const read = question.items.filter((item) => item.kind === 'audio')
    .map((item) => ({ item, ...placeAndMoment(item.alt, item.id) }));
  const places = prefixesArePlaces(read.map((r) => r.place));
  for (const { item, place: prefix, moment: rest } of read) {
    const place = places ? prefix : '';
    const name = places ? '' : prefix;
    const moment = name === '' ? rest : `${rest.charAt(0).toLowerCase()}${rest.slice(1)}`;
    const label = name === '' ? moment : `${name}: ${moment}`;
    const seconds = item.duration !== null && Number.isFinite(item.duration) && item.duration > 0 ? item.duration : null;
    let group = groups.find((g) => g.place === place);
    if (group === undefined) {
      group = { place, sounds: [] };
      groups.push(group);
    }
    group.sounds.push({ item, place, name, moment, label, seconds });
  }
  const sounds = groups.flatMap((g) => g.sounds);
  const total = sounds.every((s) => s.seconds !== null) ? sounds.reduce((sum, s) => sum + (s.seconds ?? 0), 0) : null;
  const longest = Math.max(0.1, ...sounds.map((s) => s.seconds ?? 0));
  return { question, sounds, groups, total, longest };
}

/** Does this form carry a sound in any gallery? Such a card is drawn with the rows, whoever draws the rest of it. */
export function formHasSounds(form: Pick<AskForm, 'questions'> | null): boolean {
  return form?.questions.some((q) => q.kind === 'gallery' && q.items.some((item) => item.kind === 'audio')) ?? false;
}

/** WORDS ON THE BOARD, plain and short, in his language. */
export const SOUND_WORDS = {
  sounds: (n: number): string => (n === 1 ? 'One sound' : `${n} sounds`),
  inAll: (seconds: number): string => {
    const whole = Math.max(1, Math.round(seconds));
    return whole === 1 ? 'one second in all' : `${whole} seconds in all`;
  },
  playAll: 'Play all',
  stop: 'Stop',
  play: (moment: string): string => `Play ${moment.charAt(0).toLowerCase()}${moment.slice(1)}`,
  pause: 'Pause',
  /** A sound whose player refused to start (ask 538385): said, never a silent Play again. */
  refused: 'This sound did not start. Press play to try again.',
  pass: 'Pass',
  fail: 'Fail',
  note: 'Note',
  notePlaceholder: 'What would make it right?',
  noteLabel: (moment: string): string => `Your note on ${moment.charAt(0).toLowerCase()}${moment.slice(1)}`,
  anything: 'Anything else to say',
  send: 'Send',
  sending: 'Sending',
  sent: 'Sent.',
  failed: 'It did not send. Try again.',
  answered: 'Answered',
  change: 'Change my marks',
  nothingYet: 'Nothing to send yet.',
  /** The line under the sound in hand, and how to move along it (ask 3c71d3). */
  scrubTip: 'Press or drag to move through it. ← → skip 5 seconds.',
  keys: [['↑ ↓', 'hear'], ['← →', 'skip'], ['P', 'pass'], ['F', 'fail'], ['N', 'note'], ['⌘ ↵', 'send']] as const,
  pickKey: ['1 to 9', 'pick'] as const,
  recommended: "I'd pick this",
  /* A pick's own answer row and the box under it, in the ask card's words (lib/ask OTHER_LABEL, lib/askWords). */
  somethingElse: OTHER_LABEL,
  ownWords: 'Say it here',
  where: 'Sounds to judge',
} as const;

/** A length as the lane's own details page writes it: "0.6 s", "2.0 s", and whole seconds from ten. */
export function lengthWords(seconds: number | null): string {
  if (seconds === null) return '';
  if (seconds < 10) return `${seconds.toFixed(1)} s`;
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export interface SoundTally {
  passed: number;
  failed: number;
  /** Judged or not, a sound he wrote a note on. */
  noted: number;
  left: number;
}

export function soundTally(set: Pick<SoundList, 'question' | 'sounds'>, marks: AskMarks): SoundTally {
  let passed = 0;
  let failed = 0;
  let noted = 0;
  for (const { item } of set.sounds) {
    const mark = markFor(marks, set.question.id, item.id);
    if (mark.verdict === 'Pass') passed += 1;
    else if (mark.verdict === 'Fail') failed += 1;
    if (mark.note.trim() !== '') noted += 1;
  }
  return { passed, failed, noted, left: set.sounds.length - passed - failed };
}

/** The tally in one line: "4 passed, 1 failed, 8 to go", or "13 to judge" before the first mark. */
export function tallyLine(tally: SoundTally): string {
  const parts: string[] = [];
  if (tally.passed > 0) parts.push(`${tally.passed} passed`);
  if (tally.failed > 0) parts.push(`${tally.failed} failed`);
  if (parts.length === 0) return tally.left === 1 ? 'One to judge' : `${tally.left} to judge`;
  if (tally.left > 0) parts.push(`${tally.left} to go`);
  return parts.join(', ');
}

/** The next sound after `from` with no verdict, wrapping round, or null when every one is judged. */
export function nextUnjudged(set: Pick<SoundList, 'question' | 'sounds'>, marks: AskMarks, from: number): number | null {
  const n = set.sounds.length;
  for (let step = 1; step <= n; step += 1) {
    const at = (from + step) % n;
    const entry = set.sounds[at];
    if (entry !== undefined && entry.item.refusal === null
      && markFor(marks, set.question.id, entry.item.id).verdict === null) return at;
  }
  return null;
}




/** WHAT HE HAS HEARD OF THE SOUND IN HAND: the spans it played through, in seconds, in the order he heard them. The last
 *  one grows while it plays; a seek closes it where the playhead was and opens one where it lands, so a part he skipped
 *  is never counted as heard. */
export type HeardSpans = readonly (readonly [number, number])[];

/** A sound started at `at`: nothing heard yet, one span opening there. */
export function heardFrom(at: number): HeardSpans {
  return [[at, at]];
}

/** It played on to `at`: the open span reaches it. A playhead behind the open span's start that no seek of his put there
 *  (a sound the engine played again from its start) opens a span of its own. */
export function heardTo(spans: HeardSpans, at: number): HeardSpans {
  const last = spans[spans.length - 1];
  if (last === undefined) return [[at, at]];
  if (at < last[0]) return [...spans, [at, at]];
  if (at <= last[1]) return spans;
  return [...spans.slice(0, -1), [last[0], at]];
}

/** A seek from `from` to `to`: what played up to `from` is heard, and a new span opens at `to`. An open span that heard
 *  nothing gives its place to the new one, so a long drag leaves no trail of empty spans. */
export function heardSeek(spans: HeardSpans, from: number, to: number): HeardSpans {
  const played = heardTo(spans, from);
  const last = played[played.length - 1];
  const kept = last !== undefined && last[1] <= last[0] ? played.slice(0, -1) : played;
  return [...kept, [to, to]];
}

/** The spans heard as shares of the sound's length, merged and in order: what the line and the waveform draw bright. */
export function heardShares(spans: HeardSpans, length: number): [number, number][] {
  if (!(length > 0)) return [];
  const share = (seconds: number): number => Math.max(0, Math.min(1, seconds / length));
  const parts = spans.map(([from, to]) => [share(from), share(to)] as [number, number])
    .filter(([from, to]) => to > from)
    .sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [from, to] of parts) {
    const last = out[out.length - 1];
    if (last !== undefined && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

/** How much of it he has heard, as a share of its length: the ring round its play key. */
export function heardShare(shares: readonly (readonly [number, number])[]): number {
  return Math.min(1, shares.reduce((sum, [from, to]) => sum + (to - from), 0));
}

/** The heard spans as a mask, opaque over each span and clear between them: the part heard is drawn bright through it. */
export function heardMask(shares: readonly (readonly [number, number])[]): string {
  if (shares.length === 0) return 'linear-gradient(transparent, transparent)';
  const at = (share: number): string => `${(share * 100).toFixed(2)}%`;
  const stops = shares.flatMap(([from, to]) => [`transparent ${at(from)}`, `#000 ${at(from)}`, `#000 ${at(to)}`, `transparent ${at(to)}`]);
  return `linear-gradient(to right, ${stops.join(', ')})`;
}

/** How far the left and right arrows move the sound in hand. */
export const SKIP_SECONDS = 5;

/** The left and right arrows on the sound in hand: back or on by SKIP_SECONDS. Any other key, or one held with a
 *  modifier, is not the line's. */
export function scrubKey(event: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): -1 | 1 | null {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null;
  return event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : null;
}

/** What one key does on the board, or null when the key is not the board's. Pure, so it is tested by itself. */
export type BoardKey =
  | { kind: 'step'; by: -1 | 1 }
  | { kind: 'play' }
  | { kind: 'verdict'; verdict: 'Pass' | 'Fail' }
  | { kind: 'note' }
  | { kind: 'pick'; at: number }
  | { kind: 'send' };

export function boardKey(event: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean },
  inField: boolean): BoardKey | null {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) return { kind: 'send' };
  if (inField || event.altKey || event.metaKey || event.ctrlKey) return null;
  switch (event.key) {
    case 'ArrowDown': case 'j': return { kind: 'step', by: 1 };
    case 'ArrowUp': case 'k': return { kind: 'step', by: -1 };
    case ' ': case 'Enter': return { kind: 'play' };
    case 'p': case 'P': return { kind: 'verdict', verdict: 'Pass' };
    case 'f': case 'F': return { kind: 'verdict', verdict: 'Fail' };
    case 'n': case 'N': return { kind: 'note' };
    default: return /^[1-9]$/.test(event.key) ? { kind: 'pick', at: Number(event.key) - 1 } : null;
  }
}
