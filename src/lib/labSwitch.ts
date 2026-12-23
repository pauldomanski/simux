

import { create } from 'zustand';
import { macZone, zoneLabel } from './macClock';

/** The three labs a lane can be on. */
export type LabId = 'claude' | 'codex' | 'claude-api';

export const LAB_IDS: readonly LabId[] = ['claude', 'codex', 'claude-api'];

/** Each lab's name, as the bar and the menu say it. */
export const LAB_LABEL: Readonly<Record<LabId, string>> = {
  claude: 'Claude',
  codex: 'Codex',
  'claude-api': 'Claude on API credits',
};

/** The short form the bar wears and the divider says ("Now on Claude, API credits"). */
export const LAB_SHORT: Readonly<Record<LabId, string>> = {
  claude: 'Claude',
  codex: 'Codex',
  'claude-api': 'Claude, API credits',
};

/** The lab Claude Code runs under, for the chat: Claude on API credits is Claude in the chat. */
export const labRunsClaude = (lab: LabId): boolean => lab !== 'codex';



export interface LabRoute {
  /** The account's short name ("orchard"), or the payment's own words ("Pay as you go"). */
  account: string;
  /** The plan's word ("Ultra", "ChatGPT Pro"), or "API credits". */
  plan: string;
  /** What is left, whole: "74% of this week", "$120 of $200". */
  left: string;
  /** What is left, short, for the chip: "$120 left". */
  leftShort: string;
  /** The percent left, for the card's hairline, or null where none is read. */
  leftPct: number | null;
  /** Its models, best first. */
  models: readonly string[];
  /** The five hour window's percent left on this account, for the bar, or null where the way has none (API credits). */
  five?: number | null;
  /** Every account this way can run on, the one in use among them, for the card's Other accounts list. One or none
   *  draws no list. */
  accounts?: readonly LabAccount[];
}

/** ONE ACCOUNT INSIDE A WAY (polish fix 6): its name, plan and what is left, in the route's own words. */
export interface LabAccount {
  account: string;
  plan: string;
  left: string;
  leftShort: string;
  leftPct: number | null;
  five?: number | null;
}

/** The models each way runs, best first, when no route was handed in. */
export const LAB_MODELS: Readonly<Record<LabId, readonly string[]>> = {
  claude: ['Opus 5.5', 'Sonnet 5.5'],
  'claude-api': ['Opus 5.5', 'Sonnet 5.5'],
  codex: ['GPT 6 Astra', 'GPT 6.1 Terra'],
};

/** Each way's name on the card, in two parts: the maker and how it is paid for. */
export const LAB_CARD_NAME: Readonly<Record<LabId, { maker: string; way: string }>> = {
  claude: { maker: 'Claude', way: 'Your plan' },
  'claude-api': { maker: 'Claude', way: 'API credits' },
  codex: { maker: 'Codex', way: 'ChatGPT plan' },
};

/** The card's order, left to right: the plan first, then the credits, then Codex. */
export const LAB_CARD_ORDER: readonly LabId[] = ['claude', 'claude-api', 'codex'];

/** The models a way runs, best first. */
export const labModelsFor = (lab: LabId): readonly string[] => LAB_MODELS[lab];

/** Each way's name on the card (the fixed row today: the Codex plan word rides the route's own plan). */
export const labCardNameFor = (lab: LabId): { maker: string; way: string } => LAB_CARD_NAME[lab];

const plainRoute = (lab: LabId): LabRoute => ({
  account: lab === 'claude-api' ? 'Pay as you go' : LAB_LABEL[lab],
  plan: lab === 'claude-api' ? 'API credits' : '',
  left: '',
  leftShort: '',
  leftPct: null,
  models: labModelsFor(lab),
});

/** One switch a lane made: when, and to which lab. */
export interface LabSwitch {
  at: number;
  to: LabId;
  /** A divider the chat could only place: the lane has moved and its new session has said nothing yet (lib/laneThread). */
  soft?: boolean;
}

/** A pick held until the lane pauses. */
export interface LabHeld {
  to: LabId;
  at: number;
  /** The model picked with it, or null for the way's own. */
  model: string | null;
  /** The account picked with it inside its way, or null for the one the way is on. */
  account?: string | null;
}

