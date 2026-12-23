


import { docKind, extensionOf } from './openTarget';



export type FileCardKind =
  | 'markdown'
  | 'html'
  | 'text'
  | 'json'
  | 'code'
  | 'image'
  | 'pdf'
  | 'file';

/** Extensions whose honest register is data or prose rather than a program.
 *  Split off from openTarget's TEXT list, which answers a different question
 *  (what reads as text) and stays the viewer's authority. */
const PLAIN_TEXT = new Set(['txt', 'log', 'csv', 'yaml', 'yml', 'toml', 'ini', 'conf', 'env', 'lock']);

const JSON_LIKE = new Set(['json', 'jsonl']);

export function fileCardKind(path: string): FileCardKind {
  const ext = extensionOf(path);
  if (ext === 'pdf') return 'pdf';
  if (JSON_LIKE.has(ext)) return 'json';
  const doc = docKind(path);
  if (doc === 'markdown') return 'markdown';
  if (doc === 'html') return 'html';
  if (doc === 'image') return 'image';
  if (doc === 'text') {
    if (!ext || PLAIN_TEXT.has(ext)) return 'text';
    return 'code';
  }
  return 'file';
}

/** The short mono tag beside the glyph: the extension in capitals, and TXT
 *  for a file with none, because the estate's extensionless files read as
 *  text. Capped so a strange name cannot stretch the card. */
export function fileCardTag(path: string): string {
  const ext = extensionOf(path);
  if (!ext) return 'TXT';
  return ext.slice(0, 4).toUpperCase();
}

/** The name the card draws: the file's own basename. The full path stays a
 *  hover fact, never the headline. */
export function fileCardName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}
