


import type { ChatMessage, ChatWorkspaceNote } from '../../types/chat';
import type {
  ProviderCapabilities,
  ProviderEvent,
  ProviderRequest,
  ProviderRunLocation,
  ProviderRunRef,
  SeatProviderBinding,
} from '../../types/providers';
import {
  EFFORT_LEVELS,
  isThinkingBlock,
  normalizeProviderBinding,
  providerRunRefFrom,
  UNSUPPORTED_BINDING_SENTENCE,
} from '../../types/providers';
import {
  cancelSeatTurn,
  finishSeatTurn,
  runSeatTurn,
  saySeatTurn,
  type SeatTurnEvent,
  type SeatTurnSayOutcome,
} from '../../lib/seatTurn';
import { plainName, plainSentence } from '../../lib/plainWords';
import { readTranscriptTail, sessionTranscriptPath } from '../../lib/transcriptTail';
import { registerNativeSeatRun } from '../../lib/seatTurnDeadline';
import type { ProviderAdapter } from './ProviderAdapter';
import {
  providerEventsForSeatTranscript,
  SeatTranscriptProjector,
} from './SeatTranscriptProjector';

/**
 * The effort levels the installed CLI accepts, read off `claude --help` on
 * 2.1.241: "--effort <level>  Effort level for the current session (low,
 * medium, high, xhigh, max)". The sheet draws THIS, so a level the CLI would
 * reject can never be offered.
 *
 * These ARE the canonical provider effort words, so this is a copy of
 * `EFFORT_LEVELS` rather than a second hand written list: the seat's own name
 * for the set stays, but the words come from the one place they are declared,
 * so the capability the picker reads can never fall out of step with the type
 * the decoder validates against.
 */
export const SEAT_EFFORT_LEVELS: string[] = [...EFFORT_LEVELS];

