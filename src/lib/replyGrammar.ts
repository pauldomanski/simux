/* THE REPLY GRAMMAR: how a choice in an inbox card becomes the exact words a
 * lane receives and the exact bytes filed beside the note.
 *
 * ONE PURE MODULE, SHARED. DMUX imports it through lib/reply, and the phone API
 * inside the Oracle server imports this same file (apple-app BRIEF section 7,
 * point A: "dmux extracts the reply GRAMMAR as ONE pure TypeScript module ...
 * DMUX and this server import the same file"). So nothing here may reach for
 * React, Tauri, the file system, the network, a clock or a window, and nothing
 * it imports may either: its whole import closure is lib/ask, lib/answerHeader,
 * lib/askWords and lib/pastedPill, and tests/replyGrammar.test.ts walks that
 * closure and fails on anything else. A clock is always handed in (`at`).
 *
 * IT WAS LIFTED, NOT WRITTEN. Every function below is the code that stood in
 * lib/reply and in components/inbox/AskCard at base 7321ec56, moved verbatim,
 * and src/lib/replyGrammar.fixtures.json is the output of that code before the
 * move, asserted byte for byte after it. The press answers root beside
 * answerPath came the same way, from lib/answers on the trunk (b5affc57). The
 * send, the outbox, the retry, the transport belts and every sentence on a
 * card stay where they were.
 *
 * THE THREE LAYERS A REPLY PASSES THROUGH:
 *
 *   1. THE BODY. An ask card composes its picks, words and tile marks with
 *      {@link composeAskReply} (the grammar of lib/ask, re-exported here so a
 *      caller needs one import); a decision pick or the plain reply box joins
 *      the option, his note and his attachments with {@link replyBoxText}.
 *   2. THE TRANSPORT. What the lane's composer receives: one frame line naming
 *      the note ({@link replyFrame}), then the body, by {@link framedReply}.
 *   3. THE FILE. What lands in `<lane>/replies/` beside the note: its name
 *      ({@link replyFileName}) and its bytes ({@link replyNote}), with no frame.
 *
 * WHAT A GALLERY VERDICT IS. Pass and Fail, and no third word
 * ({@link GALLERY_VERDICTS}); a redo is something he writes in a note.
 *
 * WHAT A PAIR'S VERDICT IS (2026-10-13). A, B or Neither ({@link PAIR_VERDICTS}),
 * on one line led by the question's id, his note under it indented two spaces.
 */

import { ASK_SENTENCES } from './askWords';
import { messageWithPastedImages } from './pastedPill';

export {
  answerAsk, isAsk, composeAskReply, galleryLines, galleryMarked, answeredCount, answerValue,
  pickedLabels, wordsFor, otherOn, initialPicks, togglePick, clearQuestion, recommendedLabel,
  markFor, setMark, clearMarks, readSentReply, galleryVerdictWord,
  NO_MARK, OTHER, OTHER_LABEL, DECIDE_LINE, GALLERY_VERDICTS, ASK_LIMITS,
  PAIR_VERDICTS, PAIR_REFUSALS, pairRefusals,
} from './ask';
export type {
  AskForm, AskQuestion, AskOption, AskItem, AskKind, AskPicks, AskWords, AskMark, AskMarks,
  GalleryVerdict, SentReply, AskPair, AskPairFault, PairVerdict,
} from './ask';

/** THE ESTATE'S ANSWERS TREE, spelled once, here, and re-exported by
 *  lib/answers, whose reader seam comment says why DMUX's word (INBOX) and the
 *  estate's (answers) differ on purpose. It lives in the grammar because the
 *  frame line names a note by this path, so the phone API must spell it the
 *  same way to the byte. */
export const ANSWERS_ROOT = '~/.dmux/answers';

/** Where that answer lives on the estate host. A `~/` path, which the core's
 *  `remote_path` expands OUTSIDE the quotes against the far side's own HOME.
 *  That is why this is a tilde path rather than an absolute one: the home it
 *  names belongs to the workspace server, and this Mac cannot know it. */
export function answerPath(lane: string, file: string): string {
  return `${answersRoot()}/${lane}/${file}`;
}



