

import { useSyncExternalStore } from 'react';
import { paneKind, paneTerminalTarget, type Pane } from '../types/estate';
import { stageBlank, stageFold, stagePiece } from './laneStage';
import { noteBackToChat } from './interactionMeter';

let shown: ReadonlySet<string> = new Set();
let version = 0;
const subs = new Set<() => void>();

function wake(): void {
  version += 1;
  subs.forEach((cb) => cb());
}

/** Is this seat's MAIN pane showing its raw terminal in Chat? */
export function terminalShown(agentId: string): boolean {
  return shown.has(agentId);
}



export const TERMINAL_KEY_WORDS = {
  name: 'Terminal',
  show: 'Show the terminal',
  back: 'Back to the chat',
  on: 'Show the chat',
} as const;

/** The words of the header's browser key (browser build 1, 14 Oct 2026), the terminal key's three states in the same
 *  order: open the lane's project's browser on the stage, go back to the chat from it, and, with Chat view off, show the
 *  chat and open the browser. Name, aria-label and tooltip each say what one press will do. */
export const BROWSER_KEY_WORDS = {
  name: 'Browser',
  show: 'Open the browser',
  

  held: 'Open the page waiting in the browser',
  back: 'Back to the chat',
  on: 'Show the chat and open the browser',
} as const;



export function laneTabOf(tabs: readonly { panes: readonly Pane[] }[]): number {
  return tabs.findIndex((tab) => Array.isArray(tab?.panes)
    && tab.panes.some((pane) => paneKind(pane) === 'terminal' && paneTerminalTarget(pane) === 'lane'));
}

/** What a tab that holds no shell shows, as the command palette names it. */
export type HeldKind = 'document' | 'picture' | 'page' | 'review';

/** The word for each kind, beside the held thing's name in the command palette (the Files key's own words until the
 *  key left the lane header on 12 Oct 2026). */
export const HELD_KIND_WORDS: Record<HeldKind, string> = {
  document: 'Document', picture: 'Picture', page: 'Web page', review: 'Review',
};

/** One thing a seat's session holds in a tab of its own: a document, a picture, a web page or a review. */
export interface HeldTab {
  index: number;
  label: string;
  kind: HeldKind;
}

const PICTURE = /\.(png|jpe?g|gif|webp|svg|heic)$/i;



export function heldTabs(tabs: readonly { label: string; panes: readonly Pane[] }[]): HeldTab[] {
  const out: HeldTab[] = [];
  tabs.forEach((tab, index) => {
    if (tab.panes.length === 0) return;
    const kinds = tab.panes.map((pane) => paneKind(pane));
    if (!kinds.every((k) => k === 'doc' || k === 'web' || k === 'eval')) return;
    const first = tab.panes[0]!;
    const kind: HeldKind = kinds[0] === 'web' ? 'page' : kinds[0] === 'eval' ? 'review'
      : first.location !== undefined && PICTURE.test(first.location.path) ? 'picture' : 'document';
    out.push({ index, label: tab.label, kind });
  });
  return out;
}

/** A seat's held tabs as one string, so a store selector over it changes only when they do (a pane focus or a split
 *  never repaints its reader). `heldTabsOfKey` reads it back. */
export function heldTabsKey(session: { tabs: readonly { label: string; panes: readonly Pane[] }[] } | undefined): string {
  return session === undefined ? '' : heldTabs(session.tabs).map((h) => `${h.index}\u0001${h.kind}\u0001${h.label}`).join('\u0002');
}

/** The held tabs a `heldTabsKey` string names. */
export function heldTabsOfKey(key: string): HeldTab[] {
  if (key === '') return [];
  return key.split('\u0002').map((row) => {
    const [index, kind, label] = row.split('\u0001');
    return { index: Number(index), kind: kind as HeldKind, label: label ?? '' };
  });
}

/** Does this tab hold the lane's own terminal? Every such pane draws the chat with Chat view on
 *  (components/terminal/TerminalPane), whichever tab it stands in. */
export function tabHoldsLane(tab: { panes: readonly Pane[] } | undefined): boolean {
  return tab !== undefined && laneTabOf([tab]) === 0;
}