export interface LaneLab {
  lab: LabId;
  held: LabHeld | null;
  /** Every switch, oldest first. */
  switches: LabSwitch[];
  /** The lane is working on a turn. */
  busy: boolean;
  /** Words sit in the lane's message box. */
  draft: boolean;
  /** The words for the bar's usage spot while on API credits ("API left: $120 of $200"), or null for none. */
  apiLeft: string | null;
  /** The one plain line the bar shows after a pick that cannot apply on this Mac, or null. */
  refusal: 'no-codex' | null;
  /** The one plain line after a real switch that was refused or did not take, or null. The chip stays as it was. */
  notice?: string | null;
  /** The way a real switch is running to now, or null. The chip follows the lane's row, so it waits for it. */
  running?: LabId | null;
  /** Each way's facts for the switcher card. */
  routes: Readonly<Record<LabId, LabRoute>>;
  /** The model each way runs when picked; the current way's is the lane's model. */
  model: Readonly<Record<LabId, string>>;
}

interface LabState {
  /** Lanes the pick is drawn on. A lane not in here draws the bar exactly as before. */
  lanes: Record<string, LaneLab>;
  /** Codex is on this Mac. Unknown counts as yes; the real build reads the tool's presence and hands it in. */
  codexOnMac: boolean;
  /** The lane whose switcher card stands open, or null. One card at a time. */
  card: string | null;
}

export const useLabStore = create<LabState>(() => ({ lanes: {}, codexOnMac: true, card: null }));

const fresh = (lab: LabId, routes?: Partial<Record<LabId, LabRoute>>): LaneLab => {
  const all = {
    claude: routes?.claude ?? plainRoute('claude'),
    'claude-api': routes?.['claude-api'] ?? plainRoute('claude-api'),
    codex: routes?.codex ?? plainRoute('codex'),
  };
  return {
    lab, held: null, switches: [], busy: false, draft: false, apiLeft: null, refusal: null, notice: null, running: null, routes: all,
    model: { claude: all.claude.models[0], 'claude-api': all['claude-api'].models[0], codex: all.codex.models[0] },
  };
};

function edit(lane: string, change: (live: LaneLab) => LaneLab): void {
  useLabStore.setState((s) => {
    const live = s.lanes[lane];
    if (!live) return s;
    return { lanes: { ...s.lanes, [lane]: change(live) } };
  });
}

/** Draw the pick on a lane, on `lab`, with any switches it made before. Once per lane; a second call changes nothing. */
export function offerLab(
  lane: string, lab: LabId, before: readonly LabSwitch[] = [], apiLeft: string | null = null,
  routes?: Partial<Record<LabId, LabRoute>>,
): void {
  useLabStore.setState((s) => (s.lanes[lane] ? s : {
    lanes: { ...s.lanes, [lane]: { ...fresh(lab, routes), switches: [...before].sort((a, b) => a.at - b.at), apiLeft } },
  }));
}

/** Open the switcher card on a lane, or close it if it stands there already. */
export function toggleLabCard(lane: string): void {
  useLabStore.setState((s) => ({ card: s.card === lane ? null : lane }));
}

/** Close the switcher card. */
export function closeLabCard(): void {
  useLabStore.setState({ card: null });
}

/** The model a lane runs now, on its current way. */
export const labModel = (live: LaneLab): string => live.model[live.lab];

/** THE CHIP'S WORDS (direction A, polish fixes 1 and 2): the provider and plan in full, never one bare word, at the
 *  bar's own size with a quiet dot between: "orchard · Claude Ultra", "API credits · $120 left", "Codex · ChatGPT Pro".
 *  While a pick waits, the chip says it in one line: "orchard → Codex next, when Research pauses" (`held`, with
 *  `plan` dropped), and Cancel stands beside it. The mark is the maker's of the way on now. */
export function labChipWords(live: LaneLab, laneName: string = 'this lane'):
  { mark: 'claude' | 'codex'; word: string; plan: string | null; held: string | null; heldMark: 'claude' | 'codex' | null } {
  const route = live.routes[live.lab];
  const held = live.held ? labHeldLine(live.held.to, laneName) : null;
  const heldMark = live.held ? (live.held.to === 'codex' ? 'codex' : 'claude') : null;
  const base = live.lab === 'codex'
    ? { mark: 'codex' as const, word: 'Codex', plan: route.plan || 'ChatGPT' }
    : live.lab === 'claude-api'
      ? { mark: 'claude' as const, word: 'API credits', plan: route.leftShort || live.apiLeft || 'Claude' }
      : { mark: 'claude' as const, word: route.account, plan: route.plan ? `Claude ${route.plan}` : 'Claude' };
  return { ...base, plan: held ? null : base.plan, held, heldMark };
}

