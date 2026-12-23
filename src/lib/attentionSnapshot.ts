/* The indexed attention reading.
 *
 * A feed write or pane scan used to make every reader repeat the same walk:
 * find the seat in the projects tree, find its session, scan its panes, then
 * do it again for the next row. This module folds every host feed, then pays
 * for the project and session inputs once. The session table and project tree
 * each get one linear pass, and every surface reads the resulting maps.
 */

import { chromeAsksOperator, statuslineSeat } from './chrome';
import {
  markerOnLimitChooser, scanAccountTrouble, type AccountTrouble,
} from './accountTrouble';
import {
  ATTENTION_READ_MAX_AGE_MS,
  INTEL_REFRESH_MS,
  type AttentionFeed,
  type AttentionFeedsByHost,
  type AttentionMarker,
} from './laneIntel';
import { hostKey, type HostKey } from './presence';
import { laneKey } from './lanes';
import { paneScan, paneScanAt } from './veil';
import { laneNamer, type LaneNamer } from './laneNames';
import { paneTerminalTarget, type Project, type Session } from '../types/estate';
import { isAssistantLane } from './assistantLane';
import { laneForSeat, type LaneMapFeed } from './laneMap';
import { laneSleepWord } from './laneRestart';
import { ESTATE_HOST } from './seats';

/** The word the estate's sleeper screen paints where a live agent paints its account (lane-sleeper.sh). */
export const SLEEPER_SEAT_WORD = 'asleep';

export interface AskingSeat {
  agentId: string;
  name: string;
  projectId: string;
  host: HostKey;
  lane: string;
  marker: AttentionMarker | null;
  ptyId: string | null;
}

/** One seat whose account holds it up (lib/accountTrouble): what the stage's slim red line and the rail read. */
export interface AccountSeat {
  agentId: string;
  projectId: string;
  host: HostKey;
  lane: string;
  account: AccountTrouble;
  /** The seat or its project is archived: still drawn red on its row, never counted for the stage's line. */
  archived: boolean;
}

export interface SeatAttentionReading {
  asking: boolean;
  marker: AttentionMarker | null;
  askingPane: string | null;
  /** What is wrong with the seat's account, or null (lib/accountTrouble). Never folded into `asking`: the usage limit
   *  chooser is no question for him, so it raises no yellow, no banner row and no Dock signal. */
  account: AccountTrouble | null;
}

interface SessionReading {
  askingPane: string | null;
  fresh: boolean;
  /** The first account trouble a pane of this session proves on its own screen. */
  account: AccountTrouble | null;
  /** The account words the session's panes print in their statuslines. */
  seatWords: { word: string | null; laneScanAt: number | null }[];
}

export interface AttentionSnapshot {
  bySeat: ReadonlyMap<string, SeatAttentionReading>;
  byLane: ReadonlyMap<string, AttentionMarker>;
  asking: readonly AskingSeat[];
  /** Every seat with account trouble, in rail order. */
  accounts: readonly AccountSeat[];
}

const EMPTY: AttentionSnapshot = {
  bySeat: new Map(),
  byLane: new Map(),
  asking: [],
  accounts: [],
};

let current = EMPTY;
let walkProbe: ((part: 'sessions' | 'projects') => void) | null = null;

/** The current indexed reading. Its owner refreshes it when an input moves. */
export function attentionSnapshot(): AttentionSnapshot {
  return current;
}

function markerFor(feed: AttentionFeed, lane: string, now: number): AttentionMarker | null {
  if (feed.kind !== 'read') return null;
  if (now - feed.readAt > ATTENTION_READ_MAX_AGE_MS) return null;
  const read = feed.lanes[lane];
  if (!read || read.kind !== 'read') return null;
  if (read.source === 'scan') {
    if (read.at === null) return null;
    if (feed.readAt - read.at * 1000 > ATTENTION_READ_MAX_AGE_MS) return null;
  }
  return read;
}

function scanSessions(
  sessions: Readonly<Record<string, Session>>,
  now: number,
): Map<string, SessionReading> {
  walkProbe?.('sessions');
  const out = new Map<string, SessionReading>();
  for (const [agentId, session] of Object.entries(sessions)) {
    let askingPane: string | null = null;
    let fresh = false;
    let account: AccountTrouble | null = null;
    const seatWords: SessionReading['seatWords'] = [];
    for (const tab of session.tabs) {
      for (const pane of tab.panes) {
        if (!pane.ptyId) continue;
        const scan = paneScan(pane.ptyId);
        if (askingPane === null && chromeAsksOperator(scan)) {
          askingPane = pane.ptyId;
        }
        if (account === null) account = scanAccountTrouble(scan);
        const word = statuslineSeat(scan?.statusline ?? null);
        const at = paneScanAt(pane.ptyId);
        if (scan !== null) seatWords.push({ word, laneScanAt: paneTerminalTarget(pane) === 'lane' ? at : null });
        if (at !== null && now - at <= INTEL_REFRESH_MS) fresh = true;
      }
    }
    out.set(agentId, { askingPane, fresh, account, seatWords });
  }
  return out;
}

