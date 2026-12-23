

import { useSyncExternalStore } from 'react';
import { showAgent, useStore } from '../store/useStore';
import { askInboxOpen, useColumnBeside } from './inboxFold';
import { projectHost } from './lanes';
import { openProjectChat, projectChatOf } from './projectChat';
import { takeNoteOffStage, useStageNote } from './stageNote';
import { keepStageNote } from './noteChatKeep';
import {
  hqLevel, hqTrailStamp, noteHqStep, resetHqTrail, setHqStepper, subscribeHqTrail, type HqLevelRead, type HqStep,
} from './hqTrail';

/** Every word HQ draws or speaks, written once. */
export const HQ_WORDS = {
  /** The row's word, the wall's name, and its head's own word. */
  name: 'HQ',
  /** The row's spoken name, with the number of notes waiting on him when the inbox has been read. */
  row: (count: number | null): string => (count === null || count === 0 ? 'HQ, the whole estate' : `HQ, the whole estate, ${count} waiting on you`),
  /** The row's tip. */
  tip: 'The whole estate, and every note for you',
  /** The wall's spoken name. */
  wall: 'HQ, the whole estate',

  /* ---- THE HEAD: the newest change anywhere, and two doors (the live gist, 16 Nov 2026) ---- */
  /** The head's line, its small word over the newest change: "Latest · now", "Latest · 12 min ago", "Latest · Sun". */
  latestEye: (ago: string): string => `Latest · ${ago}`,
  /** The head's line spoken, and its tip: one press opens the day's stream. */
  latestSaid: 'The newest change. Open today’s stream',
  /** A fresh feed with no gist in it yet. */
  noLatest: 'No project has new words yet.',
  /** The feed is late: its small word, and the line with the last read and how long ago, in the viewer's own zone. */
  lateEye: 'Late',
  lateLine: (clock: string, zone: string, ago: string | null): string => (ago === null
    ? `Last read ${clock} (${zone}). These are the last words.`
    : `Last read ${clock} (${zone}), ${ago} ago. These are the last words.`),
  /** No feed on this Mac: its small word, and the line that says what each card shows instead. */
  missingEye: 'No gist feed',
  missingLine: 'No gist feed on this Mac yet. Each card shows its Lead’s own task line.',
  /** Before the first read answers, which is never "missing". */
  readingLine: 'Reading the latest words.',
  /** Safe view: the head names no project and no words. */
  safeLine: 'Safe view hides every project’s words.',
  /** The day's stream: the door in the head, and its tip. */
  today: 'Today',
  todayTip: 'Every change today, newest first',
  /** The inbox's door in the head: how many notes are new for him; one press shows or folds his inbox. */
  forYou: (n: number): string => (n > 0 ? `${n} for you` : 'Nothing new for you'),
  forYouTip: 'Your inbox carries what needs you',
  forYouSaid: (n: number): string => (n > 0 ? `${n} new for you. Show or fold your inbox` : 'Nothing new for you. Show or fold your inbox'),

  /* ---- A CARD: one a project ---- */
  /** A card's name: the project's chat, as a project's name on the left opens it. */
  nameSaid: (project: string): string => `Open the ${project} project chat`,
  /** A card's words: that project's earlier gists, in the drawer. */
  wordsSaid: (project: string, words: string): string => `${project}: ${words} Show its earlier gists`,
  /** His marks on a card, each a door to the inbox but the ring. */
  newMark: 'New for you. Open the inbox',
  newMarkSaid: (project: string): string => `New for you from ${project}. Open the inbox`,
  openMark: 'Open with you. Open the inbox',
  openMarkSaid: (project: string): string => `Something open with you from ${project}. Open the inbox`,
  workingMark: 'Agents are working',
  /** How old a card's words are, said in full in its tip. */
  changedSaid: (age: { minutes: number; hours: number; day: string | null }): string => {
    if (age.day !== null) return `Last changed ${age.day}`;
    if (age.hours > 0) return `Changed ${age.hours} ${age.hours === 1 ? 'hour' : 'hours'} ago`;
    if (age.minutes > 0) return `Changed ${age.minutes} ${age.minutes === 1 ? 'minute' : 'minutes'} ago`;
    return 'Changed just now';
  },
  /** The ages a card draws: now, minutes, hours, then the day. */
  ageNow: 'now',
  ageMinutes: (n: number): string => `${n} min`,
  ageHours: (n: number): string => `${n} h`,
  /** A card with no gist: its Lead's own task, labelled as such, or the Lead's own line, or a project with no agent. */
  taskEye: (who: string): string => `${who}’s task`,
  noTaskEye: 'No task line',
  noAgent: 'No agent of its own yet.',
  noTask: 'No task in progress.',
  /** Safe view: a card says only whether its agents are moving; the foot already says which projects rest. */
  safeMoving: 'Agents are working.',
  safeQuiet: 'No agent is working right now.',

  /* ---- AT REST: the foot ---- */
  restHead: 'At rest',
  restSaid: (project: string, day: string, words: string): string => `${project}, at rest since ${day}: ${words} Show its last words`,

  /* ---- THE DRAWER: the day's stream, or one project's earlier gists ---- */
  todayTitle: 'Today',
  todaySub: (zone: string): string => `Every change, newest first. Times in ${zone}.`,
  todayEmpty: 'No project has changed its words yet today.',
  projectSub: (zone: string): string => `Its gists, newest first. Times in ${zone}.`,
  restSub: (day: string): string => `At rest since ${day}. Its last words.`,
  openChat: 'Open the project chat',
  wholeToday: 'The whole estate today',
  close: 'Close',
  closeTip: 'Close (Esc)',

  /* ---- THE AGENTS PANEL'S LINES (components/hq/agentReading, read by the project chat's Agents panel too) ---- */
  /** A resting agent's line: since its last turn ended, when the lane's own Stop signal says when. */
  restingSince: (at: string | null): string => (at === null ? 'Resting' : `Resting since ${at}`),
  /** A resting agent with a note for him. */
  forHim: 'Has a note for you',
  /** A resting agent with a question for him. */
  asksHim: 'Needs you',
  /** A wall with no project on it yet. */
  empty: 'No projects are on the left side yet.',
  /** Where one Esc from the message box goes on the path down from HQ, in the box's resting hint (the page's flow corner,
   *  "How you get back": an agent on its own, "Esc steps to its project's chat"; a project's chat, "Esc, or HQ"). */
  esc: (kind: HqStep['kind']): string => (kind === 'agent' ? 'esc to project' : 'esc to HQ'),
} as const;

