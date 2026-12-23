/* The status watcher — the only writer of `status` in the app.
 *
 * Every dot on screen resolves to a PTY that either produced bytes or did not.
 * The derivation itself lives in Rust (`dmux_pty::classify`), where the PTY is;
 * this file does one thing, which is to ask for it on a clock and hand the
 * answer to the store. It never infers a status from config, from a seat's
 * runtime, or from the fact that DMUX just spawned something.
 *
 * The consequence worth stating: a seat with no PTY is `offline` and a live
 * seat that has said nothing is `idle`. Neither is a failure of this file —
 * they are the honest answers, and they are what gets rendered.
 *
 * ONE READING, TWO READERS. The same answer is a dot AND a receipt: a seat
 * whose classifier is drawing has a live attach behind it, which is the fourth
 * PRESENT prover in SEAT-LIFECYCLE-decision.md 4.1 and had no filer until this
 * file got one. Both are handed to the store the same way, and neither is
 * derived here. What a reading may prove is stated once, in
 * `lib/presence.readActivity`, because presence is decided in one file or it is
 * decided in two.
 */

import { invoke } from '@tauri-apps/api/core';
import type { AgentStatus } from '../types/estate';
import { presenceOf, useStore } from '../store/useStore';
import { laneWaiting } from './attention';
import { hostKey } from './presence';
import { isTauri } from './pty';
import { readAgyBridge } from './agyBridge';
import { paneRuntimeExit } from './runtimeExit';
import { cadenceFor, onBackgroundEnd, panesHoldingHisDelivery } from './backgroundCadence';

/* `classify` calls output inside the last 5s `working`, so a slower poll than
 * this would let a busy seat blink out between samples. */
const POLL_MS = 1200;

/* How long a derived dot may stand once the core has stopped answering.
 *
 * A single rejected round trip is our failure, not evidence about a seat, so
 * the last answer is allowed to stand across a hiccup — but only for as long as
 * it could still be true. Past this window we have no current PTY evidence at
 * all, and `working` on screen would be an assertion we cannot make; the seats
 * fall back to `offline`, which is precisely what "no PTY behind it" means.
 * Four missed polls is short enough that nobody acts on a dead dot and long
 * enough to ride out a slow or restarting core. */
export const STALE_MS = POLL_MS * 4;

/* When the core last answered. `null` means it has not answered since this
 * module started watching, so there is no classification to expire yet. */
let lastAnswerAt: number | null = null;

/* THE WAIT THE WATCH LAST CHOSE, so the stale bound stretches with it. In background (lib/backgroundCadence) a poll
 * goes out every ten seconds, and a bound of four 1.2 second polls would read one failed round trip as every seat
 * gone offline. Four of whatever the watch is waiting is the same rule at either cadence. */
let pollEvery = POLL_MS;

/**
 * The failure path: drop everything to `offline` once the last answer is older
 * than `STALE_MS`.
 *
 * The first failure of a run starts the clock rather than expiring seats we
 * have never had an answer for — otherwise a core that is merely slow to come
 * up would repaint the whole rail before it had said anything.
 */
function expireStale(now: number): void {
  if (lastAnswerAt === null) { lastAnswerAt = now; return; }
  if (now - lastAnswerAt < Math.max(STALE_MS, pollEvery * 4)) return;

  const store = useStore.getState();
  store.projects.forEach((project) => project.agents.forEach((agent) => {
    if (agent.status !== 'offline') store.setStatus(agent.id, 'offline');
  }));
}

/**
 * How one seat's panes combine into one dot, most-informative first.
 *
 * A seat is `working` if any pane is, because that is the fact the operator
 * needs; a dead pane beside a live one is `blocked` only once nothing is
 * running. `offline` is last: it is what a seat with no PTY at all reports,
 * and any pane with a session outranks it.
 */
const RANK: readonly AgentStatus[] = ['offline', 'idle', 'blocked', 'waiting', 'working'];

function stronger(a: AgentStatus, b: AgentStatus): AgentStatus {
  return RANK.indexOf(b) > RANK.indexOf(a) ? b : a;
}

/** Every PTY id an agent's session currently references, across all its tabs. */
function ptyIdsOf(agentId: string): string[] {
  const session = useStore.getState().sessions[agentId];
  if (!session) return [];
  const ids: string[] = [];
  session.tabs.forEach((t) => t.panes.forEach((p) => { if (p.ptyId) ids.push(p.ptyId); }));
  return ids;
}

/* The last pty_statuses answer, kept so a pane's own process can be read back (lib/autoAttach). */
let lastLive: Record<string, AgentStatus> = {};
let lastLiveAt = 0;

/** True when the core's last pty_statuses answer, taken at or after `since`, reads this pty offline or blocked.
 *  A pty missing from the answer reads offline. No answer yet, or one older than `since`, is not a reading. */
export function ptyReadsDead(ptyId: string, since: number): boolean {
  if (!ptyId || lastLiveAt === 0 || lastLiveAt < since) return false;
  const word = lastLive[ptyId] ?? 'offline';
  return word === 'offline' || word === 'blocked';
}

