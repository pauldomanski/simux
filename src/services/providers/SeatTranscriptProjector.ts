import type {
  ChatToolFailureDetail,
  ChatToolOutcome,
  ChatToolReceipt,
} from '../../types/chat';
import type { ProviderEvent } from '../../types/providers';

type SeatReceipt = Extract<ProviderEvent, {
  kind: 'read' | 'wrote' | 'page' | 'step' | 'agent';
}>;

type SettledToolOutcome = Exclude<ChatToolOutcome, { status: 'pending' }>;
type NonDeniedToolOutcome = Exclude<ChatToolOutcome, { status: 'denied' }>;
type DeniedToolOutcome = Extract<ChatToolOutcome, { status: 'denied' }>;

export type SeatTranscriptEvent =
  | { kind: 'agent-started'; toolId: string; task: string; status: string }
  | { kind: 'agent-status'; toolId: string; status: string; done?: boolean }
  | { kind: 'loop-scheduled'; toolId: string; at: number }
  | { kind: 'loop-fired'; toolId: string; at: number }
  | { kind: 'loop-failed'; toolId: string }
  | { kind: 'loop-stop-called'; toolId: string; prompt: string }
  | {
      kind: 'loop-stopped';
      toolId: string;
      cancelledWakeups: number;
      prompt: string;
    }
  | { kind: 'loop-stop-failed'; toolId: string }
  | { kind: 'queue'; at: number }
  | { kind: 'receipt'; toolId: string; receipt: Exclude<SeatReceipt, { kind: 'agent' }> }
  | {
      kind: 'tool-outcome';
      toolId: string;
      outcome: NonDeniedToolOutcome;
      receipt?: ChatToolReceipt;
    }
  | { kind: 'tool-denial'; toolId: string; outcome: DeniedToolOutcome }
  | { kind: 'tool-call'; toolId: string; name: string; input: unknown };

type ToolState =
  | { kind: 'agent'; task: string; status: string }
  | { kind: 'loop'; stop: boolean; prompt: string }
  | { kind: 'receipt'; receipt: ChatToolReceipt }
  | { kind: 'other' };

interface ToolLedgerEntry {
  name?: string;
  tool?: ToolState;
  outcome?: SettledToolOutcome;
}

interface ProjectorOptions {
  queuePrompt?: string;
  queueFloor?: number;
  now?: () => number;
}

type ReceiptProjector = (name: string, input: unknown, toolId: string) => ProviderEvent | null;

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

function failureDetail(name: string | undefined): ChatToolFailureDetail {
  switch (name) {
    case 'Bash':
    case 'BashOutput':
      return 'The command did not finish';
    case 'Read':
    case 'NotebookRead':
      return 'The file could not be read';
    case 'WebFetch':
      return 'The page could not be fetched';
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return 'The file could not be changed';
    case 'Write':
      return 'The file could not be saved';
    case 'Grep':
    case 'Glob':
      return 'The file search did not finish';
    case 'WebSearch':
      return 'The web search did not finish';
    case 'TodoWrite':
      return 'The task list could not be updated';
    case 'Task':
    case 'Agent':
      return 'The worker could not finish';
    case 'Skill':
      return 'The skill did not finish';
    default:
      return 'The tool could not finish';
  }
}

function denialOutcome(kind?: string, toolName?: string): DeniedToolOutcome {
  if (kind === 'cancelled' || kind === 'interrupted') {
    return {
      status: 'denied',
      detail: 'The tool request was cancelled before it ran',
      action: 'Try the tool again',
    };
  }
  if (toolName === 'AskUserQuestion') {
    return {
      status: 'denied',
      detail: 'The question was declined and the tool did not run',
      action: 'Answer the question, then try again',
    };
  }
  if (kind === 'user-rejected') {
    return {
      status: 'denied',
      detail: 'Permission was requested, denied, and the tool did not run',
      action: 'Approve the request, then try again',
    };
  }
  if (kind === 'permission-rule') {
    return {
      status: 'denied',
      detail: 'The permission rule denied the tool before it ran',
      action: 'Change the permission mode, then try again',
    };
  }
  return {
    status: 'denied',
    detail: 'Permission was denied and the tool did not run',
    action: 'Change the permission mode, then try again',
  };
}

