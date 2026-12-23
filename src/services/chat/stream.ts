/* The run loop: provider events in, one settled message out.
 *
 * CHAT_WIRING step C3. This file owns the passage from a stream of
 * ProviderEvents to the append only file: it accumulates blocks in memory
 * while the run flies, and writes EXACTLY ONE message when the run settles,
 * complete, stopped or failed. That is CHAT_DATA section 3 rule 1 enforced
 * at the only place it can be.
 *
 * IT ALSO OWNS CANCELLATION AND THE STOPPED MARKER. The abort signal comes
 * from ChatService's run registry, so STOP is one call from anywhere; what
 * a cancelled run leaves behind is decided here: the partial turn, marked
 * `stopped: true`, because a cancelled run keeps what it said.
 *
 * AND THE ERROR LAW. No error is a toast and none is swallowed
 * (CHAT_PROVIDERS section 4): every failure settles into the thread as an
 * error block carrying the provider's own words plus whether a retry could
 * help, which the UI draws at the point of failure.
 */

import type { ChatContentBlock, ChatMessage } from '../../types/chat';
import { splitFences } from '../../lib/fences';
import {
  normalizeProviderBinding,
  providerRunRefFrom,
  type ProviderBindingInput,
  type ProviderEvent,
  type ProviderRequest,
  type ProviderRunRef,
} from '../../types/providers';
import { useChatStore } from '../../store/useChatStore';
import { useSurfaceStore } from '../../store/useSurfaceStore';
import type { ProviderAdapter } from '../providers/ProviderAdapter';
import {
  acquireRun,
  appendMessage,
  cancelRun,
  commitRunMessage,
  endRun,
  mintMessageId,
  runAcceptsEvents,
  updateThreadBinding,
  type RunHandle,
} from './ChatService';
import { applyProjectMemoryRoute, memoryWriterFor, PROJECT_MEMORY_MARKER } from './ProjectMemoryRoute';
import { foldProviderEventBlocks } from './ProviderEventBlocks';
import {
  armSeatRunSupervision,
  reportSeatRunSupervision,
  settleSeatRunSupervision,
  SUPERVISION_CHECK_INTERVAL_MS,
} from '../supervision/Supervisor';
import { takeNativeSeatRun } from '../../lib/seatTurnDeadline';

/* The live text owns a presentation drain for each mounted text block. A run
 * ending waits one frame for the last provider publish to reach React when no
 * pacer has mounted yet, then waits for every queue to show its remaining
 * words and paint the last one. With no chat surface mounted there is no
 * visible queue to drain. */
const liveTextDrains = new Set<() => Promise<void>>();

function currentLiveTextDrains(): (() => Promise<void>)[] {
  return [...liveTextDrains];
}

export function registerLiveTextDrain(drain: () => Promise<void>): () => void {
  liveTextDrains.add(drain);
  return () => { liveTextDrains.delete(drain); };
}

async function nextPaint(): Promise<void> {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return;
  await new Promise<void>((resolve) => {
    let finished = false;
    const finish = (): void => {
      if (finished) return;
      finished = true;
      window.clearTimeout(fallback);
      resolve();
    };
    const fallback = window.setTimeout(finish, 50);
    window.requestAnimationFrame(finish);
  });
}

export async function drainLiveTextBeforeSettle(): Promise<void> {
  const mounted = currentLiveTextDrains();
  if (mounted.length > 0) {
    await Promise.all(mounted.map((drain) => drain()));
    return;
  }
  await nextPaint();
  await Promise.all(currentLiveTextDrains().map((drain) => drain()));
}

/** The event kinds that put a new visible thing in the thread, and therefore
 *  end whatever thinking pass was running. `usage`, successful tool results,
 *  `run-start` and `notice` are deliberately absent: they say nothing about
 *  what the model is doing, and closing a live pass on one would stamp a
 *  figure short. */
const ENDS_A_PASS: ReadonlySet<string> = new Set([
  'text-delta', 'tool-call', 'read', 'wrote', 'page', 'run-end',
]);

/**
 * Could sending it again plausibly work? Derived from the detail string the
 * adapter formatted, because the ProviderEvent shape is frozen and carries
 * words, not flags. The mapping is CHAT_PROVIDERS section 4's table:
 * capacity and transport faults retry; a refused credential or a bad
 * request does not, those need a different door.
 */


