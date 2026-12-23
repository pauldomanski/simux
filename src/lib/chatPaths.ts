import { ESTATE_BUILD } from './edition';



const SERVER_HOME = ESTATE_BUILD ? '/home/operator' : '\u0000';
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg']);

/* THE INVISIBLES A COPIER LEAVES ON THE END OF A PATH. `trim` already takes
 * the space, the tab, the newline, the non breaking space and the byte order
 * mark; it does not take the zero width family, and a zero width space on the
 * end of a line is the whole difference between a path and a sentence. */
const INVISIBLE = '\\s\\u200b-\\u200d\\u2060\\ufeff';
const BLANK = new RegExp(`^[${INVISIBLE}]+|[${INVISIBLE}]+$`, 'g');

/** One clipboard line with its blanks and invisibles off both ends. */
function bare(line: string): string {
  return line.replace(BLANK, '');
}

/** A line wrapped in one pair of matching quotes, unwrapped. This is the shape
 *  Claude Code's own path chip copies, and a shell quoted path besides. */
function unquote(line: string): string {
  const open = line[0];
  if (open !== "'" && open !== '"' && open !== '`') return line;
  return line.length >= 2 && line.endsWith(open) ? line.slice(1, -1) : line;
}

/** The path inside a `file://` URL, percent decoding included, or null when
 *  the line is not one. `file://localhost/x` is the same file as
 *  `file:///x`; any other authority names another machine and is refused. */
function fileUrlPath(line: string): string | null {
  const parts = /^file:\/\/([^/]*)(\/.*)$/i.exec(line);
  if (!parts) return null;
  if (parts[1] !== '' && parts[1].toLowerCase() !== 'localhost') return null;
  try {
    return decodeURIComponent(parts[2]);
  } catch {
    /* A stray percent is not an encoding; the raw text is still a path. */
    return parts[2];
  }
}

function hasTraversal(path: string): boolean {
  return path.split('/').some((part) => part === '.' || part === '..');
}

function inside(path: string, root: string): boolean {
  const base = root.replace(/\/+$/, '');
  return base.length > 0 && (path === base || path.startsWith(`${base}/`));
}

/** The one absolute path a clipboard LINE names, or null.
 *
 *  Unwrapped before it is judged: the blanks and invisibles on both ends, one
 *  pair of quotes, and a `file://` scheme with its percent encoding. Spaces
 *  INSIDE the path are kept, because a Mac file name has them
 *  (`Screen Recording 2026-08-25 at 15.57.16.mov`) and a line is one path. */
export function pastedPath(line: string): string | null {
  const unwrapped = bare(unquote(bare(line)));
  const text = fileUrlPath(unwrapped) ?? unwrapped;
  if (!text.startsWith('/') || text.includes('\0')) return null;
  return text;
}



export function isFileOnlyMessage(text: string): boolean {
  if (!/^\/[^/\s]+\/[^\r\n]*[^/\s]$/.test(text)) return false;
  if (!/\s/.test(text)) return true;
  return /\.[A-Za-z0-9]{1,8}$/.test(text) && !/\.[A-Za-z0-9]{1,8}[\s,;:]/.test(text) && !/\s[~/]/.test(text);
}

/** The nonblank lines of one clipboard flavour. */
function pastedLines(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').split('\n').map(bare)
    .filter(Boolean);
}

/** Every nonblank clipboard line is one absolute path, or the paste is not a
 * list of paths. A line that mixes prose with a path is answered by
 * {@link prosePaths} instead, so a sentence is never mistaken for a list. */
export function pastedAbsolutePaths(text: string): string[] | null {
  const rows = pastedLines(text);
  if (rows.length === 0) return null;
  const paths: string[] = [];
  for (const row of rows) {
    const path = pastedPath(row);
    if (path === null) return null;
    paths.push(path);
  }
  return paths;
}

/** The paths a `text/uri-list` names. Its own grammar: one URL per line, and a
 *  line beginning `#` is a comment. A list holding anything that is not a
 *  local file URL is not an attachment and is answered as none. */
export function uriListPaths(text: string): string[] | null {
  const rows = pastedLines(text).filter((row) => !row.startsWith('#'));
  if (rows.length === 0) return null;
  const paths: string[] = [];
  for (const row of rows) {
    const path = pastedPath(row);
    if (path === null) return null;
    paths.push(path);
  }
  return paths;
}

/* Punctuation a sentence puts against a path it names, which belongs to the
 * sentence and not to the file. */
const SENTENCE_TAIL = /[.,;:!?)\]}'"`]+$/;

/** The absolute paths named inside a line that is not itself a path.
 *
 *  Deliberately narrow: a whitespace delimited token, unwrapped by the same
 *  grammar as a whole line, and at least two segments deep, so `and/or` and a
 *  date are not paths. A path in a sentence with spaces IN THE FILE NAME
 *  cannot be told from the words around it and is not looked for. */
