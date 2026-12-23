


import {
  useEffect, useLayoutEffect, useRef, useState, type RefObject,
} from 'react';
import {
  BG_COUNT_KEYS, BG_COUNT_NOUNS, BG_KIND_WORDS, BG_MONITOR_NOUNS, BG_MONITORS_KEY, BG_PILL_PHASE_WORDS,
  BG_PAUSED_WORD, BG_PILL_PURPOSE_WORDS, BG_STATE_ORDER, bgStuckWordOf, BG_STUCK_WORD, BG_WORKFLOWS_KEY,
  bgAriaLabel, bgStateWordOf, type BgCountKind, type BgKind, type BgRow, type BgState, type BgTip,
  type BgWorkflow,
} from '../../lib/backgroundTypes';
import {
  andList, bgFactsLine, bgSpanWords, bgStripLabel, bgStripSegments, bgTipStateClause, displaySentence,
  lastEventWords, modelName, phaseTitle, purposeSentence,
} from '../../lib/backgroundStates';
import { localClockTimes } from '../../lib/macClock';
import { fitPills } from '../../lib/backgroundWork';
import type { HubPillRead } from '../../lib/hubPill';
import type { LaneJobsPillRead } from '../../lib/laneJobsPill';
import { noteBoot } from '../../lib/bootJournal';
import { DEPARTING_CLASS, departingProps } from '../../lib/departures';
import { chipWords } from '../../lib/laneIntel';
import { CODEX_AGENT_GLYPH } from '../../lib/workerStrings';
import { AgentMark, cn } from './DockSheet';
import Glyph from './Glyph';
import css from './ComposerDock.module.css';
import bg from './BackgroundPill.module.css';

/* ------------------------------------------------------------------------------------------------
 * THE FACE'S WORDS, pure, so the tests and the tip read the same strings the pill draws
 * --------------------------------------------------------------------------------------------- */

/** THE PURPOSE SENTENCE THIS PILL DRAWS: the one seam the face, the tip and the accessible name
 *  all read it through. Design 0.1 puts the plain sentence rule (a bare code such as bb-s0 or
 *  hub-key-measure never reaches a pill face; the plain kind sentence stands in its place) in ONE
 *  function, `purposeSentence` in lib/backgroundStates. The model already sets `row.purpose` from
 *  it; this is the surface's last guard, and the rule is idempotent, so a plain sentence passes
 *  unchanged. */
export function pillSentence(row: BgRow): string {
  

  return displaySentence(purposeSentence(row.kind, row.purpose));
}

/** THE MODEL ON THE FACE (TRANSPARENCY.md section 2, "the model on the pill where the width tests
 *  allow"): the most used model a record proves, and "+N" for the rest, which the tip names whole
 *  ("Opus 5.5 +1" for "Opus 5.5 and Sonnet 5.5"). Null for work that runs no model and for a model
 *  no record reports: the face then says nothing about a model, and the tip says which it is. */
export function pillModelText(row: BgRow): string | null {
  const model = row.model;
  if (model === undefined || model.ids.length === 0) return null;
  const names: string[] = [];
  for (const id of model.ids) {
    const name = modelName(id);
    if (!names.includes(name)) names.push(name);
  }
  return names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;
}

/** A sentence's trailing full stops, and the one a cut may leave before its ellipsis. */
const TRAILING_STOP = /\.+$/u;
const STOP_BEFORE_ELLIPSIS = /\.+…$/u;

/** A clock time as lib/macClock writes one ("08:55", "06:25:54", the estate's "12:4x"), the word
 *  "about" or a weekday that may lead it, and the bracketed zone that follows it ("(SAST)"). */
const CLOCK_WORD = /^\d{1,2}:[0-5][\dx](?::[0-5]\d)?$/u;
const CLOCK_LEAD = /^(?:about|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*)$/iu;
const ZONE_WORD = /^\([^()\s]+\)[,.;:!?]?$/u;



export function pillPurposeWords(purpose: string): string {
  const whole = purpose.trim().replace(TRAILING_STOP, '');
  const cut = chipWords(whole, BG_PILL_PURPOSE_WORDS).replace(STOP_BEFORE_ELLIPSIS, '…');
  if (!cut.endsWith('…')) return cut;
  const kept = cut.slice(0, -1).trim().split(/\s+/u);
  const next = whole.split(/\s+/u)[kept.length];
  if (!CLOCK_WORD.test(kept[kept.length - 1] ?? '') || next === undefined || !ZONE_WORD.test(next)) return cut;
  kept.pop();
  if (kept.length > 1 && CLOCK_LEAD.test(kept[kept.length - 1])) kept.pop();
  return kept.length === 0 ? cut : `${kept.join(' ').replace(/[,;:]$/u, '')}…`;
}

/** THE PHASE ON A WORKFLOW'S FACE (design 2.5 and 3): the phase of its open agents in two words, or
 *  "2 phases" when two run at once (measured: build-wave1 ran "Bottom bar design" and "Tray
 *  contract" together); null when no agent is open, and the face then draws no phase at all. A
 *  title the heading rule refuses (a code such as "s7-wiring", or an estate word) is never drawn:
 *  the face then shows no phase, and the tally still says how far the run has got. */
