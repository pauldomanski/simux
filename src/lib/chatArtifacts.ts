/* Durable chat artifacts, derived at the append boundary.
 *
 * A content block says what the provider stream reported. An artifact says
 * which non-prose thing the seat left for the operator, with an identity that
 * outlives a repaint, restart, or provider session. Both stay on the same
 * message JSONL line: the old block remains the backward-compatible wire and
 * the additive artifact record is the new model.
 */

import { extensionOf, isWebUrl } from './openTarget';
import type {
  ChatArtifact, ChatArtifactComparisonSide, ChatArtifactKind,
  ChatArtifactSource, ChatContentBlock, ChatMessage,
} from '../types/chat';

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif']);
const REPORT_EXTENSIONS = new Set(['md', 'markdown', 'mdown', 'mkd', 'html', 'htm', 'pdf']);

function pathName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}

function artifactKind(block: ChatContentBlock): ChatArtifactKind | null {
  if (block.kind === 'page') return 'page';
  if (block.kind !== 'wrote' && block.kind !== 'delivered') return null;
  const path = block.kind === 'wrote' ? block.path : block.path ?? '';
  const language = block.kind === 'delivered' ? block.language?.toLowerCase() : undefined;
  const ext = extensionOf(path);
  if (language === 'diff' || language === 'patch' || ext === 'diff' || ext === 'patch') return 'diff';
  if (path.includes('/.dmux/answers/')) return 'inbox-note';
  if (IMAGE_EXTENSIONS.has(ext)) return 'screenshot';
  const label = block.kind === 'delivered' ? block.label : '';
  if (REPORT_EXTENSIONS.has(ext) || /\breport\b/i.test(label)) return 'report';
  return 'file';
}

function sourceFor(block: ChatContentBlock): ChatArtifactSource | null {
  switch (block.kind) {
    case 'wrote':
      return { kind: 'file', path: block.path };
    case 'page':
      return { kind: 'web', url: block.url };
    case 'delivered':
      if (!block.path && block.body === undefined) return null;
      if (block.path) {
        return {
          kind: 'file',
          path: block.path,
          ...(block.body !== undefined ? { body: block.body } : {}),
        };
      }
      return {
        kind: 'inline',
        body: block.body ?? '',
        ...(block.language ? { language: block.language } : {}),
      };
    default:
      return null;
  }
}

function titleFor(block: ChatContentBlock): string {
  if (block.kind === 'page') return block.title;
  if (block.kind === 'delivered') return block.label.trim() || pathName(block.path ?? 'Delivered artifact');
  if (block.kind === 'wrote') return pathName(block.path);
  return 'Artifact';
}

/** The source is the durable equivalence key. Existing records win, which is
 * what keeps a restored id stable if a caller asks to record the same message
 * again before an append refusal settles. */
export function artifactSourceKey(source: ChatArtifactSource): string {
  switch (source.kind) {
    case 'web':
      return JSON.stringify(['web', source.url]);
    case 'file':
      return JSON.stringify(['file', source.path, source.host ?? null, source.body ?? null]);
    case 'inline':
      return JSON.stringify(['inline', source.body, source.language ?? null]);
    case 'comparison':
      return JSON.stringify([
        'comparison',
        source.left.path,
        source.left.host ?? null,
        source.right.path,
        source.right.host ?? null,
      ]);
  }
}

type UnknownRecord = Record<string, unknown>;

const ARTIFACT_KINDS = new Set<ChatArtifactKind>([
  'file', 'report', 'screenshot', 'page', 'diff', 'inbox-note', 'baton',
]);

function record(value: unknown): UnknownRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function optionalText(value: unknown): string | undefined | null {
  return value === undefined ? undefined : typeof value === 'string' ? value : null;
}

function comparisonSide(value: unknown): ChatArtifactComparisonSide | null {
  const held = record(value);
  if (!held) return null;
  const path = text(held.path);
  const host = optionalText(held.host);
  if (path === null || host === null) return null;
  return { path, ...(host !== undefined ? { host } : {}) };
}

function hasAny(value: UnknownRecord, keys: readonly string[]): boolean {
  return keys.some((key) => Object.prototype.hasOwnProperty.call(value, key));
}