function sameMarker(a: AttentionMarker | null, b: AttentionMarker | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return a.lane === b.lane
    && a.pid === b.pid
    && a.asking === b.asking
    && a.askKind === b.askKind
    && a.since === b.since
    && a.at === b.at
    && a.seq === b.seq
    && a.source === b.source
    && a.evidence === b.evidence;
}

function sameReading(a: SeatAttentionReading, b: SeatAttentionReading): boolean {
  return a.asking === b.asking
    && a.askingPane === b.askingPane
    && a.account === b.account
    && sameMarker(a.marker, b.marker);
}

function sameAccountSeat(a: AccountSeat, b: AccountSeat): boolean {
  return a.agentId === b.agentId && a.projectId === b.projectId && a.host === b.host && a.lane === b.lane
    && a.account === b.account && a.archived === b.archived;
}

function sameSeat(a: AskingSeat, b: AskingSeat): boolean {
  return a.agentId === b.agentId
    && a.name === b.name
    && a.projectId === b.projectId
    && a.host === b.host
    && a.lane === b.lane
    && a.ptyId === b.ptyId
    && sameMarker(a.marker, b.marker);
}

function sameSnapshot(a: AttentionSnapshot, b: AttentionSnapshot): boolean {
  if (a.bySeat.size !== b.bySeat.size || a.byLane.size !== b.byLane.size) return false;
  if (a.asking.length !== b.asking.length || a.accounts.length !== b.accounts.length) return false;
  for (const [id, reading] of a.bySeat) {
    const other = b.bySeat.get(id);
    if (!other || !sameReading(reading, other)) return false;
  }
  for (const [lane, marker] of a.byLane) {
    if (!sameMarker(marker, b.byLane.get(lane) ?? null)) return false;
  }
  return a.asking.every((seat, index) => sameSeat(seat, b.asking[index]))
    && a.accounts.every((seat, index) => sameAccountSeat(seat, b.accounts[index]));
}

// Opening Assistant acknowledges this ask, not the lane's future asks. A sweep changes at and seq even when the question
// stays the same, so neither belongs to its identity. A confirmed end rearms an identical question.
const seenAssistantAsks = new Map<string, Set<string>>();
interface AssistantAskEpisode { marker: string | null; scan: string | null; key: string }
const assistantEpisodes = new Map<string, AssistantAskEpisode>();
let assistantAskNumber = 0;
const assistantSessions = new Map<string, { session: string; pid: number | null }>();

/** A missing marker does not start a new session. A first hook joins an already visible scan. */
function assistantSessionFor(host: string, agent: string, marker: AttentionMarker | null): string {
  const seat = JSON.stringify([host, agent]);
  const old = assistantSessions.get(seat);
  const pid = marker?.pid ?? old?.pid ?? null;
  const session = JSON.stringify([host, pid ?? agent]);
  if (old !== undefined && old.session !== session && old.pid === null) {
    const episode = assistantEpisodes.get(old.session);
    const seen = seenAssistantAsks.get(old.session);
    if (episode !== undefined && !assistantEpisodes.has(session)) assistantEpisodes.set(session, episode);
    if (seen !== undefined) seenAssistantAsks.set(session, new Set([...(seenAssistantAsks.get(session) ?? []), ...seen]));
    assistantEpisodes.delete(old.session);
    seenAssistantAsks.delete(old.session);
  }
  assistantSessions.set(seat, { session, pid });
  return session;
}

/** Late metadata joins the same ask. A changed marker or a new scan-only question starts another. */
function assistantAskIdentity(session: string, marker: AttentionMarker | null, pane: string | null): string {
  const markerKey = marker?.asking ? JSON.stringify([marker.since, marker.askKind, marker.evidence]) : null;
  const scan = pane === null ? null : paneScan(pane);
  const scanKey = scan === null ? null
    : JSON.stringify([scan.dialogLines ?? [], (scan.choices ?? []).map(({ n, label }) => [n, label])]);
  const old = assistantEpisodes.get(session);
  const changed = old === undefined
    || (markerKey !== null && old.marker !== null && markerKey !== old.marker)
    || ((markerKey === null || old.marker === null) && scanKey !== null && old.scan !== null && scanKey !== old.scan);
  const next: AssistantAskEpisode = changed
    ? { marker: markerKey, scan: scanKey, key: String(++assistantAskNumber) }
    : { marker: markerKey ?? old.marker, scan: scanKey ?? old.scan, key: old.key };
  if (changed) seenAssistantAsks.delete(session);
  assistantEpisodes.set(session, next);
  return next.key;
}

export function resetAssistantAskMemoryForTest(): void {
  seenAssistantAsks.clear();
  assistantEpisodes.clear();
  assistantSessions.clear();
  assistantAskNumber = 0;
}

