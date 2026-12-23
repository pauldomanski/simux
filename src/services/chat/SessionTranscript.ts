/* The session follower.
 *
 * A DMUX turn is one writer of a CLI session, not the owner of that session.
 * The CLI transcript is the shared append only record, so this reader projects
 * completed turns written by a loop or another process into the same thread.
 * It reads one bounded range at a time and maps tool calls through the seat
 * adapter's safe narration. User rows and raw tool results are never blocks.
 */

import { chatWorkspaceFor, projectLane } from '../../lib/lanes';
import { fetchSeatUsage } from '../../lib/seats';
import {
  readTranscriptTail,
  sessionTranscriptPath,
  type TranscriptTail,
} from '../../lib/transcriptTail';
import { splitFences } from '../../lib/fences';
import type {
  ChatContentBlock, ChatLoopProof, ChatMessage, ChatThread,
} from '../../types/chat';
import type { Project } from '../../types/estate';
import { providerRunRefFrom } from '../../types/providers';
import { selectTurnProjection, useChatStore } from '../../store/useChatStore';
import { seatRunRef, seatToolEvent } from '../providers/SeatAdapter';
import {
  providerEventsForSeatTranscript,
  SeatTranscriptProjector,
} from '../providers/SeatTranscriptProjector';
import { appendLoopProof, appendMessage, loadWindow } from './ChatService';
import { foldProviderEventBlocks } from './ProviderEventBlocks';
import {
  beginReplBurst, endReplBurst, freshReplTrack, noteModelSpoke, noteReplCall, noteReplEvent, noteReplResult,
  type ReplTrack,
} from './replBursts';

interface TranscriptTurn {
  terminalId: string;
  transcriptIds: string[];
  createdAt: string;
  content: ChatContentBlock[];
}

type LoopCandidate = Pick<ChatLoopProof, 'kind' | 'toolId' | 'offset'> & (
  | { kind: 'armed'; toolId: string; offset: number; scheduledFor: number }
  | { kind: 'stopped'; toolId: string; offset: number; cancelledWakeups: number }
  | { kind: 'fired'; toolId: string; offset: number }
);

interface TranscriptLine {
  text: string;
  offset: number;
}

export type SessionLoopControl = 'none' | 'queued' | 'removed' | 'called' | 'stopped';

interface LoopControl {
  session: string;
  nonce: string;
  prompt: string;
}

const controls = new Map<string, LoopControl>();

export function loopStopPrompt(nonce: string): string {
  return `Stop this dynamic session loop now. Call ScheduleWakeup with stop true and prompt ${nonce}. Do nothing else.`;
}

export interface TranscriptScanState {
  anchored: boolean;
  content: ChatContentBlock[];
  transcriptIds: string[];
  projector: SeatTranscriptProjector;
  terminal: boolean;
  createdAt: string;
  loop: LoopCandidate | null;
  controlPrompt: string;
  controlNonce: string;
  controlStatus: SessionLoopControl;
  hidden: boolean;
  syntheticOffset: number;
  /** The REPL calls whose own step is drawn until the calls their code made arrive, and the burst being read
   *  ({@link ReplTrack}: each burst takes away only the step of the REPL call it names). */
  repl: ReplTrack<null>;
  /** False when the caller keeps the REPL steps itself (the chat does, across turns); this scan then leaves them alone. */
  trackRepl: boolean;
}

function candidateFrom(proof: ChatLoopProof | null): LoopCandidate | null {
  if (proof === null) return null;
  if (proof.kind === 'armed') return {
    kind: 'armed', toolId: proof.toolId, offset: proof.offset, scheduledFor: proof.scheduledFor,
  };
  if (proof.kind === 'stopped') return {
    kind: 'stopped', toolId: proof.toolId, offset: proof.offset,
    cancelledWakeups: proof.cancelledWakeups,
  };
  return { kind: 'fired', toolId: proof.toolId, offset: proof.offset };
}

export function freshTranscriptScan(
  anchored = true,
  proof: ChatLoopProof | null = null,
  control: LoopControl | null = null,
): TranscriptScanState {
  return {
    anchored,
    content: [],
    transcriptIds: [],
    projector: new SeatTranscriptProjector(seatToolEvent),
    terminal: false,
    createdAt: '',
    loop: candidateFrom(proof),
    controlPrompt: control?.prompt ?? '',
    controlNonce: control?.nonce ?? '',
    controlStatus: 'none',
    hidden: false,
    syntheticOffset: 0,
    repl: freshReplTrack<null>(),
    trackRepl: true,
  };
}