/** Decode both the discriminated wire and every source shape written before
 * it. Legacy precedence follows the old readers: a web address wins, then a
 * named file, then inline bytes, then a complete comparison pair. */
export function decodeChatArtifactSource(value: unknown): ChatArtifactSource | null {
  const held = record(value);
  if (!held) return null;
  if (Object.prototype.hasOwnProperty.call(held, 'kind')) {
    switch (held.kind) {
      case 'web': {
        const url = text(held.url);
        if (url === null || hasAny(held, ['path', 'host', 'body', 'language', 'left', 'right', 'beforePath', 'afterPath'])) return null;
        return { kind: 'web', url };
      }
      case 'file': {
        const path = text(held.path);
        const host = optionalText(held.host);
        const body = optionalText(held.body);
        if (path === null || host === null || body === null
          || hasAny(held, ['url', 'language', 'left', 'right', 'beforePath', 'afterPath'])) return null;
        return {
          kind: 'file',
          path,
          ...(host !== undefined ? { host } : {}),
          ...(body !== undefined ? { body } : {}),
        };
      }
      case 'inline': {
        if (typeof held.body !== 'string') return null;
        const language = optionalText(held.language);
        if (language === null || hasAny(held, ['path', 'url', 'host', 'left', 'right', 'beforePath', 'afterPath'])) return null;
        return {
          kind: 'inline',
          body: held.body,
          ...(language !== undefined ? { language } : {}),
        };
      }
      case 'comparison': {
        const left = comparisonSide(held.left);
        const right = comparisonSide(held.right);
        if (left === null || right === null
          || hasAny(held, ['path', 'url', 'host', 'body', 'language', 'beforePath', 'afterPath'])) return null;
        return { kind: 'comparison', left, right };
      }
      default:
        return null;
    }
  }

  const url = text(held.url);
  const path = text(held.path);
  const host = optionalText(held.host);
  const body = optionalText(held.body);
  const language = optionalText(held.language);
  if (host === null || body === null || language === null) return null;
  if (url !== null && isWebUrl(url)) return { kind: 'web', url };
  if (path !== null) {
    return {
      kind: 'file',
      path,
      ...(host !== undefined ? { host } : {}),
      ...(body !== undefined ? { body } : {}),
    };
  }
  if (url !== null) return { kind: 'web', url };
  if (body !== undefined) {
    return {
      kind: 'inline',
      body,
      ...(language !== undefined ? { language } : {}),
    };
  }
  const leftPath = text(held.beforePath);
  const rightPath = text(held.afterPath);
  if (leftPath === null || rightPath === null) return null;
  const sideHost = host === undefined ? {} : { host };
  return {
    kind: 'comparison',
    left: { path: leftPath, ...sideHost },
    right: { path: rightPath, ...sideHost },
  };
}

/** A malformed artifact costs only that artifact. Its message or pin list is
 * still useful, and no reader is allowed to receive a half-valid source. */
export function decodeChatArtifact(value: unknown): ChatArtifact | null {
  const held = record(value);
  if (!held) return null;
  const id = text(held.id);
  const title = text(held.title);
  const threadId = text(held.threadId);
  const messageId = text(held.messageId);
  const createdAt = text(held.createdAt);
  const source = decodeChatArtifactSource(held.source);
  const kind = typeof held.kind === 'string' && ARTIFACT_KINDS.has(held.kind as ChatArtifactKind)
    ? held.kind as ChatArtifactKind
    : null;
  const blockIndex = held.blockIndex === undefined
    ? undefined
    : Number.isInteger(held.blockIndex) && (held.blockIndex as number) >= 0
      ? held.blockIndex as number
      : null;
  if (id === null || kind === null || title === null || source === null
    || threadId === null || messageId === null || createdAt === null || blockIndex === null) return null;
  return {
    id,
    kind,
    title,
    source,
    threadId,
    messageId,
    createdAt,
    ...(blockIndex !== undefined ? { blockIndex } : {}),
  };
}

export function decodeChatArtifacts(value: unknown): ChatArtifact[] {
  if (!Array.isArray(value)) return [];
  return value.map(decodeChatArtifact).filter((held): held is ChatArtifact => held !== null);
}

