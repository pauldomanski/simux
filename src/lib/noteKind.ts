


import {
  answerCategory, answerDelivers, answerOptions, rowCategory, rowHeadText,
  type AnswerCategory, type AnswerRowRead, type Delivery,
} from './answers';
import { answerAsk, type AskForm } from './ask';
import { isEvalForm } from './evalReview';
import { noteSteps } from './noteSteps';
import { primaryAction } from './primaryAction';

/** The seven kinds of note the inbox can hold. */
export type NoteKind = 'eval' | 'decision' | 'question' | 'action' | 'delivery' | 'file' | 'update';

/** Every kind in the order a legend draws them: the four that ask him first, then the three that do not. */
export const NOTE_KINDS: readonly NoteKind[] = ['eval', 'decision', 'question', 'action', 'delivery', 'file', 'update'];

/** The kind's plain word: what a screen reader says for its mark and what a legend prints beside it. */
export const NOTE_KIND_WORDS: Readonly<Record<NoteKind, string>> = {
  eval: 'Eval',
  decision: 'Decision',
  question: 'Question',
  action: 'Action',
  delivery: 'Delivery',
  file: 'File',
  update: 'Update',
};

/** Does a note of this kind ask him for something? The other three only tell him or hand him a thing. */
export function kindAsksHim(kind: NoteKind): boolean {
  return kind === 'eval' || kind === 'decision' || kind === 'question' || kind === 'action';
}

/** The facts a kind is read from: the note's category, its ask block, its deliveries, and the lengths of its own
 *  `steps:` and `options:` lists (absent reads as none). */
export interface NoteKindFacts {
  category: AnswerCategory;
  ask: Pick<AskForm, 'questions'> | null;
  delivers: readonly Delivery[];
  /** How many steps its `steps:` list holds (lib/noteSteps). */
  steps?: number;
  /** How many options its `options:` list holds (lib/answers `answerOptions`). */
  options?: number;
}

/** The two options of an action card, word for word as the convention spells them. */
export const ACTION_LABELS = ['Done', 'Could not'] as const;

/** Is this ask block an action card: at least one question, and every question a `single` whose two options are
 *  exactly Done and Could not? A "Something else" row (`other`) and the recommended mark do not change the answer. */
export function isActionForm(form: Pick<AskForm, 'questions'> | null | undefined): boolean {
  if (!form || form.questions.length === 0) return false;
  return form.questions.every((question) => {
    if (question.kind !== 'single' || question.options.length !== ACTION_LABELS.length) return false;
    const labels = question.options.map((option) => option.label.trim());
    return ACTION_LABELS.every((label) => labels.includes(label));
  });
}

/** Where each delivery's press goes, for the rows that open anything at all. */
function doorRoutes(delivers: readonly Delivery[]): string[] {
  const routes: string[] = [];
  for (const item of delivers) {
    const press = primaryAction(item);
    if (press !== null) routes.push(press.route);
  }
  return routes;
}

/** ONE RULE PER KIND, in the order they are tried. The last always holds, so every note has a kind. */
export const KIND_RULES: readonly { kind: NoteKind; reads: (facts: NoteKindFacts) => boolean }[] = [
  { kind: 'eval', reads: (facts) => facts.category === 'EVAL' || isEvalForm(facts.ask) },
  { kind: 'action', reads: (facts) => isActionForm(facts.ask) || (facts.steps ?? 0) > 0 },
  { kind: 'decision', reads: (facts) => facts.category === 'DECISION' || (facts.options ?? 0) >= 2 },
  { kind: 'question', reads: (facts) => facts.category === 'QUESTION' || facts.ask !== null },
  { kind: 'delivery', reads: (facts) => doorRoutes(facts.delivers).some((route) => route !== 'outside') },
  { kind: 'file', reads: (facts) => doorRoutes(facts.delivers).length > 0 },
  { kind: 'update', reads: () => true },
];

/** THE ONE DECISION: the kind these facts make. */
export function kindOf(facts: NoteKindFacts): NoteKind {
  return KIND_RULES.find((rule) => rule.reads(facts))?.kind ?? 'update';
}

/** The facts of a note's own text: its form, its doors, and its own step and option lists. */
export function noteFacts(text: string, category: AnswerCategory): NoteKindFacts {
  return {
    category,
    ask: answerAsk(text),
    delivers: answerDelivers(text),
    steps: noteSteps(text).length,
    options: answerOptions(text).length,
  };
}

/** The kind of a note, off its own text. `file` and `lane` feed the category's file name and lane rules. */
export function noteKind(text: string, file = '', lane = ''): NoteKind {
  return kindOf(noteFacts(text, answerCategory(text, file, lane)));
}

/** The kind of a listed row. A row whose body travelled is read in full; one whose body stayed home is read off the
 *  front matter the core sent beside it, which holds everything the kind is read from (ship BT item 8b, 19 Oct 2026);
 *  one with neither (an older core) is read off its listed category and its file name alone, and reads in full once
 *  the note is opened. */
export function rowKind(row: AnswerRowRead): NoteKind {
  const category = rowCategory(row);
  const head = rowHeadText(row);
  if (head === null) return kindOf({ category, ask: null, delivers: [] });
  return kindOf(noteFacts(head, category));
}
