/* One Send files the offer choice, note and pictures as one reply. */
/** The two answers an offer takes (lib/offerAnswer `OfferWord`). */
export type OfferAnswerWord = 'Yes' | 'Not now';

/** His answer to an offer and the words he added to it. */
export interface OfferAnswerRead {
  word: OfferAnswerWord;
  /** His note, as he wrote it, with the picture paths that rode with it taken off; empty for the word alone. */
  note: string;
}

/** The offer word a line says, as lib/answers `replySaidYes` reads "Yes": the word alone, a full stop or a mark after
 *  it allowed, in any case. */
export function offerWordOf(line: string): OfferAnswerWord | null {
  const said = /^(yes|not now)[.!]?$/i.exec(line.trim());
  if (said === null) return null;
  return said[1]!.toLowerCase() === 'yes' ? 'Yes' : 'Not now';
}

 
const PATH_LINE = /^\s*(?:\/|~\/)\S+\s*$/;

 
export function noteWordsOf(text: string): string {
  return text.replace(/\r\n/g, '\n').split('\n').filter((line) => !PATH_LINE.test(line)).join('\n').trim();
}

/** Read the choice and note from one reply, with or without front matter. */
export function offerAnswerOf(reply: string | undefined): OfferAnswerRead | null {
  if (typeof reply !== 'string') return null;
  const text = reply.replace(/\r\n/g, '\n');
  const close = text.startsWith('---\n') ? text.indexOf('\n---\n', 3) : -1;
  if (text.startsWith('---\n') && close < 0) return null;
  const body = close < 0 ? text : text.slice(close + 5);
  const lines = body.replace(/^\n+/, '').split('\n');
  const word = offerWordOf(lines[0] ?? '');
  if (word === null) return null;
  /* The word alone, or the word and his note under a blank line, the paths of his pictures on lines of their own after
   * either; a word run on into a sentence is not an answer. */
  const rest = lines.slice(1).filter((line) => !PATH_LINE.test(line));
  if (rest.some((line) => line.trim() !== '') && (rest[0] ?? '').trim() !== '') return null;
  return { word, note: noteWordsOf(rest.join('\n')) };
}