let pressRoot: string | null = null;
/** Has any listing told this app which tree it reads yet? See {@link pressAnswersRootRead}. */
let pressRootRead = false;
/** Did the last listing name a press root at all? See {@link pressAnswersRootNamed}. */
let pressRootNamed = false;

export function answersRoot(): string {
  return pressRoot ?? ANSWERS_ROOT;
}



export function holdsPressAnswersRoot(): boolean {
  return pressRoot !== null;
}

const rootReadListeners = new Set<() => void>();
/** Call `cb` once each time this app's first listing says which tree it reads (the first take after start). Returns the
 *  unsubscribe. A later take, which changes nothing about what is known, calls nobody. */
export function onPressAnswersRootRead(cb: () => void): () => void {
  rootReadListeners.add(cb);
  return () => { rootReadListeners.delete(cb); };
}

export function takePressAnswersRoot(root: unknown): void {
  const first = !pressRootRead;
  pressRoot = typeof root === 'string' && /^~\/scratch\/[A-Za-z0-9._/-]+\/answers$/.test(root) && !root.includes('..')
    ? root
    : null;
  pressRootRead = true;
  pressRootNamed = typeof root === 'string' && root.trim() !== '';
  if (first) for (const cb of [...rootReadListeners]) { try { cb(); } catch { /* a listener never breaks the take */ } }
}

/** DID THE CORE NAME A PRESS ROOT AT ALL (13 Oct 2026), whether or not the test above took it? The core takes a root
 *  by its own test (dmux_pty `press_answers_root_from`) and the two are not the same test: `scratch/answers` and a
 *  name with two dots inside it pass the core's and fail this one. A core that named any root is filing under it, so
 *  lib/reply `replyTyping` reads this and types nothing, the closed direction, however this file judged the path. */
export function pressAnswersRootNamed(): boolean {
  return pressRootNamed;
}

/** HAS A LISTING SAID WHICH TREE THIS APP READS (13 Oct 2026)? The root above arrives with the first answers listing
 *  the app decodes, some moments after it starts, so until then an agent instance cannot know whether it is the hub's
 *  own DMUX or a press copy. lib/reply `replyTyping` holds a reply's typing on an agent instance for exactly that
 *  window. True from the first listing decoded, whether or not it named a root. */
export function pressAnswersRootRead(): boolean {
  return pressRootRead;
}

/** Back to the state of an app that has decoded no listing. Tests only. */
export function forgetPressAnswersRootForTest(): void {
  pressRoot = null;
  pressRootRead = false;
  pressRootNamed = false;
}



export const NO_SUMMARY_LINE = 'NO SUMMARY LINE ON THIS NOTE';

/** What the far side answered when a reply was written. The core's own three
 *  shapes, relayed and never reinterpreted, exactly as `LaneArchiveMark` is. */
export type ReplyFiling =
  | { kind: 'transportMissing' }
  | { kind: 'refused'; detail: string }
  | { kind: 'done'; remotePath: string };

/** A UTC stamp in the estate's own filename spelling, `20260826T0432Z`.
 *
 *  Minted from a clock that is handed in, never read out of the air here, so a
 *  test pins a name rather than matching a pattern. */
export function replyStamp(at: number): string {
  const d = new Date(at);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}`
    + `T${two(d.getUTCHours())}${two(d.getUTCMinutes())}Z`;
}

/** The reply file's own name, built off the note it answers.
 *
 *  IT LEADS WITH THE NOTE'S NAME so the pair sorts together and a reader can see
 *  what a reply is about without opening it, and it carries its own stamp so a
 *  second reply to the same note is a second file rather than an edit. Nothing
 *  in this tree is ever edited after filing, and a reply is no exception. */
export function replyFileName(note: string, at: number): string {
  const base = note.replace(/\.md$/i, '');
  return `${base}-reply-${replyStamp(at)}.md`;
}

/** The stamp the note's own front matter carries, `2026-08-26T04:32Z`. */
function replyAsked(at: number): string {
  const d = new Date(at);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`
    + `T${two(d.getUTCHours())}:${two(d.getUTCMinutes())}Z`;
}



