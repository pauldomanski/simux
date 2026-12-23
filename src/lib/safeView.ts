


import { useSyncExternalStore } from 'react';
import type { Agent, Project } from '../types/estate';
import { projectKind, type ProjectKind } from './projectKind';
import { laneNamer } from './laneNames';
import { projectHost } from './lanes';
import { JOB_GLYPHS, LANE_JOBS, networkJobOf } from '../components/avatar/laneJobs';
import { linePickName } from '../components/avatar/glyphSet';
import { useStore } from '../store/useStore';

/* ---------------------------------------------------------------------------------------------------------------------
 * THE WORDS
 * ------------------------------------------------------------------------------------------------------------------- */

/** What the key and its badge say. The chord is lib/shortcuts `SAFE_VIEW_CHORD`. */
export const SAFE_VIEW_WORDS = {
  badge: 'Safe view',
  labelOff: 'Turn on safe view: client and project names, usage and accounts hidden',
  labelOn: 'Safe view is on. Turn it off to show everything again',
  tipOff: 'Safe view (⇧⌘S): hides client and project names, usage and accounts for a picture or a call. A page you open and a terminal keep their own words.',
  tipOn: 'Safe view is on (⇧⌘S). Press to show everything again.',
} as const;

/** The attribute on the page's root while the view is on, which the sheets read. */
export const SAFE_VIEW_ATTR = 'data-safe-view';
/** The attribute every usage figure carries, so the sheet of the key blurs it while the view is on. */
export const SAFE_USAGE_ATTR = 'data-safe-usage';
/** The attribute of an element whose whole text is an account's word (the bottom bar's account door). Its value, when
 *  set, is the address that account holds, so the word and the address share one "Account N". */
export const SAFE_ACCOUNT_ATTR = 'data-safe-account';

/** Each job's plain word, by the job table's own keys (avatar/laneJobs `JOB_GLYPHS`). */
export const JOB_WORDS: Readonly<Record<string, string>> = {
  sales: 'Sales', finance: 'Finance', ops: 'Operations', marketing: 'Marketing', checks: 'Checks', build: 'Build',
  lead: 'Lead', store: 'Store', site: 'Site', ads: 'Ads', design: 'Design', search: 'Search', pr: 'PR', chat: 'Chat',
  care: 'Clients', watch: 'Competitors', fixes: 'Fixes', efficiency: 'Efficiency', trials: 'Trials', app: 'App',
  onboarding: 'Onboarding', browser: 'Browser', evals: 'Evals', phone: 'Phone', x: 'X Account', dj: 'DJ',
  fitness: 'Fitness', party: 'Party', direction: 'Direction', brand: 'Brand', tiktok: 'TikTok', meta: 'Meta',
  instagram: 'Instagram', youtube: 'YouTube', linkedin: 'LinkedIn',
};

/**
 * THE WORDS A LANE'S NAME MAY HOLD AND STILL BE SHOWN: the jobs' own words and the role words the estate's lane names
 * are made of (the locked names table of 28 Oct 2026: Operations, Build Checks, Press scratch, Old Ecomm, Hub Mac and
 * the rest). A lane whose every word is here, or a single letter or a number, keeps its name; any other word ("ClientA",
 * "Forge", "Reader", "Parkway") makes the name a secret. A word missing here only ever hides a name that could show.
 */
