

import { useSyncExternalStore } from 'react';
import { showAgent, useStore } from '../store/useStore';
import type { Agent } from '../types/estate';
import { firstSubstance, sayText, type ChatSay, type LaneChatModel } from './laneChat';
import { useLaneChat } from './laneChatFollow';
import { withThe } from './theWord';
import { heldLaneTranscript, laneTranscriptsBefore, useLaneWorkExtras } from './laneWork';
import {
  chatLedBy, projectChatOf, resetProjectChatPlaceForTest, subscribeChats, type ProjectChat,
} from './projectChatPlace';

/* THE REGISTRY, THE RULE AND THE PILL PRESSED live in ./projectChatPlace, which needs no store, so the one way home on
 * Escape (lib/chatHome) can read them; every name of theirs is this module's too. */
export {
  chatLedBy, crewPressed, foldCrewSide, pressCrewChip, projectChatOf, projectChatStanding, registerProjectChat,
  showCrewSide, unregisterProjectChat, useCrewPressed, useHasProjectChat, type ProjectChat,
} from './projectChatPlace';

/** THE PROJECT CHAT THAT STANDS WITH THIS LANE IN FRONT, or null: read by the lane's chat (components/simple/LaneChat).
 *  One subscription to the registry and one yes or no from the store, so every other lane reads null and draws nothing
 *  more. */
export function useProjectChatHere(agentId: string): ProjectChat | null {
  const chat = useSyncExternalStore(subscribeChats, () => chatLedBy(agentId), () => chatLedBy(agentId));
  /* A project that is its Lead's one row has no head to fold: its chat stands with its Lead in front (`solo`). */
  const folded = useStore((s) => chat !== null && (chat.solo === true || s.collapsed[chat.projectId] === true));
  return chat !== null && folded ? chat : null;
}

/** IS THIS PROJECT'S CHAT ON SCREEN? Its Lead in front and its head folded (the head's selection dress and the name's
 *  pressed state, components/rail/ProjectModule). False for a project with no chat. */
export function useProjectChatOpen(projectId: string): boolean {
  const chat = useSyncExternalStore(subscribeChats, () => projectChatOf(projectId), () => projectChatOf(projectId));
  return useStore((s) => chat !== null && s.agent === chat.lead && (chat.solo === true || s.collapsed[projectId] === true));
}

/** Select the project's Lead without changing the head's fold. */
export function openProjectChat(projectId: string): void {
  const chat = projectChatOf(projectId);
  if (chat === null) return;
  showAgent(chat.lead);
}

/* ---- WHAT EACH AGENT IS ON: ITS OWN TRANSCRIPT, READ AS ITS CHAT READS IT ------------------------------------------ */

/**
 * AN AGENT'S CHAT MODEL, read from its transcript exactly as its own chat reads it (components/simple/LaneChat
 * `useSimpleChatSource`, lib/liveLine `useLiveLine`): what the dock says now, else the last transcript it named, with the
 * sessions before it. One follower per transcript is shared by every reader (lib/laneChatFollow), so a chip, a card and
 * the chat beside cost one read. Null while it loads, and for a lane with no chat (Codex, a shell).
 */
export function useCrewModel(host: string, agent: Pick<Agent, 'workspace' | 'runtime'>): LaneChatModel | null {
  const lane = agent.workspace;
  const extras = useLaneWorkExtras(host, lane);
  const named = extras?.transcript ?? heldLaneTranscript(host, lane);
  const ref = agent.runtime === 'Claude Code' ? named ?? null : null;
  const before = ref === null ? null : laneTranscriptsBefore(host, lane).filter((b) => b.transcript !== ref.transcript);
  const read = useLaneChat(host, ref, before);
  return read?.kind === 'ready' ? read.model : null;
}

/** The word Wait leading a task's words, in the forms a checklist writes (lib/waitingOn `LEADS_WITH_WAIT`). */
const LEADS_WITH_WAIT = /^(?:wait|waits|waiting)(?=[\s:;,.!?]|$)/i;

/** One line of words, folded to one space; null when empty. */
function oneLine(raw: string | null | undefined): string | null {
  const text = raw?.replace(/\s+/g, ' ').trim() ?? '';
  return text === '' ? null : text;
}

/** How an agent stands, as its chip says it: at work, waiting on another lane, or quiet. */
export type CrewTone = 'working' | 'waiting' | 'quiet';

export interface CrewLine {
  tone: CrewTone;
  /** The task it is on, in its own words (its in-progress task's activeForm, else its subject); a wait as the lane wrote
   *  it ("Waiting on Site: the checkout link"); null when it is on nothing. */
  words: string | null;
}

/**
 * WHAT A CHIP SAYS, pure. The newest task in progress gives the words (the live line's own choice, lib/liveLine
 * `taskDoing`); words that lead with Wait, or the lane's own wait on another lane, make it waiting, its verb made
 * continuous as the waiting line makes it (lib/waitingOn); a lane at work with no task says nothing in words, since its
 * ring says it works and a step's sentence is not the task. Never a word the lane did not write.
 */