/** Is the seat's chat in front: its terminal not shown, and the tab in front one that draws the chat (a seat with no
 *  lane tab counts as on it, so a key never reads wrong for a session it cannot place).
 *
 *  WHAT THE STAGE DRAWS, NOT WHICH TAB COMES FIRST (ship BI's hub check t0c96f17, 14 Oct 2026: Lead's chat covered the
 *  lane while the header's key read "Back to the chat", and his first press changed nothing on screen). The stage draws
 *  the tab in front, and a session saved before 13 Oct can hold a second tab on the lane's terminal: its inbox tab was
 *  written as one bare pane, and a tab's first pane is always restored, as the lane's terminal (lib/persist
 *  readSession). With that tab in front the chat is what he sees, so the chat is in front. */
export function chatInFront(agentId: string, session: { active: number; tabs: readonly { panes: readonly Pane[] }[] } | undefined): boolean {
  if (shown.has(agentId)) return false;
  if (session === undefined) return true;
  if (tabHoldsLane(session.tabs[session.active])) return true;
  const lane = laneTabOf(session.tabs);
  return lane === -1 || lane === session.active;
}



export function sessionsOnChat<S extends { active: number; tabs: readonly { panes: readonly Pane[] }[] }>(
  sessions: Record<string, S>,
): Record<string, S> {
  let out: Record<string, S> | null = null;
  for (const [id, session] of Object.entries(sessions)) {
    if (tabHoldsLane(session.tabs[session.active])) continue;
    const lane = laneTabOf(session.tabs);
    if (lane === -1 || lane === session.active) continue;
    out ??= { ...sessions };
    out[id] = { ...session, active: lane };
  }
  return out ?? sessions;
}

/** Show the terminal: this seat's MAIN pane shows its raw terminal until it goes back to the chat. ONE THING AT A TIME
 *  (the one sheet, 14 Oct 2026): a page, a file or the blank sheet that stood over the chat folds first, and stays
 *  held. */
export function showTerminal(agentId: string): void {
  if (shown.has(agentId)) return;
  if (stagePiece(agentId) !== null || stageBlank(agentId)) stageFold(agentId);
  shown = new Set([...shown, agentId]);
  wake();
}

/** Back to the chat. */
export function backToChat(agentId: string): void {
  if (!shown.has(agentId)) return;
  const next = new Set(shown);
  next.delete(agentId);
  shown = next;
  wake();
}

/** What going back to the lane needs of the store: the seat in front, its sessions, and the act that picks a tab. */
export interface LaneReturnTarget {
  agent: string;
  sessions: Record<string, { active: number; tabs: readonly { label: string; panes: readonly Pane[] }[] } | undefined>;
  selectTab: (index: number) => void;
}



export function backToLane(agentId: string, target: LaneReturnTarget): void {
  /* The interaction meter times every way back from here (lib/interactionMeter); it reads the page, changes nothing. */
  noteBackToChat();
  backToChat(agentId);
  stageFold(agentId);
  const session = target.sessions[agentId];
  if (session === undefined || target.agent !== agentId) return;
  const lane = laneTabOf(session.tabs);
  const held = new Set(heldTabs(session.tabs).map((h) => h.index));
  const home = lane !== -1 ? lane : session.tabs.findIndex((_tab, index) => !held.has(index));
  if (home !== -1 && home !== session.active) target.selectTab(home);
}

/** The header's terminal key: one press shows the terminal, the next goes back to the chat. */
export function toggleTerminal(agentId: string): void {
  if (shown.has(agentId)) backToChat(agentId);
  else showTerminal(agentId);
}

function subscribe(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

function readVersion(): number {
  return version;
}

/** React reader for one seat. */
export function useTerminalShown(agentId: string): boolean {
  useSyncExternalStore(subscribe, readVersion, readVersion);
  return shown.has(agentId);
}

/* NO HELD DOT ON THE TERMINAL KEY (the SIMUX lead, 16 Nov 2026, 18:39Z, on the browser audit's R5): the terminal key
 * wore a grey Dot from the first time he opened the lane's terminal, and nothing ever closes a lane's terminal, so the Dot
 * never went off: state he could not read. The set behind it and its readers are gone; a real close for a lane's
 * terminal, and a yellow dot while it is held, is a later design call of the lead's. */

export function resetChatViewForTest(): void {
  shown = new Set();
  wake();
}
