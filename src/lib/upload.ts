/* File upload to a project's host: the lane's, for a lane drop, and the
 * chat's for an attachment.
 *
 * The header below is written for the lane drop, which is what this file was.
 * `uploadWorkspaceFile` is the chat's door and follows the chat workspace.
 *
 * The lane runs on its project's host; a file dropped on the composer lives on
 * the Mac. Referencing the Mac path in a message would name a file the lane
 * cannot open - the reference is only honest once the bytes are on the other
 * side. So the core streams the file over the same ssh transport the seat
 * meter and the rotator already use, into `~/dmux-drops/<lane>/` on the host,
 * and answers with the REMOTE path. That path is what goes into the message.
 *
 * Shaped exactly like `seats.ts` because it is the same kind of surface: ask
 * the lane host, render what came back, never throw at the caller. A drop whose
 * upload failed must end as a sentence on the chip, not an unhandled
 * rejection behind a chip that still looks pending.
 */

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isTauri } from './pty';

export type Upload =
  | { kind: 'transportMissing' }
  | { kind: 'refused'; detail: string }
  | { kind: 'uploaded'; remotePath: string };

/** How far one upload has got: bytes taken so far, and the file's size. */
export type UploadProgress = (sent: number, total: number) => void;

/** The event the core's upload commands emit as bytes move (src-tauri
 *  `EVENT_UPLOAD_PROGRESS`), at most five a second plus the last one. */
export const UPLOAD_PROGRESS_EVENT = 'dmux-upload-progress';

interface ProgressPayload { id: string; sent: number; total: number }

/**
 * Run one upload command, hearing its progress when the caller asks to.
 *
 * WITHOUT `onProgress` THIS IS THE OLD CALL, argument for argument: no id, no
 * listener, and the core emits nothing. WITH it, the upload gets an id of its
 * own and the listener is in place BEFORE the command starts, so not even the
 * first report can arrive unheard; every event for another upload is ignored,
 * and the listener is removed however the command ends. Progress is a nicety:
 * a listener that cannot be made leaves the upload to run without it.
 *
 * `send` makes the invoke itself, with its command name as a literal, because
 * tests/ipcContract reads every invoke's name straight off the source.
 */
async function withProgress(
  onProgress: UploadProgress | undefined,
  send: (uploadId: string | null) => Promise<Upload>,
): Promise<Upload> {
  if (!isTauri()) return { kind: 'refused', detail: 'no estate link in the browser harness' };
  let unlisten: (() => void) | null = null;
  try {
    let uploadId: string | null = null;
    if (onProgress) {
      const id = crypto.randomUUID();
      try {
        unlisten = await listen<ProgressPayload>(UPLOAD_PROGRESS_EVENT, (event) => {
          const payload = event.payload;
          if (!payload || payload.id !== id) return;
          try { onProgress(payload.sent, payload.total); } catch { /* a bar must never break an upload */ }
        });
        uploadId = id;
      } catch { unlisten = null; }
    }
    return await send(uploadId);
  } catch (err) {
    return { kind: 'refused', detail: err instanceof Error ? err.message : String(err) };
  } finally {
    /* Tauri's unlisten is async underneath its `() => void` type, and a page
     * without the event plugin's internals rejects it; either way the upload's
     * answer stands and nothing is left unhandled. */
    if (unlisten) {
      try { Promise.resolve(unlisten() as unknown).catch(() => undefined); } catch { /* already gone */ }
    }
  }
}

/** Push one local file to the lane host. `onProgress` hears the bytes move.
 *  Never throws. */
export async function uploadFile(
  host: string,
  lane: string,
  path: string,
  onProgress?: UploadProgress,
): Promise<Upload> {
  return withProgress(onProgress, (uploadId) => invoke<Upload>(
    'upload_file', uploadId ? { host, lane, path, uploadId } : { host, lane, path },
  ));
}

/** Push one local file INTO a project's control workspace, answering the
 *  workspace-relative path a chat reference may name. The chat's file
 *  boundary rule refuses absolute paths on purpose, so this is the one door
 *  an attachment can honestly enter a thread through. Never throws.
 *
 *  THE HOST AND THE WORKSPACE ARE THE CHAT'S, and since 2026-08-25 those can
 *  differ from the lane's: a project may say where its chat runs, and a file
 *  uploaded anywhere else is a path the turn will look for and not find. The
 *  caller resolves them with `lanes.chatWorkspaceFor`. */
export async function uploadWorkspaceFile(
  host: string,
  workspace: string,
  path: string,
  onProgress?: UploadProgress,
): Promise<Upload> {
  return withProgress(onProgress, (uploadId) => invoke<Upload>(
    'upload_workspace_file', uploadId ? { host, workspace, path, uploadId } : { host, workspace, path },
  ));
}