const ROLE_WORDS: ReadonlySet<string> = new Set([
  ...Object.values(JOB_WORDS).flatMap((w) => w.toLowerCase().split(' ')),
  'lead', 'leads', 'operations', 'ops', 'quality', 'efficiency', 'fixes', 'fix', 'trials', 'trial', 'mobile',
  'marketing', 'design', 'evals', 'eval', 'browser', 'finance', 'sales', 'search', 'studio', 'clients', 'client',
  'competitors', 'x', 'account', 'accounts', 'web', 'website', 'site', 'sites', 'auditor', 'audit', 'build', 'builds',
  'checks', 'check', 'ads', 'ad', 'pr', 'scout', 'production', 'store', 'ecomm', 'ceo', 'brand', 'security', 'shops',
  'shop', 'onboarding', 'press', 'scratch', 'research', 'support', 'content', 'social', 'assistant', 'app', 'apps', 'phone',
  'chat', 'care', 'watch', 'direction', 'tools', 'tool', 'sponsor', 'writer', 'writing', 'copy', 'video', 'videos',
  'long', 'shorts', 'posting', 'posts', 'offers', 'old', 'new', 'test', 'tests', 'testing', 'demo', 'hub', 'mac', 'codex',
  'broker', 'data', 'email', 'mail', 'inbox', 'strategy', 'creative', 'analytics', 'engineering', 'growth', 'partners',
  'legal', 'product', 'desk', 'hands', 'steward', 'system', 'assistant', 'qa', 'release', 'docs', 'helper', 'agent',
  'lane', 'project', 'the', 'and', 'of', 'for', 'to', 'on', 'in',
]);

/* ---------------------------------------------------------------------------------------------------------------------
 * THE NEUTRAL NAMES, PURE
 * ------------------------------------------------------------------------------------------------------------------- */

/** One real word and the neutral one shown in its place. `anyCase`: matched in any case (a client's name, a lane's);
 *  else only as written or in capitals (his own project's name, so "the estate" in a sentence stays). */
export interface SafeWord { real: string; neutral: string; anyCase: boolean }

export interface SafeNames {
  /** Each project's neutral name, by project id. */
  readonly projects: ReadonlyMap<string, string>;
  /** Every real word and its neutral one, the longest first. */
  readonly words: readonly SafeWord[];
  /** Changes when, and only when, a word or a project's name changes. */
  readonly stamp: string;
}

export interface SafeNameInput {
  /** In the order the left side lists them. */
  projects: readonly Project[];
  kindOf: (project: Project) => ProjectKind;
  /** The name the page draws for this lane: its locked name, else its own. */
  laneName: (project: Project, agent: Agent) => string;
  /** The lane drawing he picked for this lane (a lane drawing's file name), or null. */
  lanePick: (agent: Agent) => string | null;
}

const fold = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** A, B ... Z, then AA, AB and on. */
function letters(n: number): string {
  let out = '';
  let at = n;
  do {
    out = String.fromCharCode(65 + (at % 26)) + out;
    at = Math.floor(at / 26) - 1;
  } while (at >= 0);
  return out;
}

/** Is every word of this lane name a role word, a single letter or a number? */
export function isRoleName(name: string): boolean {
  const words = name.toLowerCase().split(/[\s\-_.,&/+:()]+/).filter((w) => w !== '');
  return words.length > 0 && words.every((w) => ROLE_WORDS.has(w) || /^[a-z]$/.test(w) || /^\d+$/.test(w));
}

const DRAWING_JOB: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(JOB_GLYPHS).map(([job, file]) => [file, job]),
);

/** The job a lane does: its address's row in the lane table, else the job whose drawing he picked for it, else a
 *  network's word in its name. Null when none says. */
export function laneJobOf(agent: Agent, pick: string | null, names: readonly string[]): string | null {
  for (const key of [agent.workspace, agent.id]) {
    if (typeof key !== 'string' || key.trim() === '') continue;
    const at = key.trim();
    const job = Object.hasOwn(LANE_JOBS, at) ? LANE_JOBS[at] : Object.hasOwn(LANE_JOBS, at.toLowerCase()) ? LANE_JOBS[at.toLowerCase()] : undefined;
    if (job !== undefined) return job;
  }
  if (pick !== null && Object.hasOwn(DRAWING_JOB, pick)) return DRAWING_JOB[pick];
  for (const name of names) {
    const job = networkJobOf(name);
    if (job !== null) return job;
  }
  return null;
}