/** Normalize the artifact field on a persisted message without changing any
 * other field the JSONL line carried. */
export function decodeMessageArtifacts(message: ChatMessage): ChatMessage {
  const value = (message as ChatMessage & { artifacts?: unknown }).artifacts;
  if (value === undefined) return message;
  if (!Array.isArray(value)) {
    const next = { ...message };
    delete (next as ChatMessage & { artifacts?: unknown }).artifacts;
    return next;
  }
  return { ...message, artifacts: decodeChatArtifacts(value) };
}

export function recordMessageArtifacts(
  message: ChatMessage,
  mint: () => string,
): ChatMessage {
  const held = decodeChatArtifacts(message.artifacts);
  const seen = new Set(held.map((artifact) => artifactSourceKey(artifact.source)));
  if (message.role === 'assistant') {
    message.content.forEach((block, blockIndex) => {
      const kind = artifactKind(block);
      const source = sourceFor(block);
      if (kind === null || source === null) return;
      const key = artifactSourceKey(source);
      if (seen.has(key)) return;
      seen.add(key);
      held.push({
        id: mint(),
        kind,
        title: titleFor(block),
        source,
        threadId: message.threadId,
        messageId: message.id,
        createdAt: message.createdAt,
        blockIndex,
      });
    });
  }
  return held.length > 0 ? { ...message, artifacts: held } : message;
}




/** One distinct thing the seat wrote, with every write of it behind it. */
export interface ThreadArtifactGroup {
  /** The fold key, `artifactGroupKey` of the source. */
  key: string;
  /** The kind of the newest write. */
  kind: ChatArtifactKind;
  /** What the row is called: a file's short name, a page's title. */
  name: string;
  /** The path for a file source, for the tip and the open mark. */
  path: string | null;
  /** The newest write, the one the row opens. */
  newest: ChatArtifact;
  /** Every write of this source, newest first, the newest included. */
  writes: ChatArtifact[];
}

/** THE FOLD KEY. A file is the same file whichever body a delivery carried,
 * so `body` is left out of it; a file on another host is another file, so
 * `host` stays in. Every other source folds on its full source key. */
export function artifactGroupKey(source: ChatArtifactSource): string {
  if (source.kind === 'file') return JSON.stringify(['file', source.path, source.host ?? null]);
  return artifactSourceKey(source);
}

/** A file is called by its short name, everything else by its title. */
export function artifactName(artifact: ChatArtifact): string {
  return artifact.source.kind === 'file' ? pathName(artifact.source.path) : artifact.title;
}

/** Fold an index page, newest turn first, into one row per distinct source.
 * The rows keep the order the index gave: a row stands where its newest write
 * stands, and inside one turn the recorded block order holds (W58). */
export function groupThreadArtifacts(artifacts: readonly ChatArtifact[]): ThreadArtifactGroup[] {
  const groups: ThreadArtifactGroup[] = [];
  const byKey = new Map<string, ThreadArtifactGroup>();
  for (const artifact of artifacts) {
    const key = artifactGroupKey(artifact.source);
    const held = byKey.get(key);
    if (held) {
      held.writes.push(artifact);
      continue;
    }
    const group: ThreadArtifactGroup = {
      key,
      kind: artifact.kind,
      name: artifactName(artifact),
      path: artifact.source.kind === 'file' ? artifact.source.path : null,
      newest: artifact,
      writes: [artifact],
    };
    byKey.set(key, group);
    groups.push(group);
  }
  return groups;
}

/** A name short enough to draw whole. Under this, no tail is held apart. */
const WHOLE_NAME = 16;
/** The tail a long name keeps on screen, whatever the row's width does. */
const NAME_TAIL = 12;
const NAME_BOUNDARY = /[-_. ]/;



export function splitArtifactName(name: string): { head: string; tail: string } {
  if (name.length <= WHOLE_NAME) return { head: name, tail: '' };
  let at = name.length - NAME_TAIL;
  for (let back = 0; back <= 4; back += 1) {
    if (NAME_BOUNDARY.test(name[at - back])) {
      at -= back;
      break;
    }
  }
  return { head: name.slice(0, at), tail: name.slice(at) };
}
