/* THE ACCOUNT TROUBLE A DETACHED CHAT WINDOW HEARS FROM THE MAIN WINDOW (asks 7e7c2e and 559c3b, 24 Oct 2026).
 *
 * A detached chat window has no pane and no PTY sessions, so its own attention snapshot can never prove that a lane's
 * seat is spent at its prompt. The main window can, and sends one fact over DetachedChatProtocol whenever its set of
 * lanes with account trouble changes. This small register keeps the last such set in the detached window; `agentAccount`
 * and `accountsOutOfUsage` (lib/attention) fall back to it when the snapshot holds nothing. The main window never fills
 * it, so it reads the snapshot alone.
 *
 * ALL MACS: plain data and listeners; nothing reads a machine, zone or path.
 */

import type { AccountTrouble } from './accountTrouble';

/** One lane with account trouble, as the main window read it. */
export interface SharedAccountSeat {
  agentId: string;
  account: AccountTrouble;
  /** The seat or its project is archived: still red on its row, never counted for the stage's line. */
  archived: boolean;
}

let shared: readonly SharedAccountSeat[] = [];
const listeners = new Set<() => void>();

function sameSet(a: readonly SharedAccountSeat[], b: readonly SharedAccountSeat[]): boolean {
  return a.length === b.length && a.every((seat, i) => (
    seat.agentId === b[i].agentId && seat.account === b[i].account && seat.archived === b[i].archived
  ));
}

/** Keep the set the main window sent. Repeating the same set moves nothing; an empty set clears. */
export function noteSharedAccounts(seats: readonly SharedAccountSeat[]): void {
  const next = seats.map((seat) => ({ agentId: seat.agentId, account: seat.account, archived: seat.archived === true }));
  if (sameSet(shared, next)) return;
  shared = next;
  listeners.forEach((listener) => listener());
}

/** The set the main window last sent, or empty. */
export function sharedAccounts(): readonly SharedAccountSeat[] {
  return shared;
}

/** Hear the set move. Returns the unsubscribe. */
export function onSharedAccountsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Test only: forget the set. */
export function resetSharedAccountsForTest(): void {
  noteSharedAccounts([]);
}
