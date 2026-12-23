/* Keep every known lane attached for the life of the main window.
 *
 * App open and every later estate load reach the same store subscription. A
 * lane becomes eligible only when its own host proof says PRESENT. A blind or
 * absent host starts nothing, so failure settles quietly until a later proof
 * wakes the controller.
 *
 * A transient start failure is retried with exponential backoff. A PTY exit or
 * a settled activity transition to offline removes the dead client and queues
 * the same lane again. Starts are staggered and capped, so ten restored lanes
 * cannot become ten simultaneous mosh or ssh connects.
 *
 * A LINK PROVED DEAD WITHOUT AN EXIT IS REBUILT THE SAME WAY (link reconnect,
 * 14 Oct 2026). A write the core refused with an i/o error, or a long run of
 * "reclaim noClient" answers, marks the pty dead (lib/linkHealth), and that
 * reads here exactly as an exit does: the dead client is dropped and the same
 * lane is attached again by the same warm attach a first visit uses. Its
 * retries never come closer than {@link RECONNECT_MIN_MS}, one start per pane
 * is in flight at a time, and the pane stays marked reconnecting until the new
 * link sends its first byte; a new link that sends none inside
 * {@link RECONNECT_ANSWER_MS} is dead too and is tried again.
 *
 * AND SO IS EVERY MOSH LINK ON A HOST THAT CAME BACK FROM A REAL OUTAGE (23 Nov
 * 2026). A mosh client never exits when its server is gone, and only the pane
 * on screen asks the questions that prove its link dead, so after the estate
 * server came back from twenty minutes down only that lane returned. When
 * lib/hostReturn says a host answers again after at least a minute of failed
 * reads, each mosh link on it that attached before that moment is marked dead
 * here, whatever is on screen and whether or not the window is in front, and
 * rebuilt by the rules above.
 */

import { presenceOf, useStore, type State } from '../store/useStore';
import {
  reapTerminals, terminalExit, warmAttach, type BootResult,
} from '../components/terminal/TerminalPane';
import { onPtyExit } from './pty';
import { ptyReadsDead } from './status';
import { noteBoot } from './bootJournal';
import { heldChatsRecent } from './heldChats';
import { isLocalHost, projectHost } from './lanes';
import { hostReturnedAt, onHostReturn } from './hostReturn';
import { launchMark } from './mainThreadMeter';
import { noteAttachBegan, noteAttachBurstOver } from './attachBurst';
import {
  clearReconnecting, linkAnswered, linkDead, markLinkDead, noteReconnecting, onLinkHealthChange, replacedPty, stopReconnectRetry,
} from './linkHealth';
import {
  paneKind,
  paneTerminalTarget,
  type Agent,
  type AgentStatus,
  type Pane,
  type Project,
} from '../types/estate';



export const ATTACH_STAGGER_MS = 120;

/** No more than this many lane transports may be starting together. */
export const ATTACH_CONCURRENCY = 3;

/**
 * THE LAUNCH: THE LANE ON SCREEN AND THE LAST TWELVE FIRST, THE REST TRICKLED (silk build S3, change f; the brief's
 * section 5 gate: every lane attached within 6 s of launch, 12.8 s for 47 on his Mac, fable diagnosis 13). Until the
 * launch's queue first runs dry, the lane he is looking at and the {@link ATTACH_FIRST_WAVE} lanes whose chats this Mac
 * kept most recently (lib/heldChats, newest written first: the lanes he used and the lanes at work) start
 * {@link ATTACH_FIRST_STAGGER_MS} apart, the bench's clean knee above, and the rest trickle at {@link ATTACH_STAGGER_MS};
 * {@link ATTACH_LAUNCH_CONCURRENCY} may be starting together, so a 120 ms trickle is a trickle (at three, the cap and
 * not the clock spaced them: 47 attaches of about 0.65 s each took 12.8 s). Every lane still attaches (his 22 Aug rule);
 * after the launch the cap goes back to {@link ATTACH_CONCURRENCY} for retries and rebuilt links.
 */
export const ATTACH_FIRST_WAVE = 12;
export const ATTACH_FIRST_STAGGER_MS = 40;
export const ATTACH_LAUNCH_CONCURRENCY = 6;

/** Retry a reachable lane slowly enough that one refusal cannot become a storm. */
export const ATTACH_RETRY_BASE_MS = 1_200;
export const ATTACH_RETRY_MAX_MS = 30_000;