export function crewLine(model: Pick<LaneChatModel, 'tasks' | 'waitOn'> | null, busy: boolean): CrewLine {
  let doing: LaneChatModel['tasks'][number] | null = null;
  for (const task of model?.tasks ?? []) {
    if (task.state !== 'doing') continue;
    if (doing === null || (task.at ?? -1) >= (doing.at ?? -1)) doing = task;
  }
  const words = doing === null ? null : oneLine(doing.doing) ?? oneLine(doing.words);
  if (words !== null && LEADS_WITH_WAIT.test(words)) return { tone: 'waiting', words: words.replace(LEADS_WITH_WAIT, 'Waiting') };
  const wait = model?.waitOn ?? null;
  if (!busy && wait !== null) {
    const what = oneLine(wait.what);
    return { tone: 'waiting', words: what === null ? `Waiting on ${wait.lane}` : `Waiting on ${wait.lane}: ${what}` };
  }
  return { tone: busy ? 'working' : 'quiet', words };
}

/* ---- B, THE HANDOFFS --------------------------------------------------------------------------------------------------- */

/** One job the Lead handed one agent, as the agent's own transcript records it. */
export interface Handoff {
  /** Unique across the project: the agent and its turn. */
  key: string;
  agentId: string;
  /** What was handed over: the Lead's message's own headline. */
  title: string;
  /** When it was handed over: the hub's stamp on the message, ms since the epoch. */
  at: number;
  /** When the agent's turn on it ended, or null while it is open. */
  endedAt: number | null;
  /** What landed: the first sentence of substance of the agent's last words in that turn, once it ended; else null. */
  landed: string | null;
}

/** The lane addresses the Lead's mail can carry in the hub's header: its workspace (its lane address). */
export function leadAddresses(lead: Pick<Agent, 'workspace'> | undefined): readonly string[] {
  return lead === undefined || lead.workspace.trim() === '' ? [] : [lead.workspace.trim()];
}

/**
 * THE JOBS THE LEAD HANDED THIS AGENT, oldest first, pure: every turn of the agent's that the Lead's own cross lane
 * message opened. Its headline is what, the hub's stamp is when, its end and its last words are how it ended.
 */
export function handoffsOf(model: Pick<LaneChatModel, 'turns'> | null, agentId: string, lead: readonly string[]): Handoff[] {
  if (model === null || lead.length === 0) return [];
  const out: Handoff[] = [];
  for (const turn of model.turns) {
    const cross = turn.cross;
    if (cross === null || cross.at === null || !lead.includes(cross.from)) continue;
    const title = oneLine(cross.title);
    if (title === null) continue;
    const says = turn.rows.filter((row): row is ChatSay => row.kind === 'say');
    const last = says[says.length - 1];
    const landed = turn.endedAt === null || last === undefined ? null : oneLine(firstSubstance(sayText(last)));
    out.push({ key: `${agentId}\u0000${turn.key}`, agentId, title, at: cross.at, endedAt: turn.endedAt, landed });
  }
  return out;
}

/** How a handoff stands now. */
export type HandoffState = 'working' | 'waiting' | 'done' | 'handed';

/**
 * HOW A HANDOFF STANDS, pure. Only the agent's newest handoff can be the one it works on or waits on: its own wait on
 * another lane first (a job can end its turn and still wait), then done once its turn has ended, then working while the
 * lane is at work. An older one ended is done; one never ended, or the newest while the lane is quiet, is handed over
 * and not started yet.
 */
export function handoffState(h: Pick<Handoff, 'endedAt'>, newest: boolean, line: CrewLine): HandoffState {
  if (newest && line.tone === 'waiting') return 'waiting';
  if (h.endedAt !== null) return 'done';
  if (newest && line.tone === 'working') return 'working';
  return 'handed';
}

/**
 * WHERE EACH HANDOFF STANDS AMONG THE LEAD'S TURNS, pure: after the last turn that began at or before it, as a note
 * stands (lib/chatNote `chatNoteSlot`), so the chat reads in time. Answers each place (the index of the turn it stands
 * before; the turns' length for the foot) with its handoffs, oldest first.
 */
export function handoffPlaces(
  turns: ReadonlyArray<{ startedAt: number | null }>, handoffs: readonly Handoff[],
): Map<number, Handoff[]> {
  const places = new Map<number, Handoff[]>();
  for (const h of [...handoffs].sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1))) {
    let after = -1;
    turns.forEach((turn, i) => {
      if (turn.startedAt !== null && turn.startedAt <= h.at) after = i;
    });
    const at = after + 1;
    const here = places.get(at);
    if (here === undefined) places.set(at, [h]); else here.push(h);
  }
  return places;
}

/* ---- THE HANDOFFS EACH CHIP READS, FOR THE PROJECT CHAT ---------------------------------------------------------------
 * Each chip follows its own agent's transcript (it says what that agent is on), so it is the chip that names the
 * agent's handoffs to the project chat; the cards then read each agent's live state themselves. A chip that goes takes
 * its agent's handoffs with it. */

