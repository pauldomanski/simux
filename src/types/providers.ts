/* The provider layer's types: CHAT_DATA.md section 2 and CHAT_PROVIDERS.md
 * section 1, verbatim where they are written and named where they are only
 * named.
 *
 * THE ONE RULE THAT MAKES THE DOORS REAL: the UI never constructs a provider
 * payload. The same thread runs through a different adapter and the messages
 * do not change; only the adapter knows what its provider's wire shape is.
 *
 * `credentialRef` is a NAME, never a secret. The token lives in the
 * Keychain; estate.json and every chat file hold only the reference string
 * (CHAT_DATA section 3 rule 6).
 */

import type {
  ChatMessage,
  ChatToolOutcome,
  ChatToolReceipt,
  ChatWorkspaceNote,
  FlowIcon,
} from './chat';

/* THE ONE PROVIDER EFFORT VOCABULARY. Every effort a binding may carry is one
 * of these words and no others, and this tuple is the single place the list is
 * written down. The order is the ladder's own, low through max, and it is the
 * seat CLI's own set (SEAT_EFFORT_LEVELS, read off `claude --help` 2.1.241,
 * whose menu prints the `xhigh` level as `Extra High`).
 *
 * It is declared `as const` so the tuple is the SOURCE and the type below is
 * DERIVED from it: adding or retiring a level is one edit here that widens the
 * type, the guard and every consumer together. That is the whole point. The
 * binding type, the persisted decoder and the picker each used to spell this
 * set out on their own, and the copies drifted: the frozen decoder still read
 * `low | medium | high | max`, so a thread saved at `xhigh` came back with no
 * effort at all after a cold load. One list cannot drift from itself. */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

/** One provider effort level, derived from the canonical tuple so the word
 *  list and the type can never disagree. */
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

/** True when a value is one of the canonical effort words. The decoder and the
 *  picker both narrow an unknown or a loose string through this rather than
 *  repeating the membership test, because it was exactly that repeated test
 *  that let the set drift and drop `xhigh`. */
export function isEffortLevel(value: unknown): value is EffortLevel {
  return typeof value === 'string' && (EFFORT_LEVELS as readonly string[]).includes(value);
}



export const SEAT_MODEL_ALIASES = ['claude-opus-5-5', 'opus', 'fable', 'sonnet', 'haiku'] as const;

export type SeatModelAlias = (typeof SEAT_MODEL_ALIASES)[number];

/** Loose only at a constructor boundary. A thread owns ProviderBinding after
 * this shape has passed through normalizeProviderBinding. */
export interface ProviderBindingInput {
  provider: string;
  model: string;
  kind?: string;
  accountId?: string;
  reservedOverride?: boolean;
  effort?: EffortLevel;
  credentialRef?: string;
  [key: string]: unknown;
}

interface ProviderBindingFields {
  kind: 'seat' | 'unsupported';
  provider: string;
  model: string;
  accountId?: string;
  reservedOverride?: boolean;
  /* `xhigh` joined 2026-08-24: it is the seat CLI's own level (SEAT_EFFORT_LEVELS,
   * read off `claude --help` 2.1.241, the menu's `Extra High`), and the binding not
   * naming it forced ProviderPicker to cast around its own type. The union is
   * now `EffortLevel`, derived from the one `EFFORT_LEVELS` tuple above, so the
   * word list lives in exactly one place. */
  effort?: EffortLevel;
  credentialRef?: string;        // 'anthropic:account:ops', never a secret
  [key: string]: unknown;
}

export interface SeatProviderBinding extends ProviderBindingFields {
  kind: 'seat';
  provider: 'seat';
  model: SeatModelAlias;
}

export interface UnsupportedProviderBinding extends ProviderBindingFields {
  kind: 'unsupported';
}

export type ProviderBinding = SeatProviderBinding | UnsupportedProviderBinding;

export const UNSUPPORTED_BINDING_SENTENCE = 'This chat uses a provider or model SIMUX cannot run, so pick a supported seat model before sending.';