/** A pane whose link died is attached again no sooner than this after the death, and each failed try doubles it up
 *  to {@link ATTACH_RETRY_MAX_MS}: 5 s, 10 s, 20 s, 30 s. */
export const RECONNECT_MIN_MS = 5_000;
/** A rebuilt link that has sent no byte this long after its spawn answered is dead too, and is tried again. */
export const RECONNECT_ANSWER_MS = 30_000;

/** One lane's warm attach: the pane, and the seat and project it belongs to. */
export interface WarmTarget {
  project: Project;
  agent: Agent;
  pane: Pane;
}

/** What the queue reads. A slice, so a test can hand it an estate without a
 *  store and so the reader cannot quietly grow a second opinion about state. */
export type AttachEvidence = Pick<
  State, 'projects' | 'sessions' | 'agent' | 'hostPresence' | 'absentFacts'
>;



export function attachQueue(
  s: AttachEvidence, warmed: ReadonlySet<string>, recent: readonly string[] = [],
): WarmTarget[] {
  return orderQueue(diagnoseQueue(s, warmed), s.agent, recent);
}

/** The eligible seats, in the order they should attach: the selected seat, then the seats named in `recent` (agent
 *  ids, the most recent first; silk build S3), then the estate's own order.
 *
 *  Split out so the controller can diagnose and queue from ONE walk: asking
 *  twice in a pump would let the log and the decision be taken a tick apart. */
export function orderQueue(seats: readonly SeatDiagnosis[], selectedAgent: string, recent: readonly string[] = []): WarmTarget[] {
  const queue: WarmTarget[] = [];
  for (const seat of seats) {
    if (seat.skip === null && seat.target) queue.push(seat.target);
  }
  if (recent.length > 0) {
    const rank = new Map(recent.map((id, i) => [id, i]));
    const first = queue.filter((t) => rank.has(t.agent.id)).sort((a, b) => rank.get(a.agent.id)! - rank.get(b.agent.id)!);
    queue.splice(0, queue.length, ...first, ...queue.filter((t) => !rank.has(t.agent.id)));
  }
  const selected = queue.findIndex((t) => t.agent.id === selectedAgent);
  if (selected > 0) queue.unshift(...queue.splice(selected, 1));
  return queue;
}

/** The agents whose lanes this Mac kept chats for most recently, newest first, at most {@link ATTACH_FIRST_WAVE}: the
 *  launch's first wave after the lane on screen (lib/heldChats `heldChatsRecent`). */
function recentAgents(s: Pick<State, 'projects'>): string[] {
  const byLane = new Map<string, string>();
  for (const p of s.projects) {
    if (p.archived) continue;
    for (const a of p.agents) if (!a.archived) byLane.set(`${projectHost(p)}\u0000${a.workspace}`, a.id);
  }
  const out: string[] = [];
  for (const { host, lane } of heldChatsRecent()) {
    const id = byLane.get(`${host}\u0000${lane}`);
    if (id !== undefined && !out.includes(id)) out.push(id);
    if (out.length >= ATTACH_FIRST_WAVE) break;
  }
  return out;
}

/** WHY a seat is not attaching, named as the gate that dropped it.
 *
 *  `null` is the only word that means it IS in the queue, so a reader cannot
 *  mistake a new reason for eligibility the way a boolean would. */
export type AttachSkip =
  | 'archived'
  | 'no workspace'
  | 'no pane'
  | 'not a terminal'
  | 'not a lane pane'
  | 'already has a pty'
  | 'held by the controller'
  | 'not present'
  | null;

/** One seat's reading, and everything that decided it.
 *
 *  Every field a reader needs is here rather than looked up again later,
 *  because the point of this record is to say what was true AT THE MOMENT the
 *  gate ran. A field re-read afterwards answers about a different moment. */
export interface SeatDiagnosis {
  agentId: string;
  workspace: string;
  /** The seat's own `session.active`, and the tab that index actually selected.
   *  Absent where there is no session to read one from. */
  active?: number;
  tabIndex?: number;
  tabLabel?: string;
  focus?: number;
  paneId?: string;
  paneKind?: string;
  terminalTarget?: string;
  hadPtyId?: boolean;
  held?: boolean;
  presence?: string;
  skip: AttachSkip;
  /** Present only for a seat that passed every gate, so a caller cannot queue
   *  a target this function refused. */
  target?: WarmTarget;
}

