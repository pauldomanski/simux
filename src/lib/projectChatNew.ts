

import { useEffect, useSyncExternalStore } from 'react';
import { useStore } from '../store/useStore';
import type { Project } from '../types/estate';
import type { AttentionMarker } from './laneIntel';
import { laneAttention } from './attention';
import { hostKey } from './presence';
import { projectChatOf, subscribeChats } from './projectChatPlace';
import { cacheLoaded, cacheReady, cacheStore, type CacheStore } from './cacheFiles';

/** How long after a turn ends the CLI raises its idle notification (idle_prompt, messageIdleNotifThresholdMs). */
export const IDLE_NOTICE_MS = 60_000;

/** How much later than his last look a turn must have ended to be new, for the two machines' clocks and the CLI's own
 *  timer; see the head of this file for what a clock outside it gets wrong. */
export const CLOCK_MARGIN_MS = 10_000;

/** While the same Lead only stays in front, how often an attention change stamps `seen` at most. */
export const SEEN_STAMP_EVERY_MS = 30_000;

/** How many Leads the memory keeps; the ones he had in front longest ago go first. */
export const PROJECT_CHAT_SEEN_MAX = 500;

/** One Lead's memory. Every time is in milliseconds since the epoch. */
export interface LeadChatSeen {
  /** This Mac's clock: the last moment the Lead's chat was in front (or when it was first met). */
  seen: number;
  /** The Lead's host's clock: the estimated end of the newest finished turn met, or null. */
  latch: number | null;
  /** The Lead's host's clock: the newest finished turn that stood while the chat was in front, or null. */
  seenLatch: number | null;
}

/** Every Lead's memory, by the Lead's agent id. */
export type ProjectChatSeen = Readonly<Record<string, LeadChatSeen>>;

/** What one Lead's lane says now, and whether its chat is in front. */
export interface LeadReading {
  lead: string;
  marker: Pick<AttentionMarker, 'asking' | 'askKind' | 'since'> | null;
  inFront: boolean;
}

/** WHAT A ROUND IS: `front` when the lane in front changed (coming in front or leaving) or the file was just read, and
 *  `attention` when only the attention snapshot (or the list of project chats) moved. */
export type RoundCause = 'front' | 'attention';

/** The end of the finished turn this marker stands for, on the host's clock in ms, or null for any other marker. */
export function finishedTurnEnd(marker: LeadReading['marker']): number | null {
  if (marker === null || marker.asking !== true || marker.askKind !== 'idle') return null;
  const since = marker.since;
  if (typeof since !== 'number' || !Number.isFinite(since) || since <= 0) return null;
  return since * 1000 - IDLE_NOTICE_MS;
}

/** One Lead's memory after one reading at `now` (this Mac's clock), in a round of this cause. THE SAME OBJECT when
 *  nothing moved. */
export function stepLead(
  prev: LeadChatSeen | undefined, reading: Omit<LeadReading, 'lead'>, now: number, cause: RoundCause,
): LeadChatSeen {
  const end = finishedTurnEnd(reading.marker);
  /* FIRST MEETING: seen now, and a finished turn already standing is one he is not told about. */
  if (prev === undefined) return { seen: now, latch: end, seenLatch: end };
  const latch = end !== null && (prev.latch === null || end > prev.latch) ? end : prev.latch;
  let seen = prev.seen;
  let seenLatch = prev.seenLatch;
  if (reading.inFront) {
    /* Exactly as it comes in front or leaves, and whenever a finished turn lands while it is in front; otherwise at most
     * once every SEEN_STAMP_EVERY_MS. The leave round always stamps, so a turn he watched end is never new (trap a). */
    const stamp = cause === 'front' || latch !== prev.latch || now - prev.seen >= SEEN_STAMP_EVERY_MS;
    if (stamp && now > seen) seen = now;
    if (latch !== null && (seenLatch === null || latch > seenLatch)) seenLatch = latch;
  }
  if (latch === prev.latch && seen === prev.seen && seenLatch === prev.seenLatch) return prev;
  return { seen, latch, seenLatch };
}

