/* The chat domain's types, exactly as CHAT_DATA.md section 1.
 *
 * These are freeze points (GITHUB_WIRING section 2): no other file may
 * redefine them, and the adapter layer translates DMUX's canonical shapes to
 * whatever a provider wants, never the other way round. The canonical
 * conversation is DMUX's own; that is the whole reason an account or model
 * switch cannot lose it.
 *
 * WHY BLOCKS AND NOT MARKDOWN: a receipt, a thinking pass and a delivered
 * file are different FACTS, and the thread has to be able to draw each one
 * its own way (CHAT_SPEC section 5). Markdown inside a text block is still
 * markdown and still rendered; the block kinds are the things markdown
 * cannot say.
 */

import type { ProviderBinding, ProviderRunInput, ProviderRunRef } from './providers';

export interface ChatLoopSource {
  session: string;
  seat: string;
  home: string;
  cwd: string;
  toolId: string;
  offset: number;
}

export type ChatLoopProof = ChatLoopSource & (
  | { kind: 'armed'; scheduledFor: number }
  | { kind: 'stopped'; cancelledWakeups: number }
  | { kind: 'fired' }
);

export type ChatLoopView =
  | { kind: 'armed'; nextTick: number; version: number }
  | { kind: 'stopping'; nextTick: number; version: number }
  | { kind: 'stopped'; version: number }
  | { kind: 'inactive'; version: number }
  | { kind: 'fault'; nextTick: number | null; version: number; detail: string };

export interface ChatThread {
  id: string;                    // 'thr_' + ulid
  projectId: string;
  title?: string;                // absent until the first user message names it
  providerBinding: ProviderBinding;
  createdAt: string;             // ISO 8601, always UTC
  updatedAt: string;
  /** THE ROW'S REVISION, moved by EVERY mutation of this row and by nothing
   * else. Two windows share one index.json and each holds its own cache of it,
   * so a write has to know which record of a thread is the later one. It cannot
   * ask `updatedAt`: an archive, a restore, a rename and a binding change all
   * leave that where it was, so the merge could not see any of them and one
   * window's write undid the other's. A monotonic ulid, so it sorts as a
   * string; absent on a row written by a build that predates it. */
  rev?: string;
  /** A row that has been deleted, kept as a tombstone rather than removed. A
   * row simply ABSENT from a window's list is a row that window has not heard
   * of, and the index merge takes those two facts as the opposites they are. */
  deletedAt?: string;
  archivedAt?: string;
  /** A completed handover is kept on both thread rows. The old row points
   * forward, and the fresh row points back to the conversation it replaced. */
  handedOverToThreadId?: string;
  handedOverFromThreadId?: string;
  handedOverAt?: string;
  handoverBatonPath?: string;
}

/** A durable thing the seat produced beside its prose. The record lives on
 * the settled message that introduced it, so its identity and its place in
 * the thread survive together without a second store. */
export type ChatArtifactKind =
  | 'file'
  | 'report'
  | 'screenshot'
  | 'page'
  | 'diff'
  | 'inbox-note'
  | 'baton';

/** One file in a comparison. Each side names its own host because a review
 * may compare a local file with the copy a seat wrote on another machine. */
export interface ChatArtifactComparisonSide {
  path: string;
  host?: string;
}

/** Where an artifact can be opened from. The discriminator makes every
 * record name exactly one source. `host` keeps the delivery convention:
 * `mac` is this Mac, `server` is the estate host, and any other non-empty word
 * is relayed as the named host. */
export type ChatArtifactSource =
  | { kind: 'web'; url: string }
  | { kind: 'file'; path: string; host?: string; body?: string }
  | { kind: 'inline'; body: string; language?: string }
  | {
    kind: 'comparison';
    left: ChatArtifactComparisonSide;
    right: ChatArtifactComparisonSide;
  };

export interface ChatArtifact {
  id: string;                    // 'art_' + ulid
  kind: ChatArtifactKind;
  title: string;
  source: ChatArtifactSource;
  threadId: string;
  messageId: string;
  createdAt: string;
  /** The source block's position keeps the chip at the exact point where the
   * artifact appeared. Explicit artifacts such as a baton need no block. */
  blockIndex?: number;
}



