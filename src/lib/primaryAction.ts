

import type { Delivery } from './answers';
import { deliveryPath } from './artifactDelivery';
import { docKind, extensionOf, isPdfPath, isWebUrl } from './openTarget';

/** What the press does. `view` is the inbox's own pane, `outside` the Mac's
 *  own app for the type, `browser` a web address. */
export type PrimaryRoute = 'view' | 'outside' | 'browser';



interface NounEntry {
  key: string;
  word: string;
  forms: readonly string[];
  words?: string;
  many?: readonly string[];
}

const n = (key: string, word: string, forms: readonly string[] = [key], more: Partial<NounEntry> = {}): NounEntry => ({
  key, word, forms, ...more,
});

export const DOCUMENT_NOUNS: readonly NounEntry[] = [
  n('checklist', 'Checklist', ['checklist', 'check list']),
  n('brief', 'Brief'),
  n('briefing', 'Briefing'),
  n('agenda', 'Agenda'),
  n('report', 'Report'),
  n('plan', 'Plan'),
  n('strategy', 'Strategy'),
  n('summary', 'Summary'),
  n('digest', 'Digest'),
  n('recap', 'Recap'),
  n('deck', 'Deck'),
  n('slides', 'Slides', ['slides', 'slide deck'], { many: [] }),
  n('presentation', 'Presentation'),
  n('pitch', 'Pitch'),
  n('script', 'Script'),
  n('transcript', 'Transcript'),
  n('draft', 'Draft'),
  n('notes', 'Note', ['note'], { words: 'Notes' }),
  n('release-notes', 'Release Notes', ['release notes', 'release note'], { many: [] }),
  n('minutes', 'Minutes', ['minutes'], { many: [] }),
  n('spec', 'Spec', ['spec', 'specification']),
  n('requirements', 'Requirements', ['requirements'], { many: [] }),
  n('guide', 'Guide'),
  n('walkthrough', 'Walkthrough', ['walkthrough', 'walk through']),
  n('tutorial', 'Tutorial'),
  n('instructions', 'Instructions', ['instructions'], { many: [] }),
  n('handbook', 'Handbook'),
  n('manual', 'Manual'),
  n('playbook', 'Playbook'),
  n('runbook', 'Runbook'),
  n('sop', 'SOP'),
  n('policy', 'Policy'),
  n('faq', 'FAQ', ['faq'], { words: 'FAQs' }),
  n('readme', 'README'),
  n('changelog', 'Changelog', ['changelog', 'change log']),
  n('receipt', 'Receipt'),
  n('invoice', 'Invoice', ['invoice', 'pro forma', 'proforma']),
  n('quote', 'Quote'),
  n('estimate', 'Estimate'),
  n('budget', 'Budget'),
  n('forecast', 'Forecast'),
  n('statement', 'Statement'),
  n('sow', 'Statement of Work', ['statement of work', 'sow'], { words: 'Statements of Work', many: ['statements of work'] }),
  n('contract', 'Contract'),
  n('agreement', 'Agreement'),
  n('nda', 'NDA'),
  n('proposal', 'Proposal'),
  n('one-pager', 'One Pager', ['one pager', 'onepager']),
  n('brochure', 'Brochure'),
  n('flyer', 'Flyer'),
  n('poster', 'Poster'),
  n('schedule', 'Schedule'),
  n('calendar', 'Calendar'),
  n('itinerary', 'Itinerary'),
  n('timeline', 'Timeline'),
  n('roadmap', 'Roadmap'),
  n('outline', 'Outline'),
  n('storyboard', 'Storyboard'),
  n('mockup', 'Mockup', ['mockup', 'mock up']),
  n('wireframe', 'Wireframe'),
  n('prototype', 'Prototype'),
  n('template', 'Template'),
  n('form', 'Form'),
  n('survey', 'Survey'),
  n('questionnaire', 'Questionnaire'),
  n('catalogue', 'Catalogue', ['catalogue', 'catalog']),
  n('menu', 'Menu'),
  n('glossary', 'Glossary'),
  n('review', 'Review'),
  n('audit', 'Audit'),
  n('analysis', 'Analysis', ['analysis'], { words: 'Analyses', many: ['analyses'] }),
  n('findings', 'Findings', ['findings'], { many: [] }),
  n('scorecard', 'Scorecard'),
  n('memo', 'Memo'),
  n('letter', 'Letter'),
  n('email', 'Email', ['email', 'e mail']),
  n('newsletter', 'Newsletter'),
  n('press-release', 'Press Release', ['press release']),
  n('article', 'Article'),
  n('blog-post', 'Blog Post', ['blog post']),
  n('post', 'Post'),
  n('captions', 'Caption', ['caption'], { words: 'Captions' }),
  n('bio', 'Bio'),
  n('cv', 'CV', ['cv'], { words: 'CVs' }),
  n('case-study', 'Case Study', ['case study'], { words: 'Case Studies', many: ['case studies'] }),
  n('log', 'Log'),
  n('shortlist', 'Shortlist', ['shortlist', 'short list']),
  n('backlog', 'Backlog'),
  n('list', 'List'),
];