export const LEGACY_SEAT_MODELS: Readonly<Record<string, SeatModelAlias>> = Object.freeze({
  opus: 'claude-opus-5-5',
  fable: 'fable',
  sonnet: 'sonnet',
  haiku: 'haiku',
  'claude-fable-5': 'fable',
  'claude-opus': 'claude-opus-5-5',
  'claude-opus-4-1': 'claude-opus-5-5',
  'claude-opus-4-5': 'claude-opus-5-5',
  'claude-opus-4-6': 'claude-opus-5-5',
  'claude-opus-4-7': 'claude-opus-5-5',
  'claude-opus-4-8': 'claude-opus-5-5',
  'claude-opus-5': 'claude-opus-5-5',
  'claude-opus-5-5': 'claude-opus-5-5',
  'claude-sonnet-4-5': 'sonnet',
  'claude-sonnet-4-6': 'sonnet',
  'claude-sonnet-5': 'sonnet',
  'claude-haiku-4-5': 'haiku',
  'claude-haiku-4-5-20251001': 'haiku',
});

/** The estate router has one dedicated Fable pool and one Claude pool. */
export function seatRouteFamily(model: string): 'claude' | 'fable' {
  return /(^|-)fable(?:-|$)/i.test(model.trim()) ? 'fable' : 'claude';
}

function plainRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {};
}

/** Decode every old or hand-built binding into the one shape a thread may
 * own. Fields this build does not know stay on the returned record. */
export function normalizeProviderBinding(value: unknown): ProviderBinding {
  const carried = plainRecord(value);
  const provider = typeof carried.provider === 'string' ? carried.provider : 'anthropic';
  const model = typeof carried.model === 'string' ? carried.model : '';
  const alias = carried.kind !== 'unsupported' && (provider === 'seat' || provider === 'anthropic')
    ? LEGACY_SEAT_MODELS[model]
    : undefined;

  if (typeof carried.accountId !== 'string') delete carried.accountId;
  if (carried.reservedOverride !== true) delete carried.reservedOverride;
  if (!isEffortLevel(carried.effort)) delete carried.effort;
  if (typeof carried.credentialRef !== 'string') delete carried.credentialRef;

  if (alias !== undefined) {
    return {
      ...carried,
      kind: 'seat',
      provider: 'seat',
      model: alias,
    } as SeatProviderBinding;
  }
  return {
    ...carried,
    kind: 'unsupported',
    provider,
    model,
  } as UnsupportedProviderBinding;
}

/** A tool the run offers the model. Declared with a schema, executed by a
 *  DMUX service, and its result returns as a tool-result event and a block in
 *  the message (CHAT_PROVIDERS section 5). */
export interface ToolSpec {
  name: string;
  description: string;
  /** JSON schema for the tool's input, handed to the provider verbatim. */
  inputSchema: Record<string, unknown>;
}

export interface ProviderRequest {
  binding: ProviderBinding;
  system: string;                 // assembled, with provenance recorded separately
  messages: ChatMessage[];        // DMUX canonical, the adapter translates
  tools?: ToolSpec[];             // browser tools, file tools, task tools
  maxOutputTokens?: number;
  /** WHERE the turn runs, for an adapter that runs it somewhere rather than
   *  posting it. SEATCHAT: the seat adapter starts the CLI in the project's
   *  own control workspace on the project's own host, so the request has to
   *  be able to say which. Absent for an adapter that speaks HTTP, which has
   *  no workspace to run in. It is still not a provider payload: the UI names
   *  a project, never a command line. */
  workspace?: ProviderWorkspace;
  /** Each user message's rendered attachment delivery, by message id: the
   *  absolute path on the seat's own host, and the inlined content when the
   *  file is small text (services/chat/AttachmentDelivery). The runner
   *  computes it beside the assembled context; the seat adapter lays each
   *  entry under its own message's words in the CLI's user turn, so an
   *  attachment reaches the seat in the turn itself rather than riding only
   *  on a droppable context layer. */
  deliveries?: Record<string, string>;
}

/** The project's CHAT workspace, as a transport can reach it.
 *
 *  IT IS THE CHAT'S AND NOT THE LANE'S since 2026-08-25. A project may say
 *  where its chat runs (`Project.chat`) separately from where its lane runs,
 *  because the seat router that rotates a login mid thread lives on the estate
 *  server while the work can live in a folder on the operator's Mac. The one
 *  reader of that field is `lib/lanes.chatWorkspaceFor`, and what it answers is
 *  what fills this. A project that names no chat workspace fills it with its
 *  lane's own host and path, which is what every request carried before. */