/** Every Lead's memory after one round of readings. THE SAME OBJECT when nothing moved; bounded by
 *  {@link PROJECT_CHAT_SEEN_MAX}. A Lead not read this round keeps its memory. */
export function stepProjectChatSeen(
  memory: ProjectChatSeen, readings: readonly LeadReading[], now: number, cause: RoundCause,
): ProjectChatSeen {
  let next: Record<string, LeadChatSeen> | null = null;
  for (const reading of readings) {
    const held = next ?? memory;
    const was = Object.prototype.hasOwnProperty.call(held, reading.lead) ? held[reading.lead] : undefined;
    const step = stepLead(was, reading, now, cause);
    if (step === was) continue;
    if (next === null) next = { ...memory };
    next[reading.lead] = step;
  }
  if (next === null) return memory;
  const ids = Object.keys(next);
  if (ids.length <= PROJECT_CHAT_SEEN_MAX) return next;
  const kept: Record<string, LeadChatSeen> = {};
  for (const id of ids.sort((a, b) => next![b]!.seen - next![a]!.seen).slice(0, PROJECT_CHAT_SEEN_MAX)) kept[id] = next[id]!;
  return kept;
}

/** Has this Lead's chat something new he has not seen? */
export function chatHasNew(entry: LeadChatSeen | undefined): boolean {
  if (entry === undefined || entry.latch === null) return false;
  if (entry.seenLatch !== null && entry.latch <= entry.seenLatch) return false;
  return entry.latch > entry.seen + CLOCK_MARGIN_MS;
}

/* ---- KEPT ACROSS A RELAUNCH ---------------------------------------------------------------------------------------- */

export const PROJECT_CHAT_SEEN_KEY = 'dmux.projectChat.seen.v1';
/** In the app the memory lives in this file under the app's own folder (lib/cacheFiles), never in page storage. */
export const PROJECT_CHAT_SEEN_FILE = 'project-chat-seen.json';

function storage(): CacheStore | null {
  try {
    return cacheStore(PROJECT_CHAT_SEEN_KEY, PROJECT_CHAT_SEEN_FILE);
  } catch {
    return null;
  }
}

const time = (raw: unknown): number | null => (typeof raw === 'number' && Number.isFinite(raw) ? raw : null);

/** The memory as the last run kept it, or empty. A damaged entry is dropped, which reads as a Lead never met: seeded as
 *  seen, so it errs toward a dot that stays dark for an old turn, never one that will not go out. */
