/* THE BACKGROUND STATE RULES (design 2), pure: one source and its context in, one verdict out.
 * And THE PLAIN SENTENCE RULE (design 0.1): what a pill face may say a piece of work is for.
 *
 * Written by S3 over S0's stub; every name and signature S0 exported is kept.
 *
 * THE LAWS (design 2). No state is ever taken from a count alone: a workflow is done only when its
 * terminal record says completed, never because N reached M. A ledger work row's `alive` is never
 * liveness: it stayed true 12 minutes after a TaskStop (bxu0yt0mf, whose output ends in
 * `[killed]`), so a shell or monitor is alive by its `P` record or the estate sidecar's own row,
 * and ended by its output's marker. A relic ledger gives work and sub-agent rows NOTHING: a
 * sub-agent then takes its state from the screen or from no state at all, and the why says the
 * relic sentence.
 *
 * UNITS. Wire stamps (`mtime`, `journalMtime`, `terminalMtime`, the ledger's `startedAt` and
 * `at`) are epoch seconds; `now` and every stamp a verdict returns are epoch milliseconds.
 *
 * THE WORDS. Every `why` and `lastEvent` below is a plain lower case clause (design 0.1, rule 3):
 * no estate words, and a lane's own words are quoted only when they pass the plain sentence rule.
 */

import type {
  BackgroundBlock, BgAgentRecord, BgFlowAgent, BgKind, BgLedger, BgLink, BgOutputRecord, BgPendingTool,
  BgRow, BgRowModel, BgRuleContext, BgRunRecord, BgSource, BgState, BgSubagentSource, BgVerdict,
  BgWaiting, BgWorkerSource, BgWorkflow, BgWorkflowSource, BgWorkSource, LastEntry,
} from './backgroundTypes';
import {
  BASH_DEFAULT_TIMEOUT_MS, BASH_GRACE_S, BASH_MAX_TIMEOUT_MS, BG_AGENTS_MAX, BG_AGENT_FRESH_S, BG_KINDS,
  BG_FOOT, BG_LOG_REMOVED, CODEX_LOG_SILENCE_S, DESK_DEAD_S, MONITOR_LAPSE_MAX_S,
  MONITOR_LAPSE_MIN_S, OTHER_TOOL_S, REARM_WINDOW_S, SIGNAL_EXIT_MIN, SUBAGENT_SILENCE_S,
  UNPROVEN_S, WAIT_COMMAND_RE, WAIT_WORDS, WORKFLOW_RECORD_WAIT_S, bgStateWordOf,
} from './backgroundTypes';
import { modelDisplayName, readClaudeModel } from './modelName';
import type { LaneAgentNode } from './laneIntel';
import { LANE_AGENT_MAX_DEPTH } from './laneIntel';
import type { TaskRead } from './chrome';
import type { AgentSheetRow } from './subagentList';
import { WORK_JOIN_WINDOW_S, WORK_STRINGS, isWorkflowDisplay, stripDeclaration } from './subagentList';

/* The rule constants live in the contract file so no slice has to import the rules to read a
 * number; they are re-exported here so a reader of the rules finds them beside the rules. */
export {
  BASH_DEFAULT_TIMEOUT_MS, BASH_GRACE_S, BASH_MAX_TIMEOUT_MS, BG_AGENT_FRESH_S, CODEX_LOG_SILENCE_S,
  DESK_DEAD_S, DONE_PILL_MS, DONE_SHEET_MS, MONITOR_LAPSE_MAX_S, MONITOR_LAPSE_MIN_S,
  MONITOR_TIMEOUT_S, OTHER_TOOL_S, REARM_WINDOW_S, SIGNAL_EXIT_MIN, STUCK_HOLD_MS,
  SUBAGENT_SILENCE_S, UNPROVEN_S, WAIT_COMMAND_RE, WAIT_WORDS, WORKFLOW_RECORD_WAIT_S,
} from './backgroundTypes';

/** EVERY RULE CONSTANT AND ITS MEASURED SOURCE, in one place a reader of the rules can check. The
 *  numbers live in the contract file (lib/backgroundTypes, S0), each with its own comment; this
 *  table repeats the source beside the rules that use them, and the tests hold that no constant
 *  the rules read is missing from it. */
export const BG_RULE_SOURCES: Readonly<Record<string, string>> = {
  DONE_PILL_MS: 'design 2.1: a done pill stays one minute after its own end stamp, then leaves through the existing departure',
  DONE_SHEET_MS: 'design 2.1: done rows stay 30 minutes in the Ended group, so their receipt is one press away',
  STUCK_HOLD_MS: 'design 2.1: a stuck pill holds 60 minutes, or until a same label successor starts',
  WAIT_WORDS: 'design 2.2: a label or purpose leading with wait, watch, wake or backstop; measured purpose "Wait for the TikTok signature mail"',
  WAIT_COMMAND_RE: 'design 2.2: a wait loop is sleep, until, while kill -0, tail -F or inotifywait',
  SIGNAL_EXIT_MIN: 'design 2.2: an exit of 128 or more is a signal; exit 144 is common, measured',
  REARM_WINDOW_S: 'design 2.3: measured on dmux 28 Sep, bvgfvuflm ended [killed] and blwybovqi with the same label was live',
  MONITOR_TIMEOUT_S: 'design 2.3 and lane rule 7: the estate standard Monitor timeout_ms of 1800000',
  MONITOR_LAPSE_MIN_S: 'design 2.3: a kill 1795 to 1815 s after the start is the standard timeout lapsing',
  MONITOR_LAPSE_MAX_S: 'design 2.3: a kill 1795 to 1815 s after the start is the standard timeout lapsing',
  SUBAGENT_SILENCE_S: 'design 2.4: over 16,256 gaps in 300 agent transcripts, p50 3.1 s, p99 58.6 s, max 301 s (reader)',
  BASH_DEFAULT_TIMEOUT_MS: 'design 2.4: the Bash tool waits 120,000 ms when a call sets no timeout',
  BASH_MAX_TIMEOUT_MS: 'design 2.4: the Bash tool caps a timeout at 600,000 ms',
  BASH_GRACE_S: 'design 2.4: a pending Bash is stuck 60 s past its timeout',
  OTHER_TOOL_S: 'design 2.4: any other pending tool is stuck past 900 s',
  UNPROVEN_S: 'design 2.4: a ledger item with proof unproven is stuck past 600 s',
  BG_AGENT_FRESH_S: 'design 1.2 and 2.4: a record written in the last 90 s is working and the far side sends no fields for it',
  WORKFLOW_RECORD_WAIT_S: 'design 2.5: a started workflow agent with no record file after 60 s makes its run stuck',
  CODEX_LOG_SILENCE_S: 'design 2.6: dmux-codex-worker-writer.py line 442, the writer drops a round whose log is silent 1800 s',
  DESK_DEAD_S: 'design 2.6: dmux-codex-worker-writer.py line 504, DESK_DEAD_S default 300',
  WORK_JOIN_WINDOW_S: 'lib/subagentList: the sidecar and the hook stamp one piece of work within 120 s; the rules read it as the sidecar lag, so a shell seconds old is not called done',
  BG_AGENTS_MAX: 'design 1.2: the far side sends at most 12 open agents, so a missing record is judged only under the cap',
};




/** The plain kind sentence a face shows when no source reads as a sentence (design 0.1, rule 2:
 *  "A helper working for this lane" is the design's own words for a sub-agent). */
export const BG_KIND_SENTENCES: Readonly<Record<BgKind, string>> = {
  shell: 'A command running for this lane',
  monitor: 'A watcher running for this lane',
  subagent: 'A helper working for this lane',
  workflow: 'Helpers working for this lane',
  codex: 'A Codex helper working for this lane',
  job: 'A background job running for this lane',
};

/** The estate words no pill face may carry: design 0.1 rule 3 (slot, desk, rung, walk, press,
 *  gate) and rule 7 of the lane operating rules (slot, desk, rung, walk, press, seat, relic,
 *  baton), which the product's own name guard ships as scripts/plain-name-guard.estate-words.
 *  Every whole word form is refused too (press, pressed, presses, pressing), never a longer word
 *  that only starts with one (walkthrough, desktop, gateway). The detail may quote them. */
export const BG_ESTATE_WORDS: readonly string[] = [
  'slot', 'desk', 'rung', 'walk', 'press', 'gate', 'seat', 'relic', 'baton',
];

/** Why one source may not stand on a face. */
export type BgPurposeProblem = 'empty' | 'code' | 'path' | 'command' | 'estate';

/** One purpose, decided. */
export interface BgPurposeReading {
  /** What the pill face, the sheet row and the detail header show: the first source that reads as
   *  a plain sentence (its first letter raised when it opened in lower case), else the kind
   *  sentence. */
  sentence: string;
  /** True when a source passed; false when the kind sentence stands in. */
  plain: boolean;
  /** Every source that was refused, verbatim, in the order given: the codes that move to the
   *  detail, never the face. */
  refused: readonly string[];
}

/** Mixed case names that start with a small letter, left as written (the name guard's list). */
const LOWER_BRANDS = new Set([
  'ios', 'macos', 'ipados', 'watchos', 'tvos', 'visionos', 'iphone', 'ipad', 'icloud',
  'imessage', 'ebay',
]);

/** Common terms that join letters and digits and read plainly (the name guard's DIGIT_TERMS). A
 *  step code of the same shape (S0, P0, T1) is not on the list and stays a code. */
const DIGIT_TERMS = new Set([
  'Q1', 'Q2', 'Q3', 'Q4', 'H1', 'H2', 'B2B', 'B2C', 'D2C', 'P2P', '2FA', 'MP3', 'MP4', 'M1', 'M2',
  'M3', 'M4', 'M5', '2D', '3D', '4K', '8K', '3G', '4G', '5G', 'Y2K', 'K-12', 'COVID-19', 'GPT-4',
  'GPT-5', 'GPT-6', 'IPV4', 'IPV6', 'UTF-8', 'A4', '720P', '1080P', '24/7', '9-TO-5',
]);

/** A number with a unit reads plainly: 45s, 10m, 2GB, 3rd (the name guard's UNIT). */
const UNIT = /^\d+(?:\.\d+)?(?:ms|s|m|h|d|w|k|kb|mb|gb|tb|px|pt|x|st|nd|rd|th|%)$/i;
/** A dotted word that is a web address or a product rather than a file name. */
const TLDS = new Set([
  'com', 'org', 'net', 'io', 'ai', 'dev', 'co', 'za', 'uk', 'us', 'de', 'fr', 'nl', 'au', 'ca',
  'info', 'biz', 'me', 'tv', 'xyz', 'site', 'online', 'store', 'tech', 'cloud',
]);
const DOTTED_WORDS = new Set(['node.js', 'next.js', 'vue.js', 'nuxt.js', 'three.js', 'd3.js', 'e.g', 'i.e', 'a.m', 'p.m', 'etc']);
/** Small joining words a long hyphenated English word keeps inside it (end-to-end). */
const JOINERS = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to']);
/** Ordinary two part words with a one letter part. */
const LETTER_WORDS = new Set([
  'e-mail', 'e-book', 'e-bike', 'e-commerce', 'e-learning', 'e-sign', 'e-signature', 'e-invoice',
  'x-ray', 'x-axis', 'y-axis', 'z-axis', 't-shirt', 't-test', 'u-turn', 'a-list', 'b-roll',
  'b-side', 'g-force', 'v-neck', 'k-pop', 't-mobile', 'a-z',
]);
const FILE_NAME = /^\.?[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.([A-Za-z][A-Za-z0-9]{0,7})$/;
const HEX = /^[0-9a-f]{7,}$/i;
const NO_VOWEL = /^[b-df-hj-np-tv-xz]{2,4}$/;
/** Punctuation around a word that is not part of it. */
const EDGE_RE = /^["'`‘’“”([<{]+|["'`‘’“”)\]>},;:!?.]+$/gu;
/** A whole source that is a path: rooted, home relative or dot relative, spaces or not. */
const PATH_START = /^(?:\/|~\/|\.{1,2}\/)/;
/** A shell operator standing as its own word, or a command substitution anywhere. */
const SHELL_OPERATOR = /(?:^|\s)(?:&&|\|\||\||;|>>?|<|2>&1)(?:\s|$)|\$\(|`/;
/** A command line flag or an assignment: --maxWorkers=2, -n, KEY=value. */
const FLAG_WORD = /^-{1,2}[A-Za-z]/;
/** An account home or a model id: claude-clienta, codex-gamma, claude-opus-5-5. */
const ACCOUNT_HOME = /^(?:claude|codex)-[A-Za-z0-9]/iu;
/** A process id in words: "pid 2593097", "pids 12 and 13", "PID=4242", "pid: 77". */
const PID_WORDS = /\bpids?\b[\s:=#]*\d{2,}/iu;
const ASSIGN_WORD = /^[A-Za-z_][A-Za-z0-9_]*=/;

function cleanWord(token: string): string {
  return token.replace(EDGE_RE, '');
}

function bareWord(word: string): string {
  return word.replace(/['’]s?$/u, '');
}

/** A word and its whole word forms: press, presses, pressed, pressing, presser (the name guard's
 *  word_forms, so the face and the guard refuse the same words). */
export function estateWordForms(word: string): Set<string> {
  const w = word.toLowerCase();
  const forms = new Set([w, `${w}s`, `${w}es`, `${w}ed`, `${w}ing`, `${w}er`, `${w}ers`]);
  if (w.endsWith('e')) {
    for (const f of [`${w}d`, `${w.slice(0, -1)}ing`, `${w}r`, `${w}rs`]) forms.add(f);
  }
  const v = 'aeiou';
  if (w.length >= 3 && !'aeiouwxy'.includes(w[w.length - 1]) && v.includes(w[w.length - 2])
    && !v.includes(w[w.length - 3])) {
    const last = w[w.length - 1];
    for (const f of [`${w}${last}ed`, `${w}${last}ing`, `${w}${last}er`]) forms.add(f);
  }
  if (w.length >= 2 && w.endsWith('y') && !v.includes(w[w.length - 2])) {
    forms.add(`${w.slice(0, -1)}ies`);
    forms.add(`${w.slice(0, -1)}ied`);
  }
  return forms;
}

/** IS THIS ONE WORD A CODE? The name guard's word test (scripts/plain-name-guard.py,
 *  `word_problem`), its code branches only: a path, a file name, a hash, a command fragment or
 *  flag, words joined by underscores, letters and digits joined (bb-s0, S6a, wf_344), words joined
 *  by a colon (rt:S2), kebab case of three or more parts (hub-key-measure), a two part word with a
 *  one letter or vowelless part (rt-sx, mon-a), or a camel case name (runTurn). Capitals and title
 *  case are the guard's style rules for names and are not codes here. */
export function isCodeWord(token: string): boolean {
  const word = cleanWord(token);
  if (word === '' || !/[A-Za-z0-9]/.test(word)) return false;
  const bare = bareWord(word);
  const low = bare.toLowerCase();
  if (DIGIT_TERMS.has(bare.toUpperCase())) return false;
  /* AN ACCOUNT HOME OR A MODEL ID (claude-clienta, codex-gamma, claude-opus-5-5): the estate's names
   * for a seat or a model are codes, never words (TRANSPARENCY.md section 4: "an account home name
   * (claude-clienta)" never reaches a row or a pill). */
  if (ACCOUNT_HOME.test(bare)) return true;
  if (word.includes('/') || word.includes('\\')) return true;
  if (DOTTED_WORDS.has(low)) return false;
  if (/^\.[A-Za-z]/.test(word)) return true;
  const file = FILE_NAME.exec(bare);
  if (file && !TLDS.has(file[1].toLowerCase())) return true;
  if (HEX.test(bare) && /\d/.test(bare) && /[A-Za-z]/.test(bare)) return true;
  if (/[=<>{}$~|`^*]/.test(word)) return true;
  if (word.startsWith('-')) return true;
  if (bare.includes('_')) return true;
  if (/[A-Za-z]/.test(bare) && /\d/.test(bare) && !UNIT.test(bare)) return true;
  if (/[A-Za-z]:[A-Za-z]/.test(bare)) return true;
  if (bare.includes('-')) {
    const parts = bare.split('-');
    if (parts.some((p) => p === '')) return true;
    if (parts.length >= 3 && !parts.slice(1, -1).every((p) => JOINERS.has(p.toLowerCase()))) return true;
    if (parts.length === 2 && !LETTER_WORDS.has(low)
      && parts.some((p) => (p.length === 1 && /[A-Za-z]/.test(p)) || NO_VOWEL.test(p))) return true;
  }
  if (/^[a-z]/.test(bare) && /[a-z][A-Z]/.test(bare) && !LOWER_BRANDS.has(low)) return true;
  return false;
}