/** Rebuild once from all attention inputs and report whether its answer moved. */
export function refreshAttentionSnapshot(
  projects: readonly Project[],
  sessions: Readonly<Record<string, Session>>,
  feeds: AttentionFeedsByHost,
  now = Date.now(),
  namer: LaneNamer = laneNamer(),
  assistantChat: { openHost: string | null; map?: LaneMapFeed } = { openHost: null },
): boolean {
  const sessionReadings = scanSessions(sessions, now);
  const byLane = new Map<string, AttentionMarker>();
  for (const [host, feed] of Object.entries(feeds)) {
    if (feed.kind === 'read' && now - feed.readAt <= ATTENTION_READ_MAX_AGE_MS) {
      for (const lane of Object.keys(feed.lanes)) {
        const marker = markerFor(feed, lane, now);
        if (marker !== null) byLane.set(laneKey(host, lane), marker);
      }
    }
  }

  walkProbe?.('projects');
  const bySeat = new Map<string, SeatAttentionReading>();
  const asking: AskingSeat[] = [];
  const assistantAsks = new Set<string>();
  const assistantActive = new Set<string>();
  const assistantEnded = new Set<string>();
  const accounts: AccountSeat[] = [];
  for (const project of projects) {
    const host = hostKey(project);
    for (const agent of project.agents) {
      const scan = sessionReadings.get(agent.id);
      const lane = assistantChat.map === undefined ? agent.workspace : laneForSeat(assistantChat.map, project, agent);
      const assistant = isAssistantLane(agent.workspace) || isAssistantLane(lane);
      const mapped = assistant ? lane : agent.workspace;
      const marker = byLane.get(laneKey(host, mapped)) ?? byLane.get(laneKey(host, agent.workspace)) ?? null;
      /* A MARKER STANDING ON THE LIMIT CHOOSER IS ACCOUNT TROUBLE, NOT A QUESTION (lib/accountTrouble): the estate
       * scanner marks a standing chooser `question` and writes its rows as the evidence, so a lane this app has not
       * painted is read by those rows. The fresh look of the seat's own pane vetoes it exactly as it vetoes a question. */
      const markerLimit = markerOnLimitChooser(marker);
      const markerAsking = marker !== null && marker.asking && marker.askKind !== 'idle' && !markerLimit;
      const askingPane = scan?.askingPane ?? null;
      let isAsking = askingPane !== null || (markerAsking && !scan?.fresh);
      const assistantSession = assistant ? assistantSessionFor(host, agent.id, marker) : '';
      const assistantAsk = assistant && isAsking ? assistantAskIdentity(assistantSession, marker, askingPane) : '';
      if (assistant) {
        if (isAsking) assistantActive.add(assistantSession);
        else if ((marker !== null && !markerAsking) || scan?.fresh) assistantEnded.add(assistantSession);
        if (isAsking && assistantChat.openHost === host) {
          const seen = seenAssistantAsks.get(assistantSession) ?? new Set<string>();
          seen.add(assistantAsk);
          seenAssistantAsks.set(assistantSession, seen);
        }
        if (isAsking && seenAssistantAsks.get(assistantSession)?.has(assistantAsk)) isAsking = false;
      }
      

      const registerLane = host === ESTATE_HOST && agent.runtime === 'Claude Code' ? lane : null;
      const sleeps = laneSleepWord(host, mapped)?.state === 'asleep'
        || (registerLane !== null && registerLane !== mapped && laneSleepWord(host, registerLane)?.state === 'asleep')
        || scan?.seatWords.some(({ word }) => word === SLEEPER_SEAT_WORD);
      const account: AccountTrouble | null = sleeps ? null : scan?.account
        ?? (markerLimit && !scan?.fresh ? 'usage' : null);
      const reading = { asking: isAsking, marker, askingPane, account };
      bySeat.set(agent.id, reading);
      if (account !== null) {
        accounts.push({
          agentId: agent.id,
          projectId: project.id,
          host,
          lane: agent.workspace,
          account,
          archived: agent.archived === true || project.archived === true,
        });
      }
      if (isAsking) {
        const askKey = `${assistantSession}:${assistantAsk}`;
        if (assistant && assistantAsks.has(askKey)) continue;
        if (assistant) assistantAsks.add(askKey);
        asking.push({
          agentId: agent.id,
          name: namer.name(agent.workspace, agent.name, host),
          projectId: project.id,
          host,
          lane: agent.workspace,
          marker,
          ptyId: askingPane,
        });
      }
    }
  }

  for (const session of assistantEnded) if (!assistantActive.has(session)) {
    seenAssistantAsks.delete(session);
    assistantEpisodes.delete(session);
  }
  const next = { bySeat, byLane, asking, accounts };
  if (sameSnapshot(current, next)) return false;
  current = next;
  return true;
}

/** Test seam for proving the two source collections are each walked once. */
export function setAttentionWalkProbeForTest(
  probe: ((part: 'sessions' | 'projects') => void) | null,
): () => void {
  walkProbe = probe;
  return () => { if (walkProbe === probe) walkProbe = null; };
}