export interface ChatWorkspaceNote {
  /** The path the project names, as the operator spelled it. */
  path: string;
  /** The host the turn ran on. Blank is the workspace server. */
  host: string;
  /** The path that host actually tested, tilde expanded there. */
  checked?: string;
  /** The directory the turn ran in, when one was reached. */
  ranIn?: string;
  

  rung?: 'project' | 'mirror' | 'lane' | 'home';
  /** Whether his Mac mount was on that host, when the path tested was under
   *  it. `unrelated` is every path that is not. See `dmux_pty::SeatMacMount`:
   *  a folder missing from a live mount and a mount that is gone are different
   *  facts with opposite cures, and only the host can tell them apart. */
  mount?: 'unrelated' | 'present' | 'absent';
}



export interface ThreadHandover {
  /** Who wrote the body. 'dmux' is the app's own notes; a seat run id is a
   *  model that was asked to write them. */
  by: string;
  /** How the body was made. 'mechanical' cannot fabricate: it is built from
   *  the covered messages alone. */
  method: 'mechanical' | 'seat';
  /** How well the writer is known, in memoryWriterFor's own vocabulary, so a
   *  reader can tell a measured run from a claimed one. */
  basis: 'observed' | 'declared' | 'reported not yet measured';
  /** ISO 8601 UTC, from the clock, in the same act as the write. */
  at: string;
  /** The first message these notes account for, inclusive. */
  fromMessageId: string;
  /** The last message these notes account for, inclusive, and THE BOUNDARY. */
  toMessageId: string;
  /** How many messages they account for. */
  messages: number;
  /** What those messages cost on the wire, by the one estimator. */
  estimatedTokens: number;
  /** The record these notes continue, so a chain of refreshes is walkable. */
  afterHandoverId?: string;
  /** The notes themselves, capped. */
  body: string;
  /** The mechanical spine, kept BESIDE a model written body so the facts have
   *  a floor that cannot have been invented. Absent when body IS the spine. */
  facts?: string;
  /** DMUX wrote the body itself because the model pass could not. */
  degraded?: true;
}

/** The glyphs a timeline row can wear. A closed set on purpose: the row's
 *  sentence is written for a person and cannot be parsed for a picture, so the
 *  writer names the picture itself. */
export type FlowIcon =
  | 'command'
  | 'skill'
  | 'search'
  | 'tasks'
  | 'agents'
  | 'file'
  | 'page'
  | 'failure'
  | 'thought';

/** One file or page fact that becomes true only after its tool succeeds. */
export type ChatToolReceipt =
  | { kind: 'read'; path: string; lines?: number; host?: string; toolId?: string }
  | { kind: 'wrote'; path: string; created?: boolean; toolId?: string }
  | { kind: 'page'; url: string; title: string; toolId?: string };

export const CHAT_TOOL_FAILURE_DETAILS = [
  'The command did not finish',
  'The file could not be read',
  'The page could not be fetched',
  'The file could not be changed',
  'The file could not be saved',
  'The file search did not finish',
  'The web search did not finish',
  'The task list could not be updated',
  'The worker could not finish',
  'The skill did not finish',
  'The tool could not finish',
] as const;

export type ChatToolFailureDetail = typeof CHAT_TOOL_FAILURE_DETAILS[number];

export type ChatToolDenialDetail =
  | 'Permission was requested, denied, and the tool did not run'
  | 'The permission rule denied the tool before it ran'
  | 'Permission was denied and the tool did not run'
  | 'The question was declined and the tool did not run'
  | 'The tool request was cancelled before it ran';

export type ChatToolDenialAction =
  | 'Approve the request, then try again'
  | 'Change the permission mode, then try again'
  | 'Answer the question, then try again'
  | 'Try the tool again';

/** One tool id's lifecycle, with closed app words for settled failures. */
export type ChatToolOutcome =
  | { status: 'pending' }
  | { status: 'succeeded' }
  | { status: 'failed'; detail: ChatToolFailureDetail }
  | {
      status: 'denied';
      detail: ChatToolDenialDetail;
      action: ChatToolDenialAction;
    };

/** The receipt while it is not yet a confirmed file or page fact. */
export interface ChatToolOutcomeBlock {
  kind: 'tool-outcome';
  toolId: string;
  outcome: Exclude<ChatToolOutcome, { status: 'denied' }>;
  receipt?: ChatToolReceipt;
}