/** THE WHOLE SOURCE IS A BARE CODE (design 0.1, rule 2): one token, or a few joined by dashes,
 *  underscores or dots with no space (bb-s0, rt-s6, hub-key-measure, wt-rt-int), which covers a
 *  branch name, a file name and a take id; or words that are every one of them codes
 *  ("bb-s0 rt-s6"), which is two codes and not a sentence. */
export function isBareCode(text: string): boolean {
  const words = text.trim().split(/\s+/u).filter((w) => /[A-Za-z0-9]/.test(w));
  if (words.length === 0) return false;
  if (words.length === 1) return true;
  return words.every(isCodeWord);
}

/** Why this one source may not stand on a face, or null when it reads as a plain sentence. The
 *  checks, in order: nothing there; a path, whole (a branch or file name with a folder); a bare
 *  code (rule 2); a command line (a shell operator, a flag or an assignment); an estate word
 *  (rule 3). */
export function purposeProblem(
  text: string | null | undefined,
  avoid: readonly string[] = BG_ESTATE_WORDS,
): BgPurposeProblem | null {
  return judge(text, avoid, false);
}

/** The rule itself. `heading` allows a single plain word (a workflow's phase title, "Build"),
 *  refusing only words that are every one of them codes. */
function judge(
  text: string | null | undefined,
  avoid: readonly string[],
  heading: boolean,
): BgPurposeProblem | null {
  const t = (text ?? '').trim();
  if (t === '' || !/[A-Za-z]/.test(t)) return 'empty';
  if (PATH_START.test(t)) return 'path';
  const words = t.split(/\s+/u);
  const lettered = words.filter((w) => /[A-Za-z0-9]/.test(w));
  if (heading ? lettered.every(isCodeWord) : isBareCode(t)) return 'code';
  /* A PROCESS ID NAMED IN WORDS ("pid 2593097", "PID=4242") is a code wherever it stands
   * (TRANSPARENCY.md section 4: no pid on a row or a pill). */
  if (PID_WORDS.test(t)) return 'code';
  /* AN ACCOUNT HOME OR A MODEL ID ANYWHERE IN IT ("claude-clienta weekly used percent changes") is a
   * code too, however plain the words around it (TRANSPARENCY.md section 4: "an account home name
   * (claude-clienta)" never reaches a row or a pill). */
  if (words.some((w) => ACCOUNT_HOME.test(bareWord(cleanWord(w))))) return 'code';
  if (SHELL_OPERATOR.test(t) || words.some((w) => FLAG_WORD.test(w) || ASSIGN_WORD.test(w))) {
    return 'command';
  }
  if (avoid.length > 0) {
    const forms = new Set<string>();
    for (const word of avoid) for (const f of estateWordForms(word)) forms.add(f);
    for (const token of words) {
      const low = bareWord(cleanWord(token)).toLowerCase();
      const parts = [low, ...low.split(/[-_]/).filter((p) => p !== '')];
      if (parts.some((p) => forms.has(p.replace(/[^a-z]/g, '')))) return 'estate';
    }
  }
  return null;
}

/** A passing source, tidied: whitespace collapsed, and a first word written all in small
 *  letters raised to open the sentence ("hub attention state changes" reads "Hub attention state
 *  changes"). A brand that starts small (iOS, iPhone) is left as written. */
