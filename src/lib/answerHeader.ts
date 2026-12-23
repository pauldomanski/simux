/* THE FRONT MATTER OF A FILED NOTE, on its own, below everything that reads it.
 *
 * ONE FUNCTION IN ONE FILE, and the reason is the shape of the two readers
 * above it rather than tidiness. `lib/answers` decides what a note IS to a man
 * deciding whether to look up, and since 2026-08-26 that decision includes
 * "is this note a FORM", which only `lib/ask` can answer. `lib/ask` reads the
 * form out of the header. So `answers` needs `ask` and `ask` needs the header
 * reader, and leaving the reader in `answers` would have made those two modules
 * import each other.
 *
 * A CYCLE HERE WOULD HAVE WORKED AND STILL BEEN WRONG. Neither module touches
 * the other at module init, so the loader would resolve it today; it would break
 * on the first constant either file evaluates from the other, which is a fault
 * nobody would connect to the edit that caused it. One module below both is the
 * shape that cannot go wrong.
 *
 * `lib/answers` STILL EXPORTS IT under its old name, so nothing that already
 * reads a header had to learn a new import.
 */

/**
 * The note's front matter block, or the empty string when it has none.
 *
 * A file that does not OPEN with `---` has no header at all, and an unterminated
 * block is not one either: both answer empty, so a reader can never take the
 * whole body for a header because somebody forgot the closing rule.
 */
export function answerHeader(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[0]?.trim() !== '---') return '';
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '---') return lines.slice(1, i).join('\n');
  }
  return '';
}



export function unquoteScalar(raw: string): string {
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length > 1) {
    return raw.slice(1, -1).replace(/\\(["\\nt])/g, (_, ch: string) => (
      ch === 'n' ? '\n' : ch === 't' ? '\t' : ch));
  }
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length > 1) {
    return raw.slice(1, -1).replace(/''/g, "'");
  }
  return raw;
}