function resetTurn(state: TranscriptScanState): void {
  state.content = [];
  state.transcriptIds = [];
  state.projector = new SeatTranscriptProjector(seatToolEvent);
  state.terminal = false;
  state.createdAt = '';
  state.hidden = false;
  state.repl = freshReplTrack<null>();
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

/**
 * A CALL MADE FROM CODE (Code Mode, Claude Code 2.1.327, measured 18 Nov 2026). The REPL tool runs code that calls the
 * other tools, and the CLI writes each inner call afterwards as a virtual assistant row: isVirtual, model
 * "<synthetic>", stop_reason stop_sequence, a tool_use id that starts repl_. It is a real call by the lane, so it is
 * read as one; the CLI's own synthetic notices ("No response requested.", an API error) have none of those marks and
 * are still passed over.
 */
export function isCodeCall(row: Record<string, unknown>): boolean {
  if (row.type !== 'assistant' || row.isVirtual !== true) return false;
  const message = object(row.message);
  if (message?.model !== '<synthetic>' || !Array.isArray(message.content)) return false;
  const calls = message.content.map(object).filter((block) => block?.type === 'tool_use');
  return calls.length > 0 && calls.every((block) => typeof block?.id === 'string' && block.id.startsWith('repl_'));
}

/** Project complete transcript turns from whole JSONL lines. Malformed lines
 * cost only themselves, and no user or tool result body is ever returned. */
export function scanTranscriptLines(
  lines: readonly (string | TranscriptLine)[],
  state: TranscriptScanState,
): TranscriptTurn[] {
  const turns: TranscriptTurn[] = [];
  for (const value of lines) {
    const line = typeof value === 'string' ? value : value.text;
    const offset = typeof value === 'string'
      ? (state.syntheticOffset += new TextEncoder().encode(`${value}\n`).byteLength)
      : value.offset;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const row = object(parsed);
    if (!row) continue;
    /* A code run's settled event (its queued row, its poll_events row) names the REPL call the next burst belongs to. */
    if (state.trackRepl && noteReplEvent(state.repl, row)) continue;

    if (row.type === 'system' || row.type === 'result') {
      if (state.trackRepl) endReplBurst(state.repl);
      const lifecycle = state.projector.projectRecord(row);
      state.content = foldProviderEventBlocks(
        state.content,
        providerEventsForSeatTranscript(lifecycle),
      );
      continue;
    }

    if (row.type === 'assistant') {
      const message = object(row.message);
      const fromCode = isCodeCall(row);
      if (!message || (message.model === '<synthetic>' && !fromCode)) {
        if (state.trackRepl) endReplBurst(state.repl);
        continue;
      }
      if (state.trackRepl && !fromCode) noteModelSpoke(state.repl);
      if (state.trackRepl && fromCode && state.repl.burst === null) {
        /* THE INNER STEPS HAVE LANDED: the REPL line that stood in while its code ran goes, only the one this burst
         * names, so a second call still running, or one whose code made no call, keeps its own. */
        const own = beginReplBurst(state.repl, row, null);
        if (own !== null) state.content = state.content.filter((block) => !(block.kind === 'step' && block.toolId === own.id));
      }
      if (typeof row.uuid === 'string') state.transcriptIds.push(row.uuid);
      if (typeof row.timestamp === 'string' && Number.isFinite(Date.parse(row.timestamp))) {
        state.createdAt = row.timestamp;
      }
      const blocks = Array.isArray(message.content) ? message.content : [];
      for (const value of blocks) {
        const block = object(value);
        if (!block) continue;
        if (block.type === 'text' && typeof block.text === 'string') {
          state.content.push(...splitFences(block.text));
        } else if ((block.type === 'thinking' || block.type === 'redacted_thinking')) {
          state.content.push({
            kind: 'thinking',
            text: typeof block.thinking === 'string' ? block.thinking : '',
          });
        } else if (block.type === 'tool_use' && typeof block.name === 'string') {
          const id = typeof block.id === 'string' ? block.id : '';
          if (block.name === 'REPL' && id !== '' && state.trackRepl) noteReplCall(state.repl, id, null);
          const lifecycle = state.projector.projectToolCall(block.name, block.input, id);
          if (lifecycle.some((event) => (
            event.kind === 'loop-stop-called'
            && state.controlNonce !== ''
            && event.prompt === state.controlNonce
          ))) {
            state.hidden = true;
            state.content = [];
            state.controlStatus = 'called';
          }
          const events = providerEventsForSeatTranscript(lifecycle);
          state.content = foldProviderEventBlocks(state.content, events);
        }
      }
      if (message.stop_reason === 'end_turn' && !fromCode) state.terminal = true;
      continue;
    }

    if (row.type === 'user') {
      const message = object(row.message);
      const content = message?.content;
      const words = typeof content === 'string'
        ? content.trim()
        : Array.isArray(content)
          ? content.map((item) => {
            const block = object(item);
            return block?.type === 'text' && typeof block.text === 'string' ? block.text : '';
          }).join('\n').trim()
          : '';
      if (state.controlPrompt !== '' && words === state.controlPrompt) {
        state.hidden = true;
        state.content = [];
      }
      const blocks = Array.isArray(content) ? content : [];
      if (state.trackRepl && row.turnCompanion !== true) endReplBurst(state.repl);
      for (const value of blocks) {
        const block = object(value);
        if (!block || block.type !== 'tool_result') continue;
        if (state.trackRepl && typeof block.tool_use_id === 'string') noteReplResult(state.repl, block.tool_use_id, block.content, row);
        const lifecycle = state.projector.projectToolResultRecord(row, block);
        state.content = foldProviderEventBlocks(
          state.content,
          providerEventsForSeatTranscript(lifecycle),
        );
        for (const event of lifecycle) {
          if (event.kind === 'loop-scheduled') {
            if (state.loop === null || offset > state.loop.offset) {
              state.loop = {
                kind: 'armed', toolId: event.toolId, offset, scheduledFor: event.at,
              };
            }
            state.terminal = true;
          } else if (event.kind === 'loop-fired') {
            if (state.loop === null || offset > state.loop.offset) {
              state.loop = { kind: 'fired', toolId: event.toolId, offset };
            }
            state.terminal = true;
          } else if (event.kind === 'loop-stopped') {
            if (state.loop === null || offset > state.loop.offset) {
              state.loop = {
                kind: 'stopped', toolId: event.toolId, offset,
                cancelledWakeups: event.cancelledWakeups,
              };
            }
            if (state.controlNonce !== '' && event.prompt === state.controlNonce) {
              state.controlStatus = 'stopped';
            }
            state.terminal = true;
          }
        }
      }
      continue;
    }

    if (row.type === 'queue-operation'
      && typeof row.content === 'string'
      && row.content.trim() === state.controlPrompt) {
      if (row.operation === 'enqueue') state.controlStatus = 'queued';
      else if (row.operation === 'remove' && state.controlStatus === 'queued') {
        state.controlStatus = 'removed';
      }
      continue;
    }

    if (row.type !== 'last-prompt') continue;
    if (!state.anchored) {
      state.anchored = true;
      resetTurn(state);
      continue;
    }
    if (!state.terminal) continue;
    const terminalId = state.transcriptIds[state.transcriptIds.length - 1] ?? '';
    if (!state.hidden && terminalId && state.createdAt && state.content.length > 0) {
      turns.push({
        terminalId,
        transcriptIds: [...state.transcriptIds],
        createdAt: state.createdAt,
        content: [...state.content],
      });
    }
    resetTurn(state);
  }
  return turns;
}

interface Follower {
  key: string;
  session: string;
  cursor: number | null;
  buffer: string;
  bufferOffset: number;
  decoder: TextDecoder;
  scan: TranscriptScanState;
  floor: number;
  seen: Set<string>;
  persistedLoop: ChatLoopProof | null;
  control: LoopControl | null;
}

const followers = new Map<string, Follower>();
const resolvedHomes = new Map<string, string>();

function sessionOf(messages: readonly ChatMessage[]): {
  seat: string;
  session: string;
  home: string;
  cwd: string;
} | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    const ref = providerRunRefFrom(message);
    if (!ref || ref.kind !== 'seat') continue;
    return {
      seat: ref.seat,
      session: ref.session,
      home: ref.location?.home ?? message.providerHome ?? '',
      cwd: ref.location?.cwd ?? message.providerCwd ?? '',
    };
  }
  return null;
}