/** WHERE ONE ESC FROM THE MESSAGE BOX GOES while the path down from HQ is good for what stands in front (lib/hqTrail
 *  `hqLevel`), or null off it, where the box keeps "esc to lane", his 12 Oct pick. On the path an Esc from the empty box
 *  is a step back up it (lib/chatHome 'level') and never reaches the lane, so the hint names where it goes. */
export function hqEscWordsOf(s: HqLevelRead): string | null {
  const at = hqLevel(s);
  return at === null ? null : HQ_WORDS.esc(at.kind);
}

/** The same, drawn: it follows the store and each change of the noted step. */
export function useHqEscWords(): string | null {
  useSyncExternalStore(subscribeHqTrail, hqTrailStamp, hqTrailStamp);
  return useStore((s) => hqEscWordsOf(s));
}

/** How the agents of one project stand, in words: "2 working, 1 waiting, 3 resting" (the page's `tally`). */
export function hqTally(counts: { working: number; waiting: number; trouble: number; resting: number }): string {
  const out: string[] = [];
  if (counts.working > 0) out.push(`${counts.working} working`);
  if (counts.waiting > 0) out.push(`${counts.waiting} waiting`);
  if (counts.trouble > 0) out.push(`${counts.trouble} with account trouble`);
  if (counts.resting > 0) out.push(`${counts.resting} resting`);
  return out.join(', ');
}

/** What the HQ rule reads of the store. The store's own state satisfies it. */
export interface HqChosenRead {
  inboxChosen: boolean;
  answersLane: unknown;
  inboxProject: string | null;
}

/** HQ IS CHOSEN, pure: its row pressed, and the column on everyone (a lane or a project scope lets it go). */
export function hqChosen(s: HqChosenRead): boolean {
  return s.inboxChosen && s.answersLane === null && s.inboxProject === null;
}

/** IS HQ ON THE RIGHT SIDE NOW: chosen, beside the inbox column (his edition), and nothing the inbox opened standing on
 *  the stage of the seat in front. */
export function useHqStanding(): boolean {
  const beside = useColumnBeside();
  const chosen = useStore(hqChosen);
  const seat = useStore((s) => s.agent);
  const note = useStageNote(seat);
  return beside && chosen && note === null;
}

/** IS HQ CHOSEN, beside the column: the row wears the one fill whether the wall stands or a note it opened stands over
 *  it for a moment. */
