

import { useStore } from '../store/useStore';
import { agentAsking } from './attention';
import { attachBurstRunning } from './attachBurst';
import { isBackground } from './backgroundCadence';
import { chatReadsInFlight, whenReadsIdle } from './chatReads';
import { heldChatsRecent } from './heldChats';
import { laneChatTail, warmLaneChat, type LaneTranscriptRef } from './laneChatFollow';
import { fetchLaneIntel } from './laneIntel';
import { projectHost } from './lanes';
import { heldLaneTranscript, restoreLaneTranscript } from './laneWork';
import { isTauri } from './pty';

/** How often the rail is looked at for lanes to warm. */
export const WARM_LOOK_MS = 5_000;
/** The least time between two warm reads of one lane. */
export const WARM_AGAIN_MS = 15_000;
/** The most lanes one look warms. */
export const WARM_LANES_MAX = 8;
/** How long after the start the first look waits, so the lane in front is read first. */
export const WARM_FIRST_MS = 3_000;
/** A quiet lane is warmed only after this long with no key or press of his (silk build S3). */
export const WARM_QUIET_IDLE_MS = 10_000;
/** Quiet lanes warmed in one look, at most. */
export const WARM_QUIET_PER_LOOK = 1;
/** A lane read that named no transcript is asked again no sooner than this. */
export const WARM_NAME_AGAIN_MS = 5 * 60_000;

/** One lane to warm: its host, its lane, and the transcript the dock named for it. */
export interface WarmLane {
  host: string;
  lane: string;
  ref: LaneTranscriptRef;
}

/** The lanes in his rail to warm now, in rail order: at work, waiting or asking him, named, not in front, not archived,
 *  not warmed within {@link WARM_AGAIN_MS}. */
export function lanesToWarm(now: number, warmedAt: ReadonlyMap<string, number>): WarmLane[] {
  const s = useStore.getState();
  const out: WarmLane[] = [];
  for (const project of s.projects) {
    if (project.archived) continue;
    const host = projectHost(project);
    for (const agent of project.agents) {
      if (out.length >= WARM_LANES_MAX) return out;
      /* Claude and Codex alike (silk build S3): a lane is warmed when its transcript is known, whatever its runtime. */
      if (agent.archived || agent.id === s.agent) continue;
      const active = agent.status === 'working' || agent.status === 'waiting' || agentAsking(agent.id);
      if (!active) continue;
      const ref = heldLaneTranscript(host, agent.workspace);
      if (ref === null) continue;
      const at = warmedAt.get(`${host}\u0000${agent.workspace}`);
      if (at !== undefined && now - at < WARM_AGAIN_MS) continue;
      out.push({ host, lane: agent.workspace, ref });
    }
  }
  return out;
}

/** One quiet lane to warm once: its host and lane, and the transcript the dock named for it, or null when no word of
 *  the dock's has named one yet (the lane read is asked first). */
export interface QuietLane {
  host: string;
  lane: string;
  ref: LaneTranscriptRef | null;
}

/**
 * THE LANES IN HIS RAIL THIS MAC HOLDS NOTHING OF YET (silk build S3, change c), newest activity first: those whose
 * chats lib/heldChats kept most recently, then the rail's order. Not the lane in front, not an archived one, not one at
 * work, waiting or asking him (the first look warms those), not one warmed in this run already (`warmedAt`), not one
 * whose lane read named no transcript within {@link WARM_NAME_AGAIN_MS} (`namedAt`).
 */
export function quietLanesToWarm(
  now: number, warmedAt: ReadonlyMap<string, number>, namedAt: ReadonlyMap<string, number> = new Map(),
): QuietLane[] {
  const s = useStore.getState();
  const rail: QuietLane[] = [];
  for (const project of s.projects) {
    if (project.archived) continue;
    const host = projectHost(project);
    for (const agent of project.agents) {
      if (agent.archived || agent.id === s.agent || !agent.workspace.trim()) continue;
      /* A lane at work, waiting or asking him is the first look's own ({@link lanesToWarm}). */
      if (agent.status === 'working' || agent.status === 'waiting' || agentAsking(agent.id)) continue;
      const k = `${host}\u0000${agent.workspace}`;
      if (warmedAt.has(k)) continue;
      const ref = heldLaneTranscript(host, agent.workspace);
      if (ref !== null && laneChatTail(host, ref) !== null) continue;
      if (ref === null && (namedAt.get(k) ?? -Infinity) > now - WARM_NAME_AGAIN_MS) continue;
      rail.push({ host, lane: agent.workspace, ref });
    }
  }
  const rank = new Map(heldChatsRecent().map((e, i) => [`${e.host}\u0000${e.lane}`, i]));
  return rail
    .map((lane, i) => ({ lane, i, r: rank.get(`${lane.host}\u0000${lane.lane}`) ?? Infinity }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.lane);
}

/** Run `go` once the frame in hand has painted: a press's own frame stays its own. */
function afterPaint(go: () => void): void {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { setTimeout(go, 0); });
  else setTimeout(go, 0);
}

/** The transcript one lane read names (the background block's live session, as the dock reads it), or null. */
export async function laneTranscriptFromIntel(host: string, lane: string): Promise<LaneTranscriptRef | null> {
  const read = await fetchLaneIntel(host, lane);
  const block = read.background?.kind === 'block' ? read.background : null;
  const session = block?.session;
  if (!session || typeof session.transcript !== 'string') return null;
  return {
    configDir: session.configDir, sessionId: session.sessionId, transcript: session.transcript,
    ...(session.previous?.length ? { previous: session.previous } : {}),
  };
}

