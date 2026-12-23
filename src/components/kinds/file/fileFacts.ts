

import { answerBody, answerDelivers, answerLeadSentence, type AnswerRowRead, type Delivery } from '../../../lib/answers';
import { deliveryPath } from '../../../lib/artifactDelivery';
import { docKind, extensionOf } from '../../../lib/openTarget';
import { primaryDeliveryIndex } from '../../../lib/primaryAction';
import { pageReaderOf, type PageReader } from '../slug';

/** The families a file falls in, each drawn and named its own way. */
export type FileFamily =
  | 'text' | 'markdown' | 'data' | 'table' | 'log' | 'code'
  | 'archive' | 'word' | 'sheet' | 'deck' | 'design' | 'installer' | 'folder' | 'other';

/** Each family's plain word, and the extensions that make it. */
const FAMILY_TABLE: ReadonlyArray<{ family: FileFamily; word: string; exts: readonly string[] }> = [
  { family: 'text', word: 'Text file', exts: ['txt', 'text', 'rtf', 'receipt', 'output'] },
  { family: 'markdown', word: 'Written document', exts: ['md', 'markdown', 'mdown', 'mkd'] },
  { family: 'log', word: 'Log', exts: ['log'] },
  { family: 'table', word: 'Table', exts: ['csv', 'tsv'] },
  { family: 'data', word: 'Data file', exts: ['json', 'jsonl', 'yaml', 'yml', 'toml', 'ini', 'conf', 'xml', 'env', 'lock'] },
  { family: 'code', word: 'Script', exts: ['sh', 'bash', 'zsh', 'command', 'py', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'rs', 'sql', 'css', 'scss', 'diff', 'patch'] },
  { family: 'archive', word: 'Zip archive', exts: ['zip'] },
  { family: 'archive', word: 'Archive', exts: ['tgz', 'gz', 'tar', '7z', 'rar', 'bz2', 'xz'] },
  { family: 'word', word: 'Word document', exts: ['docx', 'doc', 'odt'] },
  { family: 'word', word: 'Pages document', exts: ['pages'] },
  { family: 'sheet', word: 'Spreadsheet', exts: ['xlsx', 'xls', 'numbers', 'ods'] },
  { family: 'deck', word: 'Slide deck', exts: ['pptx', 'ppt', 'key', 'odp'] },
  { family: 'design', word: 'Design file', exts: ['psd', 'ai', 'fig', 'sketch', 'indd', 'prproj', 'aep'] },
  { family: 'installer', word: 'Installer', exts: ['dmg', 'pkg', 'plugin', 'app'] },
];

const BY_EXT = new Map<string, { family: FileFamily; word: string }>();
for (const row of FAMILY_TABLE) for (const ext of row.exts) BY_EXT.set(ext, { family: row.family, word: row.word });

/** The families SIMUX sets in its monospaced face: words a machine laid out, where the columns matter. */
export const MONO_FAMILIES: ReadonlySet<FileFamily> = new Set(['text', 'log', 'table', 'data', 'code', 'other']);

export interface FileFacts {
  /** The note's main delivery: the file itself. */
  item: Delivery;
  /** Its path as the note names it. */
  path: string;
  /** Its own name, as Finder and his Downloads folder will show it. */
  name: string;
  /** Its extension in lower case, or blank. */
  ext: string;
  family: FileFamily;
   
  kindWords: string;
  /** The short mark on its tile ("TXT", "ZIP"), blank for a folder. */
  mark: string;
  /** What the lane calls it, named as a thing and not an act: "Bring-back receipt". */
  title: string;
  /** The lane's one line about it, when it wrote one. */
  detail: string | null;
  /** SIMUX can read its words here, so its card shows them. */
  readKind: 'text' | 'markdown' | null;
  /** SIMUX reads it as a page in its document reader (a .docx, an .xlsx, a .csv, a .tsv or a .pptx, ../slug
   *  `readsAsPage`): its card's first door is Read. */
  page: boolean;
  /** Which reader turns it into that page (../slug `pageReaderOf`), or null when it opens on his Mac. */
  reader: PageReader | null;
   
  where: string;
}

