/* THE ACCOUNT TROUBLE SET, MAIN WINDOW TO DETACHED CHAT WINDOWS (asks 7e7c2e and 559c3b, 24 Oct 2026).
 *
 * The main window reads which lanes have account trouble from its panes (lib/attentionSnapshot). A detached chat window
 * has no panes, so the main window sends that set over DetachedChatProtocol whenever it changes, and answers a detached
 * window's `accounts-ask` with the current set; the detached window keeps it in lib/accountShared, which `agentAccount`
 * and `accountsOutOfUsage` fall back to. Then its lane reads red and the one slim line shows, as in the main window.
 *
 * ALL MACS: plain React and the app's own event channel; nothing reads a machine, zone or path.
 */

import { useEffect } from 'react';
import { useStore } from '../../store/useStore';
import { accountSeats } from '../../lib/attention';
import { onSharedAccountsChange, type SharedAccountSeat } from '../../lib/accountShared';
import {
  onDetachedChatCommand, publishDetachedChatCommand, publishDetachedChatViewFact,
} from './DetachedChatProtocol';

/** The main window's set, as the fact carries it. */
export function accountsFact(): { kind: 'accounts'; seats: SharedAccountSeat[] } {
  return {
    kind: 'accounts',
    seats: accountSeats().map((seat) => ({
      agentId: seat.agentId, account: seat.account, archived: seat.archived,
    })),
  };
}

function send(): void {
  void publishDetachedChatViewFact(accountsFact()).catch(() => undefined);
}

/** Main window: send the set on every change, and again when a detached window asks. */
export function useAccountsToDetached(): void {
  const version = useStore((s) => s.attentionVersion);
  useEffect(() => { send(); }, [version]);
  useEffect(() => onDetachedChatCommand((event) => {
    if (event.kind === 'accounts-ask') send();
  }), []);
}

/** Detached window: ask once for the current set, and redraw the attention readers when it moves. */
export function useAccountsFromMain(): void {
  useEffect(() => {
    void publishDetachedChatCommand({ kind: 'accounts-ask' }).catch(() => undefined);
    return onSharedAccountsChange(() => {
      useStore.setState({ attentionVersion: useStore.getState().attentionVersion + 1 });
    });
  }, []);
}