/** One round trip for the whole estate, folded onto seats and written back. */
export async function pollStatuses(): Promise<void> {
  let live: Record<string, AgentStatus>;
  /* WHEN THE QUESTION WENT OUT, kept because the answer is now evidence and not
   * only a dot. `at - ms` is the moment the core looked, which is what orders
   * this answer against an ssh that went out later and landed first; see
   * `lib/presence.askedAt`. Clamped at zero for the reason `probeHost` states:
   * a wall clock that steps backwards mid-call would otherwise put the moment
   * this looked in the future. */
  const asked = Date.now();
  let answered = asked;
  try {
    live = await invoke<Record<string, AgentStatus>>('pty_statuses');
    answered = Date.now();
    lastAnswerAt = answered;
    lastLive = live ?? {};
    lastLiveAt = asked;
  } catch {
    // The core did not answer. A brief outage leaves the last derived dots up,
    // because overwriting them immediately would claim a fact about the seats
    // from a failure that was ours; past `STALE_MS` they are no longer current
    // evidence and get expired instead of left on screen forever.
    expireStale(Date.now());
    return;
  }

  const ms = Math.max(0, answered - asked);
  let store = useStore.getState();
  /* A LIVE ATTACH CONTRADICTS A PERMANENT DEAD READING, but its bytes do not
   * prove a session by themselves. `pty_statuses` says the attached child is
   * alive and the pane is painting. When that conflicts with an ABSENT verdict,
   * ask the session list again before filing activity. `respawn-pane -k` keeps
   * the attach and its PTY alive, so the replacement pane becomes PRESENT in
   * this settle. A failed heal or bare shell still lacks the session name and
   * remains ABSENT. One listing answers every conflicting seat on a host. */
  const reproveHosts = new Set<string>();
  const reproveSeats = new Set<string>();
  store.projects.forEach((project) => project.agents.forEach((agent) => {
    const painting = ptyIdsOf(agent.id).some((id) => {
      const word = live[id];
      return word === 'working' || word === 'waiting';
    });
    if (painting && presenceOf(store, project, agent) === 'ABSENT') {
      reproveHosts.add(hostKey(project));
      reproveSeats.add(agent.id);
    }
  }));
  if (reproveHosts.size > 0) {
    await Promise.all([...reproveHosts].map((host) => store.probeHost(host)));
    store = useStore.getState();
  }
  store.projects.forEach((project) => project.agents.forEach((agent) => {
    const ids = ptyIdsOf(agent.id);
    // No PTY behind the seat is exactly what `offline` means.
    let next: AgentStatus = 'offline';
    

    for (const id of ids) {
      let word = live[id] ?? 'offline';
      if ((word === 'working' || word === 'waiting')
        && paneRuntimeExit(id).kind === 'ended') word = 'idle';
      next = stronger(next, word);
    }
    

    const waiting = laneWaiting(agent.workspace, hostKey(project));
    if (waiting) next = stronger(next, 'waiting');
    // Guard the write: `setStatus` rebuilds the projects array, and doing that
    // ~14 times a second for no change would repaint the whole rail on a timer.
    if (agent.status !== next) store.setStatus(agent.id, next);
    /* AN ANTIGRAVITY LANE'S BRIDGE ANSWERS WHEN ITS CARET HAS BEEN SEEN (lib/agyBridge): read from this same word. */
    readAgyBridge(agent.id, agent.runtime, ids, next);
    /* AND THE SAME READING IS EVIDENCE, which is the whole of this file's part
     * in the fourth PRESENT receipt (4.1). A seat whose PTY is drawing has a
     * live attach behind it, and until this line nothing filed that: a seat
     * mid-session lost its composer to one host listing that timed out, with
     * the operator watching the terminal print.
     *
     * HANDED OVER, NEVER DECIDED HERE. This file's whole job is to ask on a
     * clock and hand the answer to the store, and it stays that: which readings
     * are a receipt, whether one may be filed for this seat at all, and how
     * often, are `lib/presence.readActivity`'s rules, asked behind
     * `proveByActivity`. The fold above is what makes the reading a SEAT's:
     * it is the strongest answer across that seat's own panes.
     */
    /* A host reproof started after this classifier reading, so that older
     * activity cannot claim to continue the newer host fact. The listing is
     * already enough to settle presence; the next status tick may file its own
     * later activity through the ordinary path. */
    if (!reproveSeats.has(agent.id)) store.proveByActivity(agent.id, next, answered, ms);
  }));
}

/**
 * Start watching. Returns its own stop.
 *
 * Outside the Tauri shell there is no PTY to watch and nothing to report, so
 * this is a no-op: the seeded `offline` stands, and the panes say why.
 */
export function startStatusWatch(): () => void {
  if (!isTauri()) return () => undefined;

  let stopped = false;
  let polling = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // A fresh watch must not inherit the previous one's clock: an answer from
  // before the gap would have this run expiring seats it has never sampled.
  lastAnswerAt = null;
  pollEvery = POLL_MS;

  /* IN BACKGROUND, ONE POLL IN TEN SECONDS (lib/backgroundCadence), and the
   * full cadence again the moment he is back. Never slowed while a reply or a
   * message of his is on its way to any lane: this reading is presence
   * evidence (`proveByActivity`), and delivery waits on presence. */
  const nextWait = (): number => (panesHoldingHisDelivery().size > 0 ? POLL_MS : cadenceFor(POLL_MS, 'local'));
  const tick = () => {
    polling = true;
    void pollStatuses().finally(() => {
      polling = false;
      // Chained rather than setInterval: a slow round trip must not queue
      // another behind it.
      if (stopped) return;
      pollEvery = nextWait();
      timer = setTimeout(tick, pollEvery);
    });
  };
  tick();
  /* THE RETURN READS AT ONCE: the dots on screen are a claim about now. A poll
   * already in the air is the read; its answer chains the next at full pace. */
  const stopReturn = onBackgroundEnd(() => {
    if (stopped || polling) return;
    if (timer) clearTimeout(timer);
    timer = null;
    tick();
  });

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    stopReturn();
  };
}
