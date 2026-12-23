/* THE PAGE A MESSAGE IS ABOUT, WHILE A WEB PIECE IS UP ON THE LANE'S STAGE.
 *
 * Pure: reads the stage's piece and the browser record's current address from
 * the state it is handed (browser build 1, step A2: the piece names the
 * project's browser, and its record follows the page as it moves). The
 * composer prefixes its send with `About <link>:`.
 */

import type { State } from '../store/useStore';
import { stagePiece } from './laneStage';

/** The CURRENT address of the browser this seat's web piece names, or null. */
export function stageAboutLink(state: Pick<State, 'browserPages'>, agentId: string): string | null {
  const piece = stagePiece(agentId);
  if (piece === null || piece.kind !== 'web') return null;
  const address = state.browserPages[piece.paneId]?.address ?? '';
  return address === '' ? null : address;
}
