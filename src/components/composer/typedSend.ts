


import { useStore } from '../../store/useStore';
import { writePty } from '../../lib/pty';
import { linkDead, linkReconnecting } from '../../lib/linkHealth';
import { sendThroughOutbox, type OutboxSend, type TerminalLink } from '../../lib/composerOutbox';
import type { QueuedPicture } from '../../lib/queuedMessages';
import { paneReclaim } from '../../lib/laneGeometry';
import { paneScan } from '../../lib/veil';
import { paneTerminalTarget, type Pane } from '../../types/estate';
import { ptyReleased, terminalExit } from '../terminal/TerminalPane';

/** THE PTY A PANE'S ATTACH STANDS ON NOW, read from the store at the moment it is asked: a re-attach gives the pane a
 *  new pty and keeps its id (box send vanish, 9 Oct 2026). Null while it has none. */
export function panePtyNow(paneId: string): string | null {
  for (const session of Object.values(useStore.getState().sessions)) {
    for (const tab of session.tabs) {
      const pane = tab.panes.find((p) => p.id === paneId);
      if (pane) return pane.ptyId || null;
    }
  }
  return null;
}

/** The pane whose attach stands on this pty now, or null: the pane a send again goes through (components/simple/LaneChat). */
export function paneOfPty(ptyId: string): Pane | null {
  for (const session of Object.values(useStore.getState().sessions)) {
    for (const tab of session.tabs) {
      const pane = tab.panes.find((p) => p.ptyId === ptyId);
      if (pane) return pane;
    }
  }
  return null;
}

/** A send's road into its pane's live terminal connection (lib/composerOutbox `TerminalLink`): the pty the pane
 *  stands on at each write, whether a pty's attach has ended, and when its latest reclaim found no client of it on the
 *  lane host (lib/laneGeometry). */
export function paneTerminalLink(paneId: string): TerminalLink {
  /* A suite that mocks the terminal module without this reader reads it as not released, as it always behaved. */
  const released = (pty: string): boolean => {
    try { return ptyReleased(pty); } catch { return false; }
  };
  return {
    current: () => panePtyNow(paneId),
    /* Ended: its child exited, this app let it go (a re-attach disposes it before the store names the new pty), the
     * pane stands on another pty now, or the link is proved dead with no exit (lib/linkHealth, 14 Oct 2026). */
    ended: (pty) => terminalExit(pty) !== null || released(pty) || panePtyNow(paneId) !== pty || linkDead(pty),
    /* The pane's link died and the fresh attach has not answered yet: a send waits for it, then goes once. */
    reconnecting: () => linkReconnecting(paneId, panePtyNow(paneId)),
    noClientAt: (pty) => {
      const reclaim = paneReclaim(pty);
      return reclaim?.outcome.kind === 'noClient' ? reclaim.at : null;
    },
    write: (pty, data) => writePty(pty, data),
  };
}

/** What one typed message is: where it goes and what it carries. */
export interface TypedMessage {
  /** The pty the message is typed into, the pane's attach at the press. */
  ptyId: string;
  /** The pane that pty belongs to, followed across a re-attach; null when the caller has none. */
  pane: (Pick<Pane, 'id' | 'kind' | 'terminalTarget'>) | null;
  /** The lane's name and host. */
  lane: string;
  host: string;
  /** The lane runs Claude Code, whose screen says when it holds a queue. */
  claudeLane: boolean;
  /** The payload the lane receives, with any file and picture paths already in it. */
  message: string;
   
  words: string;
  images?: readonly QueuedPicture[];
  files?: number;
  release?: () => void;
  /** The lane's box read empty just before this send. */
  boxWasEmpty: boolean;
   
  restore: (words: string) => void;
  /** Take a copy `restore` gave back out of his box again, where it still reads as he left it. */
  unrestore?: (words: string) => void;
  

  machineLine?: boolean;
}

/** The outbox send a typed message is: the one object the single send hands the outbox, built from the lane's own
 *  pane. One message to many lanes (lib/manyLanes) builds each lane's send here, so no lane takes a second road. */
export function typedOutbox(m: TypedMessage): OutboxSend {
  /* THE SEND FOLLOWS THE PANE, NEVER THE PTY IT WAS SENT ON (box send vanish, 9 Oct 2026): a re-attach after a
   * dropped connection puts the pane on a new pty, and every write of this send (its paste, its one Enter, his
   * Send again) goes to the pty the pane stands on at that moment. */
  const link = m.pane?.id ? paneTerminalLink(m.pane.id) : undefined;
  const ptyNow = () => link?.current() ?? m.ptyId;
  const pasteRemote = !!m.pane && paneTerminalTarget(m.pane) !== 'mac';
  const toLane = !!m.pane && paneTerminalTarget(m.pane) === 'lane';
  return {
    pty: m.ptyId,
    lane: m.lane || m.ptyId,
    host: m.host,
    onMac: !pasteRemote,
    message: m.message,
    words: m.words,
    images: m.images ?? [],
    files: m.files ?? 0,
    ...(m.release ? { release: m.release } : {}),
    claudeLane: m.claudeLane,
    confirm: m.claudeLane && m.host && m.lane && toLane ? { host: m.host, lane: m.lane } : null,
    recheck: m.claudeLane && !m.host && m.lane && toLane ? { host: m.host, lane: m.lane } : null,
    boxWasEmpty: m.boxWasEmpty,
    write: (data) => writePty(m.ptyId, data),
    ...(link ? { link } : {}),
    options: m.claudeLane ? { claudeQueueScan: () => paneScan(ptyNow()) } : {},
    restore: m.restore,
    ...(m.machineLine === true ? { machineLine: true } : {}),
  };
}

/** Hand his typed message to the outbox. Returns its queued id. */
export function sendTyped(m: TypedMessage): string {
  return sendThroughOutbox(typedOutbox(m));
}