export function pillPhaseText(phases: readonly string[]): string | null {
  const named = phases.map((p) => p.trim()).filter((p) => p !== '');
  if (named.length === 0) return null;
  if (named.length > 1) return `${named.length} phases`;
  const title = phaseTitle(named[0]);
  if (title === null) return null;
  return chipWords(title.replace(TRAILING_STOP, ''), BG_PILL_PHASE_WORDS)
    .replace(STOP_BEFORE_ELLIPSIS, '…');
}

/** THE TALLY ON A WORKFLOW'S FACE, "3 of 5 agents done": the facts line's own words
 *  (TRANSPARENCY.md section 3, which supersedes design 0.1 item 4's "parts"), so the pill and the
 *  sheet row count the same thing in the same word. The contract's `bgTallyText` ("4 of 9 done")
 *  carries design 3's earlier words. */
export function pillTallyText(done: number, started: number): string {
  return `${done} of ${started} ${started === 1 ? 'agent' : 'agents'} done`;
}

/** The state as a person says it (design 0.1, item 3): "Working, Waiting for its turn, Done,
 *  Stuck", each followed on the tip by the reason in a plain clause. The aria label keeps the
 *  contract's one word (`bgAriaLabel`), which is what a screen reader hears after the purpose. */
export const PILL_STATE_SENTENCE: Readonly<Record<BgState, string>> = {
  working: 'Working',
  waiting: 'Waiting for its turn',
  done: 'Done',
  stuck: 'Stuck',
  paused: 'Paused',
};

/** THE STATE AS THIS PILL'S KIND SAYS IT: {@link PILL_STATE_SENTENCE}, except that a monitor that
 *  waits is "Watching" (TRANSPARENCY.md section 1, part 3), as its facts line already says, so its
 *  tip never reads "Waiting for its turn: watching" beside "Watching" (the Wave 3a check). */
export function pillStateLead(row: Pick<BgRow, 'kind' | 'state'>): string {
  return row.kind === 'monitor' && row.state === 'waiting' ? 'Watching' : PILL_STATE_SENTENCE[row.state];
}

/** A duration in the words a person uses: "under a minute", "12 min", "1 hr 5 min", "3 days".
 *  Never a clock time, so no reader's time zone can be got wrong. */
export function pillSpanWords(ms: number): string {
  return bgSpanWords(ms);
}

/** A clause ending in exactly one full stop, with its first letter raised. A clause a cut ended in
 *  an ellipsis keeps it and takes no stop after it ("... never…", not "... never…."). */
function sentence(text: string): string {
  const t = text.trim().replace(STOP_BEFORE_ELLIPSIS, '…').replace(TRAILING_STOP, '');
  if (t === '') return '';
  return `${t.charAt(0).toUpperCase()}${t.slice(1)}${t.endsWith('…') ? '' : '.'}`;
}

/** THE PILL'S TIP (design 3): the full purpose sentence, the state and its why, the run time and the
 *  last event, each a sentence of its own. `now` is epoch ms, as every model stamp is. A run with
 *  no start on record says nothing about time rather than a guess, and a last event with no stamp
 *  says what happened without a "when". */
export function pillTip(row: BgRow, now: number): string {
  const parts: string[] = [sentence(pillSentence(row))];
  /* THE FACTS LINE (TRANSPARENCY.md section 1): kind, model, progress and time, in one quiet line,
   * so the kind, the model and a workflow's "3 of 5 agents done" are never more than a hover away. */
  const facts = bgFactsLine(row, now);
  parts.push(`${facts}.`);
  /* The state once, in the kind's own word: "Working." rather than "Working: working.", a monitor's
   * "Watching" and never "Waiting for its turn: watching", and not at all when the facts line
   * already said it ("Watching", "Stuck: stopped by a signal"), which bgTipStateClause decides. */
  parts.push(bgTipStateClause(row, pillStateLead(row), facts));
  if (row.startedAt !== null && (row.state === 'done' || row.state === 'stuck')) {
    parts.push(`Ran for ${pillSpanWords((row.endedAt ?? now) - row.startedAt)}.`);
  }
  /* The surface's last guard on a log's own words: a path, a code, a command or an estate word
   * reads "wrote a line to its log" (lastEventWords), as the model already hands it, and a UTC clock
   * time a line carries reads in the Mac's own zone with the zone in brackets (lib/macClock), as
   * the dock already rewrote it. */
  const last = lastEventWords(row.lastEvent);
  if (last !== null) {
    const event = localClockTimes(last, row.lastAt ?? now).replace(TRAILING_STOP, '');
    parts.push(row.lastAt !== null
      ? `Last event ${pillSpanWords(now - row.lastAt)} ago: ${event}.`
      : `Last event: ${event}.`);
  }
  

  return parts.filter((p) => p !== '').join(' ');
}

/** The accessible name, "<Kind>: <purpose>, <state>" (design 3), over the purpose with its trailing
 *  stop removed so the comma after it reads as one sentence. */
export function pillAriaLabel(row: BgRow): string {
  return bgAriaLabel(row.kind, pillSentence(row).trim().replace(TRAILING_STOP, ''), row.state);
}

/* ------------------------------------------------------------------------------------------------
 * THE MARKS
 * --------------------------------------------------------------------------------------------- */