/**
 * Warm the lanes in his rail with new activity for the life of the window; the answer stops it. `warm` and `idle` are
 * the follower's warm read and the chat reads' idle wait, handed in only by a test; so are `quietFor` (ms since his
 * last key or press), `burst` (the launch's attaches still running) and `name` (a lane's transcript from its lane read).
 */
export function startChatWarm(deps: {
  warm?: (host: string, ref: LaneTranscriptRef) => Promise<boolean>;
  idle?: () => Promise<void>;
  inFlight?: () => number;
  inApp?: boolean;
  quietFor?: () => number;
  burst?: () => boolean;
  name?: (host: string, lane: string) => Promise<LaneTranscriptRef | null>;
} = {}): () => void {
  if (!(deps.inApp ?? isTauri())) return () => undefined;
  const warm = deps.warm ?? warmLaneChat;
  const idle = deps.idle ?? whenReadsIdle;
  const inFlight = deps.inFlight ?? chatReadsInFlight;
  const burst = deps.burst ?? (() => attachBurstRunning());
  const name = deps.name ?? laneTranscriptFromIntel;
  /* HIS LAST KEY OR PRESS, for the quiet lanes' idle (silk build S3): heard on the window, read only. */
  let lastInput = Date.now();
  const heard = (): void => { lastInput = Date.now(); };
  const listening = deps.quietFor === undefined && typeof window !== 'undefined';
  if (listening) {
    window.addEventListener('pointerdown', heard, { capture: true, passive: true });
    window.addEventListener('keydown', heard, { capture: true, passive: true });
  }
  const quietFor = deps.quietFor ?? (() => Date.now() - lastInput);
  const warmedAt = new Map<string, number>();
  /** Quiet lanes warmed once this run, and lanes whose lane read named no transcript, with when. */
  const quietWarmed = new Map<string, number>();
  const namedAt = new Map<string, number>();
  let stopped = false;
  let looking = false;
  const look = async (): Promise<void> => {
    if (stopped || looking || isBackground()) return;
    looking = true;
    try {
      for (const one of lanesToWarm(Date.now(), warmedAt)) {
        await idle();
        /* A click of his, or the chat in front, asked in the meantime: it goes first, and this look ends. */
        if (stopped || isBackground() || inFlight() > 0) return;
        if (one.ref !== heldLaneTranscript(one.host, one.lane)) continue;
        warmedAt.set(`${one.host}\u0000${one.lane}`, Date.now());
        try {
          await warm(one.host, one.ref);
        } catch {
          /* A warm read that failed is only a click that waits as it did before. */
        }
      }
      /* THE QUIET LANES, ONE A LOOK AT THE LOWEST PRIORITY (silk build S3, change c). */
      if (stopped || isBackground() || burst() || quietFor() < WARM_QUIET_IDLE_MS) return;
      let taken = 0;
      for (const one of quietLanesToWarm(Date.now(), quietWarmed, namedAt)) {
        if (taken >= WARM_QUIET_PER_LOOK) break;
        await idle();
        if (stopped || isBackground() || inFlight() > 0 || quietFor() < WARM_QUIET_IDLE_MS) return;
        const k = `${one.host}\u0000${one.lane}`;
        /* One lane a look, whatever it costs: its lane read, its warm read, or both. */
        taken += 1;
        let ref = one.ref;
        if (ref === null) {
          try {
            ref = await name(one.host, one.lane);
          } catch {
            ref = null;
          }
          if (ref === null) {
            namedAt.set(k, Date.now());
            continue;
          }
          /* Held as a copy from disk is held: the dock's own word, when it comes, wins. */
          restoreLaneTranscript(one.host, one.lane, ref);
          ref = heldLaneTranscript(one.host, one.lane) ?? ref;
        }
        quietWarmed.set(k, Date.now());
        try {
          await warm(one.host, ref);
        } catch {
          /* A warm read that failed: the lane is looked at again by its next press, as before. */
          quietWarmed.delete(k);
        }
      }
    } finally {
      looking = false;
    }
  };
  const first = setTimeout(() => { void look(); }, WARM_FIRST_MS);
  const timer = setInterval(() => { void look(); }, WARM_LOOK_MS);
  /* THE ONE TRIP LEAVES AT HIS PRESS (silk build S3, change a): a lane he presses whose chat this Mac holds nothing of
   * starts its first read the frame after the press paints, not once its chat has mounted behind the press's deferred
   * render, so the reply is under way while the stage draws. One read, the chat's own (lib/laneChatFollow
   * `warmLaneChat`); the chat that mounts reads the same follower. */
  let pressed = useStore.getState().agent;
  const offPress = useStore.subscribe((st) => {
    if (st.agent === pressed) return;
    pressed = st.agent;
    if (stopped || st.agent === '') return;
    for (const project of st.projects) {
      const agent = project.agents.find((a) => a.id === st.agent);
      if (agent === undefined) continue;
      const host = projectHost(project);
      const ref = heldLaneTranscript(host, agent.workspace);
      if (ref === null || laneChatTail(host, ref) !== null) return;
      afterPaint(() => {
        if (stopped || useStore.getState().agent !== agent.id) return;
        void warm(host, ref).catch(() => undefined);
      });
      return;
    }
  });
  return () => {
    stopped = true;
    offPress();
    clearTimeout(first);
    clearInterval(timer);
    if (listening) {
      window.removeEventListener('pointerdown', heard, { capture: true });
      window.removeEventListener('keydown', heard, { capture: true });
    }
  };
}
