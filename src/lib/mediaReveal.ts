


import { invoke } from '@tauri-apps/api/core';
import { expandHome, hasNativeShell, NO_SHELL_HINT } from './reveal';
import { macTwinPath } from './macTwin';
import { readRemoteBytes } from './doc';

/** Is that file on his Mac right now? Throws outside the native shell: there is
 *  no filesystem to ask, and a guessed answer is worse than none. */
export async function macFilePresent(path: string): Promise<boolean> {
  if (!hasNativeShell()) throw new Error(NO_SHELL_HINT);
  return invoke<boolean>('media_file_present', { path });
}

/** Reveal a FILE in Finder, selected inside its own folder. The core refuses a
 *  path that is not a file, so a reveal can never quietly land on a folder. */
export async function revealMediaFile(path: string): Promise<void> {
  if (!hasNativeShell()) throw new Error(NO_SHELL_HINT);
  try {
    await invoke('reveal_file', { path });
  } catch (err: unknown) {
    /* THE LAST STEP, AND THE ONLY ONE THE OLD SENTENCE ACTUALLY DESCRIBED. The
       bytes are on his Mac and Finder would not show them, which is a different
       thing from the door refusing to serve them and is now said differently. */
    throw pressError('open', typeof err === 'string' ? err : String(err));
  }
}

/** The door's bytes as base64, in chunks so a thirty megabyte film does not go
 *  through `String.fromCharCode` as one argument list. */
function toBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let at = 0; at < bytes.length; at += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK));
  }
  return btoa(binary);
}

/** Fetch the file from the media door and write it at `path` on his Mac,
 *  creating the folders the convention names. Answers the path written. */
export async function downloadToMac(url: string, path: string): Promise<string> {
  if (!hasNativeShell()) throw new Error(NO_SHELL_HINT);
  /* THE FETCH AND THE WRITE ARE DIFFERENT FAILURES AND HE SHOULD BE TOLD WHICH.
     A door that will not serve the bytes and a Mac that will not take them are
     cured by different things, and until 2026-09-09 both read as the same
     sentence. The fetch's own rejection, a dropped tunnel, is also this step. */
  let answer: Response;
  try {
    answer = await fetch(url, { cache: 'no-store' });
  } catch (err: unknown) {
    throw pressError('fetch', err instanceof Error ? err.message : `could not reach ${url}`);
  }
  if (!answer.ok) throw pressError('fetch', `the media door answered ${answer.status} for ${url}`);
  const bytes = new Uint8Array(await answer.arrayBuffer());
  try {
    return await invoke<string>('write_media_file', { path, base64: toBase64(bytes) });
  } catch (err: unknown) {
    /* The core rejects with a STRING, so its own sentence is kept and only the
       step is added. That string is the fence's message, which names the roots. */
    throw pressError('write', typeof err === 'string' ? err : String(err));
  }
}

/** What one press did, so a caller can say it and a test can read it. */
export type RevealOutcome = 'revealed' | 'downloaded';

/**
 * THE WHOLE PRESS: check, download if it has to, reveal.
 *
 * `serverPath` is the tile's own `media`, absolute on the workspace server, and
 * `url` is the door address for its bytes. Throws when there is no twin, when
 * the door has nothing to give and the file is not already there, or when the
 * core refuses any step.
 */




export type MediaStep = 'not-delivered' | 'no-place' | 'fetch' | 'write' | 'open';

function pressError(step: MediaStep, message: string): Error {
  return Object.assign(new Error(message), { mediaStep: step });
}

function notReadyYet(serverPath: string): Error {
  return pressError(
    'not-delivered',
    `${downloadName(serverPath)} is not ready to open yet. A file that has only just been `
    + 'delivered stays out of reach for a short while after it lands, so if it has just arrived, '
    + 'give it a moment and press again.',
  );
}

export async function revealOnMac(serverPath: string, url: string | null): Promise<RevealOutcome> {
  const twin = macTwinPath(serverPath);
  if (twin === null) {
    throw pressError('no-place', `There is no place on this Mac for ${downloadName(serverPath)}.`);
  }
  if (await macFilePresent(twin)) {
    await revealMediaFile(twin);
    return 'revealed';
  }
  if (url === null) throw notReadyYet(serverPath);
  await downloadToMac(url, twin);
  await revealMediaFile(twin);
  return 'downloaded';
}

/** Where a plain download lands: his Mac's own Downloads folder, the same
 *  place the document pane's download goes (`lib/doc.DOWNLOAD_DIR`). */
export const MEDIA_DOWNLOAD_DIR = '~/Downloads';

/** The file's own name, the last path segment, which is what Finder shows. */
export function downloadName(serverPath: string): string {
  const name = serverPath.split('/').filter(Boolean).pop() ?? '';
  return name === '' ? 'media' : name;
}



export async function downloadMediaToDownloads(serverPath: string, url: string | null): Promise<string> {
  if (url === null) throw notReadyYet(serverPath);
  const dir = await expandHome(MEDIA_DOWNLOAD_DIR);
  const dest = `${dir}/${downloadName(serverPath)}`;
  await downloadToMac(url, dest);
  await revealMediaFile(dest);
  return dest;
}

/** Write bytes already in hand at `path` on his Mac, through the same core
 *  command and the same fence as the door's download. */
async function writeOnMac(path: string, base64: string): Promise<void> {
  try {
    await invoke<string>('write_media_file', { path, base64 });
  } catch (err: unknown) {
    throw pressError('write', typeof err === 'string' ? err : String(err));
  }
}

 
function hostWords(host: string): string {
  return host.trim() === '' ? 'the server' : host.trim();
}



export async function downloadSingleToDownloads(
  file: string,
  readable: { host: string; path: string } | null,
  drawn: string | null,
): Promise<string> {
  if (!hasNativeShell()) throw new Error(NO_SHELL_HINT);
  const source = file.trim();
  const name = downloadName(source.split(/[?#]/u)[0] ?? '');
  const dir = await expandHome(MEDIA_DOWNLOAD_DIR);
  const dest = `${dir}/${name}`;
  const comma = drawn !== null && drawn.startsWith('data:') ? drawn.indexOf(',') : -1;
  if (drawn !== null && comma > 0 && drawn.slice(0, comma).endsWith(';base64')) {
    await writeOnMac(dest, drawn.slice(comma + 1));
  } else if (/^https:\/\//iu.test(source)) {
    await downloadToMac(source, dest);
  } else {
    if (readable === null) {
      throw pressError('fetch', `${name} could not be fetched: the note does not say where the file is.`);
    }
    const read = await readRemoteBytes(readable.host, readable.path);
    if ('detail' in read) {
      throw pressError('fetch', `${name} could not be fetched from ${hostWords(readable.host)}: ${read.detail}`);
    }
    await writeOnMac(dest, toBase64(read.bytes));
  }
  await revealMediaFile(dest);
  return dest;
}