function tidy(text: string): string {
  const t = text.trim().replace(/\s+/gu, ' ');
  const first = t.split(' ')[0] ?? '';
  if (/^[a-z][a-z']*[,:;.]?$/.test(first) && !LOWER_BRANDS.has(first.replace(/[^a-z]/g, ''))) {
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  return t;
}

type PurposeSources = string | null | undefined | readonly (string | null | undefined)[];

/** THE ESTATE LEDGER'S LABEL CAP. The sub-agent ledger hook keeps the first 80 characters of every
 *  label it writes, for a sub-agent, a shell and a monitor alike (~/.dmux/bin/subagent-sidecar-hook.sh,
 *  `ste(desc)[:80]`), and cuts mid word with no mark: "Watch who is using the hub's test app and
 *  Astra's computer, so two tests never c", measured on the bar by the Wave 3a check, 29 Sep. For a
 *  Claude Code Monitor the ledger's label is the only source, so most monitors meet this cap. */
export const LEDGER_LABEL_CAP = 80;



export function ledgerCutWords(text: string): string {
  if ([...text].length !== LEDGER_LABEL_CAP) return text;
  const t = text.trim();
  if (/[.!?…)"'’”]$/u.test(t)) return text;
  const space = t.lastIndexOf(' ');
  if (space <= 0) return text;
  const kept = t.slice(0, space).replace(/[\s,;:-]+$/u, '');
  return kept === '' ? text : `${kept}…`;
}

function sourceList(sources: PurposeSources): string[] {
  const list = typeof sources === 'string' || sources === null || sources === undefined
    ? [sources] : sources;
  return list.filter((s): s is string => typeof s === 'string' && s.trim() !== '').map(ledgerCutWords);
}

/** THE PURPOSE, DECIDED (design 0.1). `sources` in the design's order of preference (rule 1; see
 *  {@link purposeCandidates}); the first that reads as a plain sentence wins, and when none does
 *  the kind sentence stands in and every source is refused to the detail. */
export function purposeReading(
  kind: BgKind,
  sources: PurposeSources,
  avoid: readonly string[] = BG_ESTATE_WORDS,
): BgPurposeReading {
  const refused: string[] = [];
  for (const s of sourceList(sources)) {
    if (purposeProblem(s, avoid) === null) {
      return { sentence: tidy(s), plain: true, refused };
    }
    refused.push(s);
  }
  return { sentence: BG_KIND_SENTENCES[kind], plain: false, refused };
}

/** THE ONE FUNCTION EVERY SURFACE CALLS (design 0.1, rule 2): the sentence a pill face, a sheet row
 *  and a detail header show. Idempotent: a sentence it returned passes through it unchanged, so a
 *  surface may call it again on a row's purpose as its own guard. */
export function purposeSentence(
  kind: BgKind,
  sources: PurposeSources,
  avoid: readonly string[] = BG_ESTATE_WORDS,
): string {
  return purposeReading(kind, sources, avoid).sentence;
}

/** THE HEADING RULE, for a workflow's phase title (design 0.1, rules 2 and 3, and the phase of
 *  design 2.5 and 3): the plain sentence rule's own judge, except that one plain word ("Build",
 *  "Review") may stand, because a phase title is a heading and not a sentence. A title whose every
 *  word is a code ("s7-wiring", "wave2 T1"), a path, a command line, or one carrying an estate word
 *  is refused. Every surface that names a phase asks this first: the pill's `[data-bg-phase]` and
 *  its tip, the detail's head line and its phase headings. Null when the title may stand. */
export function headingProblem(
  text: string | null | undefined,
  avoid: readonly string[] = BG_ESTATE_WORDS,
): BgPurposeProblem | null {
  return judge(text, avoid, true);
}

/** A PHASE TITLE A SURFACE MAY SHOW: the title tidied when {@link headingProblem} passes it, else
 *  null, and the surface then counts the phase or names it by its place, never by its title. */
export function phaseTitle(
  text: string | null | undefined,
  avoid: readonly string[] = BG_ESTATE_WORDS,
): string | null {
  return headingProblem(text, avoid) === null ? tidy(text as string) : null;
}

/** THE OPEN PHASES IN WORDS, for "now in ..." on a workflow's tip and detail head line: the titles
 *  the heading rule passes, in their order, then the rest counted ("Build and 1 other phase");
 *  "2 phases" when none may be named; null when there is no phase, or only one that may not be
 *  named, so the line then says nothing about a phase rather than a code. */
export function phaseWords(
  phases: readonly (string | null | undefined)[],
  avoid: readonly string[] = BG_ESTATE_WORDS,
): string | null {
  const named = phases.map((p) => (p ?? '').trim()).filter((p) => p !== '');
  const titles: string[] = [];
  let unnamed = 0;
  for (const raw of named) {
    const title = phaseTitle(raw, avoid);
    if (title === null) unnamed += 1;
    else if (!titles.includes(title)) titles.push(title);
  }
  if (titles.length === 0) return unnamed > 1 ? `${unnamed} phases` : null;
  const parts = unnamed > 0 ? [...titles, `${unnamed} other ${unnamed === 1 ? 'phase' : 'phases'}`] : titles;
  if (parts.length <= 2) return parts.join(' and ');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** A desk row's label is "Desk: <purpose> [<need>]" (or "Desk PENDING: ..." and the like on a
 *  legacy holder, dmux-codex-worker-writer.py desk_row): the purpose inside it is the lane's own
 *  words, so it is offered as a candidate with the frame taken off. */
function deskPurpose(label: string | null): string | null {
  if (label === null) return null;
  const m = /^Desk(?:\s+[A-Z]+)?:\s*(.*?)(?:\s*\[(?:browser|desktop)\])?\s*$/u.exec(label.trim());
  return m ? m[1] : null;
}

export function isDeskWorker(source: BgWorkerSource): boolean {
  return source.entry.item?.kind === 'desk' || source.entry.row?.kindWord === 'desk';
}

/** THE WORKER WRITER'S OWN FRAME ON A RUN NOBODY DECLARED: its process scan labels a headless run it found
 *  "Headless run: <the launcher's file name>" and writes its own sentence as the purpose
 *  (dmux-codex-worker-writer.py, the headless scan). Neither is the lane's words, so, like the desk frame's liveness
 *  word, neither is offered, and the kind sentence stands (human words fix round 7, 5 Oct 2026, check Y2). */
function isHeadlessFrame(label: string | null | undefined): boolean {
  return /^Headless run:/u.test((label ?? '').trim());
}

/** THE WORKER WRITER'S OWN FRAME ON A PLUGIN CODEX ROUND NOBODY LABELLED: its plugin jobs scan labels such a round
 *  "Codex round" plus the job id's tail when the plugin titled the job "Codex Task", and plain "Codex round" when it
 *  has no title (dmux-codex-worker-writer.py, lines 427 and 428). That is the writer's frame, not the lane's words, so,
 *  like the headless frame, it offers nothing and the kind sentence stands. The anchor allows at most one word after
 *  the frame, so a lane's own label with the word in it ("Chat round two: caret, paste, tunnel") is left alone (human
 *  words fix round 8, 6 Oct 2026, check Y3). */
function isPluginRoundFrame(label: string | null | undefined): boolean {
  return /^Codex round(?:\s+\S+)?$/u.test((label ?? '').trim());
}

/** A label one of the worker writer's own frames wrote, the headless run's or the plugin round's. */
function isWriterFrame(label: string | null | undefined): boolean {
  return isHeadlessFrame(label) || isPluginRoundFrame(label);
}

/** THE LANE'S CURRENT TASK, AS A SENTENCE ABOUT ITS HELPERS, or null when it has no task in progress.
 *  When the task carries its present words (activeForm) the sentence is "Helpers are " and those words, the first
 *  letter lowered when the first word is an ordinary capitalised word and left alone when it is not (an all capitals
 *  word such as SIMUX keeps its case): "Helpers are laying out the week plan". Without them it is "Helpers on this
 *  task: " and the subject as written: "Helpers on this task: Lay out the week plan". */
export function workflowTaskSentence(block: BackgroundBlock | null): string | null {
  const task = block?.tasks.find((t) => t.status === 'in_progress'
    && ((t.subject ?? '').trim() !== '' || (t.activeForm ?? '').trim() !== ''));
  if (task === undefined) return null;
  const tidyWords = (raw: string | null): string => (raw ?? '').trim().replace(/\s+/gu, ' ').replace(/[.:;,\s]+$/u, '');
  const doing = tidyWords(task.activeForm);
  if (doing !== '') {
    const first = doing.split(' ')[0];
    const lowered = /^\p{Lu}\p{Ll}+$/u.test(first) ? doing.charAt(0).toLowerCase() + doing.slice(1) : doing;
    return `Helpers are ${lowered}`;
  }
  const subject = tidyWords(task.subject);
  return subject === '' ? null : `Helpers on this task: ${subject}`;
}

/** THE SOURCES OF ONE PIECE OF WORK'S PURPOSE, in the design's order (0.1, rule 1): the lane's own
 *  description or label first, then for a workflow its script's meta.description, the screen's
 *  title and its name, for a shell or
 *  monitor SHELL_PURPOSE, for a Codex round ESTATE_ROUND_LABEL (the worker file's label). Pass the
 *  result to {@link purposeReading}. A desk row's purpose field is its liveness word, never a
 *  purpose, so it is not offered. */
export function purposeCandidates(source: BgSource, block: BackgroundBlock | null): string[] {
  const out: (string | null | undefined)[] = [];
  switch (source.kind) {
    case 'shell':
    case 'monitor':
      /* A DEFECT TITLE ("Unlabelled monitor (lane defect): bash") is never a purpose: it names the
       * lane's defect and the command's first word, and TRANSPARENCY.md section 4 keeps a command
       * off every row and pill. With no words from anybody, the kind sentence stands in, and the
       * defect title is kept on the detail under Technical details. */
      out.push(source.work?.label, source.item?.purpose, isDefectTitle(source.title) ? null : source.title,
        source.item?.source === 'raw' ? null : source.item?.label);
      break;
    case 'subagent':
      out.push(source.item?.label, source.gone?.label, source.task?.title, source.task?.name,
        source.declared?.purpose, source.declared?.label);
      break;
    case 'workflow': {
      const run = source.runId === null ? null : findRun(block, source.runId);
      /* Design 0.1, rule 4: "The workflow pill reads as a sentence too: its description". The
       * far side reads the script's own meta.description off its copy (`W`, tenth field), so a
       * run whose row is off the screen still reads its purpose. */
      out.push(run?.description, source.task?.title, run?.name, source.task?.name);
      /* The running step's own label, then the lane's current task (workflowTaskSentence). */
      for (const item of source.items) {
        const label = (item.label ?? '').trim();
        if (label !== '' && label !== 'workflow-subagent') out.push(label);
      }
      out.push(workflowTaskSentence(block));
      break;
    }
    case 'codex':
    case 'job': {
      const { item, row, read } = source.entry;
      if (isDeskWorker(source)) {
        out.push(deskPurpose(item?.label ?? null), deskPurpose(row?.label ?? null));
      } else if (!isWriterFrame(item?.label) && !isWriterFrame(row?.label)) {
        /* A headless run's frame and the writer's own sentence, and a plugin round's frame, offer nothing, so the
         * kind sentence stands. */
        out.push(item?.label, item?.purpose, row?.purpose, row?.label, read?.worker, read?.name);
      }
      break;
    }
  }
  return out.filter((s): s is string => typeof s === 'string' && s.trim() !== '');
}

/** The canon's defect words for a shell or monitor nobody described (lib/subagentList WORK_STRINGS). */
function isDefectTitle(title: string | null | undefined): boolean {
  const t = (title ?? '').trim();
  return t.startsWith(WORK_STRINGS.unlabelled.shell) || t.startsWith(WORK_STRINGS.unlabelled.monitor)
    || t.startsWith(WORK_STRINGS.unlabelledPlain);
}

/** The purpose of one source, decided: {@link purposeCandidates} through {@link purposeReading}. */
export function sourcePurpose(source: BgSource, block: BackgroundBlock | null): BgPurposeReading {
  return purposeReading(source.kind, purposeCandidates(source, block));
}

/** THE PURPOSE AS THE LANE WROTE IT: the first source that passes the plain sentence rule, its
 *  whitespace collapsed and never re-cased, else the kind sentence. For the sub-agents sheet the
 *  count S7 kept, which has always shown a label or a screen title exactly as written ("router
 *  probe"), so the rule there refuses a code without rewording the words that pass. */
export function purposeAsWritten(
  kind: BgKind,
  sources: PurposeSources,
  avoid: readonly string[] = BG_ESTATE_WORDS,
): string {
  const hit = sourceList(sources).find((s) => purposeProblem(s, avoid) === null);
  return hit === undefined ? BG_KIND_SENTENCES[kind] : hit.trim().replace(/\s+/gu, ' ');
}

/** THE ESTATE WORDS OF THE LANE OPERATING RULES' RULE 7 (slot, desk, rung, walk, press, seat, relic,
 *  baton): {@link BG_ESTATE_WORDS} without design 0.1's extra "gate". The kept sub-agents sheet
 *  guards the Claude screen's own live row titles with this list, because
 *  tests/dockSubAgentOneList.test.tsx, which design 6.5 keeps unchanged, pins one such title,
 *  "Compiling tauri-runtime in cargo gate", as a row heading. Every label a lane wrote itself is
 *  still judged against the full list. */
export const LANE_RULE_ESTATE_WORDS: readonly string[] = BG_ESTATE_WORDS.filter((word) => word !== 'gate');

/** THE "Running:" LIST OF THE KEPT SUB-AGENTS COUNT (design 0.1 on the count S7 kept): each label
 *  as the lane wrote it when it reads as a plain sentence, in the ledger's own order and joined as
 *  the count's tip always joined them, and every label that is a code or carries an estate word
 *  counted rather than named ("bb-s0", "rt-s6" and "Press the eval fix, slot first" read "3 helpers
 *  with no plain description"). Their names stay on the Background sheet's detail. One entry may be
 *  a list of sources in order (a declaration's label, then its purpose). Empty when there are
 *  none. */
export function plainRunningList(labels: readonly PurposeSources[]): string {
  const named: string[] = [];
  let unnamed = 0;
  for (const label of labels) {
    /* A label that passes is shown as the lane wrote it (whitespace collapsed), as this tip always
     * showed it; only a refused one is replaced, and then by a count. */
    const plain = sourceList(label).find((s) => purposeProblem(s) === null);
    if (plain !== undefined) named.push(plain.trim().replace(/\s+/gu, ' '));
    else unnamed += 1;
  }
  if (unnamed > 0) {
    const noun = unnamed === 1 ? 'helper' : 'helpers';
    named.push(`${named.length > 0 ? `${unnamed} more` : String(unnamed)} ${noun} with no plain description`);
  }
  return named.join(' | ');
}

/** What a last event says when the log's own last line may not be shown on a tip, a row or an
 *  accessible name: that the work wrote to its log, which is the event. The line itself is still
 *  in the detail's own last lines. */
export const BG_LAST_LINE_HIDDEN = 'wrote a line to its log';

/** A path anywhere in a line: a word rooted at /, ~/, ./ or ../, or two folders joined by slashes.
 *  One slash between words ("and/or", "24/7") is not a path; one slash beside a file or folder
 *  name ("bottom-bar-20260928/WAVE3A-RECEIPT.md") is a code, and {@link lastEventWords} refuses it
 *  as one. */
const PATH_IN_LINE = /(?:^|[\s("'`=[:,])(?:~|\.{1,2})?\/[^\s/]|[^\s/]+\/[^\s/]+\//u;

/** A UTC clock time as lanes write one, in lib/macClock's own shapes: "06:25:54Z", the estate's
 *  "12:4xZ", and an ISO stamp "2026-09-29T14:06:39Z". The dock rewrites each into the Mac's own
 *  zone with the zone in brackets before any surface draws it (ComposerDock `bgForTheMac`), and a
 *  surface does again as its own guard, so it is a time a person may read and never a code. */
const UTC_CLOCK_WORD = /^(?:\d{4}-\d{2}-\d{2}T)?(?:[01]?\d|2[0-3]):[0-5][0-9x](?::[0-5]\d(?:\.\d+)?)?Z$/u;

/** One slash between two plain words ("and/or", "24/7"): words, never a path or a code. A side that
 *  carries a dot, a dash or an underscore is a file or folder name, so the word is a code. */
function plainSlashWord(word: string): boolean {
  const parts = cleanWord(word).split('/');
  return parts.length === 2 && parts.every((p) => /[A-Za-z0-9]/.test(p) && !/[._-]/.test(p) && !isCodeWord(p));
}

/** A word of a log line a person may not read: a code (a branch, a file, a take id, an account
 *  home), except a UTC clock time, which is rewritten into the Mac's zone, and a plain slash word. */
function lineCodeWord(token: string): boolean {
  return isCodeWord(token) && !UTC_CLOCK_WORD.test(cleanWord(token)) && !plainSlashWord(token);
}

/** THE LAST EVENT A PERSON MAY READ (design 0.1, rules 2 and 3, and TRANSPARENCY.md section 4: "a
 *  path, a task id, a run id, a branch or a file name" never reaches a row or a pill): a log's last
 *  line passes whole, whitespace collapsed, when it reads as plain words; a line that is a path or
 *  carries one, a line with any code in it (a file name, a branch such as "bb-s7", an account home),
 *  a command line or an estate word reads {@link BG_LAST_LINE_HIDDEN} instead. The judge is the
 *  heading rule's ({@link headingProblem}), so one plain word a log ends on ("Done", "PASS") may
 *  stand. A UTC clock time is not a code: the dock and each surface show it in the Mac's own zone.
 *  Idempotent, so a surface may call it again as its own last guard. Null for nothing. */
export function lastEventWords(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  const line = text.trim().replace(/\s+/gu, ' ');
  if (line === '') return null;
  if (PATH_IN_LINE.test(line) || judge(line, BG_ESTATE_WORDS, true) !== null) return BG_LAST_LINE_HIDDEN;
  if (line.split(' ').some(lineCodeWord)) return BG_LAST_LINE_HIDDEN;
  return line;
}

/** THE STATE AND ITS WHY, SAID ONCE. A rule's why often opens with the state's own word
 *  ("working", "waiting, as its purpose says", "waiting in a loop until something changes"), and a
 *  surface that leads with the state word would say it twice ("Working: working."). This splits the
 *  why: `repeated` when it opens with the state's word, and `rest`, what follows that word (which
 *  may open with its comma), or the whole why when it does not repeat. With `kind`, the state's word
 *  is that kind's own ({@link bgStateWordOf}): a monitor's "watching" repeats its waiting state. */
export function stateWhy(state: BgState, why: string, kind?: BgKind): { repeated: boolean; rest: string } {
  const text = why.trim().replace(/\.+$/u, '');
  const m = /^([A-Za-z]+)(.*)$/su.exec(text);
  if (m === null || m[1].toLowerCase() !== bgStateWordOf(kind, state).toLowerCase()) {
    return { repeated: false, rest: text };
  }
  return { repeated: true, rest: m[2].trim() === '' ? '' : m[2].replace(/^\s+/u, ' ') };
}

/** ONE SENTENCE FOR A STATE AND ITS WHY, led by `lead` (the pill's "Waiting for its turn", the
 *  sheet's "Waiting", a monitor's "Watching"): "Working: running." when the why adds a reason;
 *  "Working." when the why only repeats the state; "Waiting for its turn, as its purpose says." when
 *  it repeats the state before a comma; and the why itself, capitalised ("Waiting in a loop until
 *  something changes."), when it opens with the state's word and goes on to say how. `kind` as
 *  {@link stateWhy} takes it. */
export function stateClause(lead: string, state: BgState, said: string, kind?: BgKind): string {
  /* A tip quotes a why only when a helper panel may say it (human words, fix round 5, 5 Oct 2026). */
  const why = bgPanelWhy(said);
  const { repeated, rest } = stateWhy(state, why, kind);
  /* A why that goes on from its lead ("by this lane" after "Paused") is one sentence, no colon. */
  if (!repeated) return rest === '' ? `${lead}.` : /^by\s/u.test(rest) ? `${lead} ${rest}.` : `${lead}: ${rest}.`;
  if (rest === '') return `${lead}.`;
  if (rest.startsWith(',')) return `${lead}${rest}.`;
  const whole = why.trim().replace(/\.+$/u, '');
  return `${whole.charAt(0).toUpperCase()}${whole.slice(1)}.`;
}

/** WHYS THAT ONLY SAY THE STATE AGAIN, for {@link bgStateNote}: after "Working" on the facts line,
 *  "running" or "working now" adds nothing; after "Done" (or "Finished 3 min ago"), "finished" adds
 *  nothing. A why that is the state's own word alone ("waiting", a monitor's "watching") is caught
 *  by {@link stateWhy}. */
const STATE_ECHOES: Readonly<Record<BgState, readonly string[]>> = {
  working: ['running', 'working', 'working now'],
  waiting: [],
  done: ['finished', 'done'],
  stuck: [],
  paused: [],
};



export function bgStateNote(row: Pick<BgRow, 'kind' | 'state' | 'why' | 'workflow'>): string | null {
  if (row.state === 'stuck') return null;
  /* Only a why a helper panel may say (human words, fix round 5, 5 Oct 2026): nothing otherwise. */
  const whole = bgPanelWhy(row.why).replace(/\.+$/u, '');
  if (whole === '' || STATE_ECHOES[row.state].includes(whole.toLowerCase())) return null;
  const { repeated, rest } = stateWhy(row.state, whole, row.kind);
  if (repeated && rest === '') return null;
  if (repeated && rest.startsWith(',')) return null;
  if (row.state === 'paused' && whole === BG_PAUSED_WHY && !(row.kind === 'workflow' && row.workflow !== null)) {
    return null;
  }
  if (!repeated && /^by\s/u.test(whole)) {
    const word = bgStateWordOf(row.kind, row.state);
    return `${word.charAt(0).toUpperCase()}${word.slice(1)} ${whole}.`;
  }
  return `${whole.charAt(0).toUpperCase()}${whole.slice(1)}.`;
}

/* ================================================================================================
 * SHARED READINGS
 * ============================================================================================== */

/** A stamp the ledger wrote, to epoch ms. The ledger writes seconds; a value already past the
 *  millisecond epoch of 2001 is read as ms rather than multiplied into the far future. */
function secondsToMs(s: number | null | undefined): number | null {
  if (s === null || s === undefined || !Number.isFinite(s)) return null;
  return s > 1e12 ? s : s * 1000;
}

function findRun(block: BackgroundBlock | null, runId: string): BgRunRecord | null {
  return block?.runs.find((r) => r.runId === runId) ?? null;
}

function findOutput(block: BackgroundBlock | null, taskId: string | null): BgOutputRecord | null {
  if (block === null || taskId === null) return null;
  return block.outputs.find((o) => o.taskId === taskId) ?? null;
}

function outputGone(block: BackgroundBlock | null, taskId: string | null): boolean {
  if (block === null || taskId === null) return false;
  return block.outputsGone.some((o) => o.taskId === taskId);
}

function remote(host: string, path: string, what: 'log' | 'record' | 'journal' | 'result'): BgLink {
  return { kind: 'remote', host, path, what };
}

function gone(reason: string): BgLink {
  return { kind: 'gone', reason };
}

/** Where a background task's output lives: `<tasksDir>/<taskId>.output` (design 1.6). */
function taskOutputLink(ctx: BgRuleContext, taskId: string | null): BgLink {
  if (taskId === null) return gone('no log on record');
  if (outputGone(ctx.block, taskId)) return gone(BG_LOG_REMOVED);
  const dir = ctx.block?.session?.tasksDir ?? null;
  if (dir === null) return gone('no live session on record, so its log cannot be found');
  return remote(ctx.host, `${dir.replace(/\/+$/, '')}/${taskId}.output`, 'log');
}

function verdict(
  state: BgState,
  why: string,
  link: BgLink,
  extra: { lastEvent?: string | null; lastAt?: number | null; endedAt?: number | null } = {},
): BgVerdict {
  return {
    state,
    why,
    lastEvent: extra.lastEvent ?? null,
    lastAt: extra.lastAt ?? null,
    endedAt: extra.endedAt ?? null,
    link,
  };
}

/** A lane's own words quoted into a why or a last event only when they pass the plain sentence
 *  rule; otherwise nothing is quoted. */
function plainQuote(text: string | null | undefined): string | null {
  return purposeProblem(text) === null ? (text as string).trim().replace(/\s+/gu, ' ') : null;
}

/* ================================================================================================
 * SHELLS AND MONITORS (design 2.2 and 2.3)
 * ============================================================================================== */

/** How one shell or monitor stands: alive now, or ended with its output's marker. */
interface WorkLife {
  alive: boolean;
  /** Why it reads alive: the `P` record, the sidecar's own row, or a start inside the sidecar's
   *  lag. Null when it is not alive. */
  basis: 'pid' | 'sidecar' | 'starting' | null;
  out: BgOutputRecord | null;
}

/** ALIVE IS THE `P` RECORD OR THE SIDECAR, NEVER `work.alive` (design 2). The output's end marker
 *  is written only after the task ended, so it decides first; then the `P` record for the
 *  sidecar's pid; then the sidecar's own row, which lists what the estate's process walk found
 *  (an older far side prints no `P`). A row the sidecar does not list is not alive, save one that
 *  started inside {@link WORK_JOIN_WINDOW_S}: the sidecar is written on the statusline's render,
 *  so a shell seconds old may not be on it yet, and calling it done would flash a done pill. */
function workLife(source: BgWorkSource, ctx: BgRuleContext): WorkLife {
  const out = findOutput(ctx.block, source.taskId);
  if (out !== null && out.end.marker !== null) return { alive: false, basis: null, out };
  const pid = source.item?.pid ?? null;
  const rec = pid === null ? undefined : ctx.block?.pids.find((p) => p.pid === pid);
  if (rec !== undefined) return { alive: rec.alive, basis: rec.alive ? 'pid' : null, out };
  if (source.item !== null) return { alive: true, basis: 'sidecar', out };
  const work = ctx.relic === null ? source.work : null;
  const started = work?.startedAt ?? null;
  if (started !== null && ctx.now / 1000 - started <= WORK_JOIN_WINDOW_S) {
    return { alive: true, basis: 'starting', out };
  }
  return { alive: false, basis: null, out };
}

/** The row's last event: the last non blank line of its output before the marker, at the
 *  output's mtime (design 1.6), through {@link lastEventWords}, so a line that is a path, a code, a
 *  command or an estate word never reaches a tip or a row (the detail still shows the line). */
function outputEvent(out: BgOutputRecord | null): { lastEvent: string | null; lastAt: number | null } {
  if (out === null) return { lastEvent: null, lastAt: null };
  return { lastEvent: lastEventWords(out.end.lastLine), lastAt: secondsToMs(out.mtime) };
}

/** The words a shell or monitor goes by, for the wait test and the same label successor test. */
function workLabel(source: BgWorkSource, relic: string | null): string | null {
  const work = relic === null ? source.work : null;
  return work?.label ?? source.title ?? source.item?.purpose ?? source.item?.label ?? null;
}

/** Two labels name the same work: one space, any case, and a trailing full stop dropped, because
 *  the sidecar's purpose ends in one and the ledger's label of the same call does not (measured on
 *  dmux, 30 Sep: "... for two minutes." beside "... for two minutes"). */
function sameLabel(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return false;
  const norm = (s: string) => s.trim().replace(/\s+/gu, ' ').replace(/\.+$/u, '').trim().toLowerCase();
  return norm(a) !== '' && norm(a) === norm(b);
}

/** The command a shell or monitor runs, whole: the ledger's own record of the call, else the
 *  sidecar's, its declaration stripped and its spaces made one. Null when there is none, or when
 *  the only copy was cut short (it ends in an ellipsis), because a cut command is a prefix and two
 *  different watchers can share one. */
function workCommand(source: BgWorkSource, relic: string | null): string | null {
  const work = relic === null ? source.work : null;
  const raw = work?.command ?? source.item?.command ?? null;
  if (raw === null) return null;
  const text = stripDeclaration(raw).trim().replace(/\s+/gu, ' ');
  if (text === '' || /(?:…|\.\.\.)$/u.test(text)) return null;
  return text;
}

function workStartedS(source: BgWorkSource, relic: string | null): number | null {
  const work = relic === null ? source.work : null;
  return work?.startedAt ?? source.item?.startedAt ?? null;
}

/** A sidecar row's proof word that is a reading: `observed`, `heartbeat`, or none (a row written
 *  before the word existed, which the estate's own process walk found). Any other word, `declared`
 *  above all, is a claim. */
function sidecarProofLive(proof: string | null): boolean {
  return proof === null || proof === 'observed' || proof === 'heartbeat';
}

/** Design 2.2. Working while alive; waiting while alive when its words lead with a wait word or
 *  its command is a wait loop; done on exit 0 or a lane's own stop; stuck on any other exit. No
 *  silence rule: a legitimate watch was silent 27 hours on twite (reader). */
export function shellVerdict(source: BgWorkSource, ctx: BgRuleContext): BgVerdict {
  const life = workLife(source, ctx);
  const link = taskOutputLink(ctx, source.taskId);
  const event = outputEvent(life.out);
  if (life.alive) {
    /* A ROW THE SIDECAR ONLY DECLARED is a claim, not a reading (its proof word is `declared`, not
     * `observed` or `heartbeat`), so it waits in the words a Codex row's claim uses and never wears
     * the live mark. A `P` record for its pid is a reading and outranks the word. */
    if (life.basis === 'sidecar' && !sidecarProofLive(source.item?.proof ?? null)) {
      return verdict('waiting', 'said to be running, not yet confirmed', link, event);
    }
    const work = ctx.relic === null ? source.work : null;
    const words = [workLabel(source, ctx.relic), source.item?.label, source.item?.purpose, source.title];
    if (words.some((w) => w !== null && w !== undefined && WAIT_WORDS.test(w.trim()))) {
      return verdict('waiting', 'waiting, as its purpose says', link, event);
    }
    const commands = [source.item?.command, work?.command]
      .filter((c): c is string => typeof c === 'string')
      .map((c) => stripDeclaration(c));
    if (commands.some((c) => WAIT_COMMAND_RE.test(c))) {
      return verdict('waiting', 'waiting in a loop until something changes', link, event);
    }
    return verdict('working', life.basis === 'starting' ? 'just started' : 'running', link, event);
  }
  const out = life.out;
  const endedAt = secondsToMs(out?.mtime);
  if (out !== null && out.end.marker === 'exit') {
    const code = out.end.code ?? 0;
    if (code === 0) return verdict('done', 'ended cleanly', link, { ...event, endedAt });
    const why = code >= SIGNAL_EXIT_MIN ? 'stopped by a signal' : `ended with exit ${code}`;
    return verdict('stuck', why, link, { ...event, endedAt });
  }
  if (out !== null && out.end.marker === 'killed') {
    return verdict('done', 'stopped by this lane', link, { ...event, endedAt });
  }
  return verdict('done', 'ended with no exit on record', link, { ...event, endedAt });
}

/** Design 2.3. A monitor's job is to wait: while alive it is waiting, never working, never
 *  pulsing. Done when its stream ends, when it was re-armed, or when the lane stopped it well short
 *  of its timeout; stuck when its script failed, or when it lapsed at the estate's standard timeout
 *  and nothing re-armed it, which rule 7 names a fault. No plain silence rule: dmux's hub attention
 *  monitor wrote one line in 19 minutes and was healthy (reader). */
export function monitorVerdict(source: BgWorkSource, ctx: BgRuleContext): BgVerdict {
  const life = workLife(source, ctx);
  const link = taskOutputLink(ctx, source.taskId);
  const event = outputEvent(life.out);
  if (life.alive) return verdict('waiting', 'watching', link, event);
  const out = life.out;
  const endS = out?.mtime ?? null;
  const endedAt = secondsToMs(endS);
  if (out !== null && out.end.marker === 'exit') {
    const code = out.end.code ?? 0;
    if (code === 0) return verdict('done', 'stream ended', link, { ...event, endedAt });
    return verdict('stuck', `its script failed, exit ${code}`, link, { ...event, endedAt });
  }
  if (out !== null && out.end.marker === 'killed' && endS !== null) {
    if (hasSuccessor(source, ctx, endS)) {
      return verdict('done', 're-armed', link, { ...event, endedAt });
    }
    const startS = workStartedS(source, ctx.relic);
    const ran = startS === null ? null : endS - startS;
    if (ran !== null && ran >= MONITOR_LAPSE_MIN_S && ran <= MONITOR_LAPSE_MAX_S) {
      return verdict('stuck', 'lapsed and was not re-armed', link, { ...event, endedAt });
    }
    return verdict('done', 'stopped by this lane', link, { ...event, endedAt });
  }
  return verdict('done', 'ended with no exit on record', link, { ...event, endedAt });
}



function hasSuccessor(source: BgWorkSource, ctx: BgRuleContext, endS: number): boolean {
  const label = workLabel(source, ctx.relic);
  const command = workCommand(source, ctx.relic);
  return ctx.peers.some((peer) => {
    if (peer.kind !== 'monitor' || peer.key === source.key) return false;
    const sameWords = sameLabel(label, workLabel(peer, ctx.relic));
    const sameCommand = command !== null && command === workCommand(peer, ctx.relic);
    if (!sameWords && !sameCommand) return false;
    const start = workStartedS(peer, ctx.relic);
    return start !== null && Math.abs(start - endS) <= REARM_WINDOW_S;
  });
}

/* ================================================================================================
 * SUB-AGENTS (design 2.4)
 * ============================================================================================== */

/** What one agent record says, before any ledger or child is consulted. */
interface AgentReading {
  state: BgState;
  why: string;
  lastEvent: string | null;
  lastAt: number | null;
  endedAt: number | null;
  /** The tool it is waiting on, when that is what it is doing. */
  pending: BgPendingTool | null;
}

/** A tool's name in plain words, for a why or a last event. */
function toolWords(name: string): string {
  switch (name) {
    case 'Bash': return 'a command';
    case 'Agent':
    case 'Task': return 'a helper';
    case 'Workflow': return 'a workflow';
    case 'Monitor': return 'a watcher';
    /* A TOOL'S OWN NAME IS A CODE ("mcp__claude_design__read_file"), and this why reaches the
     * detail's state line and the facts line's "Stuck: ..." (human words, fix round 5, 5 Oct 2026),
     * so a tool this list does not name is said as a tool. */
    default: return isCodeWord(name) ? 'a tool' : name;
  }
}

function isAgentTool(name: string): boolean {
  return name === 'Agent' || name === 'Task';
}

/** The last message entry in words (design 1.6): "running a command: <its description>",
 *  "thinking", "writing its answer". */
export function entryWords(last: LastEntry | null): string | null {
  if (last === null || last.role === null) return null;
  if (last.role === 'assistant') {
    if (last.pendingTool !== null) {
      const t = last.pendingTool;
      const lead = t.name === 'Bash' ? 'running a command'
        : isAgentTool(t.name) ? 'started a helper'
          : t.name === 'Workflow' ? 'started a workflow'
            : `using ${t.name}`;
      const quote = plainQuote(t.description);
      return quote === null ? lead : `${lead}: ${quote}`;
    }
    if (last.stopReason === 'end_turn') return 'finished its answer';
    return 'writing its answer';
  }
  return 'thinking';
}

/** DESIGN 2.4 OVER ONE RECORD. Done on an assistant `end_turn`; working when written in the last
 *  {@link BG_AGENT_FRESH_S}; waiting on a pending tool within its limit and stuck past it (a Bash
 *  within its own timeout, default {@link BASH_DEFAULT_TIMEOUT_MS} capped at
 *  {@link BASH_MAX_TIMEOUT_MS}, plus {@link BASH_GRACE_S}; an Agent or Workflow takes its child's
 *  state, which the caller supplies; any other tool within {@link OTHER_TOOL_S}); otherwise the
 *  model is producing, working under {@link SUBAGENT_SILENCE_S} and stuck past it. */
function agentReading(rec: BgAgentRecord, now: number): AgentReading {
  const lastAt = secondsToMs(rec.mtime);
  const silence = now / 1000 - rec.mtime;
  const last = rec.last;
  const lastEvent = entryWords(last);
  const base = { lastEvent, lastAt, endedAt: null, pending: null };
  if (last !== null && last.role === 'assistant' && last.pendingTool === null && last.stopReason === 'end_turn') {
    return { ...base, state: 'done', why: 'finished its answer', endedAt: lastAt };
  }
  if (silence <= BG_AGENT_FRESH_S) return { ...base, state: 'working', why: 'working now' };
  if (last !== null && last.role === 'assistant' && last.pendingTool !== null) {
    const tool = last.pendingTool;
    const quote = plainQuote(tool.description);
    const waitingWhy = `waiting on ${toolWords(tool.name)}${quote === null ? '' : `: ${quote}`}`;
    const pendingBase = { ...base, pending: tool };
    if (tool.name === 'Bash') {
      const timeoutMs = Math.min(tool.timeoutMs ?? BASH_DEFAULT_TIMEOUT_MS, BASH_MAX_TIMEOUT_MS);
      if (silence <= timeoutMs / 1000 + BASH_GRACE_S) return { ...pendingBase, state: 'waiting', why: waitingWhy };
      return { ...pendingBase, state: 'stuck', why: 'its command ran past its time limit' };
    }
    if (isAgentTool(tool.name) || tool.name === 'Workflow') {
      return { ...pendingBase, state: 'waiting', why: waitingWhy };
    }
    if (silence <= OTHER_TOOL_S) return { ...pendingBase, state: 'waiting', why: waitingWhy };
    return {
      ...pendingBase,
      state: 'stuck',
      why: `waiting on ${toolWords(tool.name)} for over ${Math.round(OTHER_TOOL_S / 60)} minutes`,
    };
  }
  if (silence < SUBAGENT_SILENCE_S) return { ...base, state: 'working', why: 'thinking' };
  return {
    ...base,
    state: 'stuck',
    why: `silent for over ${Math.round(SUBAGENT_SILENCE_S / 60)} minutes with nothing pending`,
  };
}

/** A STUCK AGENT'S WHY AS ITS WORKFLOW SAYS IT, with the agent as its subject, so the facts line
 *  reads "Stuck: an agent has been silent for over 10 minutes with nothing pending" and never
 *  "Stuck: a part is stuck: silent for ..." (the Wave 3a check, 29 Sep). The three stuck whys of
 *  {@link agentReading} each read as a clause; any other is kept after "an agent:". The strip and
 *  its tip count how many are stuck. */
export function agentStuckWhy(why: string): string {
  const t = why.trim().replace(/\.+$/u, '');
  if (/^its /u.test(t)) return `an agent's ${t.slice(4)}`;
  if (/^(?:waiting|silent) /u.test(t)) return `an agent has been ${t}`;
  return t === '' ? 'an agent is not making progress' : `an agent: ${t}`;
}

/** A TUI row's own state, for a sub-agent the ledger cannot vouch for: the row is on the screen,
 *  so it is running, and a row that says it waits is waiting. */
function screenState(task: TaskRead): { state: BgState; why: string } {
  if (task.failed !== null && task.failed > 0) {
    return { state: 'stuck', why: task.failed === 1 ? 'one part failed' : `${task.failed} parts failed` };
  }
  if (task.rest.some((c) => /\b(?:waiting|awaiting)\b/i.test(c))) {
    return { state: 'waiting', why: 'waiting, as the screen shows' };
  }
  return { state: 'working', why: 'working, as the screen shows' };
}

/** The worst state of several, by the bar's own order: stuck, working, waiting, done. */
function combine(states: readonly BgState[]): BgState | null {
  for (const s of ['stuck', 'working', 'waiting', 'done'] as const) {
    if (states.includes(s)) return s;
  }
  return null;
}

/** Design 2.4. From the `A` record when the far side sent one, else the ledger's proof. */
export function subagentVerdict(source: BgSubagentSource, ctx: BgRuleContext): BgVerdict {
  return subagentAt(source, ctx, 0);
}

function subagentAt(source: BgSubagentSource, ctx: BgRuleContext, depth: number): BgVerdict {
  /* A SUB-AGENT THE LANE ONLY DECLARED is a claim no record can prove, so it waits in the words a
   * Codex row's claim uses and never reads as working; it is never a relic's either, because the
   * sidecar, not the ledger, holds it. */
  if (source.declared) {
    return verdict('waiting', 'said to be running, not yet confirmed', gone('no record on file for this helper'));
  }
  /* A RELIC LEDGER GIVES THIS ROW NOTHING (design 2.1): its proof, record and dropped list belong to
   * an earlier session. The screen's row is the only witness left, and without one there is no
   * state to give, which the why says in the relic sentence. */
  if (ctx.relic !== null) {
    const noRecord = gone('no record on file for this helper');
    if (source.task !== null) {
      const s = screenState(source.task);
      return verdict(s.state, s.why, noRecord);
    }
    return verdict('waiting', ctx.relic, noRecord);
  }
  const item = source.item;
  const link = item?.record ? remote(ctx.host, item.record, 'record') : gone('no record on file for this helper');
  if (source.gone !== null) {
    const endedAt = secondsToMs(source.gone.at);
    return verdict('done', 'finished', link, { endedAt, lastAt: endedAt });
  }
  const id = item?.id ?? null;
  const rec = id === null ? undefined : ctx.block?.agents.find((a) => a.agentId === id);
  if (rec !== undefined) {
    const r = agentReading(rec, ctx.now);
    if (r.state === 'waiting' && r.pending !== null && isAgentTool(r.pending.name)
      && item !== null && depth < LANE_AGENT_MAX_DEPTH) {
      const child = childState(item, ctx, depth);
      if (child !== null) {
        return verdict(child.state, child.why, link, { lastEvent: r.lastEvent, lastAt: r.lastAt });
      }
    }
    return verdict(r.state, r.why, link, { lastEvent: r.lastEvent, lastAt: r.lastAt, endedAt: r.endedAt });
  }
  if (item === null) {
    if (source.task !== null) {
      const s = screenState(source.task);
      return verdict(s.state, s.why, link);
    }
    return verdict('waiting', 'no record of it yet', link);
  }
  /* NO RECORD ON THE BLOCK: the ledger's own proof word decides. `pending` is the hook's 30 s
   * grace; `unproven` holds for {@link UNPROVEN_S} and then is stuck; any other word (open,
   * ledger, or none on an older ledger) is the ledger naming a running helper. */
  if (item.proof === 'pending') return verdict('waiting', 'starting up', link);
  if (item.proof === 'unproven') {
    const started = secondsToMs(item.startedAt);
    if (started !== null && ctx.now - started > UNPROVEN_S * 1000) {
      return verdict('stuck', `no record shows it running after ${Math.round(UNPROVEN_S / 60)} minutes`, link);
    }
    return verdict('waiting', 'not yet confirmed running', link);
  }
  return verdict('working', 'running', link);
}

/** AN AGENT TOOL TAKES ITS CHILD'S STATE (design 2.4): the helpers this sub-agent started, as the
 *  ledger nests them, each by this same rule. Null when it started none the ledger names. */
function childState(item: LaneAgentNode, ctx: BgRuleContext, depth: number): { state: BgState; why: string } | null {
  const children = item.children ?? [];
  if (children.length === 0) return null;
  const states = children.map((child) => subagentAt(
    { kind: 'subagent', key: `subagent:${child.id ?? ''}`, item: child, task: null, gone: null },
    ctx,
    depth + 1,
  ).state);
  const worst = combine(states);
  switch (worst) {
    case 'stuck': return { state: 'stuck', why: 'a helper it started is stuck' };
    case 'working': return { state: 'working', why: 'a helper it started is working' };
    case 'waiting': return { state: 'waiting', why: 'waiting on a helper it started' };
    case 'done': return { state: 'working', why: 'reading its helper\'s answer' };
    default: return null;
  }
}

/* ================================================================================================
 * WORKFLOWS (design 2.5)
 * ============================================================================================== */

/** The newest journal line in words ("<label> started in <phase>"), at the journal's mtime. A
 *  label or phase that is not a plain sentence is left out rather than shown as a code. */
function journalEvent(run: BgRunRecord): string | null {
  const line = run.startedLines[run.startedLines.length - 1];
  if (line === undefined) return null;
  const label = plainQuote(line.label);
  const phase = judge(line.phase, BG_ESTATE_WORDS, true) === null ? (line.phase as string).trim() : null;
  const head = label === null ? 'a part started' : `${label} started`;
  return phase === null ? head : `${head} in ${phase}`;
}

/** Why a workflow the lane stopped is paused, as the detail says it after "Paused". */
export const BG_PAUSED_WHY = 'by this lane';

/** Design 2.5. Done only on a terminal record saying completed (never from N reaching M); stuck on
 *  any other terminal status, a failed count on the screen, any open agent stuck by 2.4, or an
 *  open agent with no record a minute after the journal last moved; working when any open agent
 *  works; waiting when every open agent waits. */
export function workflowVerdict(source: BgWorkflowSource, ctx: BgRuleContext): BgVerdict {
  const run = source.runId === null ? null : findRun(ctx.block, source.runId);
  const dir = ctx.block?.session?.tasksDir ?? null;
  if (run === null) {
    const link = gone('no record of this run on file');
    if (source.task !== null) {
      const s = screenState(source.task);
      return verdict(s.state, s.why, link);
    }
    return verdict('waiting', 'no record of this run yet', link);
  }
  const lastAt = secondsToMs(run.journalMtime);
  const lastEvent = journalEvent(run);
  const running = run.journal !== null ? remote(ctx.host, run.journal, 'journal') : gone('its journal is not on record');
  if (run.status !== null) {
    const endedAt = secondsToMs(run.terminalMtime) ?? lastAt;
    const result = run.taskId !== null && dir !== null
      ? remote(ctx.host, `${dir.replace(/\/+$/, '')}/${run.taskId}.output`, 'result')
      : gone('its result is not on record');
    if (run.status === 'completed') return verdict('done', 'finished', result, { lastEvent, lastAt, endedAt });
    

    if (run.status === 'killed') return verdict('paused', BG_PAUSED_WHY, result, { lastEvent, lastAt, endedAt });
    return verdict('stuck', `ended without finishing (${run.status})`, result, { lastEvent, lastAt, endedAt });
  }
  const extra = { lastEvent, lastAt };
  if (source.task !== null && source.task.failed !== null && source.task.failed > 0) {
    const n = source.task.failed;
    return verdict('stuck', n === 1 ? 'one part failed' : `${n} parts failed`, running, extra);
  }
  const resultIds = new Set(run.resultIds);
  const openIds = [...new Set(run.startedLines
    .map((l) => l.agentId)
    .filter((a): a is string => a !== null && !resultIds.has(a)))];
  const block = ctx.block;
  const readings: AgentReading[] = [];
  let missing = 0;
  for (const id of openIds) {
    const rec = block?.agents.find((a) => a.agentId === id);
    if (rec === undefined) missing += 1;
    else readings.push(agentReading(rec, ctx.now));
  }
  const stuck = readings.find((r) => r.state === 'stuck');
  if (stuck !== undefined) return verdict('stuck', agentStuckWhy(stuck.why), running, extra);
  /* A STARTED AGENT WITH NO RECORD FILE AFTER A MINUTE. Every started line is at least as old as
   * the journal's last write, so a journal quiet for {@link WORKFLOW_RECORD_WAIT_S} dates every
   * start. It is judged only while the block's `A` list is under its cap, since a capped list
   * leaves real records out. */
  const capped = (block?.agents.length ?? 0) >= BG_AGENTS_MAX;
  if (missing > 0 && !capped && block !== null && ctx.now / 1000 - run.journalMtime > WORKFLOW_RECORD_WAIT_S) {
    return verdict('stuck', missing === 1 ? 'a part never started its record' : `${missing} parts never started their records`, running, extra);
  }
  const states = readings.map((r) => r.state);
  if (states.includes('working') || missing > 0) return verdict('working', 'working', running, extra);
  if (states.length > 0 && states.every((s) => s === 'waiting')) {
    return verdict('waiting', readings.length === 1 ? readings[0].why : 'every open part is waiting', running, extra);
  }
  if (openIds.length === 0) {
    return verdict('working', run.started === 0 ? 'starting' : 'between parts', running, extra);
  }
  return verdict('working', 'working', running, extra);
}

/* ================================================================================================
 * CODEX ROUNDS AND JOBS (design 2.6)
 * ============================================================================================== */

/** The desk's liveness word leads with one of these (dmux-codex-worker-writer.py desk_row). */
type DeskWord =
  | 'alive' | 'first-beat' | 'stale' | 'pending' | 'unproven' | 'unknown' | 'unreadable'
  | 'undelivered' | 'beat-stopped' | 'never-beat' | 'dead' | 'finished' | 'other';

function deskWord(word: string): DeskWord {
  const w = word.trim();
  if (/^alive\b/.test(w)) return 'alive';
  if (/^waiting \d+s for its first beat/.test(w)) return 'first-beat';
  if (/^STALE\b/.test(w)) return 'stale';
  if (/^pending\b/.test(w)) return 'pending';
  if (/^UNPROVEN\b/.test(w)) return 'unproven';
  if (/^UNKNOWN\b/.test(w)) return 'unknown';
  if (/^UNREADABLE\b/.test(w)) return 'unreadable';
  if (/^UNDELIVERED\b/.test(w)) return 'undelivered';
  if (/^beat stopped\b/.test(w)) return 'beat-stopped';
  if (/^never beat\b/.test(w)) return 'never-beat';
  if (/^DEAD\b/.test(w)) return 'dead';
  if (/^FINISHED\b/.test(w)) return 'finished';
  return 'other';
}

/** How long the desk has gone unproven: the seconds the word itself names ("no beat in 250s"),
 *  else the time since its take. */
function deskAgeS(word: string, source: BgWorkerSource, now: number): number | null {
  const m = /(\d+)s\b/.exec(word);
  if (m) return Number(m[1]);
  const since = source.entry.item?.runSince ?? source.entry.item?.startedAt ?? null;
  return since === null ? null : now / 1000 - since;
}

/** The desk's last check in, off "beat 12s ago" in its word. */
function deskBeat(word: string, now: number): { lastEvent: string | null; lastAt: number | null } {
  const m = /beat (\d+)s ago/.exec(word) ?? /, (\d+)s ago/.exec(word);
  if (!m) return { lastEvent: null, lastAt: null };
  return { lastEvent: 'checked in', lastAt: now - Number(m[1]) * 1000 };
}

/** A `D` receipt for this row's take. The worker row does not carry its take id (laneIntel reads
 *  the desk block's `taken_at` and not its `take_id`), so a receipt matches only when its take id
 *  stands as a whole word in the row's label, liveness word or log. */
function deskReceipt(source: BgWorkerSource, ctx: BgRuleContext): 'finished' | 'gone' | null {
  const desks = ctx.block?.desks ?? [];
  if (desks.length === 0) return null;
  const { item, row } = source.entry;
  const text = [item?.label, item?.purpose, item?.log, row?.label, row?.purpose].filter(Boolean).join(' ');
  const words = new Set(text.split(/[\s,;:()[\]/]+/u));
  const hit = desks.find((d) => words.has(d.takeId));
  return hit?.outcome ?? null;
}

function workerLink(source: BgWorkerSource, ctx: BgRuleContext): BgLink {
  const log = source.n === null ? undefined : ctx.block?.logs.find((l) => l.n === source.n);
  const path = log?.path ?? source.entry.item?.log ?? null;
  return path === null ? gone('no log on record') : remote(ctx.host, path, 'log');
}

/** Design 2.6, for Codex rounds and jobs alike. Working when the far side's live pid set holds it;
 *  waiting on a claim not yet proven; stuck on a log silent past {@link CODEX_LOG_SILENCE_S} or a
 *  desk that stopped checking in; done on a finished receipt. A row that vanished is done by the
 *  model's memory, not here. Plugin job files are never read as liveness: twelve say "running"
 *  with logs 644 to 1313 hours old (reader). */
export function workerVerdict(source: BgWorkerSource, ctx: BgRuleContext): BgVerdict {
  const link = workerLink(source, ctx);
  const { item, row, read } = source.entry;
  const receipt = deskReceipt(source, ctx);
  if (receipt === 'finished') return verdict('done', 'finished', link);
  if (receipt === 'gone') return verdict('stuck', 'it stopped without finishing', link);
  if (isDeskWorker(source)) return deskVerdict(source, ctx, link);
  const log = source.n === null ? undefined : ctx.block?.logs.find((l) => l.n === source.n);
  const extra = log === undefined ? {} : { lastEvent: lastEventWords(log.lastLine), lastAt: secondsToMs(log.mtime) };
  if (log !== undefined && ctx.now / 1000 - log.mtime > CODEX_LOG_SILENCE_S) {
    return verdict('stuck', `its log has been silent for over ${Math.round(CODEX_LOG_SILENCE_S / 60)} minutes`, link, extra);
  }
  if (item !== null) {
    if (item.proof === 'observed') return verdict('working', 'running', link, extra);
    return verdict('waiting', 'said to be running, not yet confirmed', link, extra);
  }
  if (row !== null) {
    if (row.proof === null || row.proof === 'observed' || row.proof === 'heartbeat') {
      return verdict('working', 'running', link, extra);
    }
    return verdict('waiting', 'said to be running, not yet confirmed', link, extra);
  }
  if (read !== null) return verdict('working', 'working, as the screen shows', link, extra);
  return verdict('waiting', 'no record of it yet', link, extra);
}

function deskVerdict(source: BgWorkerSource, ctx: BgRuleContext, link: BgLink): BgVerdict {
  const word = source.entry.item?.purpose ?? source.entry.row?.purpose ?? '';
  const beat = deskBeat(word, ctx.now);
  const kind = deskWord(word);
  const late = (why: string, early: string): BgVerdict => {
    const age = deskAgeS(word, source, ctx.now);
    return age !== null && age > DESK_DEAD_S
      ? verdict('stuck', why, link, beat)
      : verdict('waiting', early, link, beat);
  };
  switch (kind) {
    /* HUMAN WORDS, FIX ROUND 1 (5 Oct 2026): "running" alone, because the detail's Last event fact
     * already says "checked in, just now" off the same beat, and a why that said it too read
     * "Working running, and checked in recently" under "Codex helper · Working". */
    case 'alive': return verdict('working', 'running', link, beat);
    case 'first-beat': return verdict('waiting', 'starting, not checked in yet', link, beat);
    case 'stale': return verdict('waiting', 'has not checked in for a few minutes', link, beat);
    

    case 'pending': return verdict('waiting', 'starting', link, beat);
    case 'unproven': return late('not confirmed running for over five minutes', 'not yet confirmed running');
    case 'unknown': return late('its state could not be confirmed for over five minutes', 'its state is not yet confirmed');
    case 'unreadable': return late('its check in could not be read for over five minutes', 'its check in could not be read');
    case 'undelivered':
      if (/\bstalled\b/.test(word)) return verdict('stuck', 'its task never reached it', link, beat);
      return late('its task never reached it', 'its task has not reached it yet');
    case 'beat-stopped': return verdict('stuck', 'stopped checking in', link, beat);
    case 'never-beat': return verdict('stuck', 'never checked in', link, beat);
    case 'dead': return verdict('stuck', 'it stopped without finishing', link, beat);
    case 'finished': return verdict('done', 'finished', link, beat);
    default: return verdict('waiting', 'its state is not yet confirmed', link, beat);
  }
}

/* ================================================================================================
 * DISPATCH AND THE RELIC TEST
 * ============================================================================================== */

/** Every source to its own kind's rule. This dispatch is final. */
export function backgroundVerdict(source: BgSource, ctx: BgRuleContext): BgVerdict {
  switch (source.kind) {
    case 'shell': return shellVerdict(source, ctx);
    case 'monitor': return monitorVerdict(source, ctx);
    case 'subagent': return subagentVerdict(source, ctx);
    case 'workflow': return workflowVerdict(source, ctx);
    case 'codex':
    case 'job': return workerVerdict(source, ctx);
  }
}

/** The session id a transcript path names: its basename without `.jsonl`. */
function transcriptSession(path: string): string {
  const base = path.split('/').filter((p) => p !== '').pop() ?? '';
  return base.replace(/\.jsonl$/u, '');
}

/** Design 2.1: the relic sentence ({@link BG_FOOT}.relic) when the ledger is DMUX-DEAD, or a live
 *  ledger whose `transcript` basename is not the bound session id; null when the ledger can be
 *  trusted or there is no binding to judge it by. 10 of 19 live server lanes carried a relic on
 *  28 Sep (reader), so this is the ordinary case, not an edge. */
export function ledgerRelic(ledger: BgLedger, block: BackgroundBlock | null): string | null {
  if (ledger.kind !== 'items') return null;
  if (ledger.dead !== null) return BG_FOOT.relic;
  const sid = block?.session?.sessionId ?? null;
  const transcript = ledger.transcript ?? null;
  if (sid === null || transcript === null || transcript.trim() === '') return null;
  return transcriptSession(transcript) === sid ? null : BG_FOOT.relic;
}




/** Names a sentence writes in their own form (TRANSPARENCY.md section 1), each matched as a whole
 *  word only: never inside a longer word, a code (dmux-pty, codex-gamma), a path or a web address. */
const PROPER_NAMES: ReadonlyMap<string, string> = new Map([
  ['dmux', 'SIMUX'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku'], ['fable', 'Fable'],
  ['codex', 'Codex'], ['astra', 'Astra'], ['claude', 'Claude'], ['chrome', 'Chrome'], ['mac', 'Mac'],
  ['macos', 'macOS'], ['github', 'GitHub'],
]);
const PROPER_NAME_RE = new RegExp(
  `(?<![A-Za-z0-9_\\-/.@])(${[...PROPER_NAMES.keys()].join('|')})(?![A-Za-z0-9_\\-/@]|\\.[A-Za-z0-9])`,
  'giu',
);



export function displaySentence(text: string | null | undefined): string {
  let t = (text ?? '').trim();
  if (t === '') return '';
  t = t.replace(PROPER_NAME_RE, (word: string) => {
    const low = word.toLowerCase();
    const plainCase = word === low || word === `${low.charAt(0).toUpperCase()}${low.slice(1)}`;
    return plainCase ? PROPER_NAMES.get(low) ?? word : word;
  });
  const first = t.split(/\s/u)[0] ?? '';
  if (/^[a-z]/u.test(t) && !LOWER_BRANDS.has(first.toLowerCase().replace(/[^a-z]/gu, ''))) {
    t = `${t.charAt(0).toUpperCase()}${t.slice(1)}`;
  }
  /* One trailing full stop goes; an ellipsis written as three dots stays one. */
  return t.replace(/(?<!\.)\.$/u, '');
}

/** THE MODEL, NAMED IN PLAIN WORDS (TRANSPARENCY.md section 2): claude-opus-5-5 is "Opus 5.5",
 *  claude-sonnet-5-5 "Sonnet 5.5", any claude-haiku-4-5 "Haiku 4.5", claude-fable-5-2 "Fable 5.2" (any Claude id
 *  with a whole version reads as its family and that version),
 *  gpt-6-astra "Astra" and gpt-6-sol "Sol", and a Codex id with a point release by its own parts,
 *  gpt-6.1-sol "GPT 6.1 Sol". An id with no version reads as itself with its "claude-" prefix dropped,
 *  never a guess at a friendlier name. */
export function modelName(id: string): string {
  const t = id.trim();
  switch (t) {
    case 'claude-opus-5-5': return 'Opus 5.5';
    case 'claude-sonnet-5-5': return 'Sonnet 5.5';
    case 'gpt-6-astra': return 'Astra';
    case 'gpt-6-sol': return 'Sol';
    default: {
      if (t.startsWith('claude-haiku-4-5')) return 'Haiku 4.5';
      /* THE ONE NAME RULE (lib/modelName `modelDisplayName`) names every plain Claude id and every Codex id with a
       * whole or a point version, so a model no line here names reads right the day it runs. What it leaves raw
       * falls to the older readings below, unchanged. */
      const ruled = modelDisplayName(t);
      if (ruled !== t) return ruled;
      

      const claude = readClaudeModel(t);
      if (claude !== null && claude.version !== null && t.includes('claude-')) {
        return `${claude.family.charAt(0).toUpperCase()}${claude.family.slice(1)} ${claude.version}`;
      }
      /* A CODEX MODEL WITH A POINT RELEASE reads as its maker writes it, "GPT 6.1 Sol" for
       * gpt-6.1-sol (option 4, the Codex gauge's name), so the estate's next Codex model
       * (codex-model.conf decides, never this file) reads right without a new line here. */
      const gpt = /^gpt-(\d+\.\d+)-([a-z]+)$/u.exec(t);
      if (gpt !== null) return `GPT ${gpt[1]} ${gpt[2].charAt(0).toUpperCase()}${gpt[2].slice(1)}`;
      return t.replace(/^claude-/u, '');
    }
  }
}

/** A list in words: "A", "A and B", "A, B and C". */
export function andList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Several model ids in words, each named once, in the order given (most used first): "Opus 5.5
 *  and Sonnet 5.5"; three or more read "Opus 5.5, Sonnet 5.5 and Haiku 4.5". */
export function modelListWords(ids: readonly string[]): string {
  const names: string[] = [];
  for (const id of ids) {
    const name = modelName(id);
    if (name !== '' && !names.includes(name)) names.push(name);
  }
  return andList(names);
}

/** The facts line's kind words (TRANSPARENCY.md section 1). The pill face keeps its shorter word
 *  (BG_KIND_WORDS: Workflow, Sub-agent, Codex, Monitor, Shell, Job) because it has room for less. */
export const BG_FACT_KIND_WORDS: Readonly<Record<BgKind, string>> = {
  workflow: 'Dynamic workflow',
  subagent: 'Sub-agent',
  codex: 'Codex helper',
  monitor: 'Monitor',
  shell: 'Shell command',
  job: 'Scheduled job',
};

/** The model slot for work that runs no AI model: a shell, a monitor or a scheduled job. */
export const BG_NO_MODEL = 'No model';
/** The model slot when a record should say and none does. Never a guess. */
export const BG_MODEL_NOT_REPORTED = 'Model not reported';
/** The facts line's joint: space, middle dot, space. */
export const BG_FACT_JOINT = ' · ';

/** The kinds that run an AI model. */
const AI_KINDS: ReadonlySet<BgKind> = new Set(['workflow', 'subagent', 'codex']);

/** THE MODEL FACT OF ONE PIECE OF WORK, from its own record (TRANSPARENCY.md section 2):
 *  - a sub-agent: the `AM` record for its agent id, the first assistant message of its own
 *    transcript;
 *  - a workflow: its agents' models, most used first, from the same records;
 *  - a Codex round: the model its own log's header names (`LM`); else, for a round that is not the
 *    computer use desk, the estate's Codex setting (`CM`) when that file has not changed since the
 *    round started, which the detail marks; else not reported;
 *  - a shell, a monitor or a scheduled job: no AI model. */
export function rowModelOf(
  source: BgSource,
  block: BackgroundBlock | null,
  team: readonly BgFlowAgent[] = [],
): BgRowModel {
  const none: BgRowModel = { ids: [], counts: [], source: 'none' };
  const unreported: BgRowModel = { ids: [], counts: [], source: 'unreported' };
  switch (source.kind) {
    case 'shell':
    case 'monitor':
    case 'job':
      return none;
    case 'subagent': {
      const id = source.item?.id ?? source.gone?.id ?? null;
      const hit = id === null ? undefined : (block?.agentModels ?? []).find((m) => m.agentId === id);
      return hit === undefined ? unreported : { ids: [hit.model], counts: [1], source: 'record' };
    }
    case 'workflow': {
      const tally = new Map<string, number>();
      for (const agent of team) {
        if (agent.model !== null) tally.set(agent.model, (tally.get(agent.model) ?? 0) + 1);
      }
      if (tally.size === 0) return unreported;
      /* Most used first; a tie keeps the order the run first used them in. */
      const ids = [...tally.keys()].map((id, born) => ({ id, born, n: tally.get(id) as number }))
        .sort((a, b) => b.n - a.n || a.born - b.born);
      return { ids: ids.map((e) => e.id), counts: ids.map((e) => e.n), source: 'record' };
    }
    case 'codex': {
      const log = source.n === null ? undefined : (block?.logModels ?? []).find((m) => m.n === source.n);
      if (log !== undefined) return { ids: [log.model], counts: [1], source: 'record' };
      const setting = block?.codexSetting ?? null;
      const start = source.entry.item?.runSince ?? source.entry.item?.startedAt ?? source.entry.row?.startedAt ?? null;
      if (setting !== null && !isDeskWorker(source) && start !== null && setting.mtime <= start) {
        return { ids: [setting.model], counts: [1], source: 'setting' };
      }
      return unreported;
    }
  }
}

/** A row's model fact, or the kind's own default for a row built before the model was read. */
function modelOfRow(row: BgRow): BgRowModel {
  if (row.model !== undefined) return row.model;
  return AI_KINDS.has(row.kind)
    ? { ids: [], counts: [], source: 'unreported' }
    : { ids: [], counts: [], source: 'none' };
}

/** THE MODEL SLOT OF THE FACTS LINE: "Opus 5.5", "Opus 5.5 and Sonnet 5.5", "No model" or
 *  "Model not reported". Where a Codex round's model came from its setting rather than its log is
 *  said only on the detail ({@link bgModelSourceWords}). */
export function bgModelWords(row: BgRow): string {
  const model = modelOfRow(row);
  if (model.source === 'none') return BG_NO_MODEL;
  if (model.ids.length === 0) return BG_MODEL_NOT_REPORTED;
  return modelListWords(model.ids);
}

/** Where the model came from, as the detail says it; null for work that runs no model. */
export function bgModelSourceWords(row: BgRow): string | null {
  const model = modelOfRow(row);
  switch (model.source) {
    case 'none': return null;
    case 'unreported': return 'No record of this work names its model.';
    case 'setting': return "Read from the estate's Codex model setting, which has not changed since this round started. Its own log names no model.";
    case 'record':
      return row.kind === 'codex'
        ? "Read from the round's own log."
        : row.kind === 'workflow'
          ? "Read from each helper's own record of its work."
          : 'Read from its own record of its work.';
  }
}

/** A duration in the words a person uses: "under a minute", "12 min", "1 hr 5 min", "3 days".
 *  Never a clock time, so no reader's time zone can be got wrong. */
export function bgSpanWords(ms: number): string {
  const mins = Math.floor(Math.max(0, ms) / 60_000);
  if (mins < 1) return 'under a minute';
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    const rest = mins % 60;
    return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`;
  }
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day' : `${days} days`;
}

/** "3 min ago", or "just now" under a minute. */
function agoWords(at: number, now: number): string {
  return now - at < 60_000 ? 'just now' : `${bgSpanWords(now - at)} ago`;
}

/** THE STATE IN THE FACTS LINE'S WORDS (TRANSPARENCY.md section 1, part 3, in design 0.1 rule 3's
 *  words): Working, Waiting for its turn, Watching (a monitor's waiting, its job), Done, and Stuck
 *  with its plain reason ("Stuck: lapsed and was not re-armed"). */
export function bgStateWords(row: Pick<BgRow, 'kind' | 'state' | 'why'>): string {
  switch (row.state) {
    case 'working': return 'Working';
    case 'waiting': return row.kind === 'monitor' ? 'Watching' : 'Waiting for its turn';
    case 'done': return 'Done';
    case 'stuck': {
      /* The why only when a helper panel may say it (human words, fix round 5, 5 Oct 2026): a far
       * side status or a tool's own name is never drawn after "Stuck:". */
      const why = displaySentence(bgPanelWhy(row.why)).replace(/^Stuck[:,]?\s*/iu, '');
      return why === '' ? 'Stuck' : `Stuck: ${why.charAt(0).toLowerCase()}${why.slice(1)}`;
    }
    case 'paused': return `Paused ${BG_PAUSED_WHY}`;
  }
}

/** "3 of 5 agents done", and "1 of 1 agent done" in the singular. */
export function bgAgentsDoneWords(done: number, started: number): string {
  return `${done} of ${started} ${started === 1 ? 'agent' : 'agents'} done`;
}

/** A workflow's count, or, when no record counts a single agent yet (a run the screen shows with
 *  no count, a journal with no started line), that it has none yet, rather than "0 of 0". */
export const BG_NO_AGENT_COUNT = 'No agent count yet';
export function bgTeamCountWords(done: number, started: number): string {
  return done === 0 && started === 0 ? BG_NO_AGENT_COUNT : bgAgentsDoneWords(done, started);
}

/** THE PROGRESS SLOT: a workflow's "3 of 5 agents done" then, while it runs, "Now: <phase>" through
 *  the heading judge and displaySentence, and "Stuck: <why>" when it is stuck; any other piece of
 *  work's state in words ({@link bgStateWords}). */
export function bgProgressParts(row: BgRow): string[] {
  const flow = row.workflow;
  if (row.kind !== 'workflow' || flow === null) return [bgStateWords(row)];
  const parts = [bgTeamCountWords(flow.done, flow.started)];
  /* A failed count is said once: in the stuck reason when that is why it is stuck. */
  const failedWhy = row.state === 'stuck' && /\bfailed\b/u.test(row.why);
  if (flow.failed !== null && flow.failed > 0 && !failedWhy) parts.push(`${flow.failed} failed`);
  if (flow.queued !== undefined && flow.queued !== null && flow.queued > 0) parts.push(`${flow.queued} queued`);
  const live = row.state === 'working' || row.state === 'waiting';
  const phases = live ? phaseWords(flow.phases) : null;
  if (phases !== null) parts.push(`Now: ${displaySentence(phases)}`);
  /* A running workflow's count says it is working; a waiting or stuck one says so in words. */
  if (row.state === 'stuck' || row.state === 'waiting') parts.push(bgStateWords(row));
  return parts;
}

/** THE TIME SLOT: "Running 12 min" while it works, "for 12 min" beside a waiting or stuck state, "Finished 3 min ago" once done, "Stopped 3 min
 *  ago" once stuck at an end; null when nothing on record dates it, rather than a guess.
 *
 *  BESIDE THE WORD "Working" THE TIME IS THE SPAN ALONE (the hub test of ship Y, 6 Oct 2026, read "Codex helper ·
 *  Working · Running 8 min": the state said twice). A caller that draws the time next to the row's own "Working"
 *  passes `besideWorking`, and a working row then says "8 min", as a workflow's agent line already does ("Working ·
 *  4 min", {@link bgTeamFacts}). A time drawn alone, with no state word beside it, keeps "Running 8 min", which is
 *  then the only word that says the work runs. */
export function bgTimeWords(
  row: Pick<BgRow, 'state' | 'startedAt' | 'endedAt'> & { kind?: BgRow['kind'] }, now: number, besideWorking = false,
): string | null {
  if (row.state === 'done') {
    if (row.endedAt !== null) return `Finished ${agoWords(row.endedAt, now)}`;
    return null;
  }
  if (row.state === 'stuck' && row.endedAt !== null) return `Stopped ${agoWords(row.endedAt, now)}`;
  /* Paused says when, and never "Running": the run has stopped and waits to be started again. */
  if (row.state === 'paused') return row.endedAt !== null ? `Paused ${agoWords(row.endedAt, now)}` : null;
  if (row.startedAt === null) return null;
  /* A row that is not working says its time without a second state: "Waiting for its turn · for 3 min",
   * never "Waiting for its turn · Running 3 min". */
  /* A monitor's waiting state reads "Watching", which is its work, so its time stays "Running". */
  if ((row.state === 'waiting' && row.kind !== 'monitor') || row.state === 'stuck') return `for ${bgSpanWords(now - row.startedAt)}`;
  if (besideWorking && row.state === 'working') return bgSpanWords(now - row.startedAt);
  return `Running ${bgSpanWords(now - row.startedAt)}`;
}



export function bgFactsLine(row: BgRow, now: number): string {
  const progress = bgProgressParts(row);
  const parts = [BG_FACT_KIND_WORDS[row.kind], ...progress];
  const time = bgTimeWords(row, now, row.state === 'working' && progress.includes(bgStateWords(row)));
  if (time !== null) parts.push(time);
  return parts.join(BG_FACT_JOINT);
}

/** THE STATE AND ITS WHY ON A TIP, said once (the Wave 3a check, 29 Sep): led by `lead`, then the why
 *  only where it adds to the lead ({@link stateClause}, with the row's kind, so a monitor's
 *  "watching" repeats its "Watching"), and nothing at all when the facts line beside it already says
 *  the very same thing ("Watching", "Working", "Stuck: lapsed and was not re-armed"). Empty then. */
export function bgTipStateClause(row: Pick<BgRow, 'kind' | 'state' | 'why'>, lead: string, facts: string): string {
  const clause = stateClause(lead, row.state, row.why, row.kind);
  const said = facts.split(BG_FACT_JOINT);
  if (said.includes(clause.replace(/\.+$/u, ''))) return '';
  if (row.state === 'stuck' && said.some((part) => part === 'Stuck' || part.startsWith('Stuck: '))) return '';
  return clause;
}

/** One facts line from its parts, for a surface that is not a background row (the kept sub-agents
 *  sheet): the same order and the same joint, a part with nothing to say left out. */
export function factsLineOf(parts: readonly (string | null | undefined)[]): string {
  return parts.filter((p): p is string => typeof p === 'string' && p.trim() !== '').join(BG_FACT_JOINT);
}

/* ------------------------------------------------------------------------------------------------
 * A DYNAMIC WORKFLOW'S WHOLE TEAM (TRANSPARENCY.md section 3)
 * --------------------------------------------------------------------------------------------- */

/** EVERY AGENT A RUN HAS STARTED, in journal order: done when the journal holds its result, else
 *  the sub-agent rule over its own `A` record (design 2.4), else waiting (no record written yet, or
 *  one the block's cap left out), each with the model its own transcript names (`AM`). An agent
 *  whose started line fell off the block's capped started list but whose result is on record is
 *  added at the end as done, so the team is never shorter than its result count. */
export function workflowTeam(run: BgRunRecord, block: BackgroundBlock | null, now: number): BgFlowAgent[] {
  const results = new Set(run.resultIds);
  const models = new Map((block?.agentModels ?? []).map((m) => [m.agentId, m.model] as const));
  const out: BgFlowAgent[] = [];
  const seen = new Set<string>();
  for (const line of run.startedLines) {
    const id = line.agentId;
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    let state: BgState = 'done';
    if (!results.has(id)) {
      const rec = block?.agents.find((a) => a.agentId === id);
      /* An agent of a run the lane stopped is paused with it, never stuck by its silence. */
      state = run.status === 'killed' ? 'paused' : rec === undefined ? 'waiting' : agentReading(rec, now).state;
    }
    out.push({ agentId: id, label: line.label, phase: line.phase, state, model: models.get(id) ?? null });
  }
  for (const id of run.resultIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ agentId: id, label: null, phase: null, state: 'done', model: models.get(id) ?? null });
  }
  return out;
}

/** One segment of the progress strip, one agent: a solid ink robot when done, a solid clay robot that
 *  bobs when working, an outline robot when waiting, a still clay outline when stuck (BgStrip). */
export interface BgStripSegment {
  key: string;
  state: BgState;
}

/** THE STRIP'S SEGMENTS: one per agent of the team, then, for agents the run's own count names
 *  that no record on this read shows (the screen's count ran ahead of the journal, or the block's
 *  started list was capped), filled ones up to its done count and hollow ones after, so the strip
 *  is as long as the "M" of "N of M" and fills as far as its "N". */
export function bgStripSegments(flow: BgWorkflow): BgStripSegment[] {
  const team = flow.agents ?? [];
  const out: BgStripSegment[] = team.map((a) => ({ key: a.agentId, state: a.state }));
  let doneMore = Math.max(0, flow.done - team.filter((a) => a.state === 'done').length);
  for (let i = out.length; i < flow.started; i += 1) {
    out.push({ key: `counted-${i}`, state: doneMore > 0 ? 'done' : 'waiting' });
    if (doneMore > 0) doneMore -= 1;
  }
  return out;
}

/** THE STRIP'S ACCESSIBLE NAME: "3 of 5 agents done, 1 working, 1 waiting", and ", 1 stuck" when an
 *  agent is. The done count is the facts line's own, so the two never disagree. */
export function bgStripLabel(flow: BgWorkflow): string {
  const segments = bgStripSegments(flow);
  const count = (state: BgState): number => segments.filter((s) => s.state === state).length;
  const parts = [bgAgentsDoneWords(flow.done, Math.max(flow.started, segments.length))];
  if (count('working') > 0) parts.push(`${count('working')} working`);
  if (count('waiting') > 0) parts.push(`${count('waiting')} waiting`);
  if (count('paused') > 0) parts.push(`${count('paused')} paused`);
  if (count('stuck') > 0) parts.push(`${count('stuck')} stuck`);
  return parts.join(', ');
}



export function bgTeamFacts(state: BgState, durationMs: number | null): string {
  const stateWord = state === 'working' ? 'Working'
    : state === 'waiting' ? 'Waiting for its turn'
      : state === 'done' ? 'Done' : state === 'paused' ? 'Paused' : 'Stuck';
  return factsLineOf([stateWord, durationMs === null ? null : bgSpanWords(durationMs)]);
}

/* ------------------------------------------------------------------------------------------------
 * THE SHEET'S SUMMARY (TRANSPARENCY.md section 5)
 * --------------------------------------------------------------------------------------------- */

/** What an empty sheet's summary says, with no models line. */
export const BG_SUMMARY_NOTHING = 'Nothing is running in the background.';

/** A kind counted in the summary's words. */
function kindCount(kind: BgKind, n: number): string {
  const one = n === 1;
  switch (kind) {
    case 'workflow': return `${n} dynamic ${one ? 'workflow' : 'workflows'}`;
    case 'subagent': return `${n} ${one ? 'sub-agent' : 'sub-agents'}`;
    case 'shell': return `${n} shell ${one ? 'command' : 'commands'}`;
    case 'monitor': return `${n} ${one ? 'monitor' : 'monitors'}`;
    case 'codex': return `${n} Codex ${one ? 'helper' : 'helpers'}`;
    case 'job': return `${n} scheduled ${one ? 'job' : 'jobs'}`;
  }
}

/** STILL RUNNING, as the facts line's time slot says it ({@link bgTimeWords}): working, waiting,
 *  or stuck with no end on record, which is work that has stopped making progress and has not
 *  ended ("Running 2 hr 5 min"). Done work, and stuck work with an end stamp ("Stopped 3 min ago"),
 *  is not running. */
export function bgIsRunning(row: Pick<BgRow, 'state' | 'endedAt'>): boolean {
  return row.state === 'working' || row.state === 'waiting' || (row.state === 'stuck' && row.endedAt === null);
}



export function bgSummary(rows: readonly BgRow[]): { lead: string } {
  const live = rows.filter(bgIsRunning);
  if (live.length === 0) return { lead: BG_SUMMARY_NOTHING };
  const kinds: string[] = [];
  for (const kind of BG_KINDS) {
    const of = live.filter((r) => r.kind === kind);
    if (of.length === 0) continue;
    let words = kindCount(kind, of.length);
    if (kind === 'workflow') {
      const agents = of.reduce((sum, r) => sum + Math.max(r.workflow?.started ?? 0, r.workflow?.agents?.length ?? 0), 0);
      if (agents > 0) words += ` with ${agents} ${agents === 1 ? 'agent' : 'agents'}`;
    }
    kinds.push(words);
  }
  return { lead: `${live.length} ${live.length === 1 ? 'thing is' : 'things are'} running: ${andList(kinds)}.` };
}

/* ------------------------------------------------------------------------------------------------
 * THE KEPT SUB-AGENTS SHEET (TRANSPARENCY.md sections 1 and 6): the sheet the sub-agents count
 * opens says each row the same three ways, the sentence, the facts line and the state, and no raw
 * screen row, run id or model id reaches its tips any more.
 * --------------------------------------------------------------------------------------------- */

/** The screen's elapsed spelling (`17m 19s`, `2h 3m 4s`, `45s`, `1d 2h 3m`) in ms, or null. */
export function screenElapsedMs(elapsed: string | null): number | null {
  if (elapsed === null) return null;
  const units: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1_000 };
  const parts = elapsed.trim().split(/\s+/u);
  let total = 0;
  for (const part of parts) {
    const m = /^(\d+(?:\.\d)?)([dhms])$/u.exec(part);
    if (m === null) return null;
    total += Number(m[1]) * units[m[2]];
  }
  return parts.length > 0 ? total : null;
}

/** THE BACKGROUND ROW A KEPT SHEET ROW IS: the same helper by its agent id, else the same screen
 *  row (the very reading, then a workflow by its name, then a sub-agent by its name and title).
 *  Null when the Background model has no row for it, and the kept row then speaks for itself. */
export function keptSheetBgRow(row: AgentSheetRow, bgRows: readonly BgRow[]): BgRow | null {
  const { task, item } = row;
  if (item !== null && item.id !== null) {
    const hit = bgRows.find((r) => r.source.kind === 'subagent' && r.source.item?.id === item.id);
    if (hit !== undefined) return hit;
  }
  if (task === null) return null;
  const same = bgRows.find((r) => (r.source.kind === 'workflow' || r.source.kind === 'subagent') && r.source.task === task);
  if (same !== undefined) return same;
  if (isWorkflowDisplay(task)) {
    return bgRows.find((r) => r.source.kind === 'workflow' && r.source.task?.name === task.name) ?? null;
  }
  return bgRows.find((r) => r.source.kind === 'subagent' && r.source.task?.name === task.name
    && r.source.task?.title === task.title) ?? null;
}



export function keptSheetFacts(
  row: AgentSheetRow, bg: BgRow | null, now: number,
): string {
  if (bg !== null) return bgFactsLine(bg, now);
  const { task, item } = row;
  if (task !== null) {
    const elapsed = screenElapsedMs(task.elapsed);
    const time = elapsed === null ? null : `Running ${bgSpanWords(elapsed)}`;
    if (isWorkflowDisplay(task)) {
      return factsLineOf([
        BG_FACT_KIND_WORDS.workflow,
        task.agents !== null ? bgTeamCountWords(task.agents.done, task.agents.total) : BG_NO_AGENT_COUNT,
        task.failed !== null && task.failed > 0 ? `${task.failed} failed` : null,
        task.queued !== null && task.queued > 0 ? `${task.queued} queued` : null,
        time,
      ]);
    }
    return factsLineOf([BG_FACT_KIND_WORDS.subagent, 'Working', time]);
  }
  if (item !== null) {
    const waiting = item.proof === 'pending' || item.proof === 'unproven';
    const started = item.startedAt === null ? null : (item.startedAt > 1e12 ? item.startedAt : item.startedAt * 1000);
    return factsLineOf([
      BG_FACT_KIND_WORDS.subagent,
      waiting ? 'Waiting for its turn' : 'Working',
      started === null ? null : `Running ${bgSpanWords(now - started)}`,
    ]);
  }
  return factsLineOf([BG_FACT_KIND_WORDS.subagent]);
}

/** A LANE'S OWN CLAUSE A TIP MAY QUOTE: the plain sentence rule's judge, and not one word in it a
 *  code (a run id, a branch, a file), because a clause of words can still carry one ("held under
 *  wf_91994141-769"). Null when it may not be quoted. */
export function codeFreeClause(text: string | null | undefined): string | null {
  const t = (text ?? '').trim().replace(/\s+/gu, ' ').replace(/\.+$/u, '');
  if (t === '' || purposeProblem(t) !== null) return null;
  return t.split(' ').some((w) => isCodeWord(w)) ? null : t;
}



export const BG_PANEL_ENGINEER_WORDS: readonly string[] = [
  ...BG_ESTATE_WORDS, 'astra', 'round', 'pid', 'model', 'account', 'rollover', 'reported', 'schema', 'grammar',
];

/** A FAR SIDE REASON A HELPER PANEL MAY SAY: a clause {@link codeFreeClause} passes, with none of
 *  {@link BG_PANEL_ENGINEER_WORDS} in it. Null when it may not be said ("agent a11bea8853cafa61d has
 *  no record file yet", "a shell pid record for 0 ...", a log's path). */
export function plainPanelClause(text: string | null | undefined): string | null {
  const t = codeFreeClause(text);
  return t === null || purposeProblem(t, BG_PANEL_ENGINEER_WORDS) !== null ? null : t;
}

/** A ROW'S WHY AS A HELPER PANEL MAY SAY IT (human words, fix round 5, 5 Oct 2026): the why itself,
 *  trimmed, when {@link panelSays} passes it, else nothing, so the surface says the state
 *  alone ("Stuck", no state line). The rule's own whys are plain; this stops a far side status, a
 *  tool's own name or an engineer's word that a rule quoted into one. */
export function bgPanelWhy(why: string | null | undefined): string {
  const t = (why ?? '').trim();
  return t === '' || !panelSays(t) ? '' : t;
}

/** THE LANE'S WAITING ON LINE AS A HELPER PANEL MAY SAY IT (human words, fix round 6, check Y1,
 *  5 Oct 2026): the line whole when {@link bgPanelWhy} passes its words, judged without the "Now: "
 *  lead that branch 4 of lib/waitingOn adds, else null, so every surface that draws it (the one
 *  panel's head and its tip, the Waiting on line of the shells and jobs sheets, the simple mode
 *  island's card title) draws nothing, the missing value rule. The line is the lane's own checklist
 *  words, which can carry an estate word ("desk round"), an id ("visit 66d0b839") or a code ("round
 *  A3e"). Judge it after the Mac's clock has said its times: a UTC time as written ("06:55Z") is a
 *  code to {@link isCodeWord}, and "08:55 (SAST)" is not. */
export function bgPanelWaiting(waiting: BgWaiting | null): BgWaiting | null {
  if (waiting === null) return null;
  return bgPanelWhy(waiting.text.replace(/^Now:\s*/u, '')) === '' ? null : waiting;
}

/** MAY A HELPER PANEL SAY THESE WORDS? No path, no pid, no command, not one word a code (an id, a
 *  file, a tool's own name, an account home) and no engineer's word ({@link BG_PANEL_ENGINEER_WORDS}).
 *  One plain word passes ("starting"), which {@link plainPanelClause} refuses as a bare code. */
function panelSays(t: string): boolean {
  if (PATH_IN_LINE.test(t) || PID_WORDS.test(t) || SHELL_OPERATOR.test(t)) return false;
  if (t.split(/\s+/u).some((w) => isCodeWord(w))) return false;
  return !hasEngineerWord(t);
}

/** Does this text carry a word an engineer reads ({@link BG_PANEL_ENGINEER_WORDS}), in any whole word
 *  form? The one word test {@link bgPanelLastEvent} adds to the log line judge, and the panel line
 *  adds to the screen's own clauses (whose heading judge already refuses a code or a path). */
export function bgEngineerWordIn(text: string): boolean {
  return hasEngineerWord(text);
}

/** A sha, an agent id or a pid in a line: seven to forty hex characters with at least one digit, so a long number is
 *  refused too and an English word of the letters a to f is not. */
const HEX_RUN_IN_LINE = /\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/iu;

/** A PATH OR AN ID ANYWHERE IN A LINE (human words fix round 7, 5 Oct 2026, check Y2): {@link PATH_IN_LINE} or a hex
 *  run. The heading judge refuses a code only when every word is one and a path only at the start, so a clause of the
 *  screen's own row ("see src/components/a.tsx", "agent a3f9c2e1b7d84a6c5") passes it; a panel asks this as well. Short
 *  codes such as "F02" are no hex run. */
export function bgPathOrIdIn(text: string): boolean {
  return PATH_IN_LINE.test(text) || HEX_RUN_IN_LINE.test(text);
}

function hasEngineerWord(text: string): boolean {
  const forms = new Set<string>();
  for (const word of BG_PANEL_ENGINEER_WORDS) for (const f of estateWordForms(word)) forms.add(f);
  return text.split(/\s+/u).some((token) => {
    const low = bareWord(cleanWord(token)).toLowerCase();
    return [low, ...low.split(/[-_]/u)].some((p) => forms.has(p.replace(/[^a-z]/gu, '')));
  });
}

/** THE LAST EVENT A HELPER PANEL MAY DRAW (human words, fix round 5, 5 Oct 2026):
 *  {@link lastEventWords}, then {@link BG_LAST_LINE_HIDDEN} for a line that names an engineer's word
 *  ("round 3 of the Astra check passed"), which the log line judge alone lets through. */
export function bgPanelLastEvent(text: string | null | undefined): string | null {
  const line = lastEventWords(text);
  return line === null || line === BG_LAST_LINE_HIDDEN || !hasEngineerWord(line) ? line : BG_LAST_LINE_HIDDEN;
}

/** WHAT A SHEET'S FOOT SAYS WHEN ONE OF ITS LINES MAY NOT BE SAID: the plain fact, never silence. */
export const BG_FOOT_UNSAID = "Part of this lane's work could not be read.";

/** ONE FOOT LINE AS A PERSON READS IT (human words, fix round 5, 5 Oct 2026): every line any writer
 *  puts on a sheet's foot or the one panel's foot (the model's absences, the relic, the dock's own
 *  fault sentences, the shells why, the read time) passes here at the drawing, so a writer added
 *  later cannot put an id, a path, a pid or an engineer's word there. A line the panel test
 *  refuses reads {@link BG_FOOT_UNSAID}: the foot still says a reading failed. The test is
 *  {@link bgPanelWhy}'s. */
export function bgFootLine(text: string | null | undefined): string {
  const t = (text ?? '').trim();
  if (t === '') return '';
  return panelSays(t) ? t : BG_FOOT_UNSAID;
}

/** WHAT ELSE THE SCREEN SAYS OF A ROW, in sentences, for its tip: the tokens it has used, how many
 *  of its parts failed or wait in a queue, and any other clause the screen printed that reads as
 *  plain words. A workflow row that printed no agent count, no time or no tokens says so, because
 *  an absence is news there. Never the raw screen row, its type or its title as written. */
export function keptScreenExtras(task: TaskRead): string[] {
  const out: string[] = [];
  const workflow = isWorkflowDisplay(task);
  if (task.tokens !== null) out.push(`Tokens used: ${task.tokens}.`);
  else if (workflow) out.push('The screen shows no token count for it.');
  if (workflow && task.agents === null) out.push('The screen shows no agent count for it.');
  if (workflow && task.elapsed === null) out.push('The screen shows no time for it.');
  if (task.failed !== null) out.push(`${task.failed} ${task.failed === 1 ? 'part' : 'parts'} failed.`);
  if (task.queued !== null) out.push(`${task.queued} ${task.queued === 1 ? 'part waits' : 'parts wait'} in a queue.`);
  for (const clause of task.rest) {
    const plain = headingProblem(clause) === null ? clause.trim().replace(/\s+/gu, ' ') : null;
    if (plain !== null && plain !== '') out.push(`The screen also shows: ${plain}.`);
  }
  return out;
}
