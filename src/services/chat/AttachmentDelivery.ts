


import { readRemoteText } from '../../lib/doc';
import { isServerChatPath } from '../../lib/chatPaths';
import type { ChatMessage, ChatReference } from '../../types/chat';

/** The inline ceiling, in bytes. Under it a text like attachment's content
 *  travels in the turn; over it the path and the size travel instead. Well
 *  under the transport's own 4MB reading ceiling on purpose. */
export const INLINE_CAP_BYTES = 200 * 1024;

/** Extensions this delivery will inline as text. Code counts: a seat asked
 *  about a source file with no file tool still needs the source. */
const TEXT_EXTENSIONS = new Set([
  'md', 'markdown', 'txt', 'text', 'json', 'jsonl', 'ndjson', 'csv', 'tsv',
  'yaml', 'yml', 'toml', 'xml', 'html', 'htm', 'css', 'svg',
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'py', 'rs', 'sh', 'bash', 'zsh',
  'rb', 'go', 'java', 'kt', 'c', 'h', 'cc', 'cpp', 'hpp', 'sql',
  'ini', 'cfg', 'conf', 'env', 'log', 'diff', 'patch',
]);

/** Extensions the seat reads with its own image tool. */
const IMAGE_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'ico',
]);

function extensionOf(path: string): string {
  const name = path.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function isImageAttachment(path: string): boolean {
  return IMAGE_EXTENSIONS.has(extensionOf(path));
}

export function isTextAttachment(path: string): boolean {
  return TEXT_EXTENSIONS.has(extensionOf(path));
}

/** A size the seat can read, in the transport's own spelling. */
export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * THE ATTACHMENT'S ABSOLUTE PATH ON THE SEAT'S OWN HOST.
 *
 * A reference id is workspace relative when the composer uploaded the file
 * (`uploads/<name>` after `uploadWorkspaceFile`) and absolute when the
 * operator pasted a path the seat already lives beside. The workspace cwd is
 * the chat's (`chatWorkspaceFor`), so the joined path is in the form of the
 * host the turn runs on: the Mac's when the workspace is the Mac, the estate
 * server's when it is the server.
 */
export function attachmentAbsolutePath(cwd: string, ref: ChatReference): string {
  const id = ref.id.trim();
  if (id.startsWith('/')) return id;
  const base = cwd.trim().replace(/\/+$/, '');
  return base ? `${base}/${id.replace(/^\/+/, '')}` : id;
}

/** A fence no run of backticks inside the content can end early. */
export function fenceFor(content: string): string {
  let longest = 0;
  for (const run of content.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return '`'.repeat(Math.max(3, longest + 1));
}

export type AttachmentRead =
  | { kind: 'text'; text: string }
  | { kind: 'absent'; detail: string };

/** The one transport door, injectable so a test measures the delivery
 *  without a host. The production reader is the doc pane's own. */
export type AttachmentReader = (host: string, path: string) => Promise<AttachmentRead>;

export interface AttachmentWorkspace {
  /** The chat workspace's ssh target. Blank is the workspace server. */
  host: string;
  /** The chat workspace's directory on that host. */
  cwd: string;
}

function pathLine(abs: string, size: number | null): string {
  const sized = size !== null ? ` (${sizeWords(size)})` : '';
  return `Attached file: ${abs}${sized}. Read it at that path.`;
}

/**
 * One reference's delivery. Never throws; every branch delivers at least the
 * path line.
 */
export async function attachmentDelivery(
  workspace: AttachmentWorkspace,
  ref: ChatReference,
  read: AttachmentReader = readRemoteText,
): Promise<string> {
  const abs = attachmentAbsolutePath(workspace.cwd, ref);
  if (isImageAttachment(abs)) {
    return `Attached image: ${abs}. Read it at that path.`;
  }
  const known = typeof ref.bytes === 'number' && Number.isFinite(ref.bytes) ? ref.bytes : null;
  if (!isTextAttachment(abs)) return pathLine(abs, known);
  if (known !== null && known > INLINE_CAP_BYTES) return pathLine(abs, known);
  /* A pasted server path is on the server whatever host the chat workspace
   * names, so it is read there; everything else is read where the turn runs,
   * because that is where the upload door put it. */
  const host = ref.id.trim().startsWith('/') && isServerChatPath(ref.id.trim())
    ? ''
    : workspace.host;
  let got: AttachmentRead;
  try {
    got = await read(host, abs);
  } catch (err) {
    got = { kind: 'absent', detail: err instanceof Error ? err.message : String(err) };
  }
  if (got.kind !== 'text') {
    return `Attached file: ${abs}. Read it at that path; the content could not be inlined (${got.detail}).`;
  }
  const bytes = new TextEncoder().encode(got.text).length;
  if (bytes > INLINE_CAP_BYTES) return pathLine(abs, bytes);
  const fence = fenceFor(got.text);
  const body = got.text.endsWith('\n') ? got.text : `${got.text}\n`;
  return `Attached file: ${abs}\n${fence}${abs}\n${body}${fence}`;
}

/**
 * EVERY USER TURN'S DELIVERIES for one request, keyed by message id, in the
 * order the chips sit on each message. The runner computes this beside the
 * assembled context and the seat adapter lays each entry under its own
 * message's words, so a reopened thread's older attachments travel too when a
 * turn starts clean.
 */
export async function messageDeliveries(
  workspace: AttachmentWorkspace,
  messages: readonly ChatMessage[],
  read: AttachmentReader = readRemoteText,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const message of messages) {
    if (message.role !== 'user') continue;
    const files = (message.references ?? []).filter((ref) => ref.kind === 'file');
    if (files.length === 0) continue;
    const parts: string[] = [];
    for (const ref of files) {
      parts.push(await attachmentDelivery(workspace, ref, read));
    }
    out[message.id] = parts.join('\n\n');
  }
  return out;
}