/** A noun's key, as {@link DOCUMENT_NOUNS} spells it. The list is data, so
 *  the type is the plain string it is read as, on the card's own attribute. */
export type DocumentKind = string;

export type PrimaryKind =
  | 'video'
  | 'screenshots'
  | 'image'
  | 'pdf'
  | 'link'
  | 'file'
  /** A noun from {@link DOCUMENT_NOUNS}, by its key: 'checklist', 'brief' ... */
  | DocumentKind;

export interface PrimaryAction {
  kind: PrimaryKind;
   
  word: string;
  route: PrimaryRoute;
}

/** The ordinary English plural of one word, for a form that names none. */
function plural(form: string): string {
  if (/[^aeiou]y$/.test(form)) return `${form.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/.test(form)) return `${form}es`;
  return `${form}s`;
}

function escapeForm(form: string): string {
  return form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, ' +');
}

interface Compiled { entry: NounEntry; one: RegExp; many: RegExp | null }

const COMPILED: readonly Compiled[] = DOCUMENT_NOUNS.map((entry) => {
  const many = entry.many ?? entry.forms.map(plural);
  const alt = (forms: readonly string[]): string => forms.map(escapeForm).join('|');
  return {
    entry,
    one: new RegExp(`\\b(?:${alt(entry.forms)})\\b`, 'g'),
    many: many.length > 0 ? new RegExp(`\\b(?:${alt(many)})\\b`, 'g') : null,
  };
});

/** Where a clause ends: punctuation, or a word that starts a phrase of its own
 *  ("Proposal FOR Umbrella", "Notes ON the brief", "Brief AND agenda"). */
const CLAUSE_BREAK = /[,;:()[\]!?]|\b(?:for|of|on|about|to|with|from|before|after|in|into|and|or|by|re|vs|versus|per|at|as)\b/g;

interface Hit { start: number; end: number; entry: NounEntry; plural: boolean }

/** Lower case, the file name's separators as spaces, one space apart. */
export function nounText(raw: string): string {
  return raw.toLowerCase().replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * THE NOUN A PIECE OF TEXT NAMES, or null.
 *
 * WHICH NOUN WINS WHEN THERE ARE SEVERAL is the English rule for a head noun,
 * made countable:
 *
 *   - A phrase beats a noun inside it: "release notes" is Release Notes, not
 *     Notes, and "statement of work" is one thing.
 *   - In the FIRST CLAUSE (everything before the first comma or linking word:
 *     for, of, on, and, to, with ...) the LAST noun wins, because in a compound
 *     the last noun is the thing and the others describe it: "launch plan
 *     review" is a Review, "pitch deck" a Deck, "audit report" a Report.
 *   - With no noun in the first clause, the FIRST noun after it wins: "Ready
 *     for your brief" is a Brief, and "Brief and agenda for Monday" a Brief.
 */
export function documentNoun(text: string): { entry: NounEntry; plural: boolean } | null {
  const hits: Hit[] = [];
  for (const { entry, one, many } of COMPILED) {
    for (const [re, isPlural] of [[one, false], [many, true]] as const) {
      if (!re) continue;
      re.lastIndex = 0;
      for (let m = re.exec(text); m !== null; m = re.exec(text)) {
        hits.push({ start: m.index, end: m.index + m[0].length, entry, plural: isPlural });
      }
    }
  }
  if (hits.length === 0) return null;
  /* A hit inside a longer hit is part of that phrase, not a noun of its own. */
  const kept = hits
    .filter((h) => !hits.some((o) => o !== h && o.start <= h.start && o.end >= h.end
      && o.end - o.start > h.end - h.start))
    .sort((a, b) => a.start - b.start);
  CLAUSE_BREAK.lastIndex = 0;
  let clauseEnd = text.length;
  for (let m = CLAUSE_BREAK.exec(text); m !== null; m = CLAUSE_BREAK.exec(text)) {
    const at = m.index;
    if (!kept.some((h) => at >= h.start && at < h.end)) { clauseEnd = at; break; }
  }
  const inFirst = kept.filter((h) => h.end <= clauseEnd);
  const pick = inFirst.length > 0 ? inFirst[inFirst.length - 1] : kept[0];
  return { entry: pick.entry, plural: pick.plural };
}

/** Everything one row of the table may read about a delivery. */
interface Facts {
  /** The label and the file name, lower case, one space apart. */
  words: string;
  ext: string;
  label: string;
  href: string | null;
  name: string;
  /** The noun the row names, read once by {@link rowNoun}. */
  noun: { entry: NounEntry; plural: boolean } | null;
}

const VIDEO = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi'];
const PICTURE = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif'];
const HTML_PAGE = ['html', 'htm'];

/** THE BUTTON'S LONGEST WORD, in characters. It sits on one line beside the
 *  row's status at the filter chip's height. A lane's own words longer than
 *  this are passed over, never cut: tests/viewSummary.test.tsx measures the
 *  longest in a real browser against the button's box. */
export const BUTTON_MAX = 28;

/** THE THIRD SOURCE: the button for a row that declares no words and names
 *  no known thing, and for any page of full details. Written as the estate's
 *  canon writes it (ANSWERS-CONVENTION.md, "EVERY DELIVERY OPENS ITS FULL
 *  DETAILS AS HTML"). */
export const DETAILS = 'View details';

/** A stamp the estate writes into a file name: 20260924T0935Z, 2026-09-24,
 *  2026-09-24T09:35Z, a version (v2), a bare number, or an id that mixes
 *  letters and digits (a1b2, f3c9e2). Matched against one word of a name read
 *  as words; none of them names what the file is. */
const STAMP_WORD = /^(?:\d{8}t\d{4,6}z?|\d{4}-\d{2}-\d{2}(?:t\d{2}:?\d{2}z?)?|v\d+|\d{3,}|(?=[a-z]*\d)(?=\d*[a-z])[a-z\d]{4,})$/i;

/** The file name read as words, for the noun match only: no extension, no
 *  stamp anywhere in it, separators as spaces. "20260924T0519Z-umbrella-brief.txt"
 *  reads "umbrella brief", and "site-check-20260924T0935Z.md" reads "site check".
 *  Its words are never put on the button themselves. */
function nameTitle(name: string): string {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return stem
    .replace(/^(?:\d{8}t\d{4,6}z?|\d{4}-\d{2}-\d{2}(?:t\d{2}:?\d{2}z?)?)(?=[-_. ]|$)/i, '')
    .split(/[-_. ]+/)
    .filter((w) => w !== '' && !STAMP_WORD.test(w))
    .join(' ')
    .trim();
}




/** Words that make a phrase a SENTENCE about the work rather than the name of
 *  a thing: a verb standing inside it, or a subject that opens one. */
const SENTENCE = new Set([
  'is', 'are', 'was', 'were', 'has', 'have', 'had', 'will', 'can', 'now', 'got', 'went', 'ran',
  'rose', 'fell', 'won', 'lost', 'sent', 'built', 'made', 'found', 'done', 'ready', 'live', 'gone',
  'i', 'we', 'you', 'it', 'they', 'he', 'she',
]);

/** A past tense or past participle: "indexed", "shipped", "updated". Not a
 *  word that merely ends in -eed ("feed", "speed"), and never a lexicon noun. */
function pastTense(word: string): boolean {
  const w = word.toLowerCase();
  return w.length > 3 && /ed$/.test(w) && !/eed$/.test(w) && !COMPILED.some(({ one }) => {
    one.lastIndex = 0;
    return one.test(w);
  });
}

/** The label's first clause: everything before its first comma or linking
 *  word ("Pricing sheet" of "Pricing sheet for the quarter"). */
function firstClause(label: string): string {
  const text = label.trim();
  const at = text.search(/[,;:()[\]!?]|\s(?:for|of|on|about|to|with|from|before|after|in|into|and|or|by|re|vs|versus|per|at|as)\s/i);
  return (at >= 0 ? text.slice(0, at) : text).trim();
}

/**
 * DOES THIS LABEL READ AS A SENTENCE. Its first clause carries a verb after
 * its first word, or opens on a subject: "Google indexed the Studio page and
 * the case study", "We shipped the brief". The nouns of such a label are what
 * the work was ABOUT, so they never name the button. A label that names its
 * thing ("The Umbrella brief", "Ready for your brief") reads false.
 */
function readsAsSentence(label: string): boolean {
  const words = nounText(firstClause(label)).split(' ').filter(Boolean);
  if (words.length < 2) return false;
  if (SENTENCE.has(words[0]) && !['now', 'ready', 'done', 'live'].includes(words[0])) return true;
  return words.slice(1).some((w) => SENTENCE.has(w) || pastTense(w));
}

function siteName(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./, '');
  } catch {
    return href;
  }
}

/** The noun a row names: its label first, because those are the lane's words,
 *  and its file name only when the label names none. */
function rowNoun(label: string, name: string): { entry: NounEntry; plural: boolean } | null {
  const fromLabel = label.trim() !== '' ? documentNoun(nounText(label)) : null;
  /* A label that reads as a sentence keeps only a noun of its FIRST clause:
     "The report landed" is still a report, but in "Google indexed the Studio
     page and the case study" the case study is what was indexed, not what
     was handed over. */
  const trusted = fromLabel && readsAsSentence(label)
    && documentNoun(nounText(firstClause(label))) === null ? null : fromLabel;
  return trusted ?? documentNoun(nounText(nameTitle(name)));
}

/** THE TABLE, first match wins. Exported so the test reads the same rows. */
export const PRIMARY_TABLE: readonly {
  kind: PrimaryKind | ((f: Facts) => PrimaryKind);
  when: (f: Facts) => boolean;
  word: (f: Facts) => string;
}[] = [
  { kind: 'video', when: (f) => VIDEO.includes(f.ext), word: () => 'Play Video' },
  {
    kind: 'screenshots',
    when: (f) => PICTURE.includes(f.ext) && /screenshot|screen shot/.test(f.words),
    word: (f) => (/screenshots|screen shots/.test(f.words) ? 'View Screenshots' : 'View Screenshot'),
  },
  { kind: 'image', when: (f) => PICTURE.includes(f.ext), word: () => 'View Image' },
  /* A PAGE OF FULL DETAILS: whatever its label names, the page is the note's
     details, so the button says so. A lane's own `action:` still wins. */
  { kind: 'details', when: (f) => f.href === null && HTML_PAGE.includes(f.ext), word: () => DETAILS },
  {
    kind: (f) => f.noun?.entry.key ?? 'file',
    when: (f) => f.noun !== null,
    word: (f) => {
      const noun = f.noun;
      const said = noun?.plural ? (noun.entry.words ?? plural(noun.entry.word)) : noun?.entry.word;
      return `${f.href ? 'Open' : 'View'} ${said ?? ''}`;
    },
  },
  { kind: 'pdf', when: (f) => f.ext === 'pdf', word: () => 'View PDF' },
  /* A web address names no type of its own, so with no noun it says DETAILS
     like any other row; the press still opens his browser. */
  { kind: 'link', when: (f) => f.href !== null, word: () => DETAILS },
  { kind: 'file', when: () => true, word: () => DETAILS },
];

/** THE MOST WORDS a lane's own `action:` may carry to be drawn as written. */
export const ACTION_MAX_WORDS = 4;

/**
 * THE FIRST SOURCE: the lane's own words for the press, drawn exactly as
 * written when they are one to {@link ACTION_MAX_WORDS} words that fit the
 * button. Anything longer is never cut, because a cut is how a fragment
 * reaches the button; the row falls through to its noun or to DETAILS.
 */
export function declaredAction(item: Delivery): string | null {
  const raw = item.action;
  if (typeof raw !== 'string') return null;
  const clean = raw.replace(/\s+/g, ' ').trim().replace(/[,.;:!]+$/, '');
  if (!/[\p{L}\p{N}]/u.test(clean)) return null;
  const words = clean.split(' ').length;
  return words <= ACTION_MAX_WORDS && clean.length <= BUTTON_MAX ? clean : null;
}

/**
 * THE ONE PRESS FOR A DELIVERY, or null for a row with nothing to open (a
 * deploy that is only a hash, a status line with no path).
 */
export function primaryAction(item: Delivery): PrimaryAction | null {
  const path = deliveryPath(item);
  const href = item.href && isWebUrl(item.href) ? item.href : null;
  if (path === null && href === null) return null;
  const name = path ? (path.replace(/\/+$/, '').split('/').pop() ?? path) : '';
  const label = item.label ?? '';
  const facts: Facts = {
    words: `${label} ${name.replace(/[-_.]+/g, ' ')}`.toLowerCase(),
    ext: path ? extensionOf(path) : '',
    label,
    href: path ? null : href,
    name: name || (href ? siteName(href) : ''),
    noun: rowNoun(label, name),
  };
  const row = PRIMARY_TABLE.find((candidate) => candidate.when(facts));
  if (!row) return null;
  const route: PrimaryRoute = path === null
    ? 'browser'
    : docKind(path) !== null || isPdfPath(path) ? 'view' : 'outside';
  const kind = typeof row.kind === 'function' ? row.kind(facts) : row.kind;
  return { kind, word: declaredAction(item) ?? row.word(facts), route };
}

/**
 * WHICH DELIVERY IS THE NOTE'S MAIN ONE: the first that opens a FILE. A web
 * address is left out on purpose, because a url row already stands at rest on
 * the card face as its own one press chip, and drawing it twice would say the
 * same thing twice. Returns the index into the list it was given, so the
 * button and the row it came from share one key and one status line.
 */
export function primaryDeliveryIndex(delivers: readonly Delivery[]): number {
  return delivers.findIndex((item) => item.kind !== 'deploy' && deliveryPath(item) !== null
    && !(item.href && isWebUrl(item.href)));
}