function KindGlyph({ kind }: { kind: BgKind }): JSX.Element {
  switch (kind) {
    case 'shell': return <Glyph name="shell" size={11} ink="mark" />;
    case 'monitor': return <Glyph name="monitor" size={11} ink="mark" />;
    case 'subagent': return <AgentMark kind="agent" size={12} />;
    case 'codex': return <Glyph name={CODEX_AGENT_GLYPH} size={12} ink="mark" />;
    case 'workflow':
    case 'job':
    default: return <Glyph name="run" size={12} ink="mark" />;
  }
}

/** A check, drawn and not typed: a glyph CHARACTER is text to the contrast audit and renders in
 *  whatever font the register reaches for, so the stroke rides currentColor instead. */
function CheckMark(): JSX.Element {
  return (
    <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true" focusable="false"
      fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1.2 4.3 3.1 6.1 6.8 1.9" />
    </svg>
  );
}

/** THE STATE MARK, `[data-bg-state]` (design 3, item 4). Working is the live dot the sub-agents
 *  pill draws today (the band's `.subLive`, breathing on the estate's one pinned period, flattened
 *  by base.css under reduced motion); waiting is a still hollow ring; done is a still check; stuck
 *  is the word itself in clay, told apart from the live dot by form and never by motion. */
function StateMark({ state }: { state: BgState }): JSX.Element {
  if (state === 'working') {
    return <span className={css.subLive} data-bg-state="working" aria-hidden="true" />;
  }
  if (state === 'waiting') {
    return <span className={bg.bgRing} data-bg-state="waiting" aria-hidden="true" />;
  }
  if (state === 'done') {
    return <span className={bg.bgCheck} data-bg-state="done" aria-hidden="true"><CheckMark /></span>;
  }
  if (state === 'paused') {
     
    return (
      <span className={bg.bgPaused} data-bg-state="paused" data-bg-glyph="pause" aria-hidden="true">
        <Glyph name="pause" size={10} ink="mark" />{BG_PAUSED_WORD}
      </span>
    );
  }
  return <span className={bg.bgStuck} data-bg-state="stuck" aria-hidden="true">{BG_STUCK_WORD}</span>;
}

/* ------------------------------------------------------------------------------------------------
 * THE PILL
 * --------------------------------------------------------------------------------------------- */

export interface BackgroundPillProps {
  row: BgRow;
  /** True while this pill's own detail is open: `aria-expanded`. */
  open: boolean;
  /** True when the pill does not fit (`fitPills`): neither drawn nor reachable by Tab. */
  hidden: boolean;
  onPress: (row: BgRow) => void;
  tip: BgTip;
  /** The existing departure (lib/departures): a done pill leaving after its minute. */
  departing?: boolean;
  onExitEnd?: () => void;
}

/**
 * MEASURE THE SLOT A LEAVING PILL IS ABOUT TO GIVE BACK: the pills row's exit collapses a ghost's
 * box from `--pills-slot` to nothing and cancels the part a collapse cannot take with
 * `--pills-residue`, so its neighbours slide instead of snapping at the unmount (ComposerDock.module
 * .css, `.pillsRow :global(.departing.departing)`). The dock's own `holdSlot` does this for the
 * count pills and is private to the dock, so the pill carries the same ten lines. Written in the
 * commit, on the frame the ghost is born, and as style properties rather than state, because the
 * ghost is the same element the live pill was.
 */
function holdPillSlot(el: HTMLElement | null): void {
  if (el === null) return;
  el.style.setProperty('--pills-slot', `${el.getBoundingClientRect().width}px`);
  const box = window.getComputedStyle(el);
  const residue = [box.paddingLeft, box.paddingRight, box.borderLeftWidth, box.borderRightWidth]
    .reduce((sum, side) => sum + (Number.parseFloat(side) || 0), 0);
  el.style.setProperty('--pills-residue', `${residue}px`);
}

/** THE WORKFLOW PILL'S COUNTER (option 4), "2 of 4": the agents done of the agents in the run, the
 *  cells' own count, so the number and the cells beside it never disagree. */
export function workflowCounterText(flow: BgWorkflow): string {
  return `${flow.done} of ${Math.max(flow.started, bgStripSegments(flow).length)}`;
}



function WorkflowCells({ flow }: { flow: BgWorkflow }): JSX.Element | null {
  const segments = bgStripSegments(flow);
  if (segments.length === 0) return null;
  return (
    <span className={bg.bgCells} data-bg-cells="" aria-hidden="true">
      {segments.map((seg) => <span key={seg.key} className={bg.bgCell} data-bg-seg={seg.state} />)}
    </span>
  );
}

/** Does this row wear the workflow's counter face (option 4)? A workflow that works, waits or is done
 *  does; a stuck one needs him, so it wears its sentence in clay like any stuck work. */
export function isWorkflowFace(row: Pick<BgRow, 'kind' | 'state'>): boolean {
  return row.kind === 'workflow' && row.state !== 'stuck' && row.state !== 'paused';
}

/** The workflow pill's accessible name: the kind, the counter in words and the state, "Workflow, 2 of
 *  4 agents done, 1 working, 1 waiting, working". The sentence is in its detail, one press away. */
