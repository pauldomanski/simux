import { useStore } from '../store/useStore';
import { feedRows, rowHost } from './answers';
import { searchHosts } from './answersSearch';
import { refreshSearchIndex } from './searchIndex';

/* THE SEARCH INDEX IS KEPT FRESH OFF THE INBOX'S OWN READING (ask e0f8c8).
 *
 * The inbox already reads every machine's newest notes on its own clock. When
 * what it read changes (a note arrived, a reply was filed, a machine joined),
 * the index reads that machine's changes since its last reading: one small
 * read, never the archive again. The first reading of the whole archive starts
 * a few seconds after launch, behind the first paint, so Search is ready
 * before he opens it. */

/** Waits after launch before the first whole reading. */
export const SEARCH_INDEX_FIRST_MS = 4000;
/** Gathers a burst of inbox changes into one reading. */
export const SEARCH_INDEX_SETTLE_MS = 1500;

/** What the inbox read, as a value: the machines, how many notes, and the
 *  newest few by machine, lane and file, so a new note changes it. Search
 *  also reads the changes each time it opens, which catches a new reply. */
export function inboxSignature(state: Pick<ReturnType<typeof useStore.getState>, 'answers' | 'projects'>): string {
  const rows = feedRows(state.answers);
  const heads = rows.slice(0, 8).map(row => `${rowHost(row)}/${row.lane}/${row.file}`);
  return `${searchHosts(state.projects).join(',')}|${rows.length}|${heads.join(',')}`;
}

export function startSearchIndex(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = inboxSignature(useStore.getState());
  const read = () => { void refreshSearchIndex(searchHosts(useStore.getState().projects)); };
  const soon = (ms: number) => { clearTimeout(timer); timer = setTimeout(read, ms); };
  soon(SEARCH_INDEX_FIRST_MS);
  const stop = useStore.subscribe((state, before) => {
    if (state.answers === before.answers && state.projects === before.projects) return;
    const next = inboxSignature(state);
    if (next === last) return;
    last = next;
    soon(SEARCH_INDEX_SETTLE_MS);
  });
  return () => { clearTimeout(timer); stop(); };
}
