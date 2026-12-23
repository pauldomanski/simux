/* THE PURE READERS OF A NOTE'S FRONT MATTER, below lib/answers and lib/ask.
 *
 * Moved whole out of lib/answers.ts (7 Nov 2026) so a module that lib/ask imports can read a note's kind, category,
 * options and deliveries without pulling lib/answers, and with it the Tauri bridge, into lib/ask's graph (tests/
 * replyGrammar.test.ts holds that graph to yaml and pure files). lib/answers re-exports every public name here, so no
 * importer changes. PURE: text in, values out; the only import is lib/answerHeader.
 */
import { answerHeader, unquoteScalar } from './answerHeader';



export type DeliveryKind = 'file' | 'url' | 'deploy' | 'media';



export function deliveryKind(word: string | null): DeliveryKind | null {
  return word === 'file' || word === 'url' || word === 'deploy' || word === 'media'
    ? word
    : null;
}



export interface Delivery {
  kind: DeliveryKind | null;
  /** The estate's word, verbatim, whatever it was. */
  kindWord: string | null;
  label: string | null;
  

  path: string | null;
  /** `mac` or `server`, and RELAYED rather than mapped, so an unrecognised
   *  machine name is shown instead of being silently resolved to the wrong one. */
  host: string | null;
  /** `url` only. */
  href: string | null;
  /** `deploy` only: the fact itself, such as a shipped hash. */
  detail: string | null;
  

  action: string | null;
  /** OPTIONAL, any kind: THE THING THIS DELIVERY IS A VERSION OF, in plain words ("Meeting agenda", "Site prototype"),
   *  written by the filing lane (files ask 14d2e8; the files design of 15 Nov 2026, section 2, step 1: "a new optional
   *  `thing:` word on the delivers row"). The project's folder keeps one current version per thing and folds the older
   *  ones under it (lib/projectFiling). Absent on every note filed before the word existed, and then absent here. */
  thing?: string | null;
  /** OPTIONAL, any kind: the folder of the project's canonical tree the thing lives in, by name ("Meetings"), written
   *  with `thing:`. Absent: the folder files it in To file for the Lead's tidy. */
  folder?: string | null;
}

/** One `key: value` off a header line, quotes off and escapes resolved
 *  through `unquoteScalar` in lib/answerHeader, which sits below this module
 *  and lib/ask so the two readers cannot come apart on a quoting rule. */
export function headerValue(line: string, key: string): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith(`${key}:`)) return null;
  const raw = trimmed.slice(key.length + 1).trim();
  if (raw === '') return null;
  const unquoted = unquoteScalar(raw);
  return unquoted === '' ? null : unquoted;
}

/** Reads the one known key a delivery line carries into the delivery. A key not in the list is passed over, never an
 *  error: a field a later convention adds reads as nothing here until this build learns it. */
export function readKey(current: Delivery, item: string): void {
  for (const key of ['kind', 'label', 'path', 'host', 'href', 'detail', 'action', 'thing', 'folder'] as const) {
    const value = headerValue(item, key);
    if (value === null) continue;
    if (key === 'kind') {
      current.kindWord = value;
      current.kind = deliveryKind(value);
    } else {
      current[key] = value;
    }
    return;
  }
}

/** The deliveries a note carries, in the order the lane wrote them.
 *
 *  A HAND PARSER AND NOT A YAML ONE, deliberately. The convention fixes this
 *  shape exactly: a `delivers:` key, then list items opening with `- kind:` and
 *  their remaining fields indented under them. Taking a YAML dependency to read
 *  seven known keys would buy a parser for constructs the convention does not
 *  allow, and every one of those would be a way for a note to mean something
 *  this pane did not expect. Anything that does not match the shape is ignored
 *  rather than guessed at. */
export function answerDelivers(text: string): Delivery[] {
  const lines = answerHeader(text).split('\n');
  const start = lines.findIndex((line) => line.trim() === 'delivers:');
  if (start < 0) return [];
  const out: Delivery[] = [];
  let current: Delivery | null = null;
  const push = (): void => { if (current) out.push(current); };
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '') continue;
    /* A LINE BACK AT THE LEFT MARGIN ENDS THE LIST. Front matter keys are
       top-level, so an unindented line is the next key and not a malformed
       item; reading on would fold `supersedes` into the last delivery. */
    if (!/^\s/.test(line)) break;
    const item = line.trim();
    if (item.startsWith('- ')) {
      push();
      current = {
        kind: null, kindWord: null, label: null,
        path: null, host: null, href: null, detail: null, action: null,
      };
      /* THE OPENING LINE CARRIES ANY KNOWN KEY, exactly as the lines under it: a note that opens its item with
         `- path:` or `- label:` keeps that field. */
      readKey(current, item.slice(2).trim());
      continue;
    }
    if (!current) continue;
    readKey(current, item);
  }
  push();
  /* AN ITEM THAT NAMED NOTHING AT ALL IS NOT A DELIVERY. Silence is not an
     unknown kind: a bare `-` carries no promise to draw, and keeping it would
     put an empty row in his list. An item that named a kind we do not know IS
     kept, which is the distinction the sidecar reader had to learn too. */
  return out.filter((d) => d.kindWord !== null || d.label !== null
    || d.path !== null || d.href !== null || d.detail !== null);
}