export function workflowAriaLabel(row: BgRow): string {
  const flow = row.workflow;
  const progress = flow !== null ? `, ${bgStripLabel(flow)}` : '';
  return `${BG_KIND_WORDS.workflow}${progress}, ${bgStateWordOf('workflow', row.state, row.why)}`;
}

export default function BackgroundPill(
  { row, open, hidden, onPress, tip, departing = false, onExitEnd }: BackgroundPillProps,
): JSX.Element {
  const counter = isWorkflowFace(row);
  const flow = counter ? row.workflow : null;
  return (
    <button
      type="button"
      className={cn(css.count, css.countOpener, open && css.countOpen, bg.bgPill,
        departing && DEPARTING_CLASS)}
      data-bg-pill={row.kind}
      data-bg-key={row.key}
      data-state={row.state}
      data-bg-needs={row.state === 'stuck' ? '' : undefined}
      aria-expanded={open}
      aria-label={counter ? workflowAriaLabel(row) : pillAriaLabel(row)}
      data-tip={tip(pillTip(row, Date.now()))}
      hidden={hidden}
      onClick={() => onPress(row)}
      ref={departing ? holdPillSlot : undefined}
      {...(departing && onExitEnd ? departingProps(onExitEnd) : null)}
    >
      <span className={css.countMark} aria-hidden="true"><KindGlyph kind={row.kind} /></span>
      <span className={bg.bgKind} data-bg-kind={row.kind}>{BG_KIND_WORDS[row.kind]}</span>
      {counter ? (
        /* THE WORKFLOW'S COUNTER FACE: its cells and "2 of 4", and nothing about what it is for or
           which model it runs; both are in its detail. */
        flow !== null ? (
          <>
            <WorkflowCells flow={flow} />
            <span className={bg.bgTally} data-bg-tally="">{workflowCounterText(flow)}</span>
          </>
        ) : null
      ) : (
        /* WHAT NEEDS HIM: the first words of its sentence, in clay with the stuck word. */
        <span className={bg.bgPurpose} data-bg-purpose="">
          {pillPurposeWords(pillSentence(row))}
        </span>
      )}
      <StateMark state={row.state} />
    </button>
  );
}




export interface HubPillProps {
  hub: HubPillRead;
  /** True while the running job's own detail is open: `aria-expanded`. */
  open: boolean;
  /** True when the pill does not fit (`fitPills`): neither drawn nor reachable by Tab. */
  hidden: boolean;
  /** A press opens the running job's detail. A lane that only waits has nothing to open. */
  onPress: (row: BgRow) => void;
  tip: BgTip;
  departing?: boolean;
  onExitEnd?: () => void;
}



export function HubPill(
  { hub, open, hidden, onPress, tip, departing = false, onExitEnd }: HubPillProps,
): JSX.Element {
  const row = hub.row;
  /* The state after the computer: no live dot while the job runs, and nothing at all for a running
   * job whose start is not on record (the face is then the computer alone). */
  const mark = hub.state === 'working' ? null : <StateMark state={hub.state} />;
  const words = hub.state === 'stuck' || hub.stateWords === ''
    ? null : <span data-hub-state-words="">{hub.stateWords}</span>;
  const face = (
    <span className={bg.bgHubFace} data-hub-face="" aria-hidden="true">
      <span className={bg.bgHubLead} data-hub-lead="">
        <span className={cn(css.countMark, bg.bgHubMark)} data-hub-mark=""><Glyph name="hub" size={13} /></span>
        <span className={bg.bgKind} data-hub-words="">{hub.words}</span>
        {mark !== null || words !== null ? (
          <span className={bg.bgHubState} data-hub-state={hub.state}>
            {mark}
            {words}
          </span>
        ) : null}
      </span>
    </span>
  );
  const shared = {
    className: cn(css.count, row !== null && css.countOpener, open && css.countOpen, bg.bgPill, bg.bgHub,
      departing && DEPARTING_CLASS),
    'data-bg-pill': 'hub',
    'data-hub-pill': '',
    'data-bg-key': hub.key,
    'data-state': hub.state,
    'data-bg-needs': hub.state === 'stuck' ? '' : undefined,
    'aria-label': hub.label,
    'data-tip': tip(hub.tip),
    hidden,
    ref: departing ? holdPillSlot : undefined,
    ...(departing && onExitEnd ? departingProps(onExitEnd) : null),
  };
  return row !== null ? (
    <button type="button" {...shared} aria-expanded={open} onClick={() => onPress(row)}>{face}</button>
  ) : (
    <span role="group" {...shared}>{face}</span>
  );
}

export interface RunningPillProps {
  running: LaneJobsPillRead;
  /** True while the list of the lane's long jobs is open: `aria-expanded`. */
  open: boolean;
  /** True when the pill does not fit (`fitPills`): neither drawn nor reachable by Tab. */
  hidden: boolean;
  /** A press opens the list of the lane's long jobs, or closes it. */
  onPress: () => void;
  tip: BgTip;
  departing?: boolean;
  onExitEnd?: () => void;
}