const ENGINE_BUSY = /a chat turn is already running|that run is already in flight|runs one turn at a time/i;

export function engineBusy(detail: string): boolean {
  return ENGINE_BUSY.test(detail);
}

export function retryableDetail(detail: string): boolean {
  if (engineBusy(detail)) return true;
  if (/^HTTP 4(0[013489]|1\d|2[0-8])/.test(detail)) return false;
  if (/^HTTP 429/.test(detail)) return true;
  if (/^HTTP 5\d\d/.test(detail)) return true;
  if (detail.startsWith('overloaded_error')) return true;
  if (detail.startsWith('no route to the provider')) return true;
  if (detail.startsWith('the stream broke')) return true;
  if (detail.startsWith('the stream ended without')) return true;
  return false;
}

/**
 * Acquire the one run slot AND put the presentation store on it, before any
 * awaited send work (RUNLAWS, r18 P1 two). This is the surface's door: the
 * registry's acquisition is atomic and synchronous, the store adopts the
 * token in the same tick, so from the gesture's own frame the composer is
 * held and no sibling send can slip a second stream in. Null is the
 * refusal: a run is in flight somewhere, and the caller keeps the draft.
 */
export function acquireTurn(threadId: string, projectId = ''): RunHandle | null {
  const run = acquireRun(threadId);
  if (run === null) return null;
  useChatStore.getState().requestTurn(run.token, projectId, threadId);
  return run;
}

/** Ask the exact live generation to stop and expose only that request until
 * the provider confirms the end. Repeated asks are harmless. */
export function stopTurn(threadId: string, expectedGeneration?: number): boolean {
  const store = useChatStore.getState();
  const token = store.runToken;
  const ownsRequest = token !== null
    && store.run.kind !== 'idle'
    && store.run.threadId === threadId
    && (expectedGeneration === undefined || token.generation === expectedGeneration);
  const alreadyStopping = ownsRequest && store.run.kind === 'stopping';
  const accepted = ownsRequest
    && token !== null
    && runAcceptsEvents(token);
  if (!accepted && !alreadyStopping) return false;
  cancelRun(threadId);
  if (accepted && token !== null) {
    store.setRun(token, {
      kind: 'stopping',
      threadId,
      at: new Date().toISOString(),
    });
  }
  return true;
}

/**
 * WHAT BECAME OF ONE TURN, for the caller that acquired the slot.
 *
 * `settled` is the ordinary end and covers every outcome the thread can
 * carry: an answer, a stop, a failure. `busy` is the one end that leaves the
 * thread untouched, because the engine refused to start the run at all and
 * there is nothing to say about a turn that never ran; the surface holds the
 * turn and runs it again.
 */
export type TurnOutcome =
  | { kind: 'settled' }
  | { kind: 'busy'; detail: string };

/**
 * Run one assistant turn on THE THREAD ITS ACQUISITION NAMES. The caller has
 * already acquired the run slot (`acquireTurn`) and appended the user message
 * through ChatService; this streams the reply and settles it. Never throws
 * for operational failures: the thread carries the outcome. Every store write
 * presents the acquisition's token, and the finally releases ONLY what the
 * token still owns, so a run that outlived a takeover mutates nothing.
 */





export const FIRST_EVENT_DEADLINE_MS = 300_000;



export const NEVER_STARTED_DETAIL =
  'nothing started this turn: no provider work began within five minutes of the send, so it was closed. Sending again is safe.';