function messageFloor(messages: readonly ChatMessage[]): number {
  let floor = 0;
  for (const message of messages) {
    const counts = message.role === 'user'
      || (message.role === 'assistant' && message.content.some((block) => block.kind !== 'error'));
    if (!counts) continue;
    const at = Date.parse(message.createdAt);
    if (Number.isFinite(at)) floor = Math.max(floor, at);
  }
  return floor;
}

function running(threadId: string): boolean {
  const turn = selectTurnProjection(useChatStore.getState());
  return turn.kind !== 'idle' && turn.threadId === threadId;
}

async function homeFor(project: Project, seat: string): Promise<string> {
  const workspace = chatWorkspaceFor(project);
  const key = `${workspace.host}\u0000${projectLane(project)}\u0000${seat}`;
  const held = resolvedHomes.get(key);
  if (held) return held;
  const usage = await fetchSeatUsage(workspace.host, projectLane(project), 'claude');
  if (usage.kind !== 'seats') return '';
  const home = usage.seats.find((row) => row.name === seat)?.home ?? '';
  if (home) resolvedHomes.set(key, home);
  return home;
}

function linesFrom(
  tail: Extract<TranscriptTail, { kind: 'tail' }>,
  follower: Follower,
): TranscriptLine[] {
  let bytes = tail.bytes;
  let byteOffset = tail.offset;
  const expected = follower.cursor;
  const restarted = expected === null || tail.offset !== expected;
  const seed = follower.persistedLoop?.session === follower.session
    ? follower.persistedLoop
    : null;
  if (expected === null) follower.scan = freshTranscriptScan(
    tail.offset === 0, seed, follower.control,
  );
  if (expected !== null && restarted) {
    follower.buffer = '';
    follower.bufferOffset = tail.offset;
    follower.decoder = new TextDecoder();
    follower.scan = freshTranscriptScan(
      tail.offset === 0, seed, follower.control,
    );
  }
  if (restarted && tail.offset > 0) {
    const newline = bytes.indexOf(10);
    if (newline === -1) bytes = new Uint8Array();
    else {
      bytes = bytes.slice(newline + 1);
      byteOffset += newline + 1;
    }
  }
  if (follower.buffer === '') follower.bufferOffset = byteOffset;
  follower.cursor = tail.offset + tail.bytes.byteLength;
  follower.buffer += follower.decoder.decode(bytes, { stream: true });
  const lines = follower.buffer.split('\n');
  follower.buffer = lines.pop() ?? '';
  let offset = follower.bufferOffset;
  const complete = lines.map((line) => {
    offset += new TextEncoder().encode(`${line}\n`).byteLength;
    return { text: line, offset };
  }).filter((line) => line.text.trim() !== '');
  follower.bufferOffset = offset;
  return complete;
}

