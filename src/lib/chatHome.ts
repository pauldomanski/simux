

import { paneKind, type Pane } from '../types/estate';
import { backToLane, laneTabOf, tabHoldsLane, terminalShown } from './chatView';
import { focusComposer } from './composer';
import { restoreExpandedPages } from './htmlPage';
import { stageBlank, stagePiece } from './laneStage';
import { stageNoteOf, takeNoteOffStage } from './stageNote';
import { chatNoteOf, takeNoteOutOfChat } from './chatNote';
import { runtimeHasChat } from './chatRuntime';
import { plainEscape as tablePlainEscape } from './keyMap';
import { crewPressed, foldCrewSide, projectChatStanding } from './projectChatPlace';
import { hqLevel, hqUpNow, stepHqBack } from './hqTrail';

/** One thing that stands over or beside a lane's chat. */
export type OverChat = 'terminal' | 'piece' | 'tab' | 'inbox' | 'note' | 'beside' | 'level';

/** What the way back reads of the store, and the two acts it runs. The store's own state satisfies it. */
export interface ChatHomeTarget {
  /** Chat view on. Absent reads as off. */
  simpleMode?: boolean;
  /** The seat in front. */
  agent: string;
  projects: readonly { agents: readonly { id: string; runtime?: string }[] }[];
  sessions: Record<string, { active: number; tabs: readonly { label: string; panes: readonly Pane[] }[] } | undefined>;
  selectTab: (index: number) => void;
  /** Closes one pane of the tab in front, by its index. */
  closePane: (index: number) => void;
  /** Each project's fold on the left side, by project id (the store's own). Absent reads as none folded: no project chat
   *  stands, so no chat stands beside one. */
  collapsed?: Readonly<Record<string, boolean>>;
}

/** The project whose project chat stands in front with another agent's chat beside it, or null (lib/projectChatPlace). */
function besideOf(s: ChatHomeTarget): string | null {
  const chat = projectChatStanding(s.agent, s.collapsed ?? {});
  return chat !== null && crewPressed(chat.projectId) !== null ? chat.projectId : null;
}

/** The parts of a key press the rule reads. A real KeyboardEvent satisfies it. */
export interface EscapePress {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  /** The legacy key code: 229 is a press the input method is handling. */
  keyCode?: number;
}

/** A plain press of Escape: no chord, not a held key, not a press the input method is composing with. THE KEY TABLE'S
 *  OWN READING (lib/keyMap, silk build S11), so the way back, the message box and every layer read one predicate, both
 *  shapes of an input method's press included. */
export function plainEscape(e: EscapePress): boolean {
  return tablePlainEscape(e);
}

/** The tab the chat of the seat in front lives in, or -1 when that seat has no chat to go back to. */
function chatTab(s: ChatHomeTarget): number {
  if (s.simpleMode !== true) return -1;
  const runtime = s.projects.flatMap((p) => p.agents).find((a) => a.id === s.agent)?.runtime;
  if (!runtimeHasChat(runtime)) return -1;
  const session = s.sessions[s.agent];
  return session === undefined ? -1 : laneTabOf(session.tabs);
}

/** Does the seat in front have a chat to go back to (Chat view on, a lane with a chat, its tab held)? */
export function laneHasChat(s: ChatHomeTarget): boolean {
  return chatTab(s) !== -1;
}

/** The inbox panes beside the chat, as their indexes in the chat's own tab. */
function inboxBeside(s: ChatHomeTarget, lane: number): number[] {
  const panes = s.sessions[s.agent]?.tabs[lane]?.panes ?? [];
  return panes.flatMap((pane, index) => (paneKind(pane) === 'answers' ? [index] : []));
}

/** EVERYTHING THAT STANDS OVER OR BESIDE THE CHAT OF THE SEAT IN FRONT, or nothing: the neutral view, or a seat with no
 *  chat (the note above). */
export function overChat(s: ChatHomeTarget): OverChat[] {
  const lane = chatTab(s);
  if (lane === -1) return [];
  const out: OverChat[] = [];
  if (terminalShown(s.agent)) out.push('terminal');
  /* A note on the stage (the stage prototype, change e, lib/stageNote) stands over the chat as a page does. */
  if (stagePiece(s.agent) !== null || stageBlank(s.agent) || stageNoteOf(s.agent) !== null) out.push('piece');
  /* A TAB IN FRONT THAT HOLDS THE LANE'S OWN TERMINAL IS NOT OVER THE CHAT (14 Oct 2026, the follow up to ship BI's hub
   * check t0c96f17): a session saved before 13 Oct can hold its old inbox tab as one bare pane, which the reader restores
   * as the lane's terminal, and the stage draws the chat in it. With that tab in front the chat is what he sees, so his
   * first Escape is the lane's interrupt, not a move from chat to chat. The same reading as lib/chatView `chatInFront`. */
  const session = s.sessions[s.agent];
  const front = session === undefined ? undefined : session.tabs[session.active];
  if (session?.active !== lane && !tabHoldsLane(front)) out.push('tab');
  if (inboxBeside(s, lane).length > 0) out.push('inbox');
  /* Another agent's chat beside the project chat (the list above). */
  if (besideOf(s) !== null) out.push('beside');
  /* A note open in the chat, named only when nothing stands over the chat (the note above). */
  if (out.length === 0 && chatNoteOf(s.agent) !== null) out.push('note');
  /* One step up the path from HQ, named only when nothing at all stands over or in the chat (the level above). */
  if (out.length === 0 && hqLevel(s) !== null) out.push('level');
  return out;
}

/**
 * BACK TO THE NEUTRAL VIEW, IN ONE ACT. False, and nothing done, when nothing stood over the chat: the press is then
 * the lane's. Otherwise every page that fills the window goes back in its pane, the terminal is covered, the piece on
 * the stage folds and the lane's own tab comes to the front (lib/chatView `backToLane`, the act the header's key and
 * View, Back to chat run), the inbox beside the chat closes, another agent's chat beside a project chat folds away,
 * and the keyboard is in the message box.
 */
export function returnToChat(s: ChatHomeTarget): boolean {
  

  if (hqUpNow()) return true;
  const lane = chatTab(s);
  const over = lane === -1 ? [] : overChat(s);
  if (over.length === 0) return false;
  /* THE CHAT ALONE, ON THE PATH FROM HQ: the press is one step back up it, spent, and the lane is sent nothing. */
  if (over.length === 1 && over[0] === 'level') return stepHqBack(s);
  const inboxes = inboxBeside(s, lane);
  const beside = besideOf(s);
  

  const noteOnPath = stageNoteOf(s.agent) !== null && hqLevel(s) !== null;
  if (beside !== null && !noteOnPath) foldCrewSide(beside);
  if (overChat(s).includes('note')) takeNoteOutOfChat(s.agent);
  takeNoteOffStage(s.agent);
  restoreExpandedPages();
  backToLane(s.agent, s);
  /* The lane's tab is in front now, so the store's own close acts on it. From the last pane back, so no index moves
   * under a close that has not run yet. */
  for (let i = inboxes.length - 1; i >= 0; i -= 1) s.closePane(inboxes[i]!);
  focusComposer();
  return true;
}
