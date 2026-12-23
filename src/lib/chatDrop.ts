


/** The chat surface's registration key on the native drop registry. */
export const CHAT_DROP_KEY = 'chat';

/** The attribute the composer marks its drop scope with. The scope is the
 *  element a drop may land anywhere over: the attached chat surface, or the
 *  detached window's own root, whichever holds the composer. */
export const CHAT_DROP_SCOPE_ATTR = 'data-chat-drop-scope';

/** The refusal a dropped folder earns, after the folder's own name. */
export const FOLDER_DROP_SENTENCE = 'It is a folder. Drop the files inside it instead.';

/** One dropped item, as the DOM intake reads it. The entry object is the
 *  browser's only word on whether a dropped thing is a directory. */
interface DroppedItem {
  kind: string;
  webkitGetAsEntry?: () => { name?: string; isDirectory?: boolean } | null;
  getAsFile?: () => { name: string } | null;
}

/** The shape read off a drop's DataTransfer. Structural on purpose: jsdom
 *  builds no DataTransfer, so tests hand the same shape over scripted. */
export interface DroppedData {
  items?: ArrayLike<DroppedItem>;
  files?: ArrayLike<{ name: string }>;
}

/** What a DOM drop carries, split: names to walk the upload road, and folder
 *  names to refuse with {@link FOLDER_DROP_SENTENCE}. */
export interface DataDropPlan {
  paths: string[];
  folders: string[];
}

/**
 * Read a drop's DataTransfer into the plan.
 *
 * The item list is read when any item carries an entry reader, because the
 * entry is the one object that says DIRECTORY; a transfer whose items say
 * nothing falls back to the file list, where every name is taken as a file
 * and the upload road answers for anything that is not one.
 */
export function planDataDrop(data: DroppedData): DataDropPlan {
  const paths: string[] = [];
  const folders: string[] = [];
  const items = Array.from(data.items ?? []);
  if (items.some((item) => typeof item.webkitGetAsEntry === 'function')) {
    for (const item of items) {
      if (item.kind !== 'file') continue;
      const entry = item.webkitGetAsEntry?.() ?? null;
      const name = entry?.name ?? item.getAsFile?.()?.name ?? '';
      if (!name) continue;
      if (entry?.isDirectory) folders.push(name);
      else paths.push(name);
    }
    return { paths, folders };
  }
  for (const file of Array.from(data.files ?? [])) {
    if (file.name) paths.push(file.name);
  }
  return { paths, folders };
}

/** Is this DOM drag carrying files at all? A text selection drag is not the
 *  chat's business and must not raise the veil. */
export function fileDrag(data: DroppedData & { types?: ArrayLike<string> } | null): boolean {
  if (!data) return false;
  return Array.from(data.types ?? []).includes('Files');
}