export interface ChatToolDenialBlock {
  kind: 'tool-denial';
  toolId: string;
  outcome: Extract<ChatToolOutcome, { status: 'denied' }>;
}

export type ChatContentBlock =
  | { kind: 'text'; text: string }
  /* DMUX's own narration about where a turn ran, drawn as the one quiet mono
   * line a system turn already has, and openable because the fact under it is
   * a project record the operator can change. */
  | { kind: 'workspace'; detail: string; workspace: ChatWorkspaceNote }
  /* ONE CONTEXT REFRESH. A system row, so neither adapter can put it on the
   * wire as anybody's words, and the assembler reads it as a fragment plus a
   * boundary instead. `detail` is the one quiet sentence the row draws. */
  | { kind: 'handover'; detail: string; record: ThreadHandover }
  | { kind: 'thinking'; text: string; ms?: number }
  

  | { kind: 'step'; icon: FlowIcon; text: string; toolId?: string }
  /* ONE SUB-AGENT THE SEAT STARTED, and what it is doing right now. The
   * agents card draws one tile per block, keyed by `agentId`, so a later word
   * about the same agent replaces the earlier one IN PLACE and the card never
   * reflows while its chips change (the brief's own rule). */
  | {
    kind: 'agent';
    agentId: string;
    task: string;
    status: string;
    done?: boolean;
    /** The user message whose turn spawned this worker. Live projections
     * require it; old persisted records may predate it. */
    anchorMessageId?: string;
  }
  | ChatToolReceipt
  | ChatToolOutcomeBlock
  | ChatToolDenialBlock
  | { kind: 'delivered'; label: string; path?: string; body?: string; language?: string }
  | { kind: 'task'; taskId: string }
  | {
    kind: 'error';
    detail: string;
    provider?: string;
    retryable: boolean;
    /** Present when the run that failed was a seat turn, so the refusal can
     *  name the workspace it was about and offer the door that fixes it. */
    workspace?: ChatWorkspaceNote;
  };

export interface ChatReference {
  kind: 'file' | 'agent' | 'task' | 'browser-tab';
  id: string;                    // path, agentId, taskId, tabId
  label: string;
  /** A file attachment's size in bytes, measured at attach time on the Mac
   *  before the upload. It is what lets the turn delivery say a large file's
   *  size without pulling the file over the transport, and it is optional
   *  because a pasted server path and every reference written before
   *  2026-08-25 never measured one. */
  bytes?: number;
}

export interface ChatMessage {
  id: string;                    // 'msg_' + ulid, monotonic so a jsonl tail sorts
  threadId: string;
  projectId: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: ChatContentBlock[];
  references?: ChatReference[];
  createdAt: string;
  stopped?: true;                // a cancelled run keeps what it said
  /** The user message this assistant turn answers. Additive for old files. */
  replyToMessageId?: string;
  

  arrivedMidTurn?: true;
  providerRunRef?: ProviderRunRef;
  /** Additive legacy fields read into providerRunRef at every load boundary. */
  providerRunId?: ProviderRunInput;
  providerHome?: string;
  providerCwd?: string;
  /** UUIDs of the transcript assistant records already drawn by this
   * message. A follower uses them only for durable deduplication. */
  transcriptIds?: string[];
  taskIds?: string[];
  contextSnapshotId?: string;    // joins to the provenance record
  /** Additive for backward compatibility. A phase one build ignores this
   * field and still reads the unchanged content blocks. */
  artifacts?: ChatArtifact[];
  

  origin?: 'task-loop';
}

/**
 * The state of the one run a thread can have in flight. IN MEMORY ONLY:
 * CHAT_DATA section 5 lists the stream in flight as never persisted.
 *
 * The shape is derived here rather than copied, from the package's own
 * honesty rule (README rule 2, and the browser's launch-requested law):
 * ASKED FOR is never OBSERVED, so a send that has produced no event yet is
 * `requested` and only a provider event makes it `streaming`. `stopping`
 * is the human's cancel before the provider has confirmed the end.
 */
export type ChatRunState =
  | { kind: 'idle' }
  | { kind: 'requested'; threadId: string; at: string }
  | {
    kind: 'streaming';
    threadId: string;
    at: string;
    anchorMessageId?: string;
    providerRunRef?: ProviderRunRef;
    providerRunId?: string;
  }
  | { kind: 'stopping'; threadId: string; at: string };