/**
 * The same walk {@link attachQueue} makes, with the reason written down.
 *
 * ONE WALK, NOT TWO, and that is the whole reason this function exists rather
 * than a logger beside the queue. A diagnostic that re-implements the gates it
 * reports on drifts from them the moment either is edited, and then it explains
 * a decision nobody made. `attachQueue` is now derived from this, so the reason
 * a seat is missing IS the reason it was dropped.
 *
 * THE GATES ARE ASKED IN THE ORDER THEY WERE ASKED BEFORE, and the FIRST one
 * that refuses is the one recorded. A seat can fail several at once and the
 * honest answer is the one the code acted on.
 *
 * WHY THIS WAS BUILT (2026-09-06, task 43): one seat of twelve attached 7m54s
 * after the other eleven, which landed inside one second of each other. Its
 * host listing cannot be the cause, because that seat shares a project and
 * therefore a host with two seats that attached in the burst, and one listing
 * answers all three at the same instant. So the discriminator is per SEAT and
 * lives among these gates, and nothing recorded which one it was.
 *
 * AND IT WAS NOT THIS, WHICH IS WORTH KNOWING BEFORE YOU REACH FOR THIS READING.
 * That seat passed all seven gates. It was queued and it was started, and the
 * refusal was DOWNSTREAM in the pane's own mount gate: the tiny grid rule held
 * it against MIN_ATTACH_ROWS on a grid measuring 9 and then 6 rows, and it
 * attached the instant the pane had room. That hold is gone since 2026-09-07,
 * because panes measuring 9 and 6 rows were among the ones that never measured
 * again; such a seat attaches at the default grid now and says so in the
 * journal. The reading below is unchanged: this layer never saw either. This function cannot see that and
 * never will, because by then the seat has left the queue. A seat that shows
 * `held by the controller` here for a long time is in that other layer, and its
 * account is the BOOT JOURNAL, which narrates the spawn path per pane and had
 * already named this in plain words while the estate reasoned about presence.
 *
 * So: this answers "why is the seat not being offered", and the journal answers
 * "why is the offered seat not up yet". They are different questions and the
 * second one is not a defect in the first.
 */
export function diagnoseQueue(
  s: AttachEvidence,
  warmed: ReadonlySet<string>,
  recovering: ReadonlySet<string> = new Set(),
): SeatDiagnosis[] {
  const seats: SeatDiagnosis[] = [];
  for (const project of s.projects) {
    for (const agent of project.agents) {
      const base = { agentId: agent.id, workspace: agent.workspace };
      if (project.archived || agent.archived) {
        seats.push({ ...base, skip: 'archived' });
        continue;
      }
      if (!agent.workspace.trim()) {
        seats.push({ ...base, skip: 'no workspace' });
        continue;
      }
      const session = s.sessions[agent.id];
      const tabs = session?.tabs ?? [];
      const orderedTabs = tabs.map((tab, tabIndex) => ({ tab, tabIndex }))
        .sort((a, b) => Number(b.tabIndex === session.active) - Number(a.tabIndex === session.active));
      if (!tabs.some((tab) => tab.panes.length)) seats.push({ ...base, skip: 'no pane' });
      for (const { tab, tabIndex } of orderedTabs) {
        const panes = tab.panes.map((pane, index) => ({ pane, index }))
          .sort((a, b) => Number(b.index === tab.focus) - Number(a.index === tab.focus));
        for (const { pane, index } of panes) {
          const where = { active: session.active, tabIndex, tabLabel: tab.label, focus: index };
          const shape = {
            ...where,
            paneId: pane.id,
            paneKind: paneKind(pane),
            terminalTarget: paneTerminalTarget(pane),
            hadPtyId: Boolean(pane.ptyId),
            held: warmed.has(pane.id),
          };
          if (paneKind(pane) !== 'terminal') {
            seats.push({ ...base, ...shape, skip: 'not a terminal' });
            continue;
          }
          if (paneTerminalTarget(pane) !== 'lane') {
            seats.push({ ...base, ...shape, skip: 'not a lane pane' });
            continue;
          }
          if (pane.ptyId && !recovering.has(pane.id)) {
            seats.push({ ...base, ...shape, skip: 'already has a pty' });
            continue;
          }
          if (warmed.has(pane.id)) {
            seats.push({ ...base, ...shape, skip: 'held by the controller' });
            continue;
          }
          /* Asked LAST, exactly where the queue asked it, and recorded whatever it
           * says: a seat dropped by an earlier gate never reaches this call, so a
           * record with no `presence` means presence was never the question. */
          const presence = presenceOf(s, project, agent);
          if (presence !== 'PRESENT') {
            seats.push({ ...base, ...shape, presence, skip: 'not present' });
            continue;
          }
          seats.push({
            ...base, ...shape, presence, skip: null, target: { project, agent, pane },
          });
        }
      }
    }
  }
  return seats;
}