export function loadProjectChatSeen(): ProjectChatSeen {
  const store = storage();
  if (!store) return {};
  try {
    const raw = store.getItem(PROJECT_CHAT_SEEN_KEY);
    if (raw === null) return {};
    const body: unknown = JSON.parse(raw);
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return {};
    const leads = (body as { v?: unknown; leads?: unknown }).leads;
    if ((body as { v?: unknown }).v !== 1 || leads === null || typeof leads !== 'object' || Array.isArray(leads)) return {};
    const out: Record<string, LeadChatSeen> = {};
    for (const [id, entry] of Object.entries(leads as Record<string, unknown>)) {
      if (entry === null || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      const seen = time(e.seen);
      if (seen === null) continue;
      out[id] = { seen, latch: time(e.latch), seenLatch: time(e.seenLatch) };
    }
    return out;
  } catch {
    return {};
  }
}

let lastText: string | null = null;

/** Keep the memory for the next launch. Never before the file is read (see the head of this file). */
export function saveProjectChatSeen(memory: ProjectChatSeen): void {
  const store = storage();
  if (!store || !cacheLoaded(PROJECT_CHAT_SEEN_KEY, PROJECT_CHAT_SEEN_FILE)) return;
  try {
    const text = JSON.stringify({ v: 1, leads: memory });
    if (text === lastText) return;
    store.setItem(PROJECT_CHAT_SEEN_KEY, text);
    lastText = text;
  } catch {
    /* The session's memory still holds. */
  }
}

/** Resolves when the memory can be read: at once in a browser, after the file is read in the app. */
export function projectChatSeenReady(): Promise<void> {
  return cacheReady(PROJECT_CHAT_SEEN_KEY, PROJECT_CHAT_SEEN_FILE);
}

/* ---- THE ONE MEMORY OF THIS RUN, AND WHAT THE LEFT SIDE READS ------------------------------------------------------ */

const NONE: ReadonlySet<string> = new Set();
/** Null until the file has been read. */
let memory: ProjectChatSeen | null = null;
/** The projects whose chat has something new, by project id. */
let fresh: ReadonlySet<string> = NONE;
const listeners = new Set<() => void>();

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/**
 * ONE ROUND: read every project's Lead's marker from the attention snapshot, step the memory, keep it, and say which
 * projects have something new. `inFront` holds the lane in front, and on the round it changes the lane that just left
 * (its last moment in front is now); `cause` says what the round is ({@link RoundCause}). Nothing happens before the
 * file is read, and the first round after it is read stamps as a `front` round whatever called it.
 */
export function trackProjectChatNew(
  projects: readonly Project[], inFront: ReadonlySet<string>, cause: RoundCause, now: number = Date.now(),
): void {
  let round = cause;
  if (memory === null) {
    if (!cacheLoaded(PROJECT_CHAT_SEEN_KEY, PROJECT_CHAT_SEEN_FILE)) return;
    memory = loadProjectChatSeen();
    round = 'front';
  }
  const readings: LeadReading[] = [];
  const leads: Array<[projectId: string, lead: string]> = [];
  for (const project of projects) {
    const chat = projectChatOf(project.id);
    if (chat === null) continue;
    const lead = project.agents.find((a) => a.id === chat.lead);
    if (lead === undefined) continue;
    leads.push([project.id, chat.lead]);
    readings.push({ lead: chat.lead, marker: laneAttention(lead.workspace, hostKey(project)), inFront: inFront.has(chat.lead) });
  }
  const next = stepProjectChatSeen(memory, readings, now, round);
  if (next !== memory) {
    memory = next;
    saveProjectChatSeen(next);
  }
  const kept = memory;
  const lit = new Set(leads.filter(([, lead]) => chatHasNew(kept[lead])).map(([projectId]) => projectId));
  if (sameSet(lit, fresh)) return;
  fresh = lit.size === 0 ? NONE : lit;
  listeners.forEach((fn) => fn());
}

/** The projects whose chat has something new, by project id: the same set while nothing moved. */
export function projectsWithNewChat(): ReadonlySet<string> {
  return fresh;
}

/** THE PROJECTS WHOSE CHAT HAS SOMETHING NEW, read by the left side (components/rail/EstateRail). */
export function useProjectChatNew(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, projectsWithNewChat, projectsWithNewChat);
}

/**
 * THE TRACKER, mounted once at the app level beside lib/projectChatLive (App.tsx), not by the rail: the rail is not
 * drawn while it is hidden or the window is narrow, and a tracker that stopped with it would miss him leaving a Lead's
 * chat and light a turn he read. A round runs when the lane in front changes, when the attention snapshot moves, when
 * the project chats change, and once the file has been read.
 */
export function useProjectChatNewTracker(): void {
  useEffect(() => {
    let live = true;
    const round = (cause: RoundCause, left?: string) => {
      const s = useStore.getState();
      const front = new Set<string>([s.agent]);
      if (left !== undefined && left !== '') front.add(left);
      trackProjectChatNew(s.projects, front, cause);
    };
    round('front');
    void projectChatSeenReady().then(() => { if (live) round('front'); });
    const stopStore = useStore.subscribe((s, prev) => {
      if (s.agent !== prev.agent) round('front', prev.agent);
      else if (s.attentionVersion !== prev.attentionVersion) round('attention');
    });
    const stopChats = subscribeChats(() => round('attention'));
    return () => {
      live = false;
      stopStore();
      stopChats();
    };
  }, []);
}

/** Forget this run's memory, as a relaunch does, for a test. The kept file or page storage stays. */
export function resetProjectChatNewForTest(): void {
  memory = null;
  fresh = NONE;
  lastText = null;
  listeners.forEach((fn) => fn());
}

/** This run's memory, for a test. */
export function projectChatSeenForTest(): ProjectChatSeen | null {
  return memory;
}