/** Follow one thread by one bounded range. Returns how many foreign turns were
 * appended, so the runner can publish one file movement for the batch. */
export async function followSessionTranscript(
  project: Project,
  thread: ChatThread,
): Promise<number> {
  if (running(thread.id)) return 0;
  const window = await loadWindow(project.id, thread.id);
  if (window.kind === 'refused') return 0;
  const control = controls.get(thread.id) ?? null;
  const proof = window.loopProof;
  const session = control !== null
    && proof !== null
    && proof.session === control.session
    ? { seat: proof.seat, session: proof.session, home: proof.home, cwd: proof.cwd }
    : sessionOf(window.messages);
  if (!session) return 0;
  const workspace = chatWorkspaceFor(project);
  const home = session.home || await homeFor(project, session.seat);
  const cwd = session.cwd || workspace.cwd;
  const path = sessionTranscriptPath(home, cwd, session.session);
  if (!path) return 0;
  const key = `${workspace.host}\u0000${home}\u0000${cwd}\u0000${session.session}`;
  let follower = followers.get(thread.id);
  if (!follower || follower.key !== key) {
    follower = {
      key,
      session: session.session,
      cursor: null,
      buffer: '',
      bufferOffset: 0,
      decoder: new TextDecoder(),
      scan: freshTranscriptScan(
        true,
        window.loopProof?.session === session.session ? window.loopProof : null,
        control,
      ),
      floor: messageFloor(window.messages),
      seen: new Set(window.messages.flatMap((message) => message.transcriptIds ?? [])),
      persistedLoop: window.loopProof,
      control,
    };
    followers.set(thread.id, follower);
  } else {
    follower.control = control;
    follower.scan.controlPrompt = control?.prompt ?? '';
    follower.scan.controlNonce = control?.nonce ?? '';
    if (window.loopProof !== null
      && (follower.persistedLoop === null
        || window.loopProof.session !== follower.persistedLoop.session
        || window.loopProof.offset > follower.persistedLoop.offset)) {
      follower.persistedLoop = window.loopProof;
    }
    for (const message of window.messages) {
      for (const id of message.transcriptIds ?? []) follower.seen.add(id);
    }
    follower.floor = Math.max(follower.floor, messageFloor(window.messages));
  }
  const tail = await readTranscriptTail(
    workspace.host,
    home,
    path,
    follower.cursor,
  );
  if (tail.kind !== 'tail') return 0;
  const turns = scanTranscriptLines(linesFrom(tail, follower), follower.scan);
  const candidate = follower.scan.loop;
  const persisted = follower.persistedLoop;
  if (candidate !== null && (
    persisted === null
    || persisted.session !== session.session
    || candidate.offset > persisted.offset
  )) {
    const source = {
      session: session.session,
      seat: session.seat,
      home,
      cwd,
      toolId: candidate.toolId,
      offset: candidate.offset,
    };
    const proof: ChatLoopProof = candidate.kind === 'armed'
      ? { ...source, kind: 'armed', scheduledFor: candidate.scheduledFor }
      : candidate.kind === 'stopped'
        ? { ...source, kind: 'stopped', cancelledWakeups: candidate.cancelledWakeups }
        : { ...source, kind: 'fired' };
    await appendLoopProof(project.id, thread.id, proof);
    follower.persistedLoop = proof;
  }
  let appended = 0;
  for (const turn of turns) {
    const at = Date.parse(turn.createdAt);
    const alreadyDrawn = turn.transcriptIds.some((id) => follower.seen.has(id));
    for (const id of turn.transcriptIds) follower.seen.add(id);
    if (alreadyDrawn || !Number.isFinite(at) || at <= follower.floor) continue;
    await appendMessage({
      id: `msg_${turn.terminalId.replace(/-/g, '')}`,
      threadId: thread.id,
      projectId: project.id,
      role: 'assistant',
      content: turn.content,
      createdAt: turn.createdAt,
      providerRunRef: seatRunRef(session.seat, session.session, { home, cwd }),
      transcriptIds: turn.transcriptIds,
    });
    follower.floor = Math.max(follower.floor, at);
    appended += 1;
  }
  return appended;
}

