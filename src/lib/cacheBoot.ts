/* THE FOUR FILE BACKED CACHES, READ BEFORE THE FIRST PAINT (lib/cacheFiles, 31 Oct 2026).
 *
 * In the app each cache's text sits in a file, read asynchronously, while the readers (the store's last good inbox
 * listing and seen keys, the lane names, the lane effort record) took their first read synchronously at module load.
 * This waits for the four files (at most CAP_MS, so a slow disk never holds the window shut), then hands every reader
 * what its file held, adding to what the session already has rather than replacing it. A file that arrives after the
 * cap hydrates its reader the moment it lands. In a browser every promise is already resolved and nothing changes. */
import { useStore } from '../store/useStore';
import { hydrateLastGoodAnswers } from '../store/useStore';
import { lastGoodReady } from './answersLastGood';
import { inboxSeenReady, loadInboxSeen, seeKeys } from './inboxSeen';
import { laneNamesReady, reloadLaneNamesFromStore } from './laneNames';
import { laneEffortReady, reloadLaneEffortFromStore } from './laneEffort';

const CAP_MS = 1_500;

function mergeInboxSeen(): void {
  const stored = loadInboxSeen();
  const now = useStore.getState().inboxSeen;
  const merged = seeKeys(stored, Object.keys(now));
  if (Object.keys(merged).length !== Object.keys(now).length) useStore.setState({ inboxSeen: merged });
}

function guard(hydrate: () => void): void {
  try { hydrate(); } catch { /* a reader that cannot take its cache starts as it always did without one */ }
}

export function loadCacheFiles(): Promise<void> {
  const all = Promise.all([
    lastGoodReady().then(() => guard(hydrateLastGoodAnswers)),
    inboxSeenReady().then(() => guard(mergeInboxSeen)),
    laneNamesReady().then(() => guard(reloadLaneNamesFromStore)),
    laneEffortReady().then(() => guard(reloadLaneEffortFromStore)),
  ]).then(() => undefined, () => undefined);
  return Promise.race([all, new Promise<void>((resolve) => { setTimeout(resolve, CAP_MS); })]);
}