export function safeNamesFor(input: SafeNameInput): SafeNames {
  const projects = new Map<string, string>();
  const words: SafeWord[] = [];
  const seen = new Set<string>();
  /** Each hidden word's neutral one, by the word folded. */
  const neutralOf = new Map<string, string>();
  const add = (real: string, neutral: string, anyCase: boolean): void => {
    const key = fold(real);
    if (key.length < 3 || seen.has(key) || isRoleName(real)) return;
    seen.add(key);
    neutralOf.set(key, neutral);
    words.push({ real: real.replace(/\s+/g, ' ').trim(), neutral, anyCase });
  };
  let own = 0;
  let client = 0;
  for (const project of input.projects) {
    const kind = input.kindOf(project);
    const neutral = kind === 'client' ? `Client ${letters(client++)}` : `Project ${++own}`;
    projects.set(project.id, neutral);
    const name = (project.name ?? '').trim();
    if (name === '') continue;
    add(name, neutral, kind === 'client');
    if (kind === 'client' && /^the\s+\S/i.test(name)) add(name.replace(/^the\s+/i, ''), neutral, true);
  }
  let lanes = 0;
  /* Each lane's address, and the name it reads under: its neutral one when its name is a secret, else its own. */
  const addresses: { address: string; shown: string }[] = [];
  for (const project of input.projects) {
    const secret: { reals: string[]; word: string | null; address: string }[] = [];
    for (const agent of project.agents) {
      const drawn = (input.laneName(project, agent) ?? '').trim();
      const names = [...new Set([agent.name ?? '', drawn].map((n) => n.trim()).filter((n) => n !== ''))];
      const reals = names.filter((n) => !isRoleName(n) && !seen.has(fold(n)) && fold(n).length >= 3);
      const address = (agent.workspace ?? '').trim();
      if (reals.length === 0) {
        if (address !== '') addresses.push({ address, shown: drawn === '' ? names[0] ?? '' : drawn });
        continue;
      }
      const job = laneJobOf(agent, input.lanePick(agent), names);
      secret.push({ reals, word: job === null ? null : JOB_WORDS[job] ?? null, address });
    }
    const twice = new Map<string, number>();
    for (const lane of secret) if (lane.word !== null) twice.set(lane.word, (twice.get(lane.word) ?? 0) + 1);
    const used = new Map<string, number>();
    for (const lane of secret) {
      let neutral: string;
      if (lane.word === null) neutral = `Lane ${++lanes}`;
      else if ((twice.get(lane.word) ?? 0) > 1) {
        const n = used.get(lane.word) ?? 0;
        used.set(lane.word, n + 1);
        neutral = `${lane.word} ${letters(n)}`;
      } else neutral = lane.word;
      for (const real of lane.reals) add(real, neutral, true);
      if (lane.address !== '') addresses.push({ address: lane.address, shown: neutral });
    }
  }
  /* A LANE'S ADDRESS (its session's name, `stoneway`, `globex-sales`) can hold a project's or a client's name, and
   * a tip or a line may say it: it reads as the lane's own shown name. An address that is all role words (`sales`,
   * `system`) is a word of the page's own sentences too, and is never hidden. */
  for (const { address, shown } of addresses) {
    /* A lane named as its project ("Parkway", a client's one lane) is shown under the project's neutral name, and so is its
     * address: never the real name it is drawn under. */
    const safe = neutralOf.get(fold(shown)) ?? shown;
    if (safe !== '' && !isRoleName(address)) add(address, safe, true);
  }
  words.sort((a, b) => b.real.length - a.real.length || a.real.localeCompare(b.real));
  const stamp = [...projects].map(([id, n]) => `${id}=${n}`).join('|')
    + '#' + words.map((w) => `${w.real}=${w.neutral}${w.anyCase ? '' : '!'}`).join('|');
  return { projects, words, stamp };
}

/** The last word of a neutral name, for a mark's letter frame: "A" for "Client A", "2" for "Project 2". */
export function neutralToken(neutral: string): string {
  const at = neutral.trim().lastIndexOf(' ');
  return at < 0 ? neutral.trim().slice(0, 1).toUpperCase() : neutral.trim().slice(at + 1);
}

/* ---------------------------------------------------------------------------------------------------------------------
 * THE MASK OF ONE TEXT, PURE
 * ------------------------------------------------------------------------------------------------------------------- */

const WORD_CHAR = /[\p{L}\p{N}]/u;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