interface DenialReference { toolId: string; toolName?: string }

function denialReferences(row: Record<string, unknown>): DenialReference[] {
  const references = new Map<string, DenialReference>();
  const add = (value: Record<string, unknown> | null): void => {
    if (!value) return;
    let toolId = '';
    for (const key of ['tool_use_id', 'toolUseId', 'tool_id', 'toolId']) {
      const held = value[key];
      if (typeof held === 'string' && held !== '') {
        toolId = held;
        break;
      }
    }
    if (!toolId) return;
    const name = value.tool_name ?? value.toolName;
    const toolName = typeof name === 'string' && name !== '' ? name : undefined;
    const prior = references.get(toolId);
    if (!prior || (!prior.toolName && toolName)) {
      references.set(toolId, toolName ? { toolId, toolName } : { toolId });
    }
  };
  add(row);
  add(object(row.permission_denial));
  const denials = Array.isArray(row.permission_denials) ? row.permission_denials : [];
  for (const value of denials) add(object(value));
  const message = object(row.message);
  const content = Array.isArray(message?.content) ? message.content : [];
  for (const value of content) add(object(value));
  return [...references.values()];
}

function explicitAgentStatus(result: unknown): { status: string; done?: boolean } | null {
  const status = object(result)?.status;
  if (typeof status !== 'string') return null;
  switch (status.trim().toLowerCase()) {
    case 'async_launched':
    case 'running':
    case 'in_progress':
      return { status: 'Running' };
    case 'completed':
      return { status: 'Completed', done: true };
    case 'failed':
      return { status: 'Failed', done: true };
    case 'stopped':
    case 'cancelled':
      return { status: 'Stopped', done: true };
    default:
      return null;
  }
}

function queuedPrompt(content: string, prompt: string): boolean {
  if (!prompt) return false;
  if (content === prompt) return true;
  const at = content.indexOf(prompt);
  if (at === -1) return false;
  const before = at === 0 || content.slice(at - 2, at) === '\n\n';
  const end = at + prompt.length;
  const after = end === content.length || content.slice(end, end + 2) === '\n\n';
  return before && after;
}

/** Project the native transcript's tool lifecycle without carrying operator
 * words or tool result bodies across the provider boundary. */
export class SeatTranscriptProjector {
  private readonly ledger = new Map<string, ToolLedgerEntry>();
  private readonly now: () => number;

  constructor(
    private readonly receiptFor: ReceiptProjector,
    private readonly options: ProjectorOptions = {},
  ) {
    this.now = options.now ?? Date.now;
  }

  private entry(toolId: string): ToolLedgerEntry {
    const held = this.ledger.get(toolId);
    if (held) return held;
    const fresh: ToolLedgerEntry = {};
    this.ledger.set(toolId, fresh);
    return fresh;
  }

  projectToolCall(name: string, input: unknown, toolId: string): SeatTranscriptEvent[] {
    const ledger = toolId ? this.entry(toolId) : null;
    if (ledger?.tool) return [];
    if (ledger) ledger.name = name;
    if (name === 'ScheduleWakeup') {
      const inputRecord = object(input);
      const stop = inputRecord?.stop === true;
      const prompt = typeof inputRecord?.prompt === 'string' ? inputRecord.prompt : '';
      if (ledger) ledger.tool = { kind: 'loop', stop, prompt };
      return stop ? [{ kind: 'loop-stop-called', toolId, prompt }] : [];
    }
    const receipt = this.receiptFor(name, input, toolId);
    if (!receipt) {
      if (ledger) ledger.tool = { kind: 'other' };
      return ledger?.outcome?.status === 'failed'
        ? [{ kind: 'tool-outcome', toolId, outcome: ledger.outcome }]
        : [];
    }
    /* The one tool this app OFFERED the turn. The receipt projector maps the
     * MCP name back to the offered one, and the call must reach the runner as
     * a real tool-call event or the task door never opens; every other tool
     * stays a receipt because the CLI ran it itself. */
    if (receipt.kind === 'tool-call') {
      if (ledger) ledger.tool = { kind: 'other' };
      if (ledger?.outcome?.status === 'denied') return [];
      return [{ kind: 'tool-call', toolId, name: receipt.name, input: receipt.input }];
    }
    if (receipt.kind === 'agent') {
      if (ledger) {
        ledger.tool = {
          kind: 'agent',
          task: receipt.task,
          status: receipt.status,
        };
      }
      if (ledger?.outcome?.status === 'denied') return [];
      if (ledger?.outcome?.status === 'failed') {
        return [{ kind: 'tool-outcome', toolId, outcome: ledger.outcome }];
      }
      return [{
        kind: 'agent-started',
        toolId,
        task: receipt.task,
        status: receipt.status,
      }];
    }
    if (receipt.kind !== 'read'
      && receipt.kind !== 'wrote'
      && receipt.kind !== 'page'
      && receipt.kind !== 'step') return [];
    if (receipt.kind === 'step') {
      if (ledger) ledger.tool = { kind: 'other' };
      if (ledger?.outcome?.status === 'denied') return [];
      if (ledger?.outcome?.status === 'failed') {
        return [{ kind: 'tool-outcome', toolId, outcome: ledger.outcome }];
      }
      return [{ kind: 'receipt', toolId, receipt }];
    }
    if (!ledger) return [];
    ledger.tool = { kind: 'receipt', receipt };
    if (ledger.outcome?.status === 'denied') return [];
    return [{
      kind: 'tool-outcome',
      toolId,
      outcome: ledger.outcome ?? { status: 'pending' },
      receipt,
    }];
  }