/** The chip's words as one line: "orchard · Claude Ultra", or "orchard → Codex next, when Research pauses". */
export function labChipLine(live: LaneLab, laneName?: string): string {
  const c = labChipWords(live, laneName);
  return c.held ? `${c.word} → ${c.held}` : `${c.word} · ${c.plan}`;
}

/** THE CARD'S HEAD (polish fix 6): "Research runs on orchard · Claude Ultra · Opus 5.5". */
export function labCardTitle(live: LaneLab, laneName: string): string {
  const c = labChipWords({ ...live, held: null });
  return `${laneName} runs on ${c.word} · ${c.plan} · ${labModel(live)}`;
}

/** The chip's sentence for a screen reader: "Running on Claude, your Ultra plan, account orchard. Opus 5.5." */
/** `reading` is the model the lane's own row names (the dock hands it in): a word is said as it is, null says no model
 *  at all, and only a caller that hands in nothing (the prototype card) falls back to the way's listed model. */
export function labChipSpoken(live: LaneLab, laneName?: string, reading?: string | null): string {
  const route = live.routes[live.lab];
  const way = live.lab === 'codex' ? `Codex, ${route.plan || 'ChatGPT'}`
    : live.lab === 'claude-api' ? `Claude on API credits${route.left ? `, ${route.left} left` : ''}`
      : `Claude, your ${route.plan ? `${route.plan} ` : ''}plan, account ${route.account}`;
  const held = live.held ? ` ${labHeldLine(live.held.to, laneName ?? 'this lane')}.` : '';
  const model = reading === undefined ? labModel(live) : reading;
  return `Running on ${way}.${model ? ` ${model}.` : ''}${held} Click to switch.`;
}

/** ONE READING THE BAR DRAWS FOR THE WAY ON NOW (polish fix 3): the window's key, the band's word for a key the band
 *  does not name, the percent left, and the figure's own words where they are not a percent. */
export interface LabBarWindow {
  key: '5h' | '7d' | 'api';
  short: string;
  left: number | null;
  figure: string | null;
}

/** THE BAR FOLLOWS THE SWITCH (polish fix 3): on Codex its five hours and its week, on API credits what is left of
 *  them, and null on the Claude plan, where the lane's own row is the reading. */
export function labBarWindows(live: LaneLab): LabBarWindow[] | null {
  const route = live.routes[live.lab];
  if (live.lab === 'claude') return null;
  if (live.lab === 'claude-api') {
    return [{ key: 'api', short: 'API left', left: route.leftPct, figure: route.left || live.apiLeft }];
  }
  const rows: LabBarWindow[] = [];
  if (route.five !== undefined && route.five !== null) rows.push({ key: '5h', short: '5H', left: route.five, figure: null });
  rows.push({ key: '7d', short: '7D', left: route.leftPct, figure: null });
  return rows;
}

/** THE EFFORT WORD ON CODEX (polish fix 3): Codex's own top level is Ultra, so a top level read off a Claude row
 *  (extra high, max, Ultracode) reads Ultra there; any lower level keeps its word. */
export function labEffort(live: LaneLab, effort: string | null): string | null {
  if (live.lab !== 'codex' || effort === null) return effort;
  return effort === 'xhigh' || effort === 'max' || effort === 'ultracode' ? 'ultra' : effort;
}



export function labModelDoor<D extends { effort: string | null }>(live: LaneLab, read: D | null): (D & { swap: true }) | null {
  if (read === null) return null;
  return { ...read, effort: labEffort(live, read.effort), swap: true };
}

/** Say whether Codex is on this Mac. */
export function setCodexOnMac(present: boolean): void {
  useLabStore.setState({ codexOnMac: present });
}

/** The lane's lab state, or null where the pick is not drawn. */
export const laneLab = (lane: string): LaneLab | null => useLabStore.getState().lanes[lane] ?? null;

