/* THE LIGHT TABLE'S OWN READING OF A NOTE (the gallery type, components/kinds/gallery). Pure: no store, no DOM, so the
 * suite pins it without drawing.
 *
 * Which notes the light table draws, how a lane's caption reads as a letter, a name and a line, which picture each of a
 * pick's options names, and the stops he walks through: every picture, then the pick. The reply itself is not decided
 * here; the table composes it with lib/ask `composeAskReply` over the card's own three maps, exactly as the eval screen
 * does, so what it sends is byte for byte what the card and the eval screen send for the same answers.
 *
 * Named apart from LightTable.tsx: the Mac's disk ignores case, so lightTable.ts and LightTable.tsx were one name to
 * the hub build, and './LightTable' resolved to this file there (TS1149, ship BR, 18 Oct 2026). */
import type { AskForm, AskOption, AskQuestion } from '../../../lib/ask';
import { decisionQuestions, reviewItems, type ReviewItem } from '../../../lib/evalReview';

/** A lane's caption, read whole: "A, Three things: Now, what waits on you, and next; nothing else." */
export interface CaptionParts {
  /** The option's letter or number, when the caption leads with one ("A"), else null. */
  letter: string | null;
  /** The short name after it ("Three things"), or the whole caption when it has no name of its own. */
  name: string;
  /** The line after the name's colon, or null. */
  line: string | null;
}

/** THE LETTER, THE NAME AND THE LINE of a caption. A caption the lane wrote some other way stands whole as the name. */
export function captionParts(caption: string): CaptionParts {
  const text = caption.trim();
  const lead = /^([A-Z]|\d{1,2})[,.)]\s+(\S.*)$/u.exec(text);
  const letter = lead === null ? null : lead[1]!;
  const rest = lead === null ? text : lead[2]!;
  const colon = rest.indexOf(': ');
  /* A name is short: a colon deep in a sentence is the sentence's own, not a name's. */
  if (colon > 0 && colon <= 48) return { letter, name: rest.slice(0, colon).trim(), line: rest.slice(colon + 2).trim() || null };
  return { letter, name: rest, line: null };
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** THE PICTURE A PICK'S OPTION NAMES, or null: the first picture whose caption leads with the option's own letter and
 *  name ("B, One line each" names "B, One line each: Your timeline kept"), or, with no letters on either, whose name is
 *  the option's. The pictures are judged first and picked from after, so the pick shows the pictures themselves. */
export function optionPicture(option: Pick<AskOption, 'label'>, items: readonly ReviewItem[]): ReviewItem | null {
  const want = captionParts(option.label);
  for (const item of items) {
    if (item.kind !== 'image') continue;
    const have = captionParts(item.caption);
    if (want.letter !== null || have.letter !== null) {
      if (want.letter === null || have.letter === null || want.letter !== have.letter) continue;
      if (same(have.name, want.name) || have.name.toLowerCase().startsWith(want.name.trim().toLowerCase())) return item;
      continue;
    }
    if (same(have.name, want.name)) return item;
  }
  return null;
}

/** Is this one of the kinds of question the pick view draws as choices? A text question is a field; a picture is not
 *  asked there. */
export function isChoiceQuestion(question: Pick<AskQuestion, 'kind'>): boolean {
  return question.kind === 'single' || question.kind === 'segment' || question.kind === 'multi'
    || question.kind === 'yesno' || question.kind === 'scale';
}

/** THE QUESTION THE PICTURES ARE PICKED FROM: the first choice question at least two of whose options name a
 *  picture. Null when the note asks no such pick, and then every question is drawn plainly. */
export function picturePickOf(form: Pick<AskForm, 'questions'>): AskQuestion | null {
  const items = reviewItems(form);
  for (const question of decisionQuestions(form)) {
    if (!isChoiceQuestion(question)) continue;
    const named = question.options.filter((option) => optionPicture(option, items) !== null).length;
    if (named >= 2) return question;
  }
  return null;
}

/** DOES THE LIGHT TABLE DRAW THIS NOTE? A note whose every thing to judge is a picture, a round's or a single
 *  verdict's, and that holds no pair. Anything else (a round led by pictures with a film in it, a pair) keeps the eval
 *  screen SIMUX draws today, which plays films and sounds and sets pairs side by side. */
export function lightTableDraws(form: Pick<AskForm, 'questions'> | null): boolean {
  if (form === null) return false;
  const items = reviewItems(form);
  if (items.length === 0) return false;
  return items.every((item) => item.kind === 'image' && item.pair === null);
}

/** THE STOPS HE WALKS: every picture in the note's own order, then the pick when the note asks anything beside them. */
export function stopCount(form: Pick<AskForm, 'questions'>): number {
  return reviewItems(form).length + (decisionQuestions(form).length > 0 ? 1 : 0);
}

/** One group of the strip: the pictures of one question, under the question's own section word when it has one. */
export interface StripGroup {
  /** The section word the note gave the question, or null. */
  label: string | null;
  /** Where in the whole walk each of its pictures stands. */
  at: number[];
}

/** THE STRIP'S GROUPS, one per question, in the note's own order. */
export function stripGroups(items: readonly ReviewItem[]): StripGroup[] {
  const groups: StripGroup[] = [];
  let open: { id: string; group: StripGroup } | null = null;
  items.forEach((item, at) => {
    if (open === null || open.id !== item.question.id) {
      open = { id: item.question.id, group: { label: item.question.section?.trim() || null, at: [] } };
      groups.push(open.group);
    }
    open.group.at.push(at);
  });
  return groups;
}



export function sentenceStart(text: string): string {
  return text.replace(/^(\s*)([a-z])(?=[a-z]*(?:[^A-Za-z]|$))/u, (_all, lead: string, first: string) => `${lead}${first.toUpperCase()}`);
}



export function panelPickOf(form: Pick<AskForm, 'questions'> | null): AskQuestion | null {
  if (form === null || !lightTableDraws(form)) return null;
  const choices = decisionQuestions(form).filter((question) => question.kind !== 'text');
  if (choices.length !== 1) return null;
  const pick = choices[0]!;
  if (pick.kind !== 'single' && pick.kind !== 'segment') return null;
  if (pick.other || pick.options.length < 2) return null;
  return pick;
}

/** The picture's place in its own question, "2 of 5", or null for a question of one picture. */
export function placeInQuestion(items: readonly ReviewItem[], at: number): string | null {
  const item = items[at];
  if (item === undefined) return null;
  const own = items.filter((one) => one.question.id === item.question.id);
  if (own.length <= 1) return null;
  return `${own.indexOf(item) + 1} of ${own.length}`;
}
