import type { ChatContentBlock, ChatToolReceipt } from '../../types/chat';
import type { ProviderEvent } from '../../types/providers';

function confirmedReceipt(receipt: ChatToolReceipt, toolId: string): ChatContentBlock {
  switch (receipt.kind) {
    case 'read':
      return {
        kind: 'read',
        path: receipt.path,
        ...(receipt.lines === undefined ? {} : { lines: receipt.lines }),
        ...(receipt.host === undefined ? {} : { host: receipt.host }),
        toolId,
      };
    case 'wrote':
      return {
        kind: 'wrote',
        path: receipt.path,
        ...(receipt.created === undefined ? {} : { created: receipt.created }),
        toolId,
      };
    case 'page':
      return { kind: 'page', url: receipt.url, title: receipt.title, toolId };
  }
}

function toolBlockId(block: ChatContentBlock): string | undefined {
  if ('toolId' in block && typeof block.toolId === 'string') return block.toolId;
  return block.kind === 'agent' ? block.agentId : undefined;
}

/** Fold provider receipts and worker lifecycle facts without changing the
 * input blocks. The blocks themselves carry every key needed by the next
 * prefix, so recovery and live streaming share the same ordering law. */
export function foldProviderEventBlocks(
  input: readonly ChatContentBlock[],
  events: readonly ProviderEvent[],
  anchorMessageId?: string,
): ChatContentBlock[] {
  let blocks = input;
  const replace = (next: ChatContentBlock[]): void => { blocks = next; };
  const append = (block: ChatContentBlock): void => { replace([...blocks, block]); };

  for (const event of events) {
    switch (event.kind) {
      case 'read':
        append({
          kind: 'read',
          path: event.path,
          ...(event.lines === undefined ? {} : { lines: event.lines }),
        });
        break;
      case 'wrote':
        append({
          kind: 'wrote',
          path: event.path,
          ...(event.created === undefined ? {} : { created: event.created }),
        });
        break;
      case 'page':
        append({ kind: 'page', url: event.url, title: event.title });
        break;
      case 'tool-result': {
        const at = blocks.findIndex((block) => toolBlockId(block) === event.id);
        const held = at === -1 ? undefined : blocks[at];
        const receipt = event.receipt
          ?? (held?.kind === 'tool-outcome' ? held.receipt : undefined);
        let next: ChatContentBlock;
        if (event.outcome.status === 'succeeded') {
          if (!receipt) break;
          next = confirmedReceipt(receipt, event.id);
        } else {
          next = {
            kind: 'tool-outcome',
            toolId: event.id,
            outcome: event.outcome,
            ...(receipt ? { receipt } : {}),
          };
        }
        if (at === -1) append(next);
        else replace(blocks.map((block, index) => index === at ? next : block));
        break;
      }
      case 'tool-denial': {
        const at = blocks.findIndex((block) => toolBlockId(block) === event.id);
        const next: ChatContentBlock = {
          kind: 'tool-denial', toolId: event.id, outcome: event.outcome,
        };
        if (at === -1) append(next);
        else replace(blocks.map((block, index) => index === at ? next : block));
        break;
      }
      case 'step':
        append({
          kind: 'step', icon: event.icon, text: event.text,
          ...(event.toolId ? { toolId: event.toolId } : {}),
        });
        break;
      case 'agent': {
        const tile: ChatContentBlock = {
          kind: 'agent',
          agentId: event.agentId,
          task: event.task,
          status: event.status,
          ...(event.done === undefined ? {} : { done: event.done }),
          ...(anchorMessageId ? { anchorMessageId } : {}),
        };
        const at = blocks.findIndex(
          (block) => block.kind === 'agent' && block.agentId === event.agentId,
        );
        if (at === -1) append(tile);
        else replace(blocks.map((block, index) => index === at ? tile : block));
        break;
      }
      case 'agent-status': {
        const at = blocks.findIndex(
          (block) => block.kind === 'agent' && block.agentId === event.agentId,
        );
        if (at === -1) break;
        const held = blocks[at] as Extract<ChatContentBlock, { kind: 'agent' }>;
        const tile: ChatContentBlock = {
          ...held,
          status: event.status,
          ...(event.done === undefined ? {} : { done: event.done }),
        };
        replace(blocks.map((block, index) => index === at ? tile : block));
        break;
      }
      default:
        break;
    }
  }
  return blocks as ChatContentBlock[];
}