export interface ProviderWorkspace {
  /** The ssh target the turn runs on. Blank is the workspace server, which is the
   *  host whose router can rotate this thread's login between turns. */
  host: string;
  /** The directory the turn PREFERS to run in on that host. It is the first
   *  rung of the core's ladder and not a demand: a host that does not have it
   *  runs the turn in the project's own lane pane, or at its own home, and
   *  says so. */
  cwd: string;
  /** The project's own name, so the core's notice can say whose path it is.
   *  Absent on a request that names no project. */
  project?: string;
  /** The project's own lane on that host, by tmux session name. The ladder's
   *  second rung reads that pane's live cwd. */
  lane?: string;
}

/** A content block that is one thinking pass, by the wire's own type word.
 *  `redacted_thinking` is the same fact with the words withheld at the source,
 *  and the thread draws both the same way: a pass that happened, and shared
 *  nothing. Both adapters read the wire through this, so the two cannot drift
 *  on what counts as thinking. */
export function isThinkingBlock(type: string | undefined): boolean {
  return type === 'thinking' || type === 'redacted_thinking';
}

/** The two paths that identify one seat transcript. Both travel together or
 * neither does, so a caller cannot attach a home to a different cwd. */
export interface ProviderRunLocation {
  home: string;
  cwd: string;
}

/** One provider run, with seat sessions kept inseparable from their seat. */
export type ProviderRunRef =
  | { kind: 'seat'; seat: string; session: string; location?: ProviderRunLocation }
  | { kind: 'opaque'; adapter: string; id: string };

/** The transition input accepted from old adapters and persisted lines. */
export type ProviderRunInput = ProviderRunRef | string;

interface ProviderRunFields {
  providerRunRef?: ProviderRunRef;
  providerRunId?: ProviderRunInput;
  providerHome?: unknown;
  providerCwd?: unknown;
}

export interface ProviderRunDecodeHint {
  adapter?: string;
  providerHome?: unknown;
  providerCwd?: unknown;
}

function providerRunLocation(value: unknown): ProviderRunLocation | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  return typeof row.home === 'string' && row.home.length > 0
    && typeof row.cwd === 'string' && row.cwd.length > 0
    ? { home: row.home, cwd: row.cwd }
    : undefined;
}

function hintedRunLocation(hint: ProviderRunDecodeHint): ProviderRunLocation | undefined {
  return typeof hint.providerHome === 'string' && hint.providerHome.length > 0
    && typeof hint.providerCwd === 'string' && hint.providerCwd.length > 0
    ? { home: hint.providerHome, cwd: hint.providerCwd }
    : undefined;
}

function providerSeat(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !value.includes(':');
}

function providerSession(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !value.includes(':');
}

/** Decode the typed shape and every legacy string without guessing through a
 * second colon. A known opaque adapter keeps its id verbatim. */
export function decodeProviderRunRef(
  value: unknown,
  hint: ProviderRunDecodeHint = {},
): ProviderRunRef | undefined {
  const adapter = hint.adapter?.trim() ?? '';
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const row = value as Record<string, unknown>;
    if (row.kind === 'seat') {
      if (!providerSeat(row.seat) || !providerSession(row.session)) {
        return undefined;
      }
      if (row.location !== undefined && providerRunLocation(row.location) === undefined) return undefined;
      const location = providerRunLocation(row.location) ?? hintedRunLocation(hint);
      return {
        kind: 'seat',
        seat: row.seat,
        session: row.session,
        ...(location ? { location } : {}),
      };
    }
    if (row.kind === 'opaque'
      && typeof row.adapter === 'string' && row.adapter.trim()
      && typeof row.id === 'string' && row.id.trim()) {
      return { kind: 'opaque', adapter: row.adapter, id: row.id };
    }
    return undefined;
  }
  if (typeof value !== 'string' || !value) return undefined;
  if (adapter && adapter !== 'seat') return { kind: 'opaque', adapter, id: value };
  const cut = value.indexOf(':');
  if (cut < 0 || cut !== value.lastIndexOf(':')) {
    return adapter === 'seat' || cut >= 0
      ? undefined
      : { kind: 'opaque', adapter: 'legacy', id: value };
  }
  const seat = value.slice(0, cut);
  const session = value.slice(cut + 1);
  if (!providerSeat(seat) || !providerSession(session)) return undefined;
  const location = hintedRunLocation(hint);
  return { kind: 'seat', seat, session, ...(location ? { location } : {}) };
}