/** The leading act a label so often starts with ("Read the", "Open your"), so the title names the thing itself. */
const ACT = /^(?:read|open|view|see|check|review|download|get|grab|play|watch|find|use|take|here is|here's)\s+(?:(?:the|your|a|an|this|that|our|my)\s+)?/i;

/** THE TITLE IS THE THING, NOT THE ACT: "Read the bring-back receipt" is a bring-back receipt. A label that is all act,
 *  or no label at all, leaves the file's own name. */
export function thingTitle(label: string | null, name: string): string {
  const said = (label ?? '').trim();
  if (said === '') return name;
  const thing = said.replace(ACT, '').trim();
  const words = thing === '' ? said : thing;
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

 
export function whereWords(host: string | null): string {
  const h = (host ?? '').trim().toLowerCase();
  if (h === 'mac' || h === 'local' || h === 'this mac') return 'On your Mac';
  if (h === 'hub') return 'On the hub';
  if (h === '' || h === 'server') return 'On the server';
  return 'On a client machine';
}

/** A file's family and plain word, from its path and the kind the note gave it. */
export function familyOf(path: string, kindWord: string | null): { family: FileFamily; word: string; ext: string } {
  const ext = extensionOf(path);
  if (/\/$/.test(path) || (kindWord ?? '').toLowerCase() === 'folder') return { family: 'folder', word: 'Folder', ext: '' };
  const known = BY_EXT.get(ext);
  if (known !== undefined) return { ...known, ext };
  if (ext === '') return { family: 'other', word: 'File', ext };
  return { family: 'other', word: `${ext.toUpperCase()} file`, ext };
}

/** THE FILE A NOTE HANDS HIM: its main delivery, the one the card face's one press names (lib/primaryAction), read
 *  into what the card says. Null when the note names no file, and the type then draws what SIMUX draws today. */
export function fileFactsOf(row: AnswerRowRead | null): FileFacts | null {
  if (row === null || typeof row.body !== 'string') return null;
  const delivers = answerDelivers(row.body);
  const at = primaryDeliveryIndex(delivers);
  const item = at >= 0 ? delivers[at] : undefined;
  if (item === undefined) return null;
  const path = deliveryPath(item);
  if (path === null || path.trim() === '') return null;
  const name = path.replace(/\/+$/, '').split('/').pop() ?? path;
  const { family, word, ext } = familyOf(path, item.kindWord);
  const kind = family === 'folder' ? null : docKind(path);
  const readKind = kind === 'markdown' ? 'markdown' : kind === 'text' ? 'text' : null;
  const detail = (item.detail ?? '').trim();
  const reader = family === 'folder' ? null : pageReaderOf(path);
  return {
    item,
    path,
    name,
    ext,
    family,
    kindWords: word,
    mark: family === 'folder' ? '' : (ext === '' ? 'FILE' : ext.slice(0, 4).toUpperCase()),
    title: thingTitle(item.label, name),
    detail: detail === '' ? null : detail,
    readKind,
    page: reader !== null,
    reader,
    where: whereWords(item.host),
  };
}

/* ---- what the file's words look like ------------------------------------------------------------------------------ */

/** A file's weight in words: "310 bytes", "2 KB", "1.4 MB". */
export function weightWords(bytes: number): string {
  if (bytes < 1024) return bytes === 1 ? '1 byte' : `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** How many lines a text holds, a last line with no break of its own counted. */
export function lineCount(text: string): number {
  if (text === '') return 0;
  const breaks = (text.match(/\n/g) ?? []).length;
  return text.endsWith('\n') ? breaks : breaks + 1;
}

/** The card's facts line: what it is, then how long and how heavy once its words are read, then where it lives. */
export function factsLine(facts: Pick<FileFacts, 'kindWords' | 'where'>, text: string | null, bytes: number | null): string {
  const parts: string[] = [facts.kindWords];
  if (text !== null) {
    const lines = lineCount(text);
    if (lines > 1) parts.push(`${lines} lines`);
  }
  if (bytes !== null) parts.push(weightWords(bytes));
  parts.push(facts.where.charAt(0).toLowerCase() + facts.where.slice(1));
  return parts.join(' · ');
}

/** How much of a file the peek under its row ever lays out: enough to fill the well, never a whole log. */
export const PEEK_CHARS = 2_400;

/** THE PEEK'S WORDS: the head of the file, and for a written document its words without the marks that make it one
 *  (a heading's hashes, a link's address, emphasis stars), so a peek reads as words and not as markup. */
export function peekText(text: string, family: FileFamily): string {
  const head = text.length > PEEK_CHARS ? text.slice(0, PEEK_CHARS) : text;
  if (family !== 'markdown') return head.replace(/\s+$/, '');
  return head
    .split('\n')
    .map((line) => line
      .replace(/^\s{0,3}#{1,6}\s+/, '')
      .replace(/^\s{0,3}>\s?/, '')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/(\*\*|__)(.+?)\1/g, '$2')
      .replace(/`([^`]+)`/g, '$1'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s+$/, '');
}

/* ---- the lane's words around the file ----------------------------------------------------------------------------- */

export interface LaneWords {
  paras: string[];
  bullets: string[];
}

/** Inline marks off a line of the note: emphasis and code ticks, a link to its words. */
function plainLine(line: string): string {
  return line
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

/** THE LANE'S WORDS ABOUT THE FILE: the note's own paragraphs and bullets, less its lead sentence, which the row and the
 *  stage's head already say. */
export function laneWordsOf(row: AnswerRowRead | null): LaneWords {
  if (row === null || typeof row.body !== 'string') return { paras: [], bullets: [] };
  const lead = (answerLeadSentence(row.body) ?? '').trim();
  const shown = [lead, row.question.trim()].filter((s) => s !== '');
  const paras: string[] = [];
  const bullets: string[] = [];
  let open: string[] = [];
  const close = (): void => {
    if (open.length === 0) return;
    const para = plainLine(open.join(' '));
    open = [];
    if (para !== '' && !shown.includes(para)) paras.push(para);
  };
  for (const raw of answerBody(row.body).split('\n')) {
    const line = raw.trim();
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet !== null) {
      close();
      const words = plainLine(bullet[1] ?? '');
      if (words !== '') bullets.push(words);
    } else if (line === '') {
      close();
    } else {
      open.push(line);
    }
  }
  close();
  return { paras, bullets };
}