export function RunningPill(
  { running, open, hidden, onPress, tip, departing = false, onExitEnd }: RunningPillProps,
): JSX.Element {
  return (
    <button
      type="button"
      className={cn(css.count, css.countOpener, open && css.countOpen, bg.bgPill, bg.bgHub,
        departing && DEPARTING_CLASS)}
      data-bg-pill="running"
      data-running-pill=""
      data-bg-key={running.key}
      data-state="working"
      data-running-count={running.count}
      aria-label={running.label}
      aria-expanded={open}
      data-tip={tip(running.tip)}
      hidden={hidden}
      ref={departing ? holdPillSlot : undefined}
      onClick={() => onPress()}
      {...(departing && onExitEnd ? departingProps(onExitEnd) : null)}
    >
      <span className={bg.bgHubFace} data-running-face="" aria-hidden="true">
        <span className={bg.bgHubLead}>
          <span className={cn(css.countMark, bg.bgHubMark)}><Glyph name="run" size={13} /></span>
          <span className={bg.bgKind} data-running-words="">{running.face}</span>
        </span>
      </span>
    </button>
  );
}




/** One of a count pill's kinds: the monitors, the shells, the scheduled jobs, or (since 5 Oct 2026,
 *  one pill per kind) the workflows. */
export type CountPillKind = 'monitor' | 'workflow' | BgCountKind;

/** The workflows pill's noun, one and many: "1 workflow", "3 workflows". */
export const BG_WORKFLOW_NOUNS: readonly [string, string] = ['workflow', 'workflows'];

/** The noun, one and many, a count pill says. */
function nounsOf(kind: CountPillKind): readonly [string, string] {
  if (kind === 'workflow') return BG_WORKFLOW_NOUNS;
  return kind === 'monitor' ? BG_MONITOR_NOUNS : BG_COUNT_NOUNS[kind];
}

/** "4 monitors", "1 shell", "3 jobs". */
export function countNounText(kind: CountPillKind, n: number): string {
  const [one, many] = nounsOf(kind);
  return `${n} ${n === 1 ? one : many}`;
}

/** A count's own state word: "stopped" for a stuck member ({@link BG_STOPPED_WORD}, the word the face
 *  says in clay), else the kind's own word, so a monitor that waits is "watching". */
function countStateWord(kind: CountPillKind, state: BgState, why = ''): string {
  return state === 'stuck' ? bgStuckWordOf(kind, why) : bgStateWordOf(kind, state);
}

/** The clay words of a count's stuck members, each word once with its count: "1 failed", "2 stopped". */
function stuckWords(kind: CountPillKind, rows: readonly BgRow[]): { n: number; word: string }[] {
  const out: { n: number; word: string }[] = [];
  for (const row of rows.filter((r) => r.state === 'stuck')) {
    const word = countStateWord(kind, 'stuck', row.why);
    const at = out.find((w) => w.word === word);
    if (at !== undefined) at.n += 1; else out.push({ n: 1, word });
  }
  return out;
}

/** How several pieces of one kind stand, each state once, worst first: "4 watching", "1 stopped and 3
 *  watching". */
export function countStateWords(kind: CountPillKind, rows: readonly BgRow[]): string {
  const parts: string[] = [];
  for (const state of BG_STATE_ORDER) {
    const members = rows.filter((row) => row.state === state);
    if (state === 'stuck') {
      for (const word of stuckWords(kind, members)) parts.push(`${word.n} ${word.word}`);
    } else if (members.length > 0) parts.push(`${members.length} ${countStateWord(kind, state)}`);
  }
  return andList(parts);
}

/** How several monitors stand: {@link countStateWords} for monitors. */
export function monitorsStateWords(rows: readonly BgRow[]): string {
  return countStateWords('monitor', rows);
}

/** A count pill's tip: how many, how they stand, and what a press opens. */
export function countTip(kind: CountPillKind, rows: readonly BgRow[]): string {
  return `${countNounText(kind, rows.length)}: ${countStateWords(kind, rows)}. `
    + 'Click for each one\'s sentence and state.';
}

/** The monitors pill's tip. */
export function monitorsTip(rows: readonly BgRow[]): string {
  return countTip('monitor', rows);
}

/** A count pill's accessible name: "4 monitors, 1 stopped and 3 watching". */
export function countAriaLabel(kind: CountPillKind, rows: readonly BgRow[]): string {
  return `${countNounText(kind, rows.length)}, ${countStateWords(kind, rows)}`;
}

/** The monitors pill's accessible name. */
export function monitorsAriaLabel(rows: readonly BgRow[]): string {
  return countAriaLabel('monitor', rows);
}

/** How many of a count's members have stopped: the clay words on its face. */
export function stoppedCount(rows: readonly BgRow[]): number {
  return rows.filter((row) => row.state === 'stuck').length;
}

/** THE STATE A COUNT PILL WEARS: the worst of its members that still run. A stopped member says so in
 *  clay words on the face and never turns the whole pill clay, because the clay place on the row is
 *  kept for what needs him (option 4, panel 2). Only a count whose every member stopped is stuck. */
export function countFaceState(rows: readonly BgRow[]): BgState {
  const running = rows.filter((row) => row.state !== 'stuck');
  if (running.length === 0) return rows.length > 0 ? 'stuck' : 'waiting';
  return BG_STATE_ORDER.find((state) => running.some((row) => row.state === state)) ?? 'waiting';
}