/** The way's route with `account` in use, its words and figures taken from that account's own row. */
function onAccount(route: LabRoute, account: string | null | undefined): LabRoute {
  if (!account || account === route.account) return route;
  const row = route.accounts?.find((a) => a.account === account);
  if (!row) return route;
  return { ...route, account: row.account, plan: row.plan, left: row.left, leftShort: row.leftShort,
    leftPct: row.leftPct, five: row.five ?? null };
}

/** The end of one real switch: whether it took, which way the lane's own row reads after, and the plain line if it did not. */
export interface LabRun {
  ok: boolean;
  /** The way the lane's registry row reads after the run (never the press). */
  lab?: LabId;
  line?: string;
}

/** The act behind a pick that crosses ways. Handed in from outside (lib/labReal); with none set the pick only records,
 *  as on the prototype. */
export type LabRunner = (lane: string, to: LabId, account: string | null) => Promise<LabRun>;

let runner: LabRunner | null = null;

/** Install (or clear) the real switch. */
export function setLabRunner(next: LabRunner | null): void {
  runner = next;
}

/** Commit a switch to the lane's state, with its divider. Another account inside the way moves quietly. */
function commit(lane: string, to: LabId, at: number, model: string | null = null, account: string | null = null): void {
  edit(lane, (live) => {
    const models = model !== null && live.routes[to].models.includes(model) ? { ...live.model, [to]: model } : live.model;
    const routes = account ? { ...live.routes, [to]: onAccount(live.routes[to], account) } : live.routes;
    return live.lab === to
      ? { ...live, held: null, running: null, model: models, routes }
      : { ...live, lab: to, held: null, running: null, refusal: null, notice: null, model: models, routes,
        switches: [...live.switches, { at, to }] };
  });
}

/** Apply a switch now. With a runner, the lane's own row decides: the chip changes only when the row reads the new way. */
function apply(lane: string, to: LabId, at: number, model: string | null = null, account: string | null = null): void {
  const live = laneLab(lane);
  if (runner === null || live === null || live.lab === to) {
    commit(lane, to, at, model, account);
    return;
  }
  edit(lane, (l) => ({ ...l, held: null, running: to, refusal: null, notice: null }));
  void runner(lane, to, account).then((run) => {
    if (run.ok && run.lab !== undefined) commit(lane, run.lab, at, run.lab === to ? model : null, run.lab === to ? account : null);
    else edit(lane, (l) => ({ ...l, running: null, notice: run.line ?? 'The switch did not take. The lane stays as it was.' }));
  }, () => {
    edit(lane, (l) => ({ ...l, running: null, notice: 'The switch did not take. The lane stays as it was.' }));
  });
}

/** How a pick ended: applied at once, held for a pause, refused on this Mac, or nothing to do. */
export type LabPickEnd = 'applied' | 'held' | 'no-codex' | 'same';

/**
 * A PICK. The same lab is nothing (and drops any held pick). Codex on a Mac without it is one plain line, never a dead
 * pane. A working lane or a draft holds the pick; else it applies now, with its divider.
 */
export function pickLab(
  lane: string, to: LabId, now: number = Date.now(), model: string | null = null, account: string | null = null,
): LabPickEnd {
  const live = laneLab(lane);
  if (live === null) return 'same';
  if (to === 'codex' && !useLabStore.getState().codexOnMac) {
    edit(lane, (l) => ({ ...l, held: null, refusal: 'no-codex' }));
    return 'no-codex';
  }
  if (live.running) return 'same';
  const otherAccount = account !== null && account !== live.routes[to].account;
  if (to === live.lab && !otherAccount) {
    /* The same way: nothing switches, and a model picked on it is the lane's model from now (the model door's own
     * rule, with no divider in the chat). */
    edit(lane, (l) => ({ ...l, held: null, refusal: null,
      model: model !== null && l.routes[to].models.includes(model) ? { ...l.model, [to]: model } : l.model }));
    return 'same';
  }
  if (live.busy || live.draft) {
    edit(lane, (l) => ({ ...l, held: { to, at: now, model, account: otherAccount ? account : null }, refusal: null }));
    return 'held';
  }
  apply(lane, to, now, model, otherAccount ? account : null);
  return 'applied';
}

/** Cancel a held pick: nothing switches and nothing is said. */
export function cancelHeld(lane: string): void {
  edit(lane, (l) => ({ ...l, held: null }));
}

