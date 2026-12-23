/* A PASTED PICTURE, and where it goes.
 *
 * This is its own module rather than part of `lib/clipboard` for one structural
 * reason: `lib/clipboard` imports TerminalPane (a terminal selection is not a
 * web selection, so the copy path has to ask xterm), and the PANE is what arms
 * the paste listener. Putting these here keeps that arrow one way.
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './pty';
import { plainFaultText } from './wireFault';

/* Image-only pastes are saved on the lane's transport host. Local panes keep
 * their Mac paths. Text and mixed pastes stay on the existing text path. */

/** What one paste over a terminal turns out to be. Text carries no payload
 *  because xterm handles it. A mixed paste also stays on xterm's text path,
 *  while the pane names the image it left alone. */
export type PastePlan =
  | { kind: 'image'; mime: string; blob: Blob }
  | { kind: 'mixed' }
  | { kind: 'text' };

/**
 * Read a paste event's clipboard for an image, without consuming anything.
 *
 * An image-only clipboard becomes a saved path. When plain text is present too,
 * the mixed answer lets the pane leave the event untouched for xterm, so the
 * text cannot be consumed by image handling.
 */
export function planPaste(data: DataTransfer | null): PastePlan {
  const image = clipboardImage(data);
  if (!image) return { kind: 'text' };
  const items = data ? Array.from(data.items ?? []) : [];
  /* The text is asked for BY NAME as well as looked for in the two lists, for
   * the reason `clipboardImage` gives: on WebKit those lists can be empty over
   * a pasteboard that plainly carries text, and consuming a mixed paste as an
   * image would swallow the words the operator meant to type. */
  let named = '';
  try { named = data?.getData('text/plain') ?? ''; } catch { named = ''; }
  const hasText = items.some((item) => item.kind === 'string' && item.type === 'text/plain')
    || (data ? Array.from(data.types ?? []).includes('text/plain') : false)
    || named !== '';
  return hasText ? { kind: 'mixed' } : { kind: 'image', mime: image.mime, blob: image.blob };
}

/**
 * The first image on a clipboard, or null.
 *
 * `files` FIRST and `items` after it, and neither list is trusted to be
 * populated: a WebKit paste event can hand the page an empty `items` and an
 * empty `types` while `getData` still answers (scripts/chat-paste-probe.mjs,
 * WebKit 26.5, 2026-08-25), and WebKit is the engine family the operator runs.
 * Reading both lists costs nothing and neither can be assumed.
 */
export function clipboardImage(data: DataTransfer | null): { blob: Blob; mime: string } | null {
  for (const file of Array.from(data?.files ?? [])) {
    if (file.type.startsWith('image/')) return { blob: file, mime: file.type };
  }
  for (const item of Array.from(data?.items ?? [])) {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) continue;
    const blob = item.getAsFile();
    if (blob) return { blob, mime: item.type };
  }
  return null;
}



export function clipboardStamp(at: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}`
    + `-${p(at.getHours())}${p(at.getMinutes())}${p(at.getSeconds())}`;
}

/**
 * THE LARGEST PASTED IMAGE DMUX WILL CARRY, in bytes: 12 MiB.
 *
 * THE SAME NUMBER AS `MAX_PASTED_IMAGE_BYTES` IN crates/dmux-pty/src/lib.rs,
 * where the reasoning and the price live, and the two are asserted equal by
 * tests/paneInput.test.ts - which reads the Rust file rather than re-typing the
 * number, because a cap that drifts on one side of the IPC is a cap the other
 * side walks around.
 *
 * WHY IT IS ALSO CHECKED HERE, when Rust checks it twice. Everything expensive
 * about a paste happens on THIS side and before Rust is called at all: the
 * whole blob is read into an `ArrayBuffer`, copied into a `Uint8Array`, built
 * into a binary string, encoded to base64 at four thirds of that, and then
 * serialised into a JSON IPC message. A 200 MiB pasteboard image refused only in
 * Rust would already have been read, copied and encoded three times over before
 * anything said no. `blob.size` is the one reading available BEFORE any of that,
 * so it is where the refusal belongs.
 */
export const MAX_PASTED_IMAGE_BYTES = 12 * 1024 * 1024;

/** The blob's bytes.
 *
 *  `FileReader` and not `Blob.arrayBuffer()`, which is the shorter spelling and
 *  is the one this app cannot use: jsdom's Blob has no `arrayBuffer`, so the
 *  whole paste path would be unreachable from the suite and the only proof of
 *  it would be a Mac run. One reader, available everywhere, tested here. */
export function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('the pasted image could not be read'));
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.readAsArrayBuffer(blob);
  });
}

/** Base64 for the raw bytes, which is how they cross the IPC. A number array
 *  would be four times the size of the image on a channel that carries JSON. */
export function base64Bytes(bytes: Uint8Array): string {
  let s = '';
  // Chunked: `String.fromCharCode(...bytes)` on a megabyte of screenshot is an
  // argument list long enough to throw.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

/** The paste destination, captured from the pane or chat transport. */
export interface PasteRoute {
  host?: string;
  lane?: string;
  /** True for a remote transport even when its host uses the bridge default. */
  remote?: boolean;
}

/** A paste's failure as one line, in the words a person reads. The core's gate words (the server too busy, nothing
 * sent) read as lib/wireFault's one plain line (ask f881ef, 12 Nov); any other failure is its own text. The Mac's
 * journal keeps one paste-upload line per failed paste, with its reason word. */
export function pastedImageFailure(err: unknown): string {
  return plainFaultText((err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim());
}

export async function savePastedImage(
  blob: Blob, mime: string, at = new Date(), route: PasteRoute = {},
): Promise<string> {
  if (!isTauri()) throw new Error('there is no Mac temp directory in the browser harness');
  if (blob.size > MAX_PASTED_IMAGE_BYTES) {
    const mib = (n: number) => (n / (1024 * 1024)).toFixed(1);
    throw new Error(
      `the pasted image is ${mib(blob.size)} MiB · ${mib(MAX_PASTED_IMAGE_BYTES)} MiB max`,
    );
  }
  const bytes = await blobBytes(blob);
  return invoke<string>('clipboard_save_image', {
    ...route,
    stamp: clipboardStamp(at),
    mime,
    data: base64Bytes(bytes),
  });
}

/** Save a lane pill and return the verified path on its host. Local lanes keep
 * their app-data path; remote lanes keep a Mac copy for the pill lifecycle. */
export async function savePastedImageForLane(
  lane: string,
  blob: Blob,
  mime: string,
  at = new Date(),
  route: PasteRoute = {},
): Promise<string> {
  if (!isTauri()) throw new Error('there is no Mac data directory in the browser harness');
  if (blob.size > MAX_PASTED_IMAGE_BYTES) {
    const mib = (n: number) => (n / (1024 * 1024)).toFixed(1);
    throw new Error(
      `the pasted image is ${mib(blob.size)} MiB · ${mib(MAX_PASTED_IMAGE_BYTES)} MiB max`,
    );
  }
  const bytes = await blobBytes(blob);
  return invoke<string>('clipboard_save_lane_image', {
    ...route,
    lane,
    stamp: clipboardStamp(at),
    mime,
    data: base64Bytes(bytes),
  });
}
