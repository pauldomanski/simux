/* The chat owned write route into project memory.
 *
 * The project chat runs through SeatAdapter. That adapter declares only the
 * create_task app tool; project memory is not one. Assistant text does reach
 * the app as a measured stream, so this route is one strict line in a
 * completed answer. The app parses it only after a successful run end and
 * adds its own receipt or refusal block.
 */

import {
  appendProjectMemoryRecord,
  PROJECT_MEMORY_CONCLUSION_MAX_CHARS,
} from '../../lib/projectMemory';
import type { ChatContentBlock } from '../../types/chat';
import type { ProviderBinding, ProviderRunRef } from '../../types/providers';

export const PROJECT_MEMORY_MARKER = 'DMUX_PROJECT_MEMORY';

export const PROJECT_MEMORY_ROUTE_INSTRUCTION = [
  'PROJECT MEMORY WRITE ROUTE.',
  'To record one durable conclusion, emit one standalone line in this exact shape:',
  `${PROJECT_MEMORY_MARKER} {"conclusion":"the durable conclusion"}`,
  `The conclusion must be nonempty and at most ${PROJECT_MEMORY_CONCLUSION_MAX_CHARS} characters.`,
  'The app records it only when this turn shows a project memory file receipt.',
  'A malformed record or failed write appears in the turn as a visible refusal.',
].join('\n');

export interface MemoryWriter {
  name: string;
  basis: 'observed' | 'declared' | 'reported not yet measured';
}

/** Name the seat from the strongest fact this run has. A typed seat reference
 * is observed by the running CLI. A binding is configuration only. */
export function memoryWriterFor(
  binding: ProviderBinding,
  providerRunRef: ProviderRunRef | undefined,
  adapterId: string,
): MemoryWriter {
  if (providerRunRef?.kind === 'seat' && providerRunRef.seat) {
    return { name: providerRunRef.seat, basis: 'observed' };
  }
  if (binding.accountId?.trim()) {
    return { name: binding.accountId.trim(), basis: 'declared' };
  }
  return { name: adapterId, basis: 'reported not yet measured' };
}

type ParsedRecord =
  | { kind: 'record'; conclusion: string }
  | { kind: 'refusal'; detail: string };

function parseRecord(line: string): ParsedRecord {
  const tail = line.slice(PROJECT_MEMORY_MARKER.length);
  if (!tail.startsWith(' ') || tail.startsWith('  ')) {
    return { kind: 'refusal', detail: 'the marker must be followed by one space and a JSON object' };
  }
  const payload = tail.slice(1);
  if (!payload) return { kind: 'refusal', detail: 'the JSON object is missing' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return { kind: 'refusal', detail: 'the text after the marker is not valid JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { kind: 'refusal', detail: 'the JSON value is not an object' };
  }
  const raw = parsed as Record<string, unknown>;
  const keys = Object.keys(raw);
  if (keys.length !== 1 || keys[0] !== 'conclusion') {
    return { kind: 'refusal', detail: 'the object must contain only the conclusion field' };
  }
  if (typeof raw.conclusion !== 'string' || !raw.conclusion.trim()) {
    return { kind: 'refusal', detail: 'the conclusion must be a nonempty string' };
  }
  if (raw.conclusion.length > PROJECT_MEMORY_CONCLUSION_MAX_CHARS) {
    return {
      kind: 'refusal',
      detail: `the conclusion is longer than ${PROJECT_MEMORY_CONCLUSION_MAX_CHARS} characters`,
    };
  }
  return { kind: 'record', conclusion: raw.conclusion };
}

function refusal(detail: string): ChatContentBlock {
  return {
    kind: 'error',
    detail: `the project memory record was refused: ${detail}`,
    retryable: false,
  };
}

/** Apply every reserved line in source order. Any line beginning with the
 * reserved marker at column zero is either a record or a visible refusal. */
export async function applyProjectMemoryRoute(
  projectId: string,
  writer: MemoryWriter,
  assistantText: string,
  now = (): Date => new Date(),
): Promise<ChatContentBlock[]> {
  const lines = assistantText.split(/\r?\n/).filter((line) => line.startsWith(PROJECT_MEMORY_MARKER));
  const blocks: ChatContentBlock[] = [];
  for (const line of lines) {
    const parsed = parseRecord(line);
    if (parsed.kind === 'refusal') {
      blocks.push(refusal(parsed.detail));
      continue;
    }
    try {
      const written = await appendProjectMemoryRecord(projectId, {
        conclusion: parsed.conclusion,
        seat: `${writer.name} [${writer.basis}]`,
        at: now().toISOString(),
      });
      blocks.push({ kind: 'wrote', path: written.path, created: written.created });
    } catch (err) {
      blocks.push(refusal(err instanceof Error ? err.message : String(err)));
    }
  }
  return blocks;
}