/** The categories a reader accepts. The four legacy internal values remain
 *  distinct because filters and history already use them. */
export const ANSWER_CATEGORIES = [
  'DECISION', 'EVAL', 'QUESTION', 'UPDATE', 'NEWS', 'RECOMMENDATION', 'ALERT',
  'SHIP', 'DIGEST', 'FINDING', 'STATUS',
] as const;

export type AnswerCategory = typeof ANSWER_CATEGORIES[number];

/** One accepted category value, normalized off a header or wire field. */
export function categoryValue(value: string | null): AnswerCategory | null {
  if (!value) return null;
  const word = unquoteScalar(value.trim()).toUpperCase();
  return (ANSWER_CATEGORIES as readonly string[]).includes(word)
    ? word as AnswerCategory
    : null;
}

export function headerWord(text: string, key: string): string | null {
  for (const line of answerHeader(text).split('\n')) {
    const found = headerValue(line, key);
    if (found) return found.trim().toLowerCase();
  }
  return null;
}

 
export const STATED_KINDS = [
  'done', 'report', 'question', 'decision', 'looks', 'judge', 'steps',
  'prototype', 'document', 'media', 'website', 'words', 'progress', 'sound',
] as const;

export type StatedKind = (typeof STATED_KINDS)[number];

/** The note's own `kind:`, read at COLUMN ZERO ONLY, the way the filing check's `_front_value` reads it.
 *
 *  THE TRAP THIS AVOIDS: `headerWord` trims every line, so a `kind:` nested inside an ask block (`kind: single`, `kind:
 *  gallery`, a delivers row's `kind: html`) used to read as the note's own. This reader takes a line that starts at the
 *  left margin and nothing else. A value outside the fourteen, or no line at all, reads as null, and the note draws
 *  exactly as it drew before the field existed. NOTHING HERE REFUSES. */
export function answerKind(text: string): StatedKind | null {
  const word = topLevelValue(text, 'kind')?.toLowerCase() ?? '';
  return (STATED_KINDS as readonly string[]).includes(word) ? (word as StatedKind) : null;
}

/** Derive the one category a note carries, using the estate's fixed priority. */
export function answerCategory(text: string, file = '', lane = ''): AnswerCategory {
  const stated = headerWord(text, 'category');
  if (stated) return categoryValue(stated) ?? 'STATUS';

  

  const kind = topLevelValue(text, 'kind')?.toLowerCase() || null;
  const type = headerWord(text, 'type');
  if ((kind === 'decision' && answerOptions(text).length > 0) || type === 'decision') return 'DECISION';
  if (type === 'qa' || type === 'ask') return 'QUESTION';

  const slug = file.toLowerCase();
  if (
    answerDelivers(text).some((delivery) => delivery.kindWord?.toLowerCase() === 'ship')
    || /(?:^|-)ship-\d+-landed(?:-|\.md$)/.test(slug)
  ) return 'SHIP';

  if (
    /(?:^|-)(?:inbox-gathered|morning-digest)(?:-|\.md$)/.test(slug)
    || kind === 'inbox-gathered'
    || kind === 'morning-digest'
    || type === 'digest'
  ) return 'DIGEST';
  if (kind === 'finding' || type === 'finding') return 'FINDING';
  if (lane.trim().toLowerCase() === 'news' || kind === 'news' || type === 'news') return 'NEWS';
  if (kind === 'recommendation' || type === 'recommendation') return 'RECOMMENDATION';
  return 'STATUS';
}

export function topLevelValue(text: string, key: string): string | null {
  const prefix = `${key}:`;
  for (const line of answerHeader(text).split('\n')) {
    if (!line.startsWith(prefix)) continue;
    return unquoteScalar(line.slice(prefix.length).trim()).trim();
  }
  return null;
}

/** Read the top-level decision options list, one complete option per line. */
export function answerOptions(text: string): string[] {
  const lines = answerHeader(text).split('\n');
  const start = lines.findIndex((line) => line === 'options:');
  if (start < 0) return [];
  const options: string[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() === '') continue;
    if (!/^\s/.test(line)) break;
    const option = /^\s+-\s+(.+?)\s*$/.exec(line);
    if (!option) return [];
    options.push(option[1]);
  }
  return options;
}
