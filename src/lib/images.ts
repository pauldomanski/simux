/* Image intake — one rule for every surface that takes a picture.
 *
 * Three surfaces accept artwork: the inspector plate, the add-agent tile and
 * the add-project tile. Before this module each had its own idea of what an
 * image was — one checked the MIME type, two checked nothing — so a text file
 * could become an avatar and a 6 MiB photo could quietly blow the browser
 * harness's storage budget away on the next write. Validation lives here so
 * all three agree and none of them can drift.
 *
 * The rendering half is here for the same reason. What the store holds is not
 * always what a WebView can load: in the app an avatar is an absolute path
 * under ~/Library/Application Support/DMUX/images, and a path is not a URL.
 * `displayImageSrc` is the one place that turns a stored value into something
 * an <img> or a `url(...)` can actually fetch.
 */

import { convertFileSrc } from '@tauri-apps/api/core';
import { allowAsset } from './assetScope';
import { stat } from '@tauri-apps/plugin-fs';
import { saveImageBytes } from './persist';
import { isTauri } from './pty';

/**
 * The size ceiling, shared by every surface.
 *
 * Sized for the smaller of the two homes: the browser harness keeps avatars as
 * base64 in localStorage, which inflates bytes by a third against a budget of
 * about 5 MB for the whole estate. 2 MiB of source is roughly 2.7 MiB of data
 * URL and leaves room for the estate around it. An avatar plate is 96px and a
 * logo tile 44px, so nothing legitimate comes close to the limit.
 */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/** Extensions the native picker offers and the drop handlers accept. */
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif'];

/** The MIME types those extensions arrive as, and the extension to store each
 *  as. A drop reports a type; a picked path reports only a name. */
const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/gif': 'gif',
};

/** What a drop hands over. Narrower than `File` so tests need no DOM file. */
export interface ImageCandidate {
  name: string;
  type: string;
  size: number;
}