export function useHqChosen(): boolean {
  const beside = useColumnBeside();
  const chosen = useStore(hqChosen);
  return beside && chosen;
}

/** OPEN HQ: the row's own press. What stood open on the right leaves (a press on the left side always leaves what is
 *  open), the column shows everyone, open, and the mark is raised. `keys: false` (a pointer's press) leaves the keys where
 *  they were, as the Inbox row's press did. */
export function openHq(keys = true): void {
  const st = useStore.getState();
  

  keepStageNote(st.agent);
  takeNoteOffStage(st.agent);
  resetHqTrail();
  st.setAnswersLane(null);
  useStore.getState().setInboxChosen(true);
  askInboxOpen(keys);
}

/** LET HQ GO: a second press on the chosen row. The column goes back to the lane he was on and the row is plain again
 *  (e9dc5c945's `deselectInbox`, word for word). */
export function letHqGo(): void {
  const st = useStore.getState();
  st.setInboxChosen(false);
  resetHqTrail();
  const owner = st.projects.find((p) => p.agents.some((a) => a.id === st.agent));
  const seat = owner?.agents.find((a) => a.id === st.agent);
  if (owner && seat) st.setAnswersLane({ host: projectHost(owner), lane: seat.workspace });
}

/** FOLD OR UNFOLD ONE PROJECT ON THE LEFT, by the store's own fold (`toggleProject`), only when it is not so already. */
export function setProjectFold(projectId: string, folded: boolean): void {
  const st = useStore.getState();
  if ((st.collapsed[projectId] === true) !== folded) st.toggleProject(projectId);
}

/** A LANE PRESSED: the left side's own lane press (rail/EstateRail `selectSeat`), for a door that opens one lane from
 *  HQ. The lane in front, chosen instead of HQ, and the inbox on that lane while the lane scope is on. */
export function pressLane(agentId: string): void {
  /* A press on the left side spends Esc's path down from HQ (lib/hqTrail); a door that walks the path notes its step after. */
  resetHqTrail();
  showAgent(agentId);
  /* A lane pressed is chosen and HQ is not (HQ is chosen only after its own press). */
  useStore.getState().setInboxChosen(false);
  /* THE INBOX FOLLOWS THE LANE PRESSED (the stage prototype, change d, lib/stageProto). */
  const st = useStore.getState();
  if (!st.stageProto.inboxThisLane) return;
  const owner = st.projects.find((p) => p.agents.some((a) => a.id === agentId));
  const seat = owner?.agents.find((a) => a.id === agentId);
  if (owner && seat) st.setAnswersLane({ host: projectHost(owner), lane: seat.workspace });
}

/** A PROJECT OPENED (a card's name on the wall, a project's name on the left): its chat with its Agents panel beside it,
 *  its lanes folded on the left, the inbox on the project. False, and nothing done, for a project with no chat. `from`
 *  says where the press came from, for Esc's one step back (lib/hqTrail). */
export function openProjectChatAt(projectId: string, from: 'hq' | 'left'): boolean {
  const chat = projectChatOf(projectId);
  if (chat === null) return false;
  const st = useStore.getState();
  

  const leaving = st.projects.find((p) => p.agents.some((a) => a.id === st.agent))?.id ?? null;
  if (leaving === null || leaving === projectId) {
    if (chat.lead !== st.agent) keepStageNote(st.agent);
    takeNoteOffStage(st.agent);
  }
  setProjectFold(projectId, true);
  openProjectChat(projectId);
  useStore.getState().setInboxChosen(false);
  if (useStore.getState().stageProto.inboxThisLane) useStore.getState().setInboxProject(projectId);
  if (from === 'hq') noteHqStep({ kind: 'project', projectId });
  else resetHqTrail();
  return true;
}

/* AN AGENT OPENED FROM THE WALL went with the wall's agent rows (the live gist, 16 Nov 2026: "Every agent row" is
 * dropped). The trail (lib/hqTrail) keeps its agent step, which the step back below still walks, so a path noted before
 * this build or by a later door reads the same. */

/** ONE STEP BACK UP THE PATH FROM HQ (lib/hqTrail; the page's flow corner): an agent step goes to its project's chat,
 *  and a project's chat opened from the wall steps to HQ. The keys stay where they were. */
function stepBack(at: HqStep): void {
  if (at.kind === 'agent') {
    if (!openProjectChatAt(at.projectId, 'hq')) openHq(false);
    return;
  }
  openHq(false);
}
setHqStepper(stepBack);
