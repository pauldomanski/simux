/* THE PIECES OF WRITING A NOTE PUTS IN FRONT OF HIM (components/kinds/writing). Pure: no store, no DOM.
 *
 * A writing note asks him to judge words: posts, letters, drafts, lines. Two shapes reach this type (components/kinds/slug
 * `judgedSlug`): a gallery whose tiles are `kind: text`, each piece's words served by the media door at `/m/<sha256>`, and
 * a single eval question whose `copy:` carries the words in the note itself. Both become one list of pieces here, each
 * with the review item that holds its verdict (lib/evalReview), so the reply he sends is the eval screen's own bytes.
 *
 * ANYTHING ELSE IS NOT THIS DESK'S: a form that also asks a question of its own, or judges a picture, a film, a sound, a
 * page or a pair beside the writing, is drawn by the eval screen as it is today, which knows every one of those. */
import type { AskForm, AskItem } from '../../../lib/ask';
import { reviewItems, type ReviewItem } from '../../../lib/evalReview';

/** Where a piece's words come from. */
export type PieceSource =
  | { kind: 'door'; tile: AskItem }
  | { kind: 'copy'; words: string };

export interface Piece {
  /** The review item: its key, its question and where its verdict and note live. */
  item: ReviewItem;
  /** Its name, in the lane's words ("Opus 5.5, today"). */
  caption: string;
  source: PieceSource;
}

/** The pieces of a writing form, in the note's order, or null when the form asks for anything else. */
export function writingPieces(form: Pick<AskForm, 'questions'>): Piece[] | null {
  for (const question of form.questions) {
    if (question.kind === 'gallery') {
      if (question.items.some((tile) => tile.kind !== 'text')) return null;
    } else if (question.kind === 'eval') {
      if (question.image !== null || question.copy === null) return null;
    } else {
      return null;
    }
  }
  const pieces: Piece[] = [];
  for (const item of reviewItems(form)) {
    if (item.item !== null && item.item.kind === 'text') {
      pieces.push({ item, caption: item.caption, source: { kind: 'door', tile: item.item } });
    } else if (item.item === null && item.pair === null && item.question.copy !== null) {
      pieces.push({ item, caption: item.question.alt?.trim() || item.question.text, source: { kind: 'copy', words: item.question.copy } });
    }
  }
  return pieces.length > 0 ? pieces : null;
}

/** The one question every piece answers, when they share one: its words lead the desk. */
export function sharedQuestion(pieces: readonly Piece[]): { text: string; help: string | null } | null {
  const first = pieces[0];
  if (first === undefined || pieces.some((piece) => piece.item.question.id !== first.item.question.id)) return null;
  return { text: first.item.question.text, help: first.item.question.help };
}

const counter = (n: number, one: string, many: string): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/** THE PIECE'S LENGTH, said plainly: its words, and its characters, which is what a post is held to. */
export function pieceFacts(words: string): string {
  const said = words.trim();
  const count = said === '' ? 0 : said.split(/\s+/u).length;
  return `${counter(count, 'word', 'words')} · ${counter([...said].length, 'character', 'characters')}`;
}