export function replyNote(o: {
  lane: string; note: string; text: string; at: number; supersedes?: string;
}): string {
  

  const replaces = o.supersedes ? `supersedes: ${o.supersedes}\n` : '';
  return `---\nlane: ${o.lane}\nreplied: ${replyAsked(o.at)}\nreplies: ${o.note}\n${replaces}---\n${o.text}\n`;
}

/**
 * WHAT THE WRITER IS HANDED: the lane, the reply's own file name and its bytes.
 *
 * Lifted from lib/reply's fileReply (2026-09-26) so the app's send and the
 * phone's writer (scripts/answers-reply-write.mjs) build the one request with
 * the one function, and a phone reply and a desktop reply are the same bytes
 * under the same name. The writer itself is dmux_pty's, on both roads.
 */
export function replyFileRequest(o: {
  lane: string; note: string; text: string; at: number; supersedes?: string;
}): { lane: string; name: string; text: string } {
  return {
    lane: o.lane,
    name: replyFileName(o.note, o.at),
    text: replyNote({
      lane: o.lane, note: o.note, text: o.text, at: o.at, ...(o.supersedes ? { supersedes: o.supersedes } : {}),
    }),
  };
}



export function filedBesideSentence(filing: ReplyFiling): string {
  if (filing.kind === 'done') return ASK_SENTENCES.filed;
  if (filing.kind === 'transportMissing') return ASK_SENTENCES.notFiledNoReach;
  

  return ASK_SENTENCES.notFiled;
}

/**
 * HOW MUCH OF THE NOTE'S OWN LINE THE FRAME MAY CARRY.
 *
 * A belt and not a design. Every headline in the tree today is one short line,
 * because the convention asks for one; this exists so "the frame is short"
 * stays a fact when a lane one day writes a paragraph into that slot. The path
 * on the same line carries the rest, which is the whole reason the path is
 * there.
 */
const FRAME_LINE_MAX = 120;



export function clampLine(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim();
  if (one.length <= FRAME_LINE_MAX) return one;
  const cut = one.slice(0, FRAME_LINE_MAX);
  const space = cut.lastIndexOf(' ');
  return `${(space > 40 ? cut.slice(0, space) : cut).trimEnd()}...`;
}



export function replyFrame(o: { headline: string; lane: string; note: string }): string {
  const named = clampLine(o.headline);
  const at = answerPath(o.lane, o.note);
  return named === '' || named === NO_SUMMARY_LINE
    ? `Answering your note at ${at}:`
    : `Answering your note "${named}" at ${at}:`;
}



export function framedReply(frame: string, text: string): string {
  return `${frame}\n${text}`;
}

/**
 * THE BODY OF A DECISION PICK OR A PLAIN REPLY: the option he pressed, his
 * note, and the paths of the files he attached, in that order.
 *
 * Lifted verbatim from the send of components/inbox/AskCard, which is the one
 * door every inbox card sends through. `picked` is the option label on a
 * decision card, or the composed answers of an ask card
 * ({@link composeAskReply}), or empty. His note is trimmed at this edge,
 * because it comes from a one line field; the picked text is not, because it
 * was composed. A blank line parts the option from his note, and each
 * attachment path rides on its own line after both, the form the CLI already
 * takes (lib/pastedPill, {@link messageWithPastedImages}). An empty answer
 * means nothing to send, and the card refuses the press itself.
 */
export function replyBoxText(picked: string, draft: string, uploaded: readonly string[]): string {
  const words = draft.trim();
  const replyText = picked === '' ? words : words === '' ? picked : `${picked}\n\n${words}`;
  const paths = messageWithPastedImages('', uploaded);
  return paths === '' ? replyText : replyText === '' ? paths : `${replyText}\n${paths}`;
}






export const NUDGE_OPENER = 'Where is this request of mine, and what is blocking it?';


const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];