function humanBytes(n: number): string {
  const mib = n / (1024 * 1024);
  return mib >= 1 ? `${mib.toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** The extension to file a candidate under, or null if it is not an image we
 *  take. The declared MIME type wins; the name is the fallback, because macOS
 *  hands some drags an empty type. */
export function imageExtension(file: ImageCandidate): string | null {
  const mime = MIME_EXT[file.type.toLowerCase()];
  if (mime) return mime;
  if (file.type) return null;
  const named = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase();
  if (named && IMAGE_EXTENSIONS.includes(named)) return named === 'jpeg' ? 'jpg' : named;
  return null;
}

/**
 * Null when the file may be adopted, otherwise the reason to show the operator.
 * The reason is the message: it names what was refused and why, because a tile
 * that just ignores a drop reads as a broken tile.
 */
export function validateImageFile(file: ImageCandidate): string | null {
  if (!imageExtension(file)) {
    const what = file.type || /\.([a-z0-9]+)$/i.exec(file.name)?.[0] || 'that file';
    return `${what} is not an image · ${IMAGE_EXTENSIONS.join(', ')} only`;
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return `${humanBytes(file.size)} is too large · ${humanBytes(MAX_IMAGE_BYTES)} max`;
  }
  return null;
}

/** Read a validated file as a data URL — the browser harness's only option.
 *  Resolves null on a read error rather than throwing at a drop handler. */
export function readImageDataUrl(file: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

/** The bytes to write in the app. FileReader rather than `Blob.arrayBuffer`
 *  so both homes read a drop through the same, older, universally present
 *  interface — including under the test harness. */
function readImageBytes(file: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('could not read the file'));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * The same rule for a path the native picker returned.
 *
 * A picker gives a name, not bytes, so the size comes from the filesystem. A
 * path that cannot be stat'ed is not refused here — adoption will fail on it
 * loudly enough, and refusing on a failed stat would refuse a perfectly good
 * image because of a permissions hiccup.
 */
export async function validatePickedImage(path: string): Promise<string | null> {
  const name = path.split('/').pop() || path;
  let size = 0;
  if (isTauri()) {
    try {
      size = (await stat(path)).size;
    } catch {
      size = 0;
    }
  }
  return validateImageFile({ name, type: '', size });
}

/** What a surface got from a drop: a value to store, or a reason to show. Never
 *  both, and never neither. */
export interface AdoptedImage {
  src: string | null;
  reason: string | null;
}

/**
 * A PATH the operator handed the app — from the native picker or from a native
 * Finder drop — as something the estate may hold.
 *
 * This is the whole of native intake, and there is deliberately only one of it.
 * The picker and the drop used to be two different mechanisms with two
 * different validators, and only one of them was ever wired to the packaged
 * window: a Finder drop reached no validation and no adoption at all. Both now
 * arrive here, so a dropped file is refused for exactly what a picked file is
 * refused for, and an accepted one is copied into `images/` by the same estate
 * write with the same PATH — never bytes — in `estate.json`.
 */
export async function adoptImagePath(path: string): Promise<AdoptedImage> {
  const reason = await validatePickedImage(path);
  return reason ? { src: null, reason } : { src: path, reason: null };
}

/**
 * The paths one drop delivered, as one answer.
 *
 * A drop can carry any number of files and a 1:1 avatar tile holds one, so the
 * rule is stated rather than guessed at: one file is adopted, more than one is
 * refused and says so. Silently taking "the first" would make which picture the
 * operator ends up with depend on the order the OS happened to hand them over.
 */
export async function adoptDroppedPaths(paths: string[]): Promise<AdoptedImage> {
  const files = paths.filter((p) => !!p);
  if (files.length === 0) return { src: null, reason: 'nothing to read in that drop' };
  if (files.length > 1) return { src: null, reason: `${files.length} files · drop one image` };
  return adoptImagePath(files[0]);
}

/**
 * Take a dropped file for `key` and hand back what the store should hold.
 *
 * The two homes, and why there are two: in the app an avatar is a FILE under
 * ~/Library/Application Support/DMUX/images and estate.json holds its PATH, so
 * a drop writes the bytes there. base64 exists only for the browser harness,
 * which has nowhere to put a file — reading a data URL in the app would inline
 * the picture in estate.json, which is the one shape the handoff rules out.
 *
 * `key` may be a staging key when the surface has no id yet (a dialog takes an
 * avatar before its seat exists). The next estate write adopts that file under
 * the real key and sweeps the staged copy.
 */
export async function adoptImageFile(key: string, file: File): Promise<AdoptedImage> {
  const reason = validateImageFile(file);
  if (reason) return { src: null, reason };
  const ext = imageExtension(file);
  // validateImageFile already refused a file with no extension we take.
  if (!ext) return { src: null, reason: `${file.name} is not an image` };
  try {
    if (isTauri()) {
      return { src: await saveImageBytes(key, ext, await readImageBytes(file)), reason: null };
    }
    const url = await readImageDataUrl(file);
    return url ? { src: url, reason: null } : { src: null, reason: `could not read ${file.name}` };
  } catch {
    // Name the step that failed, and change nothing: the surface keeps the
    // image it already had.
    return { src: null, reason: `could not save ${file.name} into the SIMUX images folder` };
  }
}

/**
 * A stored image value as something the WebView can load.
 *
 * A data URL, a bundled `assets/...` path and an `http(s)`/`asset:` URL are
 * already loadable. An absolute filesystem path is not: the WebView has no
 * filesystem, so inside the app it goes through Tauri's asset protocol, which
 * `tauri.conf.json` scopes to the app's own data, cache and $TEMP (where a pasted
 * screenshot lands); a project folder or a file a note names is opened to it at
 * run time (lib/assetScope), and this asks for the file once before it is drawn.
 * The estate keeps the plain path either way: the conversion is for the pixels,
 * never for the file.
 */
export function displayImageSrc(src: string): string {
  if (!src) return src;
  // Any scheme (data:, blob:, asset:, http:) is already a URL.
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//')) return src;
  if (!src.startsWith('/')) return src;
  if (!isTauri()) return src;
  void allowAsset(src);
  try {
    return convertFileSrc(src);
  } catch {
    // No bridge to ask; the raw path renders nothing but invents nothing either.
    return src;
  }
}

/** The same value, ready to sit inside a CSS `url(...)`. Quoted because a Mac
 *  path may contain spaces and parentheses. */
export function cssImageUrl(src: string): string {
  return `url("${displayImageSrc(src).replace(/(["\\])/g, '\\$1')}")`;
}
