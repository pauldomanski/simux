/* Which terminal the operator is actually looking at.
 *
 * One question, asked by three surfaces — the native menu's escape hatch, the
 * ⌘C clipboard layer, and anything that comes after — so it lives in a module
 * of its own rather than in whichever of them happened to need it first. It
 * answers from the store's own focus and never guesses: a pane's PTY, or ''.
 */

import type { State } from '../store/useStore';

/** The PTY behind the focused pane of the active tab, '' when there is none.
 *  Pure so a test can ask it about a store shape without a live window. */
export function focusedPtyId(s: Pick<State, 'sessions' | 'agent'>): string {
  const session = s.sessions[s.agent];
  const tab = session?.tabs[session.active];
  if (!tab) return '';
  return tab.panes[tab.focus]?.ptyId ?? '';
}