/**
 * Run the warm attaches for the life of this window.
 *
 * ONE LANE PER TICK, AND THE QUEUE IS RE-READ EVERY TICK. Presence moves while
 * this runs - the launch sweep is one ssh per host and a slow box answers
 * seconds after a fast one - so a list computed once at open would either miss
 * every lane that had not answered yet or act on an answer that has since
 * changed. Re-reading is also what keeps the gate honest at the last possible
 * moment: a lane that went GONE while the queue was working simply is not in
 * the queue when its turn comes.
 *
 * WOKEN BY THE STORE. A clock exists only while a proven lane is waiting for
 * its retry deadline. A blind host has no eligible lane and leaves no timer.
 *
 * IT IS THE ONLY THING IN THIS APP THAT SPAWNS WITHOUT A FRAME, and it stops
 * dead on teardown: the pending tick is cleared and the flag refuses a tick
 * already in the queue, so a window that is closing starts nothing.
 *
 * The options are injectable for the bench and the tests. Production passes
 * none of them.
 */
type AttachAnswer = BootResult | null | undefined | void;

interface LaneAttempt {
  phase: 'ready' | 'attaching' | 'attached' | 'backoff';
  key: string;
  failures: number;
  retryAt: number;
  ptyId: string;
  lastStatus: AgentStatus;
  attachedAt: number;
  /** The last moment this pane had a live process: when its link attached or when it last exited. Zero until one has. */
  liveAt?: number;
  stopExit?: () => void;
  /** The pane's link died and this attempt is its rebuild: kept across retries until the new link answers. */
  reconnect?: 'dead' | 'ended';
}

/** The last word written for each pane, so an unchanged reading writes nothing.
 *
 *  THE DEDUPE IS NOT AN OPTIMISATION, it is what keeps this instrument from
 *  becoming the symptom. `noteBoot` appends a line AND notifies every overlay
 *  subscriber on each call, and `pump` runs about every 120ms through a boot.
 *  Narrating unconditionally would write thousands of identical lines into the
 *  journal a person has to read, and re-render on every one of them. */
const narrated = new Map<string, string>();

/** Forget what has been narrated, so one suite's boot cannot silence the next
 *  suite's first reading. */
export function resetQueueNarrationForTest(): void {
  narrated.clear();
}

/** One seat's reading, compressed to a line a person can scan in the journal. */
export function narrationOf(seat: SeatDiagnosis): string {
  const bit = (b: boolean | undefined): string => (b ? '1' : '0');
  return [
    `queue=${seat.skip ?? 'QUEUED'}`,
    `active=${seat.active ?? '-'}`,
    `tab=${seat.tabIndex ?? '-'}:${seat.tabLabel ?? '-'}`,
    `focus=${seat.focus ?? '-'}`,
    `tt=${seat.terminalTarget ?? '-'}`,
    `pty=${bit(seat.hadPtyId)}`,
    `held=${bit(seat.held)}`,
    `presence=${seat.presence ?? '-'}`,
  ].join(' ');
}

/**
 * Write each seat's queue reading to the boot journal, ONCE per change.
 *
 * The journal is already the estate's window into a boot it cannot watch: it
 * lands in the app's data folder and can be read over the tunnel while the app
 * still stands. Keyed by AGENT id rather than pane id, which is deliberate on
 * two counts: a seat refused before its pane is known has no pane id at all,
 * and the overlay looks its word up by PANE id, so nothing drawn on screen
 * changes.
 */
export function narrateQueue(seats: readonly SeatDiagnosis[]): void {
  for (const seat of seats) {
    const word = narrationOf(seat);
    const key = seat.paneId ?? seat.agentId;
    if (narrated.get(key) === word) continue;
    narrated.set(key, word);
    noteBoot(seat.agentId, word);
  }
}

function targetKey(target: WarmTarget): string {
  return [
    target.project.id,
    target.project.host ?? '',
    target.project.transport ?? '',
    target.agent.id,
    target.agent.workspace,
    target.agent.laneCwd ?? '',
    target.agent.launch ?? '',
    target.pane.id,
    paneTerminalTarget(target.pane),
  ].join('\u0000');
}

