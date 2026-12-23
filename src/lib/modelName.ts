


/** A model's family and its whole version, or a null version for a bare
 *  family alias that names no version at all. */
export interface ClaudeModelName {
  /** Lowercased family word: `opus`, `fable`, `sonnet`, `haiku`, or any other
   *  word a model name leads with. */
  family: string;
  /** `5.5`, `5`, `4.5`, or null when the word names a family and no version. */
  version: string | null;
}

/** The TUI's own truncation mark. */
const CUT = '…';

/** A whole version: digits and dots, a digit at both ends. `5.` is not one. */
const VERSION = /^\d+(?:\.\d+)*$/;

/** The vendor id: `claude-<family>-<parts>` with an optional provider prefix
 *  (`us.anthropic.`), an optional eight digit date and an optional `[1m]`. */
const VENDOR_ID = /^(?:[a-z0-9-]+\.)*claude-([a-z]+)((?:-\d{1,2})*)(?:-\d{8})?(?:\[1m\])?$/;

/** A bare family word, with the CLI's `[1m]` window suffix allowed. */
const ALIAS = /^([a-z]+)(?:\[1m\])?$/;

/**
 * A Claude model word read into its family and whole version, or null when
 * the word is blank, cut, or not a model name this reader knows the shape of.
 */
export function readClaudeModel(word: string | null | undefined): ClaudeModelName | null {
  const text = (word ?? '').trim().toLowerCase();
  if (text === '') return null;
  const tokens = text.split(/\s+/);
  const head = tokens[0];
  if (tokens.length === 1) {
    const id = VENDOR_ID.exec(head);
    if (id) {
      const parts = id[2].split('-').filter((p) => p !== '');
      return { family: id[1], version: parts.length > 0 ? parts.join('.') : null };
    }
    const alias = ALIAS.exec(head);
    return alias ? { family: alias[1], version: null } : null;
  }
  /* THE DISPLAY NAME: a family word, then its version token. A second token
   * that opens a clause (`Opus (1M context)`, the picker's row label) is not a
   * version, so the name is the family alone. Anything else in that place has
   * to be a whole version, or the word was cut and names nothing. */
  if (!/^[a-z]+$/.test(head)) return null;
  const second = tokens[1];
  if (second.startsWith('(')) return { family: head, version: null };
  if (second.includes(CUT) || !VERSION.test(second)) return null;
  return { family: head, version: second };
}

/**
 * Does the reading name the model the row names?
 *
 * The ROW decides how exact the match must be, because the row is what a pick
 * sends. A row whose wire is a bare family alias (`fable`) is whichever model
 * that family currently resolves to, so any whole reading of the family
 * answers it: a lane on `Fable 5.1` wears the Fable tick. A row whose wire is
 * an explicit id (`claude-opus-5-5`) is that version and no other, so `Opus 5`
 * does not answer the Opus 5.5 row and `Opus 4.1` does not either. A reading
 * with no version cannot prove an explicit one, and a word that does not read
 * whole on either side answers nothing.
 */
export function sameClaudeModel(
  reading: string | null | undefined,
  row: string | null | undefined,
): boolean {
  const here = readClaudeModel(reading);
  const want = readClaudeModel(row);
  if (!here || !want || here.family !== want.family) return false;
  return want.version === null || here.version === want.version;
}

/* ---- ONE NAME RULE FOR A MODEL ID, WITH NO TABLE (the owner, 11 Nov 2026: "The second I send you that a new
 * model is out, the whole of SIMUX should immediately shift and show me ... the new model options") ----
 *
 * A model this build has never heard of is still named, and named right, the day a server lists it:
 *
 *   1. a display name the server's own model list gives wins, when it is printable and at most 40 characters;
 *   2. else a Claude id, `claude-<family>-<n>[-<m>]` with its date and `[1m]` suffix dropped, reads "Family n.m"
 *      (claude-opus-6 reads "Opus 6", claude-sonnet-5-5-20261101 reads "Sonnet 5.5");
 *   3. else a Codex id, `gpt-<version>-<word>` with a whole or a point version, reads "GPT 7 Nova", "GPT 6.1 Sol";
 *   4. else the raw id, as it is. Never a guess at a friendlier name.
 *
 * ALL MACS: pure; reads nothing but its two arguments. */

/** The longest display name a server's list may give, and the characters it may hold: printable, no control. */
export const MODEL_DISPLAY_MAX = 40;

const CLAUDE_ID_NAME = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$/;
const GPT_ID_NAME = /^gpt-(\d+(?:\.\d+)?)-([a-z]+)$/;

/** True for a display name a list may give: trimmed, non-empty, at most {@link MODEL_DISPLAY_MAX} characters, and
 *  no control character anywhere. */
export function displayNameUsable(name: string | null | undefined): name is string {
  if (typeof name !== 'string') return false;
  const t = name.trim();
  // eslint-disable-next-line no-control-regex
  return t !== '' && [...t].length <= MODEL_DISPLAY_MAX && !/[\u0000-\u001f\u007f-\u009f]/u.test(t);
}

const title = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

/** A model id named by the one rule above. `listed` is the display name a server's model list gave for it, if any. */
export function modelDisplayName(id: string | null | undefined, listed?: string | null): string {
  if (displayNameUsable(listed)) return listed.trim();
  const t = (id ?? '').trim();
  const claude = CLAUDE_ID_NAME.exec(t);
  if (claude !== null) return `${title(claude[1])} ${claude[3] === undefined ? claude[2] : `${claude[2]}.${claude[3]}`}`;
  const gpt = GPT_ID_NAME.exec(t);
  if (gpt !== null) return `GPT ${gpt[1]} ${title(gpt[2])}`;
  return t;
}

/** Does this model word carry the pane's cut? `…` anywhere, or a word that
 *  ends on a dot, which no model name does (`Opus 5.` is `Opus 5.5` cut one
 *  cell short, not a model). */
export function modelWordCut(word: string | null | undefined): boolean {
  const text = (word ?? '').trim();
  return text.includes(CUT) || text.endsWith('.');
}