export interface CountPillProps {
  /** Every member on the bar, in the bar's order. */
  rows: readonly BgRow[];
  /** True while its sheet is open: `aria-expanded`. */
  open: boolean;
  /** True when the pill does not fit (`fitPills`). */
  hidden: boolean;
  onPress: () => void;
  tip: BgTip;
  departing?: boolean;
  onExitEnd?: () => void;
}

/** ONE COUNT FACE for a kind: its glyph, the number and the noun in the count pills' own split, then
 *  either the state mark of its running members or, when some have stopped, ", 1 stopped" in clay. */
function CountFace({ kind, rows }: { kind: CountPillKind; rows: readonly BgRow[] }): JSX.Element {
  const stopped = stoppedCount(rows);
  const [one, many] = nounsOf(kind);
  const noun = rows.length === 1 ? one : many;
  return (
    <>
      <span className={css.countMark} aria-hidden="true"><KindGlyph kind={kind} /></span>
      <span className={css.countBody} aria-hidden="true">
        <span className={css.countNum}>{rows.length}</span>
        <span className={css.countWord}>{stopped > 0 ? `${noun},` : noun}</span>
      </span>
      {stopped > 0 ? (
        <span className={bg.bgStopped} data-bg-stopped={stopped} aria-hidden="true">
          {stuckWords(kind, rows).map((w) => `${w.n} ${w.word}`).join(', ')}
        </span>
      ) : <StateMark state={countFaceState(rows)} />}
    </>
  );
}

/** ONE PILL FOR ALL OF A LANE'S MONITORS: "4 monitors" with the state mark of its running members, or
 *  "4 monitors, 1 stopped" with the stopped words in clay. A press opens the monitors sheet, each
 *  monitor's plain sentence and state in the Background sheet's own rows. It is a `.count` button
 *  like every pill, so the two row band lock holds. */
export function MonitorsPill(
  { rows, open, hidden, onPress, tip, departing = false, onExitEnd }: CountPillProps,
): JSX.Element {
  return (
    <button
      type="button"
      className={cn(css.count, css.countOpener, open && css.countOpen, bg.bgPill,
        departing && DEPARTING_CLASS)}
      data-bg-pill="monitors"
      data-bg-monitors=""
      data-bg-key={BG_MONITORS_KEY}
      data-state={countFaceState(rows)}
      aria-expanded={open}
      aria-label={monitorsAriaLabel(rows)}
      data-tip={tip(monitorsTip(rows))}
      hidden={hidden}
      onClick={onPress}
      ref={departing ? holdPillSlot : undefined}
      {...(departing && onExitEnd ? departingProps(onExitEnd) : null)}
    >
      <CountFace kind="monitor" rows={rows} />
    </button>
  );
}

/** ONE PILL FOR ALL OF A LANE'S SHELLS, or all of its scheduled jobs (option 4): "2 shells", "1 job",
 *  on the monitors pill's own pattern. A press opens that kind's sheet. A stuck shell or job is not
 *  here: it needs him, so it leads the row as its own pill. */
export function CountPill(
  { of, rows, open, hidden, onPress, tip, departing = false, onExitEnd }: CountPillProps & { of: BgCountKind },
): JSX.Element {
  return (
    <button
      type="button"
      className={cn(css.count, css.countOpener, open && css.countOpen, bg.bgPill,
        departing && DEPARTING_CLASS)}
      data-bg-pill={`${of}s`}
      data-bg-count={of}
      data-bg-key={BG_COUNT_KEYS[of]}
      data-state={countFaceState(rows)}
      aria-expanded={open}
      aria-label={countAriaLabel(of, rows)}
      data-tip={tip(countTip(of, rows))}
      hidden={hidden}
      onClick={onPress}
      ref={departing ? holdPillSlot : undefined}
      {...(departing && onExitEnd ? departingProps(onExitEnd) : null)}
    >
      <CountFace kind={of} rows={rows} />
    </button>
  );
}

/** How long the longest running of several has run, "12 min", or null when none has a start. */
export function longestRunWords(rows: readonly BgRow[], now: number): string | null {
  const starts = rows.map((row) => row.startedAt).filter((at): at is number => at !== null && now >= at);
  return starts.length > 0 ? bgSpanWords(now - Math.min(...starts)) : null;
}

/** The workflows pill's accessible name: "3 workflows, 1 working and 2 waiting, the longest running
 *  12 min". Each one's own sentence and progress are in the list a press opens. */
export function workflowsAriaLabel(rows: readonly BgRow[], now: number): string {
  const longest = longestRunWords(rows, now);
  return `${countAriaLabel('workflow', rows)}${longest !== null ? `, the longest running ${longest}` : ''}`;
}

/** The workflows pill's tip: how many, how they stand, and how long the longest has run. */
export function workflowsTip(rows: readonly BgRow[], now: number): string {
  const longest = longestRunWords(rows, now);
  return `${countNounText('workflow', rows.length)}: ${countStateWords('workflow', rows)}.`
    + (longest !== null ? ` The longest has run ${longest}.` : '');
}