function currentTargets(s: State): WarmTarget[] {
  const targets: WarmTarget[] = [];
  for (const project of s.projects) {
    if (project.archived) continue;
    for (const agent of project.agents) {
      if (agent.archived || !agent.workspace.trim()) continue;
      for (const tab of s.sessions[agent.id]?.tabs ?? []) {
        for (const pane of tab.panes) {
          if (paneKind(pane) !== 'terminal' || paneTerminalTarget(pane) !== 'lane') continue;
          targets.push({ project, agent, pane });
        }
      }
    }
  }
  return targets;
}

/** Find the lane that still owns a pane. A moved or repurposed pane is not it. */
function currentTarget(s: State, paneId: string): WarmTarget | undefined {
  return currentTargets(s).find((target) => target.pane.id === paneId);
}

/** Whether this project's lanes attach over mosh, the one link that outlives its server without exiting: not a
 *  project that named ssh, and not This Mac (crates/dmux-pty `lane_argv_via`). */
function rebuiltOnReturn(project: Project): boolean {
  return project.transport !== 'ssh' && !isLocalHost(project.host);
}

function referencedPtys(s: State): Set<string> {
  const keep = new Set<string>();
  for (const session of Object.values(s.sessions)) {
    for (const tab of session.tabs) {
      for (const pane of tab.panes) {
        if (pane.ptyId) keep.add(pane.ptyId);
      }
    }
  }
  return keep;
}

/* WHETHER AN ATTACH IS OWED A READ: some attempt in backoff or ready aims at a lane whose presence is not PRESENT, so
 * only a fresh listing can let it go on. Set by the pump, read by the presence sweep so it runs while the window is
 * hidden exactly while this is true (App.tsx) and stays quiet otherwise. */
let attachIsOwed = false;
/** An attempt is owed a read only while its pane had a live process within this long (24 hours). */
const OWED_LIVE_WINDOW = 24 * 60 * 60_000;
export function attachOwed(): boolean {
  return attachIsOwed;
}