/** Close the bar's one plain line. */
export function clearRefusal(lane: string): void {
  edit(lane, (l) => ({ ...l, refusal: null, notice: null }));
}

/** A held pick applies if the lane is now at rest with an empty box. Returns whether it applied. */
export function applyHeld(lane: string, now: number = Date.now()): boolean {
  const live = laneLab(lane);
  if (live === null || live.held === null || live.busy || live.draft) return false;
  apply(lane, live.held.to, now, live.held.model, live.held.account ?? null);
  return true;
}

/** The lane started or ended a turn. Ending one applies a held pick. */
export function setLabBusy(lane: string, busy: boolean, now: number = Date.now()): void {
  const live = laneLab(lane);
  if (live === null || live.busy === busy) return;
  edit(lane, (l) => ({ ...l, busy }));
  if (!busy) applyHeld(lane, now);
}

/** Words came into, or left, the lane's box. An empty box on a lane at rest applies a held pick. */
export function setLabDraft(lane: string, draft: boolean, now: number = Date.now()): void {
  const live = laneLab(lane);
  if (live === null || live.draft === draft) return;
  edit(lane, (l) => ({ ...l, draft }));
  if (!draft) applyHeld(lane, now);
}

/** The bar's held line: "Codex next, when Research pauses". */
export const labHeldLine = (to: LabId, laneName: string): string => `${LAB_SHORT[to]} next, when ${laneName} pauses`;

/** The bar's one plain line on a Mac without Codex. */
export const NO_CODEX_LINE = 'Codex is not installed on this Mac. Install it, then pick again.';

/** The install steps the sheet shows, in order. */
export const CODEX_INSTALL_STEPS: readonly string[] = [
  'Open Terminal on this Mac.',
  'Type npm install -g @openai/codex and press Return.',
  'Type codex once and sign in with your ChatGPT account.',
  'Come back to SIMUX and pick Codex again.',
];

/** The time of a switch on the Mac's own clock, with its zone: "14:32 (SAST)". */
export function labClock(at: number, zone: string = macZone()): string {
  let hm: string;
  try {
    hm = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false })
      .format(new Date(at));
  } catch {
    const d = new Date(at);
    hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return `${hm} (${zoneLabel(zone, at)})`;
}

/** The divider's words: "Now on Codex". */
export const labDividerWords = (to: LabId): string => `Now on ${LAB_SHORT[to]}`;

/** Where each switch stands among the chat's turns: for each switch, the index of the first turn that began at or
 *  after it, or `count` when it came after them all. Turns with no start time keep their place before. */
export function switchPlaces(starts: readonly (number | null)[], switches: readonly LabSwitch[]): Map<number, LabSwitch[]> {
  const places = new Map<number, LabSwitch[]>();
  for (const sw of switches) {
    let at = starts.findIndex((s) => s !== null && s >= sw.at);
    if (at < 0) at = starts.length;
    places.set(at, [...(places.get(at) ?? []), sw]);
  }
  return places;
}

const runtimeOf = (to: LabId): 'codex' | 'claude' => (to === 'codex' ? 'codex' : 'claude');

/**
 * THE DIVIDERS A CHAT DRAWS: those read from the lane's sessions (lib/laneThread), which survive a restart, and the
 * `held` picks of this run, which stand for the moment between a pick and the new session's first turn. A pick the
 * sessions already show is one divider, drawn at the sessions' time; a soft divider gives way to the pick that made it.
 */
export function threadSwitches(read: readonly LabSwitch[] | undefined, held: readonly LabSwitch[]): readonly LabSwitch[] {
  if (read === undefined || read.length === 0) return held;
  const sure = read.filter((sw) => sw.soft !== true || !held.some((h) => h.at >= sw.at && runtimeOf(h.to) === runtimeOf(sw.to)));
  const picks = held.filter((sw) => {
    const shown = sure.find((d) => d.at >= sw.at);
    return shown === undefined || runtimeOf(shown.to) !== runtimeOf(sw.to);
  });
  return [...sure, ...picks].sort((a, b) => a.at - b.at);
}

/** For tests: forget every lane. */
export function resetLabForTest(): void {
  useLabStore.setState({ lanes: {}, codexOnMac: true, card: null });
}