async function* firstEventOrDeadline(
  inner: AsyncIterable<ProviderEvent>,
  ms: number,
  onTimeout: () => void,
): AsyncIterable<ProviderEvent> {
  const it = inner[Symbol.asyncIterator]();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<'deadline'>((resolve) => {
    timer = setTimeout(() => resolve('deadline'), ms);
  });
  try {
    const first = await Promise.race([it.next(), deadline]);
    if (first === 'deadline') {
      onTimeout();
      /* The inner iterator is told to wind down, and NOT awaited: a path
       * stalled enough to hit this deadline cannot be trusted to answer a
       * return() either. */
      try { void it.return?.(undefined); } catch { /* its problem, not the turn's */ }
      return;
    }
    if (first.done) return;
    yield first.value;
    while (true) {
      const next = await it.next();
      if (next.done) return;
      yield next.value;
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function runTurn(
  adapter: ProviderAdapter,
  projectId: string,
  request: ProviderRequest,
  /** The acquisition this turn runs under, required: a turn that minted its
   *  own registration inside the loop was the r18 race. `contextSnapshotId`
   *  is PR E: the id of the context record this run was assembled from,
   *  stamped onto the settled message so the disclosure can join answer to
   *  record; a run without a record settles without the stamp, and the
   *  disclosure then says so rather than guessing. `tools` is PR F: the
   *  handlers this run is willing to execute, by name. A tool the model
   *  reaches for that is not in this map is still the error block below,
   *  because a run that quietly ignored a tool call would settle an answer
   *  the model believed was incomplete. */
  opts: {
    run: RunHandle;
    /** Immutable user message that spawned this turn and every progress card. */
    spawnMessageId?: string;
    contextSnapshotId?: string;
    tools?: Record<string, (input: unknown) => Promise<ChatContentBlock>>;
    /** A browser page the seat actually visited, offered to the chat
     * workspace while its browser viewer is open. The surface decides whether
     * that viewer is standing there; this loop only relays the provider fact. */
    onPage?: (page: { url: string; title: string }) => void;
  },
): Promise<TurnOutcome> {
  const { token, signal } = opts.run;
  /* THE ACQUISITION IS THE AUTHORITY FOR THE THREAD, and it is the only one.
   * This function used to take a `threadId` of its own beside the token, and
   * compared them nowhere: a caller could acquire for thread A and run on
   * thread B, so the registry, the presentation slot and STOP all addressed
   * A while the live blocks and the settled assistant message were written to
   * B, and STOP on B could not abort the run writing to it. There is no
   * second thread to disagree with now. */
  const threadId = token.threadId;
  const resolvedSpawnMessageId = opts.spawnMessageId
    ?? [...request.messages].reverse().find((message) => message.role === 'user')?.id;
  const spawnMessageId = resolvedSpawnMessageId ?? token.threadId;
  const supervisionStartedAt = Date.now();
  void armSeatRunSupervision({
    projectId,
    threadId,
    runRef: { kind: 'opaque', adapter: adapter.id, id: `${threadId}:${supervisionStartedAt}` },
    now: supervisionStartedAt,
  });
  const store = useChatStore.getState();
  store.requestTurn(token, projectId, threadId);

  /* THE FIRST EVENT DEADLINE's two hands. `neverStarted` is read at every
   * settle below so the thread gets the honest sentence, and the derived
   * controller tells a provider path that DOES honour signals to stop
   * spending. STOP still travels on the original signal, and the stop branch
   * in the catch reads the ORIGINAL signal, so a deadline abort can never
   * masquerade as the human's stop. */
  let neverStarted = false;
  const derived = new AbortController();
  const forwardAbort = (): void => derived.abort();
  if (signal.aborted) derived.abort();
  else signal.addEventListener('abort', forwardAbort, { once: true });

  const blocks: ChatContentBlock[] = [];
  let providerRunRef: ProviderRunRef | undefined;
  let legacyProviderRunId: string | undefined;
  let transcriptIds: string[] | undefined;
  let assistantText = '';
  let supervisionReportedAt = supervisionStartedAt;
  let supervisedWorkers = '';

  /* THE LIVE TAP, added with PR D: every event that changes the folded
   * blocks publishes a snapshot to the presentation store, so the surface
   * streams the same blocks this loop will settle, one fold in one place
   * (CHAT_SPEC section 5.7's visible stream). Shallow copies, because the
  * store must see fresh objects where a block mutated in place. */
  const publish = (): void => {
    if (!runAcceptsEvents(token)) return;
    const snapshot = blocks.map((block) => ({ ...block }));
    useChatStore.getState().publishTurn(token, snapshot);
    const workers = snapshot.filter(
      (block): block is Extract<ChatContentBlock, { kind: 'agent' }> => block.kind === 'agent',
    ).filter((worker) => !worker.done);
    const newest = workers[workers.length - 1];
    const workerKey = workers.map((worker) => worker.agentId).join('\u0000');
    const now = Date.now();
    if (workerKey === supervisedWorkers
      && now - supervisionReportedAt < SUPERVISION_CHECK_INTERVAL_MS) return;
    supervisedWorkers = workerKey;
    supervisionReportedAt = now;
    void reportSeatRunSupervision(projectId, threadId, {
      workerIds: workers.map((worker) => worker.agentId),
      summary: newest
        ? `Waiting on a worker: ${newest.task}`
        : 'The chat turn reported progress.',
    });
  };

  /* ONE THINKING PASS, TIMED BY ITSELF.
   *
   * The duration used to be measured from the first thinking word of the TURN
   * to the first word of the answer, on one variable that was never reset. So
   * a second pass in the same turn reported the whole turn's elapsed time, and
   * a pass followed by a tool receipt rather than by words was never stamped
   * at all and the fold said THOUGHT with no figure.
   *
   * The stream carries the pass's own start and stop (`content_block_start`
   * and `content_block_stop` of a thinking block, measured 2026-08-25 against
   * two real captures), so the block is opened when the pass opens, closed
   * when it closes, and the figure between the two is the pass. A pass that
   * shared no words still exists here, because it really happened; the thread
   * says so rather than drawing an empty fold. */
  let thinkingAt: number | null = null;
  let thinkingFrom = 0;

  const closeThinking = (): void => {
    if (thinkingAt === null) return;
    const block = blocks[thinkingAt];
    if (block && block.kind === 'thinking' && block.ms === undefined) {
      block.ms = Date.now() - thinkingFrom;
    }
    thinkingAt = null;
  };

  const openThinking = (): void => {
    closeThinking();
    thinkingFrom = Date.now();
    thinkingAt = blocks.length;
    blocks.push({ kind: 'thinking', text: '' });
  };

  /* THE CURRENT RUN OF WORDS.
   *
   * The answer's words used to accumulate into one growing `text` block, and
   * a text block is drawn line by line as paragraphs, so a fenced code block
   * inside an answer reached the thread as prose: the fence markers on
   * screen in the body face, no strip, no language, no COPY, no monospace.
   * The CHATFLOW proof caught it on the first real recorded turn, because
   * asking a model for a command is how anyone gets a fence.
   *
   * So the raw words are held here and READ into blocks on every delta by
   * lib/fences.ts, and the blocks they produced are replaced in place. The
   * run begins where the words began, which is why the index is kept: a
   * receipt or an error in the middle of an answer ends one run and the next
   * words start a fresh one under it, exactly as they did before. */
  let textRunStart: number | null = null;
  let textRunRaw = '';

  /** Drop trailing text blocks whose whole content is this sentence, so an
   *  error the run also spoke as its answer is drawn once, as the error.
   *  Only an EXACT match goes: a real answer that merely mentions the failure
   *  keeps its words, because it said more than the failure did. */
  const dropTextEqualTo = (sentence: string): void => {
    const want = sentence.trim();
    while (blocks.length > 0) {
      const last = blocks[blocks.length - 1];
      if (last.kind === 'text' && last.text.trim() === want) {
        blocks.pop();
      } else {
        break;
      }
    }
  };

  const appendSettledMessage = async (
    requested: 'settled' | 'stopped',
    extra: Partial<ChatMessage>,
  ): Promise<void> => {
    const message = await commitRunMessage(token, projectId, requested, (claimed) => ({
      id: mintMessageId(),
      threadId,
      projectId,
      role: 'assistant',
      content: blocks,
      createdAt: new Date().toISOString(),
      ...(resolvedSpawnMessageId ? { replyToMessageId: spawnMessageId } : {}),
      ...(providerRunRef ? { providerRunRef } : {}),
      ...(legacyProviderRunId ? { providerRunId: legacyProviderRunId } : {}),
      ...(transcriptIds && transcriptIds.length > 0 ? { transcriptIds } : {}),
      ...(opts.contextSnapshotId ? { contextSnapshotId: opts.contextSnapshotId } : {}),
      ...extra,
      ...(claimed === 'stopped' ? { stopped: true } : {}),
    }));
    if (message === null) return;
    

    const shown = useSurfaceStore.getState().surface;
    useChatStore.getState().recordArrival({
      messageId: message.id,
      projectId,
      threadId,
      projectAcknowledged: shown.kind === 'chat' && shown.projectId === projectId,
    });
  };

  /* ONE TERMINAL PROMISE OWNS THE ORDER. A rejected iterator reaches the
   * catch after partial blocks exist, while a completed iterator settles in
   * the switch above. Sharing this promise means neither route can drain or
   * append a second time, even when the first cleanup step itself rejects. */
  let terminalCleanup: Promise<void> | null = null;
  const cleanupAndSettle = async (
    extra: Partial<ChatMessage>,
    preserve?: { original: unknown },
  ): Promise<void> => {
    if (!terminalCleanup) {
      terminalCleanup = (async () => {
        closeThinking();
        await drainLiveTextBeforeSettle();
        const requested = extra.stopped === true || signal.aborted ? 'stopped' : 'settled';
        await appendSettledMessage(requested, extra);
      })();
    }
    try {
      await terminalCleanup;
    } catch (cleanupError) {
      if (preserve) throw preserve.original;
      throw cleanupError;
    }
  };

  try {
    const events = firstEventOrDeadline(
      adapter.stream(request, derived.signal),
      FIRST_EVENT_DEADLINE_MS,
      () => { neverStarted = true; derived.abort(); },
    );
    for await (const event of events) {
      if (!runAcceptsEvents(token)) {
        /* STOP IS A REQUEST UNTIL THE STREAM ENDS. A provider may already
         * have one or more chunks in flight when its abort arrives. Those
         * bytes still belong to this cancelled generation, but they are not
         * proof that it stopped and they may not enter its settled answer.
         * Keep the run slot, refuse every nonterminal event, and use any run
         * end only to confirm the old producer cannot speak again. Its stated
         * reason cannot run completion or failure work after cancellation. */
        if (!signal.aborted || event.kind !== 'run-end') continue;
        await cleanupAndSettle({ stopped: true });
        return { kind: 'settled' };
      }
      /* Anything that is not more words ends the run of words, so whatever
       * this event pushes stands below them and the next words open a new
       * run beneath it. */
      if (event.kind !== 'text-delta') {
        textRunStart = null;
        textRunRaw = '';
      }
      /* ANYTHING THAT IS A NEW VISIBLE THING ENDS THE PASS, whether or not the
       * adapter said so. An adapter that reports the stop reports it and this
       * is a no-op; an adapter that only sends deltas still gets a stamped
       * fold, measured to the moment the pass stopped being what the turn was
       * doing. Bookkeeping events (usage, successful tool results, DMUX's own
       * notices) are not new visible things and leave a running pass running. */
      if (ENDS_A_PASS.has(event.kind)
        || event.kind === 'tool-denial'
        || (event.kind === 'tool-result' && event.outcome.status === 'failed')) {
        closeThinking();
      }
      switch (event.kind) {
        case 'run-start':
          providerRunRef = providerRunRefFrom(event, adapter.id);
          legacyProviderRunId = typeof event.providerRunId === 'string'
            ? event.providerRunId
            : undefined;
          useChatStore.getState().streamTurn(token, {
            kind: 'streaming',
            threadId,
            at: new Date().toISOString(),
            ...(resolvedSpawnMessageId ? { anchorMessageId: spawnMessageId } : {}),
            ...(providerRunRef ? { providerRunRef } : {}),
            ...(legacyProviderRunId ? { providerRunId: legacyProviderRunId } : {}),
          });
          if (providerRunRef) {
            void armSeatRunSupervision({ projectId, threadId, runRef: providerRunRef });
          }
          void reportSeatRunSupervision(projectId, threadId, {
            summary: 'The chat turn started.',
          });
          {
            const nativeRun = providerRunRef ? takeNativeSeatRun(providerRunRef) : undefined;
            if (nativeRun && providerRunRef) {
              void armSeatRunSupervision({
                projectId,
                threadId,
                runRef: providerRunRef,
                nativeRun,
              });
            }
          }
          supervisionReportedAt = Date.now();
          break;
        case 'thinking-start': {
          openThinking();
          publish();
          break;
        }
        case 'thinking-delta': {
          /* A delta with no start in front of it opens its own pass, so an
           * adapter that reports only words still draws one fold per run of
           * them. */
          if (thinkingAt === null) openThinking();
          (blocks[thinkingAt!] as { text: string }).text += event.text;
          publish();
          break;
        }
        case 'thinking-end': {
          closeThinking();
          publish();
          break;
        }
        case 'text-delta': {
          if (textRunStart === null) {
            textRunStart = blocks.length;
            textRunRaw = '';
          }
          textRunRaw += event.text;
          assistantText += event.text;
          blocks.splice(textRunStart, blocks.length - textRunStart, ...splitFences(textRunRaw));
          publish();
          break;
        }
        case 'tool-call': {
          /* A tool this run offered is executed here and its OUTCOME becomes
           * a block, so the thread shows what the model asked for and what
           * came of it. A tool this run did not offer is a fact the thread
           * must show rather than lose: the model believed it was calling
           * something, and an answer that quietly dropped that would be
           * settling an incomplete turn as a complete one.
           *
           * NO HANDLER RESULT GOES BACK TO THE PROVIDER in this build. A seat
           * CLI may receive its MCP transport acknowledgment, but the card is
           * the durable result, whether the starting ask sent it or the loop
           * left it for confirmation. */
          const handler = opts.tools?.[event.name];
          if (handler) {
            try {
              blocks.push(await handler(event.input));
            } catch (err) {
              blocks.push({
                kind: 'error',
                detail: `the tool ${event.name} failed (${err instanceof Error ? err.message : String(err)})`,
                provider: adapter.id,
                retryable: false,
              });
            }
          } else {
            blocks.push({
              kind: 'error',
              detail: `the model asked for a tool (${event.name}), and this run offered no tool by that name`,
              provider: adapter.id,
              retryable: false,
            });
          }
          publish();
          break;
        }
        case 'read':
        case 'wrote':
        case 'page':
        case 'step':
        case 'agent':
        case 'agent-status':
        case 'tool-result':
        case 'tool-denial': {
          const folded = foldProviderEventBlocks(
            blocks,
            [event],
            resolvedSpawnMessageId,
          );
          if (folded !== blocks) {
            blocks.splice(0, blocks.length, ...folded);
            publish();
          }
          if (event.kind === 'page') opts.onPage?.({ url: event.url, title: event.title });
          break;
        }
        case 'notice': {
          /* DMUX'S OWN NARRATION, written the instant it is true and never
           * folded into the answer. No provider said it and no person typed
           * it, so a system turn is the honest author and one mono line is
           * the treatment the thread already has for one (CHAT_PROVIDERS
           * section 2's account move). It lands BEFORE the settled answer
           * because it is a fact about the run that produced it. */
          /* A NOTICE THAT NAMES A WORKSPACE IS A THING TO ACT ON, so it keeps
           * its facts rather than being flattened into a sentence. The
           * workspace ladder's line is the first of that kind: it says the
           * project's path was not on the host that ran the turn, and the
           * project record behind it is one the operator can edit. The block
           * carries the path, the host and where the turn ran; the thread
           * draws the same quiet mono line either way. */
          await appendMessage({
            id: mintMessageId(),
            threadId,
            projectId,
            role: 'system',
            content: [event.workspace
              ? { kind: 'workspace', detail: event.text, workspace: event.workspace }
              : { kind: 'text', text: event.text }],
            createdAt: new Date().toISOString(),
          });
          break;
        }
        case 'usage':
          /* In memory facts of the live run; CHAT_DATA section 5 keeps them
           * out of the file. */
          break;
        case 'run-end': {
          transcriptIds = event.transcriptIds;
          if (event.reason === 'complete') {
            if (!event.detail) {
              const receipts = await applyProjectMemoryRoute(
                projectId,
                memoryWriterFor(request.binding, providerRunRef, adapter.id),
                assistantText,
              );
              

              if (receipts.length > 0) {
                for (let i = blocks.length - 1; i >= 0; i -= 1) {
                  const block = blocks[i];
                  if (block.kind !== 'text') continue;
                  if (!block.text.includes(PROJECT_MEMORY_MARKER)) continue;
                  const kept = block.text
                    .split(/\r?\n/)
                    .filter((line) => !line.startsWith(PROJECT_MEMORY_MARKER))
                    .join('\n')
                    .replace(/\n{3,}/g, '\n\n')
                    .trim();
                  if (kept) blocks[i] = { ...block, text: kept };
                  else blocks.splice(i, 1);
                }
              }
              blocks.push(...receipts);
            }
            if (event.detail) {
              dropTextEqualTo(event.detail);
              blocks.push({
                kind: 'error',
                detail: event.detail,
                provider: adapter.id,
                retryable: false,
                ...(event.workspace ? { workspace: event.workspace } : {}),
              });
            }
            

            if (blocks.length === 0) {
              blocks.push({
                kind: 'error',
                detail: 'The turn finished without saying anything. Sending again is safe.',
                provider: adapter.id,
                retryable: true,
              });
            }
            await cleanupAndSettle({});
          } else if (event.reason === 'stopped') {
            await cleanupAndSettle({ stopped: true });
          } else {
            const detail = event.detail ?? 'the provider failed without saying why';
            

            if (blocks.length === 0 && engineBusy(detail)) {
              return { kind: 'busy', detail };
            }
            

            dropTextEqualTo(detail);
            /* THE WORKSPACE RIDES ON THE BLOCK, when the run that failed had
             * one. It is what makes a refusal openable instead of inert: the
             * bubble can then name the path that was checked and the host that
             * checked it, and offer the door that changes them. Absent for an
             * adapter that posts a request, which has no workspace at all. */
            blocks.push({
              kind: 'error',
              detail,
              provider: adapter.id,
              retryable: event.reason === 'timeout' || retryableDetail(detail),
              ...(event.workspace ? { workspace: event.workspace } : {}),
            });
            await cleanupAndSettle({});
          }
          return { kind: 'settled' };
        }
        default:
          break;
      }
    }
    /* An adapter that ends its iterator without a run-end broke its own
     * contract; the thread still gets the truth. A turn the DEADLINE closed
     * gets ITS truth, which is different and more useful: nothing started,
     * and sending again is safe. */
    blocks.push({
      kind: 'error',
      detail: neverStarted ? NEVER_STARTED_DETAIL : 'the provider stream ended without settling',
      provider: adapter.id,
      retryable: true,
    });
    await cleanupAndSettle({});
    return { kind: 'settled' };
  } catch (err) {
    

    if (terminalCleanup) throw err;
    if (signal.aborted) {
      await cleanupAndSettle({ stopped: true }, { original: err });
      return { kind: 'settled' };
    }
    /* A deadline abort that surfaced as a rejection is still the deadline's
     * story, not the rejection's. */
    if (neverStarted) {
      blocks.push({ kind: 'error', detail: NEVER_STARTED_DETAIL, provider: adapter.id, retryable: true });
      await cleanupAndSettle({}, { original: err });
      return { kind: 'settled' };
    }
    const detail = err instanceof Error ? err.message : String(err);
    if (blocks.length === 0 && engineBusy(detail)) return { kind: 'busy', detail };
    dropTextEqualTo(detail);
    blocks.push({
      kind: 'error',
      detail: `the turn ended without an answer (${detail})`,
      provider: adapter.id,
      retryable: true,
    });
    await cleanupAndSettle({}, { original: err });
    return { kind: 'settled' };
  } finally {
    void settleSeatRunSupervision(projectId, threadId);
    signal.removeEventListener('abort', forwardAbort);
    /* The store first, then the registry, and every step by token: a slot
     * this token no longer owns is left exactly alone (the r18 races: run
     * A's finally clearing run B's stream, a blind endRun deleting run C's
     * controller). The registry frees LAST, so nothing can acquire until
     * the presentation slot is honestly idle. */
    useChatStore.getState().settleTurn(token);
    endRun(token);
  }
}

/**
 * Switch a thread's binding, CHAT_PROVIDERS section 2 exactly: an account
 * move writes one mono system line in the thread; the binding updates; NO
 * history is replayed to the new provider until the next send; and every
 * provider run reference already written stays exactly where it is, metadata
 * about runs that really happened. A model or effort change without an
 * account change updates the binding alone.
 */
export async function switchBinding(
  projectId: string,
  threadId: string,
  current: ProviderBindingInput,
  next: ProviderBindingInput,
): Promise<void> {
  const heldCurrent = normalizeProviderBinding(current);
  const heldNext = normalizeProviderBinding(next);
  const accountMoved = (heldCurrent.accountId ?? heldCurrent.provider)
    !== (heldNext.accountId ?? heldNext.provider);
  if (accountMoved) {
    await appendMessage({
      id: mintMessageId(),
      threadId,
      projectId,
      role: 'system',
      content: [{ kind: 'text', text: `account → ${heldNext.accountId ?? heldNext.provider}` }],
      createdAt: new Date().toISOString(),
    });
  }
  await updateThreadBinding(projectId, threadId, heldNext);
}
