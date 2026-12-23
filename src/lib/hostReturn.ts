/* A HOST THAT CAME BACK AFTER A REAL OUTAGE GETS EVERY LANE BACK, NOT ONLY THE ONE ON SCREEN (23 Nov 2026).
 *
 * The fault: the workspace server was down about 20 minutes and came back with its tmux sessions made again. A mosh
 * client never exits on its own, so nothing told lib/autoAttach that its links were dead. The only other proof is a
 * run of "reclaim noClient" answers (lib/linkHealth), and only the pane on screen asks for those (lib/laneGeometry),
 * so that one lane came back after a minute or two and every other lane sat on a dead link until he opened it.
 *
 * WHAT THIS FILE HOLDS: one outage record per host, fed by the two readings that see a host stop and start answering,
 * presence's host listings (the HOST UNREACHED panel's own record) and the workspace server watch (lib/estateServerWatch).
 * When a host that was out for at least {@link HOST_RETURN_MIN_OUTAGE_MS} answers again, the moment is written down
 * once and every subscriber is told. lib/autoAttach reads that moment and marks each mosh link on the host that
 * attached before it dead, with the same mark the noClient proof gives, so it rebuilds them all by its own rules.
 *
 * THE OUTAGE IS MEASURED BETWEEN FAILED READS, never from the last proof. A Mac that wakes, or one dropped handshake,
 * puts a minute between the last proof and the first failure with nothing wrong at the far end. So presence's outage is
 * the span from the first failed listing to the latest failed listing of one run; the estate watch's own "not
 * answering" already took two minutes of nothing to say, and its span is its own. IN PRACTICE THAT IS ABOUT TWO
 * MINUTES: presence's failed reads land at the first read, its quick re-ask 3 to 6 s later, then 120 s after that
 * (lib/presence `blindRetryDelay`), so an outage of 60 to 120 s is seen by neither reading as one and marks nothing.
 *
 * ONCE PER OUTAGE: the first answer ends the record, so a second answer in the same outage finds none. A link rebuilt
 * after the return attached later than the return, so autoAttach never marks it for it.
 */
import { canonicalHost } from './lanes';
import { noteBoot } from './bootJournal';
import type { HostPresence } from './presence';
import { onEstateServerTurn } from './estateServerWatch';
import { useStore } from '../store/useStore';

/** A host must have failed to answer across at least this long for its return to replace its links: a shorter blip
 *  never tears down a good link. */
export const HOST_RETURN_MIN_OUTAGE_MS = 60_000;
/** The workspace server's host key: the blank host, as presence and the watch both ask it. */
const ESTATE_HOST = '';

interface Outage { first: number; last: number }

const outages = new Map<string, Outage>();
const returned = new Map<string, number>();
const seen = new Map<string, HostPresence>();
const subs = new Set<() => void>();

function journal(key: string, word: string): void {
  try { noteBoot(key, word); } catch { /* A journal that throws must never cost a host its return. */ }
}

/** This host gave no answer from `first` to `last`. Opens its outage, or widens the one already open. */
export function noteHostUnanswered(host: string, first: number, last: number = first): void {
  const key = canonicalHost(host);
  const open = outages.get(key);
  outages.set(key, open
    ? { first: Math.min(open.first, first), last: Math.max(open.last, last) }
    : { first: Math.min(first, last), last: Math.max(first, last) });
}

/** This host answered at `at`. Ends its outage, if one is open; one that lasted long enough is written down as a
 *  return and told to every subscriber. Returns whether it was. */
export function noteHostAnswered(host: string, at: number): boolean {
  const key = canonicalHost(host);
  const open = outages.get(key);
  if (!open) return false;
  outages.delete(key);
  const span = open.last - open.first;
  if (span < HOST_RETURN_MIN_OUTAGE_MS) return false;
  returned.set(key, Math.max(returned.get(key) ?? 0, at));
  journal(`host:${key || 'estate'}`, `answers again after ${Math.round(span / 1000)} s without an answer; its mosh links are replaced`);
  subs.forEach((cb) => {
    try { cb(); } catch { /* A subscriber that throws must not cost the others their news. */ }
  });
  return true;
}

/** The moment this host last answered again after a real outage, or undefined if it never has in this run. */
export function hostReturnedAt(host: string | undefined): number | undefined {
  return returned.get(canonicalHost(host));
}

/** Whether an outage is open on this host. */
export function hostOutageOpen(host: string | undefined): boolean {
  return outages.has(canonicalHost(host));
}

/** Hear every return. Returns its own unsubscribe. */
export function onHostReturn(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

/** Read presence's host records, each new record once: a failed listing widens its host's outage, a listing that
 *  answered ends it. A record that did not change (nothing learned writes nothing) moves nothing. */
export function readHostPresence(records: Readonly<Record<string, HostPresence>>): void {
  for (const [key, record] of Object.entries(records)) {
    if (!record || seen.get(key) === record) continue;
    seen.set(key, record);
    if (record.kind === 'blind') noteHostUnanswered(key, record.at);
    else noteHostAnswered(key, record.at);
  }
}

/**
 * Feed this file for the life of the main window: presence's records as they land, and the estate watch's turns.
 *
 * AND THE WATCH'S ANSWER RE-ASKS PRESENCE AT ONCE. After twenty silent minutes presence asks its host only every five
 * minutes (lib/presence `blindRetryDelay`), so HOST UNREACHED could stand that long over a server the watch already
 * hears. The answer that takes the watch's line down asks the estate host's listing at once, and so does every later
 * answer while presence still reads that host blind (tmux answers "no server running" before its lanes are made again,
 * which the watch counts as an answer and presence does not). One ask at a time.
 */
export function startHostReturn(): () => void {
  const read = (): void => readHostPresence(useStore.getState().hostPresence);
  read();
  const stopStore = useStore.subscribe(read);
  let reasking = false;
  const reask = (): void => {
    if (reasking) return;
    reasking = true;
    let pending: Promise<void>;
    try {
      pending = Promise.resolve(useStore.getState().probeHost(ESTATE_HOST));
    } catch {
      reasking = false;
      return;
    }
    void pending.catch(() => undefined).finally(() => { reasking = false; });
  };
  const stopTurn = onEstateServerTurn((turn) => {
    if (turn.kind === 'not answering') {
      noteHostUnanswered(ESTATE_HOST, turn.since, turn.at);
      return;
    }
    noteHostAnswered(ESTATE_HOST, turn.at);
    if (turn.resolved || useStore.getState().hostPresence[ESTATE_HOST]?.kind === 'blind') reask();
  });
  return () => {
    stopStore();
    stopTurn();
  };
}

/** Tests only. */
export function resetHostReturnForTest(): void {
  outages.clear();
  returned.clear();
  seen.clear();
  subs.clear();
}
