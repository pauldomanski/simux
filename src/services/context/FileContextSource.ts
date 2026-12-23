/* Retrieved files: the # references the human attached, read on demand.
 *
 * CHAT_WIRING step E1, the plan's 8.6. A file reference is workspace
 * relative (the composer files `rel` as the id) and resolves against the
 * project's CHAT WORKSPACE, on the host running the turn, over the same
 * transport a doc pane reads with (lib/doc.readRemoteText): same 4MB
 * ceiling, same named refusals, same wrong-host honesty. It is the chat
 * workspace and not the lane's because the composer uploaded the file
 * THERE (`chatWorkspaceFor`), so anywhere else is a path nothing wrote.
 *
 * A FILE THE HUMAN ASKED FOR THAT CANNOT BE READ IS A FRAGMENT, not a
 * skip. The refusal travels into the context and into the disclosure with
 * the far side's own words, because "the model was never shown the file
 * you attached" is exactly the fact the disclosure exists to surface.
 */

import { readRemoteText } from '../../lib/doc';
import { isImageAttachment } from '../chat/AttachmentDelivery';
import { isServerChatPath } from '../../lib/chatPaths';
import { chatWorkspaceFor } from '../../lib/lanes';
import type { ChatReference } from '../../types/chat';
import type { Project } from '../../types/estate';
import { LAYER_PRIORITY, type ContextFragment } from '../../types/context';
import { capText, hostWord } from './ProjectContextSource';

/** A retrieved file's cap, in characters. Larger than the always layers:
 *  the human asked for this one by name. */
export const FILE_CAP_CHARS = 24000;
export const FILE_REFERENCE_CONCURRENCY_LIMIT = 4;

function absence(rel: string, detail: string, at: string): ContextFragment {
  return {
    source: 'file',
    title: rel,
    content: `The file ${rel} was attached to the message and could not be read: ${detail}`,
    priority: LAYER_PRIORITY.retrieved,
    provenance: { kind: 'evidence', at, detail: rel },
  };
}

export async function fileFragments(
  project: Project,
  references: ChatReference[],
  now = (): Date => new Date(),
): Promise<ContextFragment[]> {
  const asked = references.filter((r) => r.kind === 'file');
  if (asked.length === 0) return [];
  const at = now().toISOString();
  const chat = chatWorkspaceFor(project);
  const resolveReference = async (ref: ChatReference): Promise<ContextFragment> => {
    const rel = ref.id;
    if (isServerChatPath(rel)) {
      return {
        source: 'file',
        title: rel,
        content: `The operator attached the server path ${rel}. It is on the server where this seat runs. Read it directly there when the request needs it.`,
        priority: LAYER_PRIORITY.retrieved,
        provenance: { kind: 'evidence', at, detail: 'server path reference' },
      };
    }
    if (!chat.cwd) {
      return absence(rel, 'this project names no control workspace path', at);
    }
    /* The projectFiles boundary rule, applied to a reference: a path that
     * walks out of the workspace is refused by name, never resolved. */
    if (rel.startsWith('/') || rel.split('/').includes('..')) {
      return absence(rel, 'the reference walks out of the control workspace, and SIMUX will not follow it', at);
    }
    const path = `${chat.cwd.replace(/\/+$/, '')}/${rel}`;
    

    if (isImageAttachment(path)) {
      return {
        source: 'file',
        title: rel,
        content: `The operator attached the image ${path}. Read it at that path with your own image tool.`,
        priority: LAYER_PRIORITY.retrieved,
        provenance: { kind: 'evidence', at, detail: `${hostWord(project)}:${path}` },
      };
    }
    const read = await readRemoteText(chat.host, path);
    if (read.kind === 'text') {
      return {
        source: 'file',
        title: rel,
        content: capText(read.text, FILE_CAP_CHARS),
        priority: LAYER_PRIORITY.retrieved,
        provenance: { kind: 'durable', at, detail: `${hostWord(project)}:${path}` },
      };
    }
    return absence(rel, read.detail, at);
  };

  /* Workers claim indexes in request order and write each answer back to that
   * index, so completion order never becomes prompt order. */
  const out = new Array<ContextFragment>(asked.length);
  let nextIndex = 0;
  const worker = async (): Promise<void> => {
    while (nextIndex < asked.length) {
      const index = nextIndex;
      nextIndex += 1;
      out[index] = await resolveReference(asked[index]);
    }
  };
  await Promise.all(Array.from(
    { length: Math.min(FILE_REFERENCE_CONCURRENCY_LIMIT, asked.length) },
    worker,
  ));
  return out;
}
