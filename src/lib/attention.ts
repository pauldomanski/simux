





import { chromeAsksOperator } from './chrome';
import { paneScan } from './veil';
import type { AttentionMarker } from './laneIntel';
import { attentionSnapshot, type AccountSeat, type AskingSeat } from './attentionSnapshot';
import { laneKey } from './lanes';
import type { AccountTrouble } from './accountTrouble';
import { sharedAccounts } from './accountShared';
import { isAssistantLane } from './assistantLane';

export type { AccountSeat, AskingSeat } from './attentionSnapshot';

/** Whether this pane's screen holds a question a human must answer. The lane's
 *  own exit chooser is not one (lib/chrome `chromeAsksOperator`, 14 Oct 2026). */
export function paneAsking(ptyId: string | null | undefined): boolean {
  if (!ptyId) return false;
  return chromeAsksOperator(paneScan(ptyId));
}

/** Whether any pane of this TAB is asking. The tab flashes on any member,
 *  because the question is under that tab whichever pane holds it. */
export function tabAsking(
  tab: { panes: readonly { ptyId?: string | null }[] },
): boolean {
  return tab.panes.some((p) => paneAsking(p.ptyId));
}

/**
 * THE MARKER READING THIS APP IS WILLING TO STAND ON for a lane, or null.
 *
 * Null is the honest answer for every way of not knowing, and they are all
 * different facts that draw the same nothing: no sweep yet, a sweep that could
 * not reach the host, a reading that has gone stale, a lane with no marker, a
 * marker whose writer pid the lane host proved dead, a lane the estate has
 * PAUSED, and a file this app will not parse. Absence is never a symbol here:
 * no marker means UNKNOWN, never calm, and a seat on a silent host draws no
 * attention mark either way.
 *
 * KEYED BY LANE AND HOST, exactly as the questions chip is keyed in
 * EstateRail, and that comment already rules the consequence correct: two rail
 * seats pointed at ONE lane both flash, because they are two views of one lane
 * and the lane really is asking.
 *
 * Every watched host owns one feed row. A same-named lane on another machine
 * is a different fact and therefore a different key.
 */
export function laneAttention(
  lane: string | null | undefined,
  host: string | null | undefined,
): AttentionMarker | null {
  if (!lane) return null;
  return attentionSnapshot().byLane.get(laneKey(host ?? '', lane)) ?? null;
}



export function laneAsking(
  lane: string | null | undefined,
  host: string | null | undefined,
): boolean {
  const read = laneAttention(lane, host);
  return read !== null && read.asking && read.askKind !== 'idle';
}

/**
 * Whether this LANE says a human is expected at all, IDLE INCLUDED.
 *
 * THE WORD, NOT THE FLASH, and the two are deliberately different readings of
 * one marker. `permission` and `question` are a held-up lane and they shout;
 * `idle` is a lane that finished and is standing there, which is worth the
 * seat's status word and is not worth a yellow rail all night.
 *
 * ITS ONE CALLER IS `lib/status`, which raises the seat with `stronger` and so
 * can only ever lift an `offline`, `idle` or `blocked` seat to `waiting` and
 * never lower a `working` one. Splitting it out rather than widening
 * {@link laneAsking} is what keeps the flash and the word from drifting apart:
 * one function is read by every flashing surface, the other by exactly one word.
 */
export function laneWaiting(
  lane: string | null | undefined,
  host: string | null | undefined,
): boolean {
  const read = laneAttention(lane, host);
  return read !== null && read.asking;
}



export function agentAsking(agentId: string): boolean {
  return attentionSnapshot().bySeat.get(agentId)?.asking ?? false;
}






export function askingSeats(): AskingSeat[] {
  return attentionSnapshot().asking.filter((seat) => isAssistantLane(seat.lane));
}

/* ---------- ACCOUNT TROUBLE (asks 7e7c2e and 559c3b, 23 Oct 2026; lib/accountTrouble) ----------
 *
 * The same indexed reading, its other half: what is wrong with a seat's ACCOUNT. It is never part of `agentAsking`, so
 * the yellow, the stage banner, the request card, the inbox that opens itself and the Dock's badge and bounce never
 * see it. The rail's one dot reads it as red, and the stage's one slim line reads `accountsOutOfUsage`. */

/** What is wrong with this seat's account, or null. */
export function agentAccount(agentId: string): AccountTrouble | null {
  return attentionSnapshot().bySeat.get(agentId)?.account
    ?? sharedAccounts().find((seat) => seat.agentId === agentId)?.account
    ?? null;
}

/** Every seat with account trouble, in rail order. */
export function accountSeats(): AccountSeat[] {
  return [...attentionSnapshot().accounts];
}

/** Whether any live lane (not archived, nor in an archived project) sits at the usage limit chooser or on a spent
 *  account: the stage's one slim red line stands exactly while this is true. A signed out lane is red on its row and
 *  does not raise the line, whose words are about limits. */
export function accountsOutOfUsage(): boolean {
  return attentionSnapshot().accounts.some((seat) => seat.account === 'usage' && !seat.archived)
    || sharedAccounts().some((seat) => seat.account === 'usage' && !seat.archived);
}
