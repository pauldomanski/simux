

import { useSyncExternalStore } from 'react';
import type { Agent, Project } from '../../types/estate';
import { presenceOf, useStore } from '../../store/useStore';
import { agentAccount, agentAsking, laneAttention } from '../../lib/attention';
import { ACCOUNT_TROUBLE_SAID } from '../../lib/accountTrouble';
import { HQ_WORDS } from '../../lib/hq';
import { hostKey } from '../../lib/presence';
import { isAssistantSeat } from '../../lib/assistantSeat';
import type { LaneNamer } from '../../lib/laneNames';
import type { LaneMapFeed } from '../../lib/laneMap';
import { laneChatRead, onLaneChat } from '../../lib/laneChatFollow';
import type { LaneChatModel } from '../../lib/laneChat';
import { heldLaneTranscript, laneWorkExtrasFor, onLaneWorkChange } from '../../lib/laneWork';
import { laneWaitFor, laneWaitLine, laneWaitShown, onLaneWaitChange } from '../../lib/waitingOnLane';
import { crewLine } from '../../lib/projectChat';
import { liveLine, WORKING_ON_IT } from '../../lib/liveLine';
import { runningWork } from '../../lib/glance';
import { laneJobsOf } from '../../lib/laneIntel';
import { laneJobsLine } from '../../lib/laneJobsPill';
import { presentForReading, provenWorkOf, seatReading } from '../../lib/seatReading';
import { onSubagentListChange, subagentListFor, subagentListVersion } from '../../lib/subagentList';
import type { RailNote } from '../rail/railNotes';
import { bothMark, oneDot, type OneDotTone } from '../rail/oneDot';
import { dayTime } from '../simple/chatTime';

/** How one agent stands: at work, waiting on another agent, held up by its account, or at rest. */
export type HqState = 'working' | 'waiting' | 'trouble' | 'resting';

/** One agent's reading. */
export interface HqAgentRead {
  agent: Agent;
  /** Its SIMUX name (lib/laneNames). */
  name: string;
  state: HqState;
  /** The left side's one mark (null: none), and the both mark with it. */
  tone: OneDotTone | null;
  both: boolean;
  /** The line under or beside the name, in the lane's own words. */
  line: string;
  /** At rest with nothing for him: drawn quieter, and folded into a tile's foot when the wall is short of room. */
  quiet: boolean;
}

/** The plain words with their last full stop taken off, for a line that stands alone in a row. */
function bare(words: string): string {
  return words.replace(/\.\s*$/, '');
}

/** THE CHAT THIS MAC HOLDS OF A LANE, read without following it (lib/laneChatFollow `laneChatRead`; lib/chatWarm keeps
 *  the lanes at work, waiting or asking read ahead). Null for a lane with no chat or none held. */
export function heldModel(host: string, agent: Pick<Agent, 'runtime' | 'workspace'>): LaneChatModel | null {
  if (agent.runtime !== 'Claude Code') return null;
  const named = laneWorkExtrasFor(host, agent.workspace)?.transcript ?? heldLaneTranscript(host, agent.workspace);
  if (named === null || named === undefined) return null;
  const read = laneChatRead(host, named);
  return read.kind === 'ready' ? read.model : null;
}

/** The agents a surface draws for a project: its live lanes in the left side's order, never Assistant (she lives bottom left),
 *  never a lane he chose to hide from the left side. */
export function liveAgentsOf(project: Project, laneMap?: LaneMapFeed, shown?: Readonly<Record<string, string>>): Agent[] {
  return project.agents.filter((a) => !a.archived && !isAssistantSeat(project, a, laneMap) && shown?.[a.id] !== 'hidden');
}

/** ONE AGENT'S READING, from the readings the left side's row draws from and the chat model handed in. */
export function readAgent(
  project: Project, agent: Agent, note: RailNote | undefined, namer: LaneNamer, seats: readonly Agent[], now: number,
  model: LaneChatModel | null,
): HqAgentRead {
  const s = useStore.getState();
  const host = hostKey(project);
  const name = namer.name(agent.workspace, agent.name, host);
  const asking = agentAsking(agent.id);
  const present = presentForReading(presenceOf(s, project, agent));
  const work = provenWorkOf(s.subagentsFeed[host], agent.workspace, subagentListFor(host, agent.workspace), now).total;
  const status = seatReading(agent.status, { asking, present, provenWork: work });
  const working = present && status === 'working';
  const account = agentAccount(agent.id);
  const n = Math.max(note?.n ?? 0, asking ? 1 : 0);
  const question = n > 0 && (asking || note?.question === true);
  const tone = oneDot({ fault: false, account: account !== null, question, read: n > 0, working });
  const both = bothMark(tone, working);
  const crew = crewLine(model, working);
  const written = present && !working ? laneWaitFor(host, agent.workspace) : null;
  const waits = present && !working && (crew.tone === 'waiting' || written !== null);
  const waitWords = crew.tone === 'waiting' && crew.words !== null ? crew.words
    : written !== null ? laneWaitLine(laneWaitShown(written, seats, namer)) : null;
  const state: HqState = account !== null ? 'trouble' : working ? 'working' : waits ? 'waiting' : 'resting';
  let line: string;
  if (account !== null) line = bare(ACCOUNT_TROUBLE_SAID[account]);
  else if (working) {
    const live = liveLine(true, model, runningWork(s.subagentsFeed, host, agent.workspace, now)?.label ?? null,
      laneJobsLine(laneJobsOf(s.subagentsFeed[host], agent.workspace, now)));
    line = crew.words ?? live?.words ?? WORKING_ON_IT;
  } else if (waits && waitWords !== null) line = waitWords;
  else if (tone === 'question') line = HQ_WORDS.asksHim;
  else if (tone === 'read') line = HQ_WORDS.forHim;
  else {
    const marker = laneAttention(agent.workspace, host);
    const since = marker !== null && !marker.asking && marker.since !== null ? dayTime(marker.since * 1000) : null;
    line = HQ_WORDS.restingSince(since);
  }
  return { agent, name, state, tone, both, line, quiet: state === 'resting' && tone === null };
}

/** How a list of readings stands, counted. */
export function countStates(reads: readonly HqAgentRead[]): { working: number; waiting: number; trouble: number; resting: number } {
  const count = (st: HqState): number => reads.filter((r) => r.state === st).length;
  return { working: count('working'), waiting: count('waiting'), trouble: count('trouble'), resting: count('resting') };
}

/* ---- WHAT MOVES A READING -----------------------------------------------------------------------------------------
 * The chats this Mac holds, the transcripts the dock names, the waits it reads and the sub-agent lists, as one quiet
 * number: a wake at most every 1.5 s, so a lane writing fast never redraws a wall or a panel at its own pace. The
 * store's own readings (attention, the sweep, presence, the notes) are subscribed by each reader. */
let readingsVersion = 0;
function subscribeReadings(cb: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const wake = (): void => {
    if (timer !== null) return;
    timer = setTimeout(() => { timer = null; readingsVersion += 1; cb(); }, 1500);
  };
  const offs = [onLaneChat(wake), onLaneWorkChange(wake), onLaneWaitChange(wake), onSubagentListChange(wake)];
  return () => {
    if (timer !== null) clearTimeout(timer);
    offs.forEach((off) => off());
  };
}
const readReadings = (): number => readingsVersion + subagentListVersion();

/** The readings' quiet version, for a memo that reads agents (./HqView, ../projectChat/AgentsPanel). */
export function useReadingsVersion(): number {
  return useSyncExternalStore(subscribeReadings, readReadings, readReadings);
}