export function prosePaths(line: string): string[] {
  const out: string[] = [];
  for (const token of line.split(/\s+/)) {
    if (!token) continue;
    const path = pastedPath(token.replace(SENTENCE_TAIL, '')) ?? pastedPath(token);
    if (path === null) continue;
    if (path.split('/').filter(Boolean).length < 2) continue;
    out.push(path);
  }
  return out;
}

/** What one paste carried, read by flavour name. `files` names the TYPE of
 *  each file item only; the composer reads the blob itself, because a
 *  DataTransfer is not worth holding past its own event. */
export interface PasteFlavours {
  plain: string;
  uriList: string;
  files: { type: string }[];
}

/** Read a paste event's clipboard, without enumerating a single type list.
 *  See this file's header for why that is the law here. */
export function pasteFlavours(data: DataTransfer | null): PasteFlavours {
  const get = (flavour: string): string => {
    try {
      return data?.getData(flavour) ?? '';
    } catch {
      /* A flavour the engine will not hand over is a flavour that is absent. */
      return '';
    }
  };
  const files: { type: string }[] = [];
  try {
    for (const file of Array.from(data?.files ?? [])) files.push({ type: file.type });
  } catch { /* an engine that refuses the list has none to give */ }
  if (files.length === 0) {
    try {
      for (const item of Array.from(data?.items ?? [])) {
        if (item.kind === 'file') files.push({ type: item.type });
      }
    } catch { /* the same */ }
  }
  return { plain: get('text/plain'), uriList: get('text/uri-list'), files };
}

/** What the composer does with one paste.
 *
 *  `paths` and `image` and `fileWithoutPath` are CONSUMED: the engine's own
 *  insert must not also run. `mixed` is not, because the sentence he pasted is
 *  still his message and the path in it is attached beside it. `empty` is the
 *  reading that names a clipboard the page was handed nothing from, which is a
 *  fault worth saying out loud rather than a paste worth ignoring. */
export type ChatPastePlan =
  | { kind: 'paths'; paths: string[]; flavour: string }
  | { kind: 'image'; flavour: string }
  | { kind: 'fileWithoutPath'; flavour: string }
  | { kind: 'mixed'; paths: string[] }
  | { kind: 'empty' }
  | { kind: 'text' };

/** The decision, in precedence order.
 *
 *  A path the copier WROTE beats one this app would have to make: a Finder
 *  copy of a screenshot carries both the file URL and the image bytes, and the
 *  file already on the disk is the better attachment than a second copy of it
 *  saved into the temp directory. */
export function planChatPaste(read: PasteFlavours): ChatPastePlan {
  const plain = pastedAbsolutePaths(read.plain);
  if (plain) return { kind: 'paths', paths: plain, flavour: 'text/plain' };
  const uris = uriListPaths(read.uriList);
  if (uris) return { kind: 'paths', paths: uris, flavour: 'text/uri-list' };
  const image = read.files.find((file) => file.type.startsWith('image/'));
  if (image) return { kind: 'image', flavour: `a ${image.type} file item` };
  if (read.files.length > 0) {
    return { kind: 'fileWithoutPath', flavour: `a ${read.files[0].type || 'file'} item` };
  }
  const mixed = pastedLines(read.plain).flatMap(prosePaths);
  if (mixed.length > 0) return { kind: 'mixed', paths: mixed };
  if (bare(read.plain) === '' && bare(read.uriList) === '') return { kind: 'empty' };
  return { kind: 'text' };
}

/** A path the seat can read on the server without involving the Mac. */
export function isServerChatPath(path: string): boolean {
  if (hasTraversal(path)) return false;
  return path === SERVER_HOME || path.startsWith(`${SERVER_HOME}/`);
}

/** The resolved HOME and TEMP roots the shipped Tauri capability allows.
 * Tauri's scoped stat remains the authority for symlinks before upload. */
export function isReadableMacChatPath(path: string, home: string, temp: string): boolean {
  if (hasTraversal(path)) return false;
  return inside(path, home) || inside(path, temp);
}

/** A persisted Mac attachment label that names an image. The asset protocol
 * applies the real HOME or TEMP scope again when the WebView draws it. */
export function isMacChatImage(path: string): boolean {
  if (hasTraversal(path)) return false;
  if (!/^\/Users\/[^/]+\//.test(path) && !path.startsWith('/var/folders/')) return false;
  const name = path.split('/').pop() ?? '';
  const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  return IMAGE_EXTENSIONS.has(extension);
}



export function isPastedScreenshot(path: string): boolean {
  const name = chatPathName(path).toLowerCase();
  const extension = name.includes('.') ? name.split('.').pop()! : '';
  return /^clipboard-\d{4}-\d{2}-\d{2}/.test(name) && IMAGE_EXTENSIONS.has(extension);
}

/** The compact word a path attachment shows on its chip. */
export function chatPathName(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  return trimmed.split('/').pop() || path;
}
