

import { useSyncExternalStore } from 'react';
import { columnOpenNow, inboxFold, settleInboxFold } from './inboxFold';
import { splitDrawn } from './laneStageSplit';

/** A project that has its one chat: the project, and the Lead whose chat it is (its agent id). */
export interface ProjectChat {
  projectId: string;
  lead: string;
  

  solo?: boolean;
}

/* ---- THE REGISTRY ------------------------------------------------------------------------------------------------- */

const chats = new Map<string, ProjectChat>();
const chatListeners = new Set<() => void>();

export function subscribeChats(listen: () => void): () => void {
  chatListeners.add(listen);
  return () => { chatListeners.delete(listen); };
}

function chatsMoved(): void {
  chatListeners.forEach((fn) => fn());
}

/** Name a project's one chat (lib/projectChatLive, and a test). The same project named again is replaced. */
export function registerProjectChat(chat: ProjectChat): void {
  chats.set(chat.projectId, { ...chat });
  chatsMoved();
}

/** Take a project's one chat away (it lost its Lead, or the project or its Lead was archived). Nothing moves when it had none. */
export function unregisterProjectChat(projectId: string): void {
  if (chats.delete(projectId)) chatsMoved();
}

/** The project's one chat, or null for a project that has none. */
export function projectChatOf(projectId: string): ProjectChat | null {
  return chats.get(projectId) ?? null;
}

/** Does this project have its one chat? One yes or no, so a project without one mounts nothing more (tests/perfRenders). */
export function useHasProjectChat(projectId: string): boolean {
  return useSyncExternalStore(subscribeChats, () => chats.has(projectId), () => chats.has(projectId));
}

/** The chat whose Lead is this agent, or null. */
export function chatLedBy(agentId: string): ProjectChat | null {
  for (const chat of chats.values()) if (chat.lead === agentId) return chat;
  return null;
}

/** THE RULE, pure: the chat that stands with this lane in front and these folds, or null. */
export function projectChatStanding(
  agentId: string, collapsed: Readonly<Record<string, boolean>>, chat: ProjectChat | null = chatLedBy(agentId),
): ProjectChat | null {
  return chat !== null && chat.lead === agentId && (chat.solo === true || collapsed[chat.projectId] === true) ? chat : null;
}

/* ---- THE PILL PRESSED: WHICH AGENT'S CHAT STANDS BESIDE ------------------------------------------------------------ */

const pressedBy = new Map<string, string>();
const pressListeners = new Set<() => void>();

function subscribePressed(listen: () => void): () => void {
  pressListeners.add(listen);
  return () => { pressListeners.delete(listen); };
}

function pressMoved(): void {
  pressListeners.forEach((fn) => fn());
}



export function pressCrewChip(projectId: string, agentId: string): void {
  /* A press on the pill of the agent whose chat a page beside the project chat hides brings that chat back rather than
   * folding a chat he cannot see (THE PAGE BESIDE THE PROJECT CHAT, below). */
  if (pressedBy.get(projectId) === agentId && !pageBesideProject(projectId)) pressedBy.delete(projectId);
  else {
    pressedBy.set(projectId, agentId);
    if (agentsNarrow(projectId) && columnOpenNow()) settleInboxFold({ ...inboxFold().state, folded: true, why: 'room' });
    askSideCardQuiet(projectId);
  }
  pressMoved();
}

/** Bring this agent's chat beside the project chat, never fold it (an inbox row that asks for that chat,
 *  components/inbox/ChatAskRow): the pill's press without its second meaning. */
export function showCrewSide(projectId: string, agentId: string): void {
  /* Counted whether or not a page stands beside now: the project chat may be away (another lane in front), and when it
   * comes back with the page beside it, this ask is still the newer press. A count with no page beside changes nothing. */
  if (pressedBy.get(projectId) === agentId) { askSideCardQuiet(projectId); pressMoved(); return; }
  pressCrewChip(projectId, agentId);
}




const sideAskedBy = new Map<string, number>();
let sideAskSeq = 0;

function askSideCardQuiet(projectId: string): void {
  sideAskSeq += 1;
  sideAskedBy.set(projectId, sideAskSeq);
}

/** A press that asks for the project chat's side card (the head's Agents key): counted, so a page beside the project
 *  chat gives the side back. */
export function askSideCard(projectId: string): void {
  askSideCardQuiet(projectId);
  pressMoved();
}

/** The count of the last press that asked for this project's side card, or 0 when none has. Only its growth means anything. */
export function sideAsked(projectId: string): number {
  return sideAskedBy.get(projectId) ?? 0;
}

export function useSideAsked(projectId: string | null): number {
  const read = (): number => (projectId === null ? 0 : sideAsked(projectId));
  return useSyncExternalStore(subscribePressed, read, read);
}

/** Does a web page stand beside this project's chat now (lib/laneStageSplit, told by the chat as it draws)? */
function pageBesideProject(projectId: string): boolean {
  const chat = chats.get(projectId);
  return chat !== undefined && splitDrawn(chat.lead);
}

/** THE RULE, pure: does the pressed agent's chat stand beside the project chat, for the stage's room, the inbox column and
 *  a web page beside the chat.
 *  THE PROJECT CHAT'S FLOOR (components/lanestage `LANE_STAGE_SIDE_MIN`: the chat at 560 points beside a card at 400): on
 *  a stage under it with the inbox column open, the chat beside steps aside for the column, as the Agents panel does, and
 *  is back as it was once the column folds; the sweep of 14 Nov found the project chat squeezed to 230 points at 1280.
 *  CHANGED ON PURPOSE, 1 Dec 2026: while a web page stands beside the project chat it has the side, and the chat beside
 *  steps aside the same way (THE PAGE BESIDE THE PROJECT CHAT, above). */
