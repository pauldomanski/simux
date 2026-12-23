/* THE PLAIN WORDS QUICK LOOK NEEDS (lib/quickLook), kept here so the quick look carries nothing of the day recap or the
 * away line, neither of which is on this line. The three functions are the prototype's own, word for word:
 * `plainOf` and `sentencesOf` from its lib/awayLine, `recapWords` from its lib/dayRecap. */

/** The marks a reply may carry that are not words: a heading or list mark at the start, emphasis and code ticks. */
function plainOf(text: string): string {
  return text
    .replace(/^\s*(?:#+|>|[-*+]|\d+[.)])\s+/, '')
    .replace(/[*`_]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A reply's sentences, in order: each runs to a full stop, question or exclamation mark that a space or the end follows
 *  (closing marks kept), so "Dovetail Co" or "v1.2" never ends one; words after the last stop are the last sentence. */
export function sentencesOf(text: string): string[] {
  let rest = text.split('\n').map(plainOf).filter((l) => l !== '').join(' ');
  const out: string[] = [];
  while (rest !== '') {
    const stop = /^(.+?[.!?]['"’”)]*)(?:\s+|$)/.exec(rest);
    if (stop === null) {
      out.push(rest.trim());
      break;
    }
    out.push(stop[1].trim());
    rest = rest.substring(stop[0].length);
  }
  return out;
}

/** A lane's words as one plain line: no dash of any kind stands as a pause (it becomes a comma), and no marks. */
export function recapWords(text: string): string {
  return text
    .replace(/\s*[\u2012\u2013\u2014\u2015]\s*/g, ', ')
    .replace(/\s+-{1,2}\s+/g, ', ')
    .replace(/[*`_#]+/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[,\s]+|[,\s]+$/g, '')
    .trim();
}