/** A file's path under a person's home folder, on a server or a Mac, or written with the home mark. */
const HOME_PATH = /(?:\/(?:home|Users)\/[^\s/'"`<>()[\]{},;:|]+|~(?=\/))((?:\/[^\s/'"`<>()[\]{},;:|]+)*)(\/?)/g;

/** The path with the user's name and the folders gone, and the file's own name kept: "~/…/notes.md". A path that is only
 *  the home folder reads "~". */
function shortHomePath(m: string, rest: string, slash: string, offset: number, whole: string): string {
  /* A web address's own "/home/..." is no folder of his. */
  if (offset > 0 && /[\p{L}\p{N}.~_-]/u.test(whole[offset - 1])) return m;
  const parts = rest.split('/').filter((p) => p !== '');
  if (parts.length === 0) return `~${slash}`;
  return parts.length === 1 ? `~/${parts[0]}${slash}` : `~/…/${parts[parts.length - 1]}${slash}`;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');

interface Compiled { re: RegExp | null; byFold: Map<string, SafeWord[]> }
const compiled = new WeakMap<SafeNames, Compiled>();

function compile(names: SafeNames): Compiled {
  const held = compiled.get(names);
  if (held !== undefined) return held;
  const byFold = new Map<string, SafeWord[]>();
  for (const word of names.words) {
    const key = fold(word.real);
    byFold.set(key, [...(byFold.get(key) ?? []), word]);
  }
  const re = names.words.length === 0 ? null : new RegExp(names.words.map((w) => escape(w.real)).join('|'), 'giu');
  const made = { re, byFold };
  compiled.set(names, made);
  return made;
}

/** The accounts this window has shown under a neutral name, in the order they were first shown, for the session. */
const accounts = new Map<string, number>();

/** "Account 1" and on: the same account's word is always the same number while the app runs. */
export function accountLabel(word: string): string {
  const key = word.trim().toLowerCase().replace(/^claude-/, '');
  let n = accounts.get(key);
  if (n === undefined) {
    n = accounts.size + 1;
    accounts.set(key, n);
  }
  return `Account ${n}`;
}

/** One text with every home folder path cut to its file's name, every email under "Account N" and every real name under its neutral one. Whole words only, so "Parkway"
 *  in "Parkway's" is hidden and in "Exampleland" is not. */
export function maskWords(text: string, names: SafeNames): string {
  if (text === '') return text;
  const pathed = text.includes('/') ? text.replace(HOME_PATH, shortHomePath) : text;
  const mailed = pathed.includes('@') ? pathed.replace(EMAIL, (m) => accountLabel(m)) : pathed;
  const { re, byFold } = compile(names);
  if (re === null) return mailed;
  re.lastIndex = 0;
  return mailed.replace(re, (m: string, offset: number, whole: string) => {
    const before = offset > 0 ? whole[offset - 1] : '';
    const after = whole[offset + m.length] ?? '';
    if ((before !== '' && WORD_CHAR.test(before)) || (after !== '' && WORD_CHAR.test(after))) return m;
    const word = (byFold.get(fold(m)) ?? []).find((w) => w.anyCase || m.replace(/\s+/g, ' ') === w.real || m === w.real.toUpperCase());
    return word === undefined ? m : word.neutral;
  });
}

/* ---------------------------------------------------------------------------------------------------------------------
 * THE NAMES THE APP HOLDS NOW
 * ------------------------------------------------------------------------------------------------------------------- */

/** The neutral names of the projects and lanes the store holds now, by the namer the page draws with. */
export function currentSafeNames(): SafeNames {
  const s = useStore.getState();
  const namer = laneNamer();
  const seed = namer.projectKinds();
  return safeNamesFor({
    projects: s.projects,
    kindOf: (project) => projectKind(project, seed),
    laneName: (project, agent) => namer.name(agent.workspace, agent.name, projectHost(project)),
    lanePick: (agent) => linePickName(s.images[`agent:${agent.id}`]),
  });
}

/* ---------------------------------------------------------------------------------------------------------------------
 * ON AND OFF
 * ------------------------------------------------------------------------------------------------------------------- */

let on = false;
let names: SafeNames | null = null;
let namerStamp = '';
const listeners = new Set<() => void>();

function publish(): void {
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Whether the view is on now. */
export function safeViewOn(): boolean {
  return on;
}

/** Whether the view is on, for a component: it redraws when the view turns on or off. */
export function useSafeView(): boolean {
  return useSyncExternalStore(subscribe, safeViewOn, safeViewOn);
}

/** A project's neutral name while the view is on, else null. */
export function safeProjectName(projectId: string): string | null {
  return on && names !== null ? names.projects.get(projectId) ?? null : null;
}

/** The same, for a component: it redraws when the view turns on or off, or the names change. */
export function useSafeProjectName(projectId: string): string | null {
  const read = (): string | null => safeProjectName(projectId);
  return useSyncExternalStore(subscribe, read, read);
}

/** Turn the view on or off. Turning it on reads the page at once, in the same frame as the blur. */
export function setSafeView(next: boolean): void {
  if (next === on) return;
  if (next) start();
  else stop();
  publish();
}

/** The key's and the chord's one act. */
export function toggleSafeView(): void {
  setSafeView(!on);
}

/* ---------------------------------------------------------------------------------------------------------------------
 * THE PASS OVER THE PAGE
 * ------------------------------------------------------------------------------------------------------------------- */

/** Where a text's own words are never touched: code and sheets, a field's text (what he types, or a name a dialog put
 *  there to be saved), a terminal, and anything that asks to keep its words. */
const TEXT_SKIP = 'script, style, textarea, noscript, template, [contenteditable]:not([contenteditable="false"]), .xterm, [data-safe-view-keep]';
/** Where an attribute is never touched. A field's placeholder is shown, so a field is not here. */
const ATTR_SKIP = 'script, style, .xterm, [data-safe-view-keep]';
/** The attributes whose words show: a field's placeholder, a tip's sentence, the name a screen reader says. */
const ATTRS = ['placeholder', 'data-tip', 'aria-label', 'title', 'alt'] as const;

interface Held { real: string; shown: string }

const texts = new Map<Text, Held>();
const attrs = new Map<Element, Map<string, Held>>();
let observer: MutationObserver | null = null;
let unsubscribeStore: (() => void) | null = null;

function shownFor(node: Text, value: string): string {
  if (names === null) return value;
  const parent = node.parentElement;
  if (parent !== null && parent.hasAttribute(SAFE_ACCOUNT_ATTR) && value.trim() !== '') {
    /* The door's word may name its account by the address the same door's label holds (the attribute's value), so the
     * word and that address read as ONE account, never two numbers. */
    return accountLabel(parent.getAttribute(SAFE_ACCOUNT_ATTR)?.trim() || value);
  }
  return maskWords(value, names);
}

function maskText(node: Text): void {
  const value = node.data;
  const held = texts.get(node);
  if (held !== undefined && value === held.shown) return;
  const shown = shownFor(node, value);
  if (shown === value) {
    if (held !== undefined) texts.delete(node);
    return;
  }
  texts.set(node, { real: value, shown });
  node.data = shown;
}

function maskAttr(el: Element, name: string): void {
  const value = el.getAttribute(name);
  let forEl = attrs.get(el);
  const held = forEl?.get(name);
  if (value === null) {
    if (held !== undefined) forEl!.delete(name);
    return;
  }
  if (held !== undefined && value === held.shown) return;
  const shown = names === null ? value : maskWords(value, names);
  if (shown === value) {
    if (held !== undefined) forEl!.delete(name);
    return;
  }
  if (forEl === undefined) {
    forEl = new Map();
    attrs.set(el, forEl);
  }
  forEl.set(name, { real: value, shown });
  el.setAttribute(name, shown);
}

function maskAttrs(el: Element): void {
  for (const name of ATTRS) if (el.hasAttribute(name)) maskAttr(el, name);
}

/** Every text and attribute under `root`, the skipped places left whole. */
function maskTree(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) {
    const parent = (root as Text).parentElement;
    if (parent !== null && parent.closest(TEXT_SKIP) === null) maskText(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const top = root as Element;
  const up = top.parentElement;
  if (up !== null && up.closest(TEXT_SKIP) !== null) {
    if (up.closest(ATTR_SKIP) === null) maskAttrs(top);
    return;
  }
  const walker = document.createTreeWalker(top, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node): number {
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      const el = node as Element;
      if (el.matches(ATTR_SKIP)) return NodeFilter.FILTER_REJECT;
      maskAttrs(el);
      return el.matches(TEXT_SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
    },
  });
  /* The walker never hands back its own root: its attributes and, when it is a skipped place, its text. */
  if (top.matches(ATTR_SKIP)) return;
  maskAttrs(top);
  if (top.matches(TEXT_SKIP)) return;
  const found: Text[] = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) found.push(node as Text);
  for (const text of found) maskText(text);
}

function onRecords(records: readonly MutationRecord[]): void {
  if (laneNamer().stamp !== namerStamp) refresh();
  for (const record of records) {
    if (record.type === 'characterData') {
      const node = record.target;
      if (node.nodeType !== Node.TEXT_NODE) continue;
      const parent = (node as Text).parentElement;
      if (parent === null || parent.closest(TEXT_SKIP) !== null) continue;
      maskText(node as Text);
    } else if (record.type === 'attributes') {
      const el = record.target as Element;
      if (record.attributeName === null || el.closest(ATTR_SKIP) !== null) continue;
      maskAttr(el, record.attributeName);
    } else {
      record.addedNodes.forEach((node) => { if (node.isConnected) maskTree(node); });
    }
  }
}

/** New names (a project renamed, a lane added, the names table read): every held text shown again by them, then the
 *  whole page read for words the old names did not hold. */
function refresh(): void {
  const next = currentSafeNames();
  namerStamp = laneNamer().stamp;
  if (names !== null && next.stamp === names.stamp) return;
  names = next;
  for (const [node, held] of [...texts]) {
    if (node.data !== held.shown) continue;
    const shown = shownFor(node, held.real);
    if (shown === held.real) {
      texts.delete(node);
      node.data = held.real;
    } else if (shown !== held.shown) {
      texts.set(node, { real: held.real, shown });
      node.data = shown;
    }
  }
  for (const [el, forEl] of [...attrs]) {
    for (const [name, held] of [...forEl]) {
      if (el.getAttribute(name) !== held.shown) continue;
      const shown = maskWords(held.real, next);
      if (shown === held.real) {
        forEl.delete(name);
        el.setAttribute(name, held.real);
      } else if (shown !== held.shown) {
        forEl.set(name, { real: held.real, shown });
        el.setAttribute(name, shown);
      }
    }
  }
  if (typeof document !== 'undefined' && document.body !== null) maskTree(document.body);
  publish();
}

function start(): void {
  on = true;
  names = currentSafeNames();
  namerStamp = laneNamer().stamp;
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute(SAFE_VIEW_ATTR, '');
  if (document.body !== null) maskTree(document.body);
  if (typeof MutationObserver !== 'undefined' && document.body !== null) {
    observer = new MutationObserver(onRecords);
    observer.observe(document.body, {
      subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS],
    });
  }
  let projects = useStore.getState().projects;
  let images = useStore.getState().images;
  unsubscribeStore = useStore.subscribe((s) => {
    if (s.projects === projects && s.images === images) return;
    projects = s.projects;
    images = s.images;
    refresh();
  });
}

function stop(): void {
  on = false;
  observer?.disconnect();
  observer = null;
  unsubscribeStore?.();
  unsubscribeStore = null;
  for (const [node, held] of texts) if (node.data === held.shown) node.data = held.real;
  for (const [el, forEl] of attrs) {
    for (const [name, held] of forEl) if (el.getAttribute(name) === held.shown) el.setAttribute(name, held.real);
  }
  texts.clear();
  attrs.clear();
  names = null;
  if (typeof document !== 'undefined') document.documentElement.removeAttribute(SAFE_VIEW_ATTR);
}

/** Tests only: the view off, every held word back, the account numbers forgotten. */
export function resetSafeViewForTest(): void {
  if (on) stop();
  accounts.clear();
  publish();
}