  projectToolResult(
    toolId: string,
    outcome: SettledToolOutcome,
    result: unknown,
  ): SeatTranscriptEvent[] {
    if (outcome.status === 'denied') return this.projectToolDenial(toolId, outcome);
    if (!toolId) return [];
    const ledger = this.entry(toolId);
    if (ledger.outcome) return [];
    ledger.outcome = outcome;
    const tool = ledger.tool;
    if (!tool) return [{ kind: 'tool-outcome', toolId, outcome }];
    if (tool.kind === 'agent') {
      const reported = explicitAgentStatus(result);
      const events: SeatTranscriptEvent[] = [];
      if (reported) events.push({ kind: 'agent-status', toolId, ...reported });
      if (outcome.status === 'failed') events.push({ kind: 'tool-outcome', toolId, outcome });
      return events;
    }
    if (tool.kind === 'receipt') {
      return [{ kind: 'tool-outcome', toolId, outcome, receipt: tool.receipt }];
    }
    if (tool.kind !== 'loop') return [{ kind: 'tool-outcome', toolId, outcome }];
    if (outcome.status !== 'succeeded') {
      return [{ kind: tool.stop ? 'loop-stop-failed' : 'loop-failed', toolId }];
    }
    const resultRecord = object(result);
    const scheduledFor = resultRecord?.scheduledFor;
    if (tool.stop) {
      const cancelledWakeups = resultRecord?.cancelledWakeups;
      return resultRecord?.stopped === true
        && scheduledFor === 0
        && typeof cancelledWakeups === 'number'
        && Number.isSafeInteger(cancelledWakeups)
        && cancelledWakeups >= 0
        ? [{
          kind: 'loop-stopped',
          toolId,
          cancelledWakeups,
          prompt: tool.prompt,
        }]
        : [{ kind: 'loop-stop-failed', toolId }];
    }
    if (typeof scheduledFor !== 'number' || !Number.isFinite(scheduledFor)) return [];
    return scheduledFor > this.now()
      ? [{ kind: 'loop-scheduled', toolId, at: scheduledFor }]
      : [{ kind: 'loop-fired', toolId, at: scheduledFor }];
  }

  projectToolDenial(
    toolId: string,
    outcome: DeniedToolOutcome = denialOutcome(),
  ): SeatTranscriptEvent[] {
    if (!toolId) return [];
    const ledger = this.entry(toolId);
    if (ledger.outcome?.status === 'denied' || ledger.outcome?.status === 'succeeded') return [];
    ledger.outcome = outcome;
    return [{ kind: 'tool-denial', toolId, outcome }];
  }