export function WorkflowsPill(
  { rows, open, hidden, onPress, tip, departing = false, onExitEnd }: CountPillProps,
): JSX.Element {
  const now = Date.now();
  return (
    <button
      type="button"
      className={cn(css.count, css.countOpener, open && css.countOpen, bg.bgPill,
        departing && DEPARTING_CLASS)}
      data-bg-pill="workflows"
      data-bg-workflows=""
      data-bg-key={BG_WORKFLOWS_KEY}
      data-state={countFaceState(rows)}
      data-bg-needs={stoppedCount(rows) > 0 ? '' : undefined}
      aria-expanded={open}
      aria-label={workflowsAriaLabel(rows, now)}
      data-tip={tip(workflowsTip(rows, now))}
      hidden={hidden}
      onClick={onPress}
      ref={departing ? holdPillSlot : undefined}
      {...(departing && onExitEnd ? departingProps(onExitEnd) : null)}
    >
      <CountFace kind="workflow" rows={rows} />
    </button>
  );
}

/* ------------------------------------------------------------------------------------------------
 * THE FIT (design 3, "Order and fit")
 * --------------------------------------------------------------------------------------------- */

/** One measurement of the container: the room it gives the pills and the gap between two. */
interface Room {
  room: number;
  gap: number;
}

/** What the last fit decided, and against which keys and which measuring. */
interface Fit {
  sig: string;
  epoch: number;
  shown: number;
  room: Room;
}

/** Nothing measured: the room of a container not laid out, which shows every pill. */
const NO_ROOM: Room = { room: 0, gap: 0 };

/** Keys joined with a separator no key can carry, so two key lists compare as one string. */
const KEY_JOIN = '\u0000';

/** A width that moved by less than this is the same width: subpixel noise is not a new layout. */
const WIDTH_NOISE_PX = 0.5;

/** How many times one fit (one set of keys, one epoch) may decide a new count within one burst
 *  before it settles. Past this the fit is oscillating, not converging, so it keeps the smallest
 *  count it chose. */
const MAX_REFITS = 3;

/** Decisions further apart than this are separate fits (a tally ticking a minute later), not one
 *  oscillation: an oscillation re-renders in the same layout phase, milliseconds apart. */
const REFIT_BURST_MS = 1000;

/** The drawn pills in a container by key: a pill `hidden` keeps out of the layout, and a ghost on
 *  its way out, are not read. */
function drawnPills(container: HTMLElement): Map<string, HTMLElement> {
  const out = new Map<string, HTMLElement>();
  container.querySelectorAll<HTMLElement>('[data-bg-key]').forEach((el) => {
    const key = el.getAttribute('data-bg-key');
    if (key !== null && !el.hidden && !el.hasAttribute('data-departing')) out.set(key, el);
  });
  return out;
}

/** Two readings of the room are one room when neither number moved by more than subpixel noise. A
 *  room measured afresh is a new object on every pass, so identity alone would call every fresh
 *  measuring a change. NO_ROOM is a mark, not a measuring, and equals only itself. */
function sameRoom(a: Room, b: Room): boolean {
  if (a === b) return true;
  if (a === NO_ROOM || b === NO_ROOM) return false;
  return Math.abs(a.room - b.room) <= WIDTH_NOISE_PX && Math.abs(a.gap - b.gap) <= WIDTH_NOISE_PX;
}

/** THE CONTAINER'S WIDTH TO THE FRACTION (1 Oct 2026). clientWidth is whole pixels, and every pill is
 *  read to the fraction (getBoundingClientRect), so in a container sized by its content (the dock's,
 *  inside .pillsRow) one pill of 83.4 stood in a room of 83 and was hidden although it fits. The box's
 *  own fractional width is the room when it agrees with clientWidth within a pixel; anything else (a
 *  border, a transform, an engine that lays nothing out) keeps clientWidth. */
function boxWidth(container: HTMLElement): number {
  const whole = container.clientWidth;
  const exact = container.getBoundingClientRect().width;
  return exact > 0 && Math.abs(exact - whole) < 1 ? exact : whole;
}

/** The room and the gap, read while every pill is drawn. A slot the bar holds for a face it does not
 *  own (the dock's sub-agents count, `data-bg-slot`) is always drawn, so its width and one gap come
 *  off the room before any pill is placed. */
function measureRoom(container: HTMLElement): Room {
  const read = Number.parseFloat(window.getComputedStyle(container).columnGap);
  const gap = Number.isFinite(read) ? read : 0;
  let room = boxWidth(container);
  for (const slot of Array.from(container.children)) {
    if (!slot.hasAttribute('data-bg-slot')) continue;
    const w = slot.getBoundingClientRect().width;
    if (w > 0) room -= w + gap;
  }
  return { room, gap };
}