const handoffsBy = new Map<string, Map<string, { said: string; list: readonly Handoff[] }>>();
const handoffListeners = new Set<() => void>();
const handoffsSeen = new Map<string, { stamp: number; list: readonly Handoff[] }>();
let handoffsStamp = 0;

function subscribeHandoffs(listen: () => void): () => void {
  handoffListeners.add(listen);
  return () => { handoffListeners.delete(listen); };
}

function handoffsMoved(): void {
  handoffsStamp += 1;
  handoffListeners.forEach((fn) => fn());
}

const handoffSaid = (list: readonly Handoff[]): string =>
  list.map((h) => `${h.key}|${h.at}|${h.endedAt ?? ''}|${h.title}|${h.landed ?? ''}`).join('\n');

/** Name one agent's handoffs to its project's chat; nothing moves when they say the same. */
export function publishHandoffs(projectId: string, agentId: string, list: readonly Handoff[]): void {
  const said = handoffSaid(list);
  let project = handoffsBy.get(projectId);
  if (project?.get(agentId)?.said === said) return;
  if (project === undefined) {
    project = new Map();
    handoffsBy.set(projectId, project);
  }
  project.set(agentId, { said, list });
  handoffsMoved();
}

/** Take one agent's handoffs back (its chip went). */
export function withdrawHandoffs(projectId: string, agentId: string): void {
  if (handoffsBy.get(projectId)?.delete(agentId) === true) handoffsMoved();
}

/** Every handoff of the project, oldest first; the same list while nothing moved. */
export function projectHandoffs(projectId: string): readonly Handoff[] {
  const seen = handoffsSeen.get(projectId);
  if (seen !== undefined && seen.stamp === handoffsStamp) return seen.list;
  const list = [...(handoffsBy.get(projectId)?.values() ?? [])].flatMap((x) => x.list)
    .sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
  const same = seen !== undefined && handoffSaid(seen.list) === handoffSaid(list) ? seen.list : list;
  handoffsSeen.set(projectId, { stamp: handoffsStamp, list: same });
  return same;
}

const NO_HANDOFFS: readonly Handoff[] = Object.freeze([]);

export function useProjectHandoffs(projectId: string | null): readonly Handoff[] {
  const read = (): readonly Handoff[] => (projectId === null ? NO_HANDOFFS : projectHandoffs(projectId));
  return useSyncExternalStore(subscribeHandoffs, read, read);
}

/** The newest handoff of each agent, by agent id: the one its live state belongs to. */
export function newestHandoffs(list: readonly Handoff[]): ReadonlyMap<string, string> {
  const newest = new Map<string, Handoff>();
  for (const h of list) {
    const was = newest.get(h.agentId);
    if (was === undefined || h.at >= was.at) newest.set(h.agentId, h);
  }
  return new Map([...newest].map(([agent, h]) => [agent, h.key]));
}

/* ---- THE WORDS ----------------------------------------------------------------------------------------------------- */

/**
 * A PROJECT'S NAME AS IT READS AFTER AN ARTICLE IS WANTED, pure. A name that already starts with the word "the" and a
 * space (any case) gets no second article: mid sentence it is kept exactly as the project wrote it; at the start of a
 * sentence its first letter is made a capital and nothing else changes. Any other name, "Theatre Co" included, gets the
 * article ("the" mid sentence, "The" at the start). Leading and trailing spaces are trimmed. An empty name gives the bare
 * article ("the" or "The").
 */
export function withArticle(name: string, atStart: boolean): string {
  const said = withThe(name);
  return atStart ? said.charAt(0).toUpperCase() + said.slice(1) : said;
}

/** Every word the project chat draws or speaks, in plain words, written once. */
export const PROJECT_CHAT_WORDS = {
  /** A folded head's name, its chat's key: what one press does, said and shown on its tip. */
  key: (project: string): string => `Open ${withArticle(project, false)} chat`,
  /** The same name while that chat is on screen. */
  keyOpen: (project: string): string => `${withArticle(project, true)} chat is open`,
  /** The gold dot after a folded head's name while its chat has something new he has not seen (lib/projectChatNew). */
  chatNew: (project: string): string => `Something new in ${withArticle(project, false)} chat`,
  /** The live row's name for a screen reader. */
  row: (project: string): string => `Who is working on what in ${project}`,
  /** A chip's tip and spoken act. */
  show: (name: string): string => `Show ${name}'s chat beside this one`,
  fold: (name: string): string => `Fold ${name}'s chat away`,
  /** A handoff that has not started yet. */
  handed: 'Not started yet',
  /** The done line's lead word. */
  done: 'Done',
  /** The side chat's message box: its words and its Send key. */
  box: (name: string): string => `Message ${name}`,
  send: 'Send',
  /** A card's spoken name. */
  card: (name: string, title: string): string => `${name}: ${title}`,
} as const;

/** Clear everything, for a test. */
export function resetProjectChatForTest(): void {
  resetProjectChatPlaceForTest();
  handoffsBy.clear();
  handoffsSeen.clear();
  handoffsMoved();
}