export function startAutoAttach(o: {
  attach?: (target: WarmTarget) => AttachAnswer | Promise<AttachAnswer>;
  stagger?: number;
  concurrency?: number;
  retryBase?: number;
  retryMax?: number;
  reconnectMin?: number;
  reconnectAnswer?: number;
  /** The launch's first wave (silk build S3): its spacing, the cap while the launch runs, and the agents it takes after
   *  the selected one. A caller that names `stagger` or `concurrency` and not these keeps one spacing and one cap. */
  firstStagger?: number;
  launchConcurrency?: number;
  recent?: () => readonly string[];
} = {}): () => void {
  const attach = o.attach ?? warmAttach;
  const stagger = Math.max(0, o.stagger ?? ATTACH_STAGGER_MS);
  const concurrency = Math.max(1, Math.floor(o.concurrency ?? ATTACH_CONCURRENCY));
  const firstStagger = Math.max(0, o.firstStagger ?? (o.stagger !== undefined ? stagger : ATTACH_FIRST_STAGGER_MS));
  const launchConcurrency = Math.max(1, Math.floor(
    o.launchConcurrency ?? (o.concurrency !== undefined ? concurrency : ATTACH_LAUNCH_CONCURRENCY),
  ));
  const recent = o.recent ?? (() => recentAgents(useStore.getState()));
  /** The launch's queue has run dry once: the cap goes back, and every later start waits the whole trickle. */
  let launchOver = false;
  const retryBase = Math.max(0, o.retryBase ?? ATTACH_RETRY_BASE_MS);
  const retryMax = Math.max(retryBase, o.retryMax ?? ATTACH_RETRY_MAX_MS);
  const reconnectMin = Math.max(0, o.reconnectMin ?? RECONNECT_MIN_MS);
  const reconnectAnswer = Math.max(0, o.reconnectAnswer ?? RECONNECT_ANSWER_MS);
  const attempts = new Map<string, LaneAttempt>();
  let timer = 0;
  let timerAt = Number.POSITIVE_INFINITY;
  let nextStartAt = 0;
  let stopped = false;

  let pump = (): void => undefined;

  const schedule = (delay: number): void => {
    if (stopped) return;
    const boundedDelay = Math.max(0, delay);
    const deadline = Date.now() + boundedDelay;
    if (timer && timerAt <= deadline) return;
    if (timer) window.clearTimeout(timer);
    timerAt = deadline;
    timer = window.setTimeout(() => pump(), boundedDelay);
  };

  const wake = (): void => {
    schedule(Math.max(0, nextStartAt - Date.now()));
  };

  const forget = (paneId: string): void => {
    const attempt = attempts.get(paneId);
    attempt?.stopExit?.();
    attempts.delete(paneId);
    clearReconnecting(paneId);
  };

  const publishRetry = (s: State, target: WarmTarget, previousPty: string): void => {
    // A blind host verdict pauses new starts. The controller still owns this retry.
    const absent = presenceOf(s, target.project, target.agent) === 'ABSENT';
    noteReconnecting(target.pane.id, Date.now(), previousPty, !absent);
  };

  const dropClient = (paneId: string, ptyId: string): void => {
    const attempt = attempts.get(paneId);
    if (!attempt || (ptyId && attempt.ptyId !== ptyId)) return;
    attempt.stopExit?.();
    attempt.stopExit = undefined;
    attempt.liveAt = Date.now();
    const target = currentTarget(useStore.getState(), paneId);
    if (!target || targetKey(target) !== attempt.key) {
      forget(paneId);
    } else if (target.pane.ptyId !== ptyId) {
      // A manual reattach can release the silent handle before its replacement starts.
      if (attempt.reconnect && !target.pane.ptyId) failed(target, attempt);
      else if (!attempt.reconnect) forget(paneId);
    } else {
      // Keep the dead handle until retry time so a mounted pane cannot bypass backoff.
      if (!attempt.reconnect && Date.now() - attempt.attachedAt >= retryMax) attempt.failures = 0;
      if (ptyId) {
        attempt.reconnect ??= 'ended';
        publishRetry(useStore.getState(), target, ptyId);
      }
      failed(target, attempt);
    }
    wake();
  };

  const markAttached = (target: WarmTarget, attempt: LaneAttempt, ptyId: string): void => {
    attempt.stopExit?.();
    attempt.phase = 'attached';
    attempt.attachedAt = Date.now();
    if (ptyId) attempt.liveAt = attempt.attachedAt;
    attempt.retryAt = 0;
    attempt.ptyId = ptyId;
    attempt.lastStatus = target.agent.status;
    attempt.stopExit = ptyId
      ? onPtyExit(ptyId, () => dropClient(target.pane.id, ptyId))
      : undefined;
    // A replacement for a dead link gets a deadline for its first byte.
    if (attempt.reconnect === 'dead' && ptyId) schedule(reconnectAnswer + 50);
  };

  const reconcile = (): void => {
    const s = useStore.getState();
    for (const target of currentTargets(s)) {
      if (!target.pane.ptyId || attempts.has(target.pane.id)) continue;
      const attempt: LaneAttempt = {
        phase: 'attached',
        key: targetKey(target),
        failures: 0,
        retryAt: 0,
        ptyId: target.pane.ptyId,
        lastStatus: target.agent.status,
        attachedAt: Date.now(),
        reconnect: replacedPty(target.pane.id) ? 'ended' : undefined,
      };
      attempts.set(target.pane.id, attempt);
      markAttached(target, attempt, target.pane.ptyId);
    }
    const dropped: Array<[string, string]> = [];
    for (const [paneId, attempt] of attempts) {
      const target = currentTarget(s, paneId);
      if (!target || targetKey(target) !== attempt.key) {
        dropped.push([paneId, attempt.ptyId]);
        continue;
      }
      if (attempt.reconnect) publishRetry(s, target, replacedPty(paneId));

      if (attempt.phase !== 'attached' && target.pane.ptyId
        && target.pane.ptyId !== attempt.ptyId) {
        markAttached(target, attempt, target.pane.ptyId);
        continue;
      }
      if (attempt.phase !== 'attached') continue;

      if (attempt.ptyId && target.pane.ptyId !== attempt.ptyId) {
        if (target.pane.ptyId) markAttached(target, attempt, target.pane.ptyId);
        else dropped.push([paneId, attempt.ptyId]);
        continue;
      }
      /* A MOSH LINK THAT STOOD THROUGH ITS HOST'S OUTAGE is dead once the host answers again (lib/hostReturn): the
       * server's side of it is gone, and the client will never say so. A link that attached after the return is
       * the rebuild, never marked for it. Nothing types into it from here: a held send waits on the mark. */
      if (attempt.ptyId && !linkDead(attempt.ptyId) && rebuiltOnReturn(target.project)) {
        const back = hostReturnedAt(projectHost(target.project));
        if (back !== undefined && attempt.attachedAt < back) {
          markLinkDead(attempt.ptyId, 'its host answers again after an outage, and a mosh link never says it died');
        }
      }
      // Only the replacement can end the gap with a byte.
      if (attempt.reconnect && attempt.ptyId && !linkDead(attempt.ptyId)) {
        if (attempt.ptyId !== replacedPty(paneId) && linkAnswered(attempt.ptyId)) {
          attempt.reconnect = undefined;
          clearReconnecting(paneId);
          noteBoot(`link:${paneId}`, `reconnected on ${attempt.ptyId}, the new link answered`);
        } else if (attempt.reconnect === 'dead' && Date.now() - attempt.attachedAt >= reconnectAnswer) {
          markLinkDead(attempt.ptyId, `the new link sent nothing in ${Math.round(reconnectAnswer / 1000)} s`);
        }
      }
      /* A LINK PROVED DEAD WITH NO EXIT reads as an exit: drop the client and attach the same lane again. */
      if (linkDead(attempt.ptyId)) {
        /* A link that had answered starts the ladder from its floor; a rebuild that never answered climbs it. */
        if (!attempt.reconnect) {
          noteBoot(`link:${paneId}`, `reconnecting, ${attempt.ptyId} is dead`);
          attempt.failures = 0;
        }
        attempt.reconnect = 'dead';
        dropped.push([paneId, attempt.ptyId]);
        continue;
      }
      if (terminalExit(attempt.ptyId)
        || ptyReadsDead(attempt.ptyId, attempt.attachedAt)
        || (attempt.lastStatus !== 'offline' && target.agent.status === 'offline')) {
        dropped.push([paneId, attempt.ptyId]);
        continue;
      }
      attempt.lastStatus = target.agent.status;
    }
    for (const [paneId, ptyId] of dropped) dropClient(paneId, ptyId);
  };

  const retryDelay = (failures: number): number => Math.min(
    retryMax,
    retryBase * (2 ** Math.min(20, Math.max(0, failures - 1))),
  );

  /** A rebuild's wait: never under `reconnectMin`, doubling per failed try, capped at `retryMax`. */
  const reconnectDelay = (failures: number): number => Math.min(
    Math.max(retryMax, reconnectMin),
    reconnectMin * (2 ** Math.min(20, Math.max(0, failures - 1))),
  );

  const failed = (target: WarmTarget, attempt: LaneAttempt): void => {
    if (stopped || attempts.get(target.pane.id) !== attempt) return;
    attempt.phase = 'backoff';
    attempt.failures += 1;
    attempt.retryAt = Date.now() + (attempt.reconnect === 'dead' ? reconnectDelay(attempt.failures) : retryDelay(attempt.failures));
    schedule(attempt.retryAt - Date.now());
  };

  const completed = (target: WarmTarget, attempt: LaneAttempt, answer: AttachAnswer): void => {
    if (stopped || attempts.get(target.pane.id) !== attempt) return;
    const current = currentTarget(useStore.getState(), target.pane.id);
    if (!current || targetKey(current) !== attempt.key) {
      forget(target.pane.id);
      wake();
      return;
    }
    const ptyId = current.pane.ptyId;
    if (answer === undefined || answer?.ok || (answer === null && ptyId)) {
      markAttached(current, attempt, ptyId);
      wake();
      return;
    }
    failed(target, attempt);
    wake();
  };

  const start = (target: WarmTarget): void => {
    const prior = attempts.get(target.pane.id);
    const attempt: LaneAttempt = {
      phase: 'attaching',
      key: targetKey(target),
      failures: prior?.failures ?? 0,
      retryAt: 0,
      ptyId: '',
      lastStatus: target.agent.status,
      attachedAt: Date.now(),
      ...(prior?.liveAt ? { liveAt: prior.liveAt } : {}),
      reconnect: prior?.reconnect,
    };
    prior?.stopExit?.();
    attempts.set(target.pane.id, attempt);
    if (target.pane.ptyId) {
      useStore.getState().setPanePty(target.pane.id, '');
      reapTerminals(referencedPtys(useStore.getState()));
      target = { ...target, pane: { ...target.pane, ptyId: '' } };
    }
    noteAttachBegan();
    let answer: AttachAnswer | Promise<AttachAnswer>;
    try {
      answer = attach(target);
    } catch {
      failed(target, attempt);
      return;
    }
    void Promise.resolve(answer).then(
      (result) => completed(target, attempt, result),
      () => failed(target, attempt),
    );
  };

  pump = (): void => {
    timer = 0;
    timerAt = Number.POSITIVE_INFINITY;
    if (stopped) return;
    reconcile();

    const now = Date.now();
    for (const attempt of attempts.values()) {
      if (attempt.phase === 'backoff' && attempt.retryAt <= now) attempt.phase = 'ready';
    }

    {
      const owedState = useStore.getState();
      attachIsOwed = [...attempts.entries()].some(([paneId, attempt]) => {
        if (attempt.phase !== 'backoff' && attempt.phase !== 'ready') return false;
        /* BOUNDED: a pane with no live process in the last day is no longer owed a read (a lane ended on purpose). */
        if (!attempt.liveAt || now - attempt.liveAt > OWED_LIVE_WINDOW) return false;
        const owedTarget = currentTarget(owedState, paneId);
        return Boolean(owedTarget) && presenceOf(owedState, owedTarget!.project, owedTarget!.agent) !== 'PRESENT';
      });
    }

    const active = [...attempts.values()].filter((attempt) => (
      attempt.phase === 'attaching'
    )).length;
    const cap = launchOver ? concurrency : launchConcurrency;
    const blocked = new Set(
      [...attempts.entries()]
        .filter(([, attempt]) => attempt.phase !== 'ready')
        .map(([paneId]) => paneId),
    );
    /* ONE WALK, DIAGNOSED AND ORDERED. Asking `attachQueue` and then asking
     * again for the reasons would take the two readings a tick apart, and the
     * tick between them is exactly where a seat's answer changes. */
    const evidence = useStore.getState();
    const recovering = new Set([...attempts.entries()]
      .filter(([, attempt]) => attempt.phase === 'ready')
      .map(([paneId]) => paneId));
    const seats = diagnoseQueue(evidence, blocked, recovering);
    narrateQueue(seats);
    const first = launchOver ? [] : recent();
    const [next] = orderQueue(seats, evidence.agent, first);
    if (next && active < cap) {
      if (now < nextStartAt) {
        schedule(nextStartAt - now);
        return;
      }
      start(next);
      /* The lane on screen and the first wave start close together; the rest trickle (silk build S3). */
      const gap = !launchOver && (next.agent.id === evidence.agent || first.includes(next.agent.id)) ? firstStagger : stagger;
      nextStartAt = now + gap;
      schedule(gap);
      return;
    }

    /* THE QUEUE RAN DRY with none attaching: the launch burst is over, and work that waited for it may go. */
    if (!next && active === 0) {
      noteAttachBurstOver();
      /* Every lane the launch could attach has (one began, none is left): the launch line's mark (lib/mainThreadMeter),
       * and the cap and the spacing go back to their own. A launch that has attached nothing yet is not over. */
      if (!launchOver && attempts.size > 0) {
        launchMark('attached');
        launchOver = true;
      }
    }

    let nearest = Number.POSITIVE_INFINITY;
    const state = useStore.getState();
    for (const [paneId, attempt] of attempts) {
      if (attempt.phase !== 'backoff') continue;
      const target = currentTarget(state, paneId);
      if (!target || presenceOf(state, target.project, target.agent) !== 'PRESENT') continue;
      nearest = Math.min(nearest, attempt.retryAt);
    }
    // Check each dead link's replacement when its first byte is due.
    for (const attempt of attempts.values()) {
      if (attempt.phase !== 'attached' || attempt.reconnect !== 'dead' || !attempt.ptyId) continue;
      if (linkAnswered(attempt.ptyId) || linkDead(attempt.ptyId)) continue;
      nearest = Math.min(nearest, attempt.attachedAt + reconnectAnswer + 50);
    }
    if (nearest < Number.POSITIVE_INFINITY) schedule(nearest - now);
  };

  const unsubscribe = useStore.subscribe(wake);
  /* A link marked dead or answering changes nothing in the store, so its news wakes the pump directly. */
  const unsubscribeHealth = onLinkHealthChange(wake);
  /* A host that answers again after an outage changes nothing in the store either. */
  const unsubscribeReturn = onHostReturn(wake);
  wake();

  return () => {
    stopped = true;
    attachIsOwed = false;
    if (timer) window.clearTimeout(timer);
    timer = 0;
    unsubscribeHealth();
    unsubscribeReturn();
    for (const [paneId, attempt] of attempts) {
      attempt.stopExit?.();
      if (attempt.reconnect) stopReconnectRetry(paneId);
    }
    attempts.clear();
    unsubscribe();
  };
}