function sastStamp(at: number): string {
  if (!Number.isFinite(at)) return 'at an unknown time';
  /* The Mac's own clock, read with the engine's built ins so this module stays free of imports. */
  const d = new Date(at - new Date(at).getTimezoneOffset() * 60_000);
  /* The zone's own word where a locale has one ("SAST", "BST", "EDT"), else its offset, as lib/macClock zoneLabel does. */
  const names = ['en-GB', 'en-US', 'en-ZA', 'en-AU', 'en-IN', 'en-CA'].map((locale) => new Intl.DateTimeFormat(locale, {
    timeZoneName: 'short' }).formatToParts(at).find((part) => part.type === 'timeZoneName')?.value ?? '');
  const word = names.find((name) => /^[A-Z]{2,5}$/.test(name)) ?? names.find((name) => name !== '') ?? 'local time';
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
    + ` ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} (${word})`;
}

/** Words that ride inside the line: one line, no em or en dash (they become
 *  commas, the estate's own rule), and no double quote, which would end the
 *  quotation the line puts them in (they become single quotes). */
function nudgeWords(text: string): string {
  return text
    .replace(/\s*[\u2013\u2014]+\s*/g, ', ')
    .replace(/["\u201C\u201D\u201E\u201F\u2033]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/^[,\s]+/, '')
    .trim();
}



export function nudgeLine(o: { words: string; id: string; askedAt: number; since: number }): string {
  const words = clampLine(nudgeWords(o.words));
  const id = nudgeWords(o.id);
  return `${NUDGE_OPENER} "${words}" (${id}, asked ${sastStamp(o.askedAt)}, `
    + `no movement since ${sastStamp(o.since)}). Answer in my inbox with what is done, what is left and when it lands.`;
}

/** The outbox note key a nudge files under: `nudge:<id>@<asked_at>`, never a
 *  note file name, so nothing in the outbox reads it as a reply to a note. The
 *  asked stamp is part of the key because an id alone names two asks. */
export const NUDGE_NOTE_PREFIX = 'nudge:';

export function nudgeNoteKey(id: string, askedAt: string): string {
  return `${NUDGE_NOTE_PREFIX}${id}@${askedAt}`;
}

/** The id and asked stamp back out of a note key, or null for any other note.
 *  Split on the LAST `@`, because an id is opaque and a UTC stamp holds none. */
export function parseNudgeNote(note: string): { id: string; askedAt: string } | null {
  if (!note.startsWith(NUDGE_NOTE_PREFIX)) return null;
  const rest = note.slice(NUDGE_NOTE_PREFIX.length);
  const at = rest.lastIndexOf('@');
  if (at <= 0 || at === rest.length - 1) return null;
  return { id: rest.slice(0, at), askedAt: rest.slice(at + 1) };
}

/** The id as a file name part: only the characters the core's `is_reply_name`
 *  takes, no run of dots, no leading or trailing dot or dash, and short enough
 *  that the whole stem stays inside its 120. A hand id (`ask-20260926-12`) and
 *  a writer id pass through unchanged. */
function nudgeNamePart(id: string): string {
  const safe = id.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/\.+/g, '.').replace(/^[.-]+/, '').slice(0, 96);
  return safe.replace(/[.-]+$/, '') || 'ask';
}

/**
 * WHAT THE WRITER IS HANDED FOR A NUDGE: the lane, the file's name and its
 * bytes, for the same `answers_reply_write` door a reply uses.
 *
 * The name is `<ask id>-nudge-<stamp>.md`, so the estate relay can tell a nudge
 * by name. The front matter says `asks:` and never `replies:`, so nothing
 * reads it as a reply to a note, and `transport:` says whether DMUX typed it
 * (`pane`) or the estate must deliver it (`relay`). The body is the line.
 */
export function nudgeFileRequest(o: {
  lane: string; id: string; askedAt: string; transport: 'pane' | 'relay'; line: string; at: number;
}): { lane: string; name: string; text: string } {
  /* A front matter value is one line whatever an id written by hand holds. */
  const flat = (v: string): string => v.replace(/\s+/g, ' ').trim();
  return {
    lane: o.lane,
    name: `${nudgeNamePart(o.id)}-nudge-${replyStamp(o.at)}.md`,
    text: `---\nlane: ${o.lane}\nnudged: ${replyAsked(o.at)}\nasks: ${flat(o.id)}\nasked_at: ${flat(o.askedAt)}\n`
      + `transport: ${o.transport}\n---\n${o.line}\n`,
  };
}