/** The typed timeout's person-facing duration, without losing its exact wire value. */
export function seatTimeoutSentence(afterMs: number): string {
  const rounded = Math.max(0, Math.round(afterMs));
  const minutes = rounded / 60_000;
  if (Number.isInteger(minutes)) {
    return `The seat turn timed out after ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
  }
  const seconds = rounded / 1_000;
  if (Number.isInteger(seconds)) {
    return `The seat turn timed out after ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`;
  }
  return `The seat turn timed out after ${rounded} ms.`;
}

/**
 * One row of the CLI's own Select model picker, read into a catalog entry.
 *
 * THIS IS WHY THE MODEL SHEET IS NOT A LIST OF DMUX'S OWN. The brief's rule is
 * that the sheet lists the models the CLI lists, and the CLI does list them:
 * `/model` draws them with their real names and its own one line descriptions.
 * `tests/fixtures/modelpick-2.1.257*.txt` are live captures of that screen
 * off this box on 2026-09-02, and the test beside this file asserts that
 * [`SEAT_MODELS`] below is exactly what this function reads out of them. So
 * the literal is a transcription with a receipt, not a memory.
 *
 * `Default (recommended)` is dropped: it is a setting, not a model, and it
 * names whatever the account's default happens to be. Duplicate rows keep the
 * FIRST: the picker can append a row for a session model outside the listed
 * set, and the listed one is the one the sheet means.
 */
export function seatModelsFrom(lines: readonly string[]): ProviderCapabilities['models'] {
  const out: ProviderCapabilities['models'] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const row = /^\s*(?:❯\s*)?\d+\.\s+(.*)$/.exec(line.trimEnd());
    if (!row) continue;
    const [nameField, description] = row[1].split(/ {2,}/);
    if (!description) continue;
    const id = nameField.trim().split(/[\s(]/)[0].toLowerCase();
    if (!id || id === 'default' || seen.has(id)) continue;
    const [name, note] = description.split(' · ');
    if (!name) continue;
    seen.add(id);
    /* Keep the CLI's display name whole. The alias id stays stable while the
     * row can advance from `Fable 5` to `Fable 5.1`, so identity and display
     * are deliberately separate fields. */
    const drawn = name.trim();
    out.push({ id, name: drawn, ...(note ? { note: note.trim() } : {}) });
  }
  return out;
}



export const SEAT_MODELS: ProviderCapabilities['models'] = [
  { id: 'claude-opus-5-5', name: 'Opus 5.5 with 1M context', note: 'Best for everyday, complex tasks' },
  

  { id: 'fable', name: 'Fable', note: 'Most capable for your hardest and longest-running tasks' },
  { id: 'sonnet', name: 'Sonnet 5.5', note: 'Efficient for routine tasks' },
  { id: 'haiku', name: 'Haiku 5.5', note: 'Fastest for quick answers' },
];

/** The CLI's own sentence when a session id is not in the seat's home. It is
 *  printed as plain words beside the stream, not as JSON, which is why it is
 *  matched here rather than parsed. */
const NO_SUCH_SESSION = /^No conversation found with session ID:/;

/** What the thread is told when a resume could not be honoured. One mono
 *  system line, the same treatment an account move gets. */
export const RESUME_LOST =
  'This thread could not be continued on the seat, so the turn started clean.';

/**
 * The run reference this adapter stamps on a settled message. The seat and
 * session are one value, so an account move cannot pair either half with a
 * different run.
 */
export function seatRunRef(
  seat: string,
  session: string,
  location?: ProviderRunLocation,
): Extract<ProviderRunRef, { kind: 'seat' }> {
  return { kind: 'seat', seat, session, ...(location ? { location } : {}) };
}

/** The old helper name remains additive while callers move to run references. */
export const seatRunId = seatRunRef;

/** The session to continue on THIS seat, or empty when there is none to
 *  continue. Read off the thread's own history, including legacy lines. */
export function resumeFrom(messages: readonly ChatMessage[], seat: string): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message.providerRunRef && !message.providerRunId) continue;
    const ref = providerRunRefFrom(message, 'seat');
    if (!ref || ref.kind !== 'seat') return '';
    /* A seat we do not know yet is headroom's to pick, so the attempt is worth
     * making: the CLI itself refuses a session that is not in the home it
     * lands on, and the fallback below hears it say so. */
    if (seat && ref.seat !== seat) return '';
    return ref.session;
  }
  return '';
}



export function seatPrompt(
  messages: readonly ChatMessage[],
  resuming: boolean,
  deliveries: Record<string, string> = {},
): string {
  const said = messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => {
      const words = m.content
        .filter((b): b is { kind: 'text'; text: string } => b.kind === 'text')
        .map((b) => b.text)
        .join('\n')
        .trim();
      const delivered = m.role === 'user' ? (deliveries[m.id] ?? '').trim() : '';
      const body = delivered ? (words ? `${words}\n\n${delivered}` : delivered) : words;
      return {
        role: m.role,
        text: m.role === 'user' && m.arrivedMidTurn
          ? `This message arrived while your preceding answer was still running. Take it into account as a continuation of that live turn.\n\n${body}`
          : body,
      };
    })
    .filter((m) => m.text);
  const last = said[said.length - 1];
  if (!last) return '';
  if (resuming) {
    const queued: string[] = [];
    for (let i = said.length - 1; i >= 0 && said[i].role === 'user'; i -= 1) {
      queued.unshift(said[i].text);
    }
    return queued.length > 0 ? queued.join('\n\n') : last.text;
  }
  if (said.length === 1) return last.text;
  const earlier = said
    .slice(0, -1)
    .map((m) => `${m.role === 'user' ? 'Operator' : 'You'}: ${m.text}`)
    .join('\n\n');
  return `Earlier in this thread:\n\n${earlier}\n\nOperator: ${last.text}`;
}

/** What settles a turn nothing else settled. An adapter that ended without a
 *  run-end broke its own contract, and the thread is told rather than left
 *  holding a run that never finished. */
const UNSETTLED: ProviderEvent = {
  kind: 'run-end',
  reason: 'error',
  detail: 'the seat turn ended without settling',
};

/** What DMUX says when the CLI delivered this pass into the process already
 * holding the session. It is fixed app prose, never transcript content. */
export const LIVE_CHAIN_HANDOFF = 'Your words were handed to the running loop, and its answer follows here.';

export interface TranscriptActivity {
  enqueued: boolean;
  armed: boolean;
}

/** Read only the two live-chain facts DMUX needs from complete transcript
 * lines. No operator words or tool result body leave this function. */
export function transcriptActivity(
  lines: readonly string[],
  prompt: string,
  startedAt: number,
  now = Date.now(),
): TranscriptActivity {
  const projector = new SeatTranscriptProjector(seatToolEvent, {
    queuePrompt: prompt,
    queueFloor: startedAt - 15_000,
    now: () => now,
  });
  let enqueued = false;
  let armed = false;
  for (const line of lines) {
    for (const event of projector.projectLine(line)) {
      if (event.kind === 'queue') enqueued = true;
      if (event.kind === 'loop-scheduled') armed = true;
    }
  }
  return { enqueued, armed };
}

function completeTailLines(bytes: Uint8Array, offset: number): string[] {
  let text = new TextDecoder().decode(bytes);
  if (offset > 0) {
    const first = text.indexOf('\n');
    text = first === -1 ? '' : text.slice(first + 1);
  }
  if (!text.endsWith('\n')) {
    const last = text.lastIndexOf('\n');
    text = last === -1 ? '' : text.slice(0, last + 1);
  }
  return text.split('\n').filter((line) => line.trim() !== '');
}

interface OpenBlock { type: string; toolId?: string; toolName?: string; json: string }

/** What one turn accumulated while its lines were read. Held outside the
 *  generator so the resume fallback can ask whether the first pass said
 *  anything at all before it starts a second one. */
/** What one run of the core came to, beside the events it streamed. */
interface Pass {
  /** The CLI said the session it was asked to continue is not there. */
  resumeMissing: boolean;
  /** Any content at all reached the thread, so a retry would duplicate it. */
  spoke: boolean;
  /** Any block at all reached the answer being assembled. */
  visible: boolean;
  /** THE RUN-END IS HELD, never streamed with the rest. A first pass that
   *  could not resume must not settle the turn before the real one has run,
   *  so the caller decides whether this end is the turn's end. */
  end: ProviderEvent | null;
}

type SeatProviderRequest = Omit<ProviderRequest, 'binding'> & { binding: SeatProviderBinding };

/**
 * One line of the CLI's `stream-json` to provider events.
 *
 * Exported because it is the whole mapping and a fixture of real lines is the
 * only honest way to prove it. `state` is carried across lines: open content
 * blocks, the input token count that arrives on `message_start` and is spent
 * on `message_delta`, and whether any delta has been seen.
 */
export interface SeatReadState {
  open: Map<number, OpenBlock>;
  inputTokens: number;
  sawDelta: boolean;
  session: string;
  seat: string;
  home: string;
  cwd: string;
  transcriptIds: string[];
  projector: SeatTranscriptProjector;
  /** Lines that were not JSON at all, kept for a run that ends with nothing
   *  else to say. */
  asides: string[];
}

export function freshReadState(): SeatReadState {
  return {
    open: new Map(),
    inputTokens: 0,
    sawDelta: false,
    session: '',
    seat: '',
    home: '',
    cwd: '',
    transcriptIds: [],
    projector: new SeatTranscriptProjector(seatToolEvent),
    asides: [],
  };
}

/** One field of a tool's input as a trimmed string, or blank. */
function word(fields: Record<string, unknown> | null, key: string): string {
  const held = fields?.[key];
  return typeof held === 'string' ? held.trim() : '';
}



function narrationFor(name: string, input: unknown, toolId: string): ProviderEvent | null {
  const fields = input && typeof input === 'object' ? input as Record<string, unknown> : null;
  switch (name) {
    case 'Bash':
    case 'BashOutput':
      /* THE SEAT'S OWN DESCRIPTION, READ BEFORE IT IS SHOWN. Codex critic V
       * caught `npx vitest run --no-file-parallelism` reaching the screen
       * through this field: a description is usually a sentence written for a
       * person, and sometimes it is the command line again. `plainSentence`
       * answers nothing for the second kind and the row says the plain true
       * thing instead. */
      return {
        kind: 'step',
        icon: 'command',
        text: plainSentence(word(fields, 'description')) ?? 'Ran a command',
      };
    case 'Skill': {
      const skill = plainName(word(fields, 'skill') || word(fields, 'name'));
      return {
        kind: 'step',
        icon: 'skill',
        text: skill === null ? 'Used a skill' : `Used the ${skill} skill`,
      };
    }
    case 'REPL': {
      /* CODE MODE (Claude Code 2.1.327): the model runs code that calls the other tools, and the calls it makes are
       * written later as rows of their own. Until they land, the code's own description is the live step, in the
       * lane's words when they are plain and the plain true thing when they are not. */
      return { kind: 'step', icon: 'command', text: plainSentence(word(fields, 'description')) ?? 'Ran some code' };
    }
    case 'Poll':
      /* THE POLL for a code run's events draws nothing, and is named here so that its silence is a decision. */
      return null;
    case 'Grep':
    case 'Glob':
      /* NO PATTERN AND NO QUERY EVER (critic V: `Searched for liveRow`,
       * `Searched the web for vitest sequential`). Both are machine words by
       * nature, and no reader is helped by a regex in a timeline row. */
      return { kind: 'step', icon: 'search', text: 'Searched the files' };
    case 'WebSearch':
      return { kind: 'step', icon: 'search', text: 'Searched the web' };
    case 'TodoWrite':
      return { kind: 'step', icon: 'tasks', text: 'Updated the task list' };
    case 'Task':
    case 'Agent': {
      /* THE WORKER'S OWN TASK SENTENCE. `description` is the short one the
       * caller wrote for the tile; the prompt is a page long and belongs
       * nowhere near a chip. A call that describes nothing is named by its
       * type is NOT a fallback: the lane lead's ruling of 2026-08-26 keeps
       * worker types banned along with skill ids, search patterns, lane ids
       * and tool names, and exempts only a file's own short name. A call that
       * describes nothing still earns a tile, because a worker running unnamed
       * is a fact the card must show, and the tile says exactly that. */
      const task = plainSentence(word(fields, 'description'))
        ?? plainName(word(fields, 'description'))
        ?? 'A worker';
      return { kind: 'agent', agentId: toolId, task, status: 'Starting' };
    }
    default:
      return null;
  }
}

/** The file tools whose calls the thread draws as receipts. Everything else
 *  the CLI ran is a timeline row or an agent tile; see `narrationFor`. */
function receiptFor(name: string, input: unknown): ProviderEvent | null {
  const fields = input && typeof input === 'object' ? input as Record<string, unknown> : null;
  if (name === 'WebFetch' && fields) {
    const url = typeof fields.url === 'string' ? fields.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) return null;
    let title = typeof fields.title === 'string' ? fields.title.trim() : '';
    if (!title) {
      try {
        title = new URL(url).hostname;
      } catch {
        title = url;
      }
    }
    return { kind: 'page', url, title };
  }
  

  const path = fields
    ? String(fields.file_path ?? fields.notebook_path ?? fields.path ?? '')
    : '';
  if (!path) return null;
  if (name === 'Read' || name === 'NotebookRead') return { kind: 'read', path };
  if (name === 'Write') return { kind: 'wrote', path, created: true };
  if (name === 'Edit' || name === 'MultiEdit' || name === 'NotebookEdit') {
    return { kind: 'wrote', path };
  }
  return null;
}

/** A seat tool call reduced to the same safe receipt or short narration the
 * live stream draws. Tool output never enters this mapping. */
export function seatToolEvent(name: string, input: unknown, toolId: string): ProviderEvent | null {
  if (name === 'mcp__dmux__create_task') {
    return { kind: 'tool-call', id: toolId, name: 'create_task', input };
  }
  return receiptFor(name, input) ?? narrationFor(name, input, toolId);
}

/** Read the provider's own SSE frame, as the CLI relays it. */
function readStreamEvent(event: Record<string, unknown>, state: SeatReadState): ProviderEvent[] {
  const out: ProviderEvent[] = [];
  switch (event.type) {
    case 'message_start': {
      const message = event.message as { usage?: { input_tokens?: number } } | undefined;
      state.inputTokens = message?.usage?.input_tokens ?? 0;
      break;
    }
    case 'content_block_start': {
      const block = event.content_block as { type: string; id?: string; name?: string };
      state.open.set(event.index as number, {
        type: block.type, toolId: block.id, toolName: block.name, json: '',
      });
      

      state.sawDelta = true;
      if (isThinkingBlock(block.type)) out.push({ kind: 'thinking-start' });
      break;
    }
    case 'content_block_delta': {
      const delta = event.delta as {
        type: string; text?: string; thinking?: string; partial_json?: string;
      };
      if (delta.type === 'text_delta' && delta.text) {
        state.sawDelta = true;
        out.push({ kind: 'text-delta', text: delta.text });
      } else if (delta.type === 'thinking_delta' && delta.thinking) {
        state.sawDelta = true;
        out.push({ kind: 'thinking-delta', text: delta.thinking });
      } else if (delta.type === 'input_json_delta') {
        const block = state.open.get(event.index as number);
        if (block) block.json += delta.partial_json ?? '';
      }
      break;
    }
    case 'content_block_stop': {
      const block = state.open.get(event.index as number);
      state.open.delete(event.index as number);
      if (block && isThinkingBlock(block.type)) out.push({ kind: 'thinking-end' });
      if (block?.type === 'tool_use' && block.toolName) {
        /* Always parsed, never string matched: the models are free to escape
         * JSON differently between generations. */
        let input: unknown = {};
        try {
          input = block.json ? JSON.parse(block.json) : {};
        } catch {
          input = {};
        }
        out.push(...providerEventsForSeatTranscript(
          state.projector.projectToolCall(block.toolName, input, block.toolId ?? ''),
        ));
      }
      break;
    }
    case 'message_delta': {
      const usage = event.usage as { output_tokens?: number } | undefined;
      if (usage?.output_tokens !== undefined) {
        out.push({ kind: 'usage', input: state.inputTokens, output: usage.output_tokens });
      }
      break;
    }
    default:
      break;
  }
  return out;
}

/** One whole line, whatever it is. */
export function readSeatLine(line: string, state: SeatReadState): ProviderEvent[] {
  const text = line.trim();
  if (!text) return [];
  if (!text.startsWith('{')) {
    if (NO_SUCH_SESSION.test(text)) return [{ kind: 'notice', text: RESUME_LOST }];
    state.asides.push(text);
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    state.asides.push(text);
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];
  const row = parsed as Record<string, unknown>;
  if (row.type === 'assistant' && typeof row.uuid === 'string') {
    state.transcriptIds.push(row.uuid);
  }
  switch (row.type) {
    case 'system': {
      if (row.subtype !== 'init') {
        return providerEventsForSeatTranscript(state.projector.projectRecord(row));
      }
      state.session = typeof row.session_id === 'string' ? row.session_id : '';
      state.cwd = typeof row.cwd === 'string' ? row.cwd : state.cwd;
      return [{
        kind: 'run-start',
        ...(state.session ? { providerRunId: seatRunRef(state.seat, state.session) } : {}),
        ...(state.home ? { providerHome: state.home } : {}),
        ...(state.cwd ? { providerCwd: state.cwd } : {}),
      }];
    }
    case 'stream_event': {
      const event = row.event as Record<string, unknown> | undefined;
      return event ? readStreamEvent(event, state) : [];
    }
    case 'assistant': {
      /* THE FALLBACK AND ONLY THE FALLBACK. With partial messages on, this
       * repeats what the deltas already delivered. A CLI that sent no deltas
       * would otherwise leave the thread empty and the answer unseen. */
      if (state.sawDelta) return [];
      const message = row.message as { content?: unknown[] } | undefined;
      const out: ProviderEvent[] = [];
      for (const block of message?.content ?? []) {
        const b = block as Record<string, unknown>;
        if (isThinkingBlock(typeof b.type === 'string' ? b.type : undefined)) {
          /* A PASS IS A PASS EVEN WITH NOTHING IN IT. The fallback reports the
           * start and the stop so the thread can draw the fold and say the
           * words were not shared, rather than pushing one empty word and
           * leaving the surface to guess what it meant. */
          out.push({ kind: 'thinking-start' });
          const said = typeof b.thinking === 'string' ? b.thinking : '';
          if (said) out.push({ kind: 'thinking-delta', text: said });
          out.push({ kind: 'thinking-end' });
        } else if (b.type === 'text' && typeof b.text === 'string') {
          out.push({ kind: 'text-delta', text: b.text });
        } else if (b.type === 'tool_use' && typeof b.name === 'string') {
          const id = typeof b.id === 'string' ? b.id : '';
          out.push(...providerEventsForSeatTranscript(
            state.projector.projectToolCall(b.name, b.input, id),
          ));
        }
      }
      return out;
    }
    case 'user': {
      /* A tool the CLI ran and answered itself. An in memory fact of the live
       * run, which is what the contract's tool-result is for. */
      const message = row.message as { content?: unknown[] } | undefined;
      const out: ProviderEvent[] = [];
      for (const block of message?.content ?? []) {
        const b = block as Record<string, unknown>;
        if (b.type !== 'tool_result') continue;
        out.push(...providerEventsForSeatTranscript(
          state.projector.projectToolResultRecord(row, b),
        ));
      }
      return out;
    }
    case 'result': {
      const denials = providerEventsForSeatTranscript(state.projector.projectRecord(row));
      const failed = row.is_error === true;
      const words = typeof row.result === 'string' ? row.result.trim() : '';
      if (!failed) {
        return [...denials, {
          kind: 'run-end',
          reason: 'complete',
          ...(state.transcriptIds.length > 0 ? { transcriptIds: [...state.transcriptIds] } : {}),
        }];
      }
      const detail = words || state.asides.join(' ') || `the CLI ended with ${String(row.subtype ?? 'an error')}`;
      return [...denials, {
        kind: 'run-end',
        reason: 'error',
        detail,
        ...(state.transcriptIds.length > 0 ? { transcriptIds: [...state.transcriptIds] } : {}),
      }];
    }
    default:
      return [];
  }
}

export class SeatAdapter implements ProviderAdapter {
  id = 'seat';
  private activeInput: { run: string; accepting: boolean } | null = null;

  /** Offer a later user turn to the exact native pass currently accepting
   * input. A terminal or raced pass never borrows its successor. */
  steer(prompt: string): Promise<SeatTurnSayOutcome> {
    const active = this.activeInput;
    if (!active?.accepting) return Promise.resolve({ kind: 'terminal' });
    return saySeatTurn(active.run, prompt);
  }

  capabilities(): ProviderCapabilities {
    return {
      thinking: true,
      /* The CLI still owns its built in tools. DMUX carries create_task through
       * one turn-local MCP server and reads its structured tool call back. */
      tools: true,
      vision: false,
      effortLevels: SEAT_EFFORT_LEVELS,
      models: SEAT_MODELS,
    };
  }

  async *stream(req: ProviderRequest, signal: AbortSignal): AsyncIterable<ProviderEvent> {
    /* STOP may win before the adapter gets its first iterator tick. An abort
     * listener added after that point will not fire, so settle here before a
     * core run can be started. */
    if (signal.aborted) {
      yield { kind: 'run-end', reason: 'stopped' };
      return;
    }
    const binding = normalizeProviderBinding(req.binding);
    if (binding.kind === 'unsupported') {
      yield { kind: 'run-end', reason: 'error', detail: UNSUPPORTED_BINDING_SENTENCE };
      return;
    }
    const request: SeatProviderRequest = { ...req, binding };
    const seat = binding.accountId ?? '';
    const first: Pass = { resumeMissing: false, spoke: false, visible: false, end: null };
    yield* this.pass(request, signal, resumeFrom(request.messages, seat), first);
    if (!first.resumeMissing) {
      yield first.end ?? UNSETTLED;
      return;
    }

    /* THE RESUME FALLBACK. The seat's home does not hold that session, so the
     * thread cannot be continued there. It says so and starts clean, which is
     * the brief's rule and the only honest one: a silent fresh session would
     * answer the newest question with none of the thread behind it and look
     * exactly like a continuation.
     *
     * Nothing of the first pass reached the thread but its held notice. The
     * CLI refuses a session it does not have before it calls the model, which
     * is measured, and a pass that DID speak is not a fallback case at all
     * (`spoke` below). So there is nothing here to duplicate. */
    if (signal.aborted) {
      yield { kind: 'run-end', reason: 'stopped' };
      return;
    }
    yield { kind: 'notice', text: RESUME_LOST };
    const second: Pass = { resumeMissing: false, spoke: false, visible: false, end: null };
    yield* this.pass(request, signal, '', second);
    yield second.end ?? UNSETTLED;
  }

  async *streamExact(
    req: ProviderRequest,
    signal: AbortSignal,
    session: string,
  ): AsyncIterable<ProviderEvent> {
    if (signal.aborted) {
      yield { kind: 'run-end', reason: 'stopped' };
      return;
    }
    const binding = normalizeProviderBinding(req.binding);
    if (binding.kind === 'unsupported') {
      yield { kind: 'run-end', reason: 'error', detail: UNSUPPORTED_BINDING_SENTENCE };
      return;
    }
    const request: SeatProviderRequest = { ...req, binding };
    const pass: Pass = { resumeMissing: false, spoke: false, visible: false, end: null };
    yield* this.pass(request, signal, session, pass, true);
    yield pass.end ?? UNSETTLED;
  }

  /**
   * One run of the core command, streamed as it arrives.
   *
   * THE CORE PUSHES AND A GENERATOR PULLS, so the two are joined by a queue
   * and one waiter. That seam is the whole reason this function is shaped the
   * way it is: the alternative, collecting the run and yielding it at the end,
   * is a thread that shows nothing until the turn settles, and the design is
   * explicit that the chat types.
   *
   * NOTHING IS DROPPED AND NOTHING IS YIELDED TWICE. Every event the core
   * sends is queued the moment it lands and leaves in wire order; the loop
   * sleeps only when the queue is empty and the run is still going; and the
   * run-end is held on `out` rather than queued, so the caller settles the
   * turn exactly once.
   */
  private async *pass(
    req: SeatProviderRequest,
    signal: AbortSignal,
    resume: string,
    out: Pass,
    requireResume = false,
  ): AsyncGenerator<ProviderEvent> {
    const run = `chat${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    const state = freshReadState();
    state.seat = req.binding.accountId ?? '';
    const workspace = req.workspace ?? { host: '', cwd: '' };
    const prompt = seatPrompt(req.messages, resume !== '', req.deliveries ?? {});
    const startedAt = Date.now();
    /* WHAT A CURABLE FACT LOOKS LIKE FROM HERE. The core reports which rung of
     * the ladder answered and what it tested; the CHAT WORKSPACE's own spelling
     * of the path and its host are what this side sent, and they are what the
     * operator has to find and change. Both halves ride on the notice and on a
     * refusal, so the thread's bubble can carry a door rather than a sentence.
     * They are the chat's and not the lane's: a turn that ran on the estate
     * server because that is where the thread's chat lives must not name a
     * client box in the sentence about it. */
    const note = (extra: Partial<ChatWorkspaceNote> = {}): ChatWorkspaceNote => ({
      path: workspace.cwd,
      host: workspace.host,
      ...extra,
    });

    const queue: ProviderEvent[] = [];
    let wake: (() => void) | null = null;
    let done = false;
    const nudge = (): void => {
      const w = wake;
      wake = null;
      w?.();
    };

    const push = (event: ProviderEvent): void => {
      

      if (out.end !== null) {
        /* An end the operator or the transport caused silences everything. */
        if (out.end.kind !== 'run-end' || out.end.reason !== 'complete') return;
        /* AND A COMPLETE END IS NOT UNDONE BY THE EXIT THAT FOLLOWS IT. The
         * `end` case below reports a bare exit as an error because a CLI that
         * exits without a `result` said nothing; when a result HAS been read,
         * that same exit is just the process leaving, and letting it overwrite
         * turned six green fixtures red the first time this guard was widened. */
        if (event.kind === 'run-end' && event.reason !== 'complete') return;
      }
      if (event.kind === 'run-end') {
        out.end = event;
        nudge();
        return;
      }
      /* A pass that OPENED is a pass the model really began, so it counts as
       * having spoken even when it shared no words: re-running the turn under
       * the resume fallback would then be a second answer to one question. */
      if (event.kind === 'text-delta'
        || event.kind === 'thinking-delta'
        || event.kind === 'thinking-start') out.spoke = true;
      if (event.kind === 'text-delta'
        || event.kind === 'thinking-start'
        || event.kind === 'thinking-delta'
        || event.kind === 'read'
        || event.kind === 'wrote'
        || event.kind === 'page'
        || event.kind === 'step'
        || event.kind === 'agent'
        || event.kind === 'agent-status'
        || event.kind === 'tool-denial'
        || (event.kind === 'tool-result' && event.outcome.status === 'failed')) {
        out.visible = true;
      }
      if (event.kind === 'notice' && event.text === RESUME_LOST) {
        out.resumeMissing = true;
        /* The notice belongs to the run that STARTS clean, not to the one that
         * could not resume, so it is held and said once in front of the second
         * pass rather than twice. */
        if (resume) return;
      }
      queue.push(event);
      nudge();
    };

    const activeInput = { run, accepting: true };
    this.activeInput = activeInput;
    const stopExact = (): void => {
      activeInput.accepting = false;
      void cancelSeatTurn(run);
    };
    signal.addEventListener('abort', stopExact, { once: true });

    const turn = runSeatTurn({
      run,
      host: workspace.host,
      cwd: workspace.cwd,
      project: workspace.project ?? '',
      lane: workspace.lane ?? '',
      seat: req.binding.accountId ?? '',
      ...(req.binding.reservedOverride === true ? { allowReserved: true } : {}),
      model: req.binding.model ?? '',
      effort: req.binding.effort ?? '',
      resume,
      ...(requireResume ? { requireResume: true } : {}),
      taskTool: req.tools?.find((tool) => tool.name === 'create_task'),
      system: req.system,
      prompt,
    }, (event: SeatTurnEvent) => {
      switch (event.kind) {
        case 'seat':
          state.seat = event.seat;
          state.home = event.home;
          break;
        case 'line':
          for (const mapped of readSeatLine(event.line, state)) {
            if (mapped.kind === 'run-start') {
              const ref = providerRunRefFrom(mapped, 'seat');
              if (ref) registerNativeSeatRun(ref, run);
            }
            if (mapped.kind === 'run-end') {
              activeInput.accepting = false;
              void finishSeatTurn(run);
            }
            push(mapped);
          }
          break;
        case 'refused':
          

          push({ kind: 'run-end', reason: 'error', detail: event.detail, workspace: note() });
          break;
        case 'workspace':
          state.cwd = event.ranIn;
          /* THE ORDINARY RUNG SAYS NOTHING. A line under every answer stating
           * that the project ran where the project says it runs is noise, and
           * noise is what stops a real notice being read. The core leaves the
           * sentence empty in exactly that case. */
          if (event.notice) {
            push({
              kind: 'notice',
              text: event.notice,
              workspace: note({
                checked: event.checked,
                ranIn: event.ranIn,
                rung: event.rung,
                mount: event.mount,
              }),
            });
          }
          break;
        case 'end':
          activeInput.accepting = false;
          if (event.outcome.kind === 'stopped') push({ kind: 'run-end', reason: 'stopped' });
          else if (event.outcome.kind === 'timedOut') {
            push({
              kind: 'run-end',
              reason: 'timeout',
              afterMs: event.outcome.afterMs,
              detail: seatTimeoutSentence(event.outcome.afterMs),
            });
          }
          else if (event.outcome.kind === 'unreachable') {
            push({
              kind: 'run-end',
              reason: 'error',
              detail: `no route to the seat (${event.outcome.detail})`,
            });
          } else {
            /* The CLI exited and never said `result`. Killed, or out of
             * memory, or a version that ends differently: whatever it was, the
             * thread is told rather than left holding a half answer. */
            push({
              kind: 'run-end',
              reason: signal.aborted ? 'stopped' : 'error',
              detail: signal.aborted
                ? undefined
                : state.asides.join(' ')
                  || `the CLI exited with status ${event.outcome.code} and said nothing`,
            });
          }
          break;
        default:
          break;
      }
    }).catch((err: unknown) => {
      push({
        kind: 'run-end',
        reason: 'error',
        detail: `the seat turn could not be started (${err instanceof Error ? err.message : String(err)})`,
      });
    }).finally(() => {
      done = true;
      nudge();
    });

    try {
      for (;;) {
        while (queue.length > 0) yield queue.shift() as ProviderEvent;
        if (done) break;
        await new Promise<void>((resolve) => { wake = resolve; });
      }
    } finally {
      signal.removeEventListener('abort', stopExact);
      await turn;
      if (this.activeInput === activeInput) this.activeInput = null;
      /* Whatever the queue gained while the run was closing. */
      while (queue.length > 0) yield queue.shift() as ProviderEvent;
    }

    if (out.end?.kind === 'run-end'
      && out.end.reason === 'complete'
      && state.session
      && state.home) {
      const path = sessionTranscriptPath(state.home, state.cwd || workspace.cwd, state.session);
      if (path) {
        const tail = await readTranscriptTail(workspace.host, state.home, path, null);
        if (tail.kind === 'tail') {
          const activity = transcriptActivity(
            completeTailLines(tail.bytes, tail.offset),
            prompt,
            startedAt,
          );
          if (activity.enqueued || (!out.visible && activity.armed)) {
            out.end = { ...out.end, detail: LIVE_CHAIN_HANDOFF };
          }
        }
      }
    }

    /* A RESUME THAT FAILED AFTER THE MODEL SPOKE IS NOT A FALLBACK CASE: the
     * thread would be told twice and the second run would answer again. */
    if (out.spoke) out.resumeMissing = false;
  }
}

export const seatAdapter = new SeatAdapter();