export function crewSideStands(narrow: boolean, columnOpen: boolean, pageBeside = false): boolean {
  return !pageBeside && (!narrow || !columnOpen);
}

/** Fold the chat beside away (its close mark, Escape on it, and Escape's way home, lib/chatHome). */
export function foldCrewSide(projectId: string): void {
  if (!pressedBy.has(projectId)) return;
  pressedBy.delete(projectId);
  pressMoved();
}

/** The agent whose chat stands beside this project's chat, or null. */
export function crewPressed(projectId: string): string | null {
  return pressedBy.get(projectId) ?? null;
}

export function useCrewPressed(projectId: string | null): string | null {
  const read = (): string | null => (projectId === null ? null : crewPressed(projectId));
  return useSyncExternalStore(subscribePressed, read, read);
}




/** His last press on a project's Agents panel: folded away, or brought back. */
export type AgentsPanelHand = 'folded' | 'open';



const AGENTS_HAND_KEY = 'simux.agentsPanelHand.v2';
function readStoredHand(): AgentsPanelHand | null {
  try {
    const v = typeof localStorage === 'undefined' ? null : localStorage.getItem(AGENTS_HAND_KEY);
    return v === 'folded' || v === 'open' ? v : null;
  } catch { return null; }
}
let agentsHandAll: AgentsPanelHand | null = readStoredHand();
const agentsShown = new Map<string, boolean>();
const agentsListeners = new Set<() => void>();
let agentsStamp = 0;

function subscribeAgents(listen: () => void): () => void {
  agentsListeners.add(listen);
  return () => { agentsListeners.delete(listen); };
}

function agentsMoved(): void {
  agentsStamp += 1;
  agentsListeners.forEach((fn) => fn());
}

/** Fold a project's Agents panel away (its fold key), or bring it back (the head's Agents key). */
export function setAgentsPanel(_projectId: string, hand: AgentsPanelHand): void {
  if (agentsHandAll === hand) return;
  agentsHandAll = hand;
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(AGENTS_HAND_KEY, hand); } catch { /* starts folded next run */ }
  agentsMoved();
}

/** His last press on this project's Agents panel, or null when he has not pressed it this run. */
export function agentsPanelHand(_projectId: string): AgentsPanelHand | null {
  return agentsHandAll;
}

/** THE RULE, pure: does the Agents panel stand, for his last press, the stage's room, the inbox column beside it and a web
 *  page beside the chat (CHANGED ON PURPOSE, 1 Dec 2026: the page beside the project chat has the side while it stands
 *  there, THE PAGE BESIDE THE PROJECT CHAT above, and the panel is back as he left it once the page goes). */
export function agentsPanelStands(hand: AgentsPanelHand | null, narrow: boolean, columnOpen = false, pageBeside = false): boolean {
  if (pageBeside) return false;
  

  if (hand !== 'open') return false;
  return !narrow || !columnOpen;
}

const agentsNarrowBy = new Map<string, boolean>();

/** The Agents panel says whether it stands and whether its stage is narrow (components/projectChat/AgentsPanel, as it
 *  draws), for the head's key. */
export function noteAgentsShown(projectId: string, shown: boolean, narrow = false): void {
  agentsNarrowBy.set(projectId, narrow);
  if (agentsShown.get(projectId) === shown) return;
  agentsShown.set(projectId, shown);
  agentsMoved();
}

/** The project chat says whether its stage is too narrow for the chat and a card side by side (components/simple/LaneChat,
 *  as it draws), so a press beside it knows whether the inbox column must give it the room. */
export function noteChatNarrow(projectId: string, narrow: boolean): void {
  if (agentsNarrowBy.get(projectId) === narrow) return;
  agentsNarrowBy.set(projectId, narrow);
  /* The head's Agents key reads it (terminal/AgentHeader), so a stage that turns narrow or wide is heard there at once. */
  agentsMoved();
}

/** Was the project chat's stage too narrow for the chat and the panel side by side, when it last drew? */
export function agentsNarrow(projectId: string): boolean {
  return agentsNarrowBy.get(projectId) === true;
}

/** His last press on a project's Agents panel, kept current. */
export function useAgentsPanelHand(projectId: string | null): AgentsPanelHand | null {
  const read = (): AgentsPanelHand | null => (projectId === null ? null : agentsPanelHand(projectId));
  return useSyncExternalStore(subscribeAgents, read, read);
}

/** Does this project's Agents panel stand now (or the chat of an agent beside it in its place)? Kept current. */
export function useAgentsShown(projectId: string | null): boolean {
  const read = (): boolean => (projectId === null ? false : agentsShown.get(projectId) === true);
  useSyncExternalStore(subscribeAgents, () => agentsStamp, () => agentsStamp);
  return read();
}

/** Clear the registry and the pills, for a test. */
export function resetProjectChatPlaceForTest(): void {
  chats.clear();
  pressedBy.clear();
  sideAskedBy.clear();
  agentsHandAll = null;
  try { if (typeof localStorage !== 'undefined') localStorage.removeItem(AGENTS_HAND_KEY); } catch { /* test store */ }
  agentsShown.clear();
  agentsNarrowBy.clear();
  chatsMoved();
  pressMoved();
  agentsMoved();
}