/** Read a message or event through the typed field first, then its additive
 * legacy fields. */
export function providerRunRefFrom(
  value: ProviderRunFields,
  adapter?: string,
): ProviderRunRef | undefined {
  const hint = {
    ...(adapter ? { adapter } : {}),
    providerHome: value.providerHome,
    providerCwd: value.providerCwd,
  };
  return decodeProviderRunRef(value.providerRunRef, hint)
    ?? decodeProviderRunRef(value.providerRunId, hint);
}

/** Add the decoded reference while leaving legacy fields byte compatible. */
export function withProviderRunRef<T extends ProviderRunFields>(value: T): T & {
  providerRunRef?: ProviderRunRef;
} {
  const ref = providerRunRefFrom(value);
  return ref ? { ...value, providerRunRef: ref } : value;
}

export type ProviderEvent =
  | {
    kind: 'run-start';
    providerRunRef?: ProviderRunRef;
    providerRunId?: ProviderRunInput;
    providerHome?: string;
    providerCwd?: string;
  }
  

  | { kind: 'thinking-start' }
  | { kind: 'thinking-delta'; text: string }
  | { kind: 'thinking-end' }
  | { kind: 'text-delta'; text: string }
  | { kind: 'tool-call'; id: string; name: string; input: unknown }
  | {
    kind: 'tool-result';
    id: string;
    outcome: Exclude<ChatToolOutcome, { status: 'denied' }>;
    receipt?: ChatToolReceipt;
  }
  | {
    kind: 'tool-denial';
    id: string;
    outcome: Extract<ChatToolOutcome, { status: 'denied' }>;
  }
  /* THE THREE BELOW ARRIVED WITH SEATCHAT, and each one exists because an
   * adapter that RUNS a turn rather than posting it knows something the
   * frozen set could not carry.
   *
   * `read` and `wrote` are receipts: the CLI runs its own tools and reports
   * what it touched, and the thread draws that with the block kinds it has
   * had since PR B (CHAT_SPEC section 5). Sending them as `tool-call` would
   * be false, because the run offered no such tool and the settled message
   * would say so.
   *
   * `notice` is DMUX's own narration about the run, the same fact an account
   * move already writes as one mono system line. The first one is the resume
   * fallback: a thread the seat cannot continue says so and starts clean. */
  | { kind: 'read'; path: string; lines?: number }
  | { kind: 'wrote'; path: string; created?: boolean }
  | { kind: 'page'; url: string; title: string }
  

  | { kind: 'step'; icon: FlowIcon; text: string; toolId?: string }
  | { kind: 'agent'; agentId: string; task: string; status: string; done?: boolean }
  | { kind: 'agent-status'; agentId: string; status: string; done?: boolean }
  /* `workspace` rides on the two events an operator may have to ACT on, and it
   * is optional on both because only an adapter that RUNS a turn somewhere has
   * one to report. A notice that carries it is the control workspace ladder
   * saying where the turn ran; a run-end that carries it is a seat refusal,
   * which is about a project record and therefore curable. */
  | { kind: 'notice'; text: string; workspace?: ChatWorkspaceNote }
  | { kind: 'usage'; input: number; output: number }
  | {
    kind: 'run-end';
    reason: 'complete' | 'stopped' | 'error';
    detail?: string;
    workspace?: ChatWorkspaceNote;
    transcriptIds?: string[];
  }
  | {
    kind: 'run-end';
    reason: 'timeout';
    afterMs: number;
    detail: string;
    workspace?: ChatWorkspaceNote;
    transcriptIds?: string[];
  };

export interface ProviderCapabilities {
  thinking: boolean;
  tools: boolean;
  vision: boolean;
  effortLevels?: string[];        // drives the effort menu; absent hides it
  models: { id: string; name: string; note?: string }[];
}

/** What counting tokens for a request came to. `method` says whether the
 *  provider itself answered or the adapter estimated, because an estimate
 *  presented as a provider count would be invented runtime truth. */
export interface TokenEstimate {
  input: number;
  method: 'provider' | 'estimate';
}