export function usePillFit(
  containerRef: RefObject<HTMLElement | null>,
  keys: readonly string[],
  /** Anything else that moves the room, such as a slot arriving or leaving: a change fits again. */
  also = '',
): number {
  const sig = `${keys.join(KEY_JOIN)}${KEY_JOIN}${also}`;
  const widths = useRef(new Map<string, number>());
  const settledWidth = useRef<number | null>(null);
  const someHidden = useRef(false);
  const observed = useRef<{ el: HTMLElement; ro: ResizeObserver } | null>(null);
  /** The counts this fit (this sig, this epoch) has decided, to catch an oscillation (NO OSCILLATION). */
  const churn = useRef<{
    sig: string; epoch: number; decided: number; least: number; leastRoom: Room; at: number;
  }>({
    sig: '', epoch: -1, decided: 0, least: Number.POSITIVE_INFINITY, leastRoom: NO_ROOM, at: 0,
  });
  const [epoch, setEpoch] = useState(0);
  const [fit, setFit] = useState<Fit | null>(null);
  const settled = fit !== null && fit.sig === sig && fit.epoch === epoch;
  const shown = settled ? Math.min(fit.shown, keys.length) : keys.length;
  someHidden.current = shown < keys.length;

  useLayoutEffect(() => {
    const container = containerRef.current;
    const all = keys.length;

    /* Observe the element the ref holds now, whichever it is. */
    if ((observed.current?.el ?? null) !== container) {
      observed.current?.ro.disconnect();
      observed.current = null;
      if (container !== null && typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(() => {
          const el = observed.current?.el ?? null;
          if (el !== null && settledWidth.current !== null
            && Math.abs(el.clientWidth - settledWidth.current) <= WIDTH_NOISE_PX) return;
          setEpoch((e) => e + 1);
        });
        ro.observe(container);
        observed.current = { el: container, ro };
      }
    }

    /* EVERY WRITE GOES THROUGH HERE, from either branch. A decision equal to the settled fit writes
     * nothing. Any other is counted for this fit (this sig, this epoch, this burst); past MAX_REFITS
     * the fit makes ONE settling write, the smallest count it chose with the room it chose it
     * against, journals it, and writes nothing more in the burst. Answers whether it wrote. */
    const decide = (shown: number, room: Room): boolean => {
      if (settled && fit.shown === shown && sameRoom(fit.room, room)) return false;
      const c = churn.current;
      const now = Date.now();
      if (c.sig !== sig || c.epoch !== epoch || now - c.at > REFIT_BURST_MS) {
        churn.current = { sig, epoch, decided: 1, least: shown, leastRoom: room, at: now };
      } else {
        c.at = now;
        c.decided += 1;
        if (shown < c.least) { c.least = shown; c.leastRoom = room; }
        if (c.decided > MAX_REFITS) {
          if (c.decided > MAX_REFITS + 1) return false;
          noteBoot('bottom-bar', `pill-fit-oscillation settled on ${c.least} of ${all} after ${MAX_REFITS} refits`);
          if (settled && fit.shown === c.least && sameRoom(fit.room, c.leastRoom)) return false;
          setFit({ sig, epoch, shown: c.least, room: c.leastRoom });
          return true;
        }
      }
      setFit({ sig, epoch, shown, room });
      return true;
    };

    const showAll = (): void => {
      settledWidth.current = null;
      decide(all, NO_ROOM);
    };
    if (container === null) { showAll(); return; }

    /* Read every drawn pill, and forget keys that have left so the map never grows. */
    let moved = false;
    for (const [key, el] of drawnPills(container)) {
      const w = el.getBoundingClientRect().width;
      if (!(w > 0)) continue;
      const was = widths.current.get(key);
      if (was === undefined || Math.abs(was - w) > WIDTH_NOISE_PX) moved = true;
      widths.current.set(key, w);
    }
    const live = new Set(keys);
    for (const key of [...widths.current.keys()]) if (!live.has(key)) widths.current.delete(key);

    const list: number[] = [];
    for (const key of keys) {
      const w = widths.current.get(key);
      if (w === undefined) { showAll(); return; }
      list.push(w);
    }
    /* A settled fit that measured a room AND HID A PILL keeps that room, and the container's width
     * now is whatever that fit left (0, when it hid the only pill of a container sized by its
     * content): that width is never the room and never "no layout". Otherwise every pill is drawn in
     * this commit (unsettled, settled on NO_ROOM, or settled showing all), so the container's width
     * is the room. THE KEPT ROOM OF A FIT THAT SHOWED ALL IS NOT THE ROOM (the hub copy press of 4 Oct
     * 2026, take ta68b5e6, step 7): in the dock the container is sized by its content, so that room
     * was the pills' own width, and a pill that grew by one digit ("running 9 min" to "running 10
     * min") no longer fitted it; the monitors pill was hidden beside free room and the container that
     * shrank around the rest was recorded as settled, so nothing asked again. */
    let room: Room;
    if (settled && fit.room !== NO_ROOM && fit.shown < all) {
      room = fit.room;
      if (!moved) {
        settledWidth.current = container.clientWidth;
        return;
      }
    } else {
      /* No layout (a container of no width) shows every pill; a slot wider than the room leaves none. */
      if (!(container.clientWidth > 0)) { showAll(); return; }
      room = measureRoom(container);
      if (!Number.isFinite(room.room)) { showAll(); return; }
    }
    const n = Math.max(0, Math.min(all, Math.floor(fitPills(list, room.room, room.gap))));
    if (!decide(n, room)) settledWidth.current = container.clientWidth;
  });

  useEffect(() => {
    /* The belt for a container sized by its content: only a window resize tells it that room
     * opened, and only a bar that hides something has anything to gain from asking. */
    const onWindow = (): void => {
      if (someHidden.current) setEpoch((e) => e + 1);
    };
    window.addEventListener('resize', onWindow);
    return () => {
      window.removeEventListener('resize', onWindow);
      observed.current?.ro.disconnect();
      observed.current = null;
    };
  }, []);

  return shown;
}
