


/** One image waiting on a send: a path on the lane host, and a local thumbnail. */
export interface PastedPill {
  /** Unique for the life of the surface; the remove control names it. */
  id: number;
  /** Verified path on the lane host. This is what the lane receives. */
  path: string;
  /** An object URL for the thumbnail, or null when the platform has none
   *  (jsdom, and any engine that refuses `createObjectURL`). The pill draws
   *  without it rather than not drawing. */
  url: string | null;
}



export function pillLabel(index: number): string {
  return index === 0 ? 'pasted image' : `pasted image ${index + 1}`;
}

/** Add one image to the end of the row. */
export function addPill(list: readonly PastedPill[], pill: PastedPill): PastedPill[] {
  return [...list, pill];
}

/**
 * Take one image off the row.
 *
 * THE NUMBERS ARE NOT STORED, they are the position, so removing the first of
 * three leaves "pasted image" and "pasted image 2" rather than a row that
 * counts one, three. The object URL is revoked by the caller, which is the only
 * half of this that is not pure.
 */
export function removePill(list: readonly PastedPill[], id: number): PastedPill[] {
  return list.filter((p) => p.id !== id);
}



export function messageWithPastedImages(draft: string, paths: readonly string[]): string {
  const text = draft.trim();
  if (paths.length === 0) return text;
  const listing = paths.map((p) => `${p} `).join('\n');
  return text ? `${text}\n${listing}` : listing;
}

/** The extensions `image_extension` in crates/dmux-pty answers for, which is
 *  the set DMUX will write and therefore the set it will carry. */
const IMAGE_SUFFIXES = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];

/**
 * Is this dropped path an image?
 *
 * A Finder drop hands the window a PATH and never a blob, so there is nothing
 * to write and nothing to read: the file is already on the Mac and the pill can
 * carry the path it was given. The test is the suffix, lowercased, because the
 * only other reading available would be opening the file.
 */
export function isImagePath(path: string): boolean {
  const lower = path.toLowerCase();
  return IMAGE_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}