  projectToolResultRecord(
    row: Record<string, unknown>,
    block: Record<string, unknown>,
  ): SeatTranscriptEvent[] {
    const denied = typeof row.toolDenialKind === 'string' && row.toolDenialKind !== '';
    const toolId = typeof block.tool_use_id === 'string' ? block.tool_use_id : '';
    if (denied) {
      const name = toolId ? this.entry(toolId).name : undefined;
      return this.projectToolDenial(toolId, denialOutcome(String(row.toolDenialKind), name));
    }
    const outcome: NonDeniedToolOutcome = block.is_error === true
      ? { status: 'failed', detail: failureDetail(toolId ? this.entry(toolId).name : undefined) }
      : { status: 'succeeded' };
    const result = row.toolUseResult === undefined ? block.content : row.toolUseResult;
    return this.projectToolResult(toolId, outcome, result);
  }

  projectRecord(row: Record<string, unknown>): SeatTranscriptEvent[] {
    const denialRow = row.type === 'system'
      && (row.subtype === 'permission_denied'
        || (typeof row.toolDenialKind === 'string' && row.toolDenialKind !== ''));
    const denialResult = row.type === 'result'
      && Array.isArray(row.permission_denials)
      && row.permission_denials.length > 0;
    if (denialRow || denialResult) {
      const kind = typeof row.toolDenialKind === 'string' ? row.toolDenialKind : undefined;
      const events: SeatTranscriptEvent[] = [];
      for (const reference of denialReferences(row)) {
        const ledger = this.entry(reference.toolId);
        if (!ledger.name && reference.toolName) ledger.name = reference.toolName;
        events.push(...this.projectToolDenial(
          reference.toolId,
          denialOutcome(kind, ledger.name),
        ));
      }
      return events;
    }
    if (row.type === 'queue-operation'
      && row.operation === 'enqueue'
      && typeof row.content === 'string') {
      const at = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN;
      const prompt = this.options.queuePrompt;
      const matches = prompt === undefined || queuedPrompt(row.content, prompt);
      const floor = this.options.queueFloor ?? Number.NEGATIVE_INFINITY;
      return matches && Number.isFinite(at) && at >= floor ? [{ kind: 'queue', at }] : [];
    }
    const message = object(row.message);
    const content = Array.isArray(message?.content) ? message.content : [];
    const events: SeatTranscriptEvent[] = [];
    if (row.type === 'assistant') {
      for (const value of content) {
        const block = object(value);
        if (block?.type !== 'tool_use' || typeof block.name !== 'string') continue;
        events.push(...this.projectToolCall(
          block.name,
          block.input,
          typeof block.id === 'string' ? block.id : '',
        ));
      }
    } else if (row.type === 'user') {
      for (const value of content) {
        const block = object(value);
        if (block?.type !== 'tool_result') continue;
        events.push(...this.projectToolResultRecord(row, block));
      }
    }
    return events;
  }

  projectLine(line: string): SeatTranscriptEvent[] {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return [];
    }
    const row = object(parsed);
    return row ? this.projectRecord(row) : [];
  }
}

export function providerEventsForSeatTranscript(
  events: readonly SeatTranscriptEvent[],
): ProviderEvent[] {
  const projected: ProviderEvent[] = [];
  for (const event of events) {
    if (event.kind === 'agent-started') {
      projected.push({
        kind: 'agent',
        agentId: event.toolId,
        task: event.task,
        status: event.status,
      });
    } else if (event.kind === 'agent-status') {
      projected.push({
        kind: 'agent-status',
        agentId: event.toolId,
        status: event.status,
        ...(event.done === undefined ? {} : { done: event.done }),
      });
    } else if (event.kind === 'receipt') {
      projected.push(event.receipt.kind === 'step'
        ? { ...event.receipt, toolId: event.toolId }
        : event.receipt);
    } else if (event.kind === 'tool-outcome') {
      projected.push({
        kind: 'tool-result',
        id: event.toolId,
        outcome: event.outcome,
        ...(event.receipt ? { receipt: event.receipt } : {}),
      });
    } else if (event.kind === 'tool-denial') {
      projected.push({ kind: 'tool-denial', id: event.toolId, outcome: event.outcome });
    } else if (event.kind === 'loop-failed' || event.kind === 'loop-stop-failed') {
      projected.push({
        kind: 'tool-result',
        id: event.toolId,
        outcome: { status: 'failed', detail: 'The tool could not finish' },
      });
    } else if (event.kind === 'tool-call') {
      projected.push({
        kind: 'tool-call', id: event.toolId, name: event.name, input: event.input,
      });
    }
  }
  return projected;
}