/** The next armed tick this thread's last bounded scan proved. A past tick is
 * no longer an instrument even if no newer transcript row has arrived. */
export function sessionLoopAt(threadId: string, now = Date.now()): number | null {
  const proof = followers.get(threadId)?.persistedLoop ?? null;
  const next = proof?.kind === 'armed' ? proof.scheduledFor : null;
  return next !== null && next > now ? next : null;
}

export function sessionLoopProof(threadId: string): ChatLoopProof | null {
  return followers.get(threadId)?.persistedLoop ?? null;
}

export function sessionLoopControl(threadId: string): SessionLoopControl {
  return followers.get(threadId)?.scan.controlStatus ?? 'none';
}

export function noteSessionLoopControl(
  threadId: string,
  session: string,
  nonce: string,
): void {
  const control = { session, nonce, prompt: loopStopPrompt(nonce) };
  controls.set(threadId, control);
  const follower = followers.get(threadId);
  if (!follower || follower.session !== session) return;
  follower.control = control;
  follower.scan.controlPrompt = control.prompt;
  follower.scan.controlNonce = nonce;
  follower.scan.controlStatus = 'none';
}

export function clearSessionLoopControl(threadId: string, nonce: string): void {
  if (controls.get(threadId)?.nonce !== nonce) return;
  controls.delete(threadId);
  const follower = followers.get(threadId);
  if (!follower || follower.control?.nonce !== nonce) return;
  follower.control = null;
  follower.scan.controlPrompt = '';
  follower.scan.controlNonce = '';
  follower.scan.controlStatus = 'none';
}

export function resetSessionTranscriptForTest(): void {
  followers.clear();
  resolvedHomes.clear();
  controls.clear();
}
